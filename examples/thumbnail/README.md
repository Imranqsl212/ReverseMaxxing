# Thumbnail width across builds

Why can the same editor return a different width? Follow `export_image` in the editor to `thumbnail_width` in the sizing library. A 10-pixel or 11-pixel source makes the difference visible. Floor division returns 2 in A. Half-up rounding returns 3 in B. The editor file is identical in both runs.

This small MIT-licensed C11 example has no project dependencies. All tests use local, predetermined inputs. The native builder requires macOS 14 or later on Apple silicon, Apple’s command line tools and Python 3.10 or later. The C sources and recorded-output verifier also work independently of the Mac builder.

## Build once

From this folder, choose a fresh output name with an existing parent directory. The builder also creates a sibling directory with the suffix `.work` for intermediate objects.

```sh
python3 -IB verify.py --source-only
python3 -IB test_verify.py -v
python3 -IB build.py --out thumbnail-run
python3 -IB verify.py --bundle thumbnail-run --out rebuilt-reports
```

The builder accepts only the included sources and fixed answer table. It compiles the libraries and a local probe, checks the dependency names and hashes, then launches only the probe created in that invocation. The probe confirms each expected file is loaded exactly once by device and inode before printing any values. If an attempt fails, keep the folder and choose a fresh output name for the next attempt.

The verifier reads bytes and records without running any bundle code. It checks every row, reconstructs the image identities, symbol addresses, comparisons and CSV files, then checks all file digests. The optional report destination must be new. Keep the original bundle for full verification.

## Explore the four builds

Import only the two files from `thumbnail-run/images/A` together in Studio. Open each other variant as a separate set. Start each analysis independently and keep the answer table, recorded outputs and correspondence data separate until the static results have been saved.

| Folder | Editor | Sizing | What to check |
| --- | --- | --- | --- |
| `A` | O0 | O0, floor | Follow the two cross-library calls |
| `Aprime` | O2 | O2, floor | Check whether the local helper still has its own body |
| `layout` | Exact A file | A objects, reversed order | Compare the moved functions at unchanged answers |
| `B` | Exact A file | O0, nearest | Locate the rounding change and follow it to the callers |

1. Open `libeditor.dylib` and locate `export_image`. Inspect the call into `libsizing.dylib`. Check the module identity at both ends before copying a reference.
2. Compare the providers’ `thumbnail_width` calculations. At width 9 both return 2. Width 10 tests the tie. At the largest 32-bit width B computes the quotient and remainder separately to avoid overflow.
3. Follow `preview_width` through `export_image`. Its border adds two pixels to nonzero results. Look for the local `add_border` symbol in each editor. A missing symbol alone leaves the compiler transformation unresolved.
4. Use `export_tiles` and `tile_columns` as a second path. Both count partial 64-pixel tiles the same way across the four variants.
5. Within the editor, follow the address passed from `inspect_frame` to `frame_span`. Check the two reads at offsets 0 and 4, the empty span and the null case. Treat observations about machine operations separately from source declarations.

## Read the evidence

Each successful probe supplies 36 widths for five scalar functions and nine frame cases for two functions, for 198 checks per variant. `answers.json` fixes the independent expected answers. The verifier also checks them with wide-integer arithmetic. The tests include both ends of the unsigned range, widths near tile boundaries, empty frames and reversed coordinates.

- `manifest.json` records module hashes, install names, links, relative virtual addresses, runner identities and the selected variant controls.
- `replay/<variant>/observed.txt` preserves the full transcript. `native.json` links scalar inputs and outputs to module digests and addresses. Frame rows describe field values and null separately, without recording temporary pointer addresses.
- `summary.csv` and `differences.csv` give counts and direct evidence paths. Check the linked sizing digest as well as the editor digest when interpreting caller results.
- `comparisons/A-B/thumbnail_width.json` and its siblings are paired observations for a separate offline evaluation. Each scalar case uses decimal strings. Keep this evidence outside the static analysis input.
- `commands.jsonl` records the commands, durations, exit codes and output digests. `$WORK` stands for the sibling object directory. `versions.json` identifies the tools. `SHA256SUMS` checks the completed run.

Matching test rows cover the recorded inputs only. An observed difference in the calling editor can come entirely from its linked provider. Address movement or a changed digest alone cannot establish a behavioral change.

## Source-only route

On a system with a C11 compiler and Python, build two standalone programs in a disposable copy of this folder. These commands test the arithmetic independently of dynamic linking and the Studio import route. Use fresh output names.

```sh
cc -std=c11 -O0 sizing.c tiles.c editor.c probe.c -o probe-a
./probe-a > a.txt
python3 -IB verify.py --transcript a.txt --variant A
cc -std=c11 -O0 -DROUND_NEAREST=1 sizing.c tiles.c editor.c probe.c -o probe-b
./probe-b > b.txt
python3 -IB verify.py --transcript b.txt --variant B
```

For a Visual Studio developer command prompt use the C11 compiler and ordinary command redirection.

```bat
cl /nologo /std:c11 /Od sizing.c tiles.c editor.c probe.c /Fe:probe-a.exe
probe-a.exe > a.txt
py -3 -IB verify.py --transcript a.txt --variant A
cl /nologo /std:c11 /Od /DROUND_NEAREST=1 sizing.c tiles.c editor.c probe.c /Fe:probe-b.exe
probe-b.exe > b.txt
py -3 -IB verify.py --transcript b.txt --variant B
```

The source-only route checks each transcript against the same table. It makes no claim about native library loading on a different platform.
