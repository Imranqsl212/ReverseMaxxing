[![ReverseMaxxing — A local reverse engineering workbench](assets/banner.png)](https://imranqsl212.github.io/ReverseMaxxing/)

**ReverseMaxxing is a local reverse engineering workbench for PE, ELF and Mach-O binaries.** Inspect functions in disassembly and decompiled pseudocode, follow calls and keep your notes attached to the addresses that matter.

[**Download Studio**](#download-studio) · [**Download Reader**](#download-reader) · [**Explore the call map →**](https://imranqsl212.github.io/ReverseMaxxing/demo/index.html#en) · [Download source](https://github.com/Imranqsl212/ReverseMaxxing/archive/refs/heads/main.zip) · [Documentation](docs/README.md)

<a href="LICENSE"><img alt="License — MIT" src="assets/license.png" height="25"></a> <a href="docs/PLATFORMS.md"><img alt="Reader — Go 1.26.4" src="assets/edition.png" height="25"></a> <a href="https://github.com/Imranqsl212/ReverseMaxxing/actions/workflows/portable.yml"><img alt="Reader build and browser tests" src="https://github.com/Imranqsl212/ReverseMaxxing/actions/workflows/portable.yml/badge.svg?branch=main"></a>

English · [Русский](README.ru.md) · [简体中文](README.zh-CN.md) · [Español](README.es.md) · [Português](README.pt.md) · [日本語](README.ja.md)

[![Studio on macOS showing the function list, pseudocode, comparison with known C and disassembly of a bundled ELF](assets/studio.gif)](assets/studio.png)

**Studio** disassembles and decompiles binaries. **Reader** inspects file structure and symbols and lets you annotate addresses. Both editions run locally on macOS, Windows and Linux. The browser demo opens a sample map without uploading a binary.

## Deep Analysis · source preview 22

Choose files or a folder, add the libraries you want to inspect, then start **Deep Analysis**. Open the loader catalog while the engine is working. Pause, reopen a project and continue from saved pages. **Questions → By action** can find candidate import sites from phrases such as *window size* in supported x86-64 ELF projects. Check each candidate against the instructions and the provider before relying on a path.

Try [CreasePrint](examples/creaseprint/README.md) with two small local libraries. See the [index and recovery guide](docs/deep-index.md), [Mac build inputs](docs/BUILD.md#studio-next-build-22-preview-on-apple-silicon) and [Russian walkthrough](docs/DEEP.ru.md). This source preview is separate from the build 21 packages below.

## Download Studio

**Studio Next · Build 21 · Pre-release** lets you compare builds side by side, inspect control flow, types and structures, and create [custom reports](docs/EXTENSIONS.md). Choose **Review** on a comparison row to capture both locations, your observation and your decision.

[![Download Studio Next for Windows x64 (ZIP)](assets/studio-next-windows-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-Studio-Next-windows-x86_64.zip) [![Download Studio Next for macOS Apple Silicon (ZIP)](assets/studio-next-macos-arm64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-Studio-Next-macos-arm64.zip) [![Download Studio Next for Linux x64 (tar.gz)](assets/studio-next-linux-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-Studio-Next-linux-x86_64.tar.gz)

[Release notes](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/studio-v2.0.0-next.21) · [SHA-256](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/SHA256SUMS.txt) · [Build 21 source](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-source.zip)

Extract the archive and open the launcher for your platform. First launch downloads and verifies up to 900 MB of dependencies. Allow 5 GiB of free space. No developer tools are required. Local analysis works offline after setup. The installer retries interrupted downloads and resumes them when the server supports it.

- **Windows x64** · `ReverseMaxxing-Studio.exe` opens a local browser tab. This experimental build is unsigned and has not been run on Windows.
- **macOS 14+ · Apple Silicon** · `ReverseMaxxing Studio.app` opens a native window. The app is signed locally and has not been notarized by Apple.
- **Linux x64** · `./ReverseMaxxing-Studio` opens a local browser tab. The service was tested on Debian 12 under x86-64 emulation.

## Download Reader

**Reader 2.0.0 RC 2 · Build 21** is a release candidate without a verified publisher signature. Choose the ZIP for your operating system and processor.

[![Download Reader for Windows x64 (ZIP)](assets/download-windows-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Windows-x64.zip) [![Download Reader for macOS Apple Silicon (ZIP)](assets/download-macos-arm64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Reader-macOS-arm64.zip) [![Download Reader for Linux x64 (ZIP)](assets/download-linux-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Linux-x64.zip)<br>
[![Download Reader for Windows ARM64 (ZIP)](assets/download-windows-arm64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Windows-arm64.zip) [![Download Reader for macOS Intel (ZIP)](assets/download-macos-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Reader-macOS-x64.zip) [![Download Reader for Linux ARM64 (ZIP)](assets/download-linux-arm64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Linux-arm64.zip)

[Release notes](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/v2.0.0-rc.2) · [SHA-256](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/SHA256SUMS) · [Verify the ZIP](docs/DOWNLOADS.md#verify-before-opening) · [Reader source](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Reader-source.zip) · [Offline site](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-site.zip)

Extract the ZIP to a new folder. On Windows, open `ReverseMaxxing.exe`. On macOS or Linux, run `./ReverseMaxxing` in that folder. Reader opens in your browser and runs locally.

> **[Review two builds offline](docs/REVIEWS.md).** In Studio, preview the JSON package before sharing it. A colleague can open it in Reader, check local file hashes and save a reply. Choose **Import feedback** in Studio to keep the reply alongside your original reasoning.

## Choose a workspace

A function name, a selected address and the reasoning behind a note belong together. ReverseMaxxing keeps that context in a project so you can close a file, resume a review and exchange selected findings.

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

## Quick start

**Try the [interactive call map](https://imranqsl212.github.io/ReverseMaxxing/demo/index.html#en).** Select a function in the receipt example to see how it connects to its callers. Change the quantity from four to five. The map shows which part of the total changed. No installation or account is required. From a source ZIP, open `docs/demo/index.html` and select **Receipt map**.

**Build Reader from source (optional).** From the extracted source folder, use Go 1.26.4 and Python 3.12 or newer. The command builds the host twice, checks identical results, then tests a temporary session. Extract the resulting ZIP in `build/portable/` to a new folder.

| Host | Build and test | Start the extracted program |
| --- | --- | --- |
| macOS, Apple Silicon or Intel | `python3 portable/release_test.py` | `./ReverseMaxxing` |
| Linux, x64 or ARM64 | `python3 portable/release_test.py` | `./ReverseMaxxing` |
| Windows, x64 or ARM64 | `python portable/release_test.py` | `ReverseMaxxing.exe` |

Reader opens your installed browser on loopback. Keep Reader and Studio browser session URLs private. The [release checks](https://github.com/Imranqsl212/ReverseMaxxing/actions/runs/50803924009/attempts/2) built and exercised the extracted program in a browser on all six targets. These hosted tests cover the example workflows on the listed runners. They do not cover every OS version or desktop configuration. Check [platform requirements](docs/PLATFORMS.md) and [package status](docs/DOWNLOADS.md) before installing.

**Studio Next.** Open the bundled **Museum tickets** example and select a function. Choose **Graph → CFG** to follow branches or **Info → Types** to inspect recovered types. [Source build instructions](docs/BUILD.md)

### Inspect a local file

1. In Reader, choose **Open…** and select a copy of your Reader executable. Inspect the format, architecture, sections and available symbols.
2. Select a section or address. Add a **Note** and a bookmark. Use **F2** to assign a project-local name. The original file stays unchanged.
3. Use **Export project** to save a working copy. To exchange annotations without file bytes, use **Save manifest**. [What each export contains](docs/PLATFORMS.md#exchange-notes-with-studio)

![Reader displaying a local Mach-O file, sections and address notes](assets/reader.png)

<details>
<summary><strong>Studio views · pseudocode, disassembly and original C</strong></summary>

| Decompiled function | Assembly listing |
| --- | --- |
| [![Pseudocode for admission](assets/pseudocode.png)](assets/pseudocode.png) | [![ASM view of child_fare](assets/disassembly.png)](assets/disassembly.png) |

### How can one more child make a visit cheaper?

In the bundled **Museum tickets** project, open `admission` and select **Compare C → Try inputs**. The recovered function calls `group_saving`. The original C makes the threshold easy to verify. Two adults and two children pay 900 cents. One more child triggers a 200-cent discount and the total falls to 850 cents.

![Studio comparing the original C and generated pseudocode for admission](assets/studio.png)

[More screenshots and guides](docs/README.md)
</details>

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

[Report a reproducible issue](https://github.com/Imranqsl212/ReverseMaxxing/issues/new/choose) or [pick a starter task](CONTRIBUTING.md#starter-issues). Include the edition, OS and a small public example. Keep personal projects and private reports out of public threads.

[Roadmap](ROADMAP.md) · [Contributing](CONTRIBUTING.md) · [Community guidelines](CODE_OF_CONDUCT.md) · [Support](SUPPORT.md) · [Private reporting](SECURITY.md) · [Changes](CHANGELOG.md)

Original code and teaching material © 2026 Imransql212 under the [MIT license](LICENSE). Inter, JetBrains Mono and other dependencies retain their own terms. [Credits](NOTICE.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)
