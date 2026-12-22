"""Single-user workspace API. The local Studio host bootstraps the API session."""
import asyncio
from contextlib import asynccontextmanager
import os
import re
import secrets
import time
from weakref import WeakValueDictionary
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, FastAPI, Header, HTTPException, Query, Request, Response, UploadFile
from fastapi import WebSocket, WebSocketDisconnect
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import Field, ValidationError

from . import components, pipeline_store, editor_runs, debug_compat, copilot, engine, mac_ai, project_io, scripts, debug_session, text_search, listing
from .config import DATA_DIR, TOKEN
from .deep_api import Service as DeepService
from . import evidence
from . import note_exchange, source_check
from .models import Annotation, Model, SavedPipeline, DraftSource15, DraftStep15
from .program import ProgramGuide
from .storage import AmbiguousNote, Store, note_address
from .workspace import (AssemblyChange, WorkspaceViewChange, PipelineViewChange, ProgressChange,
                        load_section, save_section)

ORIGINS = []
MAX_UPLOAD = 128 * 1024 * 1024
ANALYSIS_ENGINE = evidence.engine_id()
# Local ordering and the corresponding type graph need a fresh function result.
# Never rewrite older caches. Project records, notes and bookmarks are separate.
FUNCTION_SCHEMA_VERSION = "rmx-studio-v11:" + ANALYSIS_ENGINE
_detail_locks = WeakValueDictionary()
store = Store()
deep = DeepService(DATA_DIR, ANALYSIS_ENGINE)
tasks = {}
subscribers: set[asyncio.Queue] = set()



class DocumentSession:
    def __init__(self, bid):
        self.path = store.path(bid)
        self.digest = store.digest(bid)

    async def request(self, action, **params):
        if action == "guide":
            await engine.ensure(self.path, self.digest)
            return await engine.guide(self.digest, **params)
        if action == "detail":
            return await engine.detail(self.digest, path=self.path, **params)
        raise ValueError("Unknown document operation")


class Documents:
    def session(self, bid):
        return DocumentSession(bid)


pool = Documents()
guide = ProgramGuide(store, pool)


# A read can outlive a closed view. On shutdown release the HTTP handler
# immediately, then join private worker cleanup in lifespan. Never interrupt
# a project write or orphan the subprocess when an HTTP client disappears.
view_reads = {}


def stop_views():
    for work, stop in tuple(view_reads.items()):
        if not stop.done() and not work.done():
            stop.set_result(None)
            work.cancel()


@asynccontextmanager
async def lifespan(app):
    try:
        yield
    finally:
        stop_views()
        await asyncio.gather(*view_reads, return_exceptions=True)
        await debugger.close()
        await guide.close()
        pending = list(tasks.values())
        for task in pending:
            task.cancel()
        await asyncio.gather(*pending, return_exceptions=True)
        await deep.close()
        await engine.close()


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


def authorize(request: Request):
    if request.headers.get("origin") and request.headers["origin"] not in ORIGINS:
        raise HTTPException(403, "Invalid origin")
    header = request.headers.get("authorization", "").encode()
    if not secrets.compare_digest(header, ("Bearer " + TOKEN).encode()):
        raise HTTPException(401, "Open this workspace through ReverseMaxxing")


@app.exception_handler(KeyError)
async def missing(request, exc):
    return JSONResponse({"detail": "Record not found"}, 404)


@app.exception_handler(AmbiguousNote)
async def ambiguous_note(request, exc):
    return JSONResponse({"detail": str(exc)}, 409)


@app.exception_handler(ValueError)
@app.exception_handler(RequestValidationError)
async def invalid(request, exc):
    # Avoid reflecting an API key or a file into a validation response.
    message = "Check the supplied data" if isinstance(exc, (RequestValidationError, ValidationError)) else str(exc)
    return JSONResponse({"detail": message}, 422)


@app.exception_handler(RuntimeError)
async def failed(request, exc):
    return JSONResponse({"detail": str(exc)[:500]}, 503)


auth = [Depends(authorize)]
api = APIRouter(prefix="/api", dependencies=auth)
guide.mount(app, auth)
editor = editor_runs.Editor()
editor.mount(app,api,ORIGINS,TOKEN)


@api.get("/health")
def health():
    return {"version": "2.0.0", "channel": "Next", "build": 22, "status": "ok", "engine": evidence.engine_id()}


@api.get("/engines")
def component_report():
    result = components.report(debug_session.RES)
    from pathlib import Path
    lldb = os.environ.get("RMX_BROWSER_STUDIO") != "1" and any(Path(folder, "usr/bin/lldb").is_file() for folder in (
        "/Library/Developer/CommandLineTools","/Applications/Xcode.app/Contents/Developer"))
    result.append(dict(id="lldb",name="Apple LLDB",version="Command Line Tools" if lldb else None,
                       installed=lldb,available=lldb,bundled=False,
                       status="available" if lldb else "unavailable",
                       capabilities=["Mach-O","source breakpoints","threads","step"] if lldb else [],
                       install="Для отладки нужны Apple Command Line Tools."))
    clients = [title for command,title in (("codex","Codex CLI"),("ollama","Ollama"))
               if not mac_ai.local_only(store) and mac_ai.executable(command)]
    result.append(dict(id="copilot",name="Function assistant",version=health()["version"],
                       installed=True,available=True,bundled=True,status="available",
                       capabilities=["Локальная справка",*clients,"OpenAI GPT","OpenAI compatible","Anthropic"],
                       install="Выберите режим в настройках помощи по функции."))
    return result


@api.get("/engines/check")
def check_components():
    return components.check(debug_session.RES)


@api.get("/solver/runtimes")
def editor_runtimes(language: Literal["python","javascript","lua","c","cpp","java","rust"] | None = None,
                    refresh: bool = False):
    """The old host runner is absent. Check the editor assets on every request."""
    folder = debug_session.RES / "web/languages"
    clang = ["clang.wasm", "wasm-ld.wasm", "clang.fs"]
    required = {"python":["python-3.11.3.wasm","python.fs"], "javascript":["wasmedge_quickjs.wasm"],
                "lua":["lua.wasm"], "c":clang, "cpp":clang, "java":["lessons.js"], "rust":["lessons.js"]}
    rows = []
    for name,assets in required.items():
        if language is not None and name != language:
            continue
        lesson = name in {"java","rust"}
        directory = folder.parent if lesson else folder
        installed = ((folder.parent / "runtime-worker.js").is_file() and
                     all((directory / f).is_file() for f in (assets if lesson else assets+["wasi.js"])))
        ready = installed and editor.queue is not None
        versions = {"python":"CPython 3.11.3", "javascript":"QuickJS", "lua":"Lua 5.4.6",
                    "c":"Clang WASI", "cpp":"Clang WASI",
                    "java":"Учебный Java · int", "rust":"Учебный Rust · i32"}
        rows.append(dict(language=name, ready=ready, version=versions.get(name) if installed else None,
                         mode="lesson" if lesson else "wasi",
                         reason=None if ready else "Откройте окно Studio для запуска примера." if installed
                         else "Только редактирование и экспорт.", editor_ready=installed))
    return {"limits":{"run_seconds":editor_runs.TIMEOUT, "compile_seconds":editor_runs.TIMEOUT,
                      "output_bytes":editor_runs.MAX_OUTPUT, "input_characters":editor_runs.MAX_TEXT,
                      "input_bytes":editor_runs.MAX_TEXT, "memory_mib":256},
            "runtimes":rows, "execution":"editor", "shared_time_limit":True}


class ProjectName(Model):
    name: str = Field(min_length=1, max_length=120)


@api.get("/projects")
def projects(compact: bool = False):
    return store.projects(compact=compact)


@api.post("/projects")
def create(spec: ProjectName):
    return store.create_project(spec.name)


@api.get("/projects/{pid}")
def project(pid: str, compact: bool = False):
    return store.project(pid, compact)


class NoteSearch(Model):
    query: str = Field("", max_length=200)
    starred: bool = Field(False, strict=True)
    page: int = Field(0, ge=0, le=2_147_483_647, strict=True)


@api.post("/projects/{pid}/notes/search")
def find_notes(pid: str, search: NoteSearch):
    # Keep the search text out of URLs and browser history.
    return store.search_notes(pid, search.query, search.starred, search.page)


class NoteLocation(Model):
    binary_id: str = Field(min_length=1, max_length=160)
    address: str = Field(pattern=r"^0x[0-9a-fA-F]{1,16}$")


@api.post("/projects/{pid}/notes/locate")
def locate_note(pid: str, target: NoteLocation):
    """Resolve against this file's current catalog, never a name or matching file hash."""
    item = store.binary(target.binary_id)
    if item["project_id"] != pid or item["status"] != "ready":
        raise HTTPException(409, "File unavailable")
    address = note_address(target.address)
    records = [n for n in store.annotations(target.binary_id) if note_address(n["address"]) == address]
    if len(records) != 1 or not any(records[0].get(k) for k in ("name", "comment", "bookmark")):
        raise HTTPException(409, "Note unavailable or ambiguous")
    matches = [f["address"] for f in functions(target.binary_id) if note_address(f["address"]) == address]
    if len(matches) != 1:
        raise HTTPException(409, "No unique function for this address")
    return {"binary_id": target.binary_id, "address": matches[0]}


class TypeHintChange(Model):
    text: str = Field(max_length=512, strict=True)
    revision: int = Field(ge=0, lt=2**53 - 1, strict=True)


@api.get("/projects/{pid}/binaries/{bid}/type-hints")
def type_hint_addresses(pid: str, bid: str, response: Response, sha256: str | None = None):
    response.headers["Cache-Control"] = "no-store"
    return store.type_hint_addresses(pid, bid, sha256=sha256)


@api.get("/projects/{pid}/binaries/{bid}/type-hints/{address}")
def read_type_hint(pid: str, bid: str, address: str, response: Response, sha256: str | None = None):
    response.headers["Cache-Control"] = "no-store"
    return store.type_hint(pid, bid, address, sha256=sha256)


@api.put("/projects/{pid}/binaries/{bid}/type-hints/{address}")
def save_type_hint(pid: str, bid: str, address: str, change: TypeHintChange, sha256: str | None = None):
    saved = store.save_type_hint(pid, bid, address, change.text, change.revision, sha256=sha256, catalog=functions)
    if saved is None:
        raise HTTPException(409, "The type hint changed in another window. Review it before saving.")
    return saved


@api.put("/projects/{pid}/layout")
def save_layout(pid: str, layout: dict):
    wrapped = set(layout) == {"layout"} and isinstance(layout["layout"], dict)
    value = layout["layout"] if wrapped else layout
    store.save_layout(pid, value)
    return {"saved": True} if wrapped else value


def transfer_response(document, *, legacy=False, headers=None):
    # These exact UTF-8 bytes are passed to the native writer without another
    # round of JSON parsing or indentation in WebKit.
    response = JSONResponse(document, headers=headers)
    if legacy and len(response.body) > project_io.LEGACY_JSON_LIMIT:
        raise HTTPException(413, "This project exceeds the 96 MiB import limit of 1.5.")
    if len(response.body) > project_io.JSON_LIMIT:
        raise HTTPException(413, "Project JSON exceeds 108 MiB. Keep the library and export a smaller copy.")
    return response


@api.get("/projects/{pid}/portable")
def portable(pid: str, target: Literal["studio", "1.5"] = "studio"):
    legacy = target == "1.5"
    return transfer_response(project_io.export_project(store, pid, for_15=legacy), legacy=legacy)


class AssemblyNumbers(Model):
    value_id: str = Field(min_length=1, max_length=160)
    inputs: dict[Annotated[str, Field(max_length=160)],
                 Annotated[str, Field(min_length=1, max_length=68)]] = Field(default_factory=dict, max_length=8)
    target: None = None


class AssemblyRequest(Model):
    source: str = Field(min_length=1, max_length=16384)
    architecture: Literal["intel", "att", "arm64", "auto"] = "auto"
    calculation: AssemblyNumbers | None = None
    preview: Literal['constant', 'example'] | None = None


@api.post("/assembly")
def translate_assembly(spec: AssemblyRequest):
    from . import assembly
    return assembly.translate(spec.source, spec.architecture, preview=spec.preview,
                              calculation=spec.calculation.model_dump() if spec.calculation else None)


@api.get("/projects/{pid}/assembly")
def read_assembly(pid: str):
    return load_section(store, pid, "rmxAssemblyV1", AssemblyChange, "assembly")


@api.put("/projects/{pid}/assembly")
def save_assembly(pid: str, change: AssemblyChange):
    return save_section(store, pid, "rmxAssemblyV1", change)


@api.get("/projects/{pid}/reviews")
def review_book(pid: str):
    return evidence.read(store, pid)


@api.put("/projects/{pid}/reviews")
def save_reviews(pid: str, change: evidence.Notebook):
    return evidence.save(store, pid, change)


@api.get("/projects/{pid}/evidence/{bid}")
def verify_record(pid: str, bid: str, response: Response):
    response.headers["Cache-Control"] = "no-store"
    live = evidence.artifact_state(store, pid, bid)
    if live["state"] == "ok" and engine.is_loaded(live["sha256"]):
        live["loaded"] = True
    return live


@api.get("/projects/{pid}/workspace-view")
def read_workspace_view(pid: str):
    return load_section(store, pid, "rmxWorkspaceV1", WorkspaceViewChange, "view")


@api.put("/projects/{pid}/workspace-view")
def save_workspace_view(pid: str, change: WorkspaceViewChange):
    return save_section(store, pid, "rmxWorkspaceV1", change)


@api.get("/projects/{pid}/pipeline-view")
def read_pipeline_view(pid: str):
    return load_section(store, pid, "rmxPipelineViewV1", PipelineViewChange, "view")


@api.put("/projects/{pid}/pipeline-view")
def save_pipeline_view(pid: str, change: PipelineViewChange):
    return save_section(store, pid, "rmxPipelineViewV1", change)


@api.get("/projects/{pid}/playground")
def read_progress(pid: str):
    return load_section(store, pid, "rmxPlaygroundV1", ProgressChange, "progress")


@api.put("/projects/{pid}/playground")
def save_progress(pid: str, change: ProgressChange):
    return save_section(store, pid, "rmxPlaygroundV1", change)


class PipelineChange(Model):
    revision: int = Field(ge=0, lt=2**53)
    pipeline: SavedPipeline


@api.get("/projects/{pid}/pipeline-draft")
def read_pipeline(pid: str, legacy: bool = False):
    saved = pipeline_store.load_draft(store, pid)
    return saved["pipeline"] if legacy else saved


def legacy_document(value, strict=False):
    # The original store filled omitted fields on save. Keep unrelated Studio
    # extensions byte-for-byte as JSON when updating a 1.6 document.
    steps = []
    for row in value.operations:
        if not strict and ("op" not in row or row.keys() - {"op","value","table"}):
            steps.append(row)
        else:
            steps.append(DraftStep15.model_validate(row).model_dump())
    origin = value.origin
    if origin is not None and (strict or (origin.get("kind") in {"buffer","scalar"} and
            not origin.keys() - DraftSource15.model_fields.keys())):
        origin = DraftSource15.model_validate(origin).model_dump()
    return value.model_copy(update={"operations":steps,"origin":origin})


class PipelineDraftUpdate(Model):
    expected_revision: int = Field(ge=0, lt=2**53)
    pipeline: SavedPipeline


@api.put("/projects/{pid}/pipeline-draft")
def save_legacy_draft(pid: str, change: PipelineDraftUpdate, legacy: bool = False):
    document = legacy_document(change.pipeline, strict=legacy)
    return write_pipeline(pid, PipelineChange(revision=change.expected_revision, pipeline=document))


class RestoreRequest(Model):
    expected_revision: int = Field(ge=0, lt=2**53, strict=True)


StudioClient = Annotated[str | None, Header(alias="X-RMX-Client")]


def classic_shape(client, legacy):
    # A plain 1.5 request needs no new parameters. Studio explicitly requests
    # the compact manifest and versioned draft envelope. No permission depends
    # on these presentation preferences.
    return legacy if legacy is not None else client != "studio"


def commit_draft(operation, *args):
    try:
        return operation(store, *args)
    except pipeline_store.PipelineConflict as error:
        raise HTTPException(409, str(error)) from error
    except pipeline_store.PipelineLimit as error:
        raise HTTPException(413, str(error)) from error


@api.get("/projects/{pid}/pipeline")
def project_pipeline(pid: str, client: StudioClient = None, legacy: bool | None = None):
    return read_pipeline(pid, legacy=classic_shape(client, legacy))


@api.put("/projects/{pid}/pipeline")
def write_pipeline(pid: str, change: PipelineChange | SavedPipeline, client: StudioClient = None):
    if not isinstance(change, SavedPipeline):
        return commit_draft(pipeline_store.save_draft, pid, change.pipeline, change.revision, "studio")
    document = legacy_document(change, strict=client!="studio")
    expected = None
    if client == "studio":
        current = read_pipeline(pid)
        previous = current["pipeline"]
        if previous and (previous.origin is not None or previous.table_text
                         or any("op" not in step for step in previous.operations)):
            raise HTTPException(409, "Откройте полный черновик, чтобы сохранить все поля и операции.")
        expected = current["revision"]
    commit_draft(pipeline_store.save_draft, pid, document, expected, "classic")
    return {"saved":True}


@api.get("/projects/{pid}/pipeline-history")
def previous_pipelines(pid: str):
    return pipeline_store.history(store,pid)


@api.get("/projects/{pid}/pipeline-history/{version}")
def previous_pipeline(pid: str, version: int):
    return pipeline_store.version(store,pid,version)


@api.post("/projects/{pid}/pipeline-history/{version}/restore")
def restore_pipeline(pid: str, version: int, body: RestoreRequest):
    return commit_draft(pipeline_store.restore, pid, version, body.expected_revision)


@api.post("/projects/{pid}/pipeline-source")
def pipeline_source(pid: str, request: SavedPipeline):
    """Resolve a 1.5 source link. Never certify or execute imported operations."""
    origin = request.origin or {}
    entries = store.project(pid, compact=True)["binaries"]
    matches = [item for item in entries if item["sha256"] == origin.get("binary_sha256")]
    if not matches:
        raise ValueError("В проекте нет файла с этой контрольной суммой.")
    target = next((b for b in matches if b["id"] == origin.get("binary_id")), None)
    if target is None:
        named = [b for b in matches if b["name"] == origin.get("binary_name")]
        index = origin.get("rmxFileIndexV1")
        # A file label in the editor is editable. It can differ from the name
        # in the library, so it must never override a verified package index.
        if len(matches) == 1:
            target = matches[0]
        elif origin.get("kind") == "bytes" and index is not None:
            if type(index) is int and 0 <= index < len(entries) and entries[index] in matches:
                target = entries[index]
        elif len(named) == 1 and not (origin.get("kind") == "bytes" and origin.get("binary_id")):
            target = named[0]
        if target is None:
            raise HTTPException(409, "Несколько копий одного файла. Укажите источник вручную, "
                                     "чтобы открыть нужные заметки.")
    # A saved path or database digest is not proof that its file is intact.
    from hashlib import file_digest
    path = store.path(target["id"])
    if not path.is_file() or path.stat().st_size != target["size"]:
        raise ValueError("Файл источника отсутствует или изменился.")
    with path.open("rb") as file:
        if file_digest(file, "sha256").hexdigest() != origin["binary_sha256"]:
            raise ValueError("Содержимое источника изменилось.")
    source = {"status":"source_found", "mapping_verification":None, "file_verified":True,
              "binary_id":target["id"], "binary_name":target["name"]}
    if origin.get("kind") == "bytes":
        offset,length = origin.get("offset"),origin.get("length")
        if type(offset) is not int or type(length) is not int or length <= 0 or not (
                0 <= offset and offset + length <= target["size"]):
            raise ValueError("Выбранный диапазон находится за пределами файла.")
        return {**source,"offset":offset,"length":length}
    address = origin.get("function_address")
    if origin.get("kind") not in ("scalar","buffer") or not isinstance(address,str) or not re.fullmatch(
            r"0x[0-9a-fA-F]{1,16}", address):
        raise ValueError("Проверьте адрес исходной функции.")
    hit = next((row for row in functions(target["id"]) if int(row["address"],16)==int(address,16)),None)
    if hit is None:
        raise ValueError("В списке функций файла нет этого адреса. Проверьте состояние анализа.")
    return {**source,"function_address":hit["address"],"function_name":hit["name"],
            "operation_id":origin.get("operation_id")}


@api.get("/projects/{pid}/export")
def manifest(pid: str, legacy: bool | None = None, client: StudioClient = None):
    if classic_shape(client, legacy):
        project, notes, _ = store.project_snapshot(pid, compact=False)
        project["annotations"] = notes
        for item in project["binaries"]:
            decorate_binary(item, legacy=True)
        return transfer_response({"format":"rmx-project-manifest-v1","project":project},
                                 headers={"Content-Disposition":'attachment; filename="rmx-project.json"'})
    return transfer_response(project_io.manifest(store, pid))


async def read_file(file, limit):
    message = f"File exceeds {limit // (1024 * 1024)} MiB. Keep the original and use a smaller copy."
    if file.size is not None and file.size > limit:
        raise HTTPException(413, message)
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(413, message)
    if not data:
        raise ValueError("Empty file")
    return data


@api.post("/projects/{pid}/notes/preview")
async def review_notes(pid: str, file: UploadFile):
    raw = await read_file(file, project_io.JSON_LIMIT)
    return await asyncio.to_thread(note_exchange.preview, store, pid, raw)


@api.post("/projects/{pid}/notes/apply")
def apply_notes(pid: str, batch: note_exchange.Batch):
    return note_exchange.apply(store, pid, batch)


@api.post("/projects/import")
async def restore(file: UploadFile):
    raw = await read_file(file, project_io.JSON_LIMIT)
    document = await asyncio.to_thread(project_io.PortableProject.model_validate_json, raw)
    del raw
    result = await asyncio.to_thread(project_io.import_project, store, document)
    for entry in result["binaries"]:
        start_analysis(entry["id"])
    return result


async def emit(event):
    for queue in tuple(subscribers):
        if queue.full():
            queue.get_nowait()
        queue.put_nowait(event)


async def job_event(job_id, binary_id, status, message, progress):
    store.update_job(job_id, status, message, progress)
    await emit(
        {
            "type": "job",
            "id": job_id,
            "binary_id": binary_id,
            "status": status,
            "message": message,
            "progress": progress,
        }
    )


@app.websocket("/api/events")
async def events(websocket: WebSocket):
    origin = websocket.headers.get("origin")
    supplied = websocket.headers.get("authorization", "")
    if (origin and origin not in ORIGINS) or (ORIGINS and ("http://" + websocket.headers.get("host","")) not in ORIGINS):
        await websocket.close(code=1008)
        return
    await websocket.accept()
    # Native WebSocket cannot send custom headers: desktop sends token in the first frame,
    # never in a URL or log. Vite development proxy supplies the bearer header.
    if not secrets.compare_digest(supplied.encode(), f"Bearer {TOKEN}".encode()):
        try:
            message = await asyncio.wait_for(websocket.receive_json(), 3)
            if not isinstance(message, dict) or not secrets.compare_digest(str(message.get("token","")).encode(), TOKEN.encode()):
                await websocket.close(code=1008)
                return
        except WebSocketDisconnect:
            return
        except (TimeoutError, ValueError, KeyError, TypeError):
            await websocket.close(code=1008)
            return
    if len(subscribers) >= 32:
        await websocket.close(code=1013)
        return
    queue = asyncio.Queue(maxsize=100)
    subscribers.add(queue)
    # Browsers can close an idle tab between events. Waiting only for queue.get
    # keeps its subscription alive for a full heartbeat and delays shutdown.
    incoming = asyncio.create_task(websocket.receive())
    outgoing = asyncio.create_task(queue.get())
    try:
        await websocket.send_json({"type": "connected"})
        while True:
            ready, _ = await asyncio.wait(
                (incoming, outgoing), timeout=20, return_when=asyncio.FIRST_COMPLETED
            )
            if incoming in ready:
                if incoming.result()["type"] == "websocket.disconnect":
                    break
                incoming = asyncio.create_task(websocket.receive())
            if outgoing in ready:
                event = outgoing.result()
                outgoing = asyncio.create_task(queue.get())
            elif ready:
                continue
            else:
                event = {"type": "heartbeat"}
            await websocket.send_json(event)
            if event.get("type") == "shutdown":
                await websocket.close(code=1001)
                break
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        subscribers.discard(queue)
        incoming.cancel()
        outgoing.cancel()
        await asyncio.gather(incoming, outgoing, return_exceptions=True)


@app.post("/api/shutdown", dependencies=auth)
async def shutdown_service():
    callback = getattr(app.state, "request_shutdown", None)
    if callback is None:
        raise HTTPException(409, "Service lifecycle is managed by its host")
    stop_views()
    await emit({"type": "shutdown"})
    asyncio.get_running_loop().call_later(0.1, callback)
    return {"stopping": True}


async def analyze(bid, jid):
    try:
        engine.smoke_phase("job-started")
        await job_event(jid, bid, "running", "Ghidra", 10)
        store.update_binary(bid, "analyzing")
        digest = store.digest(bid)
        metadata, summary = await engine.analyze(store.path(bid), digest)
        metadata = {**metadata, "analysis_engine": evidence.engine_id()}
        summary = {**summary, "analysis_engine": metadata["analysis_engine"]}
        await asyncio.to_thread(store.cache, digest, "functions", summary)
        await asyncio.to_thread(store.cache, digest, "metadata", metadata)
        store.update_binary(bid, "ready", metadata)
        engine.smoke_phase("result-stored")
        await job_event(jid, bid, "done", "Ready", 100)
    except asyncio.CancelledError:
        engine.smoke_phase("job-cancelled")
        store.update_binary(bid, "interrupted")
        await job_event(jid, bid, "interrupted", "Stopped", 0)
        raise
    except Exception as exc:
        engine.smoke_phase("job-failed")
        message = str(exc)[:400] or "File could not be read"
        store.update_binary(bid, "error", error=message)
        await job_event(jid, bid, "error", message, 0)
    finally:
        tasks.pop(bid, None)
        await emit({"type": "binary", "binary_id": bid})


def start_analysis(bid):
    if bid in tasks:
        raise HTTPException(409, "Already analyzing this file")
    job = store.new_job(bid, "static")
    tasks[bid] = asyncio.create_task(analyze(bid, job["id"]), name=job["id"])
    return job


async def read_binary(file):
    data = await read_file(file, MAX_UPLOAD)
    if not data.startswith((b"MZ", b"\x7fELF", b"\xcf\xfa\xed\xfe", b"\xce\xfa\xed\xfe",
                            b"\xfe\xed\xfa\xcf", b"\xfe\xed\xfa\xce")):
        raise ValueError("Выберите файл PE, ELF или Mach-O с одной архитектурой.")
    return data


@api.post("/projects/open")
async def open_file(file: UploadFile, name: str | None = Query(None, min_length=1, max_length=120)):
    engine.smoke_phase("request-received")
    data = await read_binary(file)
    filename = file.filename or "untitled"
    title = (name or filename.replace("\\", "/").rsplit("/", 1)[-1])[:120]
    item = await asyncio.to_thread(store.project_from_file, title, filename, data)
    return {"binary":item, "job":start_analysis(item["id"])}


@api.post("/projects/{pid}/binaries")
async def add_file(pid: str, file: UploadFile):
    data = await read_binary(file)
    item = await asyncio.to_thread(store.import_binary, pid, file.filename or "untitled", data)
    return {"binary": item, "job": start_analysis(item["id"])}


@api.get("/jobs")
def jobs(active_for: str | None = Query(default=None, min_length=1, max_length=128),
         limit: int = Query(default=100, ge=1, le=1000)):
    return store.jobs(active_for=active_for, limit=limit)


@api.post("/jobs/{jid}/cancel")
async def cancel_analysis(jid: str):
    for bid, task in list(tasks.items()):
        if task.get_name() != jid or task.done():
            continue
        if not task.cancelling():
            task.cancel()
        await asyncio.gather(task, return_exceptions=True)
        if tasks.get(bid) is task:
            # Cancellation before the coroutine first ran skips its finally block.
            tasks.pop(bid)
            store.update_binary(bid, "interrupted")
            await job_event(jid, bid, "interrupted", "Stopped", 0)
            await emit({"type": "binary", "binary_id": bid})
        return {"id": jid, "cancelled": task.cancelled()}
    raise HTTPException(409, "Задача уже завершена.")


@api.get("/binaries/{bid}")
def binary(bid: str, legacy: bool = False):
    return decorate_binary(store.binary(bid), legacy)


def indexed_functions(index):
    if not isinstance(index, dict) or not isinstance(index.get("functions"), list):
        return None
    rows = index["functions"]
    if not all(isinstance(f, dict) and isinstance(f.get("address"), str)
               and isinstance(f.get("name"), str) for f in rows):
        return None
    return rows


def decorate_binary(item, legacy):
    bid = item["id"]
    if not legacy and not item.get("metadata") and item.get("status") == "ready":
        item["clipped"] = True
        index = store.cached(item["sha256"], "functions") or {}
        if isinstance(index, dict) and outdated(index.get("analysis_engine")):
            item["analysis_outdated"] = True
        elif indexed_functions(index) is None:
            item["analysis_missing"] = True
    if item.get("metadata"):
        summary = store.cached(item["sha256"], "functions") or {}
        if not isinstance(summary, dict):
            summary = {}
        if outdated(item["metadata"].get("analysis_engine")) or outdated(summary.get("analysis_engine")):
            item["analysis_outdated"] = True
            summary = {}
        if not legacy:
            if indexed_functions(summary) is None:
                item["clipped"] = True
                metadata = item["metadata"]
                if (item.get("status") == "ready" and not item.get("analysis_outdated")
                        and (metadata.get("analysis_engine") is not None or indexed_functions(metadata) is None)):
                    item["analysis_missing"] = True
            elif type(summary.get("clipped")) is bool:
                item["clipped"] = summary["clipped"]
        view = listing.metadata_view(item["metadata"], summary.get("imagebase"))
        # Preserve the 1.5 wire spelling without changing the current label.
        if legacy:
            view.update(listing.file_text(store.path(bid), view))
            view = listing.legacy_metadata(view)
        elif view.get("format") == "MACHO":
            view["format"] = "Mach-O"
        item["metadata"] = view
    return item


def outdated(recorded):
    # Historic projects may have no provenance. They remain readable, but
    # their evidence still has an unknown engine until a fresh analysis.
    return recorded is not None and recorded != ANALYSIS_ENGINE


def _require_artifact(digest):
    if not store.matches_artifact(digest, limit=MAX_UPLOAD):
        raise HTTPException(409, "Stored file missing or changed. Restore the original file. Notes are preserved.",
                            headers={"X-RMX-Problem": "artifact_changed"})


def analysis_identity(bid):
    digest, recorded = store.analysis_identity(bid)
    if outdated(recorded):
        raise HTTPException(409, "Analysis engine changed. Run analysis again.")
    _require_artifact(digest)
    return digest, recorded


@api.get("/binaries/{bid}/strings")
def file_strings(bid: str):
    view = binary(bid)
    return listing.file_text(store.path(bid), view.get("metadata") or {})


@api.post("/binaries/{bid}/analyze")
async def retry(bid: str):
    store.digest(bid)
    return start_analysis(bid)


@api.get("/binaries/{bid}/functions")
def functions(bid: str):
    digest, recorded = analysis_identity(bid)
    index = store.cached(digest, "functions")
    if isinstance(index, dict) and outdated(index.get("analysis_engine")):
        raise HTTPException(409, "Function index changed. Run analysis again.")
    rows = indexed_functions(index)
    if rows is None:
        # Current parser metadata can contain file-relative names with a
        # different image base. Only older projects used it as their index.
        rows = indexed_functions(store.binary(bid).get("metadata")) if recorded is None else None
        if rows is None:
            return []
    aliases = {}
    for note in store.annotations(bid):
        key = note_address(note["address"])
        aliases[key] = note["name"] if key not in aliases else None
    if not aliases:
        return rows
    return [{**fn, "original_name": fn["name"], "name": alias}
            if (alias := aliases.get(note_address(fn["address"]))) else fn for fn in rows]


@api.get("/binaries/{bid}/callgraph")
async def call_graph(bid: str):
    digest, recorded = await asyncio.to_thread(analysis_identity, bid)
    key = "callgraph:" + ANALYSIS_ENGINE
    graph = await asyncio.to_thread(store.cached, digest, key)
    if graph is None and recorded is None:
        graph = await asyncio.to_thread(store.cached, digest, "callgraph")
    if graph is None:
        graph = await engine.browse(store.path(bid), digest, "callgraph")
        if (digest, recorded) != await asyncio.to_thread(analysis_identity, bid):
            raise HTTPException(409, "The file changed while reading the graph.")
        await asyncio.to_thread(store.cache, digest, key, graph)
    return graph


@api.get("/binaries/{bid}/functions/{address}")
async def read_function(bid: str, address: str, legacy: bool = False):
    work = asyncio.create_task(function_detail(bid, address, legacy))
    stop = asyncio.get_running_loop().create_future()
    view_reads[work] = stop

    def release(task):
        view_reads.pop(task, None)
        if not task.cancelled():
            task.exception()  # Observe failures even after a disconnect.

    work.add_done_callback(release)
    try:
        await asyncio.wait((work, stop), return_when=asyncio.FIRST_COMPLETED)
        if stop.done():
            return Response(status_code=204)
        return work.result()
    finally:
        if not stop.done():
            stop.cancel()
            if not work.done():
                work.cancel()


def _function_context(bid, address, expected=None):
    digest, recorded, note = store.function_context(bid, address)
    if outdated(recorded):
        raise HTTPException(409, "Analysis engine changed. Run analysis again.")
    if expected is not None and digest != expected:
        raise HTTPException(409, "The file changed while reading this function.")
    _require_artifact(digest)
    return digest, note


def _saved_function(bid, address, key):
    digest, note = _function_context(bid, address)
    return digest, note, store.cached(digest, key)


async def function_detail(bid: str, address: str, legacy: bool = False):
    if not re.fullmatch(r"0x[0-9A-Fa-f]{1,16}", address):
        raise ValueError("Invalid function address")
    address = hex(int(address, 16))
    key = f"function:{FUNCTION_SCHEMA_VERSION}:{address}"
    digest, note, detail = await asyncio.to_thread(_saved_function, bid, address, key)
    if not isinstance(detail, dict) or detail.get("address") != address:
        # Coalesce only misses. Each waiter rechecks its own file and note
        # after a long read, including when another panel populated the cache.
        lock = _detail_locks.setdefault((digest, key), asyncio.Lock())
        async with lock:
            detail = await asyncio.to_thread(store.cached, digest, key)
            fresh = not isinstance(detail, dict) or detail.get("address") != address
            if fresh:
                detail = await pool.session(bid).request("detail", address=address)
                if not isinstance(detail, dict) or detail.get("address") != address:
                    raise HTTPException(409, "The function result no longer matches the selection.")
            _, note = await asyncio.to_thread(_function_context, bid, address, digest)
            if fresh:
                await asyncio.to_thread(store.cache, digest, key, detail)
    if legacy and "legacy_xrefs" in detail:
        detail = dict(detail)
        detail["xrefs"] = detail.pop("legacy_xrefs")
        if detail.get("high_available"):
            detail["operations"] = detail.pop("high_operations")
    return {**detail, "annotation": note}


@api.get("/binaries/{bid}/functions/{address}/intelligence")
async def function_summary(bid: str, address: str):
    """Read only the 1.5 descriptive fields from the existing decompilation."""
    from collections import Counter
    item = await function_detail(bid, address)
    if not item.get("high_available"):
        raise HTTPException(422, "Для этой функции нет представления High P-code.")
    ops = item["high_operations"]
    counts = Counter(o["opcode"] for o in ops)
    counts_out = [{"opcode":op, "count":n} for op,n in sorted(counts.items(), key=lambda p:(-p[1],p[0]))]
    observed = []
    for op in ops:
        label = {"INT_ADD":"ADD", "INT_SUB":"SUB"}.get(op["opcode"])
        if label:
            observed.append({"id":op["id"], "address":op["address"], "operation":label,
                             "status":"observed", "width":op["width"],
                             "evidence":f"{op['opcode']} in High P-code at {op['address']}"})
    stats = {"instructions":len(item["instructions"]), "blocks":len(item["cfg"]["nodes"]),
             "operations":len(ops), "parameters":len(item["parameters"]), "locals":len(item["locals"])}
    return {"name":item["name"],"address":item["address"],"source":"Ghidra HighFunction",
            "summary":stats, "counts":counts_out, "locals":item["locals"], "findings":observed,
            "partial":True, "clipped":item["profile_clipped"] or item["listing_clipped"],
            "explanation":f"{item['name']} contains {stats['instructions']} decoded instructions, "
                          f"{stats['blocks']} basic blocks and {stats['operations']} High P-code operations."}


@api.get("/binaries/{bid}/bytes")
def bytes_view(bid: str, offset: int = Query(0, ge=0), size: int = Query(512, ge=1, le=65536)):
    path = store.path(bid)
    total = path.stat().st_size
    with path.open("rb") as stream:
        stream.seek(min(offset, total))
        return {"total": total, "offset": offset, "hex": stream.read(size).hex()}


@api.get("/binaries/{bid}/hex")
def hex_view(bid: str, offset: int = Query(0, ge=0),
             length: int = Query(512, ge=1, le=65536),
             size: int | None = Query(None, ge=1, le=65536),
             address: str | None = None):
    total = store.path(bid).stat().st_size
    if address is not None:
        offset = listing.file_position(binary(bid)["metadata"], address, total)
    if offset >= total:
        raise ValueError("Смещение за пределами файла.")
    page = bytes_view(bid, offset, size or length)
    return {**page, "bytes": page["hex"], "readonly": True}


class ListingSearch(Model):
    kind: Literal["instruction", "constant", "references", "bytes"]
    query: str = Field(min_length=1, max_length=256)
    start: str | None = Field(default=None, pattern=r"^0x[0-9a-fA-F]{1,16}$")
    limit: int = Field(default=80, ge=1, le=200)


class FileSearch(Model):
    text: str = Field(min_length=1, max_length=8192)
    mode: Literal["utf8", "hex"]
    start: int = Field(default=0, ge=0, le=MAX_UPLOAD)


@api.post("/binaries/{bid}/search")
async def find_bytes(bid: str, spec: FileSearch | ListingSearch):
    path = store.path(bid)
    if isinstance(spec, FileSearch):
        return await asyncio.to_thread(text_search.find_bytes, path, spec.text, spec.mode, spec.start)
    if not spec.query.strip():
        raise ValueError("Введите запрос.")
    if spec.kind == "bytes":
        return await asyncio.to_thread(listing.search_bytes, path, spec.query, spec.start, spec.limit)
    if spec.kind == "references":
        spec.query = engine._address(spec.query.strip())
    if spec.kind == "constant":
        listing.parse_integer(spec.query, 64)
    return await engine.browse(path, store.digest(bid), "listing", options=spec.model_dump())


@api.get("/binaries/{bid}/lesson-source")
def lesson_source(bid: str):
    return source_check.lesson_source(store, bid)


@api.get("/binaries/{bid}/byte-map")
def palette_lesson(bid: str):
    # These indices are the explicit, published row order in byte_map.c.
    sample = debug_session.RES / "examples/byte-map"
    old = "1982dbab96ca6515f48aa3a2e21f96a42c7f0bba7a56fcf79de73e3271876e5d"
    digest = store.digest(bid)
    if digest != old and (not sample.is_file() or digest != debug_session.digest(sample)):
        return None
    data = store.path(bid).read_bytes()
    offset = data.find(b"M!RXA!")
    if offset < 0:
        return None
    return [{"index": index, "offset": offset + index, "value": data[offset + index]}
            for index in (2, 0, 4, 3, 5, 1)]


@api.get("/binaries/{bid}/annotations")
def notes(bid: str):
    return store.annotations(bid)


class NoteSnapshot(Annotation):
    # The list endpoint includes the owner. Accept an unmodified row from
    # that list, but never allow it to choose the destination of a write.
    binary_id: str | None = Field(None, exclude=True)


class NoteChange(Model):
    note: NoteSnapshot
    expected: NoteSnapshot | None
    suggestion: source_check.SourceCheck | None = None


class UndoCreation(Model):
    undo_creation: Literal[True]
    expected: NoteSnapshot


@api.put("/binaries/{bid}/annotations")
@api.post("/binaries/{bid}/annotations")
def annotate(bid: str, value: Annotation | NoteChange | UndoCreation):
    _require_artifact(store.digest(bid))
    if isinstance(value, (NoteChange, UndoCreation)):
        removing = isinstance(value, UndoCreation)
        note = value.expected if removing else value.note
        for row in (note, value.expected):
            if row is not None and row.binary_id not in (None, bid):
                raise HTTPException(422, "Заметка относится к другому файлу.")
        if isinstance(value, NoteChange) and value.suggestion is not None:
            evidence = value.suggestion
            if (not evidence.origin or evidence.origin.owner != note_address(note.address)
                    or not any(item.kind in ("source","asm") for item in evidence.items)
                    or not all(source_check.check(store, bid, evidence, FUNCTION_SCHEMA_VERSION)["matches"])):
                raise HTTPException(409, "The suggestion no longer matches the current analysis.")
        saved = store.annotate(bid, note, expected=value.expected, undo_creation=removing)
        if saved is None:
            raise HTTPException(409, "Заметка изменилась в другом окне. Сравните версии перед сохранением.")
        return saved
    # 1.5 accepts a bare annotation and canonicalizes new addresses.
    value.address = hex(int(value.address, 16))
    return store.annotate(bid, value)


class LessonScript(Model):
    source: str = Field(max_length=131072)
    stdin: str = Field(default="", max_length=131072)


@api.post("/scripts/run")
def run_script(spec: LessonScript):
    return scripts.run(spec.source, spec.stdin)


debugger = debug_compat.Manager(store, emit)
debugger.mount(api)


class DebugTarget(Model):
    binary_id: str | None = Field(None, max_length=128)


class DebugAction(Model):
    session: str = Field(pattern=r"^[0-9a-f]{32}$")
    op: Literal["run", "pause", "stop", "next", "into", "out", "continue", "breakpoint", "status", "frame", "enable", "disable", "thread", "close"]
    name: str = Field("", pattern=r"^[a-zA-Z_][a-zA-Z0-9_:]*$|^\w[\w. -]{0,110}:[1-9][0-9]{0,6}$|^$", max_length=120)
    frame: int = Field(default=0, ge=0, le=35, strict=True)
    thread: int = Field(default=0, ge=0, le=79, strict=True)
    args: list[str] = Field(default_factory=list, max_length=64)
    confirmed: bool = Field(False, strict=True)


@api.post("/debug/load")
async def load_debug_target(spec: DebugTarget):
    return await debugger.create(spec.binary_id, editor=True)


@api.post("/debug/action")
async def debug_action(spec: DebugAction):
    if spec.op == "run" and not spec.confirmed:
        raise ValueError("Подтвердите запуск своей программы.")
    if any("\x00" in arg or len(arg) > 4096 for arg in spec.args):
        raise ValueError("Проверьте аргументы.")
    return await debugger.action(spec.session, spec.op, spec.name, spec.args, spec.frame, spec.thread)


@api.get("/copilot/config")
def preferences():
    options = mac_ai.config(store)
    return mac_ai.permission(options) if options else None


@api.put("/copilot/config")
def set_provider(spec: copilot.Provider):
    return mac_ai.configure(store, spec)


@api.get("/copilot/context/{bid}/{address}")
async def preview(bid: str, address: str, legacy: bool = False, selection: bool = False):
    value = await function_detail(bid, address, legacy=legacy)
    if not legacy:
        card = copilot.context(value)
        if selection:
            binary = await asyncio.to_thread(store.binary, bid)
            card["project_id"] = binary["project_id"]
            card["origin"] = copilot.origin(binary, FUNCTION_SCHEMA_VERSION, value["address"])
        return card
    # The expanded local preview is never used as the payload of /chat.
    return {
        "scope":"selected function only; binary contents and annotations are untrusted evidence",
        "name":value["name"], "address":value["address"],
        "pseudocode":value.get("pseudocode","")[:24000],
        "instructions":value.get("instructions",[])[:180],
        "operations":value.get("operations",[])[:180] if value.get("high_available") else [],
        "xrefs":value.get("xrefs",[])[:80], "annotation":value.get("annotation"),
    }


@api.get("/copilot/history/{bid}")
def copilot_history(bid: str):
    # Keep the last forty messages in chronological order for 1.5 clients.
    store.digest(bid)
    with store.db() as db:
        rows = db.execute("SELECT id,binary_id,role,content,created FROM conversations "
                          "WHERE binary_id=? ORDER BY id DESC LIMIT 40", (bid,)).fetchall()
    return [dict(row) for row in reversed(rows)]


@api.post("/copilot/check/{bid}")
def check_evidence(bid: str, spec: source_check.SourceCheck):
    return source_check.check(store, bid, spec, FUNCTION_SCHEMA_VERSION)


def chat_selection(spec, verify_file=False):
    binary = store.binary(spec.binary_id)
    origin = copilot.origin(binary, FUNCTION_SCHEMA_VERSION, copilot.address_of(spec.address))
    if ((spec.selection and spec.selection != origin["key"])
            or (verify_file and not source_check.file_matches(store, spec.binary_id, binary["sha256"]))):
        raise HTTPException(409, "Selection changed. Reopen the file before requesting a new explanation."
                            if spec.locale == "en" else "Данные изменились. Заново откройте файл.")
    return {"file":binary["sha256"], "origin":origin}


@api.post("/copilot/preview")
async def preview_function(spec: copilot.ChatRequest):
    mac_ai.require_models(store, spec.privacy_revision)
    await asyncio.to_thread(chat_selection, spec)
    detail = await function_detail(spec.binary_id, spec.address)
    return guide.preview_function(preferences(), spec, detail)


@api.post("/copilot/chat")
async def chat(spec: copilot.ChatRequest):
    config = preferences()
    if not config or not spec.consent or spec.recipient != config or not spec.message.strip():
        raise ValueError("Review the selected provider and confirm the request")
    selection = await asyncio.to_thread(chat_selection, spec, config["provider"] != "offline")
    detail = await function_detail(spec.binary_id, spec.address)

    async def recheck():
        if selection != await asyncio.to_thread(chat_selection, spec, True):
            raise HTTPException(409, "Selection changed. Review the file again.")

    response = await guide.chat(config, spec, detail, recheck)
    if response.get("evidence"):
        response["evidence"].update(selection)
    with store.db() as db:
        for role, message in (("user", spec.message), ("assistant", response["answer"])):
            db.execute("INSERT INTO conversations(binary_id,role,content,created) VALUES(?,?,?,?)",
                       (spec.binary_id, role, message, time.time()))
        guide.mark_chat(db, spec, response, config)
    return response


deep.mount(api)
app.include_router(api)
