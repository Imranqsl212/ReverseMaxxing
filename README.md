# ReverseMaxxing

**At 9 px, two builds of the same thumbnail tool return 6 and 7 px. At 11 px, both return 8.**

[**Try the experiment locally**](docs/width/index.html) · [Verify with C](docs/width/VERIFY.md) · [**Install Studio 21**](#download-studio) · [Get Reader](#download-reader)

Open this preview’s `docs/width/index.html` in your browser. No install or upload required. Ghidra disassembled the programs and produced High P-code. **Studio 23** traced the arithmetic in that output. Your browser draws the thumbnails from recorded widths and checks the calculations as you move the slider.

[![The extra pixel in build B disappears when the input width changes from 9 to 11](assets/width-preview.gif)](docs/width/index.html)

English · [Русский](README.ru.md) · [简体中文](README.zh-CN.md) · [Español](README.es.md) · [Português](README.pt.md) · [日本語](README.ja.md)

[Compare your own builds and read the report format](docs/WIDTH.md)

## Where did the extra pixel come from?

In the [C example](docs/width/fixture.py), a command-line program asks `libsize.dylib` for an unsigned 32-bit width and prints it. In the recorded Mac builds the executable is byte-for-byte identical. Only the library changes.

1. At **9 px**, choose **Why?** to compare the steps. Both libraries multiply by 3. B adds 2 before dividing by 4. The integer quotients are `27 / 4 = 6` and `29 / 4 = 7`.
2. At **11 px**, the numerators still differ. Both `33 / 4` and `35 / 4` truncate to **8**. Open **Studio evidence** to follow the call at executable offset `0x3f58` through the import stub to the library. Select an instruction address to check the operation.
3. Switch to **A / A′**. Recompiling the same library source with `-O2` instead of `-O0` changes its bytes. All 248 outputs match over **8–255 px**. Inputs outside this interval remain unchecked.

<details>
<summary>Screenshot of the recorded example</summary>

![The input is 9 px. Build B adds one hatched column on the right.](docs/width/share.png)
</details>

[Recorded values and instructions](docs/width/observations.js) · [Independent verification](docs/width/VERIFY.md)

Check the [desktop report](docs/width/selected.json) against the [measurements](docs/width/observations.csv) from the repository root with Python 3.10 or newer. The offline script checks the two integer models against 496 measured values. It does not run or identify machine instructions.

```sh
python3 -IB tools/width_verify.py docs/width/selected.json --observations docs/width/observations.csv
```

**Where the method stops.** In [arithmetic test 03](docs/WIDTH_BENCH.md), the native programs returned 11 and 12 at input 17. With B’s expression deliberately withheld, the arithmetic checker reported “unknown” for all 27 inputs. This test checks the evaluation of supplied expressions. It cannot establish how often Studio recovers them from binaries.

To reproduce the thumbnail measurements on macOS or Linux with Python 3 and `cc`, run this from the preview root. It builds and runs only the included C example and creates a new `thumbnail-demo/` directory.

```sh
python3 docs/width/fixture.py
```

Expect 124 differences between A and B, the first at 9. A and A′ agree on all 248 inputs.

## Choose a workspace

ReverseMaxxing is a local reverse engineering workbench for PE, ELF and single-architecture Mach-O files.

| Workspace | Where it runs | What you can check |
| --- | --- | --- |
| [Width demo](docs/width/index.html) | Browser, offline, English or Russian | Recorded example, arithmetic and instruction listings |
| [Reader RC 2](#download-reader) | macOS, Windows and Linux on x64 or ARM64, with a desktop browser | Headers, sections, symbols, address notes and review replies |
| [Studio Next 21](#download-studio) | macOS 14+ on Apple Silicon, experimental Windows and Linux x64 | Disassembly, pseudocode, control flow and side-by-side review |
| Studio 24 development | Local source tree | Inspect recorded integer values and compare function listings |

**Studio 24 is a local development branch.** See the [implementation status](IMPLEMENTATION_STATUS.md), [architecture](ARCHITECTURE.md) and [measured results](BENCHMARKS.md). The installers below offer build 21. Its first launch downloads up to 900 MB and requires 5 GiB of free space. The browser experiment needs neither Studio nor Java.

[Data and privacy](#where-your-data-goes) · [Build from source](docs/BUILD.md) · [Contribute](CONTRIBUTING.md) · [Documentation](docs/README.md) · [Public main ZIP](https://github.com/Imranqsl212/ReverseMaxxing/archive/refs/heads/main.zip)

<details>
<summary>Compare the desktop editions</summary>

| Capability | Studio | Reader |
| --- | --- | --- |
| Inspect PE, ELF and single-architecture Mach-O | Local static analysis | Headers, sections and symbols |
| Navigate functions and calls | Recovered functions and call relationships | Symbols, user labels and imported maps |
| Read disassembly, P-code and decompiled pseudocode | Yes | — |
| Explore control flow, types and fields | Yes | — |
| Compare builds and export custom reports | Yes | — |
| Review paired evidence | Save decisions and import replies | Check file hashes and reply |
| Bookmark, rename and annotate addresses | Yes | Yes |
| Exchange project copies or review selected notes | Yes | Yes |
| Ask about selected code | Optional model after review | — |
| Work offline | Yes, after setup | Yes |

Studio uses Ghidra and LIEF. Generated pseudocode is an interpretation of machine code. Recovered names, types and calls may be incomplete. The original source comparison is available for matching bundled examples.
</details>

## Download Studio

**Studio Next · Build 21 · Pre-release** lets you compare builds side by side, inspect control flow, types and structures, and create [custom reports](docs/EXTENSIONS.md). Choose **Review** on a comparison row to capture both locations, your observation and your decision.

[![Download Studio Next for Windows x64 (ZIP)](assets/studio-next-windows-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-Studio-Next-windows-x86_64.zip) [![Download Studio Next for macOS Apple Silicon (ZIP)](assets/studio-next-macos-arm64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-Studio-Next-macos-arm64.zip) [![Download Studio Next for Linux x64 (tar.gz)](assets/studio-next-linux-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-Studio-Next-linux-x86_64.tar.gz)

[Release notes](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/studio-v2.0.0-next.21) · [SHA-256](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/SHA256SUMS.txt) · [Build 21 source](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-source.zip)

Verify the archive, extract it into a new folder and open the launcher. The [installer](tools/studio/build_next.py) combines [common](tools/studio/downloads.json) and [platform-specific dependencies](tools/studio/platforms.json), totaling about 734 MB for Windows, 749 MB for Linux and 887 MB for macOS. Allow 5 GiB free for setup. No developer tools are required. Local analysis works offline after setup. The installer retries interrupted downloads and resumes them when the server supports it.

- **Windows x64** · `ReverseMaxxing-Studio.exe` opens a local browser tab. This experimental build is unsigned and has not been run on Windows.
- **macOS 14+ · Apple Silicon** · `ReverseMaxxing Studio.app` opens a native window. The app is signed locally and has not been notarized by Apple.
- **Linux x64** · `./ReverseMaxxing-Studio` opens a local browser tab. The service ran on Debian 12 under x86-64 emulation. The Linux desktop remains unverified.

## Download Reader

**Reader 2.0.0 RC 2 · Build 21** is a release candidate without a verified publisher signature. Windows, Linux and Intel Mac builds are experimental. Choose the ZIP for your operating system and processor.

[![Download Reader for Windows x64 (ZIP)](assets/download-windows-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Windows-x64.zip) [![Download Reader for macOS Apple Silicon (ZIP)](assets/download-macos-arm64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Reader-macOS-arm64.zip) [![Download Reader for Linux x64 (ZIP)](assets/download-linux-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Linux-x64.zip)<br>
[![Download Reader for Windows ARM64 (ZIP)](assets/download-windows-arm64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Windows-arm64.zip) [![Download Reader for macOS Intel (ZIP)](assets/download-macos-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Reader-macOS-x64.zip) [![Download Reader for Linux ARM64 (ZIP)](assets/download-linux-arm64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Linux-arm64.zip)

[Release notes](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/v2.0.0-rc.2) · [SHA-256](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/SHA256SUMS) · [Verify the ZIP](docs/DOWNLOADS.md#verify-before-opening) · [Reader source](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Reader-source.zip) · [Offline site](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-site.zip)

Extract the ZIP to a new folder. On Windows, open `ReverseMaxxing.exe`. On macOS or Linux, run `./ReverseMaxxing` in that folder. Reader opens in your browser and runs locally.

> **[Review two builds offline](docs/REVIEWS.md).** In Studio, preview the JSON package before sharing it. A colleague can open it in Reader, check local file hashes and save a reply. Choose **Import feedback** in Studio to keep the reply alongside your original reasoning.

## Quick start

**Try the [interactive call map](https://imranqsl212.github.io/ReverseMaxxing/demo/index.html#en).** Select a function in the receipt example to see how it connects to its callers. Change the quantity from four to five. The map shows which part of the total changed. No installation or account is required. From a source ZIP, open `docs/demo/index.html` and select **Receipt map**.

**Build Reader from source (optional).** From the extracted source folder, use Go 1.26.4 and Python 3.12 or newer. The command builds the host twice, checks identical results, then tests a temporary session. Extract the resulting ZIP in `build/portable/` to a new folder.

| Host | Build and test | Start the extracted program |
| --- | --- | --- |
| macOS, Apple Silicon or Intel | `python3 portable/release_test.py` | `./ReverseMaxxing` |
| Linux, x64 or ARM64 | `python3 portable/release_test.py` | `./ReverseMaxxing` |
| Windows, x64 or ARM64 | `python portable/release_test.py` | `ReverseMaxxing.exe` |

Reader opens your installed browser on loopback. Keep Reader and Studio browser session URLs private. The [earlier RC 1 checks](https://github.com/Imranqsl212/ReverseMaxxing/actions/runs/50803924009/attempts/2) built and exercised the extracted program in a browser on all six targets. For RC 2, local checks covered Apple Silicon, Rosetta and Debian services. Windows archives were inspected without launching. Check [platform requirements](docs/PLATFORMS.md) and [package status](docs/DOWNLOADS.md) before installing.

**Studio Next.** Open the bundled **Museum tickets** example and select a function. Choose **Graph → CFG** to follow branches or **Info → Types** to inspect recovered types. [Source build instructions](docs/BUILD.md)

### Inspect a local file

1. In Reader, choose **Open…** and select a copy of your Reader executable. Inspect the format, architecture, sections and available symbols.
2. Select a section or address. Add a **Note** and a bookmark. Use **F2** to assign a project-local name. The original file stays unchanged.
3. Use **Export project** to save a working copy. To exchange annotations without file bytes, use **Save manifest**. [What each export contains](docs/PLATFORMS.md#exchange-notes-with-studio)

![Reader displaying a local Mach-O file, sections and address notes](assets/reader.png)

<details>
<summary><strong>Studio views · pseudocode, disassembly and original C</strong></summary>

[![Studio on macOS showing the function list, pseudocode, comparison with known C and disassembly of a bundled ELF](assets/studio.gif)](assets/studio.png)

| Decompiled function | Assembly listing |
| --- | --- |
| [![Pseudocode for admission](assets/pseudocode.png)](assets/pseudocode.png) | [![ASM view of child_fare](assets/disassembly.png)](assets/disassembly.png) |

### How can one more child make a visit cheaper?

In the bundled **Museum tickets** project, open `admission` and select **Compare C → Try inputs**. The recovered function calls `group_saving`. The original C makes the threshold easy to verify. Two adults and two children pay 900 cents. One more child triggers a 200-cent discount and the total falls to 850 cents.

![Studio comparing the original C and generated pseudocode for admission](assets/studio.png)

[More screenshots and guides](docs/README.md)
</details>

## Deep Analysis · source preview 22

Choose files or a folder, add the libraries you want to inspect, then start **Deep Analysis**. Open the loader catalog while the engine is working. Pause, reopen a project and continue from saved pages. **Questions → By action** can find candidate import sites from phrases such as *window size* in supported x86-64 ELF projects. Check each candidate against the instructions and the provider before relying on a path.

Try [CreasePrint](examples/creaseprint/README.md) with two small local libraries. See the [index and recovery guide](docs/deep-index.md), [Mac build inputs](docs/BUILD.md#studio-next-build-22-preview-on-apple-silicon) and [Russian walkthrough](docs/DEEP.ru.md). This source preview is separate from the build 21 packages below.

## Where your data goes

The demo works in a tab. Reader processes selected files on this computer. Studio starts in **Local only** mode. You can connect OpenAI, OpenAI-compatible endpoints or Anthropic. macOS also supports Ollama and Codex CLI. On Windows and Linux, API keys stay in memory for the current session. Review the content and destination before sending anything. Exported projects can contain original files. A project copy omits conversation history. [Privacy](PRIVACY.md) · [Migration](docs/MIGRATION.md)

<details>
<summary><strong>Architecture and measured performance</strong></summary>

```mermaid
flowchart TD
    Lessons["Shared lessons and call map"] --> Demo["Standalone HTML"]
    Lessons --> Reader["Reader in a browser"]
    Lessons --> Studio["Studio · native Mac window or browser"]
    Reader <-->|loopback| Go["Go file reader"]
    Reader <-->|v2 project JSON| Studio
    Studio <-->|loopback| Service["Python service"]
    Service --> Store["Local files and SQLite"]
    Service --> Engine["Local analysis engine"]
    Service -. "Optional, after review" .-> Model["Configured provider"]
```

In a synthetic chain of 10,000 functions, the median time to index the map was **15.30 ms**. Finding the full route took **1.04 ms**. These are 21 in-memory samples on one Apple M1 with Node.js 26.10.0, excluding rendering and file analysis. Run `node tools/benchmark.mjs` to compare. [Method and limits](docs/BENCHMARKS.md#call-map) · [Source map](docs/AI_CONTEXT.md)
</details>

<details>
<summary><strong>Sample programs · Pixel Lab, Playground and recorded compiler output</strong></summary>

[Pixel Lab](https://imranqsl212.github.io/ReverseMaxxing/demo/index.html) is a standalone example of tracing a value from C to LLVM IR. [Playground](docs/PLAYGROUND.md) adds six optional lessons and 18 exercises in Reader and Studio.

[![Pixel Lab checks gray 158, compares the original and grayscale image, then highlights the green term in LLVM IR](assets/pixel-lab.gif)](https://imranqsl212.github.io/ReverseMaxxing/#challenge)

[View a still](assets/pixel-lab.png) · [Watch the walkthrough](docs/site/media/walkthrough.mp4) · [Share the challenge](https://imranqsl212.github.io/ReverseMaxxing/#challenge)

### Why did two different colors produce the same gray?

1. In [Pixel Lab](https://imranqsl212.github.io/ReverseMaxxing/demo/index.html), select **Sky**. Set **Green** to **131** and enter **158**. Select **Check**.
2. Select **Compare**. Green becomes **132**. Enter **158** again. Select **Check**.
3. Choose **First change**. The green contribution rises from 786 to 792. Integer division turns both 1,581 and 1,587 into 158.

Different intermediate values can produce the same answer. Open **Original C** to follow [the function](shared/lessons/pixel.c), then switch to **Compiler** to inspect the recorded LLVM IR. Both results are calculated in the browser. Only the first input matches a [recorded C run](shared/lessons/evidence.json). [Try a second experiment](examples/README.md).

[Playground screenshot](assets/playground.png) · [Receipt map](assets/receipt-map.png)
</details>

## FAQ

**Can I open a binary in the online demo?** Use Reader or Studio for local files you own or have permission to inspect. The static web demo contains a sample program, a map viewer and Pixel Lab.

**Can I recover the original C?** Studio generates pseudocode. Exact source comparisons use the matching example files included with the project.

**Can I transfer a whole project?** Reader and Studio support v2 transfers up to 64 MiB of original files and 108 MiB of serialized JSON. Keep originals. [Recovery and older notes](docs/MIGRATION.md#recover-an-earlier-transfer)

## Contribute

[Project site](https://imranqsl212.github.io/ReverseMaxxing/) · [Project banner](assets/banner.png) · [Call map](https://imranqsl212.github.io/ReverseMaxxing/demo/index.html#en)

[Report a reproducible issue](https://github.com/Imranqsl212/ReverseMaxxing/issues/new/choose) or [pick a starter task](CONTRIBUTING.md#starter-issues). Include the edition, OS and a small public example. Keep personal projects and private reports out of public threads.

[Roadmap](ROADMAP.md) · [Contributing](CONTRIBUTING.md) · [Community guidelines](CODE_OF_CONDUCT.md) · [Support](SUPPORT.md) · [Private reporting](SECURITY.md) · [Changes](CHANGELOG.md)

Original code and teaching material © 2026 Imransql212 under the [MIT license](LICENSE). Inter, JetBrains Mono and other dependencies retain their own terms. [Credits](NOTICE.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)

<a href="LICENSE"><img alt="License — MIT" src="assets/license.png" height="25"></a> <a href="docs/PLATFORMS.md"><img alt="Reader — Go 1.26.4" src="assets/edition.png" height="25"></a> <a href="https://github.com/Imranqsl212/ReverseMaxxing/actions/workflows/portable.yml"><img alt="Reader build and browser tests" src="https://github.com/Imranqsl212/ReverseMaxxing/actions/workflows/portable.yml/badge.svg?branch=main"></a>
