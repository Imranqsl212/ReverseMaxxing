"""Bootstrap values shared by the local host and its read-only workers."""
import os
from pathlib import Path
import secrets

DATA_DIR = Path(os.environ["RMX_DATA_DIR"]).resolve()
TOKEN = os.environ.get("RMX_TOKEN") or secrets.token_hex(32)
SCHEMA_VERSION = "rmx-ir-3-ghidra-12.1"
