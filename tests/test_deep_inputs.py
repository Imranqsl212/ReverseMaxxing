# SPDX-License-Identifier: MIT
"""Intake uses inert headers. No native program is loaded in the test process."""
from io import BytesIO
import hashlib
import importlib.util
from pathlib import Path
import struct
import sys
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location(
    "_deep_inputs", Path(__file__).parents[1] / "port/independent/service/deep_inputs.py")
inputs = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = inputs
spec.loader.exec_module(inputs)


class Inputs(unittest.TestCase):
    def test_capacity_checks_the_index_volume_without_opening_a_link(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(inputs.shutil, "disk_usage") as usage:
            root = Path(folder)
            usage.return_value.free = 2**53 + 1
            self.assertEqual(inputs.capacity(root)["free"], str(2**53 + 1))
            usage.assert_called_once_with(root)
            self.assertEqual(list(root.iterdir()), [])
            usage.reset_mock()
            with patch.object(Path, "lstat") as metadata:
                metadata.return_value.st_mode = inputs.stat.S_IFLNK
                with self.assertRaisesRegex(RuntimeError, "free space"):
                    inputs.capacity(root)
            usage.assert_not_called()

    def test_paths_never_escape_the_selection(self):
        for bad in ["", "/tmp/x", "dir//x", "../x", "x/..", "./a", "\\name", "c:/z", "\u202eexe", "\0a"]:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                inputs.relative_name(bad)
        source = "Игры.app/Contents/Frameworks/🎨/image"
        self.assertEqual(inputs.relative_name(source), source)
        f = dict(path=source, size=1024)
        self.assertEqual(inputs.validate_selection([f, dict(path="dir/empty", size=0)]), (1024, 1024))
        for files in [[], [f, f], [dict(path="a", size=True)], [dict(path="z", size=2**53)]]:
            with self.assertRaises(ValueError):
                inputs.validate_selection(files)

    def test_elf_endianness_and_pe_directory(self):
        for end, order, arch in [("<", 1, "arm64"), (">", 2, "arm64-be")]:
            data = b"\x7fELF" + bytes([2, order]) + bytes(10) + struct.pack(end+"HH", 3, 183)
            self.assertEqual(inputs.inspect(BytesIO(data), inputs.identify(data, "anon"), 20)[0].architecture, arch)
        pe = bytearray(332)
        pe[:2] = b"MZ"
        struct.pack_into("<I4sH", pe, 60, 64, b"PE\0\0", 0x8664)
        struct.pack_into("<H", pe, 84, 240)
        struct.pack_into("<H", pe, 88, 0x20b)
        self.assertEqual(inputs.inspect(BytesIO(pe), "PE", len(pe))[0].architecture, "x86-64")
        struct.pack_into("<I", pe, 88 + 108, 16)
        struct.pack_into("<I", pe, 88 + 112 + 14 * 8, 4096)
        with self.assertRaisesRegex(ValueError, "Managed PE"):
            inputs.inspect(BytesIO(pe), "PE", len(pe))

    def test_disjoint_universal_slices(self):
        header = bytearray(576)
        struct.pack_into(">II", header, 0, 0xcafebabe, 2)
        for i, cpu in enumerate((0x100000c, 0x1000007)):
            pos = (i + 1) * 256
            struct.pack_into(">IIIII", header, 8 + i * 20, cpu, 0, pos, 64, 8)
            struct.pack_into("<IIII", header, pos, 0xfeedfacf, cpu, 0, 2)
        kind = inputs.identify(header[:12], "Photo")
        self.assertEqual(kind, "Mach-O universal")
        self.assertEqual([(s.architecture, s.offset) for s in inputs.inspect(BytesIO(header), kind, 576)],
                         [("arm64", 256), ("x86-64", 512)])
        with self.assertRaisesRegex(ValueError, "slice bounds"):
            inputs.inspect(BytesIO(header), kind, 575)
        struct.pack_into(">I", header, 36, 300)
        with self.assertRaisesRegex(ValueError, "Overlapping"):
            inputs.inspect(BytesIO(header), kind, 576)
        self.assertEqual(inputs.identify(b"\xca\xfe\xba\xbe\0\0\0\x3d", "x.class"), "managed")

    def test_assets_and_reserve(self):
        self.assertEqual(inputs.identify(b"#!", "a"), "script")
        self.assertEqual(inputs.identify(b"PK\x03\x04", "a.zip"), "container")
        self.assertEqual(inputs.identify(b"words", "a.txt"), "resource")
        with patch.object(inputs.shutil, "disk_usage") as usage:
            usage.return_value.free = inputs.RESERVE + 32
            with self.assertRaisesRegex(inputs.DiskReserveError, "8 GiB"):
                inputs.space(Path("."), 33)
            self.assertGreater(inputs.space(Path("."), 32), inputs.RESERVE)

    def test_store_flushes_and_checks_duplicates(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            segment = inputs.Slice("ELF", "arm64", 4, 6)
            def publish():
                return inputs.store_slice(BytesIO(b"skipabcdef000"), segment, root)
            expected = hashlib.sha256(b"abcdef").hexdigest()
            self.assertEqual(publish(), expected)
            self.assertEqual(publish(), expected)
            self.assertEqual([x.name for x in root.iterdir()], [expected])
            (root / expected).write_bytes(b"diff--")
            with self.assertRaisesRegex(ValueError, "verification"):
                publish()
            with self.assertRaises(InterruptedError):
                inputs.store_slice(BytesIO(b"skipabcdef000"), segment, root, lambda: True)
            self.assertEqual([x.name for x in root.iterdir()], [expected])

    def test_verified_short_slice_handles_size_collisions_in_one_pass(self):
        class Once(BytesIO):
            def read(self, n):
                self.bytes_read = getattr(self, "bytes_read", 0) + n
                return super().read(n)

        segment = inputs.Slice("ELF", "arm64", 4, 6)
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            for payload in (b"canvas", b"canvaS", b"canvas"):
                stream = Once(b"skip" + payload + b"omit")
                digest = inputs.store_slice(stream, segment, root, check_existing=True)
                self.assertEqual(stream.bytes_read, 6)
                self.assertEqual((root / digest).read_bytes(), payload)
            self.assertEqual(len(list(root.iterdir())), 2)
            with self.assertRaises(InterruptedError):
                inputs.store_slice(Once(b"skipcanvas"), segment, root, lambda: True, check_existing=True)
            with self.assertRaises(ValueError):
                inputs.store_slice(Once(b"skipcanva"), segment, root, check_existing=True)
            self.assertEqual(len(list(root.iterdir())), 2)

    def test_large_duplicate_cancellation_or_changes_never_publish_a_partial_copy(self):
        segment = inputs.Slice("ELF", "arm64", 0, inputs.COPY_BLOCK + 1)
        data = bytes(segment.size)
        class ChangesOnReread(BytesIO):
            calls = 0

            def seek(self, position):
                self.calls += 1
                if self.calls == 2:
                    super().seek(segment.size - 1)
                    self.write(b"!")
                return super().seek(position)

        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            def put(source, stop=None):
                return inputs.store_slice(source, segment, root, stop, check_existing=True)
            with self.assertRaisesRegex(ValueError, "changed while copying"):
                put(ChangesOnReread(data))
            self.assertEqual(list(root.iterdir()), [])
            key = put(BytesIO(data))
            self.assertEqual(key, hashlib.sha256(data).hexdigest())
            checks = iter([False, False, True])
            with self.assertRaises(InterruptedError):
                put(BytesIO(data), lambda: next(checks))
            self.assertEqual(put(BytesIO(data)), key)
            self.assertEqual(list(root.iterdir()), [root / key])
            self.assertEqual((root / key).read_bytes(), data)

    def test_transfer_beyond_classic_limit_has_bounded_reads(self):
        class Reader:
            def seek(self, pos):
                self.pos = pos

            def read(self, size):
                self.max_read = max(getattr(self, "max_read", 0), size)
                self.pos += size
                return bytes(size)
        reader = Reader()
        length = (128 << 20) + 1
        result = inputs.copy_range(reader, 0, length)
        self.assertEqual(len(result), 64)
        self.assertEqual(reader.pos, length)
        self.assertLessEqual(reader.max_read, 1 << 20)


if __name__ == "__main__":
    unittest.main()
