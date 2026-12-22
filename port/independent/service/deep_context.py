# SPDX-License-Identifier: MIT
"""Bounded, static context for an explicit group of API operations in one image.

All inputs must come from one checked snapshot. This pure function uses no workspace,
product name, task ID, test answers or module-specific vocabulary. A user label is
carried to a result only for a single supported site. A structural path says nothing
about branch feasibility, runtime binding, user actions or values of arguments.
"""
from __future__ import annotations

from collections import defaultdict, deque
import re

_LABEL = re.compile(r"[a-zA-Z0-9_$][a-zA-Z0-9_.$+@~-]{0,159}")
_RVA = re.compile(r"0x(?:0|[1-9a-f][0-9a-f]{0,15})")
_DIGEST = re.compile(r"[0-9a-f]{64}")
_BYTE_STRING = re.compile(r"[0-9a-fA-F]{2}(?: [0-9a-fA-F]{2}){0,14}")
_MAX_FRAMES = 48
_MAX_FRAME = 8192
_MAX_STEPS = 65536
_MAX_SITES = 4096
_MAX_PROVIDERS = 1024
_MAX_STATES = 65536
_MAX_FOCUS = 48
_MAX_PATH = 4096
_MAX_SEGMENTS = 512
_MAX_FILES = 4096
_LIMITS = ("static-path-only", "branch-feasibility-unknown", "runtime-provider-unknown",
           "call-returns-unverified")


def _valid(check):
    if not check:
        raise ValueError("Invalid static context observations.")


def _address(value):
    _valid(type(value) is str and _RVA.fullmatch(value))
    return value


def _label(value):
    _valid(type(value) is str and _LABEL.fullmatch(value))
    return value


def _list(items):
    return type(items) in (list, tuple)


def _poll(cancelled):
    if cancelled is not None and cancelled():
        raise InterruptedError("Static context check cancelled.")


def declared_scope(inventory):
    """Describe the scope of a completed static import. Never infer the absence of a run elsewhere."""
    unknown = dict(scope="input-inventory", status="unknown", value=None, reason="inventory-incomplete")
    if (type(inventory) is not dict or set(inventory) != {"ready", "total", "files"} or
            inventory.get("ready") is not True):
        return unknown
    files, total = inventory.get("files"), inventory.get("total")
    if not _list(files) or type(total) is not int or not 0 < len(files) == total <= _MAX_FILES:
        return unknown
    seen = set()
    for row in files:
        if (type(row) is not dict or
                set(row) != {"idx", "kind", "status", "sha256", "size", "received"}):
            return unknown
        idx, size, received = row.get("idx"), row.get("size"), row.get("received")
        digest = row.get("sha256")
        if (type(idx) is not int or not 0 <= idx < total or idx in seen or
                type(size) is not int or type(received) is not int or not 0 < size == received or
                row.get("status") != "stored" or row.get("kind") not in ("ELF", "PE", "Mach-O") or
                type(digest) is not str or not _DIGEST.fullmatch(digest)):
            return unknown
        seen.add(idx)
    return dict(scope="input-inventory", status="supported", value={"reason": "no-run-record"},
                reason="only-static-images", files=total)


def _relative(at, raw, width):
    target = at + len(raw) + int.from_bytes(raw[-width:], "little", signed=True)
    return hex(target) if 0 <= target < 1 << 64 else None


def _preview_step(location, op, raw):
    # This adapter accepts an already decoded x86-64 listing. Check the concrete
    # encodings of selected transfers, and stop at unresolved or unusual transfers.
    at = int(location, 16)
    _valid(at + len(raw) < 1 << 64)
    following = hex(at + len(raw))
    stop = [location, "stop", None, None]
    if op == "call":
        dest = _relative(at, raw, 4) if len(raw) == 5 and raw[0] == 0xe8 else None
        return [location, "call", following, dest] if dest else stop
    if op == "jmp":
        if (len(raw) == 5 and raw[0] == 0xe9) or (len(raw) == 2 and raw[0] == 0xeb):
            dest = _relative(at, raw, len(raw)-1)
            if dest:
                return [location, "jump", None, dest]
        return stop
    if op.startswith(("j", "loop")):
        if len(raw) == 2 and (0x70 <= raw[0] <= 0x7f or 0xe0 <= raw[0] <= 0xe3):
            dest = _relative(at, raw, 1)
        elif len(raw) == 6 and raw[0] == 0x0f and 0x80 <= raw[1] <= 0x8f:
            dest = _relative(at, raw, 4)
        else:
            return stop
        return [location, "if", following, dest] if dest else stop
    if (" " in op or op.startswith(("int", "ret", "iret", "sys", "ud", "ljmp", "lcall", "vm", "encl"))
            or op in ("hlt", "rsm", "xbegin", "xend", "xabort", "callq", "icebp")):
        return stop
    return [location, "flow", following, None]


def preview_frame(preview):
    """Project an unambiguous Studio x86-64 unwind preview into static control-flow steps.

    The caller checks emitter and digest on its snapshot. The frame start is a
    loader candidate, not an assertion that a source function has been identified.
    """
    _valid(type(preview) is dict and preview.get("status") == "preview" and
           preview.get("unwind") is True and preview.get("fragmentable") is True and
           type(preview.get("origin")) is str and preview["origin"].startswith("Capstone "))
    owner = _address(preview.get("rva"))
    candidate = preview.get("candidate")
    _valid(type(candidate) is dict and candidate.get("rva") == owner and
           candidate.get("size_conflict") is False)
    rows = preview.get("instructions")
    _valid(_list(rows) and 0 < len(rows) <= _MAX_FRAME)
    steps, cursor = [], int(owner, 16)
    for row in rows:
        _valid(type(row) is dict)
        location, text, op = _address(row.get("rva")), row.get("bytes"), row.get("mnemonic")
        _valid(type(text) is str and _BYTE_STRING.fullmatch(text) and
               type(op) is str and 0 < len(op) <= 64 and op == op.strip() and op.isascii())
        raw = bytes.fromhex(text)
        _valid(int(location, 16) >= cursor)
        cursor = int(location, 16) + len(raw)
        steps.append(_preview_step(location, op.lower(), raw))
    _valid(steps[0][0] == owner)
    return dict(owner=owner, steps=steps)


def _insert_frame(frame, entries, program, cancelled):
    _valid(type(frame) is dict)
    owner, steps = _address(frame.get("owner")), frame.get("steps")
    _valid(_list(steps) and 0 < len(steps) <= _MAX_FRAME and owner not in entries)
    entries.add(owner)
    for n, step in enumerate(steps):
        if n % 256 == 0:
            _poll(cancelled)
        _valid(_list(step) and len(step) == 4)
        location, kind, following, target = step
        location = _address(location)
        _valid(location not in program and kind in ("flow", "if", "jump", "call", "stop"))
        if kind in ("flow", "if", "call"):
            _valid(0 < int(_address(following), 16) - int(location, 16) <= 15)
        else:
            _valid(following is None)
        if kind in ("if", "jump", "call"):
            _address(target)
        else:
            _valid(target is None)
        program[location] = (owner, kind, following, target)
    _valid(owner in program and program[owner][0] == owner)


def _attributes(row):
    _valid(type(row) is dict and type(row.get("complete")) is bool)
    library, version = row.get("library", ""), row.get("version", "")
    if library != "":
        _label(library)
    if version != "":
        _label(version)
    return _label(row.get("symbol")), library, version


def _definitions(providers, emitter, names):
    grouped = defaultdict(list)
    for d in providers:
        symbol, library, version = _attributes(d)
        module, rva = _label(d.get("module")), _address(d.get("rva"))
        if symbol in names and module != emitter:
            grouped[symbol].append((module, rva, library, version, d["complete"]))
    return grouped


def _supplier(symbol, library, version, choices):
    # A single compatible definition in the supplied set is weaker than a loader binding.
    if not choices:
        return None, "missing-provider"
    usable = set()
    for module, rva, lib, ver, ready in choices:
        if not ready:
            return None, "partial-provider"
        if library and not lib or version and not ver:
            return None, "missing-provider-metadata"
        if (library and library != lib) or (version and version != ver):
            continue
        usable.add((module, rva, lib, ver))
    if not usable:
        return None, "provider-conflict"
    if len(usable) != 1:
        return None, "ambiguous-provider"
    module, rva, name, edition = next(iter(usable))
    return dict(module=module, rva=rva, symbol=symbol, library=name, version=edition), None


def _observed(references, names, focus, emitter, program, entries, grouped, cancelled):
    observed, rejected, external, seen, unresolved, candidate = {}, set(), set(), {}, {}, set()
    thunks, conflict, cache = {}, set(), {}
    for n, row in enumerate(references):
        if n % 64 == 0:
            _poll(cancelled)
        symbol, library, version = _attributes(row)
        site = _address(row.get("site"))
        _valid(row.get("emitter", emitter) == emitter)
        owner, target = row.get("owner"), row.get("target")
        if owner is not None:
            _address(owner)
        if target is not None:
            external.add(_address(target))
            descriptor = symbol, library, version
            if thunks.setdefault(target, descriptor) != descriptor:
                conflict.add(target)
        point = owner, target, symbol, library, version, row["complete"]
        if symbol == focus:
            candidate.add(site)
        if seen.setdefault(site, point) != point:
            rejected.add(site)
            unresolved[site] = "conflicting-observation"
            continue
        if symbol not in names:
            continue
        if not row["complete"] or owner not in entries or target is None:
            unresolved[site] = "missing-frame" if owner not in entries else "partial-reference"
            continue
        step = program.get(site)
        if not step or step[:2] != (owner, "call") or step[3] != target:
            unresolved[site] = "unconfirmed-call"
            continue
        key = symbol, library, version
        if key not in cache:
            cache[key] = _supplier(symbol, library, version, grouped[symbol])
        provider, failure = cache[key]
        if failure:
            unresolved[site] = failure
            continue
        observed[site] = dict(owner=owner, site=site, symbol=symbol, target=target, provider=provider,
                              focus=symbol == focus)
    for site, record in observed.items():
        if record["target"] in conflict:
            rejected.add(site)
            unresolved[site] = "conflicting-thunk"
    for site in rejected:
        observed.pop(site, None)
    return observed, external, candidate, unresolved


def _extract(states, final, program, observed, focus, budget, cancelled):
    # A path that obtains two observations by revisiting the same branch is not
    # evidence of a simple route through them. Reject loops instead of joining masks.
    route, visited = [], set()
    state = final
    while state is not None:
        if budget[0] % 256 == 0:
            _poll(cancelled)
        if budget[0] <= 0:
            return None
        budget[0] -= 1
        pc = state[0]
        if pc in visited or len(route) == _MAX_PATH:
            return None
        visited.add(pc)
        route.append(pc)
        state = states[state]
    route.reverse()
    segments, witnesses, symbols = [], [], set()
    start = route[0]
    for i, pc in enumerate(route):
        owner, kind, _, _ = program[pc]
        row = observed.get(pc)
        if row and (pc == focus or not row["focus"]) and row["symbol"] not in symbols:
            witnesses.append(row)
            symbols.add(row["symbol"])
        if kind != "flow" or i+1 == len(route):
            if len(segments) >= _MAX_SEGMENTS:
                return None
            nxt = route[i+1] if i+1 < len(route) else None
            segments.append(dict(owner=owner, start=start, end=pc, kind=kind, next=nxt))
            start = nxt
    return segments, witnesses


def _proof(focus, program, entries, observed, external, bits, budget, cancelled):
    root = observed[focus]["owner"]
    initial = (root, 0)
    queue, states = deque([initial]), {initial: None}
    requested = (1 << len(bits)) - 1
    clipped = False
    while queue:
        if budget[0] % 256 == 0:
            _poll(cancelled)
        if budget[0] <= 0:
            return None, "state-limit"
        budget[0] -= 1
        state = queue.popleft()
        pc, mask = state
        owner, kind, following, target = program[pc]
        item = observed.get(pc)
        if item and (not item["focus"] or pc == focus):
            mask |= bits[item["symbol"]]
        if mask == requested:
            found = _extract(states, state, program, observed, focus, budget, cancelled)
            if found:
                return found, None
            clipped = True
            continue
        successors = []
        if following is not None and following in program and program[following][0] == owner:
            successors.append(following)
        if kind in ("if", "jump") and target in program and program[target][0] == owner:
            successors.append(target)
        if (kind == "call" and owner == root and mask & 1 and target not in external and
                target != owner and target in entries):
            # Enter one verified local callee. Do not synthesize any return from it.
            successors.append(target)
        for destination in successors:
            next_state = (destination, mask)
            if next_state not in states:
                if len(states) >= _MAX_STATES:
                    return None, "state-limit"
                states[next_state] = state
                queue.append(next_state)
    return None, "non-simple-or-long-path" if clipped else "no-static-path"


def resolve(intent, references, frames, providers, coverage, *, cancelled=None):
    """Find one supported context among observed sites for a requested symbol.

    All anchors must be distinct and present on the same static path as the selected
    call. A single hop into a directly called local frame is possible after that call.
    No jump is treated as a call. Missing ownership, incomplete selection coverage,
    or equally supported sites withhold the answer. Addresses are hex RVAs.
    """
    _poll(cancelled)
    _valid(type(intent) is dict and type(coverage) is dict)
    emitter, focus, role = (_label(intent.get(key)) for key in ("emitter", "symbol", "role"))
    anchors = intent.get("anchors")
    _valid(_list(anchors) and 2 <= len(anchors) <= 6)
    names = [focus, *(_label(k) for k in anchors)]
    _valid(len(set(names)) == len(names) and coverage.get("emitter") == emitter)
    response = dict(scope="static-path", status="unknown", reason="missing-reference", role=None,
                    provider=None, witnesses=[], path=[], candidates=[], partial=True, limits=list(_LIMITS))
    _valid(_list(references) and _list(frames) and _list(providers))
    if len(references) > _MAX_SITES or len(frames) > _MAX_FRAMES or len(providers) > _MAX_PROVIDERS:
        return dict(response, reason="input-limit")
    program, entries = {}, set()
    for frame in frames:
        _valid(type(frame) is dict and frame.get("emitter", emitter) == emitter)
        if _list(frame.get("steps")) and len(program) + len(frame["steps"]) > _MAX_STEPS:
            return dict(response, reason="frame-limit")
        _insert_frame(frame, entries, program, cancelled)
    expected = 0
    for n, point in enumerate(sorted(program, key=lambda x: int(x, 16))):
        if n % 256 == 0:
            _poll(cancelled)
        _valid(int(point, 16) >= expected)
        following = program[point][2]
        expected = int(following, 16) if following else int(point, 16) + 1
    grouped = _definitions(providers, emitter, names)
    observed, external, candidates, unresolved = _observed(
        references, names, focus, emitter, program, entries, grouped, cancelled)
    ordered = sorted(candidates, key=lambda x: int(x, 16))
    response["candidates"] = ordered[:_MAX_FOCUS]
    if not ordered:
        return response
    response["status"] = "candidate"
    if len(ordered) > _MAX_FOCUS:
        return dict(response, reason="site-limit")
    if coverage.get("references") is not True or coverage.get("providers") is not True:
        return dict(response, reason="incomplete-coverage")
    for site in ordered:
        if site in unresolved:
            error = unresolved[site]
            return dict(response, reason=error, status="ambiguous" if error == "ambiguous-provider" else "candidate")
    if set(names) - {v["symbol"] for v in observed.values()}:
        reason = sorted(unresolved.values())[0] if unresolved else "missing-anchor"
        return dict(response, reason=reason)
    budget = [_MAX_STATES]
    bits = {name: 1 << i for i, name in enumerate(names)}
    proven, reason = [], "no-static-path"
    for site in ordered:
        proof, issue = _proof(site, program, entries, observed, external, bits, budget, cancelled)
        if issue in ("state-limit", "non-simple-or-long-path"):
            return dict(response, reason=issue)
        if proof:
            proven.append((site, proof))
        if len(proven) > 1:
            return dict(response, status="ambiguous", reason="multiple-static-paths")
    if not proven:
        return dict(response, reason=reason)
    location, (path, witnesses) = proven[0]
    value = dict(emitter=emitter, role=role, site=location, symbol=focus)
    return dict(response, status="supported", reason="single-static-context", role=value,
                provider=observed[location]["provider"], path=path, witnesses=witnesses)
