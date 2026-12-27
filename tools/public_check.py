# SPDX-License-Identifier: MIT
"""Audit a staged public tree, source ZIP, or both. No network access or extraction.

Run from a trusted matching checkout. A different source edition can be checked
with --reader. Unknown files, links, private path markers and excluded copies stop
the check without logging their names or contents.
"""
from __future__ import annotations

import argparse
import ast
import hashlib
from html.parser import HTMLParser
import json
import os
from pathlib import Path, PurePosixPath
import posixpath
import re
import stat
import struct
import subprocess
import sys
from urllib.parse import unquote, urlsplit
import zipfile
import zlib

sys.path.insert(0, str(Path(__file__).resolve().parent))
import package_source as source


class ReviewError(ValueError):
    pass


def require(value, reason):
    if not value:
        raise ReviewError(reason)


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def check_exif(data):
    """Allow the numeric image size, resolution and color fields in screenshots."""
    require(data[:4] in (b"II*\0", b"MM\0*") and len(data) <= 4096, "Unexpected image metadata")
    endian = ">" if data[:2] == b"MM" else "<"
    used = bytearray(len(data))

    def take(index, count):
        require(0 <= index <= len(data) - count and not any(used[index:index+count]), "Invalid image metadata")
        used[index:index+count] = b"\1" * count
        return data[index:index+count]

    def read(index, fmt):
        return struct.unpack(endian + fmt, take(index, struct.calcsize(endian + fmt)))

    def directory(at, dimensions=False):
        total, = read(at, "H")
        for index in range(total):
            tag, kind, count, value = read(at+2+index*12, "HHII")
            require(count == 1, "Unexpected image metadata field")
            if dimensions:
                require(tag in (0xA001, 0xA002, 0xA003) and kind in (3, 4), "Unreviewed image metadata tag")
            elif tag in (0x11A, 0x11B) and kind == 5:
                take(value, 8)
            elif tag == 0x8769 and kind == 4:
                directory(value, True)
            else:
                require(tag in (0x112, 0x128) and kind == 3, "Unreviewed image metadata tag")
        require(read(at+2+total*12, "I") == (0,), "Unexpected image metadata directory")

    take(0, 4)
    directory(read(4, "I")[0])
    require(all(flag or not byte for flag, byte in zip(used, data)), "Unaccounted image metadata")


def check_png(data):
    require(data.startswith(b"\x89PNG\r\n\x1a\n"), "Unsupported screenshot encoding")
    offset = 8
    while offset + 12 <= len(data):
        count, kind = struct.unpack_from(">I4s", data, offset)
        stop = offset + 8 + count
        require(stop + 4 <= len(data) and
                zlib.crc32(data[offset+4:stop]) == struct.unpack_from(">I", data, stop)[0], "Invalid PNG chunk")
        if kind == b"eXIf":
            check_exif(data[offset+8:stop])
        require(kind in (b"IHDR", b"PLTE", b"IDAT", b"IEND", b"sRGB", b"pHYs", b"cHRM",
                         b"gAMA", b"bKGD", b"tRNS", b"sBIT", b"eXIf"),
                "Review PNG profile, text or additional metadata before distribution")
        offset = stop + 4
        if kind == b"IEND":
            require(count == 0 and offset == len(data), "Unexpected data after PNG")
            return
    raise ReviewError("Incomplete PNG")


def check_gif(data):
    """Check extensions at block boundaries, never inside compressed pixels."""
    require(data[:6] in (b"GIF87a", b"GIF89a") and len(data) > 13, "Invalid GIF")
    table_size = lambda flag: 3 * (2 << (flag & 7)) if flag & 0x80 else 0
    pos = 13 + table_size(data[10])
    while pos < len(data):
        if data[pos] == 0x3B:
            require(pos + 1 == len(data), "Unexpected data after GIF")
            return
        if data[pos] == 0x2C and pos + 11 <= len(data):
            pos += 11 + table_size(data[pos+9])
        elif data[pos] == 0x21 and pos + 2 <= len(data):
            ext = data[pos+1]
            control = (ext == 0xF9 and data[pos+2:pos+3] == b"\x04" and data[pos+7:pos+8] == b"\0")
            loop = (ext == 0xFF and data[pos+2:pos+3] == b"\x0b"
                    and data[pos+3:pos+14] in (b"NETSCAPE2.0", b"ANIMEXTS1.0")
                    and data[pos+14:pos+16] == b"\x03\x01" and data[pos+18:pos+19] == b"\0")
            require(control or loop, "Review GIF metadata before distribution")
            pos += 2
        else:
            raise ReviewError("Unexpected GIF extension")
        while pos < len(data) and data[pos]:
            pos += 1 + data[pos]
        pos += 1
    raise ReviewError("Incomplete GIF")


def check_mp4(data):
    """Review the metadata containers in the project's self-contained video."""
    containers = {b"moov":0, b"trak":0, b"mdia":0, b"minf":0, b"dinf":0, b"dref":8,
                  b"udta":0, b"meta":4}
    seen = set()

    def walk(start, end, parent=b"", depth=0):
        require(depth < 10, "Unexpected video box depth")
        while start < end:
            require(end-start >= 8, "Incomplete MP4 box")
            size,kind = struct.unpack_from(">I4s", data, start)
            require(8 <= size <= end-start, "Unexpected MP4 box size")
            pos,stop = start + 8,start + size
            if not parent:
                require(kind in (b"ftyp",b"moov",b"mdat",b"free"), "Unexpected video metadata")
                seen.add(kind)
            if parent == b"udta":
                require(kind == b"meta", "Review video user data")
            if parent == b"meta":
                require(kind in (b"hdlr",b"ilst"), "Review video metadata")
            if kind in (b"free",b"ilst"):
                require(not any(data[pos:stop]), "Review video tags or padding")
            if kind in (b"mvhd",b"mdhd",b"tkhd"):
                length = 16 if data[pos:pos+1] == b"\1" else 8
                require(size >= 12+length and not any(data[pos+4:pos+4+length]), "Review video dates")
            if parent == b"dref":
                require(kind == b"url " and data[pos:stop] == b"\0\0\0\1", "External media reference")
            if kind in containers:
                require(pos+containers[kind] <= stop, "Missing MP4 container header")
                walk(pos+containers[kind],stop,kind,depth+1)
            start = stop

    walk(0,len(data))
    require({b"ftyp",b"moov",b"mdat"} <= seen, "Incomplete video")


def media(name, data):
    suffix = Path(name).suffix.lower()
    if suffix == ".png":
        check_png(data)
    if suffix == ".gif":
        check_gif(data)
    if suffix == ".mp4":
        check_mp4(data)
    if suffix in (".svg", ".mp4"):
        for value in (b"com.apple.quicktime.location", b"com.apple.quicktime.author", b"exif:GPS",
                      b"photoshop:AuthorsPosition", b"<dc:creator>", b"<x:xmpmeta"):
            require(value not in data, "Review embedded media metadata")


PAGES = "https://imranqsl212.github.io/ReverseMaxxing/"


class AssetReferences(HTMLParser):
    """Read literal local resource references. Never open a discovered URL."""
    def __init__(self):
        super().__init__()
        self.references = []
        self.in_style = False

    def handle_starttag(self, tag, attrs):
        require(tag != "base", "External base changes local resource resolution")
        if tag == "meta":
            fields = dict(attrs)
            require((fields.get("http-equiv") or "").lower() != "refresh", "Review page redirect")
            if fields.get("property") in ("og:image","og:video") or fields.get("name") == "twitter:image":
                require(fields.get("content"), "Missing social preview reference")
                # Social crawlers require an absolute URL. Check its local counterpart too.
                url = fields["content"]
                images = {PAGES + "media/social.png": "media/social.png", PAGES + "width/share.png": "share.png"}
                self.references.append(images.get(url, url) if fields.get("property") != "og:video" else url)
        if tag == "style":
            self.in_style = True
        for key,value in attrs:
            if not value:
                continue
            if key in ("href", "src", "poster", "xlink:href", "action", "formaction"):
                if tag == "a" and key == "href" and urlsplit(value).scheme in ("https","http","mailto"):
                    continue
                if tag == "link" and key == "href" and dict(attrs).get("rel") == "canonical" and value in (PAGES, PAGES + "width/"):
                    continue
                self.references.append(value)
            elif key == "style":
                self.references.extend(css_links(value))
            elif key in ("srcset","imagesrcset"):
                self.references.extend(item.split()[0] for item in value.split(",") if item.strip())

    def handle_endtag(self, tag):
        if tag == "style":
            self.in_style = False

    def handle_data(self, data):
        if self.in_style:
            self.references.extend(css_links(data))


def css_links(text):
    return re.findall(r"""(?:url\(\s*|@import\s+)['"]?([^'")\s]+)""", text, re.I)


MODULE = re.compile(
    r"""^\s*(?:import|export)\s+(?:(?:\{[^{}]*\}|\*\s+as\s+\w+|\w+)\s+from\s*)?['"]([^'"\s]+)['"]""", re.M)
DYNAMIC_IMPORT = re.compile(
    r"""\b(?:import|new\s+Worker|new\s+URL)\s*\(\s*['"]([^'"\s]+)['"](?=\s*[,\)])""")
TOOL_REQUIRE = re.compile(r"""\brequire\(\s*['"](\.\.?/[^"']+)['"]\s*\)""")


def check_tool_modules(paths):
    """Keep local test and build helpers available in both extracted editions."""
    for name,path in paths.items():
        if not name.endswith((".mjs",".cjs")):
            continue
        text = path.read_text("utf8")
        for link in MODULE.findall(text) + TOOL_REQUIRE.findall(text):
            if not link.startswith(("./","../")):
                continue
            target = posixpath.normpath(posixpath.join(posixpath.dirname(name),unquote(urlsplit(link).path)))
            require(target in paths and ".." not in PurePosixPath(target).parts,
                    "Missing local build or test module")


def check_asset_group(assets, *, mounted=False):
    """Validate literal links against this edition's actual served file names."""
    for name, file in assets.items():
        if file is None or not name.endswith((".html", ".css", ".js")):
            continue
        text = file.read_text("utf8")
        if name.endswith(".html"):
            page = AssetReferences()
            page.feed(text)
            page.close()
            references = page.references
        elif name.endswith(".css"):
            references = css_links(text)
        else:
            references = MODULE.findall(text) + DYNAMIC_IMPORT.findall(text)
        for value in references:
            if value.startswith(("#","data:font/woff2;","data:image/","data:text/vtt")):
                continue
            if name == "react.js" and value in ("react", "react-dom/client"):
                continue  # These two package imports are resolved at build time by esbuild.
            uri = urlsplit(value)
            raw = unquote(uri.path)
            require(raw and not uri.scheme and not uri.netloc and "\\" not in raw and "\0" not in raw
                    and not raw.startswith("//") and (mounted or not raw.startswith("/")),
                    "Review nonlocal web dependency")
            key = posixpath.normpath(posixpath.join(posixpath.dirname(name), raw)).lstrip("/")
            require(key in assets and ".." not in PurePosixPath(key).parts
                    and not (raw.startswith("/") and ".." in PurePosixPath(raw).parts),
                    "Missing or external web asset")


def check_web(paths):
    check_tool_modules(paths)
    if "docs/demo/index.html" in paths:
        check_asset_group({"index.html": paths["docs/demo/index.html"]})
    if "portable/build.py" in paths:
        # Inspect the two literal lists without importing or executing the packager.
        tree = ast.parse(paths["portable/build.py"].read_text("utf8"))
        layout = {target.id: ast.literal_eval(node.value) for node in tree.body if isinstance(node, ast.Assign)
                  for target in node.targets if isinstance(target, ast.Name) and target.id in ("READER", "SHARED")}
        reader = {"mark.svg":"port/mark.svg", "inter.woff2":"shared/fonts/InterUIMixVar.woff2",
                  "mono.woff2":"shared/fonts/JetBrainsMonoUIMixVar.woff2", "demo.html":"docs/demo/index.html"}
        for group, folder in (("READER","portable/web/"),("SHARED","port/independent/web/")):
            require(isinstance(layout.get(group), (tuple,list)) and layout[group], "Missing Reader asset list")
            for name in layout[group]:
                require(isinstance(name,str) and name not in reader, "Unexpected Reader asset name")
                reader[name] = folder + name
        require(set(reader.values()) <= set(paths), "Incomplete Reader assets in source inventory")
        check_asset_group({name:paths[path] for name,path in reader.items()})
    if "port/independent/web/index.html" in paths:
        studio = {p.removeprefix(prefix):file for prefix in ("port/", "port/independent/web/")
                  for p,file in paths.items() if p.startswith(prefix) and "/" not in p[len(prefix):]
                  and p.endswith((".html", ".css", ".js", ".svg"))}
        studio.update({"fonts/"+file.name:file for p,file in paths.items() if p.startswith("shared/fonts/")})
        require("tools/mac/editor.lock.json" in paths and "wasi.tgz" in json.loads(
            paths["tools/mac/editor.lock.json"].read_bytes()), "Missing editor lock")
        studio["build-review.js"] = paths["portable/web/build-review.js"]
        studio["languages/wasi.js"] = None  # Copied from the locked archive during the Mac build.
        check_asset_group(studio, mounted=True)
    if "docs/site/index.html" in paths:
        # In the repository, the same site links to its sibling demo and root
        # license. The standalone packager rewrites these into the site itself.
        site = {p:file for p,file in paths.items() if p.startswith(("docs/site/", "docs/width/")) or p in ("docs/demo/index.html","LICENSE")}
        check_asset_group(site)


def verified_listing(paths):
    denied = source.excluded_digests()
    result = {}
    for name, path in paths.items():
        require(not path.is_symlink() and path.is_file() and source.valid_source_name(name),
                "Expected an approved source member")
        data = path.read_bytes()
        digest = sha256(data)
        require(digest not in denied and not source.has_private(data), "Review public materials")
        media(name, data)
        result[name] = {"bytes": len(data), "sha256": digest, "mode": "755" if name.endswith(".sh") else "644"}
    check_web(paths)
    source.check(paths)
    return result


def verify_tree(root, expected):
    require(not root.is_symlink() and root.is_dir(), "Choose the staged tree itself")
    approved_dirs = {p.as_posix() for name in expected for p in Path(name).parents}
    seen = set()

    def onerror(_):
        raise ReviewError("A staged directory is unreadable")

    for folder, dirs, names in os.walk(root, followlinks=False, onerror=onerror):
        base = Path(folder)
        for directory in dirs:
            child = base / directory
            require(not child.is_symlink() and child.resolve().is_relative_to(root.resolve())
                    and child.relative_to(root).as_posix() in approved_dirs, "Unexpected or linked directory")
        for name in names:
            path = base / name
            key = path.relative_to(root).as_posix()
            info = path.lstat()
            require(key in expected and stat.S_ISREG(info.st_mode) and info.st_nlink == 1,
                    "Unexpected file type, name or hard link")
            row = expected[key]
            require(info.st_size == row["bytes"] and sha256(path.read_bytes()) == row["sha256"],
                    "Staged bytes differ from reviewed sources")
            if os.name == "posix":
                require(bool(info.st_mode & 0o111) == (row["mode"] == "755"), "Unexpected executable flag")
            seen.add(key)
    require(seen == set(expected), "The staged source tree is incomplete")
    if sys.platform == "darwin":
        # Read attribute names only, after the full file and directory inventory.
        # Gatekeeper metadata belongs to the OS. Leave it alone.
        result = subprocess.run(["/usr/bin/xattr", "-rs", str(root.resolve())],
                                capture_output=True, timeout=30, check=False)
        require(result.returncode == 0 and not result.stderr and
                all(row.rpartition(b": ")[2] in (b"com.apple.provenance", b"com.apple.quarantine")
                    for row in result.stdout.splitlines()), "Review extra attributes on staged source files")


def verify_zip(path, expected, edition):
    require(path.is_file() and not path.is_symlink(), "Choose a regular ZIP file")
    prefix = "ReverseMaxxing-" + edition + "/"
    with zipfile.ZipFile(path) as z:
        require(not z.comment and z.namelist() == [prefix + key for key in sorted(expected)],
                "Unexpected archive inventory, ordering or metadata")
        end = 0
        for info in z.infolist():
            key = info.filename.removeprefix(prefix)
            row = expected[key]
            mode = info.external_attr >> 16
            require(info.orig_filename == info.filename and not info.comment and not info.extra
                    and info.date_time == (2024, 1, 1, 0, 0, 0)
                    and mode == stat.S_IFREG | int(row["mode"], 8) and info.file_size == row["bytes"]
                    and info.header_offset == end and info.flag_bits in (0, 0x800)
                    and info.create_system == 3 and info.compress_type == zipfile.ZIP_DEFLATED,
                    "Unexpected source ZIP member metadata")
            end += 30 + len(info.filename.encode("utf8")) + info.compress_size
            with z.open(info) as stream:
                require(hashlib.file_digest(stream, "sha256").hexdigest() == row["sha256"],
                        "Source ZIP differs from reviewed files")
        # This canonical writer never emits optional local-header fields,
        # multi-part records, comments, ZIP64 or data after the directory.
        expected_size = end + sum(46 + len(i.filename.encode("utf8")) for i in z.infolist()) + 22
        require(end == z.start_dir and path.stat().st_size == expected_size,
                "Unexpected extra data in source ZIP")
    with path.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    receipt = path.with_name(path.name + ".sha256")
    if receipt.exists() or receipt.is_symlink():
        require(not receipt.is_symlink() and receipt.is_file() and receipt.stat().st_size < 1024
                and receipt.read_bytes() == (digest + "  " + path.name + "\n").encode(), "Source receipt mismatch")
    return digest


def inspect(*, reader=False, tree=None, archive=None):
    parts = verified_listing(source.files(reader=reader))
    edition = "Reader-source" if reader else "source"
    identity = source.source_identity({k: row["sha256"] for k, row in parts.items()})
    result = dict(format="rmx-source-check-v1", edition=edition, file_count=len(parts),
                  source_sha256=identity, entries=parts)
    if tree:
        verify_tree(tree, parts)
        result["tree_verified"] = True
    if archive:
        result["archive_sha256"] = verify_zip(archive, parts, edition)
    return result


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--reader", action="store_true", help="Review only the Reader source edition")
    cli.add_argument("--tree", type=Path, help="Verify an exported or freshly extracted directory, without .git")
    cli.add_argument("--archive", type=Path, help="Verify a source ZIP, including its receipt if present")
    cli.add_argument("--report", type=Path, help="New JSON file outside the staged tree")
    args = cli.parse_args()
    try:
        report = inspect(reader=args.reader, tree=args.tree, archive=args.archive)
        if args.report:
            require(not args.tree or not args.report.resolve().is_relative_to(args.tree.resolve()),
                    "Keep reports outside the public source tree")
            require(not any(p.casefold().endswith(".app") or p.casefold() == ".git" for p in args.report.resolve().parts),
                    "Choose a separate path for the report")
            with args.report.open("x", encoding="utf8", newline="\n") as f:
                json.dump(report, f, ensure_ascii=False, sort_keys=True, indent=2)
                f.write("\n")
        print(f'{report["edition"]}: {report["file_count"]} files, source SHA-256 {report["source_sha256"]}')
    except ReviewError as exc:
        cli.error(str(exc))
    except (OSError, ValueError, SyntaxError, zipfile.BadZipFile, RuntimeError, struct.error, subprocess.TimeoutExpired) as exc:
        cli.error("Unable to verify the public candidate (" + type(exc).__name__ + ")")


if __name__ == "__main__":
    main()
