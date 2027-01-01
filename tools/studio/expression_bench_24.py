# SPDX-License-Identifier: MIT
"""Measure expression recovery on generated High P-code records, without a formula input."""
import argparse
import json
from pathlib import Path
import random
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "port/independent"))
from service.deep_integer import expression


def fixture(steps, bits, unsupported=None):
    body = dict(address="0x1100", imagebase="0x1000", status="ok", clipped=False,
                listing_clipped=False, profile_clipped=False, high_available=True,
                parameters=[dict(index=0, size=bits//8)], instructions=[], high_operations=[],
                flow=dict(version=1, partial=False, operations=[]), cfg=dict(nodes=[{}], edges=[]))

    def op(code, width, args):
        n = len(body["high_operations"])
        address = hex(0x1100 + 4*n)
        key = f"{address}:{n}"
        body["instructions"].append(dict(address=address))
        body["high_operations"].append(dict(id=key, address=address, opcode=code, width=width))
        body["flow"]["operations"].append(dict(id=key, inputs=args))
        return dict(source=key, bits=width)

    value = dict(parameter=0, bits=bits)
    for code, constant in steps:
        value = op(code, bits, [value, dict(raw=hex(constant), bits=bits)])
    if unsupported == "branch":
        body["cfg"]["edges"].append(dict(source="0", target="0"))
    elif unsupported == "clipped":
        body["listing_clipped"] = True
    elif unsupported == "signed":
        value = op("INT_SDIV", bits, [value, dict(raw="0x2", bits=bits)])
    op("RETURN", None, [dict(raw="0x0", bits=64), value])
    return body


def run(count, seed):
    if not 1 <= count <= 10000:
        raise ValueError("Use 1 to 10000 examples per group.")
    rng = random.Random(seed)
    codes = {"INT_MULT": "mul", "INT_ADD": "add", "INT_SUB": "sub", "INT_XOR": "xor",
             "INT_AND": "and", "INT_OR": "or", "INT_DIV": "div", "INT_RIGHT": "div"}
    correct = wrong = missed = rejected = accepted_bad = 0
    for _ in range(count):
        bits = rng.choice((8, 16, 32, 64))
        steps, truth = [], []
        for _ in range(rng.randrange(3, 7)):
            code = rng.choice(tuple(codes))
            k = (rng.randrange(bits) if code == "INT_RIGHT" else
                 rng.randrange(1, 16) if code == "INT_DIV" else rng.randrange(1, 256))
            steps.append((code, k))
            truth.append([codes[code], str(1 << k if code == "INT_RIGHT" else k)])
        try:
            model, _ = expression(fixture(steps, bits))
        except (ValueError, KeyError, TypeError):
            missed += 1
        else:
            if model == dict(bits=bits, signed=False, steps=truth):
                correct += 1
            else:
                wrong += 1
        for kind in ("branch", "clipped", "signed"):
            try:
                expression(fixture(steps, bits, kind))
            except (ValueError, KeyError, TypeError):
                rejected += 1
            else:
                accepted_bad += 1
    precision = correct / (correct + wrong + accepted_bad) if correct + wrong + accepted_bad else None
    return dict(scope="Synthetic High P-code only; no Ghidra or binary recovery accuracy measured.",
                seed=seed, positive=count, negative=3*count, exact=correct, wrong=wrong,
                abstained=missed, negative_rejected=rejected, negative_accepted=accepted_bad,
                exact_precision=precision, exact_recall=correct/count)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--count", type=int, default=200)
    parser.add_argument("--seed", type=int, default=24)
    args = parser.parse_args()
    print(json.dumps(run(args.count, args.seed), indent=2))
