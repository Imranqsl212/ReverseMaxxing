# SPDX-License-Identifier: MIT
"""Static file details. Optional real parser checks use only bundled lessons.

Set RMX_SECTION_RESOURCES to the Contents/Resources directory of a local
classroom build to compare safe 1.5 fields on its four example files.
"""
import copy
import hashlib
import importlib
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch


HERE = Path(__file__).resolve().parents[1] / "port" / "independent"
with patch.object(sys, "path", [str(HERE), *sys.path]):
    from service import listing


class SectionData(unittest.TestCase):
    def test_clipped_overlapping_and_zero_fill_ranges(self):
        payload = bytes(range(256)) + b"\0"*256 + b"ABC"
        path = Path(self.enterContext(tempfile.TemporaryDirectory()))/"class.bin"
        path.write_bytes(payload)
        rows = [{"offset":0, "file_size":256}, {"offset":"0x100", "file_size":256},
                {"offset":512, "file_size":90}, {"offset":"0x0", "file_size":0},
                {"offset":0, "file_size":256}, {"offset":700, "file_size":16}]
        stats = listing.section_statistics(path, rows)
        self.assertEqual([row["entropy"] for row in rows],[8.0,0.0,1.585,0.0,8.0,0.0])
        first = hashlib.sha256(payload[:256]).hexdigest()
        self.assertEqual([row["sha256"] for row in rows],
                         [first,hashlib.sha256(bytes(256)).hexdigest(),None,None,first,None])
        self.assertEqual(stats["entropy"],listing.entropy(payload))
        self.assertEqual(stats["entropy_map"],[
            {"offset":"0x0","size":256,"entropy":8.0},
            {"offset":"0x100","size":256,"entropy":0.0},
            {"offset":"0x200","size":3,"entropy":1.585}])
        self.assertEqual(path.read_bytes(), payload)

    def test_scan_budget_does_not_turn_missing_counts_into_zero(self):
        path = Path(self.enterContext(tempfile.TemporaryDirectory()))/"sample.bin"
        path.write_bytes(bytes(range(256)))
        rows = [{"offset":start,"file_size":256-start} for start in [0,0,1,2]]
        listing.section_statistics(path, rows)
        self.assertEqual(rows[0]["entropy"],rows[1]["entropy"])
        self.assertIsNotNone(rows[2]["entropy"])
        self.assertIsNone(rows[3]["entropy"])
        self.assertIsNone(rows[3]["sha256"])

    def test_content_change_with_equal_entropy_and_size(self):
        path = Path(self.enterContext(tempfile.TemporaryDirectory()))/"sample.bin"
        path.write_bytes(b"beforeerofeb")
        rows = [{"offset":start,"file_size":6} for start in [0,6]]
        listing.section_statistics(path, rows)
        self.assertEqual(rows[0]["entropy"],rows[1]["entropy"])
        self.assertNotEqual(rows[0]["sha256"],rows[1]["sha256"])
        self.assertNotIn("sha256",listing.legacy_metadata({"sections":rows})["sections"][0])

    def test_wire_view_preserves_file_offsets_sizes_and_raw_addresses(self):
        raw = {"format":"Mach-O","architecture":"x86_64","endianness":"little",
               "imagebase":"0x1000","entrypoint":"0x1100",
               "imports":[{"name":"print","address":"0x1500","raw_address":"0x500"}],
               "sections":[{"name":"code","offset":"0x20","address":"0x1100","mapped":True,
                            "rva":"0x100","size":7,"raw_size":16,"file_size":7,"entropy":2.1},
                           {"name":"note","offset":40,"address":"0x0","mapped":False,"file_size":0}]}
        original = copy.deepcopy(raw)
        modern = listing.metadata_view(raw, "0x2000")
        legacy = listing.legacy_metadata(modern)
        self.assertEqual((legacy["format"],legacy["architecture"],legacy["endianness"]),
                         ("MACHO","X86_64","LITTLE"))
        self.assertEqual(legacy["imports"],[{"name":"print","address":"0x500"}])
        self.assertEqual(legacy["sections"][0]["address"],"0x2100")
        self.assertEqual(legacy["sections"][0]["size"],16)
        self.assertEqual(legacy["sections"][0]["offset"],"0x20")
        self.assertNotIn("raw_size", legacy["sections"][0])
        self.assertIs(legacy["sections"][0]["unusual"],False)
        self.assertEqual(legacy["sections"][1]["address"],"0x0")
        self.assertEqual(modern["sections"][0]["size"],7)
        self.assertEqual(modern["sections"][0]["offset"],32)
        self.assertEqual(listing.file_position(modern,"0x2106",256),38)
        with self.assertRaises(ValueError):
            listing.file_position(modern,"0x2107",256)
        self.assertEqual(raw,original)


@unittest.skipUnless(os.getenv("RMX_SECTION_RESOURCES"), "Optional local LIEF and lesson fixtures")
class NativeSectionData(unittest.TestCase):
    def test_lief_15_safe_metadata_on_all_formats(self):
        from isolated_service import stage
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        stage(folder)
        package = "_rmx_sections_fixture"
        (folder/"reversemaxxing").rename(folder/package)
        resources = Path(os.environ["RMX_SECTION_RESOURCES"])
        self.enterContext(patch.object(sys,"path",[str(folder),str(resources/"packages"),*sys.path]))
        import lief
        worker = importlib.import_module(package + ".engine_worker")
        self.addCleanup(self.unload,package)
        for name,fmt in [("receipt.exe","PE"),("tickets","ELF"),("add35-arm64","MACHO"),("add35-x86_64","MACHO")]:
            with self.subTest(file=name):
                path = resources/"examples"/name
                data = path.read_bytes()
                modern = worker._metadata(path)
                view = listing.legacy_metadata(listing.metadata_view(modern,None))
                source = lief.parse(str(path))
                header = source.abstract.header
                self.assertEqual(view["format"],fmt)
                self.assertEqual(view["architecture"],str(header.architecture).split(".")[-1])
                self.assertEqual(view["endianness"],str(header.endianness).split(".")[-1])
                self.assertEqual(view["bits"],64)
                self.assertEqual(view["imagebase"],hex(source.imagebase))
                self.assertEqual(view["entrypoint"],hex(source.entrypoint))
                self.assertEqual(view["source"],"LIEF "+lief.__version__)
                self.assertEqual(view["entropy"],listing.entropy(data))
                self.assertEqual(view["entropy_map"],listing.file_text(path,view)["entropy_map"])
                self.assertEqual(len(view["symbols"]),len(source.symbols))
                self.assertEqual(view["functions"],[
                    {"name":fn.name or f"sub_{fn.address:x}", "address":hex(fn.address), "size":fn.size,
                     "external":False,"source":"LIEF"} for fn in source.functions])
                for kind,records in [("imports",source.imported_functions),("exports",source.exported_functions)]:
                    self.assertEqual(view[kind],[{"name":f.name,"address":hex(f.address)} for f in records])
                self.assertEqual(len(view["sections"]),len(source.sections))
                for sec,row in zip(source.sections,view["sections"]):
                    start,size = int(sec.offset),int(sec.size)
                    stored = min(len(sec.content),max(0,len(data)-start))
                    if fmt=="ELF" and sec.type==lief.ELF.Section.TYPE.NOBITS:
                        stored = 0
                    va = sec.virtual_address + (source.imagebase if fmt=="PE" else 0)
                    mapped = sec.has(lief.ELF.Section.FLAGS.ALLOC) if fmt=="ELF" else bool(sec.virtual_address)
                    expected = {"name":sec.name,"address":hex(va),
                                "rva":hex(va-source.imagebase) if mapped else None,
                                "offset":hex(start),"size":size,"file_size":stored,"mapped":mapped,
                                "flags":str(getattr(sec,"flags_list",getattr(sec,"characteristics_lists",""))),
                                "entropy":listing.entropy(data[start:start+stored])}
                    expected["unusual"]=bool(size and expected["entropy"]>7.5)
                    self.assertEqual(row,expected)
                self.assertEqual(path.read_bytes(),data)

    @staticmethod
    def unload(package):
        for name in list(sys.modules):
            if name==package or name.startswith(package+"."):
                del sys.modules[name]
