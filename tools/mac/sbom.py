# SPDX-License-Identifier: MIT
"""Produce or reproduce post-build CycloneDX 1.5 JSON from a local release set.

Run from its matching source checkout. No downloads, extraction or execution of
archive contents. A component's evidence file and its hash are distinct from the
component itself, e.g. METADATA is not the digest of an entire Python wheel.
"""
from __future__ import annotations

import argparse
import base64
import csv
from email.parser import BytesHeaderParser
import hashlib
import html
import io
import json
from pathlib import Path, PurePosixPath
import plistlib
import posixpath
import re
import stat
import sys
import unicodedata
from urllib.parse import urlsplit
import xml.etree.ElementTree as ET
import zipfile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import dependencies as kit

source = kit._source_module("source_inventory", "tools/package_source.py")
ROOT = kit.ROOT
APP = "ReverseMaxxing.app/Contents/"
RES = APP + "Resources/"
ENGINE = RES + "engines/ghidra/"
MAC = "ReverseMaxxing-macOS-arm64"
SITE = "ReverseMaxxing-site"
FONTS = {"Inter": "Inter", "JetBrainsMono": "JetBrains Mono"}
FONT_METADATA = kit.notices.FONTS
READERS = {f"ReverseMaxxing-{name}-{cpu}": (target, arch)
           for name, target in (("Linux", "linux"), ("Windows", "windows"), ("Reader-macOS", "darwin"))
           for cpu, arch in (("x64", "amd64"), ("arm64", "arm64"))}
# The module versions come from src/vendor/modules.txt of the indicated Go
# release. Include a module only if it also has a marker in this executable.
GO_VENDOR = {
    "1.26.4": {
        "crypto": "0.46.1-0.20251210140736-7dacc380ba00",
        "net": "0.47.1-0.20260417193450-705de46f8788",
        "sys": "0.39.0",
        "text": "0.32.0",
    },
}
GO_MANIFEST_SHA256 = {"1.26.4": "c2bc3fe5036bd9492821644ca271517e45a3841b987bcf7295c4c7bbb2e936e1"}
MIB = 1024 * 1024
VERSION = re.compile(r"[0-9][a-zA-Z0-9_.+-]{0,79}")
SPDX = {"MIT", "Apache-2.0", "OFL-1.1", "BSD-3-Clause", "PSF-2.0", "MPL-2.0"}
GO_LICENSE_SHA256 = "911f8f5782931320f5b8d1160a76365b83aea6447ee6c04fa6d5591467db9dad"
PUBLIC_HOSTS = {"github.com", "go.dev", "www.python.org", "docs.astral.sh", "runno.dev",
                "registry.npmjs.org", "raw.githubusercontent.com", "www.lua.org"}
RUNTIME_SOURCES = {
    "Ghidra": ("12.1.4", "https://github.com/NationalSecurityAgency/ghidra/releases/tag/Ghidra_12.1.4_build"),
    "Java": ("21.0.12.1", "https://github.com/adoptium/temurin21-binaries/releases/tag/jdk-21.0.12.1%2B1"),
    "CPython": ("3.12.15", "https://www.python.org/downloads/release/python-31215/"),
}
# Reviewed repository coordinates. Only export a URL when the actual installed
# distribution also names the same repository as its source or home page.
PYTHON_REPOSITORIES = {
    "annotated-types": "annotated-types/annotated-types", "anyio": "agronholm/anyio",
    "certifi": "certifi/python-certifi", "click": "pallets/click", "fastapi": "fastapi/fastapi",
    "h11": "python-hyper/h11", "httpcore": "encode/httpcore", "httpx": "encode/httpx",
    "idna": "kjd/idna", "jaraco-classes": "jaraco/jaraco.classes", "jaraco-context": "jaraco/jaraco.context",
    "jaraco-functools": "jaraco/jaraco.functools", "jpype1": "jpype-project/jpype",
    "keyring": "jaraco/keyring", "lief": "lief-project/LIEF", "more-itertools": "more-itertools/more-itertools",
    "packaging": "pypa/packaging", "pydantic": "pydantic/pydantic", "pydantic-core": "pydantic/pydantic-core",
    "pyghidra": "NationalSecurityAgency/ghidra", "python-multipart": "Kludex/python-multipart",
    "starlette": "encode/starlette", "typing-extensions": "python/typing_extensions",
    "typing-inspection": "pydantic/typing-inspection", "uvicorn": "encode/uvicorn",
    "websockets": "python-websockets/websockets",
}
# Treat paths inside bundled vendor data independently from project materials.
VENDOR = tuple(RES + s for s in ("engines/", "packages/", "jre/", "python/", "web/languages/"))


class Invalid(ValueError):
    """Diagnostic with a fixed message, safe to send to a build log."""


def require(condition, message):
    if not condition:
        raise Invalid(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def excluded():
    return source.excluded_digests()


def safe_name(path):
    parts = PurePosixPath(path)
    private = {x.casefold() for x in source.FORBIDDEN} | {"__macosx", "private-1.5.0"}
    return (0 < len(path) <= 1024 and path.isprintable() and not parts.is_absolute()
            and parts.as_posix() == path and ":" not in path and "\\" not in path
            and not private.intersection(x.casefold() for x in parts.parts)
            and all(x and x not in (".", "..") and not x.endswith((" ", ".")) for x in path.split("/"))
            and not re.search(r"(?:^|/)(?:users|home|private/var/folders)/", path, re.I)
            and not path.casefold().endswith((".p12", ".pfx", ".sqlite", ".sqlite3", ".key", ".pyc", ".log"))
            and not source.has_private(path.encode()))


def archive_digest(path):
    require(path.is_file() and not path.is_symlink(), "Missing or linked archive")
    value = kit.sha256(path)
    receipt = path.with_name(path.name + ".sha256")
    if receipt.is_symlink() or receipt.exists():
        require(not receipt.is_symlink() and receipt.is_file() and receipt.stat().st_size < 1024
                and receipt.read_bytes().strip() == (value + "  " + path.name).encode(),
                "Checksum sidecar does not match its archive")
    return value


def check_packaging(z, stem, size):
    """Only the canonical ZIP layouts written by the four local packagers."""
    reader = stem in READERS
    date = ((2026 if reader else 2024), 1, 1, 0, 0, 0)
    offset = central = 0
    for entry in z.infolist():
        mode = entry.external_attr >> 16
        folder, link = entry.is_dir(), stat.S_ISLNK(mode)
        if folder:
            require(stem in (MAC, SITE) and mode == stat.S_IFDIR | 0o755, "Unexpected archive directory")
        elif link:
            require(stem == MAC and mode == stat.S_IFLNK | 0o777, "Unexpected archive link")
        else:
            executable = ((reader and entry.filename in ("ReverseMaxxing", "ReverseMaxxing.exe"))
                          or (stem.endswith("-source") and entry.filename.endswith(".sh"))
                          or (stem == MAC and mode & 0o111))
            require(mode == stat.S_IFREG | (0o755 if executable else 0o644), "Unexpected package permissions")
        compression = zipfile.ZIP_STORED if reader or link or folder else zipfile.ZIP_DEFLATED
        require(entry.header_offset == offset and entry.flag_bits in (0, 0x800)
                and entry.create_system == 3 and entry.date_time == date and entry.compress_type == compression,
                "Unexpected ZIP header, compression or timestamp")
        name_size = len(entry.filename.encode("utf8"))
        offset += 30 + name_size + entry.compress_size
        central += 46 + name_size
    # No local extra fields, files before the first header or data after the directory.
    require(offset == z.start_dir and size == offset + central + 22, "Unexpected additional ZIP data")


class Archive:
    """Stream one complete ZIP, retaining only the member index and digest evidence."""

    def __init__(self, z, denied, mac=False):
        self.z, self.files, self.links = z, {}, {}
        entries = z.infolist()
        require(not z.comment and 0 < len(entries) <= 16000 and sum(i.file_size for i in entries) <= 2048*MIB,
                "Unexpected archive size or comment")
        seen, parents = {}, set()
        for item in entries:
            path = item.filename
            key = unicodedata.normalize("NFC", path.removesuffix("/")).casefold()
            mode = item.external_attr >> 16
            require(safe_name(path.removesuffix("/")) and item.orig_filename == path
                    and key not in seen and not item.comment and not item.extra and not item.flag_bits & 1
                    and item.file_size <= 128*MIB, "Invalid, duplicate or oversized archive member")
            seen[key] = item.is_dir()
            parents.update(p.as_posix() for p in PurePosixPath(key).parents)
            if item.is_dir():
                require(item.file_size == 0 and not stat.S_ISLNK(mode), "Invalid directory entry")
                continue
            kind = "link" if stat.S_ISLNK(mode) else "executable" if mode & 0o111 else "file"
            require(stat.S_IFMT(mode) in (0, stat.S_IFREG) or
                    (mac and kind == "link" and path.startswith(RES) and item.file_size <= 1024),
                    "Unexpected member type")
            if kind == "link":
                target = z.read(item).decode("utf8")
                location = posixpath.normpath(posixpath.join(posixpath.dirname(path), target))
                require(target and target.isprintable() and ":" not in target and "\\" not in target
                        and not target.startswith("/") and location.startswith(RES) and safe_name(location),
                        "External link in application")
                self.links[path] = location
            # Never export file contents or a local path in the diagnostic.
            h, count, tail = hashlib.sha256(), 0, b""
            with z.open(item) as reader:
                while block := reader.read(MIB):
                    count += len(block)
                    h.update(block)
                    sample = tail + block
                    if not path.startswith(VENDOR):
                        require(not source.has_private(sample), "Private data marker in project materials")
                    tail = sample[-512:]
            require(count == item.file_size and h.hexdigest() not in denied,
                    "Excluded or incomplete archive member")
            self.files[path] = dict(size=count, kind=kind, sha256=h.hexdigest())
        require(all(seen.get(parent, True) for parent in parents), "A file is also a directory")
        require(all(not is_dir or key in parents for key,is_dir in seen.items()), "Unexpected empty directory")
        require(self.files and all(v in self.files and v not in self.links for v in self.links.values()),
                "Empty archive or unresolved internal link")

    def read(self, name, limit=8*MIB):
        require(name in self.files and name not in self.links and self.files[name]["size"] <= limit,
                "Missing, linked or oversized evidence file")
        return self.z.read(name)

    def sha(self, name):
        require(name in self.files and self.files[name]["size"] > 0, "Missing evidence or notice")
        return self.files[name]["sha256"]


def props(**fields):
    return [{"name": "rmx:" + key.replace("_", "-"), "value": str(value)}
            for key, value in sorted(fields.items()) if value is not None]


def hashes(sha):
    return [{"alg": "SHA-256", "content": sha}]


def origin(url, kind, comment, checksum=None, algorithm="SHA-256"):
    """Record curated public URLs or reviewed lock URLs. Never resolve them."""
    uri = urlsplit(url)
    require(url.isascii() and url.isprintable() and uri.geturl() == url
            and uri.scheme == "https" and uri.netloc in PUBLIC_HOSTS and not uri.query and not uri.fragment
            and re.fullmatch(r"/[a-zA-Z0-9_.%/+@~-]+", uri.path)
            and not source.has_private(url.encode()), "Review unexpected origin in dependency metadata")
    item = dict(type=kind, url=url, comment=comment)
    if checksum:
        length = {"SHA-256":64,"SHA-512":128}[algorithm]
        require(len(checksum)==length and re.fullmatch("[a-f0-9]+",checksum), "Invalid input checksum")
        item["hashes"] = [{"alg":algorithm,"content":checksum}]
    return item


def component(name, ref, *, version=None, license=None, sha=None, purl=None, kind="library",
              copyright_text=None, origins=(), **fields):
    result = {"bom-ref": ref, "type": kind, "name": name, "properties": props(**fields)}
    if version:
        require(VERSION.fullmatch(version), "Invalid component version")
        result["version"] = version
    if license:
        label = "id" if license in SPDX else "name"
        result["licenses"] = [{"license": {label: license}}]
    if sha:
        result["hashes"] = hashes(sha)
    if purl:
        result["purl"] = purl
    if copyright_text:
        result["copyright"] = copyright_text
    if origins:
        result["externalReferences"] = list(origins)
    return result


def bill(filename, sha, app, libraries, files=None, *, relationships=(), **details):
    files = files or {}
    ref = "artifact:" + sha
    if relationships:
        details["relationship_scope"] = "Installed unconditional Python Requires-Dist and npm dependencies only"
    artifact = component(filename, ref, version=app["version"], sha=sha, kind="file",
                         release_build=app["build"], member_count=len(files), **details)
    parts = sorted(libraries, key=lambda row: row["bom-ref"])
    for name, row in sorted(files.items()):
        parts.append(component(name, "member:" + name, kind="file", sha=row["sha256"],
                               entry_type=row["kind"], bytes=row["size"]))
    require(len({p["bom-ref"] for p in parts}) == len(parts), "Duplicate component reference")
    # File inclusion is not proof of a runtime dependency edge or license completeness.
    obj = {"$schema": "http://cyclonedx.org/schema/bom-1.5.schema.json",
           "bomFormat": "CycloneDX", "specVersion": "1.5", "version": 1,
           "metadata": {"component": artifact, "lifecycles": [{"phase": "post-build"}]},
           "components": parts, "compositions": [{"aggregate": "incomplete", "assemblies": [ref]}]}
    if relationships:
        refs = {p["bom-ref"] for p in parts}
        require(len({entry["ref"] for entry in relationships}) == len(relationships)
                and all(entry["ref"] in refs and set(entry["dependsOn"]) <= refs for entry in relationships),
                "Missing or duplicate declared dependency")
        obj["dependencies"] = sorted(relationships, key=lambda row: row["ref"])
    payload = (json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode()
    require(not source.has_private(payload), "Private marker in bill")
    return payload


def bundled(a, name, ref, evidence, notice, **kwargs):
    actual = a.links.get(notice, notice)
    return component(name, ref, evidence=evidence, evidence_sha256=a.sha(evidence),
                     notice=notice, notice_sha256=a.sha(actual), notice_target=a.links.get(notice), **kwargs)


def python_origins(key, headers):
    if key not in PYTHON_REPOSITORIES:
        return []
    expected = "https://github.com/" + PYTHON_REPOSITORIES[key]
    fields = [(name.lower(),url.strip()) for name,_,url in
              (row.partition(",") for row in headers.get_all("Project-URL",[]))]
    fields.append(("homepage",headers.get("Home-page","")))
    for label, url in sorted(fields,key=lambda field: field[0]=="homepage"):
        if label in {"source","repository","source code","homepage"} and url.rstrip("/") == expected:
            return [origin(expected,"website" if label == "homepage" else "vcs",
                           "Installed Python METADATA. The repository field does not identify a source commit.")]
    raise Invalid("Installed Python metadata differs from the reviewed project link")


def python_packages(a, rows, *, modern=False):
    expected = kit.pins(ROOT / "port/requirements.txt", modern=modern)
    installed, covered, packages = {}, set(), []
    base = RES + "packages/"
    for row in rows:
        meta = RES + row["path"]
        directory = meta.removesuffix("METADATA")
        require(meta.startswith(base) and meta.endswith(".dist-info/METADATA"),
                "Invalid Python metadata path")
        data = BytesHeaderParser().parsebytes(a.read(meta))
        name, version = data["Name"], data["Version"]
        key = kit._canonical(name)
        require((name, version, kit.notices._label(data)) == (row["name"], row["version"], row["license"])
                and key not in installed and expected.get(key) == version, "Python package differs from pins")
        installed[key] = version
        record = directory + "RECORD"
        count = 0
        for file, encoded, size in csv.reader(io.StringIO(a.read(record).decode("utf8"))):
            path = base + file
            require(path in a.files and path not in covered, "Unknown or repeated Python RECORD member")
            if path != record:
                entry = a.files[path]
                value = base64.urlsafe_b64encode(bytes.fromhex(entry["sha256"])).decode().rstrip("=")
                require(encoded == "sha256=" + value and size == str(entry["size"]),
                        "Python RECORD hash or size mismatch")
            covered.add(path)
            count += 1
        notice, label = RES + row["notice"], row["license"]
        shared = key == "lief" and notice == ENGINE + "licenses/Apache_License_2.0.txt"
        require(shared or notice.startswith(directory), "Invalid Python notice location")
        if label == "Apache" and b"Version 2.0" in a.read(notice):
            label = "Apache-2.0"
        packages.append(bundled(a, name, "python:" + key, meta, notice, version=version, license=label,
                                purl=f"pkg:pypi/{key}@{version}", record_members=count,
                                record_sha256=a.sha(record), origins=python_origins(key,data),
                                notice_status="shared-text-only" if shared else "bundled"))
    require(expected == installed and covered == {p for p in a.files if p.startswith(base)},
            "Incomplete Python installation or unlisted package files")
    return packages


def declared_relationships(a, rows):
    """Include positive, unconditional declarations only. Never evaluate package markers."""
    npm = json.loads((ROOT / "port/package-lock.json").read_bytes())["packages"]
    links = []
    for row in rows:
        name = row["name"]
        if row["source"] == "Python METADATA":
            metadata = BytesHeaderParser().parsebytes(a.read(RES + row["path"]))
            ref = "python:" + kit._canonical(name)
            targets = set()
            for raw in metadata.get_all("Requires-Dist", []):
                if ";" in raw:
                    continue  # Includes optional extras and platform-dependent declarations.
                match = re.match(r"^([A-Za-z0-9][A-Za-z0-9._-]*)(?=$|[\s\[(<=>~!])", raw.strip())
                require(match, "Unsupported Python requirement format")
                targets.add("python:" + kit._canonical(match[1]))
        elif name in ("react", "react-dom", "scheduler"):
            ref = "primary:" + name
            targets = {"primary:" + key for key in npm["node_modules/" + name].get("dependencies", {})}
        else:
            continue
        if targets:
            links.append({"ref": ref, "dependsOn": sorted(targets)})
    return links


def java_modules(a, version):
    release = RES + "jre/release"
    info = dict(re.findall(r'^([A-Z_]+)="([^"\n]+)"$', a.read(release).decode(), re.M))
    modules = info["MODULES"].split()
    require(version == info["JAVA_VERSION"] and modules
            and all(re.fullmatch(r"(?:java|jdk)[.a-z0-9]+", x) for x in modules), "Invalid Java release")
    return [bundled(a, module, "jlink:" + module, release, RES + "jre/legal/" + module + "/LICENSE",
                    version=version, notice_status="module-terms", version_source="jre/release")
            for module in sorted(modules)]


def ghidra_notices(a):
    """Only declarations for JARs which are actually present can become entries."""
    labels = {}
    for path in a.files:
        if not path.startswith(ENGINE) or not path.endswith(("/Module.manifest", "/GPL/DMG/LICENSE.txt")):
            continue
        section = None
        for line in a.read(path).decode().splitlines():
            match = re.fullmatch(r"MODULE FILE LICENSE:\s+(\S+\.jar)\s+(.+)", line.strip())
            if match:
                item, title = match.groups()
            elif path.endswith("/GPL/DMG/LICENSE.txt"):
                if line.strip().endswith(":"):
                    section = line.strip()[:-1]
                if not section or not line.strip().endswith(".jar"):
                    continue
                item, title = line.strip(), section
            else:
                continue
            require(re.fullmatch(r"[A-Za-z0-9 ._-]{1,100}", title), "Unsupported engine notice label")
            folder = ENGINE + ("GPL/" if path.startswith(ENGINE + "GPL/") else "") + "licenses/"
            stem = folder + title.replace(" ", "_")
            notice = next((stem + ext for ext in (".txt", ".html") if stem + ext in a.files), None)
            key = (posixpath.dirname(path) + "/" + item).casefold()
            labels[key] = (title, path, notice)
    return labels


def inner_read(z, key):
    require(z.getinfo(key).file_size <= 2*MIB, "Oversized JAR metadata")
    return z.read(key)


def maven(z):
    coords = []
    for member in sorted(z.namelist()):
        if not member.startswith("META-INF/maven/") or not member.endswith("/pom.properties"):
            continue
        raw = inner_read(z, member)
        values = dict(re.findall(r"^(groupId|artifactId|version)\s*=\s*(\S+)\s*$", raw.decode("latin1"), re.M))
        group, name, version = (values[k] for k in ("groupId", "artifactId", "version"))
        require(all(re.fullmatch(r"[\w.-]{1,120}", v, re.ASCII) for v in (group, name))
                and VERSION.fullmatch(version), "Invalid Maven coordinates")
        label, pom_digest = None, None
        pom = member.removesuffix(".properties") + ".xml"
        if pom in z.namelist():
            xml = inner_read(z, pom)
            # Use declarations in this POM only. Do not resolve parents, entities
            # or other XML documents referenced by a bundled library.
            if b"<!DOCTYPE" not in xml and b"<!ENTITY" not in xml and b"\x00" not in xml:
                terms = ET.fromstring(xml).findall("./{*}licenses/{*}license/{*}name")
                if len(terms) == 1:
                    label = {"MIT License": "MIT", "Apache 2": "Apache-2.0",
                             "Apache License, Version 2.0": "Apache-2.0",
                             "The Apache Software License, Version 2.0": "Apache-2.0"}.get(terms[0].text)
                    if label:
                        pom_digest = digest(xml)
        coords.append((name, version, f"pkg:maven/{group}/{name}@{version}", digest(raw), label, pom_digest))
    return coords


def jar_components(a, path, z, labels):
    """Read embedded metadata. Never use the file name as evidence of a license."""
    stem = PurePosixPath(path).stem
    mf = inner_read(z, "META-INF/MANIFEST.MF").decode("latin1").replace("\r\n ", "")
    fields = dict(re.findall(r"^([\w-]+): ([^\r\n]+)", mf, re.M))
    details = dict(evidence=path, version_source="digest-only")
    # Additional inner files travel with the JAR even if its parent already
    # includes a notice. Keep each piece of evidence distinct.
    for entry in sorted(z.namelist()):
        embedded = re.fullmatch(r"(?:META-INF/)?(LICENSE|COPYING|NOTICE)(?:\.txt)?",entry,re.I)
        if embedded:
            key = "jar_"+embedded[1].lower()
            require(key not in details,"Ambiguous embedded JAR notice")
            details[key] = entry
            details[key+"_sha256"] = digest(inner_read(z,entry))
    name, version, purl = stem, None, None
    for key in ("Implementation-Version", "Bundle-Version"):
        if VERSION.fullmatch(fields.get(key, "")):
            version, details["version_source"] = fields[key], "JAR " + key
            break
    is_module = path.startswith(ENGINE) and fields.get("Specification-Vendor") == "Ghidra"
    if is_module and not version and VERSION.fullmatch(fields.get("Specification-Version", "")):
        version, details["version_source"] = fields["Specification-Version"], "JAR Specification-Version"
    match = re.fullmatch(r"(.+?)-(\d[\w.+-]{0,79})", stem, re.ASCII)
    if match:
        name = match[1]
        if not version:
            version, details["version_source"] = match[2], "file-name"
    pom_label = None
    for artifact, release, coordinate, fingerprint, terms, pom_digest in maven(z):
        if artifact + "-" + release == stem:
            name, version, purl = artifact, release, coordinate
            pom_label = terms
            details.update(version_source="Maven pom.properties", pom_properties_sha256=fingerprint,
                           pom_declaration_sha256=pom_digest)
        else:
            # A bundled POM can be shaded into a larger JAR. Its own artifact bytes
            # and runtime behavior are not established by the POM.
            yield component(artifact, "pom:" + path + ":" + coordinate, version=release, purl=coordinate,
                            version_source="additional pom.properties", pom_properties_sha256=fingerprint,
                            pom_declaration_sha256=pom_digest, evidence=path, license=terms,
                            evidence_sha256=a.sha(path), notice_status="declaration-only" if terms else "unresolved")

    label, notice, status = None, None, "unresolved"
    if path.casefold() in labels:
        label, declaration, notice = labels[path.casefold()]
        details["declaration"] = declaration
        status = "declared" if notice else "declaration-only"
        if label == "Apache License 2.0":
            label = "Apache-2.0"
    elif is_module:
        notice, status = ENGINE + "LICENSE", "engine-terms"
    elif path == RES + "jre/lib/jrt-fs.jar":
        notice, status = RES + "jre/legal/java.base/LICENSE", "runtime-terms"
    elif path == RES + "packages/org.jpype.jar":
        notice = next(n for n in a.files if n.startswith(RES + "packages/jpype1-") and n.endswith(".dist-info/LICENSE"))
        details["python_distribution_version"] = BytesHeaderParser().parsebytes(
            a.read(posixpath.dirname(notice) + "/METADATA"))["Version"]
        status = "package-terms"
    else:
        if pom_label:
            label, status = pom_label, "declaration-only"
        bundle = fields.get("Bundle-License", "")
        if re.fullmatch(r"https?://(?:www\.)?apache\.org/licenses/LICENSE-2\.0(?:\.txt)?|Apache 2\.0", bundle):
            label, status = "Apache-2.0", "declaration-only"
        inside = next((x for x in sorted(z.namelist())
                       if re.fullmatch(r"(?:META-INF/)?LICENSE(?:\.txt)?", x, re.I)), None)
        if inside:
            details.update(notice=path + "!/" + inside, notice_sha256=digest(inner_read(z, inside)))
            status = "declared" if label else "notice-in-jar"
        if "/yajsw-stable-" in path:
            # The wrapper's own notice cannot be applied to every JAR under it.
            outer = path.split("/yajsw-stable-", 1)
            parent = outer[0] + "/yajsw-stable-" + outer[1].split("/")[0] + "/LICENSE.txt"
            details.update(container_notice=parent, container_notice_sha256=a.sha(parent))
    if notice:
        details.update(notice=notice, notice_sha256=a.sha(notice))
    yield component(name, "jar:" + path, version=version, purl=purl, sha=a.sha(path),
                    license=label, notice_status=status, **details)


def verify_editor(a):
    manifest = RES + "licenses/editor/editor.lock.json"
    lock = json.loads(a.read(manifest))
    require(lock == kit.editor_inputs.ASSETS, "Editor input lock differs from source")
    inputs = {}
    for name, item in lock.items():
        if name.endswith(".wasm"):
            target = "web/languages/" + name
        elif "LICENSE" in name or name == "lua-license":
            target = "licenses/editor/" + ("lua-license.html" if name == "lua-license" else name)
        else:
            continue
        require(a.sha(RES + target) == item["sha256"], "Editor resource differs from the lock")
        inputs[RES + target] = name
    for path, (archive, checksum) in kit.editor_inputs.DERIVED.items():
        require(a.sha(RES + path) == checksum and archive in lock, "Editor output differs from reference")
        inputs[RES + path] = archive
    actual = {path for path in a.files if path.startswith((RES + "web/languages/", RES + "licenses/editor/"))}
    require(actual == {manifest, *inputs} and set(inputs.values()) == set(lock), "Unexpected editor inventory")
    return {key: dict(input_name=name, input_sha256=lock[name]["sha256"], origins=[
                origin(lock[name]["url"],"distribution","Input referenced by editor.lock.json.",lock[name]["sha256"])])
            for key, name in inputs.items()}


def virtual_files(data):
    """Read the exact editor filesystem layout. These paths are never mounted."""
    size = int.from_bytes(data[:4], "little")
    offset = 4 + size
    require(0 < size <= MIB and offset <= len(data), "Invalid editor filesystem header")
    table = json.loads(data[4:offset])
    seen = set()
    require(isinstance(table, list) and 0 < len(table) <= 4096, "Invalid editor file count")
    for entry in table:
        require(isinstance(entry, list) and len(entry) == 2, "Invalid editor file entry")
        name, length = entry
        require(isinstance(name, str) and name.startswith("/") and safe_name(name[1:]) and name not in seen
                and type(length) is int and 0 <= length <= len(data) - offset, "Invalid editor library member")
        seen.add(name)
        yield name[1:], data[offset:offset + length]
        offset += length
    require(offset == len(data), "Incomplete editor filesystem inventory")


def editor_libraries(a, inputs):
    """Record actual inner libraries. An empty ar header has no library members."""
    terms = {
        "libc++.a": "libcxx-LICENSE",
        "libc++abi.a": "libcxxabi-LICENSE",
        "libclang_rt.builtins-wasm32.a": "compiler-rt-LICENSE",
        "python311.zip": "python-LICENSE",
    }
    for filesystem in ("python.fs", "clang.fs"):
        outer = RES + "web/languages/" + filesystem
        for name, data in virtual_files(a.read(outer, 16*MIB)):
            if not name.endswith((".o", ".a", ".zip")):
                continue
            base = PurePosixPath(name).name
            if base.endswith(".a"):
                require(data.startswith(b"!<arch>\n"), "Invalid editor archive header")
                if len(data) == 8:
                    continue
            notice = RES + "licenses/editor/" + terms.get(base, "wasi-libc-LICENSE")
            yield bundled(a, base, "wasi:" + name, outer, notice, sha=digest(data),
                          version_source="digest-only", notice_status="related-terms",
                          virtual_member=name, virtual_bytes=len(data), **inputs[outer])


def mac_dependencies(a, rows, *, modern=False, decoder=False):
    python = [r for r in rows if r["source"] == "Python METADATA"]
    parts = python_packages(a, python, modern=modern)
    npm = json.loads((ROOT / "port/package-lock.json").read_bytes())["packages"]
    names = {"Ghidra", "Java", "CPython", "Runno WASI", "react", "react-dom", "scheduler",
             "CPython WASI", "Clang WASI", "LLD WASI", "Lua WASI", "WasmEdge QuickJS",
             "QuickJS", "WASI libc and C++ headers", *FONTS.values()}
    if decoder:
        names.add("Capstone")
    require(names == {r["name"] for r in rows if r not in python}, "Unexpected primary dependency inventory")
    editor_inputs = verify_editor(a)
    parts.extend(editor_libraries(a, editor_inputs))
    for r in rows:
        if r["source"] == "Python METADATA":
            continue
        name, version, label = r["name"], r["version"], r["license"]
        path, notice = RES + r["path"], RES + r["notice"]
        provenance = dict(editor_inputs.get(path,{}))
        purl, status, exact = None, "bundled", False
        version_source, credit = r["source"], None
        if version == "SHA-256 " + a.sha(path)[:12]:
            version = None
        if name in ("react", "react-dom", "scheduler"):
            spec = npm["node_modules/" + name]
            require(spec["version"] == version and path == RES + "web/react.js"
                    and spec["integrity"].startswith("sha512-"),
                    "Bundled interface differs from package lock")
            purl = f"pkg:npm/{name}@{version}"
            tarball = base64.b64decode(spec["integrity"][7:],validate=True).hex()
            provenance["origins"] = [origin(spec["resolved"],"distribution",
                "Tarball integrity recorded by package-lock.json. Installed bundle has a separate digest.",
                tarball, "SHA-512")]
        if name == "Capstone":
            require(decoder and version == kit.decoder.VERSION and path == RES + kit.decoder.LIBRARY
                    and notice == RES + kit.decoder.NOTICE, "Unexpected decoder metadata")
            provenance["origins"] = [origin("https://github.com/capstone-engine/capstone/releases/tag/" + version,
                "release-notes", "Capstone. The pinned Mac wheel and digest are recorded separately in decoder.py.")]
        if name.startswith("Ghidra GNU demangler "):
            gnu = kit.gnu
            require(modern and version in gnu.VERSIONS and name == "Ghidra GNU demangler " + version
                    and path == RES + gnu.HELPERS[gnu.VERSIONS.index(version)] and notice == RES + gnu.NOTICE
                    and label == "GPL-3.0" and a.sha(path) in (
                        gnu.RAW[r["path"]]["sha256"], gnu.SIGNED[r["path"]]["sha256"]),
                    "Unexpected native GNU demangler")
            provenance["origins"] = [origin(kit.engine122.GHIDRA_URL, "distribution",
                "Source archive. The local arm64 helper has its own digest.", kit.engine122.GHIDRA_SHA, "SHA-256")]
            exact = True
        if name in RUNTIME_SOURCES:
            expected, url = RUNTIME_SOURCES[name]
            if modern and name in ("Java", "Ghidra"):
                expected = kit.engine122.VERSIONS[name.lower()]
                url = ("https://github.com/adoptium/temurin25-binaries/releases/tag/jdk-25.0.5.1%2B2"
                       if name == "Java" else
                       "https://github.com/NationalSecurityAgency/ghidra/releases/tag/Ghidra_12.2_build")
            require(version == expected, "Unexpected runtime release")
            provenance["origins"] = [origin(url, "release-notes",
                "Upstream release reference. The application uses a selected runtime tree.")]
            if name == "CPython":
                provenance["origins"].append(origin("https://docs.astral.sh/uv/concepts/python-versions/",
                    "documentation","The Mac build uses the managed CPython distribution."))
        if name == "Java":
            parts.extend(java_modules(a, version))
        if name == "Ghidra":
            require(("application.version=" + version).encode() in a.read(path).splitlines(),
                    "Engine metadata differs from catalog")
        if name in FONTS.values():
            key = next(k for k,v in FONTS.items() if v == name)
            info = FONT_METADATA[key]
            require(label == "OFL-1.1" and a.sha(path) == info["sha256"]
                    and a.sha(notice) == info["notice_sha256"]
                    and version in (None, info["version"]), "Unexpected font version, data or terms")
            version, version_source, credit = info["version"], "WOFF2 name table", info["copyright"]
            provenance["origins"] = font_fields(key)["origins"]
            exact = True
        if name in {"WASI libc and C++ headers", "WasmEdge QuickJS", "Java", "Ghidra", "CPython"}:
            status = "additional-terms"
        if name == "WASI libc and C++ headers":
            label = None
        if name == "Runno WASI":
            purl = f"pkg:npm/%40runno/wasi@{version}"
        if name == "Lua WASI":
            purl = f"pkg:npm/%40antonz/lua-wasi@{version}"
        parts.append(bundled(a, name, "primary:" + name, path, notice, version=version,
                             license=label, sha=a.sha(path) if exact else None, purl=purl,
                             version_source=version_source if version else "digest-only", notice_status=status,
                             copyright_text=credit,
                             **provenance))
    labels = ghidra_notices(a)
    for path in sorted(a.files):
        if path.endswith(".jar"):
            with zipfile.ZipFile(io.BytesIO(a.read(path, 64*MIB))) as jar:
                parts.extend(jar_components(a, path, jar, labels))
    return parts


def mac(a):
    info = plistlib.loads(a.read(APP + "Info.plist", 65536))
    require(a.sha(APP + "Info.plist") == kit.sha256(ROOT / "port/Info.plist"),
            "Application metadata differs from the checked-in plist")
    catalog = json.loads(a.read(RES + "DEPENDENCIES.json"))
    kit.components.validate(catalog)
    modern = kit.engine122.check(catalog["files"])
    decoder = kit.decoder.check(catalog["files"])
    require(catalog["locks"] == kit.locks(modern=modern), "Mac build locks differ from checkout")
    app = {"version": info["CFBundleShortVersionString"], "build": info["CFBundleVersion"]}
    require(app == catalog["application"] and info["CFBundleExecutable"] == "ReverseMaxxing",
            "Application version or identity mismatch")
    mandatory = {APP + p for p in ("Info.plist", "MacOS/ReverseMaxxing", "_CodeSignature/CodeResources")}
    require({p for p in a.files if not p.startswith(RES)} == mandatory
            and a.files[APP + "MacOS/ReverseMaxxing"]["kind"] == "executable"
            and reader_target(a.read(APP + "MacOS/ReverseMaxxing",64*MIB),"darwin","arm64"),
            "Unexpected Mac wrapper inventory")
    actual = {p.removeprefix(RES): value for p, value in a.files.items()
              if p.startswith(RES) and p != RES + "DEPENDENCIES.json"}
    require(actual == catalog["files"] and not any(p.startswith(("original/", "base/")) for p in actual),
            "Resource inventory does not match Mac archive")
    kit.assert_sources(actual)
    for name in ("LICENSE", "NOTICE.md", "PRIVACY.md"):
        require(a.sha(RES + name) == kit.sha256(ROOT / name), "Mac project notices differ from sources")
    rows = catalog["dependencies"]
    return app, mac_dependencies(a, rows, modern=modern, decoder=decoder), declared_relationships(a, rows)


def fonts():
    for key, title in FONTS.items():
        root = ROOT / "shared/fonts"
        font = (root / (key + "UIMixVar.woff2")).read_bytes()
        terms = (root / (key + "-OFL.txt")).read_bytes()
        kit.notices.verify_font(key, font, terms)
        yield key, title, font, terms


def font_fields(key):
    meta = FONT_METADATA[key]
    website = meta["copyright"].split("(")[-1].removesuffix(")")
    return dict(version=meta["version"], version_source="WOFF2 name table",
                license="OFL-1.1", copyright_text=meta["copyright"],
                origins=[origin(website,"website","Font project credited by the supplied WOFF2 subset.")])


def demo_components(data):
    encoded = re.findall(rb"data:font/woff2;base64,([a-zA-Z0-9+/=]+)", data)
    decoded = [base64.b64decode(x, validate=True) for x in encoded]
    text = re.findall(r'<template id="font-licenses">(.+?)</template>', data.decode("utf8"), re.S)
    expected = list(fonts())
    terms = "\n".join(t.decode("utf8").replace("\r\n", "\n") for _, _, _, t in expected)
    require(decoded == [font for _, _, font, _ in expected] and len(text) == 1 and html.unescape(text[0]) == terms,
            "Embedded fonts or notices differ from the shared files")
    return [component(title, "font:" + key, sha=digest(font), **font_fields(key),
                      evidence="index.html (decoded WOFF2)", notice="index.html#font-licenses",
                      notice_sha256=digest(terms.encode()), notice_status="embedded-combined-text")
            for key, title, font, _ in expected]


def checkout_hashes(reader, denied):
    entries = {name: kit.sha256(path) for name, path in source.files(reader=reader).items()}
    require(not denied.intersection(entries.values()), "Excluded material in review checkout")
    return entries


def recipe(stem, review):
    """Describe the source used for inspection, without asserting binary provenance."""
    reader = stem in READERS
    instructions = ("portable/build.py" if reader else "tools/site.mjs" if stem == SITE else
                    "port/rebuild.sh" if stem == MAC else "tools/build-demo.mjs" if stem == "demo" else
                    "tools/package_source.py")
    entries = review[reader]
    return dict(recipe=instructions, recipe_sha256=entries[instructions],
                review_source_edition="Reader-source" if reader else "source",
                review_source_sha256=source.source_identity(entries))


def source_components(a, stem, data, listing):
    prefix = stem + "/"
    require(set(a.files) == {prefix + k for k in listing}, "Source archive differs from the explicit inventory")
    for name, sha in listing.items():
        require(not name.startswith("port/base/") and a.files[prefix + name]["sha256"] == sha,
                "Source member differs from checkout")
    require(a.read(prefix + "docs/demo/index.html") == data, "Source demo mismatch")
    return [bundled(a, title, "font:" + key, prefix + "shared/fonts/" + key + "UIMixVar.woff2",
                    prefix + "shared/fonts/" + key + "-OFL.txt", sha=digest(font),
                    **font_fields(key), notice_status="bundled")
            for key, title, font, _ in fonts()]


def go_version(data, os_name, arch="amd64"):
    # Go's inline build information has two varint-prefixed strings after the header.
    magic = b"\xff Go buildinf:"
    require(data.count(magic) == 1, "Missing or ambiguous Go build record")
    start = data.index(magic)
    require(data[start+14:start+16] == b"\x08\x02", "Unsupported Go build record")
    offset = start + 32

    def field():
        nonlocal offset
        size = 0
        for shift in (0, 7, 14):
            require(offset < len(data), "Truncated Go build record")
            byte = data[offset]
            offset += 1
            size += (byte & 127) << shift
            if byte < 128:
                require(0 < size <= 65536 and offset + size <= len(data), "Bad Go field length")
                offset += size
                return data[offset-size:offset]
        raise Invalid("Bad Go build record")

    version = field()
    require(re.fullmatch(rb"go\d+\.\d+(?:\.\d+)?", version), "Unknown Go release")
    properties = field()[16:-16].decode("utf8").splitlines()
    require({"path\treversemaxxing/reader", "mod\treversemaxxing/reader\t(devel)\t",
             "build\tGOOS=" + os_name, "build\tGOARCH=" + arch,
             "build\tCGO_ENABLED=0", "build\t-trimpath=true"} <= set(properties)
            and not any(line.startswith(("dep\t", "=>\t", "build\tvcs")) for line in properties),
            "Unexpected Go module, target or build flags")
    return version[2:].decode("ascii")


def verify_go_root(root):
    """Re-check the pinned Go vendor inventory without executing a compiler."""
    root = root.resolve(strict=True)

    def read(path):
        require(path.resolve(strict=True) == path and path.is_file() and path.stat().st_size <= MIB,
                "Expected a regular Go inventory file")
        return path.read_bytes()

    release = read(root / "VERSION").splitlines()
    require(release and release[0].startswith(b"go"), "Expected a Go release")
    version = release[0][2:].decode("ascii")
    require(version in GO_VENDOR, "Unreviewed Go release")
    vendor = root / "src/vendor"
    manifest = read(vendor / "modules.txt")
    require(digest(manifest) == GO_MANIFEST_SHA256[version], "Go vendor manifest differs from the reviewed copy")
    modules = re.findall(r"^# golang\.org/x/(\w+) v(\S+)$", manifest.decode("utf8"), re.M)
    require(sorted(modules) == sorted(GO_VENDOR[version].items()), "Unexpected Go vendor module versions")
    notice = root / "LICENSE"
    # Homebrew installs the shared notice next to libexec.
    if root.name == "libexec" and not notice.exists() and not notice.is_symlink():
        notice = root.parent / "LICENSE"
    for path in [notice, *(vendor / "golang.org/x" / name / "LICENSE" for name, _ in modules)]:
        require(digest(read(path)) == GO_LICENSE_SHA256, "Unexpected Go or vendor license text")
    return version


def reader_target(data, os_name, arch):
    require(arch in {"amd64", "arm64"}, "Unsupported Reader CPU architecture")
    arm = arch == "arm64"
    if os_name == "windows":
        offset = int.from_bytes(data[60:64], "little")
        return (offset >= 64 and data[:2] == b"MZ"
                and data[offset:offset+6] == b"PE\0\0" + (b"\x64\xaa" if arm else b"\x64\x86"))
    if os_name == "darwin":
        return data[:8] == b"\xcf\xfa\xed\xfe" + (b"\x0c" if arm else b"\x07") + b"\0\0\x01"
    return (os_name == "linux" and data.startswith(b"\x7fELF\x02\x01")
            and data[18:20] == (b"\xb7\x00" if arm else b"\x3e\x00"))


def reader_components(a, os_name, demo, app, arch="amd64", toolchain=None):
    exe = "ReverseMaxxing" + (".exe" if os_name == "windows" else "")
    go_license = "licenses/Go-LICENSE.txt"
    require(set(a.files) == {exe, "LICENSE", "README.md", go_license, "licenses/Inter-OFL.txt",
                             "licenses/JetBrainsMono-OFL.txt"} and a.files[exe]["kind"] == "executable",
            "Unexpected Reader ZIP contents")
    require(a.sha("LICENSE") == kit.sha256(ROOT / "LICENSE")
            and a.sha("README.md") == kit.sha256(ROOT / "docs/PLATFORMS.md")
            and a.sha(go_license) == GO_LICENSE_SHA256,
            "Reader documentation or license changed")
    data = a.read(exe, 64*MIB)
    release = re.search(rb'^const version = "([^"\n]+)"', (ROOT / "portable/main.go").read_bytes(), re.M)
    require(reader_target(data, os_name, arch), "Reader header differs from the ZIP target")
    require(release and release[1].split()[0] == app["version"].encode()
            and release[1].endswith(b"build " + app["build"].encode()),
            "Reader source and Studio release identifiers differ")
    require(release[1] in data, "Reader build identifier differs from portable/main.go")
    require(demo in data, "Reader contains a different demo. Rebuild from the matching source tree.")
    for file, path in source.files(reader=True).items():
        if file.startswith(("portable/web/", "port/independent/web/")) or file == "port/mark.svg":
            require(path.read_bytes() in data, "Missing or stale Reader web resource: " + file)
    version = go_version(data, os_name, arch)
    require(version in GO_VENDOR, "Review the Reader Go release, module versions and runtime license")
    require(toolchain is None or version == toolchain, "Go tools and Reader release differ")
    parts = [bundled(a, "Go runtime and standard library", "go:runtime", exe, go_license,
                     version=version, license="BSD-3-Clause", version_source="Go build info",
                     vendor_manifest_sha256=GO_MANIFEST_SHA256[version],
                     origins=[origin("https://go.dev/dl/","website","Upstream Go toolchain releases.")],
                     notice_status="bundled")]
    for package, module_version in GO_VENDOR[version].items():
        name = "golang.org/x/" + package
        if ("vendor/" + name + "/").encode() in data:
            parts.append(bundled(a, name, "go:" + name, exe, go_license, version=module_version,
                                 license="BSD-3-Clause", purl=f"pkg:golang/{name}@v{module_version}",
                                 version_source="Go " + version + " src/vendor/modules.txt and executable marker",
                                 notice_status="identical-runtime-text"))
    for key, title, font, terms in fonts():
        notice = "licenses/" + key + "-OFL.txt"
        require(font in data and a.read(notice) == terms, "Reader fonts or notices differ")
        parts.append(bundled(a, title, "font:" + key, exe, notice, sha=digest(font),
                             **font_fields(key), notice_status="bundled"))
    return parts


def site_components(a, demo):
    prefix = SITE + "/"
    expected = {"index.html", "site.js", "site.css", "demo/index.html", "LICENSE", "PRIVACY.md", "README.md",
                "media/mark.svg", "media/favicon.svg", "media/studio.png", "media/preview.png", "media/receipt.png", "media/social.png", "media/walkthrough.mp4"}
    expected.update("fonts/" + key + suffix for key in FONTS for suffix in ("UIMixVar.woff2", "-OFL.txt"))
    expected.update("width/" + name for name in ("index.html", "width.css", "width.js", "studio.js",
                                                 "observations.js", "fixture.py", "VERIFY.md", "share.png",
                                                 "selected.json", "observations.csv", "width_verify.py"))
    require(set(a.files) == {prefix + k for k in expected}, "Unexpected site inventory")
    checker = kit._source_module("site_review", "tools/public_check.py")
    for name in sorted(expected):
        file = ROOT / (name if name == "LICENSE" else "docs/" + name if name.startswith(("demo/", "width/")) else "docs/site/" + name)
        if name == "width/width_verify.py":
            file = ROOT / "tools/width_verify.py"
        require(file.resolve(strict=True) == file and file.is_file(), "Site source must be a regular local file")
        data = file.read_bytes()
        if name in ("index.html", "README.md"):
            # Mirror the site packager's sibling links in the standalone archive.
            data = data.replace(b"../demo/index.html",b"demo/index.html").replace(b"../../LICENSE",b"LICENSE")
            data = data.replace(b"../width/index.html",b"width/index.html")
        if name in ("width/index.html", "width/width.css"):
            data = data.replace(b"../site/", b"../")
        if name in ("width/VERIFY.md", "width/width.js"):
            data = data.replace(b"../../tools/width_verify.py", b"width_verify.py")
        checker.media(name, data)
        require(a.files[prefix + name]["kind"] == "file" and a.sha(prefix + name) == digest(data),
                "Site content differs from source: " + name)
    require(a.read(prefix + "demo/index.html") == demo
            and a.sha(prefix + "media/mark.svg") == kit.sha256(ROOT / "port/mark.svg"), "Site demo or mark differs")
    parts = []
    for key, title, font, terms in fonts():
        file = prefix + "fonts/" + key + "UIMixVar.woff2"
        notice = prefix + "fonts/" + key + "-OFL.txt"
        require(a.read(file) == font and a.read(notice) == terms, "Site font or notice differs")
        parts.append(bundled(a, title, "font:" + key, file, notice, sha=digest(font), **font_fields(key),
                             notice_status="bundled"))
    return parts


def release_files(folders, scope, all_readers):
    if isinstance(folders, Path):
        folders = [folders]
    require(folders and all(p.is_dir() and not p.is_symlink() for p in folders), "Choose regular archive folders")
    required = set()
    optional = set()
    if scope in ("sources", "release", "public"):
        required.update(("ReverseMaxxing-source", "ReverseMaxxing-Reader-source"))
        optional.add(SITE)
    if scope == "site":
        required.add(SITE)
    if scope == "studio":
        required.add(MAC)
    if scope == "release":
        required.update((MAC, "ReverseMaxxing-Windows-x64", "ReverseMaxxing-Linux-x64"))
    if scope in ("readers", "release", "public"):
        (required if all_readers else optional).update(READERS)
    else:
        require(not all_readers, "Reader archives are outside the requested scope")
    result = {}
    for stem in sorted(required | optional):
        candidates = [p / (stem + ".zip") for p in folders]
        found = [p for p in candidates if p.is_symlink() or p.exists()]
        require(len(found) <= 1, "Ambiguous duplicate archive: " + stem)
        require(found or stem not in required, "Missing release archive: " + stem)
        if found:
            result[stem] = found[0]
    require(result, "No archives for the requested scope")
    return result


def documents(folder, demo, scope="release", all_readers=False, go_root=None):
    denied = excluded()
    if scope != "studio":
        require(demo.is_file() and not demo.is_symlink() and demo.stat().st_size < 8*MIB, "Invalid demo file")
        data = demo.read_bytes()
        require(data == (ROOT / "docs/demo/index.html").read_bytes() and digest(data) not in denied,
                "Demo differs from checkout")
        demo_parts = demo_components(data)
    result = {}
    info = plistlib.loads((ROOT / "port/Info.plist").read_bytes())
    app = {"version": info["CFBundleShortVersionString"], "build": info["CFBundleVersion"]}
    require(VERSION.fullmatch(app["version"]) and VERSION.fullmatch(app["build"]), "Invalid release version")
    archives = release_files(folder, scope, all_readers)
    require(go_root is None or READERS.keys() & archives.keys(), "Go metadata check requires a Reader ZIP")
    toolchain = verify_go_root(go_root) if go_root is not None else None
    editions = {stem in READERS for stem in archives}
    if "ReverseMaxxing-Reader-source" in archives:
        editions.add(True)
    review = {reader:checkout_hashes(reader,denied) for reader in editions}
    for stem, path in archives.items():
        before = path.stat()
        sha = archive_digest(path)
        target = {}
        with zipfile.ZipFile(path) as z:
            a = Archive(z, denied, stem == MAC)
            check_packaging(z, stem, before.st_size)
            if stem == MAC:
                actual, parts, graph = mac(a)
                require(app == actual, "Source and Mac releases differ")
                license_file = RES + "LICENSE"
                target = dict(target_os="darwin", target_arch="arm64", relationships=graph)
            elif stem.endswith("-source"):
                parts = source_components(a, stem, data, review[stem == "ReverseMaxxing-Reader-source"])
                sources = {k.removeprefix(stem + "/"):v["sha256"] for k,v in a.files.items()}
                target = dict(source_sha256=source.source_identity(sources))
                license_file = stem + "/LICENSE"
            elif stem == SITE:
                parts = site_components(a, data)
                license_file = SITE + "/LICENSE"
            else:
                os_name, arch = READERS[stem]
                target = dict(target_os=os_name, target_arch=arch)
                parts = reader_components(a, os_name, data, app, arch, toolchain)
                license_file = "LICENSE"
            # Original contributions only. Do not label the entire distribution MIT.
            result[stem + ".cdx.json"] = bill(path.name, sha, app, parts, a.files, project_license="MIT",
                                               project_notice=license_file, project_notice_sha256=a.sha(license_file),
                                               exclusion_list_sha256=kit.sha256(ROOT / "tools/excluded.sha256"),
                                               **recipe(stem,review), **target)
        after = path.stat()
        require((before.st_ino, before.st_size, before.st_mtime_ns) ==
                (after.st_ino, after.st_size, after.st_mtime_ns), "Archive changed during inspection")
    if scope not in ("readers", "studio"):
        result["ReverseMaxxing-demo.cdx.json"] = bill("index.html", digest(data), app, demo_parts,
                                                      project_license="MIT", project_notice="See source ZIP LICENSE",
                                                      project_notice_sha256=kit.sha256(ROOT / "LICENSE"),
                                                      **recipe("demo",review))
    require(all(checkout_hashes(reader,denied)==entries for reader,entries in review.items()),
            "Reviewed source files changed during inspection")
    return result


def export(action, folder, demo, output, scope="release", all_readers=False, go_root=None):
    require(not output.is_symlink() and not any(p.casefold().endswith(".app") or p.casefold() == ".git"
                                              for p in output.resolve().parts),
            "Choose a separate output directory outside applications and Git metadata")
    if action == "generate":
        require(not output.exists() or output.is_dir() and not any(output.iterdir()), "Use an empty output directory")
    result = documents(folder, demo, scope, all_readers, go_root)
    if action == "generate":
        output.mkdir(parents=True, exist_ok=True)
        for name, payload in sorted(result.items()):
            with (output / name).open("xb") as f:
                f.write(payload)
    else:
        require(output.is_dir() and {p.name for p in output.glob("*.cdx.json")} == set(result),
                "SBOM set differs from the release inventory")
        for name, payload in result.items():
            path = output / name
            require(not path.is_symlink() and path.is_file() and path.stat().st_size == len(payload)
                    and path.read_bytes() == payload, "SBOM mismatch: " + name)
    return {name: digest(payload) for name, payload in result.items()}


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("action", choices=["generate", "verify"])
    cli.add_argument("archives", type=Path, nargs="+", help="One or more non-recursive archive folders")
    cli.add_argument("--scope", choices=["release", "public", "sources", "readers", "site", "studio"],
                     default="release", help="Local release set, public candidates excluding Studio, or one edition")
    cli.add_argument("--all-readers", action="store_true", help="Require all six Reader OS/CPU combinations")
    cli.add_argument("--go-root", type=Path, help="Check Reader versions and notices against this local Go tree")
    cli.add_argument("--demo", type=Path, default=ROOT / "docs/demo/index.html")
    cli.add_argument("--output", type=Path, required=True, help="Separate folder of .cdx.json files")
    args = cli.parse_args()
    try:
        result = export(args.action, args.archives, args.demo, args.output, args.scope, args.all_readers, args.go_root)
    except Invalid as exc:
        cli.error(str(exc))
    except (OSError, zipfile.BadZipFile, ValueError, KeyError, IndexError, TypeError, RuntimeError,
            AttributeError, csv.Error, ET.ParseError, plistlib.InvalidFileException) as exc:
        cli.error("Unable to validate the local release set (" + type(exc).__name__ + ")")
    for name, value in sorted(result.items()):
        print(value, name, sep="  ")


if __name__ == "__main__":
    main()
