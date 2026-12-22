# SPDX-License-Identifier: MIT
"""Read-only search and file positions adapted from ReverseMaxxing 1.5.

Listing searches and source mapping run in the Ghidra process. File offsets and virtual
addresses stay separate, including for older projects whose offsets are hex.
"""
from collections import Counter
import hashlib
import math
import mmap
import re
from pathlib import Path


def entropy(data: bytes) -> float:
    if not data:
        return 0.0
    return round(-sum((n / len(data)) * math.log2(n / len(data)) for n in Counter(data).values()), 4)


def section_statistics(path, sections):
    """Describe file bytes without interpreting them. Ignore alignment padding.

    A zero-fill section has no stored data. For overlapping section tables,
    reuse repeated spans and bound the total number of bytes examined.
    """
    size = Path(path).stat().st_size
    if not size:
        return {"entropy": 0.0, "entropy_map": []}
    step = max(256, math.ceil(size / 128))
    chunks, counts, seen = [], Counter(), {}
    remaining = 2 * size
    with Path(path).open("rb") as stream, mmap.mmap(stream.fileno(), 0, access=mmap.ACCESS_READ) as data:
        for start in range(0, size, step):
            block = data[start:start + step]
            distribution = Counter(block)
            counts.update(distribution)
            length = len(block)
            value = -sum(n / length * math.log2(n / length) for n in distribution.values())
            chunks.append({"offset": hex(start), "size": length, "entropy": round(value, 4)})
        for row in sections:
            start = file_number(row["offset"])
            length = min(row["file_size"], max(0, size - start))
            span = (start, length)
            if span not in seen:
                if length > remaining:
                    row["entropy"] = None
                    row["sha256"] = None
                    continue
                # A memory view avoids copying an entire large section.
                with memoryview(data)[start:start + length] as part:
                    seen[span] = entropy(part), hashlib.sha256(part).hexdigest()
                remaining -= length
            row["entropy"], digest = seen[span]
            # A prefix or zero-fill region is not proof of equal stored contents.
            row["sha256"] = digest if length and length == row["file_size"] else None
    total = -sum(n / size * math.log2(n / size) for n in counts.values())
    return {"entropy": round(total, 4), "entropy_map": chunks}


def strings(data: bytes, limit=20000):
    result = []
    for encoding, pattern in (
        ("ASCII", rb"[\x20-\x7e]{4,}"),
        ("UTF-16LE", rb"(?<![\x20-\x7e])(?:[\x20-\x7e]\x00){4,4096}"),
    ):
        previous_end = -1
        for match in re.finditer(pattern, data):
            # Bound UTF-16 regex memory for large files. A contiguous run is one row.
            continuation = match.start() == previous_end
            previous_end = match.end()
            if continuation:
                continue
            result.append(
                {
                    "offset": hex(match.start()),
                    "encoding": encoding,
                    "value": data[match.start():min(match.end(),match.start()+8192)].decode("ascii" if encoding == "ASCII" else "utf-16le")[:4096],
                }
            )
            if len(result) >= limit:
                return result
    return sorted(result, key=lambda s: int(s["offset"], 16))


def parse_bytes(query):
    raw = query.strip().lower().removeprefix("0x")
    if not re.fullmatch(r"(?:[0-9a-f]{2}\s*)+", raw):
        raise ValueError("Use complete hexadecimal bytes, for example 7f 45 4c 46")
    return bytes.fromhex(raw)


def search_bytes(path, query, start=None, limit=80):
    needle = parse_bytes(query)
    cursor = origin = int(start or "0", 16)
    rows = []
    with Path(path).open("rb") as stream:
        size = stream.seek(0, 2)
        if cursor > size:
            raise ValueError("Search offset is outside this file")
        if cursor + len(needle) <= size:
            with mmap.mmap(stream.fileno(), 0, access=mmap.ACCESS_READ) as data:
                while len(rows) < limit:
                    pos = data.find(needle, cursor)
                    if pos < 0:
                        cursor = size
                        break
                    context = data[pos : pos + max(16, len(needle))]
                    rows.append(
                        {
                            "address": None,
                            "offset": hex(pos),
                            "length": len(needle),
                            "text": context.hex(" "),
                            "symbol": "".join(chr(b) if 32 <= b < 127 else "·" for b in context),
                            "function_name": None,
                            "function_address": None,
                        }
                    )
                    cursor = pos + 1
    more = cursor + len(needle) <= size
    return {
        "items": rows,
        "scanned": (cursor if more else size) - origin,
        "next": hex(cursor) if more else None,
        "kind": "bytes",
        "query": needle.hex(" "),
    }


def parse_integer(text, width):
    """Decimal, 0x hex or 0b binary. Negative values must fit the signed range."""
    value = text.strip().lower()
    if len(value) > 68 or not re.fullmatch(r"[+-]?(?:0x[0-9a-f]+|0b[01]+|[0-9]+)", value):
        raise ValueError("Enter a decimal integer, 0x hexadecimal or 0b binary value")
    number = int(value, 0 if value.lstrip("+-").startswith(("0x", "0b")) else 10)
    if not -(1 << (width - 1)) <= number < (1 << width):
        raise ValueError(f"{text} is outside the {width}-bit range")
    return number % (1 << width)


def search_listing(program, kind, query, start=None, limit=80):
    """A bounded, resumable walk over decoded instructions. No decompilation per match."""
    import time

    from ghidra.program.model.scalar import Scalar
    from .engine_worker import address

    factory = program.getAddressFactory()
    listing = program.getListing()
    functions = program.getFunctionManager()
    symbols = program.getSymbolTable()
    rows, scanned, cursor = [], 0, None
    deadline = time.monotonic() + 10
    needle = "".join(query.lower().split())
    number = parse_integer(query, 64) if kind == "constant" else None
    if kind == "references":
        dest = factory.getAddress(query[2:])
        if dest is None:
            raise ValueError("The target address is outside this program's address space")
        refs = program.getReferenceManager().getReferencesTo(dest)
        # Ghidra does not return references in address order. Use a logical
        # offset for this cursor and skip non-memory sources (e.g. EXTERNAL).
        skip = int(start, 16) if start else 0
        if skip > 100000:
            raise ValueError("Narrow the search after the first 100,000 references")
        items = (
            (r.getFromAddress(), str(r.getReferenceType()))
            for r in refs
            if r.getFromAddress().isMemoryAddress()
        )
    else:
        begin = factory.getAddress(start[2:]) if start else None
        if start and begin is None:
            raise ValueError("The search position is outside this program's address space")
        instructions = listing.getInstructions(begin, True) if begin is not None else listing.getInstructions(True)
        items = ((i.getAddress(), i) for i in instructions)
    for index, (location, item) in enumerate(items):
        if kind == "references" and index < skip:
            continue
        if len(rows) >= limit or scanned >= 100000 or time.monotonic() > deadline:
            if kind != "references" or index <= 100000:
                cursor = hex(index) if kind == "references" else address(location)
            else:
                raise ValueError("More than 100,000 references. Narrow the search.")
            break
        scanned += 1
        label = ""
        if kind == "references":
            label = item
            item = listing.getCodeUnitAt(location)
        elif kind == "constant":
            scalars = (
                obj
                for n in range(item.getNumOperands())
                for obj in item.getOpObjects(n)
                if isinstance(obj, Scalar)
            )
            if not any(
                (
                    int(v.getSignedValue() if needle.startswith("-") else v.getUnsignedValue())
                    & ((1 << 64) - 1)
                )
                == number
                for v in scalars
            ):
                continue
        elif item.getFlowType().isCall():
            targets = (symbols.getPrimarySymbol(dest) for dest in item.getFlows())
            label = " ".join(str(s.getName()) for s in targets if s)
        text = str(item) if item else ""
        if (
            kind == "instruction"
            and needle not in "".join(text.lower().split())
            and needle not in label.lower()
        ):
            continue
        fn = functions.getFunctionContaining(location)
        rows.append(
            {
                "address": address(location),
                "text": text[:512],
                "symbol": label[:256],
                "function_name": str(fn.getName()) if fn else None,
                "function_address": address(fn.getEntryPoint()) if fn else None,
            }
        )
    return {"items": rows, "scanned": scanned, "next": cursor, "kind": kind, "query": query}


def file_number(value):
    """1.5 wrote offsets as hex strings. 1.6 also stores integers."""
    if type(value) is int and value >= 0:
        return value
    if isinstance(value, str) and re.fullmatch(r"0x[0-9a-fA-F]{1,16}", value):
        return int(value, 16)
    raise ValueError("Invalid section position")


def metadata_view(metadata, analysis_base):
    """Translate addresses on a copy, preserving original file offsets."""
    if not metadata:
        return metadata
    original = file_number(metadata.get("imagebase", "0x0"))
    base = file_number(analysis_base) if analysis_base else original
    delta = base - original
    view = dict(metadata)
    if "imagebase" in view:
        view.update(original_imagebase=hex(original), imagebase=hex(base))
    if "entrypoint" in view:
        view["entrypoint"] = hex(file_number(view["entrypoint"]) + delta)
    if "sections" in view:
        rows = []
        for part in metadata["sections"]:
            row = dict(part)
            row["offset"] = file_number(part["offset"])
            start = file_number(part["address"])
            if part.get("mapped", start != 0):
                row["address"] = hex(start + delta)
            rows.append(row)
        view["sections"] = rows
    if delta and "strings" in view:
        view["strings"] = [
            {**row, "address": hex(file_number(row["address"]) + delta)}
            if row.get("address") is not None else row for row in view["strings"]
        ]
    return view


def legacy_metadata(view):
    """Return the 1.5 field spellings while leaving the Studio view intact."""
    result = dict(view)
    if result.get("format") == "Mach-O":
        result["format"] = "MACHO"
    for field in ("architecture", "endianness"):
        if isinstance(result.get(field), str):
            result[field] = result[field].upper()
    if "sections" in result:
        parts = []
        for section in view["sections"]:
            # 1.5 has a fixed record shape. Virtual sizes, segment names and
            # expanded flag lists are still available in the Studio response.
            row = {key: section[key] for key in (
                "name", "address", "rva", "offset", "size", "file_size",
                "mapped", "entropy", "flags", "unusual") if key in section}
            row["offset"] = hex(file_number(row["offset"]))
            if "raw_size" in section:
                row["size"] = section["raw_size"]
            if isinstance(row.get("entropy"), (float,int)):
                row["unusual"] = bool(row.get("size") and row["entropy"] > 7.5)
            parts.append(row)
        result["sections"] = parts
    for key in ("imports", "exports"):
        if key in view:
            result[key] = [
                {"name": row["name"], "address": row.get("raw_address", row.get("address"))}
                for row in view[key]
            ]
    return result


def file_position(metadata, address, total):
    """Map a virtual address only where actual file bytes are present."""
    va = file_number(address)
    for part in (metadata or {}).get("sections", ()):
        start = file_number(part["address"])
        if not part.get("mapped", start != 0):
            continue
        relative = va - start
        if 0 <= relative < part.get("file_size", 0):
            offset = file_number(part["offset"]) + relative
            if offset < total:
                return offset
    raise ValueError("Для этого адреса нет байтов в секциях файла.")



MAX_TOKEN_DETAILS = 4096


def _slice_symbol(token, node, text, big_endian):
    """Recover the whole input of a SUBPIECE rendered as a field access.

    The token can point at the *result* byte, whose symbol is a different
    local or absent. Use only this operation, with a full named input and
    an explicit in-bounds constant slice. SUBPIECE counts discarded bytes
    from the least significant end, regardless of the storage byte order.
    """
    if node is None or big_endian is None:
        return None
    op = token.getPcodeOp()
    if (op is None or str(op.getMnemonic()) != "SUBPIECE" or op.getNumInputs() != 2
            or op.getOutput() != node or node.getDef() != op):
        return None
    whole, skip = op.getInput(0), op.getInput(1)
    if whole is None or skip is None or not skip.isConstant():
        return None
    high = whole.getHigh()
    symbol = high.getSymbol() if high is not None else None
    if symbol is None or str(symbol.getName()) != text or int(high.getOffset()) not in (-1, 0):
        return None
    dtype = symbol.getDataType()
    total, length, low = int(whole.getSize()), int(node.getSize()), int(skip.getOffset())
    if (dtype is None or int(dtype.getLength()) != total or not 0 < length < total
            or not 0 <= low <= total - length):
        return None
    return symbol, total - length - low if big_endian else low


def _token_evidence(token, kind, item, type_ref, address, big_endian=None):
    """Add evidence from this exact token only, never from a nearby instruction.

    getScalar().isSigned() defaults to true for some non-integer data types.
    Keep the bit pattern separate from the type graph and the printed literal.
    """
    if kind == "ClangFuncNameToken":
        op = token.getPcodeOp()
        if op is not None and str(op.getMnemonic()) == "CALL" and op.getNumInputs():
            dest = op.getInput(0).getAddress()
            if dest is not None and dest.isMemoryAddress():
                item["callee"] = address(dest)
        return
    dtype = None
    if kind == "ClangFieldToken":
        item["kind"] = "field"
        offset = int(token.getOffset())
        if offset >= 0:
            item["field_offset"] = offset
        # A field's data type is the containing record, not the field type.
        op = token.getPcodeOp()
        if item["address"] is None and op is not None:
            location = op.getSeqnum().getTarget()
            if location is not None and location.isMemoryAddress():
                item["address"] = address(location)
                item["location_source"] = "pcode"
        dtype = token.getDataType()
    elif kind == "ClangTypeToken":
        item["kind"] = "type"
        dtype = token.getDataType()
    elif kind == "ClangVariableToken":
        if item["kind"] == "literal":
            scalar = token.getScalar()
            if scalar is not None:
                bits = int(scalar.bitLength())
                if 1 <= bits <= 64:
                    # JPype exposes Java's unsigned 64-bit value as a signed long.
                    raw = int(scalar.getUnsignedValue()) & ((1 << bits) - 1)
                    item["scalar"] = {"bits": bits, "raw": hex(raw)}
        varnode = token.getVarnode()
        high = varnode.getHigh() if varnode is not None else None
        if high is not None:
            dtype = high.getDataType()
    if type_ref is not None and dtype is not None:
        ref = type_ref(dtype)
        if ref is not None:
            item["parent_ref" if kind == "ClangFieldToken" else "type_ref"] = ref
    if kind == "ClangVariableToken" and item["kind"] == "variable" and type_ref is not None:
        # In color.blue the varnode on "color" can describe just one byte.
        # Keep the enclosing symbol's type as separate evidence. Passing null
        # permits direct links (including declarations), never address lookup.
        symbol = token.getHighSymbol(None)
        # For the RHS of "tmp = color.blue", a COPY may point at the
        # destination symbol tmp. That is not the declaration of color.
        piece = None
        if symbol is None or str(symbol.getName()) != item["text"]:
            piece = _slice_symbol(token, varnode, item["text"], big_endian)
            if piece is None:
                return
            symbol = piece[0]
        symbol_type = symbol.getDataType()
        symbol_ref = type_ref(symbol_type) if symbol_type is not None else None
        if symbol_ref is None:
            return
        item["symbol_ref"] = symbol_ref
        if piece is not None:
            item["symbol_offset"] = piece[1]
            item["symbol_source"] = "SUBPIECE"
        elif high is not None:
            offset = int(high.getOffset())
            if offset >= 0 and 0 < int(varnode.getSize()) <= int(symbol_type.getLength()) - offset:
                item["symbol_offset"] = offset
        # Store the engine identity as a decimal string. It can be wider
        # than a JS number. A type or a matching name alone cannot bind uses.
        if symbol.isParameter():
            ordinal = int(symbol.getCategoryIndex())
            if 0 <= ordinal < 512:
                item["parameter_symbol"] = str(symbol.getId())
                item["parameter"] = ordinal


def code_tokens(function, markup, pseudocode, *, type_ref=None):
    """Match the same pretty-printer and name normalization as DecompileResults.

    Columns are one-based UTF-16 offsets, end exclusive, like Monaco. A token
    without an instruction (e.g. a declaration) never borrows a nearby address.
    """
    from .engine_worker import address
    from ghidra.app.decompiler import ClangToken, ClangVariableToken, PrettyPrinter
    from ghidra.program.model.symbol import IllegalCharCppTransformer

    transform = IllegalCharCppTransformer()
    lines = PrettyPrinter(function, markup, transform).getLines()
    big_endian = bool(function.getProgram().getLanguage().isBigEndian())
    raw = pseudocode.replace("\r\n", "\n").split("\n")
    tokens, skipped = [], 0
    remaining = MAX_TOKEN_DETAILS
    partial = False
    for number, line in enumerate(lines, 1):
        pieces = [str(line.getIndentString())]
        column = 1 + len(pieces[0])
        row = []
        for token in line.getAllTokens():
            kind = str(token.getClass().getSimpleName())
            text = str(token.getText())
            syntax = None
            if (
                kind
                in {
                    "ClangFuncNameToken",
                    "ClangVariableToken",
                    "ClangTypeToken",
                    "ClangFieldToken",
                    "ClangLabelToken",
                }
            ):
                syntax = token.getSyntaxType()
                if syntax != ClangToken.CONST_COLOR:
                    text = str(transform.simplify(text))
            pieces.append(text)
            start = column
            column += len(text) if text.isascii() else len(text.encode("utf-16-le")) // 2
            if not text.strip():
                continue
            if syntax is None:
                syntax = token.getSyntaxType()
            low = token.getMinAddress()
            item = {
                "line": number,
                "column": start,
                "end_column": column,
                "text": text,
                "address": address(low) if low is not None else None,
                "kind": {0: "keyword", 1: "comment", 2: "type", 3: "function", 5: "literal"}.get(
                    syntax, "syntax"
                ),
            }
            if isinstance(token, ClangVariableToken):
                item["kind"] = "literal" if syntax == ClangToken.CONST_COLOR else "variable"
            if kind in ("ClangVariableToken", "ClangTypeToken", "ClangFieldToken", "ClangFuncNameToken"):
                if remaining:
                    remaining -= 1
                    try:
                        _token_evidence(token, kind, item, type_ref, address, big_endian)
                    except Exception:
                        # Optional engine metadata must not erase a valid mapping.
                        partial = True
                else:
                    partial = True
            if low is not None or item["kind"] != "syntax":
                row.append(item)
        if number <= len(raw) and raw[number - 1] == "".join(pieces):
            tokens.extend(row)
        else:
            skipped += 1
    return tokens, skipped, partial


def file_text(path, metadata):
    """Local 1.5 text and byte statistics, calculated only on explicit request."""
    with Path(path).open("rb") as stream, mmap.mmap(stream.fileno(), 0, access=mmap.ACCESS_READ) as data:
        step = max(256, math.ceil(len(data) / 128))
        chunks = [{"offset":hex(i), "size":min(step,len(data)-i), "entropy":entropy(data[i:i+step])}
                  for i in range(0,len(data),step)]
        extracted = strings(data)
        # Resolve offsets once per section. Sorted positions preserve 1.5's first match
        # for overlaps, including when the string limit stops extraction early.
        from bisect import bisect_left
        ordered = sorted((int(s["offset"],16),i) for i,s in enumerate(extracted))
        for s in extracted:
            s["address"] = None
        for section in metadata.get("sections", []):
            if not section.get("mapped"):
                continue
            start = file_number(section["offset"])
            end = start + section["file_size"]
            lo, hi = bisect_left(ordered,(start,)),bisect_left(ordered,(end,))
            for offset,i in ordered[lo:hi]:
                extracted[i]["address"] = hex(file_number(section["address"]) + offset - start)
            del ordered[lo:hi]
            if not ordered:
                break
        with memoryview(data) as view:
            return dict(entropy=entropy(view), entropy_map=chunks, strings=extracted,
                        strings_truncated=len(extracted)>=20000)

