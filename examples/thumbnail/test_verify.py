# SPDX-License-Identifier: MIT
"""Pure Python checks. No compiler, external command or native image is run."""

import csv
import json
import struct
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build
import verify as v


def sample(variant):
    return "".join(row + "\n" for row in v.expected(variant)).encode("ascii")


def metadata(variant, role):
    """Minimal non-executable bytes to exercise Mach-O metadata parsing."""
    base = 0x100000000 if role == "probe" else 0
    entries = [struct.pack("<II16sQ40x", 0x19, 72, b"__TEXT", base)]

    def link(tag, name):
        prefix = 24 if tag in (0xC, 0xD) else 12
        text = name.encode() + b"\0"
        size = (prefix + len(text) + 7) // 8 * 8
        data = struct.pack("<III", tag, size, prefix).ljust(prefix, b"\0") + text
        entries.append(data.ljust(size, b"\0"))

    if role == "probe":
        link(0xE, "/usr/lib/dyld")
        link(0xC, "@rpath/libeditor.dylib")
        link(0x8000001C, f"@executable_path/../../images/{variant}")
    else:
        link(0xD, f"@rpath/lib{role}.dylib")
    if role == "editor":
        link(0x8000001C, "@loader_path")
    if role != "sizing":
        link(0xC, "@rpath/libsizing.dylib")
    link(0xC, "/usr/lib/libSystem.B.dylib")
    keys = list(v.ROLES.get(role, ()))
    if role == "sizing" and variant == "layout":
        keys.reverse()
    if role == "editor" and variant != "Aprime":
        keys.append("add_border")
    symbols, names = b"", b"\0"
    for index, key in enumerate(keys):
        symbols += struct.pack("<IBBHQ", len(names), 14 if key == "add_border" else 15,
                               1, 0, base + 128 + 16 * index)
        names += b"_" + key.encode() + b"\0"
    offset = 32 + sum(map(len, entries)) + 24
    entries.append(struct.pack("<6I", 2, 24, offset, len(keys), offset + len(symbols), len(names)))
    header = struct.pack("<8I", 0xFEEDFACF, 0x100000C, 0, 2 if role == "probe" else 6,
                         len(entries), offset - 32, 0, 0)
    marker = "A" if role == "editor" and variant != "Aprime" else variant
    return header + b"".join(entries) + symbols + names + marker.encode()


class Tests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.tmp = Path(temp.name)

    def bundle(self):
        root = self.tmp / "synthetic"
        for name, data in v.sources().items():
            v.write_new(root / "source" / name, data)
        for variant in v.VARIANTS:
            for role in (*v.ROLES, "probe"):
                v.write_new(root / v.image_path(variant, role), metadata(variant, role))
            v.write_new(root / f"replay/{variant}/observed.txt", sample(variant))
        v.write_new(root / "commands.jsonl", b"{}\n")
        v.write_new(root / "versions.json", b"{}\n")
        return root

    def test_distinguishing_controls(self):
        for variant in v.VARIANTS:
            cases, frames = v.transcript(sample(variant), variant)
            for index in (10, 11):
                expected = ["3"] if variant == "B" else ["2"]
                self.assertEqual(cases["export_image"][index], {"input": [str(index)], "output": expected})
            top = cases["thumbnail_width"][-1]
            self.assertEqual(top["input"], ["4294967295"])
            self.assertEqual(top["output"], ["1073741824" if variant == "B" else "1073741823"])
            self.assertIsNone(frames[-1]["input"])
            self.assertEqual(frames[5]["inspect_frame"], "4294967295")
            self.assertEqual(cases["tile_columns"], cases["export_tiles"])
            self.assertEqual(v.CHECKS, len(frames) * 2 + sum(map(len, cases.values())))

    def test_transcript_requires_every_answer(self):
        data = sample("A")
        first = data.splitlines(keepends=True)[0]
        for bad in [sample("B"), data[:-1], data + first, first + data, data[len(first):],
                    data.replace(b"w 10 2 2", b"w 10 2 4"), data.replace(b"n 0 0", b"n 0 1"),
                    data.replace(b"w 11 ", b"w 10 "), data.replace(b"w 1 ", b"w 01 ")]:
            with self.assertRaises(ValueError):
                v.transcript(bad, "A")
        v.transcript(data.replace(b"\n", b"\r\n"), "A")

    def test_hash_pins(self):
        root = self.bundle()
        (root / "source" / "tiles.c").write_bytes(b" ")
        with self.assertRaisesRegex(ValueError, "Source differs"):
            v.seal(root)

    def test_links_bound_to_variant(self):
        probe = metadata("A", "probe")
        self.assertEqual(v.image(probe, "A", "probe")["imagebase"], "0x100000000")
        for broken in (probe[:31], probe[:-16], b"\0" + probe[1:],
                       probe.replace(b"@rpath", b"/other"), probe.replace(b"dyld", b"test")):
            with self.assertRaises(ValueError):
                v.image(broken, "A", "probe")
        with self.assertRaises(ValueError):
            v.image(probe, "B", "probe")

    def test_layout_and_helper(self):
        for variant in v.VARIANTS:
            editor = v.image(metadata(variant, "editor"), variant, "editor")
            self.assertEqual("add_border" in editor["helpers"], variant != "Aprime")
            sizing = v.image(metadata(variant, "sizing"), variant, "sizing")
            self.assertEqual(sizing["symbols"]["tile_columns"], "0x80" if variant == "layout" else "0x90")
        with self.assertRaises(ValueError):
            v.image(metadata("A", "editor").replace(b"frame_span", b"no_such_fn"), "A", "editor")

    def test_recreate_without_execution(self):
        root = self.bundle()
        out = self.tmp / "reports"
        with patch("subprocess.run", side_effect=AssertionError("No subprocess")):
            v.seal(root)
            v.verify(root, out)
        self.assertEqual((out / "summary.csv").read_bytes(), (root / "summary.csv").read_bytes())
        differences = list(csv.DictReader((out / "differences.csv").read_text().splitlines()))
        changed = [row for row in differences if int(row["differing"])]
        self.assertEqual([row["pair"] for row in changed], ["A-B"] * 3)
        self.assertEqual([row["same_image"] for row in changed], ["0", "1", "1"])
        pair = json.loads((out / "comparisons/A-B/thumbnail_width.json").read_bytes())
        self.assertEqual(pair["before"]["cases"][10]["output"], ["2"])
        self.assertEqual(pair["after"]["cases"][10]["output"], ["3"])
        self.assertEqual(len(pair["before"]["cases"]), 36)
        with self.assertRaises(ValueError):
            v.verify(root, root / "nested-output")

    def test_reject_changed_editor(self):
        root = self.bundle()
        with (root / v.image_path("B", "editor")).open("ab") as stream:
            stream.write(b"!")
        with self.assertRaisesRegex(ValueError, "editor changed"):
            v.seal(root)

    def test_reject_changed_report_or_checksum(self):
        root = self.bundle()
        v.seal(root)
        (root / "SHA256SUMS").write_bytes(b"")
        with self.assertRaisesRegex(ValueError, "Checksum mismatch"):
            v.verify(root)
        (root / "manifest.json").write_bytes(b"{}")
        with self.assertRaisesRegex(ValueError, "Rebuilt report"):
            v.verify(root)

    def test_reject_links(self):
        link = self.tmp / "destination"
        try:
            link.symlink_to(self.tmp / "absent")
        except OSError:
            self.skipTest("Symlinks unavailable")
        with self.assertRaises(ValueError):
            build.new_directories(link)
        with self.assertRaises(ValueError):
            v.inventory(self.tmp)

    def test_no_existing_destination(self):
        output = self.tmp / "attempt"
        output.mkdir()
        with self.assertRaises(ValueError):
            build.new_directories(output)

    def test_builder_rejects_non_probe_and_changed_source(self):
        with patch("subprocess.run", side_effect=AssertionError("No subprocess")):
            job = build.Build(self.tmp / "test")
            with self.assertRaisesRegex(ValueError, "Unexpected runner"):
                job.command(["source/tiles.c"], ["source/tiles.c"], transcript="fake.txt")
            (job.root / "source" / "tiles.c").write_bytes(b"\n")
            with self.assertRaisesRegex(ValueError, "Input changed"):
                job.compile("tiles", "A")


if __name__ == "__main__":
    unittest.main()
