# SPDX-License-Identifier: MIT
"""A linked import thunk and its supplier can legitimately share a retained name."""
from pathlib import Path
import json
import sqlite3
import sys
import unittest
from unittest.mock import patch

SOURCE = Path(__file__).resolve().parents[1] / "port" / "independent"
with patch.object(sys, "path", [str(SOURCE), *sys.path]):
    from service import deep_reports
    from service.deep_index import SCHEMA_SQL, dump, identity


SYMBOL = "_canvas_spacing"


def add(db, table, **values):
    sql = f"INSERT INTO {table}({','.join(values)}) VALUES({','.join('?' for _ in values)})"
    return db.execute(sql, tuple(values.values())).lastrowid


def module(db, pid, role, rva, *, arch="arm64", key=None):
    sha = identity(pid, role, key)
    mid = identity("local", sha, arch, "Mach-O")
    imported = role == "thunk"
    metadata = dict(install_name="libview" if imported else "libunits",
                    dependencies=["libunits"] if imported else [])
    add(db, "modules", mid=mid, sha256=sha, architecture=arch, format="Mach-O", profile="local",
        size=4096, stage="complete", known=1, metadata=dump(metadata))
    # The installed identity, not a display filename or rank, drives the evidence.
    add(db, "members", pid=pid, mid=mid, name="same-display-name", rank=0, reused=0)
    add(db, "functions", mid=mid, rva=hex(rva), address=hex(0x1000+rva), size=8, name=SYMBOL,
        namespace="", signature="", exported=int(not imported), thunk=int(imported), entry=0, status="ok")
    return dict(module=mid, rva=hex(rva))


def project(db, pid, offset):
    add(db, "projects", id=pid, name="sample", profile="local", created=0, updated=0,
        status="complete", phase="summary", bytes=8192, files=2, ready=1, linked=1)
    source = module(db, pid, "thunk", 0x10 + offset)
    target = module(db, pid, "export", 0x10 + offset)
    name = dict(symbol=SYMBOL, library="libunits", ordinal=None, version="")
    edge = dict(source=source["rva"], site=source["rva"], kind="import", target=None)
    raw = dict(edge, **name, origin="Ghidra thunk", via_thunk=source["rva"], computed=False)
    eid = add(db, "edges", **edge, mid=source["module"], raw=dump(raw), symbol=SYMBOL, library="libunits")
    candidate = dict(name, mid=target["module"], rva=target["rva"], known_function=True,
                     library_origin="install-name", catalog_status="ready", architecture="arm64", format="Mach-O")
    binding = dict(status="linked", target_mid=target["module"], target_rva=target["rva"])
    info = dict(binding, candidates=[candidate], declarations=[name], conflicts=[], truncated=False)
    add(db, "bindings", pid=pid, eid=eid, **binding, reason="fixture", candidates=dump(info))
    return dict(thunk=source, export=target, edge=eid)


class BoundRoles(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA foreign_keys=ON")
        self.db.executescript(SCHEMA_SQL)
        self.a, self.b = project(self.db, "A", 0), project(self.db, "B", 0x40)

    def detail(self, role):
        return deep_reports.comparison(self.db, "A", "B", **self.a[role])

    def rejected(self, count=2):
        for role in ("export", "thunk"):
            row = self.detail(role)
            self.assertIsNone(row["after"])
            self.assertNotIn("role_match", row)
            self.assertEqual(row["status"], "unknown")
            self.assertEqual(len(row["alternatives"]), count)

    def mutate(self, transform, *, raw=False, pid="B"):
        table, field = ("edges","raw") if raw else ("bindings","candidates")
        key = (self.a if pid == "A" else self.b)["edge"]
        current = self.db.execute(f"SELECT {field} FROM {table} WHERE eid=?", (key,)).fetchone()[0]
        value = json.loads(current)
        transform(value)
        self.db.execute(f"UPDATE {table} SET {field}=? WHERE eid=?", (dump(value),key))

    def test_explicit_export_and_thunk_have_distinct_roles_in_both_builds(self):
        self.db.commit()
        self.db.execute("PRAGMA query_only=ON")
        self.db.execute("BEGIN")
        page = deep_reports.comparison(self.db, "A", "B")
        self.assertEqual(len(page["items"]), 2)
        for role in ("export", "thunk"):
            row = self.detail(role)
            listed = next(r for r in page["items"] if r["before"]["module"] == self.a[role]["module"])
            self.assertIsNotNone(row["after"])
            self.assertEqual(row["after"]["module"], self.b[role]["module"])
            self.assertEqual(row["after"]["rva"], self.b[role]["rva"])
            self.assertEqual(row["after"], listed["after"])
            self.assertEqual(row["role_match"], dict(role=role, before=self.a, after=self.b))
            self.assertEqual(row["role_match"], listed["role_match"])
            self.assertEqual(row["status"], "unknown")  # Missing bodies cannot establish behavior.
            self.assertNotIn("replay", row)
            self.assertEqual(listed["status"], "review")

    def test_direction_is_reversible_even_at_the_same_offset(self):
        for role in ("export", "thunk"):
            row = deep_reports.comparison(self.db, "B", "A", **self.b[role])
            self.assertIsNotNone(row["after"])
            self.assertEqual(row["after"]["module"], self.a[role]["module"])
            self.assertEqual(row["role_match"]["role"], role)

    def test_missing_source_or_destination_binding(self):
        for pid in ("A", "B"):
            self.db.execute("SAVEPOINT fixture")
            self.db.execute("DELETE FROM bindings WHERE pid=?", (pid,))
            self.rejected()
            self.db.execute("ROLLBACK TO fixture")
            self.db.execute("RELEASE fixture")

    def test_two_visible_suppliers(self):
        module(self.db, "B", "export", 0x20, key="second")
        self.rejected(3)

    def test_two_source_suppliers(self):
        module(self.db, "A", "export", 0x20, key="second")
        self.rejected()

    def test_direction_requires_the_exact_export(self):
        self.db.execute("UPDATE bindings SET target_mid=? WHERE pid='B'", (self.a["export"]["module"],))
        self.rejected()

    def test_computed_call_or_unverified_stub(self):
        for change in (dict(computed=True), dict(kind="direct"), dict(origin="Ghidra call instruction"),
                       dict(via_thunk="0x44"), dict(symbol="_other"), dict(library="libother")):
            with self.subTest(change=change):
                self.db.execute("SAVEPOINT fixture")
                self.mutate(lambda data: data.update(change), raw=True)
                self.rejected()
                self.db.execute("ROLLBACK TO fixture")
                self.db.execute("RELEASE fixture")

    def test_no_choice_by_unverified_roles(self):
        self.db.execute("UPDATE functions SET exported=0 WHERE mid=?", (self.b["export"]["module"],))
        self.rejected()

    def test_unknown_or_ambiguous_declarations(self):
        for change in (lambda r:r["candidates"].append(dict(r["candidates"][0])),
                       lambda r:r["declarations"].clear(),
                       lambda r:r["declarations"][0].update(library="libother"),
                       lambda r:r["declarations"][0].update(symbol="_other"),
                       lambda r:r["candidates"][0].update(catalog_status="partial"),
                       lambda r:r["candidates"][0].update(library_origin="file-name"),
                       lambda r:r["candidates"][0].update(rva="0x77"),
                       lambda r:r.update(status="ambiguous"),
                       lambda r:r.update(conflicts=[{"library":"libother"}]),
                       lambda r:r.update(truncated=True)):
            with self.subTest(change=change):
                self.db.execute("SAVEPOINT fixture")
                self.mutate(change)
                self.rejected()
                self.db.execute("ROLLBACK TO fixture")
                self.db.execute("RELEASE fixture")

    def test_thunk_with_a_second_outgoing_edge(self):
        self.db.execute("""INSERT INTO edges(mid,source,site,target,kind,symbol,library,raw)
                           SELECT mid,source,'0x54',target,'indirect',symbol,library,raw FROM edges WHERE eid=?""",
                        (self.b["edge"],))
        self.rejected()

    def test_modules_from_another_profile(self):
        self.db.execute("UPDATE modules SET profile='other' WHERE mid=?", (self.b["export"]["module"],))
        self.rejected()

    def test_changed_library_identity(self):
        self.db.execute("UPDATE modules SET metadata=? WHERE mid=?",
                        (dump(dict(install_name="libother")), self.b["export"]["module"]))
        self.rejected()

    def test_incomplete_project(self):
        self.db.execute("UPDATE projects SET linked=0 WHERE id='A'")
        self.rejected()

    def test_invalid_metadata(self):
        self.db.execute("UPDATE bindings SET candidates='[]' WHERE pid='B'")
        self.rejected()


if __name__ == "__main__":
    unittest.main()
