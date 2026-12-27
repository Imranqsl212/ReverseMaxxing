# Check the extra pixel

The browser replays a **recorded experiment** with three builds of our C example. It draws the thumbnails itself. The programs print a width in pixels. They do not render images. No executable is fetched, opened or run by this page.

## Check the desktop export without a compiler

Save [selected.json](selected.json), [observations.csv](observations.csv) and [width_verify.py](../../tools/width_verify.py) in the same folder. The report came from the Studio comparison of two local folders with measurements attached. The CSV also includes the A_prime control. Read the verifier, then run it with Python 3.10 or newer.

```sh
python3 -IB width_verify.py selected.json --observations observations.csv --a A --b B
```

Check for 496 matching values, 124 equal pairs and 124 different pairs. The first difference is at 9. For another input, use **Verify → Save selected result (JSON)**. Substitute your downloaded filename. For A′ use `--b A_prime`. Without the CSV the verifier cannot confirm the other measurements. Matching arithmetic cannot establish that an instruction produced an observation. Use the separate caller and library locations below to review that claim.

## Run the independent check

Download [fixture.py](fixture.py) and read it first. Use an empty directory on macOS or Linux with Python 3 and a C compiler available as `cc`. This creates and runs only the teaching programs it builds.

```sh
python3 fixture.py
python3 - <<'PY'
from pathlib import Path
import csv
def load(label):
    with (Path("thumbnail-demo/oracle") / (label + ".csv")).open() as f:
        return {int(r["input"]): int(r["output"]) for r in csv.DictReader(f)}
a, b, c = map(load, ["A", "B", "A_prime"])
assert set(a) == set(b) == set(c) == set(range(8, 256))
assert a == c
changed = [w for w in sorted(a) if a[w] != b[w]]
assert len(changed) == 124 and changed[0] == 9
for w in [9, 11]:
    print(w, a[w], b[w], c[w])
PY
```

At 9 px the numerator changes from 27 to 29, so the quotients are 6 and 7. At 11 px it changes from 33 to 35, yet both quotients truncate to 8. The output columns above are input, A, B and A′. A and A′ have identical widths over 8–255. This experiment cannot establish equivalence elsewhere.

## Follow the evidence

Open the **Studio evidence** panel. The saved example comes from Apple clang 16.0.0 on arm64 macOS. Its main program is byte-identical in all three builds. The caller uses the function result in its next call. At program RVA 0x3f58 it calls a stub for `_output_width`. The next call is at RVA 0x3f64. The library entries are 0x3f80 in A, 0x3f98 in B and 0x3f9c in A′. These offsets are relative to **different modules**. Recompilation may change them. Compare your own SHA-256 values with your own `metadata.json`.

Studio 23 reads saved Ghidra High P-code and module bindings from Deep Analysis. The bounded method follows one unsigned argument to one return with the same bit width. A logical right shift is represented as unsigned division by a power of two. Adding zero aligns corresponding steps when an offset is absent. This identity has no instruction address. The caller listing is evidence for the handoff. The test driver and CSV establish what was measured.

To repeat the Studio check, start three Deep projects, each containing both files of one folder under `thumbnail-demo/inputs`. Wait for completion. Choose A and B as saved projects in the integer comparison and check the interval 8–255. Repeat with A and A_prime. Keep the oracle outside the projects. A different compiler may produce unsupported operations. A missing library, ambiguous binding, unknown operand or clipped function can leave only the supplied measurements. Do not substitute a source formula for a missing model.

The demo stores the small versioned packet in [observations.js](observations.js). The source checkout includes a generator at `tools/width_fixture.py` and tests at `tools/width-demo.test.mjs`. From the repository root run `node --test tools/width-demo.test.mjs` to compare all recorded values with the models and the independent arithmetic.

## Separate example · SuperTuxKart and floating-point scaling

Open the [SuperTuxKart calculation](index.html#step=verify&scale=10) under **Verify**. Enter a nonnegative integer up to 2147483646 to compare it with the next signed 32-bit integer. Try each preset. In this model, the first operation that makes two inputs equal depends on their magnitude.

| Inputs | First equal stage | Final value |
|---|---|---:|
| 10 and 11 | Truncation of 8 and 8.800000190734863 | 8 |
| 10485763 and 10485764 | Rounding the product to binary32 | 8388611 |
| 16777216 and 16777217 | Conversion of each integer to binary32 | 13421773 |

The multiplier comes from an archived analysis of the window scaling calculation in the Debian amd64 build of SuperTuxKart 1.4. The archive records a binary32 word at ELF virtual address `0xbd41f4` in `.rodata`. Both its bits and the identity of the archived program were rechecked locally. The table reproduces the archived arithmetic. No game was run. The execution path and actual window sizes are unknown. This example is independent of both the C thumbnail program and Studio’s integer comparison.

| File | SHA-256 |
|---|---|
| `supertuxkart_1.4+dfsg-5+b1_amd64.deb` | `7e9b623e423d422504d29130128f499e17b1bb8f0378e8caf4b5336dd7c06b68` |
| `usr/games/supertuxkart` in that package | `16f07bf6e04f0dbab0ea451e232fe8f67682a0917a8dab9df1c1e312610083bf` |

Use the Python standard library to replay the arithmetic offline. Only the four bytes of the numerical constant are needed.

```sh
python3 -IB - <<'PY'
import math
import struct

def f32(x):
    return struct.unpack('>f', struct.pack('>f', x))[0]

factor = struct.unpack('>f', bytes.fromhex('3f4ccccd'))[0]
for n in (9, 10, 11, 12, 10485763, 10485764, 16777216, 16777217):
    x = f32(n)
    product = f32(x * factor)
    print(n, x, product, math.trunc(product))
PY
```

[Открыть расчёт на русском](index.html#step=verify&scale=10&lang=ru). Это отдельная модель масштабирования окна по данным архивного разбора SuperTuxKart. Кнопки подставляют первый вход, второй на единицу больше. Для 10 и 11 произведения ещё различаются. После усечения оба результата равны 8. Для двух остальных пар значения впервые совпадают раньше, при округлении произведения или при переводе входа в float32. Команда выше повторяет арифметику без запуска игры. Фактические размеры окна неизвестны.
