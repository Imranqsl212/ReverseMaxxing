# SPDX-License-Identifier: MIT
"""Suggest neighboring families of named exports, independently of the call graph."""

from collections import Counter
from math import isqrt
import re


PROFILE = "export-layout/1"
MAX_WIDTH = 128
BREAK_BYTES = 256 * 1024
# Integer unit vectors keep the same ties on each host. A split has a fixed
# cost of 1.5 observations, so an isolated unusual name cannot force a split.
_UNIT = 1024
_PRICE = 3 * _UNIT * _UNIT // 2
_WORD = re.compile(r"[A-Z]+(?=[A-Z][a-z]|[^A-Za-z]|$)|[A-Z]?[a-z]+")
_ANONYMOUS = re.compile(r"(?:fun|sub|loc|ext|lab|unknown|ordinal|thunk)_", re.I)


def terms(name):
    if not name or _ANONYMOUS.match(name):
        return ()
    visible = name[:256].split("@", 1)[0].split("(", 1)[0]
    return tuple(dict.fromkeys(t.lower() for t in _WORD.findall(visible) if 2 <= len(t) <= 32))[:12]


def _blocks(positions, vectors, cancel):
    """Penalized least squares on address-ordered vectors, with bounded spans.

    The sum of squared lengths is constant. Maximizing squared vector sums
    divided by span length minus a fixed price for each span is equivalent to
    minimizing within-span variance plus that price. Consider every legal cut.
    """
    best = [0]
    prev = [0]
    for end in range(1, len(vectors) + 1):
        if cancel():
            raise InterruptedError
        amounts = {}
        squared = 0
        score = None
        for i in range(end - 1, max(-1, end - MAX_WIDTH - 1), -1):
            if i + 1 < end and positions[i + 1] - positions[i] > BREAK_BYTES:
                break
            for key, weight in vectors[i]:
                old = amounts.get(key, 0)
                amounts[key] = old + weight
                squared += weight * (2 * old + weight)
            value = best[i] + squared // (end - i) - _PRICE
            if score is None or value > score:
                score, cut = value, i
        best.append(score)
        prev.append(cut)
    result = []
    end = len(vectors)
    while end:
        result.append((prev[end], end))
        end = prev[end]
    return reversed(result)


def families(rows, cancel=lambda: False):
    """Return half-open intervals for one module, sorted by unsigned RVA.

    Input contains one (RVA, name) pair per exported non-thunk function.
    Omitted intervals stay unassigned. A suggested interval may include names
    without the leading term. The returned support makes exceptions visible.
    """
    positions = []
    words = []
    tally = Counter()
    for rva, name in rows:
        if cancel():
            raise InterruptedError
        if type(rva) is not int or not 0 <= rva < 2**64 or (positions and rva <= positions[-1]):
            raise ValueError("Export positions must be strictly increasing.")
        positions.append(rva)
        words.append(terms(name))
        tally.update(words[-1])
    vectors = []
    for group in words:
        kept = [t for t in group if 2 <= tally[t] and 4 * tally[t] < 3 * len(words)]
        weight = isqrt(_UNIT * _UNIT // len(kept)) if kept else 0
        vectors.append([(t, weight) for t in kept])
    result = []
    for start, end in _blocks(positions, vectors, cancel):
        counts = Counter(key for vector in vectors[start:end] for key, _ in vector)
        if not counts:
            continue
        ranked = sorted(counts, key=lambda word: (-counts[word], tally[word], word))
        key = ranked[0]
        support = counts[key]
        if support < 2 or support * 4 < end - start:
            continue
        result.append(dict(start=start, end=end, term=key, support=support,
                           alternatives=[k for k in ranked[1:] if counts[k] >= 2][:3]))
    return result
