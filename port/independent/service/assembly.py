# SPDX-License-Identifier: MIT
"""Textual C translation of one arithmetic register listing.

The register grammar and source-line records are adapted from the owner's
1.5 translator. This module accepts source text only. Each assignment gets
a typed C local. Optional arithmetic uses supplied integers only. No
source or machine code is compiled or executed.
"""

import re


MAX_INPUTS = 8
MAX_STEPS = 128
MAX_SOURCE = 16_384
MAX_LINES = 256
MAX_INSTRUCTION = 512
UNARY = {"INT_NEGATE": "~", "INT_2COMP": "-"}
BINARY = {
    "INT_ADD": "+", "INT_SUB": "-", "INT_MULT": "*",
    "INT_AND": "&", "INT_OR": "|", "INT_XOR": "^",
}
LABELS = {
    "COPY": "value", "INT_ZEXT": "widened", "INT_SEXT": "extended",
    "INT_ADD": "sum", "LEA": "offset", "INT_SUB": "difference",
    "INT_MULT": "product", "INT_AND": "masked", "INT_OR": "combined",
    "INT_XOR": "mixed", "INT_NEGATE": "inverted", "INT_2COMP": "negated",
    "INT_LEFT": "shifted", "INT_SRIGHT": "shifted", "INT_RIGHT": "shifted",
    "ROL": "rotated", "ROR": "rotated",
}


def parse_integer(token, bits):
    if len(token) > 68 or not re.fullmatch(r"[+-]?(?:0x[0-9a-f]+|0b[01]+|[0-9]+)", token):
        raise ValueError("Use a register or decimal, 0x or 0b integer. Memory reads are unavailable")
    value = int(token, 0 if token.lstrip("+-").startswith(("0x", "0b")) else 10)
    if not -(1 << (bits - 1)) <= value < (1 << bits):
        raise ValueError(f"Constant outside the {bits}-bit range")
    return value % (1 << bits)


def c_expression(op):
    """Render only checked register names, generated locals and integer literals."""
    code, inputs = op["opcode"], op["inputs"]
    width = op["output"]["size"] * 8
    suffix = "ULL" if width == 64 else "U"

    def operand(item):
        if item["constant"] is not None:
            return item["constant"] + ("ULL" if item["size"] == 8 else "U")
        # Avoid signed promotions of narrow unsigned operands in multiplication.
        return ("(uint32_t)" if item["size"] < 4 else "") + item["text"]

    left = operand(inputs[0])
    if code in {"COPY", "INT_ZEXT"}:
        return left
    if code == "INT_SEXT":
        sign = hex(1 << (inputs[0]["size"] * 8 - 1)) + suffix
        return f"(({left}) ^ {sign}) - {sign}"
    if code in UNARY:
        return UNARY[code] + left
    right = operand(inputs[1])
    if code in BINARY:
        return f"{left} {BINARY[code]} {right}"
    if code == "LEA":
        # Just addition and scaling, never a pointer or dereference.
        terms = [] if inputs[0]["constant"] == "0x0" else [left]
        if inputs[1]["constant"] != "0x0":
            scale = int(inputs[2]["constant"], 16)
            terms.append(right + (f" * {scale}{suffix}" if scale > 1 else ""))
        offset = int(inputs[3]["constant"], 16)
        if offset >= (1 << (width - 1)):
            offset -= 1 << width
        result = " + ".join(terms) or "0" + suffix
        if offset:
            result += (" - " if offset < 0 else " + ") + hex(abs(offset)) + suffix
        return result
    if code not in SHIFTS:
        raise ValueError("Unsupported integer operator")
    count = int(inputs[1]["constant"], 16)
    if not count:
        return left
    if code in {"ROL", "ROR"}:
        n = count if code == "ROL" else width - count
        return f"({left} << {n}) | ({left} >> {width - n})"
    if code == "INT_SRIGHT":
        fill = hex(((1 << count) - 1) << (width - count)) + suffix
        return f"({left} >> {count}) | (({left} >> {width - 1}) ? {fill} : 0U)"
    return f"{left} {'<<' if code == 'INT_LEFT' else '>>'} {count}"


INTEL = {
    "mov": "COPY",
    "lea": "LEA",
    "movzx": "INT_ZEXT",
    "movsx": "INT_SEXT",
    "movsxd": "INT_SEXT",
    "add": "INT_ADD",
    "sub": "INT_SUB",
    "imul": "INT_MULT",
    "xor": "INT_XOR",
    "and": "INT_AND",
    "or": "INT_OR",
    "not": "INT_NEGATE",
    "neg": "INT_2COMP",
    "shl": "INT_LEFT",
    "sal": "INT_LEFT",
    "shr": "INT_RIGHT",
    "sar": "INT_SRIGHT",
    "rol": "ROL",
    "ror": "ROR",
    "inc": "INT_ADD",
    "dec": "INT_SUB",
}
ARM = {
    "mov": "COPY",
    "uxtw": "INT_ZEXT",
    "sxtw": "INT_SEXT",
    "add": "INT_ADD",
    "sub": "INT_SUB",
    "mul": "INT_MULT",
    "eor": "INT_XOR",
    "and": "INT_AND",
    "orr": "INT_OR",
    "mvn": "INT_NEGATE",
    "neg": "INT_2COMP",
    "lsl": "INT_LEFT",
    "lsr": "INT_RIGHT",
    "asr": "INT_SRIGHT",
    "ror": "ROR",
}
SHIFTS = {"INT_LEFT", "INT_RIGHT", "INT_SRIGHT", "ROL", "ROR"}
X86_REGISTER = re.compile(r"(?:[er]?(?:[abcd]x|[sd]i|[bs]p)|[abcd][lh]|[sd]il|[sb]pl|r(?:[89]|1[0-5])[bwd]?)")
ARM_REGISTER = re.compile(r"[wx](?:[0-9]|[12][0-9]|30|zr)")
ADDRESS_PREFIX = re.compile(
    r"^(?:=>\s*)?(?P<address>(?:0x)?[0-9a-f]{1,16})(?:\s+<[^<>\n]+>)?:\s*(?:[0-9a-f]{2}\s+)*"
)


def register_width(name, arch):
    if arch == "arm64":
        if ARM_REGISTER.fullmatch(name):
            return 32 if name[0] == "w" else 64
    elif X86_REGISTER.fullmatch(name):
        if name[-1] in "hlb":
            return 8
        if name.startswith("e") or name.endswith("d"):
            return 32
        if name.startswith("r") and not name.endswith("w"):
            return 64
        return 16
    return None


def family(name, arch):
    """Identify overlapping narrow/wide registers so they cannot become independent arguments."""
    if arch == "arm64":
        return name[1:]
    if name.startswith("r") and name[1].isdigit():
        return name.rstrip("bwd")
    if name.startswith(("e", "r")):
        name = name[1:]
    if name[:2] in {"di", "si", "bp", "sp"}:
        return name[:2]
    return name[0]


def lea_operands(mnemonic, text, arch):
    """Only base + index * scale + displacement. LEA performs no memory read.

    For a 32-bit destination only the low 32 bits of each input contribute,
    even when the compiler uses 64-bit names inside the address expression.
    """
    text = re.sub(r"\s*([,\[\]()*+-])\s*", r"\1", text.strip())
    base = index = None
    scale, displacement = "1", "0"
    if arch == "att":
        match = re.fullmatch(r"([+-]?(?:0x[0-9a-f]+|\d+))?\(([^()]*)\),%(\w+)", text)
        if not match:
            raise ValueError("Expected displacement(%base,%index,scale), %destination")
        displacement, address, dest = match.groups()
        displacement = displacement or "0"
        terms = address.split(",")
        if len(terms) > 3 or (len(terms) > 1 and not terms[1]):
            raise ValueError("Expected a register index and optional scale")
        if any(t and not t.startswith("%") for t in terms[:2]):
            raise ValueError("Use %register operands in an AT&T address")
        base = terms[0][1:] if terms[0] else None
        index = terms[1][1:] if len(terms) >= 2 else None
        if len(terms) == 3:
            scale = terms[2]
    else:
        match = re.fullmatch(r"(\w+),\[([^\[\]]+)\]", text)
        if not match or mnemonic != "lea":
            raise ValueError("Expected lea destination, [base + index*scale + offset]")
        dest, expression = match.groups()
        terms = re.split(r"\+", re.sub(r"(?<!\+)-", "+-", expression))
        has_offset = False
        for term in terms:
            if X86_REGISTER.fullmatch(term):
                if base is None:
                    base = term
                elif index is None:
                    index = term
                else:
                    raise ValueError("An LEA expression has at most two registers")
            elif "*" in term and index is None:
                index, scale = term.split("*", 1)
            elif not has_offset and re.fullmatch(r"-?(?:0x[0-9a-f]+|\d+)", term):
                displacement, has_offset = term, True
            else:
                raise ValueError("Use one base, one optional scaled index and one offset")
    width = register_width(dest, arch)
    if width not in {32, 64} or mnemonic not in {"lea", {32: "leal", 64: "leaq"}[width]}:
        raise ValueError("Use a matching 32-bit or 64-bit LEA destination")
    sizes = {register_width(r, arch) for r in (base, index) if r is not None}
    if sizes != {64} and not (sizes == {32} and width == 32):
        raise ValueError(
            "Use 32-bit or 64-bit address registers of one width, at least as wide as the result"
        )
    if scale not in {"1", "2", "4", "8", "0x1", "0x2", "0x4", "0x8"}:
        raise ValueError("LEA scale must be 1, 2, 4 or 8")

    def low_register(name):
        if not name:
            return "0"
        if width == 64 or register_width(name, arch) == 32:
            return name
        return name + "d" if name[1].isdigit() else "e" + name[1:]

    return [dest, low_register(base), low_register(index), scale, displacement]


def att_instruction(mnemonic, operands):
    """Normalize AT&T register and immediate syntax, keeping width checks explicit."""
    if mnemonic in {"ret", "retq", "retl"} and not operands:
        return "ret", []
    if mnemonic in {"movabs", "movabsq"}:
        mnemonic = "movq"
    suffix = {"b": 8, "w": 16, "l": 32, "q": 64}
    width = None
    if match := re.fullmatch("mov([zs])([bwl])([wlq])", mnemonic):
        sign, src, dest = match.groups()
        if (
            len(operands) != 2
            or register_width(operands[0].removeprefix("%"), "intel") != suffix[src]
            or register_width(operands[1].removeprefix("%"), "intel") != suffix[dest]
        ):
            raise ValueError("Source and destination must match the extension suffixes")
        mnemonic = "movsxd" if sign == "s" and src == "l" else "mov" + sign + "x"
    elif mnemonic not in INTEL and mnemonic[-1] in suffix:
        mnemonic, width = mnemonic[:-1], suffix[mnemonic[-1]]
    if mnemonic not in INTEL or mnemonic == "lea":
        raise ValueError(f"Unsupported AT&T arithmetic instruction “{mnemonic}”")
    if not operands or not operands[-1].startswith("%"):
        raise ValueError("Use an AT&T register destination, for example movl $1, %eax")
    parts = []
    for token in reversed(operands):
        if token.startswith("%") and (bits := register_width(token[1:], "intel")):
            if width and width != bits:
                raise ValueError("Operand size does not match the AT&T instruction suffix")
            parts.append(token[1:])
        elif token.startswith("$") and not X86_REGISTER.fullmatch(token[1:]):
            parts.append(token[1:])
        else:
            raise ValueError("Use %register and $immediate operands. Memory operands are unsupported")
    return mnemonic, parts


def translate(source, architecture="auto", *, preview=None, calculation=None):
    if not isinstance(source, str) or not 1 <= len(source) <= MAX_SOURCE or "\0" in source:
        raise ValueError("Use 1 to 16384 characters of plain assembly text")
    if architecture not in ("auto", "intel", "att", "arm64"):
        raise ValueError("Select Intel, AT&T or AArch64 syntax")
    rows, notes, addresses = [], [], {}
    for line, raw in enumerate(source.splitlines(), 1):
        if line > MAX_LINES:
            raise ValueError("Paste at most 256 lines of arithmetic")
        text = re.split(r"//|;", raw, maxsplit=1)[0].strip().lower()
        if not text or text.startswith("#"):
            continue
        if prefix := ADDRESS_PREFIX.match(text):
            # A plain label such as "abc:" is ambiguous. Preserve only
            # explicitly numeric offsets, in the same radix as the listing.
            address = prefix["address"]
            if address.startswith("0x") or address[0].isdigit():
                addresses[line] = hex(int(address, 16))
            text = text[prefix.end() :]
        if not rows:
            text = re.sub(r"^[a-z_.$][\w.$]*:\s*", "", text)
        if not text or text.startswith("#"):
            continue
        if re.fullmatch(r"\.(?:text|global|globl|type|size|section|align|balign|p2align|cfi_startproc|cfi_endproc)(?:\s.*)?", text):
            continue
        directive = re.fullmatch(r"\.(intel|att)_syntax(?:\s+(?:prefix|noprefix))?", text)
        if directive:
            syntax = directive[1]
            if rows or architecture not in {"auto", syntax}:
                raise ValueError(f"Line {line}: conflicting syntax directive")
            architecture = syntax
            continue
        if not rows and not notes and architecture != "arm64" and text in {"endbr32", "endbr64"}:
            notes.append(f"Line {line}: {text} is an entry marker outside the arithmetic expression.")
            continue
        if architecture == "auto":
            fields = text.split(maxsplit=1)
            first = fields[1].partition(",")[0].strip() if len(fields) > 1 else ""
            if "%" in text.partition("#")[0]:
                architecture = "att"
            elif ARM_REGISTER.fullmatch(first):
                architecture = "arm64"
            else:
                architecture = "intel"
        if architecture in {"att", "intel"}:
            text = text.partition("#")[0].strip()
        if text == "ret":
            rows.append((line, "ret", []))
            continue
        if len(text) > MAX_INSTRUCTION:
            raise ValueError(f"Line {line} exceeds 512 characters")
        parts = text.split(None, 1)
        fields = [v.strip() for v in parts[1].split(",")] if len(parts) == 2 else []
        mnemonic = parts[0]
        if architecture != "arm64" and mnemonic in {"lea", "leal", "leaq"}:
            try:
                fields = lea_operands(mnemonic, parts[1] if len(parts) > 1 else "", architecture)
                mnemonic = "lea"
            except ValueError as exc:
                raise ValueError(f"Line {line}: {exc}") from exc
        elif architecture == "att":
            try:
                mnemonic, fields = att_instruction(mnemonic, fields)
            except ValueError as exc:
                raise ValueError(f"Line {line}: {exc}") from exc
        rows.append((line, mnemonic, fields))
    if not rows or not rows[0][2]:
        raise ValueError("Start with an arithmetic instruction, for example mov eax, edi")
    first = rows[0][2][0]
    width = register_width(first, architecture)
    if not width:
        raise ValueError(f"Line {rows[0][0]} needs an Intel or AArch64 destination register")
    opcodes = ARM if architecture == "arm64" else INTEL
    registers, parameters, operations, names, listing = {}, [], [], {}, []
    type_name = f"uint{width}_t"
    output, returned = None, False

    def constant(value, bits=width):
        return {
            "id": f"const:{value:x}:{bits // 8}",
            "text": hex(value),
            "constant": hex(value),
            "space": "const",
            "size": bits // 8,
        }

    def read(token, extend=False):
        bits = register_width(token, architecture)
        if bits is None:
            if architecture == "arm64":
                token = token.removeprefix("#")
            elif re.fullmatch(r"[0-9][0-9a-f]*h", token):
                token = "0x" + token[:-1]
            return constant(parse_integer(token, width))
        if bits != width and not extend:
            raise ValueError(f"Use only {width}-bit registers in this listing")
        if token.endswith("zr"):
            return constant(0, bits)
        if extend or token not in registers:
            for other, node in registers.items():
                if node["size"] * 8 != bits and family(other, architecture) == family(token, architecture):
                    raise ValueError(
                        f"Overlapping reads of {other} and {token} require register alias tracking"
                    )
        if token not in registers:
            if len(parameters) >= MAX_INPUTS:
                raise ValueError(f"Use at most {MAX_INPUTS} input registers")
            index = len(parameters)
            parameters.append({"name": token, "index": index, "size": bits // 8, "type": f"uint{bits}_t"})
            registers[token] = {
                "id": f"input:{token}",
                "text": token,
                "space": "register",
                "constant": None,
                "size": bits // 8,
                "parameter_index": index,
            }
        return registers[token]

    for line, mnemonic, parts in rows:
        try:
            if returned:
                raise ValueError("Only one straight-line block ending in an optional ret is supported")
            if mnemonic == "ret":
                returned = True
                register = (
                    {8: "al", 16: "ax", 32: "eax", 64: "rax"}[width]
                    if architecture != "arm64"
                    else ("w0" if width == 32 else "x0")
                )
                if register not in registers or registers[register].get("parameter_index") is not None:
                    raise ValueError(
                        f"ret requires a value written to {register}. Omit ret to use the last assignment"
                    )
                output = registers[register]
                continue
            if mnemonic not in opcodes:
                raise ValueError(f"Unsupported instruction “{mnemonic}”. Use register arithmetic only")
            code = opcodes[mnemonic]
            if not parts or not all(parts) or register_width(parts[0], architecture) != width:
                raise ValueError(
                    f"Expected a {width}-bit register destination. Memory and mixed widths are unsupported"
                )
            dest, *rest = parts
            if dest.endswith("zr"):
                raise ValueError("The zero register cannot hold a result")
            extension = code in {"INT_ZEXT", "INT_SEXT"}
            if extension:
                source_width = register_width(rest[0], architecture) if len(rest) == 1 else None
                allowed = (32,) if mnemonic in {"sxtw", "uxtw", "movsxd"} else (8, 16)
                if source_width not in allowed or source_width >= width:
                    raise ValueError(f"Use a narrower source register for {mnemonic}")
            elif code == "LEA":
                if len(rest) != 4:
                    raise ValueError("Expected base, index, scale and displacement")
            elif architecture != "arm64":
                if mnemonic in {"inc", "dec"} and not rest:
                    rest = [dest, "1"]
                elif code in UNARY and not rest:
                    rest = [dest]
                elif code == "COPY" and len(rest) == 1:
                    pass
                elif mnemonic == "imul" and len(rest) == 2:
                    pass
                elif (
                    code not in UNARY and code != "COPY" and mnemonic not in {"inc", "dec"} and len(rest) == 1
                ):
                    rest = [dest, *rest]
                else:
                    raise ValueError(f"Wrong number of operands for {mnemonic}")
            elif len(rest) != (1 if code in UNARY or code == "COPY" else 2):
                raise ValueError(f"Wrong number of operands for {mnemonic}")
            # Equal operands cancel before any incoming value is needed.
            cleared = (
                code in {"INT_SUB", "INT_XOR"}
                and rest[0] == rest[1]
                and register_width(rest[0], architecture) == width
            )
            if cleared:
                code, rest = "COPY", ["0"]
            inputs = [read(v, extension) for v in rest]
            if code in SHIFTS:
                if inputs[1]["constant"] is None or int(inputs[1]["constant"], 16) >= width:
                    raise ValueError(f"Use a constant shift count from 0 to {width - 1}")
            if len(operations) >= MAX_STEPS:
                raise ValueError(f"Use at most {MAX_STEPS} arithmetic instructions")
            label = "cleared" if cleared else LABELS[code]
            names[label] = names.get(label, 0) + 1
            label = label if names[label] == 1 else f"{label}{names[label]}"
            output = {
                "id": f"line:{line}",
                "text": label,
                "space": "register",
                "size": width // 8,
                "constant": None,
                "data_type": type_name,
            }
            registers[dest] = output
            op = {
                "id": f"step:{line}",
                "line": line,
                "address": addresses.get(line),
                "opcode": code,
                "inputs": inputs,
                "output": output,
            }
            operations.append(op)
            listing.append(
                {
                    "line": line,
                    "address": addresses.get(line),
                    "register": dest,
                    "value_id": output["id"],
                    "name": label,
                    "expression": c_expression(op),
                }
            )
        except ValueError as exc:
            raise ValueError(f"Line {line}: {exc}") from exc
    signature = ", ".join(f"{p['type']} {p['name']}" for p in parameters) or "void"
    header = f"{type_name} compute({signature}) {{"
    statements = [f"    const {type_name} {s['name']} = {s['expression']};" for s in listing]
    code = "\n".join(
        ["#include <stdint.h>", "", header, *statements, f"    return {output['text']};", "}", ""]
    )
    document = {
        "architecture": architecture,
        "width": width,
        "operations": operations,
        "parameters": parameters,
        "values": {},
        "warnings": notes,
        "listing": listing,
        "header": header,
        "code": code,
        "output": output,
        "returned": returned,
    }
    if preview is not None or calculation is not None:
        _numbers(document, preview, calculation)
    return document


def _numbers(document, preview, request):
    """A bounded forward pass over the translator's typed integer assignments."""
    if preview not in (None, "example", "constant"):
        raise ValueError("Unknown preview mode")
    if request is not None and (
        not isinstance(request, dict) or request.keys() - {"value_id", "inputs", "target"}
        or request.get("target") is not None
    ):
        raise ValueError("Only direct integer calculation is available")
    key = document["output"]["id"] if request is None else request.get("value_id")
    ops = document["operations"]
    end = next((i + 1 for i, op in enumerate(ops) if op["output"]["id"] == key), None)
    if end is None:
        raise ValueError("Select a written line")
    ops = ops[:end]
    allowed = {"COPY", "INT_ADD", "INT_SUB", "INT_MULT", "INT_2COMP"}
    if any(op["opcode"] not in allowed for op in ops):
        if request is not None:
            raise ValueError("Only simple integer arithmetic supports calculation")
        document["preview_note"] = "Числовой пример доступен для присваивания, сложения, вычитания и умножения."
        return
    arguments = {
        item["id"]: {"id": item["id"], "name": item["text"], "label": item["text"], "width": 8 * item["size"]}
        for op in ops for item in op["inputs"] if item["id"].startswith("input:")
    }
    if request is None:
        supplied = {name: "0x41" for name in arguments} if preview == "example" else {}
    else:
        supplied = request.get("inputs", {})
    if not isinstance(supplied, dict) or len(supplied) > MAX_INPUTS or supplied.keys() - arguments.keys():
        raise ValueError("Use the listed input register names")
    numbers = {}
    for name, raw in supplied.items():
        if not isinstance(raw, str) or len(raw) > 68:
            raise ValueError("Provide integer text of at most 68 characters")
        numbers[name] = parse_integer(raw.strip().lower(), arguments[name]["width"])
    inputs = {k: hex(v) for k, v in numbers.items()}
    trace = []
    for op in ops:
        args = [int(item["constant"], 16) if item["constant"] is not None else numbers.get(item["id"])
                for item in op["inputs"]]
        if None in args:
            continue  # A later assignment may write an independent constant.
        value = args[0]
        if op["opcode"] == "INT_ADD":
            value += args[1]
        elif op["opcode"] == "INT_SUB":
            value -= args[1]
        elif op["opcode"] == "INT_MULT":
            value *= args[1]
        elif op["opcode"] == "INT_2COMP":
            value = -value
        width = op["output"]["size"] * 8
        value %= 1 << width
        name = op["output"]["id"]
        numbers[name] = value
        trace.append({"id": name, "operation_id": op["id"], "line": op["line"], "address": op["address"],
                      "opcode": op["opcode"], "value": hex(value), "width": width})
    if key not in numbers:
        if request is not None:
            raise ValueError("Введите числа для всех входных регистров выбранного выражения.")
        return
    document["calculation"] = {
        "status": "evaluated", "complete": True, "reason": None, "width": document["width"],
        "arguments": list(arguments.values()),
        "solutions": [{"inputs": inputs, "value": hex(numbers[key]), "trace": trace}],
    }
