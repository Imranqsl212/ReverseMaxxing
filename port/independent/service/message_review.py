# SPDX-License-Identifier: MIT
"""One submission per local review. No persistent queue or request log."""
import asyncio
import hashlib
import json
import re
import secrets
import time
from dataclasses import dataclass

from fastapi import HTTPException
from pydantic import Field, StrictBool

from .models import Model

REVIEW_SECONDS = 300
EXPIRED = "The preview expired or the content changed. Review a fresh copy before sending."
# This is a best-effort reduction, not a reason to skip the human preview.
_HOME = re.compile(r"(?i)(?:/(?:Users|home)/|[a-z]:[\\/]+Users[\\/]+)[^\\/\r\n\t\"'<>]+(?:[\\/][^\s\"'<>]*)?")
_TOKEN = re.compile(r"(?i)\b(?:bearer[ \t]+[^\s\"']{8,}|sk-[a-z0-9_-]{16,}|(?:api[_-]?key|password|access[_-]?token)[ \t]*[=:][ \t]*[^\s\"']+)")


def reduced(value):
    """Filter display strings without mutating code, notes or conversations on disk."""
    if isinstance(value, str):
        return _TOKEN.sub("[hidden]", _HOME.sub("[local path]", value))
    if isinstance(value, dict):
        return {key: reduced(item) for key, item in value.items()}
    if isinstance(value, (tuple, list)):
        return [reduced(item) for item in value]
    return value


class ReviewChoice(Model):
    approval_id: str = Field(pattern=r"^[a-f0-9]{32}$")
    confirm: StrictBool = False


@dataclass
class PendingBatch:
    event: asyncio.Event
    payload: dict
    revision: int


def fingerprint(binding):
    encoded = json.dumps(binding, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    return hashlib.sha256(encoded.encode("utf-8")).digest()


class ReviewBook:
    """Each instance belongs to one running library service."""

    def __init__(self):
        self.tickets = {}
        self.sending = {}
        self.batches = {}

    def issue(self, binding):
        """Keep only a fingerprint. The final payload is reconstructed on Send."""
        now = time.monotonic()
        self.tickets = {k: v for k, v in self.tickets.items() if v[0] > now}
        if len(self.tickets) >= 24:
            self.tickets.pop(next(iter(self.tickets)))
        key = secrets.token_hex(16)
        self.tickets[key] = (now + REVIEW_SECONDS, fingerprint(binding))
        return key

    def consume(self, key, binding):
        if not key:
            raise ValueError("Review the exact model request before sending.")
        ticket = self.tickets.pop(key, None)
        if not ticket or ticket[0] <= time.monotonic() or ticket[1] != fingerprint(binding):
            raise HTTPException(409, EXPIRED)

    async def cancel(self, key):
        self.tickets.pop(key, None)
        job = self.sending.get(key)
        if job and not job.done():
            job.cancel()
            await asyncio.gather(job, return_exceptions=True)

    async def wait_for_batch(self, bid, revision, payload):
        pending = PendingBatch(asyncio.Event(), dict(payload, approval_id=secrets.token_hex(16)), revision)
        self.batches[bid] = pending
        try:
            await asyncio.wait_for(pending.event.wait(), REVIEW_SECONDS)
        except asyncio.TimeoutError:
            raise ValueError(EXPIRED) from None
        finally:
            self.batches.pop(bid, None)

    def batch(self, bid, revision):
        pending = self.batches.get(bid)
        if not pending or pending.revision != revision or pending.event.is_set():
            raise HTTPException(409, EXPIRED)
        return pending

    def approve(self, bid, revision, choice):
        pending = self.batch(bid, revision)
        if not choice.confirm or choice.approval_id != pending.payload["approval_id"]:
            raise HTTPException(409, EXPIRED)
        pending.event.set()
