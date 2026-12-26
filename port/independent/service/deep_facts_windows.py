# SPDX-License-Identifier: MIT
"""One observed parameter subrange in a checked, local direct call.

An address derived by a fixed addition can name part of a flat array, a
member of another object or an unrelated view. Preserve the byte arithmetic
and two or more reads. It does not establish a source declaration.
"""

from .deep_facts_observations import _constant


__all__ = ["forwarded_subranges"]

_LIMIT = 1 << 20
_MAX_PATH = 8


def _offset(op):
    code, args = op["opcode"], op["inputs"]
    if code == "INT_ADD" and len(args) == 2 and "raw" in args[0]:
        args = [args[1], args[0]]
    if (code in ("INT_ADD", "PTRSUB") and len(args) == 2
            and args[0]["bits"] == 64 and args[1]["bits"] == 64):
        delta = _constant(args[1])
    elif code == "PTRADD" and len(args) == 3 and args[0]["bits"] == 64:
        units, scale = _constant(args[1]), _constant(args[2])
        if units is None or scale is None or not 0 < scale <= _LIMIT or not 0 < units <= _LIMIT:
            return
        delta = units * scale
    else:
        return
    if delta is not None and 0 < delta <= _LIMIT:
        return args[0], delta


def _forward(left, arg):
    seen, delta, cast = [], None, False
    while "source" in arg:
        key = arg["source"]
        if key in seen or len(seen) >= _MAX_PATH or arg["bits"] != 64:
            return
        step = left.ops[key]
        seen.append(key)
        if step["opcode"] in ("COPY", "CAST"):
            cast |= step["opcode"] == "CAST"
            arg = step["inputs"][0]
        elif delta is None:
            offset = _offset(step)
            if not offset:
                return
            arg, delta = offset
        else:
            return
    index = arg.get("parameter")
    if (delta is not None and index is not None and arg["bits"] == 64 and left.eligible(index)
            and left.values[index]["baseline"]["bits"] == 64):
        return index, delta, [left.flow.location(left.ops[k]) for k in reversed(seen)], cast or bool(arg.get("cast"))


def _reads(right, slot, delta):
    fields = right.regions(slot)
    if not fields or len({f["offset"] for f in fields}) < 2:
        return
    sites = []
    for field in fields:
        offset, size = field["offset"], field["size"]
        if (field["kind"] != "read" or size not in (1, 2, 4, 8)
                or delta + offset + size > _LIMIT):
            return
        op = right.ops[field["operation"]]
        sites.append(dict(right.flow.location(op), offset=offset, size_bytes=size,
                          caller_offset=delta + offset))
    return sites


def forwarded_subranges(left, right, call):
    """Use indices and arguments already verified for this single call site."""
    args = call["inputs"][1:]
    for slot, arg in enumerate(args):
        if arg["bits"] != 64:
            continue
        value = _forward(left, arg)
        if not value:
            continue
        index, delta, via, cast = value
        sites = _reads(right, slot, delta)
        if sites:
            yield dict(kind="forwarded-subrange", caller_parameter=index,
                       callee_parameter=slot, delta=delta, bits=64, via=via, cast=cast,
                       call=left.flow.location(call), target=call["target"], sites=sites)
