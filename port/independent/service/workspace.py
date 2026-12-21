"""User-owned view state. A 1.5 layout update cannot overwrite Studio documents."""
from __future__ import annotations

import json
from typing import Annotated, Literal

from fastapi import HTTPException
from pydantic import Field, model_serializer, model_validator

from .models import Model


SECTIONS = frozenset({"rmxWorkspaceV1", "rmxAssemblyV1", "rmxPipelineViewV1", "rmxPlaygroundV1", "rmxReaderV1"})
MAX_LAYOUT = 200_000
Revision = Annotated[int, Field(ge=0, lt=2**53, strict=True)]
Tab = Literal["Source", "ASM", "P-code", "Graph", "Sections", "Strings", "Bytes", "Search", "Info"]
Weight = Annotated[int, Field(ge=1, le=10000, strict=True)]


class TabGroup(Model):
    kind: Literal["tabs"]
    weight: Weight
    tabs: list[Tab] = Field(min_length=1, max_length=9)
    active: Tab

    @model_validator(mode="after")
    def active_in_group(self):
        if self.active not in self.tabs:
            raise ValueError("В группе должна быть активная вкладка.")
        return self


class Division(Model):
    kind: Literal["row", "column"]
    weight: Weight
    children: list[Panel] = Field(min_length=2, max_length=9)


Panel = Annotated[TabGroup | Division, Field(discriminator="kind")]
Division.model_rebuild()


class WorkspaceDock(Model):
    order: list[Tab] = Field(min_length=9, max_length=9)
    hidden: list[Tab] = Field(max_length=8)
    pinned: Tab | None = None
    position: Literal["left", "right", "bottom"]
    split: int = Field(ge=25, le=65, strict=True)
    rail: bool = Field(strict=True)
    tree: Panel | None = None

    @model_validator(mode="after")
    def usable(self):
        visible = set(self.order).difference(self.hidden)
        if (not visible.difference([self.pinned]) or self.pinned in self.hidden
                or len(set(self.order)) != 9 or len(set(self.hidden)) != len(self.hidden)):
            raise ValueError("Оставьте вкладку в главном окне и проверьте порядок панелей.")
        if self.tree is not None:
            # Every leaf owns at least one tab and divisions require two children.
            # Unique membership bounds a valid tree to nine leaves and 17 nodes.
            pending = [self.tree]
            tabs = []
            while pending:
                item = pending.pop()
                if isinstance(item, TabGroup):
                    tabs.extend(item.tabs)
                else:
                    pending.extend(item.children)
                if len(pending) + len(tabs) > len(visible):
                    raise ValueError("Одна вкладка может быть только в одной группе.")
            if len(tabs) != len(visible) or set(tabs) != visible:
                raise ValueError("Распределите все видимые вкладки по группам без повторов.")
        return self

    @model_serializer(mode="wrap")
    def compact(self, handler):
        result = handler(self)
        if self.tree is None:
            result.pop("tree", None)
        return result


class WorkspaceView(Model):
    width: int = Field(ge=180, le=480, strict=True)
    side: Literal["left", "right"]
    dock: WorkspaceDock | None = None

    @model_serializer(mode="wrap")
    def compact(self, handler):
        result = handler(self)
        if self.dock is None:
            result.pop("dock", None)
        return result


class WorkspaceViewChange(Model):
    revision: Revision
    view: WorkspaceView


class PipelineView(Model):
    mode: Literal["utf8","hex","decimal","base64"]
    hex_group: Literal[1,2,4,8]
    code: bool = Field(strict=True)
    library: bool = Field(strict=True)
    split: int = Field(ge=35, le=70, strict=True)
    wrap: bool = Field(strict=True)


class PipelineViewChange(Model):
    revision: Revision
    view: PipelineView


Count = Annotated[int, Field(strict=True, ge=0, le=9999)]
Exercise = Annotated[int, Field(strict=True, ge=0, le=17)]


LESSON_FIELDS = {
    "receipt": [(1, 9), (1, 999), (0, 99)],
    "branch": [(1, 9), (2, 9), (20, 999)],
    "types": [(1, 99), (0, 99)],
    "calls": [(1, 9), (0, 9), (50, 999)],
    "loop": [(0, 9)] * 4,
    "format": [(1, 99), (1, 99), (0, 23), (0, 59)],
}


class Practice(Model):
    format: Literal["rmx.playground/1"]
    lesson: Literal["receipt", "branch", "types", "calls", "loop", "format"]
    exercise: int = Field(ge=0, le=2, strict=True)
    completed: list[Exercise] = Field(max_length=18)
    attempts: list[Count] = Field(min_length=18, max_length=18)
    inputs: list[Count] = Field(max_length=4)

    @model_validator(mode="after")
    def unique_completed(self):
        if len(set(self.completed)) != len(self.completed):
            raise ValueError("Упражнение уже отмечено в списке выполненных.")
        limits = LESSON_FIELDS[self.lesson]
        if self.inputs and (len(self.inputs) != len(limits)
                            or any(x < lo or x > hi for x, (lo, hi) in zip(self.inputs, limits))):
            raise ValueError("Значения не подходят к выбранному заданию.")
        return self


class ProgressChange(Model):
    revision: Revision
    progress: Practice


class AssemblyDocument(Model):
    format: Literal["rmx.assembly/1"]
    name: str = Field(min_length=1, max_length=96)
    architecture: Literal["arm64", "x86_64"]
    source: str = Field(max_length=16384)
    input: str = Field(max_length=12)
    target: str = Field(max_length=12)
    mode: Literal["translate", "emulate"]
    step: int = Field(default=0, ge=0, le=64, strict=True)
    line: int = Field(default=1, ge=1, le=256, strict=True)


class AssemblyChange(Model):
    revision: int = Field(ge=0, lt=2**53, strict=True)
    assembly: AssemblyDocument


def validate_transfer(layout):
    """Leave unfamiliar sections intact. A malformed known section cannot be edited."""
    for key, model in (("rmxAssemblyV1", AssemblyChange), ("rmxWorkspaceV1", WorkspaceViewChange),
                       ("rmxPlaygroundV1", ProgressChange), ("rmxPipelineViewV1", PipelineViewChange)):
        if layout.get(key) is not None:
            try:
                model.model_validate(layout[key])
            except ValueError as exc:
                raise ValueError(f"Ошибка в разделе {key}. Проверьте формат и версию проекта.") from exc


def load_section(store, pid, key, model, field):
    with store.db() as db:
        row = db.execute("SELECT layout FROM projects WHERE id=?", (pid,)).fetchone()
        if row is None:
            raise KeyError(pid)
        saved = json.loads(row["layout"]).get(key)
    return model.model_validate(saved) if saved is not None else {"revision": 0, field: None}


def save_section(store, pid, key, change):
    if key not in SECTIONS:
        raise ValueError("Неизвестный раздел проекта.")
    with store.db() as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT layout FROM projects WHERE id=?", (pid,)).fetchone()
        if row is None:
            raise KeyError(pid)
        layout = json.loads(row["layout"])
        old = layout.get(key)
        revision = type(change).model_validate(old).revision if old is not None else 0
        if revision != change.revision:
            raise HTTPException(409, "В другом окне уже сохранена новая версия. Откройте её перед записью.")
        saved = type(change).model_validate({**change.model_dump(), "revision": revision+1})
        layout[key] = saved.model_dump()
        encoded = json.dumps(layout, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
        if len(encoded) > MAX_LAYOUT:
            raise HTTPException(413, "Данные проекта слишком велики.")
        db.execute("UPDATE projects SET layout=? WHERE id=?", (encoded,pid))
    return saved
