# SPDX-License-Identifier: MIT
"""Read type evidence from synthetic objects and a self-built DWARF example."""
import asyncio
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

from isolated_service import stage


ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("types_view", ROOT / "port/independent/service/type_info.py")
types_view = importlib.util.module_from_spec(spec)
spec.loader.exec_module(types_view)
NATIVE = os.environ.get("RMX_ENGINE_PACKAGES")


class Example:
    def __init__(self, name, size, target=None, category="/DWARF"):
        self.name = name
        self.size = size
        self.target = target
        self.category = category

    def getDisplayName(self):
        return self.name

    def getLength(self):
        return self.size

    def getPathName(self):
        return self.category + "/" + self.name

    def getCategoryPath(self):
        return self.category

    def getDataType(self):
        return self.target


class Pointer(Example):
    pass


class Structure(Example):
    def getDefinedComponents(self):
        field = Mock()
        field.getFieldName.return_value = "next"
        field.getOffset.return_value = 8
        field.getLength.return_value = 8
        field.getDataType.return_value = self.target
        field.isBitFieldComponent.return_value = False
        return [field]

    def getNumDefinedComponents(self):
        return 1


class TypeRecords(unittest.TestCase):
    def test_recursive_types_use_references_and_do_not_include_source_paths(self):
        body = Structure("Node", 16, category="/DWARF/project/file.c")
        pointer = body.target = Pointer("Node *", 8, body)
        library = types_view._Catalog([("pointer", Pointer), ("struct", Structure)])
        self.assertEqual(library.ref(pointer), 0)
        self.assertEqual(library.types[1]["debug"], "DWARF")
        self.assertEqual(library.types[1]["members"], [{"name": "next", "offset": 8, "size": 8, "ref": 0}])
        self.assertEqual(library.ref(Example("Node", 16, category="/other")), 2)
        self.assertNotIn("file.c", json.dumps(library.types))

    def test_depth_and_member_limits_mark_incomplete_types(self):
        value = Example("int", 4)
        for i in range(40):
            value = Pointer("P" + str(i), 8, value)
        library = types_view._Catalog([("pointer", Pointer)])
        library.ref(value)
        self.assertTrue(library.partial)
        self.assertEqual(len(library.types), types_view.MAX_DEPTH)
        self.assertIsNone(library.types[-1]["target"])
        limited = types_view._Catalog([("struct", Structure)])
        limited.fields_left = 0
        limited.ref(Structure("Node", 16))
        self.assertTrue(limited.partial)
        self.assertEqual(limited.types[0]["members"], [])

    def test_decompiler_and_declared_signatures_are_distinct(self):
        fn, high = Mock(), Mock()
        fn.getSignatureSource.return_value = "DEFAULT"
        high.getFunctionPrototype.return_value.getReturnType.return_value = Example("long", 8, category="/")
        table = high.getLocalSymbolMap.return_value
        table.getNumParams.return_value = 0
        table.getSymbols.return_value = []
        inferred = types_view._describe(fn, high, ())
        self.assertEqual(inferred["variables"][0]["source"], "inferred")
        self.assertIsNone(inferred["types"][0]["debug"])
        fn.getSignatureSource.return_value = "IMPORTED"
        fn.getParameterCount.return_value = 0
        fn.getReturnType.return_value = Example("int", 4)
        declared = types_view._describe(fn, high, ())
        self.assertEqual(declared["variables"][0]["source"], "imported")
        self.assertEqual(declared["types"][0]["name"], "int")

    def test_return_and_declared_parameters_share_one_budget(self):
        fn = Mock()
        fn.getSignatureSource.return_value = "USER_DEFINED"
        fn.getReturnType.return_value = Example("int", 4)
        fn.getParameterCount.return_value = 2000
        fn.getParameter.return_value.getName.return_value = "x"
        fn.getParameter.return_value.getDataType.return_value = Example("char", 1)
        declared = types_view._describe(fn, None, ())
        self.assertTrue(declared["partial"])
        self.assertEqual(len(declared["variables"]), types_view.MAX_VARIABLES)
        self.assertEqual(declared["variables"][-1]["source"], "user")


@unittest.skipUnless(NATIVE and sys.platform == "darwin" and shutil.which("clang") and shutil.which("ld.lld"),
                     "requires local Ghidra, Clang and ld.lld on Mac")
class NativeTypeRecords(unittest.IsolatedAsyncioTestCase):
    async def test_dwarf_nested_types_from_local_source(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            stage(home)
            source = home / "sample.c"
            source.write_text("""
                typedef struct Ticket {
                    int adults;
                    unsigned short children;
                    char label[18];
                    struct Ticket *next;
                } Ticket;
                int admission(const Ticket *t) {
                    int fare = t->adults*300 + t->children*150;
                    return fare - (t->adults + t->children >= 5 ? 200 : 0);
                }
                int main(void) { Ticket t = {2,3,"Family",0}; return admission(&t); }
            """)
            # The executable is an offline fixture. Never launch it.
            for args in [
                ["clang", "-target", "x86_64-linux-gnu", "-gdwarf-4", "-g", "-O0",
                 "-c", "sample.c", "-o", "sample.o"],
                ["ld.lld", "--entry", "main", "-o", "sample", "sample.o"],
            ]:
                await asyncio.to_thread(subprocess.run, args, cwd=tmp, check=True, timeout=60)
            (home / "reversemaxxing").rename(home / "_rmx_type_fixture")
            with patch.object(sys, "path", [tmp, *sys.path]):
                engine = importlib.import_module("_rmx_type_fixture.engine")
                try:
                    file = home / "sample"
                    digest = hashlib.sha256(file.read_bytes()).hexdigest()
                    with patch.object(engine, "_packages", return_value=Path(NATIVE).resolve()):
                        _, summary = await engine.analyze(file, digest)
                        address = next(f["address"] for f in summary["functions"] if f["name"] == "admission")
                        detail = await engine.detail(digest, address)
                    self.assertTrue(detail["cfg"]["edges"])
                    catalog = detail["type_info"]
                    self.assertFalse(catalog["partial"])
                    param = next(v for v in catalog["variables"] if v["role"] == "parameter")
                    self.assertEqual(param["source"], "imported")
                    target = catalog["types"][param["ref"]]["target"]
                    ticket = catalog["types"][target]
                    self.assertEqual((ticket["debug"], ticket["kind"], ticket["size"]), ("DWARF", "struct", 32))
                    self.assertEqual([(f["name"], f["offset"]) for f in ticket["members"]],
                                     [("adults", 0), ("children", 4), ("label", 6), ("next", 24)])
                    self.assertEqual(catalog["types"][ticket["members"][2]["ref"]]["count"], 18)
                    self.assertEqual(ticket["members"][-1]["ref"], param["ref"])
                    self.assertNotIn(str(home), json.dumps(catalog))
                finally:
                    await engine.close()
                    for name in list(sys.modules):
                        if name == "_rmx_type_fixture" or name.startswith("_rmx_type_fixture."):
                            del sys.modules[name]


if __name__ == "__main__":
    unittest.main()
