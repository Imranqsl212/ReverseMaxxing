# SPDX-License-Identifier: MIT
"""Compare a scalar result in completed local projects, without opening inputs.

Accept one unambiguous, fixed-width unsigned computation on the first argument.
Use existing Ghidra High operations, module-scoped bindings and stored bodies.
The argument is the parameter at the call, not an inferred application setting.
"""
import json
import re
import zlib

from .deep_store import project

_OPS = {"INT_MULT": "mul", "INT_ADD": "add", "INT_SUB": "sub", "INT_DIV": "div",
        "INT_RIGHT": "shr", "INT_LEFT": "shl", "INT_AND": "and", "INT_OR": "or", "INT_XOR": "xor"}
_COMMUTE = {"mul", "add", "and", "or", "xor"}
_MAX_BODY = 512 * 1024


def _require(ok):
    if not ok:
        raise ValueError("Unsupported or incomplete value flow.")


def _nodes(body):
    flow = body["flow"]
    _require(body["status"] == "ok" and not body["clipped"] and not body["listing_clipped"]
             and body.get("high_available") is True and not body["profile_clipped"]
             and flow["version"] == 1 and not flow["partial"] and len(body["high_operations"]) <= 512)
    ops = {r["id"]: r for r in body["high_operations"]}
    args = {r["id"]: r for r in flow["operations"]}
    _require(ops.keys() == args.keys() and len(ops) == len(body["high_operations"])
             and len(args) == len(flow["operations"]))
    listed = {ins["address"] for ins in body["instructions"]}
    base = int(body["imagebase"], 16)
    for key, op in ops.items():
        _require(op["address"] in listed and re.fullmatch(r"0x[0-9a-f]{1,16}:-?[0-9]{1,10}", key)
                 and key.split(":")[0] == op["address"] and int(op["address"], 16) >= base)
        for arg in args[key]["inputs"]:
            _require(sum(k in arg for k in ("source", "raw", "parameter")) <= 1)
            if "source" in arg:
                _require(arg["source"] in ops and arg["bits"] == ops[arg["source"]]["width"])
    return ops, args


def expression(body):
    """Return a normalized bit-vector model and its unmodified operation anchors."""
    ops, args = _nodes(body)
    ends = [k for k, op in ops.items() if op["opcode"] == "RETURN"]
    _require(len(ends) == 1 and len(body["cfg"]["nodes"]) == 1 and not body["cfg"]["edges"])
    _require(len(body["parameters"]) == 1 and body["parameters"][0]["index"] == 0)
    ret = args[ends[0]]["inputs"]
    _require(len(ret) == 2)
    value = ret[1]
    bits = value["bits"]
    _require(bits in (8, 16, 32, 64) and body["parameters"][0]["size"] * 8 == bits)
    visited = set(ends)
    anchors = []
    steps = []
    while "source" in value:
        _require(set(value) == {"bits", "source"})
        key = value["source"]
        _require(key not in visited and len(visited) <= 48 and value["bits"] == bits)
        visited.add(key)
        node = ops[key]
        operands = args[key]["inputs"]
        _require(node["width"] == bits and all(v["bits"] == bits for v in operands))
        if node["opcode"] in ("COPY", "CAST"):
            _require(len(operands) == 1)
            value = operands[0]
            continue
        op = _OPS.get(node["opcode"])
        _require(op and len(operands) == 2 and len(steps) < 32)
        value, constant = operands
        if op in _COMMUTE and "raw" in value:
            value, constant = constant, value
        _require(set(constant) == {"bits", "raw"} and re.fullmatch("0x[0-9a-fA-F]{1,16}", constant["raw"]))
        k = int(constant["raw"], 16)
        _require(k < 1 << bits and (op != "div" or k > 0) and (op not in ("shr", "shl") or k < bits))
        if op == "shr":  # Logical right shift on a bit-vector is unsigned division.
            op, k = "div", 1 << k
        steps.append([op, str(k)])
        anchors.append({"rva": hex(int(node["address"], 16) - int(body["imagebase"], 16)),
                        "opcode": node["opcode"]})
    _require(steps and visited == ops.keys() and value == {"bits": bits, "parameter": 0})
    steps.reverse()
    anchors.reverse()
    # Align a missing offset for comparison. Never assign the identity an address.
    if [s[0] for s in steps] == ["mul", "div"]:
        steps.insert(1, ["add", "0"])
        anchors.insert(1, {"rva": None, "opcode": "identity"})
    return {"bits": bits, "signed": False, "steps": steps}, anchors


def _body(db, mid, rva):
    record = db.execute("""SELECT f.name,b.payload FROM functions f JOIN bodies b USING(fid)
        WHERE f.mid=? AND f.rva=? AND f.status='ok' AND length(b.payload)<=?""",
                        (mid, rva, _MAX_BODY)).fetchone()
    _require(record is not None)
    dec = zlib.decompressobj()
    data = dec.decompress(record["payload"], _MAX_BODY + 1)
    _require(dec.eof and not dec.unused_data and len(data) <= _MAX_BODY)
    body = json.loads(data)
    _require(int(body["address"], 16) - int(body["imagebase"], 16) == int(rva, 16))
    return record["name"], body


def _narrow_argument(architecture, caller, call_address, callee):
    """Require an immediate x0 write before BL and a demonstrated read of w0.

    AAPCS64 C.9. The comparison input remains the unsigned parameter as
    consumed in the library. No assumption about the caller's upper bits.
    """
    if architecture != "arm64":
        return False
    listing = caller["instructions"]
    sites = [i for i, ins in enumerate(listing) if ins["address"] == call_address]
    if len(sites) != 1 or not sites[0]:
        return False
    i = sites[0]
    prev, branch = listing[i-1:i+1]
    if (branch["mnemonic"] != "bl" or int(prev["address"], 16) + 4 != int(call_address, 16)
            or not re.fullmatch(r"mov\s+x0,\s*x(?:[1-9]|[12][0-9]|30)", prev["text"])):
        return False
    for ins in callee["instructions"][:8]:
        text = ins["text"]
        if re.search(r"\b[wx]0\b", text):
            return bool(re.fullmatch(r"str\s+w0,\s*\[sp(?:,\s*#(?:0x)?[0-9a-f]+)?\]", text)
                        or re.match(r"(?:lsl|lsr|mul|add|sub|madd|and|eor|orr)\s+w[0-9]+,\s*w0(?:,|$)", text))
        if not re.fullmatch(r"(?:sub\s+sp,\s*sp|mov\s+w[0-9]+),\s*#(?:0x)?[0-9a-f]+", text):
            return False
    return False


def _variant(db, row):
    source, target = row["mid"], row["target_mid"]
    name, caller = _body(db, source, row["source"])
    callee_name, callee = _body(db, target, row["target_rva"])
    model, anchors = expression(callee)
    ops, args = _nodes(caller)
    base = int(caller["imagebase"], 16)
    calls = [key for key, op in ops.items() if op["opcode"] == "CALL"
             and int(op["address"], 16) == base + int(row["site"], 16)]
    _require(len(calls) == 1)
    call = calls[0]
    params = args[call]["inputs"]
    _require(len(params) == 2 and model["bits"] == ops[call]["width"]
             and any(key in params[1] for key in ("parameter", "source", "raw"))
             and int(args[call]["target"], 16) == base + int(row["target"], 16))
    narrowed = params[1]["bits"] != model["bits"]
    if narrowed:
        _require(params[1]["bits"] == 64 and model["bits"] == 32
                 and _narrow_argument(row["architecture"], caller, ops[call]["address"], callee))
    # Only claim a result at this immediate use. A downstream transformation,
    # an unobserved application setting or an indirect call needs more evidence.
    uses = [(key, slot) for key, node in args.items() for slot, value in enumerate(node["inputs"])
            if value.get("source") == call and value.get("bits") == model["bits"]]
    _require(len(uses) == 1)
    use, slot = uses[0]
    _require(ops[use]["opcode"] in {"RETURN", "CALL"} and slot > 0)
    addresses = [int(ins["address"], 16) for ins in caller["instructions"]]
    _require(int(ops[call]["address"], 16) in addresses and int(ops[use]["address"], 16) in addresses)
    files = {row["source_name"]: row["source_hash"], row["target_name"]: row["target_hash"]}
    _require(len(files) == 2 and row["source_hash"] != row["target_hash"])
    link = dict(callerModule=row["source_hash"], calleeModule=row["target_hash"],
                callRva=row["site"], entryRva=row["target_rva"], status="linked",
                argument=1, useRva=hex(int(ops[use]["address"], 16)-base), useSlot=slot)
    if narrowed:
        link["parameterView"] = "arm64-x0-low32"
    def lines(body):
        return body["pseudocode"] + "\n" + "\n".join(i["address"]+"  "+i["text"] for i in body["instructions"])
    listing = lines(caller) + "\n\n" + lines(callee)
    _require(len(listing.encode()) <= 16384)
    evidence = dict(caller=name, callee=callee_name, site=row["site"], link=link,
                    listing=listing, anchors=anchors, architecture=row["architecture"],
                    callerBase=caller["imagebase"], calleeBase=callee["imagebase"],
                    origin="Studio Deep · Ghidra High P-code · static, unsigned argument 1 → return")
    return dict(id=str(row["eid"]), label=f"{name} +{row['site']} → {callee_name} · {row['target_name']}",
                files=files, evidence=evidence, model=model)


def variants(db, pid):
    """Read a capped page of already resolved direct calls via import stubs."""
    info = project(db, pid)
    if info["status"] != "complete" or not info["linked"]:
        return dict(projectId=pid, variants=[], partial=True, reason="Complete the project and its module links first.")
    rows = db.execute("""SELECT d.eid,d.mid,d.source,d.site,d.target,b.target_mid,b.target_rva,
        ma.name source_name,mb.name target_name,a.sha256 source_hash,z.sha256 target_hash,a.architecture
        FROM bindings b JOIN edges i ON b.eid=i.eid
        JOIN edges d ON d.mid=i.mid AND d.target=i.source
        JOIN members ma ON ma.pid=b.pid AND ma.mid=d.mid
        JOIN members mb ON mb.pid=b.pid AND mb.mid=b.target_mid
        JOIN modules a ON a.mid=d.mid JOIN modules z ON z.mid=b.target_mid
        WHERE b.pid=? AND b.status='linked' AND d.kind='direct' AND i.kind='import'
        AND i.symbol=d.symbol AND i.symbol!='' AND a.architecture=z.architecture
        AND NOT EXISTS (SELECT 1 FROM edges e WHERE e.mid=i.mid AND e.source=i.source
                        AND e.kind='import' AND e.eid<>i.eid) LIMIT 65""",
                      (pid,)).fetchall()
    candidates = []
    for row in rows[:64]:
        if len(candidates) >= 12:
            break
        try:
            candidate = _variant(db, row)
            if len(json.dumps(candidate)) <= 64000:
                candidates.append(candidate)
        except (ValueError, KeyError, TypeError, IndexError, AttributeError, OverflowError, RecursionError, zlib.error):
            continue
    return dict(projectId=pid, variants=candidates, partial=not candidates or len(rows) != len(candidates),
                profile=info["profile"], revision=info["revision"],
                reason="" if candidates else "No supported single-argument integer result with a verified module link.")
