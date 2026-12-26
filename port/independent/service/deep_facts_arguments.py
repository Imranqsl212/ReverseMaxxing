# SPDX-License-Identifier: MIT
"""A single recorded arm64 argument, through a bound import, to an integer use.

Only the observed operand is described. In particular, a predicate over the
possible bits of that operand says nothing about whether a branch executed,
which library ran, or the declaration and return value of either function.
"""
import json
import re
import zlib

from .deep_facts_observations import (_HEX, _MAX_BYTES, _MAX_ITEMS, _SHA, _Unavailable,
                                      _View, _require, body_observations)
from .deep_facts_results import _address, _read, _same_image
from .deep_index import identity

__all__ = ["with_argument_path"]

_CALLER = {"CALL", "INT_AND", "RETURN"}
_COMPARE = {"INT_LESS", "INT_LESSEQUAL"}
_USES = _COMPARE | {"INT_DIV", "INT_RIGHT", "INT_AND"}
_PROVIDER = _USES | {"RETURN", "COPY", "INT_ZEXT", "INT_ADD", "CBRANCH", "BRANCH", "MULTIEQUAL"}
_EDGE = """SELECT e.eid,e.kind,e.site,e.target,
            CASE WHEN length(CAST(e.symbol AS blob))<=1024 THEN e.symbol END AS symbol,
            CASE WHEN length(CAST(e.library AS blob))<=1024 THEN e.library END AS library,
            CASE WHEN length(CAST(e.raw AS blob))<=8192 THEN e.raw END AS raw,
            b.status,b.target_mid,b.target_rva,
            CASE WHEN length(CAST(b.candidates AS blob))<=16384 THEN b.candidates END AS info
           FROM edges e INDEXED BY edge_source
           LEFT JOIN bindings b ON b.pid=? AND b.eid=e.eid
           WHERE e.mid=? AND e.source=? ORDER BY e.eid LIMIT 2"""
_ENTRY = """SELECT m.mid,m.profile,m.format,m.architecture,m.sha256,m.metadata,
                   f.rva,f.address,f.name,f.thunk,f.exported
            FROM members s JOIN modules m USING(mid) JOIN projects p ON p.id=s.pid
            JOIN functions f USING(mid)
            WHERE s.pid=? AND s.mid=? AND f.rva=? AND f.status='ok'
              AND m.profile=p.profile AND p.linked=1 AND p.ready=1
              AND m.stage IN ('bodies','complete') AND m.blocked=0 AND m.incomplete=0
              AND length(CAST(m.metadata AS blob))<=16384 AND length(CAST(f.name AS blob))<=1024"""


def _check(condition):
    _require(condition, "argument-path-unavailable")


def _ref(image, fn):
    return dict(module=image["mid"], module_sha256=image["sha256"], rva=fn["rva"], address=fn["address"])


def _edge(db, pid, point, kind):
    row, = db.execute(_EDGE, (pid, point["module"], point["rva"])).fetchall()
    raw = json.loads(row["raw"])
    _check(raw["computed"] is False and raw["kind"] == row["kind"] == kind and
           raw["site"] == row["site"] and raw["target"] == row["target"] and
           raw["source"] == point["rva"] and raw["symbol"] == row["symbol"]
           and raw["library"] == row["library"])
    return row, raw


def _binding(db, pid, image, source, edge, bridge):
    row, raw = _edge(db, pid, source, "direct")
    _check(row["eid"] == edge["id"] and row["site"] == edge["site"] and row["status"] is None
           and raw["via_thunk"] == raw["target"] == bridge["rva"] and raw["symbol"] == edge["symbol"])
    # Older snapshots recorded just the call instruction. The actual BL is
    # checked independently of the description in either generation.
    _check((raw["origin"] == "Ghidra call instruction" and not raw.get("flow_override")
            and not raw.get("default_flow")) or (
        raw["origin"] == "Ghidra call flow" and raw["flow_override"] == "NONE"
        and raw["default_flow"] == "call" and raw["instruction_mnemonic"].lower() == "bl"))
    local = db.execute(_ENTRY, (pid, image["mid"], bridge["rva"])).fetchone()
    _check(local and local["thunk"] and _ref(local, local) == bridge and
           all(local[k] == image[k] for k in ("format", "architecture", "profile", "metadata")))
    link, record = _edge(db, pid, bridge, "import")
    _check(record["origin"] == "Ghidra thunk" and record["site"] == record["via_thunk"] == bridge["rva"]
           and link["target"] is None and link["target_mid"] != image["mid"] and link["status"] == "linked")
    info = json.loads(link["info"])
    _check(info["status"] == "linked" and info["truncated"] is False and info["conflicts"] == [] and
           info["target_mid"] == link["target_mid"] and info["target_rva"] == link["target_rva"])
    supplier, = info["candidates"]
    declaration, = info["declarations"]
    _check((image["format"] == "Mach-O" and record["declaration"] == "Mach-O nlist") or
           (image["format"] == "PE" and record["declaration"] == "PE import table" and declaration.get("rva")))
    _check(supplier["mid"] == link["target_mid"] and supplier["rva"] == link["target_rva"] and
           supplier["library_origin"] == "install-name" and supplier["known_function"] is True and
           supplier["catalog_status"] == "ready" and declaration["origin"] == record["declaration"])
    other = db.execute(_ENTRY, (pid, link["target_mid"], link["target_rva"])).fetchone()
    _check(other and not other["thunk"] and other["exported"] and image["profile"] == other["profile"] and
           all(supplier[k] == image[k] == other[k] for k in ("architecture", "format")))
    meta = json.loads(other["metadata"])
    _check(supplier["library"] and meta["install_name"] == supplier["library"] == declaration["library"]
           == record["library"] and raw["symbol"] and raw["symbol"] == record["symbol"] ==
           declaration["symbol"] == supplier["symbol"] == other["name"])
    return dict(bridge, edge=link["eid"], site=link["site"]), other, declaration.get("rva")


def _word(row):
    _check(re.fullmatch(r"[0-9a-fA-F]{2}(?: [0-9a-fA-F]{2}){3}", row["bytes"]) and
           len(row["text"]) <= 96 and row["text"].split()[0] == row["mnemonic"])
    return int.from_bytes(bytes.fromhex(row["bytes"]), "little")


def _bridge(data, point, slot, base):
    # Admit just a three-instruction import stub using x16. No writes to x0.
    _check(data["status"] == "ok" and not data.get("listing_clipped") and not data.get("clipped"))
    first, load, jump = data["instructions"]
    address = int(point["address"], 16)
    _check([r["address"] for r in (first, load, jump)] == [hex(address + i) for i in (0, 4, 8)])
    page, offset = _word(first), _word(load)
    _check(page & 0x9f00001f == 0x90000010 and offset & 0xffc003ff == 0xf9400210
           and _word(jump) == 0xd61f0200 and jump["text"] == "br x16")
    delta = ((page >> 5 & 0x7ffff) << 2) | (page >> 29 & 3)
    delta -= (1 << 21) if delta & (1 << 20) else 0
    page_address = (address & ~4095) + 4096 * delta
    distance = (offset >> 10 & 0xfff) * 8
    suffix = f", #{hex(distance)}" if distance else ""
    _check(first["text"] == f"adrp x16,{hex(page_address)}" and load["text"] == f"ldr x16,[x16{suffix}]")
    if slot is not None:
        _check(_address(base, slot) == hex(page_address + distance))


def _view(body, allowed):
    _check(body["flow"]["partial"] is False and not body.get("evidence_limits")
           and not body.get("call_supplement") and len(body["parameters"]) == 1
           and 0 < len(body["high_operations"]) <= 64 and len(body["instructions"]) <= 128
           and len(body["line_map"]) <= 512 and len(body["flow"]["operations"]) <= 64
           and all(row["opcode"] in allowed for row in body["high_operations"]))
    view = _View(body)
    _check(not view.reasons and view.scalar(0) and view.values[0]["baseline"]["signed"] is not True
           and view.values[0]["inferred"]["signed"] is not True and
           not any(a.get("cast") for op in view.ops.values() for a in op["inputs"]))
    return view


def _mask(row, bits, constant, *, argument=False):
    # A low contiguous mask is the only AND encoding accepted for a bound.
    register = "w" if bits == 32 else "x"
    match = re.fullmatch(rf"and {register}([0-9]{{1,2}}),{register}([0-9]{{1,2}}),#(0x[0-9a-f]+)", row["text"])
    _check(match and 0 < constant < (1 << bits) - 1 and not constant & (constant + 1))
    dest, src = int(match[1]), int(match[2])
    prefix = 0x12000000 if bits == 32 else 0x92400000
    _check(src < 31 and dest < 31 and (not argument or dest == 0) and int(match[3], 16) == constant
           and _word(row) == prefix | ((constant.bit_length() - 1) << 10) | (src << 5) | dest)


def _argument(body, address, target):
    view = _view(body, _CALLER)
    call, = [op for op in view.ops.values() if op["opcode"] == "CALL"]
    where, arg = call["inputs"]
    bits = arg["bits"]
    _check(bits in (32, 64) and where == {"bits": 64} and call["address"] == address
           and call["target"] == target and view.flow.parameters[0]["size"] * 8 == bits)
    row = view.insns[address]
    delta = int(target, 16) - int(address, 16)
    _check(re.fullmatch(r"bl 0x[0-9a-f]{1,16}", row["text"]) and int(row["text"].split()[1], 16) == int(target, 16)
           and delta % 4 == 0 and -(1 << 27) <= delta < 1 << 27
           and _word(row) == 0x94000000 | ((delta // 4) & 0x3ffffff))
    if arg.get("parameter") == 0:
        _check(view.uses[0] == [(call["id"], 1)] and len(view.ops) == 2)
        return view.flow.location(call), bits, None
    mask = view.ops[arg["source"]]
    _check(len(view.ops) == 3 and mask["opcode"] == "INT_AND" and view.uses[mask["id"]] == [(call["id"], 1)]
           and mask["block"] == call["block"] and int(mask["address"], 16) + 4 == int(address, 16))
    (key, slot), = view.uses[0]
    _check(key == mask["id"])
    literal = mask["inputs"][1 - slot]["raw"]
    value = int(literal, 16)
    _mask(view.insns[mask["address"]], bits, value, argument=True)
    return view.flow.location(call), bits, dict(view.flow.location(mask), parameter_input=slot,
                                              constant=literal, range=["0", str(value)])


def _comparison(row, bits, code, slot, constant, mask):
    # Keep the recorded High operation and operand order. An unsigned a < x
    # often corresponds to a native comparison with a + 1. Do not show the
    # latter immediate as the literal of the former operation.
    cutoff = constant + (slot if code == "INT_LESS" else 1 - slot)
    register = "w" if bits == 32 else "x"
    word = _word(row)
    dest, src = word & 31, word >> 5 & 31
    prefix = 0x71000000 if bits == 32 else 0xf1000000
    mnemonic = "cmp " if dest == 31 else f"subs {register}{dest},"
    _check(src < 31 and 0 < cutoff < 4096 and row["text"] == f"{mnemonic}{register}{src},#{hex(cutoff)}"
           and word == prefix | (cutoff << 10) | (src << 5) | dest)
    if mask and int(mask["range"][1]) < cutoff:
        return "false" if slot else "true"
    return "unknown"


def _uses(data, bits, mask):
    view = _view(data, _PROVIDER)
    _check(view.flow.parameters[0]["size"] * 8 == bits and 1 <= len(view.uses[0]) <= 4)
    for key, slot in view.uses[0]:
        op = view.ops[key]
        code, args = op["opcode"], op["inputs"]
        _check(code in _USES and len(args) == 2)
        literal = args[1 - slot]["raw"]
        value = int(literal, 16)
        row = view.insns[op["address"]]
        condition = "unknown"
        if code in _COMPARE:
            condition = _comparison(row, bits, code, slot, value, mask)
        elif code == "INT_AND":
            _mask(row, bits, value)
        else:
            _check(slot == 0 and value > 0)
            register = "w" if bits == 32 else "x"
            word = _word(row)
            src, dest = word >> 5 & 31, word & 31
            _check(src < 31 and dest < 31)
            operands = f"{register}{dest},{register}{src}"
            if code == "INT_RIGHT":
                prefix = 0x53007c00 if bits == 32 else 0xd340fc00
                _check(value < bits and row["text"] == f"lsr {operands},#{hex(value)}"
                       and word == prefix | (value << 16) | (src << 5) | dest)
            else:
                # UDIV takes a register. The literal is attributed only to
                # the saved High operand, never to the instruction itself.
                divisor = word >> 16 & 31
                prefix = 0x1ac00800 if bits == 32 else 0x9ac00800
                _check(divisor < 31 and row["text"] == f"udiv {operands},{register}{divisor}"
                       and word == prefix | (divisor << 16) | (src << 5) | dest)
        yield dict(view.flow.location(op), parameter_input=slot, constant=literal, condition=condition)


def _base(image, point, body):
    _check(_SHA.fullmatch(image["sha256"]) and image["mid"] ==
           identity(image["profile"], image["sha256"], image["architecture"], image["format"]))
    location = json.loads(image["metadata"])["imagebase"]
    _check(_HEX.fullmatch(location) and body["imagebase"] == location)
    base = int(location, 16)
    _check(_address(base, point["rva"]) == point["address"] == body["address"]
           and body["rva"] == point["rva"])
    _same_image(body, image, base)
    return base


def _observe(db, pid, image, fn, body, edge):
    source = _ref(image, fn)
    base = _base(image, source, body)
    bridge = dict(edge["target"], module_sha256=image["sha256"])
    bridge = {k: bridge[k] for k in source}
    _check(all(source[k] == edge["source"][k] for k in ("module", "rva", "address"))
           and bridge["module"] == source["module"] and bridge["rva"] != source["rva"]
           and bridge["rva"] == edge["via_thunk"] and _address(base, bridge["rva"]) == bridge["address"])
    site = edge["site"]
    call, bits, mask = _argument(body, _address(base, site), bridge["address"])
    bridge, provider, slot = _binding(db, pid, image, source, edge, bridge)
    stub = _read(db, pid, bridge)
    _base(image, bridge, stub)
    _bridge(stub, bridge, slot, base)
    target = _ref(provider, provider)
    data = _read(db, pid, target)
    _base(provider, target, data)
    return dict(kind="provider-argument", scope="argument-use-only", source=source, bridge=bridge, target=target,
                call=dict(call, site=site, edge=edge["id"]), bits=bits, caller_parameter=0, callee_parameter=0,
                transfer="mask" if mask else "forwarded", mask=mask, uses=list(_uses(data, bits, mask)))


def with_argument_path(db, pid, image, fn, body, outgoing, *, enabled=False):
    """Add one optional item to a fresh detail page in its read transaction.

    Require exactly one unambiguous edge at each step. Never seek alternative
    symbols or inspect bodies beyond one stub and its pre-bound supplier.
    The shared reader bounds each compressed and expanded body independently.
    """
    if enabled is not True:
        return body_observations(body, enabled=False)
    prior = body["observations"]
    if any(item.get("kind") == "provider-argument" for item in prior["items"]):
        prior = dict(prior, items=[i for i in prior["items"] if i.get("kind") != "provider-argument"])
    if prior.get("enabled") is not True or prior.get("partial") or len(prior["items"]) >= _MAX_ITEMS:
        return prior
    try:
        if (image["architecture"] != "arm64" or image["format"] not in ("Mach-O", "PE")
                or fn["status"] != "ok" or fn["thunk"] or fn["mid"] != image["mid"]
                or outgoing.get("next") or len(outgoing["items"]) != 1 or body["facts"]["partial"]
                or body["facts"]["enabled"] is not True or len(body["facts"]["calls"]) != 1
                or len(image["metadata"]) > 16384):
            return prior
        edge = outgoing["items"][0]
        if (edge.get("kind") != "direct" or edge.get("status") != "linked" or not edge.get("via_thunk")
                or edge.get("computed") is not False or not edge.get("target") or edge.get("truncated")
                or edge.get("conflicts") or edge.get("candidates") or edge.get("declarations")):
            return prior
        item = _observe(db, pid, image, fn, body, edge)
        result = dict(prior, items=[*prior["items"], item])
        return result if len(json.dumps(result)) <= _MAX_BYTES else prior
    except (_Unavailable, KeyError, ValueError, TypeError, IndexError, AttributeError,
            OverflowError, RecursionError, zlib.error):
        return prior
