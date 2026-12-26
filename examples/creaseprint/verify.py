# SPDX-License-Identifier: MIT
"""Check the CreasePrint exercise with the standard library. Never execute a bundle."""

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
    "creaseprint.h": "414f85ca8eeefdeaf1202b71fcf3a6ddbc9b9a3f2f8167932ca7e1fd1b7f7abf",
    "rows.c": "42136b9ce8181d3d94209cb1a568a31bd4ce15c1dcc93f988362c75ff68e80a2",
    "grid.c": "a94fb5488202743757782417f7e46da5b9ce3df284089970b4febbb66dcab7dc",
    "view.c": "331d9e38ff50daa8016d7c4b0460f13e8c29a70d37beba136adcc573cc5ee330",
    "probe.c": "cdabc107c1a3ad490ed2393854dde9b46205e3743ddcf9b5926fb2e10f68f66a",
    "answers.csv": "ba40ce4a7e58eb7e316808ed7ed9871729fde141744a19a639e6c2afb3cfd0da",
}
VARIANTS = {
    "A": dict(optimization=0, boundary=10, layout="normal"),
    "Aprime": dict(optimization=2, boundary=10, layout="normal"),
    "layout": dict(optimization=0, boundary=10, layout="reverse"),
    "B": dict(optimization=0, boundary=14, layout="normal"),
}
ROLES = {
    "creaseview": ("header_height", "folded_height", "ribbon_height", "mark_column"),
    "creasegrid": ("row_height", "grid_phase"),
}
COLUMNS = ("row_height", "header_height", "folded_height", "ribbon_height", "grid_phase", "mark_column")
PAIRS = (("A", "Aprime"), ("A", "layout"), ("A", "B"), ("B", "A"))
CHECKS = 32 * len(COLUMNS)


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
    table = sources()["answers.csv"].decode("ascii").splitlines()
    require(table[0] == "input,full_A,full_B,folded,ribbon_A,ribbon_B,phase", "Unexpected answer columns")
    values = [list(map(int, row.split(","))) for row in table[1:]]
    inputs = [r[0] for r in values]
    require(len(values) == 32 and sorted(set(inputs)) == inputs, "Input coverage")
    require(inputs[0] == 0 and inputs[-1] == (1 << 32) - 1, "Missing endpoints")
    for x, full_a, full_b, folded, ribbon_a, ribbon_b, phase in values:
        for high, ribbon, boundary in ((full_a, ribbon_a, 10), (full_b, ribbon_b, 14)):
            require(high == 18 + 6 * int(x >= boundary), f"Header height at {x}")
            require(ribbon == 18 + 6 * int(x % 16 >= boundary), f"Ribbon height at {x}")
        require(folded == 18 and phase == x % 32, f"Grid position at {x}")
    return values


def expected(variant):
    require(variant in VARIANTS, "Unknown build")
    yield ",".join(("input", *COLUMNS))
    for x, full_a, full_b, folded, ribbon_a, ribbon_b, phase in controls():
        high, ribbon = (full_b, ribbon_b) if variant == "B" else (full_a, ribbon_a)
        yield ",".join(map(str, (x, high, high, folded, ribbon, phase, phase)))


def transcript(data, variant):
    """Check all six outputs on each input. Preserve the values printed by the probe."""
    rows = data.decode("ascii").replace("\r\n", "\n").splitlines(keepends=True)
    answers = list(expected(variant))
    require(len(rows) == len(answers), f"Incomplete or extra rows for {variant}")
    result = {name: [] for name in COLUMNS}
    for number, (row, answer) in enumerate(zip(rows, answers), 1):
        require(row == answer + "\n", f"{variant} row {number} expected {answer}")
        if number > 1:
            arg, *values = row.rstrip("\n").split(",")
            for name, value in zip(COLUMNS, values):
                result[name].append({"input": [arg], "output": [value]})
    return result


# The loader and symbol checks follow the repository's Thumbnail exercise.
def image_path(variant, role):
    return f"images/{variant}/lib{role}.dylib" if role in ROLES else f"replay/{variant}/probe"


def validate_links(role, variant, install, links, paths, loaders):
    required = {
        "creaseview": ["@rpath/libcreasegrid.dylib"],
        "creasegrid": [],
        "probe": ["@rpath/libcreaseview.dylib", "@rpath/libcreasegrid.dylib"],
    }[role]
    rpaths = {"creaseview": ["@loader_path"], "creasegrid": [],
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
    exports = {}
    for i in range(n):
        key, flags, section, _, address = struct.unpack_from("<IBBHQ", data, offset + 16 * i)
        if flags & 0xE0 or flags & 0x0E != 0x0E or not section:
            continue
        end = data.find(b"\0", strings + key, strings + total)
        require(end >= strings + key, "Invalid symbol name")
        name = data[strings + key:end].decode("ascii").removeprefix("_")
        if name in ROLES.get(role, ()):
            require(name not in exports and base <= address < base + len(data), "Invalid symbol location")
            require(flags & 1, "Missing exported symbol")
            exports[name] = hex(address - base)
    require(set(exports) == set(ROLES.get(role, ())), f"Missing {role} exports")
    require(len(set(exports.values())) == len(exports), "Merged exported locations")
    return dict(path=image_path(variant, role), sha256=digest(data), symbols=exports,
                install_name=install[0] if install else None, dependencies=links,
                rpaths=paths, imagebase=hex(base))


def as_csv(rows):
    stream = io.StringIO()
    writer = csv.DictWriter(stream, list(rows[0]), lineterminator="\n")
    writer.writeheader()
    writer.writerows(rows)
    return stream.getvalue().encode("ascii")


def derive(root):
    """Reconstruct reports from image bytes and probe transcripts."""
    sources(root / "source")
    reports, images, runs, records = {}, {}, {}, {}
    summary, differences = [], []
    for variant in VARIANTS:
        modules = images[variant] = {
            role: image(read(root / image_path(variant, role)), variant, role) for role in ROLES
        }
        runner = image_path(variant, "probe")
        probe = image(read(root / runner), variant, "probe")
        path = f"replay/{variant}/observed.csv"
        raw = read(root / path, 8192)
        cases = transcript(raw, variant)
        runs[variant] = dict(runner=runner, sha256=probe["sha256"], observations=path,
                             output_sha256=digest(raw), checks=CHECKS, dependencies=probe["dependencies"])
        records[variant] = {}
        for role, names in ROLES.items():
            module = modules[role]
            for name in names:
                records[variant][name] = dict(sha256=module["sha256"], rva=module["symbols"][name],
                                              cases=cases[name])
                summary.append(dict(variant=variant, role=role, function=name, n=len(cases[name]),
                                    matches=len(cases[name]), evidence=path))

    for tag in ("B", "layout"):
        require(images[tag]["creaseview"]["sha256"] == images["A"]["creaseview"]["sha256"],
                f"Consumer changed in {tag}")
    require(len({m["creasegrid"]["sha256"] for m in images.values()}) == len(VARIANTS),
            "Provider images must be distinct")
    for tag, modules in images.items():
        positions = modules["creasegrid"]["symbols"]
        first = int(positions["row_height"], 16) < int(positions["grid_phase"], 16)
        require(first == (tag != "layout"), f"Unexpected layout for {tag}")
    for left, right in PAIRS:
        pair = f"{left}-{right}"
        for name in COLUMNS:
            before, after = (records[v][name] for v in (left, right))
            path = f"comparisons/{pair}/{name}.json"
            values = list(zip(before["cases"], after["cases"]))
            require(all(a["input"] == b["input"] for a, b in values), "Mismatched probe inputs")
            reports[path] = encoded(dict(version=1, suite=f"creaseprint.{pair}.{name}", before=before, after=after))
            differences.append(dict(pair=pair, function=name, same_image=int(before["sha256"] == after["sha256"]),
                                    same_rva=int(before["rva"] == after["rva"]), n=len(values),
                                    differing=sum(a["output"] != b["output"] for a, b in values), evidence=path))
    reports["summary.csv"] = as_csv(summary)
    reports["differences.csv"] = as_csv(differences)
    reports["manifest.json"] = encoded(dict(schema="creaseprint/1", platform="macos-arm64", variants=VARIANTS,
                                            sources=SOURCES, images=images, runs=runs,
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
        files.add(f"replay/{variant}/observed.csv")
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
            name = f"replay/{variant}/observed.csv"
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
