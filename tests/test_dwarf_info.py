# SPDX-License-Identifier: MIT
"""Unambiguous, per-parameter DWARF annotations. No program or native runtime needed."""
from pathlib import Path
from types import SimpleNamespace as Obj
import sys
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parents[1] / "port" / "independent"
with patch.object(sys, "path", [str(HERE), *sys.path]):
    from service import dwarf_info as info


def node(tag, target=None, size=None):
    key = object()
    return Obj(getTag=lambda: Obj(name=lambda: "DW_TAG_" + tag), getOffset=lambda: id(key),
               getTypeRef=lambda: target, getUnsignedLong=lambda _, default: size if size is not None else default)


def memory(*sizes):
    sections = [Obj(getName=lambda n=n: n, getSize=lambda s=s: s) for n,s in sizes]
    return Obj(getMemory=lambda: Obj(getBlocks=lambda: sections))


def graph():
    return {"types":[{"kind":"pointer", "size":8, "target":1}, {"kind":"alias","target":2},
                     {"kind":"struct", "name":"Pixel", "size":4}],
            "variables":[{"role":"parameter", "ref":0, "name":name, "source":"imported"}
                         for name in ("source","target")]}


class DebugPointer(unittest.TestCase):
    def setUp(self):
        self.view = info.PointerQualifiers()
        self.args = [("source", "0x22", (([8],"struct",4), [[],["const","volatile"]])),
                     ("target", "0x26", (([8],"struct",4), [[],[]]))]
        self.view.entries = {"0x10": ("copy","0x16",self.args)}

    def test_shared_pointer_type_does_not_share_qualifiers(self):
        g = graph()
        self.view.attach(None, "0x10", "copy", g)
        a,b = g["variables"]
        self.assertEqual(a["dwarf"], {"function_die":"0x16","parameter_die":"0x22",
                                      "qualifiers":[[],["const","volatile"]]})
        self.assertEqual(b["dwarf"]["qualifiers"], [[],[]])
        self.assertEqual(g["types"], graph()["types"])

    def test_wrong_address_name_or_provenance_never_relabels_a_parameter(self):
        for pc, fn in (("0x11","copy"), ("0x10","other")):
            g = graph()
            self.view.attach(None, pc, fn, g)
            self.assertNotIn("dwarf", g["variables"][0])
        for change in (lambda g:g.update(partial=True), lambda g:g["variables"].reverse(),
                       lambda g:g["variables"][0].update(source="inferred"),
                       lambda g:g["variables"][1].update(name="new"),
                       lambda g:g["types"][0].update(size=4),
                       lambda g:g["types"][1].update(target=1),
                       lambda g:g["types"][2].update(kind="function"),
                       lambda g:g["types"][2].update(size=8)):
            g = graph()
            change(g)
            self.view.attach(None, "0x10", "copy", g)
            self.assertFalse(any("dwarf" in v for v in g["variables"]))
        self.view.entries["0x10"] = None
        g = graph()
        self.view.attach(None, "0x10", "copy", g)
        self.assertEqual(g, graph())

    def test_aliases_and_qualifiers_at_distinct_indirection_levels(self):
        leaf = node("structure_type", size=4)
        chain = node("volatile_type", node("const_type", leaf))
        chain = node("restrict_type", node("pointer_type", node("typedef", chain)))
        top = node("const_type", node("pointer_type", chain))
        self.assertEqual(info._layers(top,8,None),
                         (([8,8],"struct",4),[["const"],["restrict"],["const","volatile"]]))
        for tag in ("subroutine_type","array_type","unspecified_type","unknown"):
            self.assertIsNone(info._layers(node("pointer_type",node(tag)),8,None))
        loop = node("typedef")
        loop.getTypeRef = lambda: loop
        self.assertIsNone(info._layers(loop,8,None))

    def test_incomplete_type_graph_is_optional(self):
        for g in (None, [], {}, {**graph(), "types": None}, {**graph(), "types": [None]},
                  {**graph(), "variables": [None]}, {**graph(), "variables": [{"role":"parameter"}]}):
            self.view.attach(None, "0x10", "copy", g)
            if g:
                self.assertFalse(any(v and "dwarf" in v for v in g["variables"]))

    def test_skip_unsupported_and_oversized_sections(self):
        pair = [(".debug_info",64),(".debug_abbrev",8)]
        self.assertTrue(info._embedded(memory(*pair)))
        for block in ([],pair[:1],pair+pair,[(".debug_info",1<<20),pair[1]],
                      pair+[(".debug_str",5<<20)], [(".zdebug_info",1),pair[1]]):
            self.assertFalse(info._embedded(memory(*block)))

    def test_index_is_lazy_and_parse_failure_leaves_the_signature_intact(self):
        view = info.PointerQualifiers()
        program = memory((".debug_info",64),(".debug_abbrev",8))
        with patch.object(info, "_index", side_effect=ValueError("no data")) as read:
            g = graph()
            g["variables"][0]["source"] = "inferred"
            view.attach(program, "0x10", "copy", g)
            read.assert_not_called()
            g = graph()
            view.attach(program, "0x10", "copy", g)
            view.attach(program, "0x10", "copy", g)
            read.assert_called_once()
            self.assertEqual(g, graph())
