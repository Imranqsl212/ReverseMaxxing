# SPDX-License-Identifier: MIT
"""Mach-O class metadata checks on synthetic drawing declarations only.

No program code, compiler, JVM or user files are required. The fixture includes
two plain Itanium types and an inherited slot. Its text bytes are inert.
"""
import asyncio
import struct
import unittest
from unittest.mock import patch

import test_deep_catalog as setup
from service import deep_engine_cpp as cpp


class Memory:
    def __init__(self, data):
        self.data = data
        self.length = len(data)

    def read(self, pos, size):
        if not 0<=pos<=self.length or not 0<=size<=65536 or pos+size>self.length:
            raise ValueError("Out of bounds.")
        return self.data[pos:pos+size]

    def unpack(self, fmt, pos):
        return struct.unpack("<"+fmt,self.read(pos,struct.calcsize("<"+fmt)))

    def number(self, fmt, pos):
        return self.unpack(fmt,pos)[0]


def image(*, named=True, rtti=True, conflict=False, high=False):
    base=1<<54 if high else 1<<32
    b=bytearray(0x3000)
    commands=[]

    def segment(label, at, mode, sections):
        row=struct.pack("<II16s4Q4I",0x19,72+len(sections)*80,label,base+at,4096,
                        at,4096,mode,mode,len(sections),0)
        for name,offset,length in sections:
            row+=struct.pack("<16s16sQQ8I",name,label,base+offset,length,offset,3,0,0,0,0,0,0)
        commands.append(row)

    segment(b"__TEXT",0,5,[(b"__text",0x400,32),(b"__const",0x580,64)])
    segment(b"__DATA_CONST",0x1000,3,[(b"__const",0x1000,0x68)])
    segment(b"__LINKEDIT",0x2000,1,[])
    library=b"/usr/lib/libc++.1.dylib\0"
    commands.append(struct.pack("<6I",0xc,48,24,0,0,0)+library.ljust(24,b"\0"))
    commands.append(struct.pack("<4I",0x80000034,16,0x2000,0xc0))
    commands.append(struct.pack("<4I",0x26,16,0x2100,8))
    b[0x2100:0x2105]=bytes.fromhex("80 08 04 04 00")
    names=bytearray(b"\0")
    symbols=[]

    def symbol(name, section, rva):
        symbols.append(struct.pack("<IBBHQ",len(names),0xf,section,0,base+rva))
        names.extend(name.encode()+b"\0")

    shape,box="N3ink5ShapeE","N3ink3BoxE"
    if named:
        symbol("__ZTV"+shape,3,0x1000)
        symbol("__ZTV"+box,3,0x1030)
        symbol("__ZNK3ink5Shape5widthEi",1,0x400)
        symbol("__ZNK3ink5Shape6heightEi",1,0x404)
        symbol("__ZNK3ink3Box5widthEi",1,0x408)
        if conflict:
            symbol("__ZNK3ink3Box5scaleEi",1,0x408)
        if rtti:
            symbol("__ZTI"+shape,3,0x1020)
            symbol("__ZTI"+box,3,0x1050)
            symbol("__ZTS"+shape,2,0x580)
            symbol("__ZTS"+box,2,0x590)
    commands.append(struct.pack("<6I",2,24,0x2200,len(symbols),0x2400,len(names)))
    b[0x2200:0x2200+16*len(symbols)]=b"".join(symbols)
    b[0x2400:0x2400+len(names)]=names

    pointers={0x1010:0x400,0x1018:0x404,0x1040:0x408,0x1048:0x404}
    if rtti:
        for offset,value in ((0x580,shape),(0x590,box)):
            b[offset:offset+len(value)]=value.encode()
        bound=(1<<63)+(16<<24)
        pointers.update({0x1008:0x1020,0x1020:bound,0x1028:0x580,
                         0x1038:0x1050,0x1050:bound+1,0x1058:0x590,0x1060:0x1020})
    order=sorted(pointers)
    for i,offset in enumerate(order):
        step=(order[i+1]-offset)//4 if i+1<len(order) else 0
        struct.pack_into("<Q",b,offset,pointers[offset]+(step<<51))
    struct.pack_into("<7I",b,0x2000,0,32,72,80,2,1,0)
    struct.pack_into("<4I",b,0x2020,3,0,16,0)
    struct.pack_into("<IHHQIHH",b,0x2030,24,4096,6,4096,0,1,order[0]-4096)
    root=b"__ZTVN10__cxxabiv117__class_type_infoE"
    child=b"__ZTVN10__cxxabiv120__si_class_type_infoE"
    imports=b"\0"+root+b"\0"+child+b"\0"
    struct.pack_into("<II",b,0x2048,1+(1<<9),1+(imports.index(child)<<9))
    b[0x2050:0x2050+len(imports)]=imports
    raw=b"".join(commands)
    struct.pack_into("<8I",b,0,0xfeedfacf,0x100000c,0,2,len(commands),len(raw),0x80,0)
    b[32:32+len(raw)]=raw
    return bytes(b)


def address_patch(data, location, target):
    changed=bytearray(data)
    original=struct.unpack_from("<Q",changed,location)[0]
    struct.pack_into("<Q",changed,location,(original & ~((1<<36)-1)) | target)
    return bytes(changed)


def view(data):
    return cpp.inspect(Memory(data))


def by_name(result):
    return {item["name"]:item for item in result["classes"]}


class TypeObservations(unittest.TestCase):
    def test_named_table_inherited_owner_and_exact_slot(self):
        result=view(image(high=True))
        self.assertTrue(result["partial"])
        self.assertEqual(result["status"],"partial")
        self.assertEqual(result["imagebase"],hex(1<<54))
        self.assertEqual(result["reasons"],[])
        self.assertEqual(result["counts"]["method_names"],4)
        shape,box=by_name(result)["Shape"],by_name(result)["Box"]
        self.assertIsNone(shape["parent"])
        self.assertEqual(box["parent"],{"qualified":"ink::Shape","rva":"0x1020","site":"0x1060"})
        self.assertEqual(box["rtti"]["metaclass"],"__ZTVN10__cxxabiv120__si_class_type_infoE")
        self.assertEqual(box["rtti"]["encoded"],"N3ink3BoxE")
        self.assertEqual(box["rtti"]["name_site"],"0x1058")
        self.assertEqual(box["table"]["address_point"],"0x1040")
        own,base=box["slots"]
        self.assertEqual((own["owner"],own["site"],own["target"]),("ink::Box","0x1040","0x408"))
        self.assertEqual((base["owner"],base["method"],base["target"]),("ink::Shape","height","0x404"))
        self.assertEqual(base["qualifiers"],["const"])

    def test_rtti_and_symbol_anchors_are_independent(self):
        result=view(image(named=False))
        self.assertEqual(result["counts"]["typeinfo"],2)
        self.assertEqual(result["counts"]["candidate_tables"],2)
        self.assertEqual(result["counts"]["method_names"],0)
        self.assertTrue(all(s["owner"] is None for item in result["classes"] for s in item["slots"]))
        result=view(image(rtti=False))
        self.assertEqual(result["counts"]["named_tables"],2)
        self.assertEqual(result["counts"]["parents"],0)
        self.assertIsNone(by_name(result)["Box"]["slots"][1]["owner"])
        self.assertIn("missing-type-information",result["reasons"])
        result=view(image(rtti=False,named=False))
        self.assertEqual(result["classes"],[])
        self.assertIn("no-class-evidence",result["reasons"])

    def test_untrusted_abi_binding_and_symbol_disagreements_never_assign_a_parent(self):
        source=image()
        for key,replacement in ((b"libc++.1",b"invalid0"),(b"__si_class_type_info",b"__xx_class_type_info"),
                                (b"__ZTIN3ink3BoxE",b"__ZTIN3ink3PadE")):
            with self.subTest(key=key):
                changed=source.replace(key,replacement)
                self.assertNotEqual(source,changed)
                result=view(changed)
                self.assertEqual(result["counts"]["parents"],0)
                self.assertNotIn("Box",by_name(result))
        conflict=view(image(conflict=True))
        slot=by_name(conflict)["Box"]["slots"][0]
        self.assertEqual(slot["target"],"0x408")
        self.assertIsNone(slot["method"])

    def test_missing_or_invalid_parent_target_withholds_unverified_owners(self):
        for target in (0x1050,0x404,0x1080):
            result=view(address_patch(image(),0x1060,target))
            self.assertEqual(result["counts"]["parents"],0)
            self.assertIsNone(by_name(result)["Box"]["slots"][1]["owner"])
            self.assertFalse(by_name(result)["Box"]["ancestors"])

    def test_pointer_without_registered_entry_and_nonzero_top_are_not_slots(self):
        data=image()
        invalid=address_patch(data,0x1040,0x40c)
        self.assertIsNone(by_name(view(invalid))["Box"]["table"])
        invalid=address_patch(data,0x1030,8)
        self.assertFalse(by_name(view(invalid))["Box"]["slots"])
        invalid=address_patch(data,0x1038,0x1020)
        self.assertIsNone(by_name(view(invalid))["Box"]["table"])
        self.assertIn("conflicting-table-symbols",view(invalid)["reasons"])

    def test_unsupported_profiles_and_short_metadata_fall_back(self):
        data=image()
        for at,changes in ((4,b"\x07"),(8,b"\x02"),(0x2036,b"\x02"),(0x2046,b"\x01\x80"),
                           (0x2018,b"\x01"),(0x2100,b"\x00")):
            invalid=bytearray(data)
            invalid[at:at+len(changes)]=changes
            with self.subTest(at=hex(at)):
                self.assertEqual(view(invalid)["status"],"unavailable")
        for end in (0,31,65,0x1000,0x2050,0x2200):
            self.assertEqual(view(data[:end])["classes"],[])

    def test_read_and_result_limits_are_explicit(self):
        with patch.object(cpp,"_MAX_FIXUPS",2):
            self.assertIn("fixup-limit",view(image())["reasons"])
        with patch.object(cpp,"_MAX_CLASSES",1):
            limited=view(image())
            self.assertEqual(limited["counts"]["classes"],1)
            self.assertIn("class-limit",limited["reasons"])
        with patch.object(cpp,"_MAX_METHODS",1):
            limited=view(image())
            self.assertEqual(limited["counts"]["slots"],2)
            self.assertIn("slot-limit",limited["reasons"])
        with patch.object(cpp,"_MAX_BYTES",1):
            self.assertIn("class-byte-limit",view(image())["reasons"])
        with self.assertRaises(InterruptedError):
            cpp.inspect(Memory(image()),lambda:True)


class ModuleClasses(unittest.TestCase):
    setUp = setup.ModuleCatalog.setUp
    upload = setup.ModuleCatalog.upload
    pending = setup.ModuleCatalog.pending
    index = setup.ModuleCatalog.index

    def prepare(self, data):
        pid = self.upload([("drawing", data)])
        mid, = self.index(pid)
        return pid, mid

    def test_independent_profiles_no_engine_mutations_or_cross_project_access(self):
        pid, mid = self.prepare(image())
        other, stripped = self.prepare(image(named=False))
        original = asyncio.run(cpp.classes(self.store, pid, mid))
        candidate = asyncio.run(cpp.classes(self.store, other, stripped))
        self.assertEqual((original["module"], candidate["module"]), (mid, stripped))
        self.assertNotEqual(original["sha256"], candidate["sha256"])
        self.assertEqual(original["counts"]["method_names"], 4)
        self.assertEqual(candidate["counts"]["method_names"], 0)
        self.assertEqual(candidate["counts"]["candidate_tables"], 2)
        self.assertIn(cpp._REASONS["method-symbol-unavailable"], candidate["limits"])
        with self.assertRaises(KeyError):
            asyncio.run(cpp.classes(self.store, other, mid))
        with self.assertRaises(KeyError):
            asyncio.run(cpp.classes(self.store, pid, stripped))
        with self.store.db() as db:
            self.assertEqual(db.execute("SELECT sum(known) FROM modules").fetchone()[0], 0)
            self.assertEqual(db.execute("SELECT count(*) FROM functions").fetchone()[0], 0)
            self.assertEqual(db.execute("SELECT count(*) FROM edges").fetchone()[0], 0)

    def test_unsupported_module_avoids_reading_its_file(self):
        pid, mid = self.prepare(setup.declaration("drawing.dll", "width"))
        with patch.object(self.store, "blob", side_effect=AssertionError("unexpected image read")):
            result = asyncio.run(cpp.classes(self.store, pid, mid))
        self.assertEqual((result["status"],result["classes"]), ("unavailable",[]))
        self.assertIn(cpp._REASONS["unsupported-image"],result["limits"])

    def test_same_size_wrong_image_or_staged_change_is_discarded(self):
        pid, mid = self.prepare(image())
        path, = self.store.blobs.iterdir()
        other = self.home/"different"
        other.write_bytes(image(high=True))
        self.assertEqual(path.stat().st_size,other.stat().st_size)
        with patch.object(self.store,"blob",return_value=other), self.assertRaises(ValueError):
            asyncio.run(cpp.classes(self.store, pid, mid))
        observe = cpp.inspect

        def replace(reader, stop):
            result = observe(reader, stop)
            other.replace(path)
            return result

        with patch.object(cpp,"inspect",side_effect=replace), self.assertRaises(ValueError):
            asyncio.run(cpp.classes(self.store, pid, mid))

    def test_membership_rechecked_and_cancellation_releases_gate(self):
        pid, mid = self.prepare(image())
        with self.assertRaises(InterruptedError):
            cpp._serial(self.store, pid, mid, lambda:True)
        with patch.object(cpp, "inspect", side_effect=InterruptedError), self.assertRaises(InterruptedError):
            asyncio.run(cpp.classes(self.store, pid, mid))
        current = cpp._identity(self.store, pid, mid)
        with patch.object(cpp, "_identity", side_effect=[current,KeyError("Removed member")]):
            with self.assertRaises(KeyError):
                asyncio.run(cpp.classes(self.store, pid, mid))
        self.assertEqual(asyncio.run(cpp.classes(self.store,pid,mid))["counts"]["classes"],2)
