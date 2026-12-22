"""Data shared by the library and the portable project reader."""
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, JsonValue


class Model(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Annotation(Model):
    address: str = Field(pattern=r"^0x[0-9a-fA-F]{1,16}$")
    name: str | None = Field(None, max_length=120, pattern=r"^[a-zA-Z_][a-zA-Z0-9_]*$")
    comment: str = Field("", max_length=10_000)
    bookmark: bool = False


# Wire types used by the 1.5 document editor only. No stored operation runs here.
class DraftStep15(Model):
    op: Literal["xor","add","sub","not","rol","ror","reverse","permutation","lookup"]
    value: int = Field(default=0, ge=0, le=255)
    table: list[int] = Field(default_factory=list, max_length=4096)


class DraftSource15(Model):
    kind: Literal["scalar","buffer"]
    binary_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    binary_name: str = Field(max_length=255)
    function_address: str = Field(pattern=r"^0x[0-9a-fA-F]{1,16}$")
    function_name: str = Field(max_length=512)
    operation_id: str | None = Field(default=None, max_length=120)


class SavedPipeline(Model):
    """Preserve a previous editing session as JSON. Operations remain inert data."""
    operations: list[dict[str, JsonValue]] = Field(max_length=64)
    data: str = Field("", max_length=131_072)
    language: Literal["python", "c", "rust"] = "python"
    origin: dict[str, JsonValue] | None = None
    table_text: list[Annotated[str, Field(max_length=32_768)]] = Field(default_factory=list, max_length=64)
