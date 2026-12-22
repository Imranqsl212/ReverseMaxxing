# SPDX-License-Identifier: MIT
"""Write an offline index of notices included in a staged Mac app before signing."""
import argparse
from email.parser import Parser
import hashlib
from pathlib import Path
import re
from urllib.parse import quote
import zipfile


# Name records 0, 1, 5, and 13 in the two reviewed WOFF2 subsets. A change in
# either the subset or its OFL notice requires fresh evidence for its version.
FONTS = {
    "Inter": {
        "family": "Inter UIMix", "version": "4.001", "revision": "git-66647c0bb",
        "copyright": "Copyright 2016 The Inter Project Authors (https://github.com/rsms/inter)",
        "sha256": "51d7dd8b55c0538630e5c30e9182919b61b6611ef7921bacb5a0703e40103aba",
        "notice_sha256": "5b9321a4298cfeb6b34354164a1c3afc3db114569984c502b9b35d988fd58c57",
    },
    "JetBrainsMono": {
        "family": "JetBrains Mono UIMix", "version": "2.211",
        "copyright": "Copyright 2020 The JetBrains Mono Project Authors (https://github.com/JetBrains/JetBrainsMono)",
        "sha256": "e7b9658922c1249ee75a34fce72404373cccc9157ace044b2960b72cd277eae1",
        "notice_sha256": "b2fe5e8987594e9ffd1d2ca52a2f5d73eb8335243893c5d6254b5ad69269591d",
    },
}


def verify_font(key, font, notice):
    item = FONTS[key]
    if (hashlib.sha256(font).hexdigest() != item["sha256"]
            or hashlib.sha256(notice).hexdigest() != item["notice_sha256"]):
        raise ValueError("Review the changed font subset and its notice: " + key)
    return item


def _text(path):
    return path.read_text(encoding="utf-8")


def _label(metadata):
    expression = metadata.get("License-Expression")
    if expression:
        return expression
    if metadata["Name"].lower() == "packaging":
        return "Apache or BSD (see LICENSE)"
    if metadata.get("License") == "Apache License 2.0":
        return "Apache-2.0"
    classifiers = [*metadata.get_all("Classifier", []), metadata.get("License", "")]
    for value in classifiers:
        if value == "License :: OSI Approved :: MIT License":
            return "MIT"
        if value == "License :: OSI Approved :: Apache Software License":
            return "Apache"
    value = metadata.get("License", "")
    return value if value and len(value) < 80 and "\n" not in value else "See included terms"


def _property(file, key):
    if file.is_file():
        for line in _text(file).splitlines():
            name, _, value = line.partition("=")
            if name == key:
                return value.strip('"')
    return ""


def inventory(resources):
    """Read installed metadata without importing packages or starting a runtime."""
    root = resources.resolve(strict=True)
    gaps = []

    def check(path):
        if not (path.is_file() and path.stat().st_size and path.resolve().is_relative_to(root)):
            raise ValueError(f"Missing or invalid notice in {path.relative_to(root)}")

    def link(path, label=None):
        if not path.is_dir():
            check(path)
        name = path.relative_to(root).as_posix()
        return f"[{label or path.name}]({quote(name)})"

    def files(directory):
        items = sorted(p for p in directory.rglob("*") if p.is_file() or p.is_symlink())
        if not items:
            raise ValueError(f"No notices found in {directory.relative_to(root)}")
        for path in items:
            check(path)
        return items

    python = sorted((root / "python/lib").glob("python*/LICENSE.txt"))
    if (root / "python/python.exe").is_file():
        python = [root / "python/LICENSE.txt"]
    if not python:
        raise ValueError("Missing CPython LICENSE.txt under python/lib")
    legal = root / "jre/legal"
    java_version = _property(root / "jre/release", "JAVA_VERSION")
    java_files = files(legal)
    modules = sorted(path for path in legal.iterdir() if path.is_dir())
    for module in modules:
        check(module / "LICENSE")
    java_base = legal / "java.base"
    engine = root / "engines/ghidra"
    engine_version = _property(engine / "Ghidra/application.properties", "application.version")
    licenses = engine / "licenses"
    additional = engine / "GPL/licenses"
    engine_notices = files(licenses)
    lines = [
        "# Third-party notices",
        "",
        "Links open the copies included in this application. This index covers the supplied "
        "notices and package metadata. Dependencies inside compiled libraries may have additional terms.",
        "",
        "## Runtimes and engine",
        "",
    ]
    for path in python:
        lines.append(f"- CPython {path.parent.name.removeprefix('python')} · {link(path)}")
    lines += [
        f"- Java {java_version} · {link(java_base / 'LICENSE')} · "
        f"{link(java_base / 'ADDITIONAL_LICENSE_INFO')} · {link(java_base / 'ASSEMBLY_EXCEPTION')}",
        f"- {link(legal, 'Java module notices')} · {len(modules)} modules, {len(java_files)} file entries including links",
        f"- Ghidra {engine_version} · {link(engine / 'LICENSE')} · "
        f"{link(licenses, 'component notices')} ({len(engine_notices)} files)",
    ]
    if (root / "decoder").is_dir():
        licence = root / "decoder/capstone-5.0.9.dist-info/LICENSE.TXT"
        lines.append(f"- Capstone 5.0.9 · {link(licence, 'BSD-3-Clause license')} · local instruction previews")
    if additional.is_dir():
        lines.append(f"- {link(additional, 'Ghidra GPL component notices')} ({len(files(additional))} files)")
    if (engine / "GPL/DemanglerGnu/os/mac_arm_64").is_dir():
        lines.append("- Ghidra GNU demanglers 2.41 and 2.24 for Apple Silicon · " +
                     link(engine / "GPL/DemanglerGnu/LICENSE.txt", "component terms") + " · " +
                     link(additional / "GPL_3.html", "GNU GPL version 3") +
                     ". Built separately from the official Ghidra 12.2 source bundle.")
    wrapper = engine / "Ghidra/Features/GhidraServer/data/yajsw-stable-13.18"
    if not wrapper.exists():
        interface = engine / "Ghidra/Features/GhidraServer/lib/GhidraServer.jar"
        lines.extend(("", "The optional YAJSW server launcher and its library tree are omitted. "
                         f"The {link(interface, 'Ghidra server interface JAR')} and upstream notices are retained."))

    lines += ["", "## Interface", ""]
    for folder, label in (("react", "React"), ("react-dom", "React DOM"), ("scheduler", "Scheduler")):
        path = root / "licenses" / folder / "LICENSE"
        lines.append(f"- {label} · {link(path, 'MIT License')}")
    editor = root / "licenses/editor"
    if editor.is_dir():
        lines += ["", "## Script editor · offline WebAssembly", "",
                  "CPython 3.11.3, WasmEdge QuickJS, Lua 5.4.6, Clang and LLD 8.0.1, libc++, "
                  "WASI libc and Runno WASI 0.10.3.",
                  "The input manifest lists the source URLs and hashes. Some notices refer to upstream "
                  "branches. The corresponding revisions of all libraries inside the compiled modules "
                  "and virtual filesystems have not been established.", ""]
        for item in files(editor):
            lines.append("- " + link(item))
    fonts = root / "web/fonts"
    lines += ["", "## Font subsets", ""]
    if {p.name for p in files(fonts)} != {k + suffix for k in FONTS for suffix in ("UIMixVar.woff2", "-OFL.txt")}:
        raise ValueError("Review unexpected or missing font materials")
    for key in FONTS:
        font = fonts / (key + "UIMixVar.woff2")
        notice = fonts / (key + "-OFL.txt")
        details = verify_font(key, font.read_bytes(), notice.read_bytes())
        lines.append(f"- {details['family']} {details['version']} · {link(font)} · {link(notice, 'SIL Open Font License 1.1')}")
        lines.append(f"  {details['copyright']}")

    rows = []
    for directory in sorted((root / "packages").glob("*.dist-info")):
        metadata_path = directory / "METADATA"
        check(metadata_path)
        metadata = Parser().parsestr(_text(metadata_path), headersonly=True)
        name, version = metadata.get("Name"), metadata.get("Version")
        if not name or not version:
            raise ValueError(f"Incomplete package metadata in {directory.name}")
        supplied = set()
        for path in directory.rglob("*"):
            if path.is_file() and re.match(r"LICENSE|LICENCE|COPYING|NOTICE|AUTHORS|COPYRIGHT", path.name, re.I):
                supplied.add(path)
        for declared in metadata.get_all("License-File", []):
            candidates = [directory / "licenses" / declared, directory / declared]
            found = next((path for path in candidates if path.is_file() and
                          path.resolve().is_relative_to(directory.resolve())), None)
            if not found:
                raise ValueError(f"Missing declared license file for {name}: {declared}")
            supplied.add(found)
        documents = [link(path) for path in sorted(supplied)]
        license_name = _label(metadata)
        if not documents:
            if name.lower() == "lief" and license_name == "Apache-2.0":
                documents.append(link(licenses / "Apache_License_2.0.txt", "Shared Apache 2.0 text"))
                gaps.append(f"{name} {version} declares Apache 2.0 in its metadata. The installed wheel "
                            "has no separate license file. The table links to the bundled standard text.")
            else:
                raise ValueError(f"No bundled license found for {name} {version}")
        if name.casefold() == "jpype1":
            jar = root / "packages/org.jpype.jar"
            check(jar)
            with zipfile.ZipFile(jar) as archive:
                manifest = "META-INF/MANIFEST.MF"
                if archive.getinfo(manifest).file_size > 64 * 1024:
                    raise ValueError("Unexpected JPype JAR manifest")
                text = archive.read(manifest).decode("latin1")
            release = re.search(r"^Implementation-Version: ([\d.]+)\r?$", text, re.M)
            if not release:
                raise ValueError("Missing JPype JAR version")
            if release[1] != version:
                gaps.append(f"{name} {version} includes {link(jar)}. Its JAR manifest has a separate "
                            f"Implementation-Version of {release[1]}. Both versions are recorded.")
        rows.append(f"| {link(metadata_path, name)} | {version} | {license_name} | {' · '.join(documents)} |")

    if not rows:
        raise ValueError("No Python distribution metadata found")
    lines += [
        "", f"## Python packages ({len(rows)})", "",
        "Package names link to the installed METADATA files.", "",
        "| Package | Version | License | Local notices |",
        "| --- | --- | --- | --- |",
        *rows,
    ]
    for gap in gaps:
        lines.extend(("", gap))
    return "\n".join(lines) + "\n"


def generate(app):
    resources = Path(app) / "Contents/Resources"
    output = resources / "THIRD-PARTY.md"
    if output.is_symlink():
        raise ValueError("Unexpected symbolic link for THIRD-PARTY.md")
    data = inventory(resources).encode("utf-8")
    if not output.exists() or output.read_bytes() != data:
        output.write_bytes(data)
    return output


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("app", type=Path, help="Path to the staged ReverseMaxxing.app")
    args = parser.parse_args()
    print(generate(args.app))

