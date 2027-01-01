# SPDX-License-Identifier: MIT
"""Bounded integer previews of recorded High P-code. Never executes a binary.

Values supplied by the user are hypothetical bit patterns. Each step retains
its operation and instruction address so the calculation can be inspected.
"""
import re

from .deep_facts_flow import Flow

_MAX_STEPS = 96
_MAX_DEPTH = 24
_NUMBER = re.compile(r"-?(?:0|[1-9][0-9]{0,19}|0x[0-9a-fA-F]{1,16}|0b[01]{1,64})")
_INDEX = re.compile(r"(?:0|[1-9][0-9]{0,2})")


def _signed(value, bits):
    return value - (1 << bits) if value & (1 << (bits - 1)) else value


def _formats(value, bits):
    return dict(bits=bits, decimal=str(value), signed=str(_signed(value, bits)),
                hex=hex(value), binary="0b" + format(value, f"0{bits}b"))


def _parse(text, bits):
    if not isinstance(text, str) or not _NUMBER.fullmatch(text):
        raise ValueError("Use an exact decimal, hexadecimal or binary integer.")
    negative = text.startswith("-")
    magnitude = text[1:] if negative else text
    value = int(magnitude, 16 if magnitude.startswith("0x") else 2 if magnitude.startswith("0b") else 10)
    value = -value if negative else value
    if not -(1 << (bits - 1)) <= value < (1 << bits):
        raise ValueError("The input does not fit the recorded parameter width.")
    return value % (1 << bits)


def _calculate(code, width, args):
    """Evaluate only explicitly supported integer operations on bit vectors."""
    if not 1 <= width <= 64:
        raise ValueError("unsupported-width")
    mask = (1 << width) - 1
    if code in ("COPY", "CAST", "INT_ZEXT", "INT_SEXT") and len(args) == 1:
        value, bits = args[0]
        if code in ("COPY", "CAST") and bits != width or code in ("INT_ZEXT", "INT_SEXT") and bits >= width:
            raise ValueError("operand-width")
        return (_signed(value, bits) if code == "INT_SEXT" else value) & mask
    if len(args) != 2:
        raise ValueError("unsupported-operation")
    (a, ab), (b, bb) = args
    if code in ("INT_EQUAL", "INT_NOTEQUAL", "INT_LESS", "INT_LESSEQUAL", "INT_SLESS", "INT_SLESSEQUAL"):
        if ab != bb or width != 8:
            raise ValueError("operand-width")
        if code in ("INT_SLESS", "INT_SLESSEQUAL"):
            a, b = _signed(a, ab), _signed(b, bb)
        return int({"INT_EQUAL": a == b, "INT_NOTEQUAL": a != b, "INT_LESS": a < b,
                    "INT_LESSEQUAL": a <= b, "INT_SLESS": a < b, "INT_SLESSEQUAL": a <= b}[code])
    if ab != width or (code not in ("INT_LEFT", "INT_RIGHT", "INT_SRIGHT") and bb != width):
        raise ValueError("operand-width")
    if code == "INT_ADD":
        result = a + b
    elif code == "INT_SUB":
        result = a - b
    elif code == "INT_MULT":
        result = a * b
    elif code == "INT_AND":
        result = a & b
    elif code == "INT_OR":
        result = a | b
    elif code == "INT_XOR":
        result = a ^ b
    elif code == "INT_LEFT":
        result = 0 if b >= width else a << b
    elif code == "INT_RIGHT":
        result = 0 if b >= width else a >> b
    elif code == "INT_SRIGHT":
        result = _signed(a, width) >> min(b, width)
    elif code in ("INT_DIV", "INT_REM", "INT_SDIV", "INT_SREM"):
        if code in ("INT_SDIV", "INT_SREM"):
            a, b = _signed(a, width), _signed(b, width)
        if not b or a == -(1 << (width - 1)) and b == -1:
            raise ValueError("undefined-division")
        quotient = (abs(a) // abs(b)) * (-1 if (a < 0) != (b < 0) else 1)
        result = quotient if code.endswith("DIV") else a - quotient * b
    else:
        raise ValueError("unsupported-operation")
    return result & mask


def preview(body, *, operation=None, parameter=None, inputs=None):
    """Evaluate a selected SSA value from explicit inputs and recorded literals.

    Loads, calls, joins and missing definitions remain unknown. The trace is
    ordered by dependency, and every value is scoped to its recorded width.
    """
    if (operation is None) == (parameter is None):
        raise ValueError("Choose one operation or parameter.")
    if operation is not None and (not isinstance(operation, str) or
            not re.fullmatch(r"0x[0-9a-f]{1,16}:-?[0-9]{1,10}", operation)):
        raise ValueError("Invalid operation.")
    if parameter is not None and (type(parameter) is not int or not 0 <= parameter < 512):
        raise ValueError("Invalid parameter.")
    if inputs is None:
        inputs = {}
    if not isinstance(inputs, dict) or len(inputs) > 32:
        raise ValueError("Provide at most 32 parameter values.")
    flow = Flow(body)
    supplied = {}
    for key, text in inputs.items():
        if not isinstance(key, str) or not _INDEX.fullmatch(key) or int(key) not in flow.parameters:
            raise ValueError("Unknown parameter.")
        index = int(key)
        bits = flow.parameters[index]["size"] * 8
        if bits not in (8, 16, 32, 64):
            raise ValueError("Only 8, 16, 32 and 64 bit inputs are supported.")
        supplied[index] = (_parse(text, bits), bits)
    steps, cache, reasons = [], {}, set()
    visits = 0

    def operand(arg, path):
        nonlocal visits
        visits += 1
        if visits > _MAX_STEPS * 4 or len(path) >= _MAX_DEPTH:
            reasons.add("trace-limit")
            return None
        bits = arg["bits"]
        if bits > 64 or bits not in (8, 16, 32, 64):
            # Comparison results are one byte. Other widths stay unknown.
            reasons.add("unsupported-width")
            return None
        if "raw" in arg:
            return int(arg["raw"], 16), bits
        if "parameter" in arg:
            index = arg["parameter"]
            if index not in supplied:
                reasons.add("input-required")
            return supplied.get(index)
        key = arg.get("source")
        if key in path:
            reasons.add("cycle")
            return None
        if key in cache:
            return cache[key]
        op = flow.operations.get(key)
        if not op or "inputs" not in op or op["width"] != bits:
            reasons.add("definition-unavailable")
            return None
        if op["opcode"] in ("CALL", "CALLIND", "LOAD", "STORE", "MULTIEQUAL", "INDIRECT"):
            reasons.add("boundary-" + op["opcode"].lower())
            return None
        values = [operand(x, (*path, key)) for x in op["inputs"]]
        if any(x is None for x in values):
            return None
        try:
            value = _calculate(op["opcode"], bits, values)
        except ValueError as exc:
            reasons.add(str(exc))
            return None
        if len(steps) >= _MAX_STEPS:
            reasons.add("trace-limit")
            return None
        result = (value, bits)
        cache[key] = result
        steps.append(dict(operation=key, address=op["address"], opcode=op["opcode"],
                          lines=sorted(flow.lines.get(op["address"], ()))[:8],
                          inputs=[_formats(*x) for x in values], value=_formats(*result)))
        return result

    if parameter is not None:
        record = flow.parameters.get(parameter)
        if not record or record["size"] * 8 not in (8, 16, 32, 64):
            reasons.add("parameter-unavailable")
            value = None
        else:
            value = operand(dict(bits=record["size"] * 8, parameter=parameter), ())
    else:
        op = flow.operations.get(operation)
        if not op or not op["width"]:
            reasons.add("definition-unavailable")
            value = None
        else:
            value = operand(dict(bits=op["width"], source=operation), ())
    reasons.update(flow.reasons)
    return dict(version=1, origin="hypothetical-inputs-and-recorded-p-code",
                value=_formats(*value) if value is not None else None, steps=steps,
                reasons=sorted(reasons), partial=bool(reasons))
