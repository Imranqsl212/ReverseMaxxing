[![ReverseMaxxing — Change a pixel. Follow the code.](assets/banner.png)](https://imranqsl212.github.io/ReverseMaxxing/)

**ReverseMaxxing is an offline lab for learning how C becomes compiled code.** Change a pixel, predict the result, then trace it through the original C and the compiler’s instructions.

[**Try Pixel Lab →**](https://imranqsl212.github.io/ReverseMaxxing/demo/index.html) · [Download source](https://github.com/Imranqsl212/ReverseMaxxing/archive/refs/heads/main.zip) · [Build Reader](#quick-start) · [Documentation](docs/README.md)

<a href="LICENSE"><img alt="License — MIT" src="assets/license.png" height="25"></a> <a href="docs/PLATFORMS.md"><img alt="Reader — Go 1.26.4" src="assets/edition.png" height="25"></a> <a href="docs/DOWNLOADS.md#try-it-now"><img alt="Pixel Lab — Offline" src="assets/demo.png" height="25"></a>

English · [Русский](README.ru.md) · [简体中文](README.zh-CN.md) · [Español](README.es.md) · [Português](README.pt.md) · [日本語](README.ja.md)

[![Pixel Lab checks gray 158, compares the original and grayscale image, then highlights the green term in LLVM IR](assets/pixel-lab.gif)](https://imranqsl212.github.io/ReverseMaxxing/#challenge)

[View a still](assets/pixel-lab.png) · [Watch the walkthrough](docs/site/media/walkthrough.mp4) · [Share the challenge](https://imranqsl212.github.io/ReverseMaxxing/#challenge)

## Why did two different colors produce the same gray?

1. In [Pixel Lab](https://imranqsl212.github.io/ReverseMaxxing/demo/index.html), select **Sky**. Set **Green** to **131** and enter **158**. Select **Check**.
2. Select **Compare**. Green becomes **132**. Enter **158** again. Select **Check**.
3. Choose **First change**. The green contribution rises from 786 to 792. Integer division turns both 1,581 and 1,587 into 158.

Different intermediate values can produce the same answer. Open **Original C** to follow [the function](shared/lessons/pixel.c), then switch to **Compiler** to inspect the recorded LLVM IR. Both results are calculated in the browser. Only the first input matches a [recorded C run](shared/lessons/evidence.json). [Try a second experiment](examples/README.md).

## Quick start

**Browser.** [Run the demo](https://imranqsl212.github.io/ReverseMaxxing/demo/index.html) or extract the source ZIP and double-click `docs/demo/index.html`. No server, account, API key or file upload is required.

**Reader.** From the extracted source folder, use Go 1.26.4 and Python 3.12 or newer. The command builds the host twice, checks identical results, then tests a temporary session. Extract the resulting ZIP in `build/portable/` to a new folder.

| Host | Build and test | Start the extracted program |
| --- | --- | --- |
| macOS, Apple Silicon or Intel | `python3 portable/release_test.py` | `./ReverseMaxxing` |
| Linux, x64 or ARM64 | `python3 portable/release_test.py` | `./ReverseMaxxing` |
| Windows, x64 or ARM64 | `python portable/release_test.py` | `ReverseMaxxing.exe` |

Reader opens your installed browser on loopback. Keep its session URL private. The [first public Reader checks](https://github.com/Imranqsl212/ReverseMaxxing/actions/runs/50781393602) built and exercised the extracted program in a browser on all six targets. These hosted tests cover the example workflows on the listed runners. They do not cover every OS version or desktop configuration. Check [platform requirements](docs/PLATFORMS.md) and [package status](docs/DOWNLOADS.md) before installing.

**Studio** is a separate macOS 14+ Apple Silicon evaluation app. Building it requires [additional inputs](docs/BUILD.md). This source release includes no prebuilt desktop apps, Apple notarization or Studio runtime kits.

## Choose a workspace

| What you want to do | Browser demo | Reader | Studio |
| --- | :---: | :---: | :---: |
| Explore Pixel Lab and the interactive receipt map | Yes | Yes | Yes |
| Practice six lessons with 18 exercises and save progress | — | Yes | Yes |
| Inspect PE, ELF and single-architecture Mach-O files | — | Headers, sections, symbols | Local analysis and listings |
| Annotate addresses and exchange project copies | — | Yes | Yes |
| Compare matching teaching programs with recovered code | — | — | Yes |
| Ask a model about selected material | — | — | Optional |

[Playground](docs/PLAYGROUND.md) lets you change the inputs to a lesson and step through the branch that ran. [Receipt map](https://imranqsl212.github.io/ReverseMaxxing/demo/index.html#en) lets you follow a discount across function calls. Both work offline from the source archive in editions that include them.

<details>
<summary><strong>Gallery · explore the course, the call map and Studio</strong></summary>

| Playground | Receipt map |
| --- | --- |
| ![Branch selection and live inputs in Playground](assets/playground.png) | ![Interactive receipt call graph](assets/receipt-map.png) |

### How can one more child make a visit cheaper?

In Studio, open **Museum tickets**, select `admission` and choose **Compare C → Try inputs**. Two adults and two children pay 900 cents. Adding one child brings the total to 850 cents. Inspect `group_saving` to find the 200-cent discount.

![Studio showing a classroom program and the original C](assets/studio.png)

[More screenshots and guides](docs/README.md)
</details>

## Where your data goes

The demo works in a tab. Reader processes selected files on this computer. Studio starts in **Local only** mode. Optional connections include Ollama, OpenAI, OpenAI-compatible endpoints, Anthropic and a local Codex CLI installation. Review the content and destination before sending anything. Exported projects can contain original files. A project copy omits conversation history. [Privacy](PRIVACY.md) · [Migration](docs/MIGRATION.md)

<details>
<summary><strong>Architecture and measured performance</strong></summary>

```mermaid
flowchart TD
    Lessons["Shared lessons and call map"] --> Demo["Standalone HTML"]
    Lessons --> Reader["Reader in a browser"]
    Lessons --> Studio["Studio · AppKit and WebKit"]
    Reader <-->|loopback| Go["Go file reader"]
    Reader <-->|v2 project JSON| Studio
    Studio <-->|loopback| Service["Python service"]
    Service --> Store["Local files and SQLite"]
    Service --> Engine["Local analysis engine"]
    Service -. "Optional, after review" .-> Model["Configured provider"]
```

In a synthetic chain of 10,000 functions, the median time to index the map was **15.30 ms**. Finding the full route took **1.04 ms**. These are 21 in-memory samples on one Apple M1 with Node.js 26.10.0, excluding rendering and file analysis. Run `node tools/benchmark.mjs` to compare. [Method and limits](docs/BENCHMARKS.md#call-map) · [Source map](docs/AI_CONTEXT.md)
</details>

## FAQ

**Do I need a compiler?** The browser demo includes recorded examples. Reader builds with Go and Python. To check the C observations yourself, see [native tests](docs/TESTING.md).

**Can I import a whole project?** Reader and Studio support v2 transfers up to 64 MiB of original files and 108 MiB of serialized JSON. Keep originals. [Recovery and older notes](docs/MIGRATION.md#recover-an-earlier-transfer)

**Can I use my own files?** Start with the bundled lessons. Use Reader or Studio for files you own or have permission to inspect. Recovered names and inferred calls may be incomplete.

## Help shape the next lesson

[Report a reproducible issue](https://github.com/Imranqsl212/ReverseMaxxing/issues/new/choose) or [pick a starter task](CONTRIBUTING.md#starter-issues). A useful report includes the example, what you predicted and what you saw. Keep personal projects and private reports out of public threads.

[Roadmap](ROADMAP.md) · [Contributing](CONTRIBUTING.md) · [Community guidelines](CODE_OF_CONDUCT.md) · [Support](SUPPORT.md) · [Private reporting](SECURITY.md) · [Changes](CHANGELOG.md)

Original code and teaching material © 2026 Imransql212 under the [MIT license](LICENSE). Inter, JetBrains Mono and other dependencies retain their own terms. [Credits](NOTICE.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)
