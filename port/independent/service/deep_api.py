# SPDX-License-Identifier: MIT
"""Authenticated Studio routes for large local projects. No remote model access."""
import asyncio
import json
from contextlib import closing
from pathlib import Path
import sqlite3
import threading
from typing import Annotated, Literal

from fastapi import HTTPException, Request, Response
from pydantic import Field

from . import deep_catalog, deep_export_layout, deep_graph, deep_groups, deep_inputs, deep_performance, deep_questions, deep_reports, deep_views
from .deep_runner import Runner
from .deep_store import DeepStore, project
from .models import Model

ProjectID = Annotated[str, Field(pattern=r"^[a-f0-9]{32}$")]
ModuleID = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]
RVA = Annotated[str, Field(pattern=r"^-?0x[0-9a-fA-F]{1,16}$")]
PageSize = Annotated[int, Field(ge=1, le=200)]
RowNumber = Annotated[int, Field(ge=1, le=2**53-1)]


class Selection(Model):
    module: ModuleID
    rva: RVA | None = None


class Location(Model):
    module: ModuleID
    rva: RVA


class ValuePreview(Location):
    operation: str | None = Field(default=None, max_length=32)
    parameter: int | None = Field(default=None, strict=True, ge=0, lt=512)
    inputs: dict[str, str] = Field(default_factory=dict, max_length=32)


class Place(Location):
    digest: ModuleID
    site: RVA
    fingerprint: ModuleID
    expected: ProjectID | None


class ForgetPlace(Model):
    expected: ProjectID


class Rebuild(Model):
    expected: str = Field(min_length=1, max_length=512)
    memory: Literal["compact", "standard"]


class FrameRoute(Location):
    fingerprint: ModuleID
    q: str = Field(min_length=2, max_length=128)


Symbol = Annotated[str, Field(pattern=r"^[a-zA-Z0-9_$][a-zA-Z0-9_.$+@~-]{0,159}$")]
PositiveRVA = Annotated[str, Field(pattern=r"^0x(?:0|[1-9a-f][0-9a-f]{0,15})$")]


class ChosenCall(Model):
    owner: PositiveRVA
    site: PositiveRVA
    thunk: PositiveRVA


class CallContext(Model):
    module: ModuleID
    symbol: Symbol
    anchors: list[Symbol] = Field(max_length=6)
    selection: ChosenCall | None = None


class SaveCallCheck(Model):
    query: CallContext
    expected: ModuleID


ActionTerm = Annotated[str, Field(pattern=r"^[a-z][a-z0-9]{2,23}$")]
ActionGroup = Annotated[list[ActionTerm], Field(min_length=1, max_length=4)]


class ActionCalls(Model):
    groups: list[ActionGroup] = Field(min_length=1, max_length=3)
    module: ModuleID | None = None
    cursor: str | None = Field(default=None, pattern=r"^[A-Za-z0-9_-]{1,480}$")
    limit: int = Field(default=24, ge=1, le=24, strict=True)


class DeclarationStep(Model):
    module: ModuleID | None = None
    limit: int = Field(default=32, ge=1, le=64, strict=True)
    enabled: bool = Field(default=True, strict=True)


class LabelCheck(Location):
    label: str = Field(min_length=1, max_length=96)


class LabelSearch(Model):
    label: str = Field(min_length=1, max_length=96)
    module: ModuleID | None = None
    cursor: str | None = Field(default=None, min_length=1, max_length=480)


class Question(Model):
    kind: Literal["path", "return", "rounding", "field"]
    query: str = Field(default="", max_length=500)
    start: Location | None = None
    goal: Location | None = None
    offset: int | None = Field(default=None, strict=True, ge=-(2**31), lt=2**31)
    parameter: int | None = Field(default=None, strict=True, ge=0, le=255)


class SaveQuestion(Question):
    expected: Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")] | None = None


class Note(Model):
    module: ModuleID
    rva: RVA
    revision: int = Field(strict=True, ge=0)
    text: str = Field(max_length=16000)
    group: str = Field(default="", max_length=120)


async def _bytes(request, limit):
    length = request.headers.get("content-length")
    if length is not None and (not length.isdecimal() or len(length) > 12 or int(length) > limit):
        raise HTTPException(413, "This block exceeds the upload limit.")
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > limit:
            raise HTTPException(413, "This block exceeds the upload limit.")
        data.extend(chunk)
    if not data or (length is not None and len(data) != int(length)):
        raise ValueError("Incomplete local transfer.")
    return data


async def _manifest(request):
    try:
        data = json.loads(await _bytes(request, deep_inputs.MAX_MANIFEST))
    except (ValueError, RecursionError, UnicodeError):
        raise ValueError("Invalid Deep Analysis manifest.") from None
    if not isinstance(data, dict):
        raise ValueError("Expected a Deep Analysis manifest.")
    return data


class Service:
    """Initialize on first use so ordinary Studio launches do not migrate any data."""

    def __init__(self, home, engine_id):
        self.home = home
        self.engine_id = engine_id
        self._init = threading.Lock()
        self._verifying = asyncio.Lock()
        self._declaring = asyncio.Lock()
        self._export_partitions = deep_export_layout.PartitionCache()
        self._performance = deep_performance.Sampler()
        self._runner = None

    def local(self):
        with self._init:
            if self._runner is None:
                store = DeepStore(self.home, self.engine_id)
                store.recover()
                self._runner = Runner(store)
            return self._runner

    async def close(self):
        if self._runner:
            await self._runner.close()
            self._runner = None
        self._export_partitions.clear()
        self._performance.clear()

    def read(self, method, *args, **kwargs):
        with self.local().store.db() as db:
            db.execute("BEGIN")
            return method(db, *args, **kwargs)

    def recent(self):
        """A Home preview must not migrate an index or restart a suspended worker."""
        path = Path(self.home) / "deep-v1" / "index.sqlite3"
        if path.parent.is_symlink() or path.is_symlink() or not path.is_file():
            return None
        try:
            with closing(sqlite3.connect(path.absolute().as_uri() + "?mode=ro", uri=True, timeout=.2)) as db:
                row = db.execute("""SELECT p.id,p.name,p.selected_module,p.selected_rva,p.updated
                    FROM settings s JOIN projects p ON p.id=s.value WHERE s.key='active'""").fetchone()
        except sqlite3.Error:
            # Opening the workspace itself will show any storage or version error.
            return None
        if row is not None:
            return dict(id=row[0], name=row[1], updated=row[4],
                        selection=dict(module=row[2], rva=row[3]) if row[2] else None)
        return None

    def mount(self, api):
        read = self.read

        @api.get("/deep")
        def projects():
            return read(deep_views.projects)

        @api.get("/deep/recent")
        def recent():
            return {"active": self.recent()}

        @api.get("/deep/capacity")
        def capacity(response: Response):
            response.headers["Cache-Control"] = "no-store"
            return deep_inputs.capacity(Path(self.home))

        @api.post("/deep")
        async def new_project(request: Request):
            data = await _manifest(request)
            if set(data) - {"name", "files", "base", "memory"}:
                raise ValueError("Unknown fields in selection.")
            base = data.get("base")
            if base is not None and not isinstance(base, str):
                raise ValueError("Choose a previous project.")
            return await asyncio.to_thread(self.local().store.create, data.get("name"), data.get("files"),
                                           base, data.get("memory", "auto"))

        @api.post("/deep/{pid}/chunks/{index}")
        async def file_block(pid: ProjectID, index: int, offset: int, request: Request):
            data = await _bytes(request, deep_inputs.CHUNK)
            return await asyncio.to_thread(self.local().store.chunk, pid, index, offset, data)

        @api.get("/deep/{pid}")
        def status(pid: ProjectID):
            store = self.local().store
            info = read(deep_views.workspace, pid)
            compatible = info["profile"] in (store.profile, store.compact_profile)
            return dict(info, compatible=compatible, resumable=compatible and info["resumable"],
                        profiles={"standard": store.profile, "compact": store.compact_profile})

        @api.get("/deep/{pid}/performance")
        def performance(pid: ProjectID, response: Response):
            response.headers["Cache-Control"] = "no-store"
            store = self.local().store
            return read(self._performance.sample, pid, store.root, store.database)

        @api.post("/deep/{pid}/revision")
        async def new_revision(pid: ProjectID, item: Rebuild, request: Request, response: Response):
            from . import deep_revisions
            response.headers["Cache-Control"] = "no-store"
            async with self._verifying:
                if await request.is_disconnected():
                    raise HTTPException(409, "Revision check stopped.")
                stop = threading.Event()
                task = asyncio.create_task(asyncio.to_thread(deep_revisions.rebuild, self.local().store,
                                                              pid, item.expected, item.memory, stop.is_set))
                try:
                    while not task.done():
                        await asyncio.wait([task], timeout=.15)
                        if not task.done() and await request.is_disconnected():
                            stop.set()
                    return await task
                except (deep_revisions.Changed, InterruptedError) as exc:
                    raise HTTPException(409, str(exc)) from None
                except OSError:
                    raise HTTPException(422, "The stored images could not be read.") from None
                finally:
                    stop.set()
                    if not task.done():
                        await asyncio.gather(task, return_exceptions=True)

        @api.post("/deep/{pid}/activate")
        def activate(pid: ProjectID):
            return self.local().store.activate(pid)

        @api.get("/deep/{pid}/integer-models")
        def integer_models(pid: ProjectID, response: Response):
            from .deep_integer import variants
            response.headers["Cache-Control"] = "no-store"
            return read(variants, pid)

        @api.get("/deep/{pid}/modules")
        def modules(pid: ProjectID, cursor: str | None = None, limit: PageSize = 60):
            return read(deep_views.inventory, pid, "modules", cursor, limit)

        @api.get("/deep/{pid}/files")
        def files(pid: ProjectID, cursor: str | None = None, limit: PageSize = 60):
            return read(deep_views.inventory, pid, "files", cursor, limit)

        @api.get("/deep/{pid}/catalog")
        def catalog(pid: ProjectID, module: ModuleID, kind: Literal["dependencies", "starts", "exports", "imports"],
                    cursor: str | None = None, limit: PageSize = 60, start: RowNumber = 1, rva: RVA | None = None):
            return read(deep_catalog.page, pid, module, kind, cursor=cursor, limit=limit, start=start, rva=rva)

        @api.get("/deep/{pid}/export-layout")
        def export_layout(pid: ProjectID, response: Response, module: ModuleID, start: RowNumber = 1,
                          limit: Annotated[int, Field(ge=1, le=60)] = 12, cursor: str | None = None,
                          region: ModuleID | None = None):
            response.headers["Cache-Control"] = "no-store"
            return read(deep_export_layout.page, pid, module, start, limit, cursor, region,
                        cache=self._export_partitions)

        @api.get("/deep/{pid}/starts")
        def early_starts(pid: ProjectID, response: Response, q: str = "", module: ModuleID | None = None,
                         cursor: str | None = None, limit: Annotated[int, Field(ge=1, le=60)] = 24,
                         start: RowNumber = 1):
            response.headers["Cache-Control"] = "no-store"
            return read(deep_catalog.starts, pid, q, module, cursor, limit, start)

        @api.get("/deep/{pid}/functions")
        def functions(pid: ProjectID, module: ModuleID | None = None, q: str = "", status: str = "", group: str = "",
                      cursor: str | None = None, limit: PageSize = 60, start: RowNumber = 1):
            return read(deep_views.functions, pid, module, q, status, group, cursor, limit, start)

        @api.get("/deep/{pid}/declarations")
        def declarations(pid: ProjectID, response: Response, module: ModuleID | None = None,
                         kind: Literal["functions", "types", "uses", "fields"] = "functions",
                         q: Annotated[str, Field(max_length=128)] = "", type_key: ModuleID | None = None,
                         cursor: str | None = None, limit: Annotated[int, Field(ge=1, le=100)] = 40,
                         enabled: bool = True):
            from . import deep_declarations
            response.headers["Cache-Control"] = "no-store"
            return read(deep_declarations.page, pid, kind, module, q, type_key, cursor, limit, enabled=enabled)

        @api.post("/deep/{pid}/declarations")
        async def declare_step(pid: ProjectID, step: DeclarationStep, request: Request, response: Response):
            from . import deep_declarations
            response.headers["Cache-Control"] = "no-store"
            async with self._declaring:
                if await request.is_disconnected():
                    raise HTTPException(409, "Index request stopped.")
                cancelled = threading.Event()
                job = asyncio.create_task(asyncio.to_thread(
                    deep_declarations.advance, self.local().store, pid, step.module,
                    limit=step.limit, enabled=step.enabled, cancelled=cancelled.is_set))
                try:
                    while not job.done():
                        await asyncio.wait([job], timeout=.075)
                        if not job.done() and await request.is_disconnected():
                            cancelled.set()
                    return job.result()
                finally:
                    cancelled.set()
                    if not job.done():
                        await asyncio.gather(job, return_exceptions=True)

        @api.get("/deep/{pid}/missing")
        def missing(pid: ProjectID, module: ModuleID, cursor: str | None = None,
                    limit: PageSize = 60, start: RowNumber = 1):
            return read(deep_catalog.missing, pid, module, cursor, limit, start)

        @api.get("/deep/{pid}/ranges")
        def ranges(pid: ProjectID, module: ModuleID, rva: RVA | None = None,
                   direction: Literal["in", "out"] = "out", cursor: str | None = None, limit: PageSize = 60):
            from . import deep_ranges
            return read(deep_ranges.page, pid, module, rva, direction, cursor, limit)

        @api.get("/deep/{pid}/api-calls")
        def api_calls(pid: ProjectID, q: str = "", module: ModuleID | None = None,
                      cursor: str | None = None, limit: Annotated[int, Field(ge=1, le=60)] = 24):
            from . import deep_calls
            return read(deep_calls.page, pid, q, module, cursor, limit)

        @api.post("/deep/{pid}/action-calls")
        def action_calls(pid: ProjectID, item: ActionCalls, response: Response):
            from . import deep_calls
            response.headers["Cache-Control"] = "no-store"
            return read(deep_calls.action_page, pid, **item.model_dump())

        async def checked_call(pid, item, request, response):
            from . import deep_call_context
            response.headers["Cache-Control"] = "no-store"
            async with self._verifying:
                if await request.is_disconnected():
                    raise HTTPException(409, "Call check stopped.")
                job = asyncio.create_task(deep_call_context.search(self.local().store, pid, **item.model_dump()))
                try:
                    while not job.done():
                        await asyncio.wait([job], timeout=.1)
                        if not job.done() and await request.is_disconnected():
                            raise HTTPException(409, "Call check stopped.")
                    return job.result()
                except deep_call_context.Stale as exc:
                    raise HTTPException(409, str(exc)) from None
                finally:
                    if not job.done():
                        job.cancel()
                        await asyncio.gather(job, return_exceptions=True)

        @api.post("/deep/{pid}/call-context")
        async def call_context(pid: ProjectID, item: CallContext, request: Request, response: Response):
            return await checked_call(pid, item, request, response)

        @api.post("/deep/{pid}/call-checks")
        async def save_call_check(pid: ProjectID, item: SaveCallCheck, request: Request, response: Response):
            from . import deep_call_checks
            if not item.query.selection or not item.query.anchors:
                raise HTTPException(422, "Select a call and the additional symbols.")
            current = await checked_call(pid, item.query, request, response)
            if await request.is_disconnected():
                raise HTTPException(409, "Call check stopped.")
            try:
                return await asyncio.to_thread(deep_call_checks.save, self.local().store, pid, current, item.expected)
            except deep_views.Conflict as exc:
                raise HTTPException(409, str(exc)) from None

        @api.get("/deep/{pid}/call-checks")
        def call_checks(pid: ProjectID, cursor: str | None = None,
                        limit: Annotated[int, Field(ge=1, le=40)] = 20):
            from . import deep_call_checks
            return read(deep_call_checks.saved, pid, cursor, limit)

        @api.get("/deep/{pid}/call-checks/{qid}")
        def open_call_check(pid: ProjectID, qid: ModuleID):
            from . import deep_call_checks
            try:
                return read(deep_call_checks.reopen, pid, qid)
            except deep_views.Conflict as exc:
                raise HTTPException(409, str(exc)) from None

        @api.get("/deep/{pid}/preview")
        async def preview(pid: ProjectID, module: ModuleID, rva: RVA, unwind: bool = False):
            return await deep_catalog.preview(self.local().store, pid, module, rva, unwind=unwind)

        @api.post("/deep/{pid}/frame-route")
        async def frame_route(pid: ProjectID, item: FrameRoute, request: Request, response: Response):
            from . import deep_frame_route
            response.headers["Cache-Control"] = "no-store"
            async with self._verifying:
                job = asyncio.create_task(deep_frame_route.search(
                    self.local().store, pid, item.module, item.rva, item.fingerprint, item.q))
                try:
                    while not job.done():
                        await asyncio.wait([job], timeout=.1)
                        if not job.done() and await request.is_disconnected():
                            raise HTTPException(409, "Frame search stopped.")
                    return job.result()
                except deep_frame_route.Stale as exc:
                    raise HTTPException(409, str(exc)) from None
                finally:
                    if not job.done():
                        job.cancel()
                        await asyncio.gather(job, return_exceptions=True)

        def apply_place(pid, expected, point=None):
            try:
                with self.local().store.db(True) as db:
                    return deep_views.change_place(db, pid, expected, point)
            except deep_views.Conflict as exc:
                raise HTTPException(409, str(exc)) from None

        @api.post("/deep/{pid}/place")
        async def remember(pid: ProjectID, item: Place, response: Response):
            from .deep_index import hexadecimal
            response.headers["Cache-Control"] = "no-store"
            # Verify bytes outside a write transaction. Only an instruction boundary
            # in the matching, independently decoded frame can be bookmarked.
            async with self._verifying:
                try:
                    frame = await deep_catalog.preview(self.local().store, pid, item.module,
                                                       item.rva, unwind=True)
                except (OSError, ValueError):
                    raise HTTPException(409, "Reopen the frame to verify its file.") from None
            place = item.model_dump(exclude={"expected"})
            place.update(rva=hexadecimal(item.rva), site=hexadecimal(item.site))
            if (frame["status"] != "preview" or
                    any(frame.get(k) != place[k] for k in ("module", "digest", "rva", "fingerprint")) or
                    not any(row["rva"] == place["site"] for row in frame["instructions"])):
                raise HTTPException(409, "Reopen this instruction in a matching frame.")
            return await asyncio.to_thread(apply_place, pid, item.expected, place)

        @api.post("/deep/{pid}/forget-place")
        def forget(pid: ProjectID, item: ForgetPlace, response: Response):
            response.headers["Cache-Control"] = "no-store"
            return apply_place(pid, item.expected)

        @api.post("/deep/{pid}/label")
        async def label_check(pid: ProjectID, item: LabelCheck, response: Response):
            response.headers["Cache-Control"] = "no-store"
            return await deep_catalog.preview(self.local().store, pid, item.module, item.rva,
                                              unwind=True, label=item.label)

        @api.post("/deep/{pid}/labels")
        async def find_labels(pid: ProjectID, item: LabelSearch, request: Request, response: Response):
            from . import deep_labels
            response.headers["Cache-Control"] = "no-store"
            async with self._verifying:
                job = asyncio.create_task(deep_labels.search(
                    self.local().store, pid, item.label, item.module, item.cursor))
                try:
                    while not job.done():
                        await asyncio.wait([job], timeout=.1)
                        if not job.done() and await request.is_disconnected():
                            job.cancel()
                            raise HTTPException(409, "Label check stopped.")
                    return job.result()
                finally:
                    if not job.done():
                        job.cancel()
                        await asyncio.gather(job, return_exceptions=True)

        @api.post("/deep/{pid}/fragment")
        async def fragment(pid: ProjectID, item: Location, request: Request, response: Response):
            from .deep_fragments import Busy
            response.headers["Cache-Control"] = "no-store"
            task = asyncio.create_task(self.local().fragment(pid, item.module, item.rva))
            try:
                while not task.done():
                    await asyncio.wait([task], timeout=.15)
                    if not task.done() and await request.is_disconnected():
                        task.cancel()
                if task.cancelled():
                    raise HTTPException(409, "Fragment stopped.")
                return task.result()
            except Busy:
                raise HTTPException(409, "Wait for the local reader and keep the project paused.") from None
            except (ValueError, RuntimeError, OSError):
                raise HTTPException(422, "A checked isolated rendering is unavailable for this frame.") from None
            finally:
                if not task.done():
                    task.cancel()
                    await asyncio.gather(task, return_exceptions=True)

        @api.get("/deep/{pid}/classes")
        async def classes(pid: ProjectID, module: ModuleID, cursor: str | None = None,
                          limit: PageSize = 20, rtti: RVA | None = None):
            from . import deep_engine_cpp
            from .deep_index import identity, hexadecimal, pack_cursor, unpack_cursor
            if cursor is not None and rtti is not None:
                raise ValueError("Choose a class or a page cursor.")
            result = await deep_engine_cpp.classes(self.local().store, pid, module)
            rows = result.pop("classes")
            if rtti is not None:
                target = hexadecimal(rtti)
                rows = [row for row in rows if row["rtti"] and row["rtti"]["rva"] == target]
                return dict(result, items=rows, next=None)
            # Class tables are small, immutable observations, read only on demand.
            # Bind pages to the verified member and to the parser's exact output.
            scope = ("classes", pid, module, result["profile"], result["sha256"], identity(rows))
            start, = unpack_cursor(scope, cursor, 1) if cursor is not None else (0,)
            if start and start >= len(rows):
                raise ValueError("Class page no longer available.")
            end = start + limit
            return dict(result, items=rows[start:end], next=pack_cursor(scope, end) if end < len(rows) else None)

        @api.get("/deep/{pid}/function")
        def function(pid: ProjectID, module: ModuleID, rva: RVA, refine: bool = True):
            return read(deep_views.detail, pid, module, rva, refine)

        @api.post("/deep/{pid}/select")
        def select(pid: ProjectID, change: Selection):
            with self.local().store.db(True) as db:
                selection = deep_views.select(db, pid, change.module, change.rva)
            if change.rva is None:
                return selection
            return read(deep_views.detail, pid, change.module, change.rva)

        @api.post("/deep/{pid}/note")
        def note(pid: ProjectID, change: Note):
            try:
                with self.local().store.db(True) as db:
                    return deep_views.save_note(db, pid, **change.model_dump())
            except deep_views.Conflict as exc:
                raise HTTPException(409, str(exc)) from None

        @api.get("/deep/{pid}/history")
        def history(pid: ProjectID, module: ModuleID, rva: RVA, cursor: str | None = None, limit: PageSize = 60):
            return read(deep_views.history, pid, module, rva, cursor, limit)

        @api.get("/deep/{pid}/edges")
        def calls(pid: ProjectID, module: ModuleID, rva: RVA, direction: Literal["in", "out"] = "out",
                  cursor: str | None = None, limit: PageSize = 60):
            return read(deep_graph.edges, pid, module, rva, direction, cursor, limit)

        @api.get("/deep/{pid}/call")
        def call(pid: ProjectID, edge: RowNumber):
            return read(deep_graph.compare_call, pid, edge)

        @api.get("/deep/{pid}/route")
        def route(pid: ProjectID, module: ModuleID, rva: RVA, to_module: ModuleID | None = None,
                  to_rva: RVA | None = None):
            return read(deep_graph.route, pid, module, rva, to_module, to_rva)

        @api.get("/deep/{pid}/trace")
        def trace(pid: ProjectID, module: ModuleID, rva: RVA, parameter: int | None = None,
                  operation: str | None = None, direction: Literal["both", "forward", "backward"] = "both"):
            from .deep_facts import trace_value
            record = read(deep_views.body, pid, module, rva)
            if record is None:
                raise HTTPException(409, "This function is still pending.")
            return trace_value(record, operation=operation, parameter=parameter, direction=direction, limit=64)

        @api.post("/deep/{pid}/value-preview")
        def value_preview(pid: ProjectID, change: ValuePreview):
            from .deep_value import preview
            record = read(deep_views.body, pid, change.module, change.rva)
            if record is None:
                raise HTTPException(409, "This function is still pending.")
            try:
                return preview(record, operation=change.operation, parameter=change.parameter, inputs=change.inputs)
            except ValueError as exc:
                raise HTTPException(422, str(exc)) from None

        @api.post("/deep/{pid}/question")
        def answer(pid: ProjectID, change: Question):
            return read(deep_questions.answer, pid, change.model_dump(exclude_none=True))

        @api.post("/deep/{pid}/questions")
        def save_question(pid: ProjectID, change: SaveQuestion):
            try:
                request = change.model_dump(exclude_none=True, exclude={"expected"})
                prepared = read(deep_questions.prepare, pid, request, change.expected)
                with self.local().store.db(True) as db:
                    return deep_questions.save(db, pid, prepared)
            except deep_views.Conflict as exc:
                raise HTTPException(409, str(exc)) from None

        @api.get("/deep/{pid}/questions")
        def questions(pid: ProjectID, cursor: str | None = None, limit: PageSize = 20):
            return read(deep_questions.saved, pid, cursor, limit)

        @api.get("/deep/{pid}/groups")
        def groups(pid: ProjectID, cursor: str | None = None, limit: PageSize = 60):
            return read(deep_groups.groups, pid, cursor, limit)

        @api.get("/deep/{pid}/compare")
        def compare(pid: ProjectID, other: ProjectID, module: ModuleID | None = None,
                    rva: RVA | None = None, support: ProjectID | None = None,
                    cursor: str | None = None, limit: PageSize = 60):
            return read(deep_reports.comparison, pid, other, module, rva, support, cursor, limit)

        @api.get("/deep/{pid}/compare-inventory")
        def compare_inventory(pid: ProjectID, other: ProjectID, side: Literal["before", "after"] = "before",
                              cursor: str | None = None, limit: PageSize = 60):
            return read(deep_reports.inventory_changes, pid, other, side, cursor, limit)

        @api.get("/deep/{pid}/report")
        def report(pid: ProjectID):
            return read(deep_reports.report, pid)

        @api.post("/deep/{pid}/verify")
        async def verify(pid: ProjectID, request: Request):
            data = await _manifest(request)
            async with self._verifying:
                stop = threading.Event()
                task = asyncio.create_task(asyncio.to_thread(deep_reports.verify_local, self.local().store,
                                                              pid, data, stop.is_set))
                try:
                    while not task.done():
                        await asyncio.wait([task], timeout=.25)
                        if not task.done() and await request.is_disconnected():
                            stop.set()
                    return await task
                except InterruptedError:
                    raise HTTPException(409, "Check stopped.") from None
                finally:
                    stop.set()
                    if not task.done():
                        await asyncio.gather(task, return_exceptions=True)

        @api.get("/deep/{pid}/jobs")
        def jobs(pid: ProjectID, after: int = 0, limit: PageSize = 60,
                 direction: Literal["asc", "desc"] = "asc"):
            with self.local().store.db() as db:
                project(db, pid)
                bound = max(0, min(after, 2**63-1))
                if direction == "desc":
                    rows = db.execute("""SELECT * FROM jobs WHERE pid=? AND jid<? ORDER BY jid DESC LIMIT ?""",
                                      (pid, bound or 2**63-1, limit + 1)).fetchall()
                else:
                    rows = db.execute("""SELECT * FROM jobs WHERE pid=? AND jid>? ORDER BY jid LIMIT ?""",
                                      (pid, bound, limit + 1)).fetchall()
                return {"items": [dict(x, timings=json.loads(x["timings"])) for x in rows[:limit]],
                        "next": rows[limit-1]["jid"] if len(rows) > limit else None}

        @api.post("/deep/{pid}/{action}")
        async def control(pid: ProjectID, action: Literal["start", "pause", "resume", "cancel"]):
            await self.local().control(pid, action)
            return await asyncio.to_thread(status, pid)
