# CreasePrint

A print preview asks a grid library for the height of a label. At column 11 the header shrinks from 24 to 18 in B. The folded label stays at 18. At column 27 only the ribbon shrinks. The preview library is byte-identical in A and B.

This MIT-licensed exercise adapts the repository’s Thumbnail build checks and the Folio layout controls. It ships C11 source and a fixed [answer table](answers.csv). See the [Russian Studio walkthrough](STUDIO_RU.md).

## Build on an Apple silicon Mac

Use macOS 14 or later, Apple’s command line tools and Python 3.10 or later. In this folder, choose fresh output names.

```sh
python3 -IB verify.py --source-only
python3 -IB build.py --out crease-run
python3 -IB verify.py --bundle crease-run --out crease-tables
```

The builder checks source digests, compiles each component locally and runs only its own newly linked probe. It confirms which libraries loaded by file identity. The separate verifier reads files without executing them. Keep `crease-run` for verification. Its sibling `crease-run.work` contains intermediate objects. The build commands are recorded in `commands.jsonl`.

| Build | Preview | Grid |
| --- | --- | --- |
| A | O0 | Tall rows start at 10 |
| Aprime | O2 | Same source at O2 |
| layout | Exact A file | Same A objects linked in reverse order |
| B | Exact A file | Only the boundary changes to 14 |

## Check the argument

Open only the two libraries under `crease-run/images/A` together in Studio. Import each other folder separately. In `libcreaseview.dylib` inspect `folded_height`. Under **Types & uses** enable **Show usage evidence** and expand **Check the first argument across modules**. Follow the call through the import stub to `row_height` in `libcreasegrid.dylib`.

At column 11 the caller passes `11 & 3 = 3`. In the library’s expression `x` now means 3. A local arm64 run showed `0x9 < x` in A and `0xd < x` in B. Both tests are false throughout the range 0–3. Compare the unmasked `header_height`, the wider mask in `ribbon_height` and the supplier-side mask in `grid_phase`.

| Input | Header A → B | Folded A → B | Ribbon A → B |
| ---: | ---: | ---: | ---: |
| 9 | 18 → 18 | 18 → 18 | 18 → 18 |
| 11 | 24 → 18 | 18 → 18 | 24 → 18 |
| 27 | 24 → 24 | 18 → 18 | 24 → 18 |

Each probe checks 32 inputs across six functions. Compare `differences.csv` with `replay/A/observed.csv` and `replay/B/observed.csv`. The manifest records image digests and function locations. Native observations cover only the tested inputs.

Optimization can hide evidence. In the same run, Aprime kept the calls from `header_height` and `mark_column`, but the High P-code lacked the argument. Leave the value path open in that case. A call link alone cannot establish which value crossed it.

## Portable arithmetic check

On another host with a C11 compiler, use a disposable source copy. This route exercises the calculations in one program. It does not test macOS dynamic linking.

```sh
cc -std=c11 -O0 rows.c grid.c view.c probe.c -o crease-a
./crease-a > a.csv
python3 -IB verify.py --transcript a.csv --variant A
cc -std=c11 -O0 -DCREASE_WIDE=1 rows.c grid.c view.c probe.c -o crease-b
./crease-b > b.csv
python3 -IB verify.py --transcript b.csv --variant B
```
