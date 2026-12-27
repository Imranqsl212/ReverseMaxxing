# Studio 23 · finite integer comparisons

## Frozen protocol v1

Baseline commit `8d1a9f2bd95f1df81f5ebf75a33edcd08df475eb`. Freeze this table and scoring rules before developing the comparison method. These are open development controls. No independence from model design, human participants, or third-party applications is claimed.

Each row specifies two tiny native builds. Each computes `((k * x + b) modulo 2^32) div d` with unsigned division toward zero. Triples are `k,b,d`. Ranges are inclusive. The left build uses -O0 and the right uses -O2. The named operations have different units. These twelve pairs share one generator, so they are one arithmetic family across three application contexts. Recompilation controls count toward coverage only.

| ID | Context | x | A | B | Condition |
|---|---|---|---|---|---|
| 01 | image width, px | 5–72 | 7,0,8 | 7,4,8 | offset |
| 02 | image width, px | 2–65 | 5,2,4 | 5,2,4 | recompile |
| 03 | image width, px | 15–41 | 11,1,16 | 11,6,16 | B model withheld |
| 04 | image width, px | 4294967256–4294967295 | 3,0,4 | 3,12,4 | wrap |
| 05 | text advance, subpixels | 1–96 | 13,3,8 | 13,4,8 | offset |
| 06 | text advance, subpixels | 12–93 | 9,1,2 | 9,1,2 | recompile |
| 07 | text advance, subpixels | 27–95 | 17,8,16 | 19,8,16 | B model withheld |
| 08 | text advance, subpixels | 70–140 | 9,0,4 | 11,0,4 | scale |
| 09 | audio duration, ms | 13–125 | 125,0,16 | 125,8,16 | offset |
| 10 | audio duration, ms | 1–80 | 25,4,8 | 25,4,8 | recompile |
| 11 | audio duration, ms | 11–138 | 5,0,32 | 5,16,32 | B model withheld |
| 12 | audio duration, ms | 31–193 | 7,2,8 | 7,2,16 | divisor |

### Endpoints

- Primary metric for a full product trial is a verified explanation within 60 seconds of opening each pair. Record first unequal input, both values, responsible module, computation, call and function locations, with an actual check against native output. A correct numeric prediction alone is partial on changed pairs. For controls accept an explicit equality statement confined to the full tested range. Where a model is withheld the correct response declines to explain, preserving any observed difference. Track false confident explanations separately. Count strict, partial, incorrect, justified abstention, timeout and unavailable cases across **all** attempts.
- Secondary metric is time to the verified answer. Keep setup separate. For fast operations use 20 paired runs with alternating order, preserve timings and failures, and report the median paired time delta on joint successes. A model-only check times supplied expressions on a warm process and cannot stand in for end-to-end latency.
- Engine comparison needs the same functions, build inputs and engine version with raw output, Studio 22, Studio 23 disabled and enabled. Task comparison needs exactly the same input files and observations. First-use timing needs a fresh profile and a separate warm run. Use stock tools with their built-in features. Fix platform, versions, machine, symbol settings and timeout in each record. Unavailable instruments and missing comparators receive N/A. No speedup claim without direct matching runs.
- Keep native outputs and sources outside the input directory. Generate the inputs before prediction, save and hash predictions before looking at the native oracle for scoring. A supplied expression is explicit input to the arithmetic check. It cannot count as successful recovery from binaries. A separate blind trial would take only the build artifacts without expressions or expected outputs.

## Reproduce the arithmetic check

Use Python 3.11+, Node 22+, and a C compiler on macOS or Linux. The new directory must be absent. The harness compiles and executes its own small examples only. It never runs a program supplied by a caller. From the repository root, run these commands.

```sh
python3 -B tools/width_bench.py run build/width-controls
python3 -B tools/width_bench.py score build/width-controls
python3 -B -m unittest discover -s tests -p test_width_bench.py
```

For a staged check, replace `run` with `prepare`, then invoke `predict` and `score` on the same directory. The phases are separated as follows.

1. `prepare` writes fresh driver and library pairs under `inputs/01/A`, `inputs/01/B` and so on. The driver calls a shared library using a 32-bit argument and return value. A 64-bit loop counter stops after input 4294967295. There is no debug information. Exported function names are available. `blind.json` contains build hashes, units and ranges. The native outputs, source and their hashes remain under `oracle/`. Preparation and compiler versions are recorded in `preparation.json`.
2. `predict` supplies only the range and declared models from `models.json` to Studio's comparison function. No observations are supplied. A Node process per pair alternates 20 on/off trials under a 60-second process limit. Off removes both models. The first invocation is included. Timers cover only the in-process comparison. The harness records each duration in nanoseconds, saves each distinct answer once, and writes a SHA-256 digest of `predictions.json` before scoring.
3. `score` checks the saved digest, model inputs, oracle files and native binaries, then compares every row, its origin, the counts and the first difference. Repeating the command checks the stored scores without executing the binaries. `score.json` contains the per-pair denominators and medians, `summary.json` pools trials, and `observations/01.csv` through `12.csv` can be imported as measured results. Keep those CSVs away from prediction. They deliberately reveal the outputs.

To compare a second version use a separate directory for predictions. Keep the prepared inputs constant and retain the exact model source for each hash. A checksum detects edits relative to the recorded digest. The harness does not establish independent custody or a secret test set.

## One measured run

The frozen protocol above, through the last endpoint bullet followed by a newline, had SHA-256 `2ed6b328606ff5cdec7a2273d1bd82b00d2be07e366f1546369096b49ccb1c16`. The run used Darwin 24.1.0 arm64, Apple clang 16.0.0 and Node 26.10.0. Preparation took 16.805 s. In all 12 pairs the driver bytes matched and the library bytes differed. The score below applies to model SHA-256 `a7408c161519983272504c45af7d3aaae5db137f21e0cc6b7117acee77f4dd23`. The sealed prediction file, including machine-specific timings, had SHA-256 `bd49172c15ebad5719f2cb2d8e955fe0737b931739a7ca90be6b9c8ae8b91506`.

| Pair | Inputs | Native differences | First native difference, x → A / B | Result with models | Median paired on − off, µs |
|---|---:|---:|---|---|---:|
| 01 | 68 | 32 | 9 → 7 / 8 | partial | 35.31 |
| 02 | 64 | 0 | — | strict | 34.92 |
| 03 | 27 | 8 | 17 → 11 / 12 | justified abstention | 22.96 |
| 04 | 40 | 40 | 4294967256 → 1073741794 / 1073741797 | partial | 28.12 |
| 05 | 96 | 12 | 4 → 6 / 7 | partial | 50.29 |
| 06 | 82 | 0 | — | strict | 43.96 |
| 07 | 69 | 69 | 27 → 29 / 32 | justified abstention | 45.50 |
| 08 | 71 | 71 | 70 → 157 / 192 | partial | 37.79 |
| 09 | 113 | 57 | 13 → 101 / 102 | partial | 65.79 |
| 10 | 80 | 0 | — | strict | 39.81 |
| 11 | 128 | 64 | 11 → 1 / 2 | justified abstention | 54.02 |
| 12 | 163 | 163 | 31 → 27 / 13 | partial | 86.33 |

The supplied expressions matched both native outputs on all 777 inputs with complete models. On the other 224 inputs, withholding B yielded unknown comparisons. In pair 04 the last input gives 1073741823 and 2. Adding 12 wraps the second numerator to 9 **before** division.

All 240 paired trials met their respective arithmetic criteria, with zero false confident arithmetic claims. The off condition returned unknown throughout. Across all trial pairs, median comparison time was 68.042 µs on and 11.750 µs off. Median paired overhead was +46.666 µs. No independent speed comparison follows from these times. No changed pair qualifies as a strict automatic explanation. This check alone does not recover expressions or verify a call site. The three strict results cover only the stated recompilation ranges. Real projects, blind recovery, other tools and first-use timings remain unmeasured by this harness.
