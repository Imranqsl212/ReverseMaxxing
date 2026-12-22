# SPDX-License-Identifier: MIT
"""Link whole instructions to unambiguous entries in Ghidra's existing source map.

Never request a filename, open a source file or transmit directory information.
File numbers identify equal source objects within *one* function only.
"""
from bisect import bisect_right
import time

_MAX_ENTRIES = 32768
_MAX_INSTRUCTIONS = 4096
_MAX_ADDRESS = (1 << 64) - 1


def _read(program):
    space = program.getAddressFactory().getDefaultAddressSpace()
    manager = program.getSourceFileManager()
    deadline = time.monotonic() + 2
    entries = manager.getSourceMapEntryIterator(space.getMinAddress(), True)
    output = []
    for i, entry in enumerate(entries):
        if i >= _MAX_ENTRIES or i % 64 == 0 and time.monotonic() > deadline:
            raise ValueError("Map exceeds the display budget")
        address = entry.getBaseAddress()
        if address.getAddressSpace() != space:
            continue
        start = int(address.getOffset()) & _MAX_ADDRESS
        length = int(entry.getLength())
        if length < 0 or start + length > _MAX_ADDRESS:
            raise ValueError("Unsupported source interval")
        output.append((start, start + length, int(entry.getLineNumber()), entry.getSourceFile()))
    return output


class _Index:
    def __init__(self, records):
        self.rows = sorted(records, key=lambda r: r[0])
        self.starts = [r[0] for r in self.rows]
        # Track the two furthest ends at each prefix. A nested record can
        # expire before its parent, leaving the parent's tail unambiguous.
        self.owners = []
        owner, high, second = 0, 0, 0
        for i, (start, end, _, _) in enumerate(self.rows):
            # A zero-length entry still makes an assignment at that PC unsafe.
            reach = max(end, start + 1)
            if reach > high:
                owner, high, second = i, reach, high
            else:
                second = max(second, reach)
            self.owners.append((owner, second))

    def match(self, lo, hi):
        i = bisect_right(self.starts, lo) - 1
        if i < 0:
            return None, "gap"
        owner, second = self.owners[i]
        start, end, line, file = self.rows[owner]
        if second > lo or i + 1 < len(self.starts) and self.starts[i + 1] < hi:
            return None, "overlap"
        if end <= lo:
            return None, "gap"
        if hi > end:
            return None, "boundary"
        if line <= 0 or line > 0x7fffffff or file is None:
            return None, "no_line"
        return self.rows[owner], None

    def describe(self, listing):
        if not self.rows:
            return None
        ids, items, unresolved = {}, [], []
        last = 0
        for ins in listing[:_MAX_INSTRUCTIONS]:
            pc = int(ins["address"], 16)
            size = len(bytes.fromhex(ins["bytes"]))
            if not size or pc < last or pc + size > _MAX_ADDRESS:
                raise ValueError("Unsupported instruction interval")
            last = pc + size
            row, reason = self.match(pc, last)
            if reason:
                unresolved.append({"address": hex(pc), "reason": reason})
                continue
            start, end, line, file = row
            number = ids.setdefault(file, len(ids) + 1)
            items.append({"address": hex(pc), "line": line, "file_id": number,
                          "start": hex(start), "end_exclusive": hex(end)})
        return {"items": items, "unresolved": unresolved,
                "partial": bool(unresolved) or len(listing) > _MAX_INSTRUCTIONS}


class SourceMap:
    def __init__(self):
        self.index = None

    def describe(self, program, listing):
        if not listing:
            return None
        try:
            if self.index is None:
                self.index = False
                self.index = _Index(_read(program))
            if self.index is not False:
                return self.index.describe(listing)
        except Exception:
            # Some loaders offer no usable table. Preserve the decompilation.
            pass
        return {"items": [], "unresolved": [], "partial": True}
