# SPDX-License-Identifier: MIT
"""Check the thumbnail exercise with the standard library. Never execute a bundle."""

import argparse
import csv
import hashlib
import io
import json
import stat
import struct
from pathlib import Path


HERE = Path(__file__).resolve().parent
SOURCES = {
    "thumbnail.h": "38a9e2398cc528cea74efcc17b76a8596dd95c4c2f630fc99a2eb1e09bd67af2",
    "editor.c": "32690129ca2e2fced333ea28001c0b4cf71d586a232377ee5b1cbc3dfce4dbc1",
    "sizing.c": "5518a0938a10fdec08e18e170f53127534c4d7adb8e0debe3d6eefa7c4ef5038",
    "tiles.c": "75c729e41b7378eacb50d65667920a3e4f7c94ba9aeabd22bd0d3497251b3d62",
    "probe.c": "882f895d8e9a997b4d551f22f62bd61ee7198aef698d16e0a5a7ee3ed0ab9ef7",
    "answers.json": "705ebb72bb307971dd036e38ea54a4159ef5548a02967c721f187c9588eb99ea",
}
VARIANTS = {
    "A": dict(optimization=0, rounding="floor", layout="normal"),
    "Aprime": dict(optimization=2, rounding="floor", layout="normal"),
    "layout": dict(optimization=0, rounding="floor", layout="reverse"),
    "B": dict(optimization=0, rounding="nearest", layout="normal"),
}
SCALARS = ("thumbnail_width", "export_image", "preview_width", "tile_columns", "export_tiles")
POINTERS = ("frame_span", "inspect_frame")
ROLES = {
    "editor": ("export_image", "preview_width", "export_tiles", *POINTERS),
    "sizing": ("thumbnail_width", "tile_columns"),
}
CHECKS = 36 * len(SCALARS) + 9 * len(POINTERS)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def encoded(value):
    return (json.dumps(value, sort_keys=True, indent=2) + "\n").encode("ascii")


def read(path, limit=4 << 20):
    info = path.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_size <= limit, f"Unexpected file {path.name}")
    with path.open("rb") as stream:
        data = stream.read(limit + 1)
    require(len(data) == info.st_size, f"Size changed for {path.name}")
    return data


def write_new(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("xb") as stream:
        stream.write(data)


def sources(path=HERE):
    result = {}
    for name, sha in SOURCES.items():
        data = read(path / name)
        require(digest(data) == sha, f"Source differs from the exercise in {name}")
        result[name] = data
    return result


def controls():
    # Independent wide arithmetic also checks the frozen table at uint32_t limits.
    table = json.loads(sources()["answers.json"])
    widths, frames = table["widths"], table["frames"]
    require(len(widths) == len({row[0] for row in widths}) == 36, "Width coverage")
    require(len(frames) == 8 and table["null_frame"] == 0, "Frame coverage")
    for w, floor, nearest, p, q, tiles in widths:
        require(floor == w // 4 and nearest == (w + 2) // 4 and tiles == (w + 63) // 64,
                f"Scaling answer at {w}")
        require((p, q) == tuple(k + 2 if k else 0 for k in (floor, nearest)),
                f"Border answer at {w}")
    for left, right, span in frames:
        require(span == max(right - left, 0), "Frame answer")
    return table


def expected(variant):
    table = controls()
    nearest = VARIANTS[variant]["rounding"] == "nearest"
    for w, low, high, p, q, tiles in table["widths"]:
        width = high if nearest else low
        yield f"w {w} {width} {width} {q if nearest else p} {tiles} {tiles}"
    for left, right, span in table["frames"]:
        yield f"f {left} {right} {span} {span}"
    yield "n 0 0"


def transcript(data, variant):
    """Demand the entire ordered test, preserving the values actually printed."""
    rows = data.decode("ascii").replace("\r\n", "\n").splitlines(keepends=True)
    answers = list(expected(variant))
    require(len(rows) == len(answers), f"Incomplete or extra rows for {variant}")
    cases, frames = {key: [] for key in SCALARS}, []
    for number, (row, answer) in enumerate(zip(rows, answers), 1):
        require(row == answer + "\n", f"{variant} row {number} expected {answer}")
        kind, *values = row.split()
        if kind == "w":
            for name, value in zip(SCALARS, values[1:]):
                cases[name].append({"input": values[:1], "output": [value]})
        else:
            frames.append({"input": values[:2] if kind == "f" else None,
                           "frame_span": values[-2], "inspect_frame": values[-1]})
    return cases, frames


def image_path(variant, role):
    return f"images/{variant}/lib{role}.dylib" if role in ROLES else f"replay/{variant}/probe"


def validate_links(role, variant, install, links, paths, loaders):
    required = {
        "editor": ["@rpath/libsizing.dylib"],
        "sizing": [],
        "probe": ["@rpath/libeditor.dylib", "@rpath/libsizing.dylib"],
    }[role]
    rpaths = {"editor": ["@loader_path"], "sizing": [],
              "probe": [f"@executable_path/../../images/{variant}"]}[role]
    expected_id = [] if role == "probe" else [f"@rpath/lib{role}.dylib"]
    require(install == expected_id and paths == rpaths, f"Unexpected install name or rpath for {role}")
    require(loaders == (["/usr/lib/dyld"] if role == "probe" else []), "Unexpected loader")
    require(links.count("/usr/lib/libSystem.B.dylib") <= 1, "Repeated system dependency")
    require(sorted(s for s in links if s != "/usr/lib/libSystem.B.dylib") == sorted(required),
            f"Unexpected dependencies for {role}")


def image(data, variant, role):
    """Read only this exercise's thin arm64 layout, with no tool or host dependency."""
    require(len(data) >= 32, "Missing Mach-O header")
    magic, cpu, _, kind, count, size, _, _ = struct.unpack_from("<8I", data)
    require(magic == 0xFEEDFACF and cpu == 0x100000C and kind == (2 if role == "probe" else 6),
            "Expected an arm64 exercise image")
    require(count <= 128 and size <= len(data) - 32, "Invalid load command range")
    start, base, symbols = 32, None, None
    install, links, paths, loaders = [], [], [], []
    names = {0xD: install, 0xC: links, 0x8000001C: paths, 0xE: loaders}
    for _ in range(count):
        require(start + 8 <= 32 + size, "Short load command")
        command, length = struct.unpack_from("<II", data, start)
        require(8 <= length <= 32 + size - start and length % 8 == 0, "Bad load command size")
        entry = data[start:start + length]
        start += length
        if command == 0x19 and entry[8:24].rstrip(b"\0") == b"__TEXT":
            require(base is None and length >= 72, "Bad text segment")
            base = struct.unpack_from("<Q", entry, 24)[0]
        elif command == 2:
            require(length == 24 and symbols is None, "Bad symbol command")
            symbols = struct.unpack_from("<4I", entry, 8)
        elif command in names:
            require(length >= 16, "Short link command")
            index = struct.unpack_from("<I", entry, 8)[0]
            end = entry.find(b"\0", index)
            require(12 <= index < end, "Missing link name")
            names[command].append(entry[index:end].decode("ascii"))
        elif command & 0x7FFFFFFF in {0x10, 0x11, 0x12, 0x18, 0x1F, 0x20, 0x23, 0x27}:
            raise ValueError("Unexpected alternative loader or dependency")
    require(start == 32 + size and base is not None and symbols, "Missing image metadata")
    validate_links(role, variant, install, links, paths, loaders)
    offset, n, strings, total = symbols
    require(n <= 4096 and offset + n * 16 <= len(data) and strings + total <= len(data),
            "Invalid symbol ranges")
    exports, helpers = {}, {}
    for i in range(n):
        key, flags, section, _, address = struct.unpack_from("<IBBHQ", data, offset + 16 * i)
        if flags & 0xE0 or flags & 0x0E != 0x0E or not section:
            continue
        end = data.find(b"\0", strings + key, strings + total)
        require(end >= strings + key, "Invalid symbol name")
        name = data[strings + key:end].decode("ascii").removeprefix("_")
        if name in ROLES.get(role, ()) or name == "add_border":
            where = helpers if name == "add_border" else exports
            require(name not in where and base <= address < base + len(data), "Invalid symbol location")
            require(where is helpers or flags & 1, "Missing exported symbol")
            where[name] = hex(address - base)
    require(set(exports) == set(ROLES.get(role, ())), f"Missing {role} exports")
    require(len(set(exports.values())) == len(exports), "Merged exported locations")
    return dict(path=image_path(variant, role), sha256=digest(data), symbols=exports,
                helpers=helpers, install_name=install[0] if install else None, dependencies=links,
                rpaths=paths, imagebase=hex(base))


def as_csv(rows):
    stream = io.StringIO()
    writer = csv.DictWriter(stream, list(rows[0]), lineterminator="\n")
    writer.writeheader()
    writer.writerows(rows)
    return stream.getvalue().encode("ascii")


def derive(root):
    """Reconstruct reports from image bytes and raw probe transcripts alone."""
    sources(root / "source")
    reports, images, runs, native = {}, {}, {}, {}
    summary, differences = [], []
    for variant in VARIANTS:
        group = images[variant] = {
            role: image(read(root / image_path(variant, role)), variant, role) for role in ROLES
        }
        runner = image_path(variant, "probe")
        probe = image(read(root / runner), variant, "probe")
        observations = f"replay/{variant}/observed.txt"
        observed = read(root / observations, 8192)
        cases, frames = transcript(observed, variant)
        runs[variant] = dict(runner=runner, sha256=probe["sha256"], observations=observations,
                             output_sha256=digest(observed), checks=CHECKS,
                             dependencies=probe["dependencies"], rpaths=probe["rpaths"])
        functions = {}
        for name in SCALARS + POINTERS:
            role = "editor" if name in ROLES["editor"] else "sizing"
            module = group[role]
            n = len(cases[name]) if name in cases else len(frames)
            if name in cases:
                functions[name] = dict(sha256=module["sha256"], rva=module["symbols"][name],
                                       cases=cases[name])
            summary.append(dict(variant=variant, role=role, function=name, n=n, matches=n,
                                evidence=observations))
        native[variant] = dict(variant=variant, functions=functions, frames=frames,
                               modules={k: v["sha256"] for k, v in group.items()})
        reports[f"replay/{variant}/native.json"] = encoded(native[variant])
    for variant in ("layout", "B"):
        require(images["A"]["editor"]["sha256"] == images[variant]["editor"]["sha256"],
                f"The {variant} editor changed")
    require(len({item["sizing"]["sha256"] for item in images.values()}) == len(VARIANTS),
            "Sizing controls must be distinct")
    for variant, group in images.items():
        syms = group["sizing"]["symbols"]
        first = int(syms["thumbnail_width"], 16) < int(syms["tile_columns"], 16)
        require(first == (variant != "layout"), f"Unexpected layout for {variant}")
    for variant in ("Aprime", "layout", "B"):
        for name in SCALARS + POINTERS:
            if name in SCALARS:
                before, after = (native[v]["functions"][name] for v in ("A", variant))
                reports[f"comparisons/A-{variant}/{name}.json"] = encoded(dict(
                    version=1, suite=f"thumbnail.A-{variant}.{name}", before=before, after=after))
                values = [[row["output"] for row in side["cases"]] for side in (before, after)]
            else:
                values = [[row[name] for row in native[v]["frames"]] for v in ("A", variant)]
            role = "editor" if name in ROLES["editor"] else "sizing"
            a, b = images["A"][role], images[variant][role]
            differences.append(dict(pair=f"A-{variant}", function=name,
                                    same_image=int(a["sha256"] == b["sha256"]),
                                    same_rva=int(a["symbols"][name] == b["symbols"][name]),
                                    n=len(values[0]), differing=sum(x != y for x, y in zip(*values)),
                                    baseline=runs["A"]["observations"], evidence=runs[variant]["observations"]))
    reports["summary.csv"] = as_csv(summary)
    reports["differences.csv"] = as_csv(differences)
    reports["manifest.json"] = encoded(dict(schema="thumbnail/1", platform="macos-arm64",
                                            variants=VARIANTS, sources=SOURCES, images=images, runs=runs,
                                            commands_sha256=digest(read(root / "commands.jsonl")),
                                            versions_sha256=digest(read(root / "versions.json"))))
    return reports


def inventory(root):
    """Avoid following directory links, including additions with misleading names."""
    found, todo = set(), [root]
    while todo:
        current = todo.pop()
        require(stat.S_ISDIR(current.lstat().st_mode), "Expected a local directory")
        for entry in current.iterdir():
            name = entry.relative_to(root).as_posix()
            require(len(name) <= 128 and len(found) + len(todo) < 256, "Unexpected inventory size")
            mode = entry.lstat().st_mode
            if stat.S_ISDIR(mode):
                todo.append(entry)
            else:
                require(stat.S_ISREG(mode), "Links and special files are not bundle inputs")
                found.add(name)
    return found


def raw_paths():
    files = {"commands.jsonl", "versions.json", *(f"source/{name}" for name in SOURCES)}
    for variant in VARIANTS:
        files.add(f"replay/{variant}/observed.txt")
        files.update(image_path(variant, role) for role in (*ROLES, "probe"))
    return files


def checksums(root, files):
    return "".join(f"{digest(read(root / name))}  {name}\n" for name in sorted(files)).encode("ascii")


def seal(root):
    raw = raw_paths()
    require(inventory(root) == raw, "Unexpected files before sealing")
    reports = derive(root)
    for name, data in reports.items():
        write_new(root / name, data)
    write_new(root / "SHA256SUMS", checksums(root, raw | reports.keys()))


def verify(root, out=None):
    files = inventory(root)
    require(raw_paths() <= files and "SHA256SUMS" in files, "Missing experiment inputs")
    reports = derive(root)
    require(files == raw_paths() | reports.keys() | {"SHA256SUMS"}, "Unexpected bundle files")
    for name, data in reports.items():
        require(read(root / name) == data, f"Rebuilt report differs in {name}")
    require(read(root / "SHA256SUMS") == checksums(root, files - {"SHA256SUMS"}), "Checksum mismatch")
    if out is not None:
        require(not out.resolve().is_relative_to(root.resolve()), "Use a separate output directory")
        out.mkdir(mode=0o700)
        for name, data in reports.items():
            write_new(out / name, data)
        for variant in VARIANTS:
            name = f"replay/{variant}/observed.txt"
            write_new(out / name, read(root / name))
        write_new(out / "SHA256SUMS", checksums(out, inventory(out)))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--source-only", action="store_true")
    mode.add_argument("--transcript", type=Path)
    mode.add_argument("--bundle", type=Path)
    parser.add_argument("--variant", choices=VARIANTS)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    if bool(args.transcript) != bool(args.variant) or (args.out and not args.bundle):
        parser.error("--variant requires --transcript and --out requires --bundle")
    if args.bundle:
        verify(args.bundle, args.out)
        print(f"Verified {len(VARIANTS)} archived transcripts, {len(VARIANTS) * CHECKS} checks and all digests.")
    elif args.transcript:
        transcript(read(args.transcript, 8192), args.variant)
        print(f"{args.variant} passed {CHECKS} recorded checks.")
    else:
        controls()
        print("Source and predetermined answers verified. No native run.")


if __name__ == "__main__":
    main()
