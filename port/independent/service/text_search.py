# SPDX-License-Identifier: MIT
"""Read-only literal search in one file selected by the project service."""
from pathlib import Path


BLOCK_SIZE = 64 * 1024
PAGE_SIZE = 32
MAX_NEEDLE = 1024


def _literal(text: str, mode: str) -> bytes:
    if not isinstance(text, str) or not 0 < len(text) <= 4096:
        raise ValueError("Введите от 1 до 4096 символов.")
    if mode == "utf8":
        try:
            needle = text.encode("utf-8")
        except UnicodeEncodeError as exc:
            raise ValueError("Некорректный текст UTF-8.") from exc
    elif mode == "hex":
        try:
            needle = bytes.fromhex(text)
        except ValueError as exc:
            raise ValueError("Введите пары цифр HEX, например 41 42 43.") from exc
    else:
        raise ValueError("Выберите UTF-8 или HEX.")
    if not 0 < len(needle) <= MAX_NEEDLE:
        raise ValueError("Искомая последовательность должна занимать от 1 до 1024 байтов.")
    return needle


def find_bytes(path: Path, text: str, mode: str, start: int = 0) -> dict:
    """Return overlapping byte offsets. Both start and the next page are inclusive."""
    if type(start) is not int or not 0 <= start < 2**53:
        raise ValueError("Укажите неотрицательное целое смещение.")
    needle = _literal(text, mode)
    offsets = []
    page = {"offsets": offsets, "next": None, "length": len(needle)}
    with path.open("rb") as stream:
        if start + len(needle) > stream.seek(0, 2):
            return page
        stream.seek(start)
        carry = b""
        while chunk := stream.read(BLOCK_SIZE):
            window = carry + chunk
            base = start - len(carry)
            index = window.find(needle)
            while index >= 0:
                if len(offsets) == PAGE_SIZE:
                    page["next"] = base + index
                    return page
                offsets.append(base + index)
                index = window.find(needle, index + 1)
            # Keep only bytes that could begin a match in the next block.
            carry = window[1 - len(needle):] if len(needle) > 1 else b""
            start += len(chunk)
    return page
