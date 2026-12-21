# SPDX-License-Identifier: MIT
"""Studio integration of the 1.5 project draft store.

A 1.5 unversioned save and a Studio compare-and-set both enter this transaction.
Only data documents are archived, never derived output, settings, or chat.
"""
from __future__ import annotations

import time

from .models import SavedPipeline


MAX_DOCUMENT = 4 * 1024 * 1024
MAX_REVISION = 2**53 - 1
HISTORY = 12


class PipelineConflict(Exception):
    pass


class PipelineLimit(Exception):
    pass


def load_draft(store, project_id):
    with store.db() as db:
        row = db.execute("""SELECT p.payload, p.revision FROM projects AS pr
                            LEFT JOIN pipelines AS p ON p.project_id=pr.id
                            WHERE pr.id=?""", (project_id,)).fetchone()
    if row is None:
        raise KeyError(project_id)
    return {"revision":row["revision"] or 0, "pipeline":_parse(row["payload"]) if row["payload"] else None}


def _parse(payload):
    return SavedPipeline.model_validate_json(payload)


def _snapshot(db, project_id, previous, source):
    # An older client can replace fields that it cannot read. Keep the complete
    # prior document before replacing it, as part of the very same transaction.
    db.execute("""INSERT INTO pipeline_history(project_id,revision,payload,replaced,source)
                  VALUES(?,?,?,?,?)""",
               (project_id, previous["revision"], previous["payload"], time.time(), source))
    db.execute("""DELETE FROM pipeline_history WHERE project_id=? AND revision NOT IN (
                  SELECT revision FROM pipeline_history WHERE project_id=?
                  ORDER BY revision DESC LIMIT ?)""", (project_id, project_id, HISTORY))


def _write(db, project_id, pipeline, expected_revision, source):
    if not db.execute("SELECT 1 FROM projects WHERE id=?", (project_id,)).fetchone():
        raise KeyError(project_id)
    row = db.execute("SELECT payload,revision FROM pipelines WHERE project_id=?", (project_id,)).fetchone()
    revision = row["revision"] if row else 0
    if expected_revision is not None and expected_revision != revision:
        raise PipelineConflict("Сценарий изменён в другом окне. Откройте сохранённую версию.")
    payload = pipeline.model_dump_json()
    if len(payload.encode()) > MAX_DOCUMENT:
        raise PipelineLimit("Сценарий занимает больше 4 МиБ.")
    if revision >= MAX_REVISION:
        raise PipelineLimit("Достигнут предел версий. Сохраните отдельный проект.")
    if row and row["payload"] != payload:
        _snapshot(db, project_id, row, source)
    revision += 1
    db.execute("""INSERT INTO pipelines(project_id,payload,revision) VALUES(?,?,?)
                  ON CONFLICT(project_id) DO UPDATE SET payload=excluded.payload,revision=excluded.revision""",
               (project_id,payload,revision))
    return {"revision":revision,"pipeline":pipeline}


def save_draft(store, project_id, pipeline, expected_revision=None, source="studio"):
    with store.db() as db:
        db.execute("BEGIN IMMEDIATE")
        return _write(db, project_id, pipeline, expected_revision, source)


def history(store, project_id):
    with store.db() as db:
        db.execute("BEGIN")
        item = db.execute("""SELECT p.revision FROM projects AS pr
                             LEFT JOIN pipelines AS p ON p.project_id=pr.id
                             WHERE pr.id=?""", (project_id,)).fetchone()
        if item is None:
            raise KeyError(project_id)
        # List only metadata. The UI explicitly requests an individual revision.
        rows = db.execute("""SELECT revision, replaced, source, length(CAST(payload AS BLOB)) AS bytes
                             FROM pipeline_history WHERE project_id=? ORDER BY revision DESC LIMIT ?""",
                          (project_id, HISTORY)).fetchall()
    return {"revision":item[0] or 0, "versions":[dict(r) for r in rows], "limit":HISTORY}


def _version(db, project_id, revision):
    row = db.execute("SELECT payload FROM pipeline_history WHERE project_id=? AND revision=?",
                     (project_id,revision)).fetchone()
    if row is None:
        raise KeyError(revision)
    return _parse(row["payload"])


def version(store, project_id, revision):
    with store.db() as db:
        return {"revision":revision,"pipeline":_version(db, project_id, revision)}


def restore(store, project_id, revision, expected_revision):
    with store.db() as db:
        db.execute("BEGIN IMMEDIATE")
        saved = _version(db, project_id, revision)
        return _write(db, project_id, saved, expected_revision, "restore")
