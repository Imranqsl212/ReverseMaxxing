# SPDX-License-Identifier: MIT
"""Declaration, use, and access pages over inert in-memory project fixtures."""

from contextlib import contextmanager
from copy import deepcopy
import json
from pathlib import Path
import sqlite3
import sys
import unittest
from unittest.mock import patch
import uuid
import zlib

SOURCE = Path(__file__).resolve().parents[1] / "port" / "independent"
with patch.object(sys, "path", [str(SOURCE), *sys.path]):
    from service import deep_declarations as catalog
    from service.deep_index import SCHEMA_SQL, dump, identity


PID = "example"
FIRST = "a" * 64
SECOND = "b" * 64


def example(index, *, partial=False, label="Widget", source="inferred", offset=0):
    """An engine catalog with a recursive record, an enum and a function reference."""
    address, rva = hex(0x1000 + 16 * index), hex(16 * index)
    key = address + ":0"
    graph = dict(
        partial=False,
        variables=[dict(role="return", name="", ref=2, source="inferred"),
                   dict(role="parameter", name="input", ref=0, source=source),
                   dict(role="local", name="copy", ref=3, source="inferred")],
        types=[dict(name=label + " *", size=8, kind="pointer", target=1),
               dict(name=label, size=16, kind="struct", count=2, members=[
                    dict(offset=offset, size=2, name="width", ref=2),
                    dict(offset=8, size=8, name="next", ref=0)]),
               dict(name="ushort", kind="scalar", size=2, signed=False),
               dict(name="Element", kind="alias", size=8, target=0),
               dict(name="Mode", kind="enum", count=1, size=8, signed=False,
                    values=[dict(name="large", value="18446744073709551615")]),
               dict(name="Place", kind="function", size=0, count=1, variadic=False,
                    return_ref=2, parameters=[dict(name="p", ref=0)])])
    return dict(
        address=address, rva=rva, status="partial" if partial else "ok", type_info=graph,
        parameter_counts={"database": 0, "high": 1}, parameters=[dict(index=0, size=8, symbol_id="1")],
        instructions=[dict(address=address, mnemonic="ldrh", text="ldrh w0,[x0]", bytes="00 00 40 79")],
        high_available=True, high_operations=[dict(id=key, address=address, opcode="LOAD", block="0", width=16)],
        line_map=[dict(address=address, line=3)], pseudocode="private body text", reason="private reason",
        accesses=dict(items=[dict(address=address, operation=key, parameter=0, offset=0, size=2, scale=None,
                                  kind="read")], unresolved=0, partial=False),
        flow=dict(version=1, partial=False, operations=[dict(id=key, inputs=[dict(bits=32, raw="0x1"),
                                                                          dict(bits=64, parameter=0)])]))


def reorder(body):
    result = deepcopy(body)
    graph = result["type_info"]
    count = len(graph["types"])
    graph["types"].reverse()
    for item in graph["types"] + graph["variables"]:
        for k in ("target", "return_ref", "ref"):
            if k in item:
                item[k] = count - 1 - item[k]
        for link in item.get("members", []) + item.get("parameters", []):
            link["ref"] = count - 1 - link["ref"]
    return result


class Local:
    root = Path(".")

    def __init__(self):
        self.uri = "file:declarations-" + uuid.uuid4().hex + "?mode=memory&cache=shared"
        self.conn = sqlite3.connect(self.uri, uri=True, isolation_level=None)
        self.conn.row_factory = sqlite3.Row
        self.conn.executescript("PRAGMA foreign_keys=ON;" + SCHEMA_SQL + catalog.TABLES)
        self.project(PID)
        self.module(FIRST)

    @contextmanager
    def db(self):
        with self.conn:
            yield self.conn

    def project(self, pid):
        self.conn.execute("""INSERT INTO projects(id,name,profile,created,updated,status,phase,bytes,files,ready)
                          VALUES(?,?,?,0,0,'complete','summary',1024,1,1)""", (pid, "test", "local"))

    def module(self, mid, pid=PID):
        self.conn.execute("""INSERT INTO modules(mid,sha256,size,format,architecture,profile,stage,snapshot)
                          VALUES(?,?,1024,'ELF','arm64','local','complete','one')""", (mid, identity(mid)))
        self.share(mid, pid)

    def share(self, mid, pid, name="input"):
        self.conn.execute("INSERT INTO members(pid,mid,name,rank,reused) VALUES(?,?,?,0,0)", (pid, mid, name))

    def add(self, index, *, mid=FIRST, body=None, name=None, pending=False):
        body = body or example(index)
        fid = self.conn.execute("""INSERT INTO functions(mid,rva,address,name,size,namespace,signature,
                exported,thunk,entry) VALUES(?,?,?,?,4,'','undefined run(void)',0,0,0)""",
                                (mid, body["rva"], body["address"], name or f"run_{index}")).lastrowid
        self.conn.execute("UPDATE modules SET known=known+1 WHERE mid=?", (mid,))
        if not pending:
            self.finish(fid, body)
        return fid

    def finish(self, fid, body):
        state = body["status"]
        column = {"ok": "successful", "partial": "partial", "error": "errors", "skipped": "skipped"}[state]
        self.conn.execute("UPDATE functions SET status=?,completed=? WHERE fid=?", (state, fid, fid))
        self.conn.execute("INSERT INTO bodies VALUES(?,?)", (fid, zlib.compress(dump(body).encode())))
        self.conn.execute(f"""UPDATE modules SET {column}={column}+1
                              WHERE mid=(SELECT mid FROM functions WHERE fid=?)""", (fid,))


class Declarations(unittest.TestCase):
    def setUp(self):
        self.store = Local()
        self.db = self.store.conn
        self.addCleanup(self.db.close)
        disk = patch.object(catalog.deep_inputs, "space", return_value=32 << 30)
        self.space = disk.start()
        self.addCleanup(disk.stop)

    def step(self, **options):
        return catalog.advance(self.store, PID, **options)

    def build(self):
        for _ in range(100):
            result = self.step()
            if result["status"] == "caught-up":
                return result
            self.assertEqual(result["status"], "advanced")
        self.fail("Index did not reach the end")

    def page(self, kind="functions", pid=PID, **options):
        with self.store.db() as db:
            db.execute("BEGIN")
            return catalog.page(db, pid, kind, **options)

    def all(self, kind="functions", **options):
        result, cursor, previous = [], None, set()
        for _ in range(100):
            page = self.page(kind, cursor=cursor, **options)
            self.assertLessEqual(len(dump(page).encode()), catalog._PAGE_BYTES)
            result.extend(page["items"])
            cursor = page["next"]
            if not cursor:
                return result
            self.assertNotIn(cursor, previous)
            previous.add(cursor)
        self.fail("A page cursor did not advance")

    def test_no_implicit_work_or_disabled_data(self):
        self.store.add(1)
        with patch.object(catalog, "_unpack", side_effect=AssertionError):
            start = self.page()
            self.assertEqual(start["progress"]["remaining"], 1)
            self.assertFalse(start["items"])
            for flag in (False, "true", 1, None):
                self.assertEqual(catalog.advance(None, PID, enabled=flag)["status"], "disabled")
                self.assertFalse(catalog.page(None, PID, enabled=flag)["items"])
        self.build()
        with patch.object(catalog, "_unpack", side_effect=AssertionError):
            self.assertEqual(self.step()["written"], 0)
            self.assertEqual(len(self.all("types")), 6)

    def test_collect_one_real_catalog_and_link_the_uses(self):
        body = example(1, source="imported")
        body["type_info"]["variables"][1]["dwarf"] = True
        self.store.add(1, body=body)
        old = self.db.execute("SELECT payload FROM bodies").fetchone()[0]
        count = self.build()["progress"]
        self.assertTrue(count["complete"])
        self.assertEqual((count["known"], count["indexed"], count["partial"]), (1, 1, 0))
        fn, = self.all()
        self.assertEqual(fn["signature"], "undefined run(void)")
        self.assertEqual(fn["return"]["type_name"], "ushort")
        self.assertEqual(fn["parameters"][0]["origin"], "symbols")
        self.assertEqual(fn["parameters"][0]["index"], 0)
        self.assertEqual(fn["parameter_count"], 1)
        self.assertNotIn("private", dump(fn))
        base, = self.all("types", type_key=fn["parameters"][0]["type_key"])
        self.assertEqual(base["type_kind"], "pointer")
        record, = self.all("types", type_key=base["target_key"])
        self.assertEqual(record["members"][1]["type_key"], base["type_key"])
        roles = {r["role"] for r in self.all("uses", type_key=base["type_key"], limit=1)}
        self.assertEqual(roles, {"parameter", "member", "target", "prototype-parameter"})
        field, = self.all("fields", type_key=base["type_key"])
        self.assertEqual((field["origin"], field["access"], field["lines"]), ("operation", "read", [3]))
        self.assertEqual(field["layout"]["status"], "exact")
        self.assertEqual(field["name"], "width")
        enum, = self.all("types", q="Mode")
        self.assertEqual(enum["values"][0]["value"], "18446744073709551615")
        self.assertEqual(self.db.execute("SELECT payload FROM bodies").fetchone()[0], old)

    def test_type_shape_ignores_record_order_but_not_members_or_image(self):
        self.store.module(SECOND)
        self.store.add(1)
        self.store.add(2, body=reorder(example(2)))
        self.store.add(3, body=example(3, offset=2))
        self.store.add(4, mid=SECOND)
        self.build()
        names = {r["name"]: r["parameters"][0]["type_key"] for r in self.all(limit=1)}
        self.assertEqual(names["run_1"], names["run_2"])
        self.assertNotEqual(names["run_1"], names["run_3"])
        self.assertNotEqual(names["run_1"], names["run_4"])
        self.assertEqual(len(self.all("types", q="Widget", module=FIRST)), 4)
        sites = self.all("uses", type_key=names["run_1"])
        self.assertEqual({r["ref"]["name"] for r in sites}, {"run_1", "run_2"})

    def test_partial_catalog_is_kept_local_and_cannot_invent_field_names(self):
        for i in (1, 2):
            body = example(i, partial=True)
            body["type_info"]["partial"] = True
            body["type_info"]["types"][1]["debug"] = "DWARF"
            self.store.add(i, body=body)
        self.assertEqual(self.build()["progress"]["partial"], 2)
        first, second = self.all()
        self.assertNotEqual(first["return"]["type_key"], second["return"]["type_key"])
        self.assertTrue(all(t["scope"] == "body" for t in self.all("types")))
        self.assertTrue(all(t["origin"] == "engine" for t in self.all("types")))
        for field in self.all("fields"):
            self.assertIsNone(field["layout"])
            self.assertFalse(field["name"])

    def test_missing_or_disordered_arguments_are_not_bound_to_accesses(self):
        for i, case in enumerate(("empty", "order", "ref"), 1):
            body = example(i)
            if case == "empty":
                body.pop("type_info")
            elif case == "order":
                body["parameter_counts"]["high"] = 2
            else:
                body["type_info"]["variables"][1]["ref"] = 999
            self.store.add(i, body=body)
        self.build()
        missing, order, bad = self.all()
        self.assertTrue(all(row["partial"] for row in (missing, order, bad)))
        self.assertIsNone(missing["return"])
        self.assertIsNone(order["parameters"][0]["index"])
        self.assertIsNone(bad["parameters"][0]["type_key"])
        self.assertTrue(all(row["type_key"] is None for row in self.all("fields")))

    def test_preserve_unknown_and_multiple_sources(self):
        for i, source in enumerate(("user", "model", "imported", "analysis", "other"), 1):
            self.store.add(i, body=example(i, source=source))
        self.build()
        values = [r["parameters"][0]["origin"] for r in self.all()]
        self.assertEqual(values, ["manual", "model", "imported", "engine", "unknown"])
        self.assertNotIn("candidate", dump(self.all("types")))
        self.assertNotIn("private body text", dump(self.all("uses")))


    def test_clipped_and_unreadable_bodies_never_supply_a_fake_definition(self):
        for i, blob in enumerate((b"invalid", zlib.compress(b"test") + b"extra",
                                  zlib.compress(b" " * (catalog._EXPANDED + 1)),
                                  b"x" * (catalog._PACKED + 1)), 1):
            fid = self.store.add(i)
            self.db.execute("UPDATE bodies SET payload=? WHERE fid=?", (blob, fid))
        self.store.add(5, body=dict(example(5), status="error"))
        self.store.add(6, body=dict(example(6), status="skipped"))
        totals = self.build()["progress"]
        self.assertEqual((totals["indexed"], totals["partial"], totals["skipped"]), (6, 6, 6))
        for row in self.all():
            self.assertIsNone(row["return"])
            self.assertFalse(row["parameters"])
            self.assertIn("body-unavailable", row["reasons"])
        self.assertFalse(self.all("types"))
        self.assertFalse(self.all("uses"))
        self.assertFalse(self.all("fields"))

    def test_record_and_step_size_caps(self):
        for index in range(1, 20):
            item = example(index)
            item["type_info"]["variables"].extend(
                dict(name="long" * 45, role="local", source="inferred", ref=0) for _ in range(250))
            self.store.add(index, body=item)
        first = self.step(limit=64)
        self.assertGreater(first["written"], 0)
        self.assertLess(first["written"], 19)
        self.assertLessEqual(first["bytes_written"], catalog._BATCH_BYTES)
        self.assertLessEqual(self.db.execute("SELECT COUNT(*) FROM declaration_items").fetchone()[0],
                             catalog._BATCH_ROWS)
        self.assertEqual(self.build()["progress"]["indexed"], 19)
        self.assertTrue(all("body-limit" in r["reasons"] for r in self.all()))
        self.assertLessEqual(self.db.execute("""SELECT max(n) FROM
              (SELECT count(*) n FROM declaration_items GROUP BY bid)""").fetchone()[0], catalog._BODY_ROWS)

    def test_truncated_catalog_cannot_link_to_an_omitted_definition(self):
        self.store.add(1)
        with patch.object(catalog, "_BODY_ROWS", 2):
            self.build()
        record, = self.all("types")
        self.assertTrue(record["partial"])
        self.assertIsNone(record["target_key"])
        fn, = self.all()
        self.assertEqual(fn["parameters"][0]["type_key"], record["type_key"])
        self.assertIsNone(fn["return"]["type_key"])
        self.assertTrue(fn["return"]["partial"])

    def test_two_indistinguishable_local_nodes_do_not_become_one_declaration(self):
        body = example(1)
        body["type_info"]["types"].append(dict(body["type_info"]["types"][2]))
        self.store.add(1, body=body)
        self.build()
        entries = [r for r in self.all("types") if r["name"] == "ushort"]
        self.assertEqual(len(entries), 2)
        self.assertNotEqual(entries[0]["type_key"], entries[1]["type_key"])
        self.assertEqual({r["scope"] for r in entries}, {"body"})

    def test_snapshot_pages_do_not_skip_or_include_later_publications(self):
        self.store.module(SECOND)
        for i in range(1, 8):
            self.store.add(i, mid=FIRST if i < 5 else SECOND)
        self.step(limit=3)
        first = self.page(limit=1)
        self.assertEqual(first["items"][0]["name"], "run_1")
        self.build()
        next_page = self.page(limit=5, cursor=first["next"])
        self.assertEqual([r["name"] for r in next_page["items"]], ["run_2", "run_3"])
        self.assertIsNone(next_page["next"])
        self.assertEqual(first["snapshot"], next_page["snapshot"])
        self.assertNotEqual(first["snapshot"], self.page()["snapshot"])
        self.assertEqual([r["name"] for r in self.all(limit=2)], [f"run_{i}" for i in range(1, 8)])

    def test_late_priority_body_is_added_after_the_current_pass(self):
        a = self.store.add(1, pending=True)
        b = self.store.add(2, pending=True)
        self.store.add(3)
        self.store.add(4)
        with patch.object(catalog, "_FIDS", 2):
            first = self.step()
            self.assertEqual((first["scanned"], first["written"], first["status"]), (2, 0, "advanced"))
            self.store.finish(a, example(1))
            self.assertEqual(self.step()["written"], 2)
            self.assertEqual(self.step()["written"], 1)
            self.assertEqual(self.page()["progress"]["pending"], 1)
            self.assertFalse(self.page()["progress"]["complete"])
            self.store.finish(b, example(2))
            final = self.build()
        self.assertTrue(final["progress"]["complete"])
        self.assertEqual(sorted(r["name"] for r in self.all()), ["run_1", "run_2", "run_3", "run_4"])

    def test_new_generation_with_reused_fid_cannot_reveal_past_rows(self):
        for i in (1, 2):
            self.store.add(i)
        self.build()
        first = self.page(limit=1)
        old_key = first["items"][0]["return"]["type_key"]
        self.db.execute("UPDATE modules SET snapshot='replacement',profile='new',known=0,successful=0")
        self.db.execute("DELETE FROM bodies")
        self.db.execute("DELETE FROM functions")
        self.assertEqual(self.store.add(3, name="current"), 1)
        with self.assertRaises(ValueError):
            self.page(cursor=first["next"])
        self.assertFalse(self.all())
        self.build()
        fn, = self.all()
        self.assertEqual(fn["name"], "current")
        self.assertNotEqual(fn["return"]["type_key"], old_key)
        self.assertFalse(self.all("uses", type_key=old_key))
        self.db.execute("UPDATE modules SET snapshot='one',profile='local'")
        self.assertFalse(self.all())
        self.build()
        self.assertEqual(self.all()[0]["name"], "current")
        with self.assertRaises(ValueError):
            self.page(cursor=first["next"])

    def test_method_version_and_fingerprint_validation(self):
        self.store.add(1)
        self.build()
        with patch.object(catalog, "PROFILE", "declarations/next"):
            self.assertFalse(self.all())
            self.build()
            self.assertTrue(self.all())
        self.assertFalse(self.all())
        self.build()
        self.db.execute("UPDATE functions SET completed=10 WHERE fid=1")
        with self.assertRaisesRegex(ValueError, "source changed"):
            self.page()

    def test_sparse_queries_use_literal_substrings_and_advance_without_gaps(self):
        for i in range(1, 9):
            self.store.add(i, name="Пример_100%" if i in (4, 7, 8) else "unrelated")
        self.build()
        with patch.object(catalog, "_PAGE_SCAN", 2):
            first = self.page(q="пример_100%")
            self.assertTrue(first["limited"])
            self.assertFalse(first["items"])
            self.assertIsNotNone(first["next"])
            result = self.all(q="ПРИМЕР_100%", limit=1)
            self.assertEqual([r["ref"]["rva"] for r in result], ["0x40", "0x70", "0x80"])
            self.assertFalse(self.all(q="100%%"))
            self.assertFalse(self.all(q="a%_"))
            self.assertFalse(self.all(q="private body text"))

    def test_page_tokens_are_bound_to_scope_and_filters(self):
        self.store.module(SECOND)
        self.store.project("other")
        self.store.share(FIRST, "other", "under a new name")
        for index in range(1, 4):
            self.store.add(index)
        self.store.add(4, mid=SECOND)
        self.build()
        cursor = self.page(limit=1)["next"]
        for changed in (dict(q="other"), dict(module=FIRST), dict(kind="types"), dict(pid="other")):
            with self.assertRaises(ValueError):
                self.page(cursor=cursor, **changed)
        self.assertEqual(self.page(pid="other")["items"][0]["ref"]["module_name"], "under a new name")
        self.assertEqual(len(self.page(pid="other")["items"]), 3)
        self.assertEqual(catalog.advance(self.store, "other")["written"], 0)
        with self.assertRaises(KeyError):
            self.page(pid="other", module=SECOND)
        with self.assertRaises(KeyError):
            catalog.advance(self.store, "other", module=SECOND)
        self.assertEqual(len(self.all("types", module=FIRST, limit=2)), 6)

    def test_many_modules_have_an_explicit_continuation(self):
        self.store.add(1)
        for i in (2, 3, 4):
            mid = str(i) * 64
            self.store.module(mid)
            self.store.add(i, mid=mid)
        self.build()
        with patch.object(catalog, "_MODULES", 1):
            result = self.all()
        self.assertEqual(sorted(r["name"] for r in result), ["run_1", "run_2", "run_3", "run_4"])

    def test_validation_and_bounded_page(self):
        self.store.add(1)
        self.store.add(2)
        self.build()
        for invalid in (dict(kind="bad"), dict(q="a\nb"), dict(q="a"*129), dict(cursor="bad"),
                        dict(limit=0), dict(limit=True), dict(limit=101), dict(type_key="a"*64),
                        dict(kind="types", type_key="invalid")):
            with self.assertRaises(ValueError):
                self.page(**invalid)
        for limit in (0, True, -1, 65):
            with self.assertRaises(ValueError):
                self.step(limit=limit)
        with patch.object(catalog, "_PAGE_BYTES", 3550):
            self.assertEqual(len(self.all()), 2)

    def test_no_saved_body_scan_during_queries(self):
        self.store.add(1)
        self.build()
        calls = []
        self.db.set_trace_callback(calls.append)
        with patch.object(catalog, "_unpack", side_effect=AssertionError):
            for key in ("functions", "types", "uses", "fields"):
                self.all(key, limit=1)
        self.db.set_trace_callback(None)
        self.assertTrue(calls)
        self.assertFalse(any("from bodies" in q.lower() or "join bodies" in q.lower() for q in calls))

    def test_low_disk_before_or_after_work_preserves_existing_publication(self):
        self.store.add(1)
        self.store.add(2)
        self.step(limit=1)
        before = self.page()
        for behavior in ([RuntimeError("low")], [1, RuntimeError("low")]):
            self.space.side_effect = behavior
            result = self.step()
            self.assertEqual((result["status"], result["written"]), ("low-space", 0))
            self.assertEqual(self.page(), before)
        self.space.side_effect = None
        self.assertEqual(self.step()["written"], 1)

    def test_cancelled_publication_rolls_back_after_first_insert(self):
        self.store.add(1)
        self.store.add(2)
        earlier = self.page()
        old = self.db.total_changes
        result = self.step(cancelled=lambda: self.db.total_changes > old)
        self.assertEqual(result["status"], "cancelled")
        self.assertEqual(self.page(), earlier)
        self.assertEqual(self.db.execute("SELECT count(*) FROM declaration_runs").fetchone()[0], 0)
        self.assertEqual(self.step()["written"], 2)

    def test_nonwaiting_writer_when_the_engine_owns_a_transaction(self):
        self.store.add(1)
        other = sqlite3.connect(self.store.uri, uri=True, isolation_level=None)
        self.addCleanup(other.close)
        other.execute("BEGIN IMMEDIATE")
        result = self.step()
        self.assertEqual(result["status"], "busy")
        self.assertFalse(self.page()["items"])
        other.rollback()
        self.assertEqual(self.step()["written"], 1)

    def test_two_readers_race_without_double_publication(self):
        self.store.add(1)
        self.store.add(2)
        run = catalog._records
        nested = []

        def competing(*args):
            if not nested:
                nested.append(True)
                nested.append(self.step(limit=1))
            return run(*args)

        with patch.object(catalog, "_records", side_effect=competing):
            result = self.step(limit=1)
        self.assertEqual(nested[1]["written"], 1)
        self.assertEqual(result["status"], "stale")
        self.assertEqual(self.step()["written"], 1)
        self.assertEqual([r["name"] for r in self.all()], ["run_1", "run_2"])

    def test_missing_available_record_does_not_loop(self):
        self.store.add(1, pending=True)
        self.db.execute("UPDATE modules SET successful=1")
        result = self.step()
        self.assertEqual(result["status"], "stalled")
        self.assertFalse(self.all())
        self.assertFalse(self.step()["written"])


if __name__ == "__main__":
    unittest.main()
