# SPDX-License-Identifier: MIT
"""Compare original educational programs across optimization levels and variants."""
import argparse
import json
import os
from pathlib import Path
import random
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "tests/fixtures/studio24_samples.c"


def compiler():
    return next((path for name in ("cc", "clang", "gcc") if (path := shutil.which(name))), None)


def corpus():
    rng = random.Random(24)
    return {
        "image": [0, 1, 238, 239, 240, 254, 255] + [rng.randrange(256) for _ in range(128)],
        "audio": [(-32768, 32767), (-3, 0), (32767, 32767)] +
                 [(rng.randrange(-32768, 32768), rng.randrange(-32768, 32768)) for _ in range(128)],
        "text": ["", "Audio and Image", "XYZ", "aeiouAEIOU"] +
                ["".join(rng.choice("abcDEf 012") for _ in range(40)) for _ in range(128)],
        "number": [0, 1, 15, 16, 2**32-1] + [rng.getrandbits(32) for _ in range(128)],
    }


def expected(mode, value, variant):
    if mode == "image":
        return min(255, value + 16 + variant)
    if mode == "audio":
        total = sum(value)
        return (abs(total)//2) * (-1 if total < 0 else 1)
    if mode == "text":
        return sum(c in "aeiouAEIOU" for c in value)
    return ((value*11 + 6) % 2**32) // 16


def run(cc):
    data, outputs = corpus(), {}
    with tempfile.TemporaryDirectory(prefix="rmx24-samples-") as folder:
        for variant in (0, 1):
            for opt in ("O0", "O2"):
                exe = Path(folder) / (f"sample-{variant}-{opt}" + (".exe" if os.name == "nt" else ""))
                subprocess.run([cc, "-std=c11", "-Wall", "-Wextra", "-Werror", "-" + opt,
                                f"-DSTUDIO_CHANGED={variant}", str(SOURCE), "-o", str(exe)], check=True)
                for mode, values in data.items():
                    lines = [" ".join(map(str, x)) if isinstance(x, tuple) else str(x) for x in values]
                    result = subprocess.run([str(exe), mode], input="\n".join(lines)+"\n",
                                            text=True, capture_output=True, check=True, timeout=10)
                    actual = [int(x) for x in result.stdout.splitlines()]
                    oracle = [expected(mode, x, variant) for x in values]
                    if actual != oracle:
                        raise AssertionError(f"{mode} {variant} {opt}: output differs from reference")
                    outputs[variant, opt, mode] = actual
    report = {}
    for mode, values in data.items():
        same = all(outputs[v, "O0", mode] == outputs[v, "O2", mode] for v in (0, 1))
        differences = sum(a != b for a, b in zip(outputs[0, "O0", mode], outputs[1, "O0", mode]))
        report[mode] = dict(cases=len(values), optimization_outputs_match=same,
                            changed_variant_differences=differences)
    return dict(scope="Only the listed inputs were executed. No equivalence claim.", cases=report)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cc", default=compiler())
    args = parser.parse_args()
    if not args.cc:
        parser.error("A C compiler is required.")
    print(json.dumps(run(args.cc), indent=2))
