# SPDX-License-Identifier: MIT
"""A qualified symbol is a navigation hint. Tests keep the original label and identity."""
import unittest
import test_deep_store as fixture
from service import deep_graph as graph, deep_views as views


class Names(unittest.TestCase):
    setUp = fixture.StoreCase.setUp
    upload = fixture.StoreCase.upload
    commit = fixture.StoreCase.commit
    read = fixture.StoreCase.read

    def test_qualified_search_and_duplicate_overloads(self):
        names = ("__ZNK8inksheet6Raster4clipENS_4RectE", "_ZNK8inksheet6Raster4clipEi",
                 "_ZN8inksheet6Raster5paintENS_5PointEhi", "_ink_scale", "entry")
        pid = self.upload()
        mid = self.commit(pid, "open", fixture.response())["mid"]
        self.commit(pid, "functions", fixture.response(
            [fixture.function(index, name) for index, name in enumerate(names)]))
        self.commit(pid, "edges", fixture.response(
            [dict(source="0x0", site="0x4", target="0x10", kind="direct", origin="test")]))
        page = self.read(views.functions, pid, q="raster::CLIP", limit=1)
        self.assertEqual(page["total"], 2)
        more = self.read(views.functions, pid, q="raster::CLIP", limit=1, cursor=page["next"])
        row, other = page["items"][0], more["items"][0]
        self.assertEqual(row["display_name"], "inksheet::Raster::clip")
        self.assertEqual(row["display_name"], other["display_name"])
        self.assertNotEqual(row["rva"], other["rva"])
        self.assertEqual((row["name"], row["raw_name"], row["namespace"]), (names[0], names[0], ""))
        self.assertEqual(self.read(views.functions, pid, q=names[0])["total"], 1)
        self.assertEqual(row["symbol_evidence"]["qualifiers"], ["const"])
        self.assertEqual(row["symbol_evidence"]["kind"], "member function")
        self.assertEqual(self.read(graph.edges, pid, mid, "0x0")["items"][0]["target"]["name"], names[1])
        point = self.read(views.reference, pid, mid, "0x20")
        self.assertEqual(point["display_name"], "inksheet::Raster::paint")
        self.assertEqual(point["symbol_evidence"]["kind"], "qualified name")
        self.assertNotIn("display_name", self.read(views.reference, pid, mid, "0x30"))

    def test_abi_markers_and_non_type_template_subset(self):
        from service.deep_cpp import observe
        cases = {
            "_ZN6SketchC1Ev": ("Sketch::Sketch", "constructor"),
            "_ZN6SketchD0Ev": ("Sketch::~Sketch", "destructor"),
            "_ZNVKR6Sketch4readEv": ("Sketch::read", "member function"),
            "__ZN8inksheet10filter_rowILi2EEEhNS_7SurfaceEii": ("inksheet::filter_row<2>", "qualified name"),
            "_ZN4area8increaseILin12ELi5EEEii": ("area::increase<-12, 5>", "qualified name"),
        }
        for name, (expected, kind) in cases.items():
            with self.subTest(name=name):
                found = observe(name)
                self.assertEqual(found["display_name"], expected)
                self.assertEqual(found["symbol_evidence"]["kind"], kind)
                self.assertTrue(found["symbol_evidence"]["limits"])
                self.assertEqual(found["raw_name"], name)
        self.assertEqual(observe("_ZNVKR6Sketch4readEv")["symbol_evidence"]["qualifiers"],
                         ["volatile", "const", "&"])

    def test_incomplete_and_unsupported_names_stay_raw(self):
        from service.deep_cpp import observe
        for name in ("_ink_scale", "FUN_00023", "_Z1fv", "_ZN", "_ZN5wrongEv", "_ZN3abc0Ev",
                     "_ZN2a1bEv", "_ZN2ab1c", "_ZN2ab1cE", "_ZN02ab1cEv", "_ZN2ab2cdIiEEvT_",
                     "_ZN2ab1cILiEEEvv", "_ZN2ab1cILi2EE", "_ZN2ab1cEv\x00", "_ZN2ab1<EEv",
                     "_ZN2abC1XEv", "_ZN2abC4Ev", "_ZN2abD2Ev.clone", "_ZN2ab1cEv" + "a"*4096,
                     "_ZN" + "1x"*100 + "Ev", "_ZN" + "1"*10000 + "xEv", "_ZTV6Sketch"):
            with self.subTest(name=name[:55]):
                self.assertEqual(observe(name), {})
