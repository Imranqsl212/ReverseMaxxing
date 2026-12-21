# Local measurements

MacBook Air, Apple M1, 8 GiB, macOS 15.1.1. Results describe this development machine during RC 1 integration. Build jobs and system caches affected timings. Each test creates its own temporary profile. All durations include automation overhead where indicated.

## How quickly can I check one result?

Three fresh launches from an extracted arm64 Studio ZIP in a folder with spaces and Cyrillic characters. The WebKit check enters a prediction in **Pixel Lab**, compares it with the recorded sample and saves the lesson in Markdown. Times start when the native process launches, excluding extraction. The test waits for visible UI states and records screenshots. No AI model starts.

| Visible checkpoint | First launch | Next two launches | Median |
| --- | ---: | ---: | ---: |
| Start screen | 3.35 s | 3.45 s, 3.59 s | 3.45 s |
| Confirmed prediction and source line | 4.48 s | 4.54 s, 4.69 s | 4.54 s |
| Report saved | 4.99 s | 5.04 s, 5.19 s | 5.04 s |

The largest observed native host RSS during those lesson runs was 95,552 KiB. The Python service, WebKit processes and Java worker have separate memory footprints. These timings do not estimate how long a person takes to learn the interface. The first launch used a fresh application profile with normal OS file caches.

## Large project list

The full source package includes `port/check_performance.py`. It creates 800 synthetic projects. Each has a Unicode name and a saved layout with 1,250 repetitions of a study note. It checks the selected layout after reading the list. Three separate processes per variant each read the list six times. The table shows the median first read, the median of the five-read medians, and the largest sampled service RSS during the list and detail requests.

| Tested build and list representation | Normalized UTF-8 bytes | First read | Warm read | Peak service RSS |
| --- | ---: | ---: | ---: | ---: |
| Earlier baseline, full saved layouts | 13,147,091 | 123.33 ms | 118.59 ms | 243,632 KiB |
| RC 1 integration, summaries only | 105,491 | 17.80 ms | 16.98 ms | 89,648 KiB |

The native window now asks for summaries and opens the full layout when needed. The older full response remains available. The byte count uses compact JSON re-encoding. RSS is sampled approximately every 60 ms, so brief peaks can be missed. The separate editor startup check reached the home screen in a median of 2.85 seconds on the baseline and 3.23 seconds in the extracted RC. The smaller response helps library reads. We did not observe a consistent startup speedup.

Run from the full source root on Apple Silicon with Python 3.12+ and an evaluation bundle. Use a separate shell variable for an earlier build if comparing different hosts.

```sh
APP="$PWD/build/local/ReverseMaxxing.app"
python3 -B port/check_performance.py "$APP" --classic --native --trials 3
python3 -B port/check_performance.py "$APP" --native --first-use --trials 3
```

## Call map

The following local measurement uses the same JavaScript model as the app and the offline viewer. Run `node tools/benchmark.mjs` with Node.js 22 or later from the repository root.

The input is a deterministic chain of 10,000 functions and 9,999 directed calls. The first node is the entry. The last is the destination. Both operations have three warm-up runs and 21 timed runs. The median is the eleventh ordered observation. P95 is the twentieth.

| Operation | Median | P95 |
| --- | ---: | ---: |
| Validate and index the in-memory graph, compute incoming edges and connected groups | 15.30 ms | 18.65 ms |
| Find and reconstruct the path across all 10,000 functions | 1.04 ms | 1.48 ms |

Under concurrent build load, a separate 21-sample run measured 75.45 ms median and 317.25 ms P95 for indexing, and 4.50 ms median and 5.41 ms P95 for routing.

Recorded locally on Apple M1, macOS arm64, Node.js 26.10.0. Background work, graph topology, JavaScript engine and CPU affect the results. File import, Ghidra, browser layout, disk I/O and AI requests are outside the timer. No competitor measurements were made.

## Correctness check

`node --test tools/map.test.mjs` compares all 240 selectable combinations of 1–12 items and prices from 25¢ through 500¢ in 25¢ increments to the [C implementation](../port/receipt.c). The executable comparison runs where a Unix C compiler is available. Separate JavaScript assertions check values at the thresholds.

| Quantity at 225¢ | Items | Discount | Shipping | Packing | Total |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 3 | 675¢ | 0¢ | 45¢ | 9¢ | 729¢ |
| 4 | 900¢ | 100¢ | 45¢ | 12¢ | 857¢ |
| 5 | 1125¢ | 100¢ | 0¢ | 15¢ | 1040¢ |
