# SPDX-License-Identifier: MIT
"""Capture a bounded operand table alongside a Deep body's High P-code.

The existing operation ID identifies an instruction, block, opcode and result
width. This companion table adds input widths, exact bit patterns and a short
local SSA edge. It never copies names from the program or follows a pointer.
All output remains disposable. The function and program stay read-only.
"""
from collections import Counter
import json


_MAX_BYTES = 192 * 1024
_MAX_ROWS = 1024
_MAX_INPUTS = 4096
_MAX_ARITY = 32
_MASK = (1 << 64) - 1


def _address(location):
    if location is not None and location.isMemoryAddress():
        return hex(int(location.getOffset()) & _MASK)
    return None


def _id(op, listed):
    seq = op.getSeqnum()
    address = _address(seq.getTarget())
    if address is None or address not in listed:
        return None
    return f"{address}:{int(seq.getTime())}"


def _parameters(parameters):
    positions = Counter(p["index"] for p in parameters)
    symbols = Counter(p["symbol_id"] for p in parameters)
    return {p["symbol_id"]: p for p in parameters if p["index"] >= 0 and
            positions[p["index"]] == symbols[p["symbol_id"]] == 1}


def _input(node, params, listed):
    size = int(node.getSize())
    if not 1 <= size <= 4096:
        raise ValueError("Unsupported operand size")
    result = {"bits": 8 * size}
    if node.isConstant():
        if size <= 8:
            result["raw"] = hex(int(node.getOffset()) & ((1 << (8 * size)) - 1))
        return result
    defining = node.getDef()
    if defining is not None and not node.isInput():
        output = defining.getOutput()
        if (output is not None and output.getSize() == size and
                output.getUniqueId() == node.getUniqueId()):
            identity = _id(defining, listed)
            if identity is not None:
                result["source"] = identity
    elif defining is None and node.isInput():
        high = node.getHigh()
        symbol = high.getSymbol() if high is not None else None
        if symbol is not None and symbol.isParameter() and symbol.getSize() == size:
            p = params.get(str(symbol.getId()))
            if p and p["size"] == size and p["index"] == symbol.getCategoryIndex():
                result["parameter"] = p["index"]
    return result


def describe_flow(high, parameters, listed):
    """Return a JSON companion. Malformed or clipped data leaves a partial prefix."""
    rows = []
    flow = {"version": 1, "partial": False, "operations": rows}
    # The prefix and partial marker consume fewer than 128 bytes. All row
    # values are integers, ASCII tags or hex strings. Budget the default JSON
    # encoding, which includes whitespace after commas and colons.
    room = _MAX_BYTES - 128
    left = _MAX_INPUTS
    if high is None:
        return dict(flow, partial=True)
    try:
        params = _parameters(parameters)
        for i, op in enumerate(high.getPcodeOps()):
            if i >= _MAX_ROWS:
                flow["partial"] = True
                break
            try:
                count = int(op.getNumInputs())
                identity = _id(op, listed)
                if identity is None or not 0 <= count <= _MAX_ARITY:
                    flow["partial"] = True
                    continue
                left -= count
                if left < 0:
                    flow["partial"] = True
                    break
                row = {"id": identity, "inputs": [_input(op.getInput(j), params, listed)
                                                  for j in range(count)]}
                if count and str(op.getMnemonic()) == "CALL":
                    target = _address(op.getInput(0).getAddress())
                    if target is not None:
                        row["target"] = target
                room -= len(json.dumps(row)) + 2
                if room < 0:
                    flow["partial"] = True
                    break
                rows.append(row)
            except Exception:
                # Some extension opcodes have inaccessible operands.
                flow["partial"] = True
    except Exception:
        # A failed Java iterator can follow several valid observations.
        flow["partial"] = True
    return flow
