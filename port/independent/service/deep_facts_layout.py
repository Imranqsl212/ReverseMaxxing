# SPDX-License-Identifier: MIT
"""Match one memory-operation interval against an existing declared type.

A successful match describes a byte region of a declaration. It makes no
claim about source member syntax, a dynamic index value or an object bound.
"""


def _positive(n):
    return type(n) is int and 0 < n <= (1 << 31)


def _resolve(types, ref):
    seen = set()
    while type(ref) is int and 0 <= ref < len(types) and ref not in seen and len(seen) < 16:
        seen.add(ref)
        node = types[ref]
        if not isinstance(node, dict) or not _positive(node.get("size")):
            break
        if node.get("kind") != "alias":
            return ref, node
        ref = node.get("target")
    return None, {}


def _element(index, count, stride, dynamic):
    return dict(kind="element", index=index, count=count, stride=stride, dynamic=dynamic)


def declared_layout(graph, value, field):
    """Return None if there is no authoritative pointer declaration to inspect."""
    baseline = value["baseline"]
    if (value["source"] not in ("manual", "imported", "symbols") or
            baseline["kind"] != "pointer" or not isinstance(graph, dict)):
        return None
    path = []
    out = {"path": path, "source": value["source"], "signed": None}

    def unknown(reason, ambiguous=False):
        return dict(out, status="ambiguous" if ambiguous else "unresolved", reason=reason)

    types = graph.get("types")
    if graph.get("partial") or not isinstance(types, list):
        return unknown("partial-catalog")
    _, pointer = _resolve(types, baseline.get("ref"))
    ref, node = _resolve(types, pointer.get("target"))
    if not node:
        return unknown("target-unavailable")
    out["root"] = str(node.get("name", ""))[:120]
    delta, size, scale = field["offset"], field["size"], field["scale"]
    stride = node["size"]
    status = "exact"
    if delta >= stride or scale == stride:
        if scale not in (None, stride):
            return unknown("unverified-stride")
        index, delta = divmod(delta, stride)
        path.append(_element(index, None, stride, scale is not None))
        status = "indexed" if scale else "relative"
        scale = None
    for _ in range(12):
        kind, width = node.get("kind"), node["size"]
        if delta + size > width:
            return unknown("crosses-object")
        if delta == 0 and size == width and scale is None:
            sign = node.get("signed")
            out.update(status=status, type_ref=ref, name=str(node.get("name", ""))[:120],
                       signed=sign if type(sign) is bool else None)
            if status != "exact":
                out["reason"] = "index-bounds-unproven"
            return out
        if kind == "array":
            step, count = node.get("element_size"), node.get("count")
            if not _positive(step) or not _positive(count) or step * count != width:
                return unknown("incomplete-array")
            index, delta = divmod(delta, step)
            if delta + size > step:
                return unknown("crosses-elements")
            path.append(_element(index, count, step, scale == step))
            if scale == step:
                scale = None
                status = "indexed"
            ref, node = _resolve(types, node.get("target"))
            if not node or node["size"] != step:
                return unknown("array-element-size")
        elif kind in ("struct", "union"):
            members = node.get("members")
            if (not isinstance(members, list) or len(members) > 512 or
                    len(members) != node.get("count")):
                return unknown("incomplete-record")
            hits = []
            for item in members:
                if not isinstance(item, dict):
                    return unknown("incomplete-record")
                start, length = item.get("offset"), item.get("size")
                if type(start) is not int or start < 0 or not _positive(length) or start + length > width:
                    return unknown("invalid-member")
                if delta < start + length and start < delta + size:
                    hits.append(item)
            if not hits:
                return unknown("unassigned-bytes")
            if len(hits) != 1 or kind == "union":
                return unknown("overlapping-members", ambiguous=True)
            member = hits[0]
            if "bits" in member:
                return unknown("bit-field-storage", ambiguous=True)
            delta -= member["offset"]
            if not 0 <= delta <= member["size"] - size:
                return unknown("crosses-member")
            path.append(dict(kind="member", name=str(member.get("name", ""))[:120],
                             offset=member["offset"], size=member["size"]))
            ref, node = _resolve(types, member.get("ref"))
            if not node or node["size"] != member["size"]:
                return unknown("member-size")
        else:
            return unknown("unverified-stride" if scale else "partial-scalar")
    return unknown("layout-depth")
