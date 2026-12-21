# Choose a ReverseMaxxing edition

**2.0.0 RC 1 · build 19** is prepared for local evaluation. No public binaries are linked here. The source archive includes the [offline demo](demo/index.html), its [source and recordings](../shared/lessons/) and the [Reader builder](PLATFORMS.md).

## Try it now

[Try the demo online](https://imranqsl212.github.io/ReverseMaxxing/demo/index.html) or [download the main branch ZIP](https://github.com/Imranqsl212/ReverseMaxxing/archive/refs/heads/main.zip) and extract it. This GitHub snapshot changes with the branch. The checksum examples below apply to locally packaged artifacts. Open `docs/demo/index.html` in a browser. If you have the website package, open `ReverseMaxxing-site/index.html` and choose the demo. Keep the site folder together. The single demo file also works independently.

In Pixel Lab, choose **Sky** and enter **157**. Select **Check**. Open **Compare**, enter **158** and select **Check** again. Follow **First change**. To save your work, use **Save .md**. The demo needs no desktop installation, local server, account, Java, Python or model. It contains the two pixel filters and Receipt map. For persistent projects choose Reader or Studio.

## App packages

Choose by the OS and processor that will **run the app**. Never mix files from different ZIPs. Extract into a fresh folder and keep your previous working copy.

| Edition | Archive | Requirements and coverage |
| --- | --- | --- |
| Studio for Apple Silicon | `ReverseMaxxing-macOS-arm64.zip` | macOS 14+. Local evaluation only. Java, Python and Ghidra are bundled. [Distribution review](THIRD-PARTY.md) remains open. |
| Reader for Apple Silicon | `ReverseMaxxing-Reader-macOS-arm64.zip` | macOS 12+. Tested on Apple Silicon. |
| Reader for Intel Mac | `ReverseMaxxing-Reader-macOS-x64.zip` | macOS 12+. Experimental. Tested via Rosetta and on a hosted Intel runner. |
| Reader for Windows | `ReverseMaxxing-Windows-x64.zip` or `ReverseMaxxing-Windows-arm64.zip` | Windows 10 / Server 2016 or later. Experimental. Hosted tests on Windows Server 2025 x64 and Windows 11 ARM64. |
| Reader for Linux | `ReverseMaxxing-Linux-x64.zip` or `ReverseMaxxing-Linux-arm64.zip` | Kernel 3.2+ and a desktop with a browser. Experimental. Hosted tests on Ubuntu 24.04 x64 and ARM64. |

[Reader CI for the initial source revision](https://github.com/Imranqsl212/ReverseMaxxing/actions/runs/50781393602) covers repeat builds and browser automation on six runners. Consult the [latest runs](https://github.com/Imranqsl212/ReverseMaxxing/actions/workflows/portable.yml) when testing a different revision. Reader needs a current JavaScript browser. Its required OS may be newer than the minimum for the Go host. It uses a private loopback address for a single local session. Read the [edition matrix](../README.md#choose-a-workspace) before choosing. Only Studio provides local decompilation, conversation history and optional AI providers.

### Verify before opening

Check against the SHA-256 digest from a trusted source. A matching checksum verifies the bytes, while publisher identity requires a separate check. Keep platform protections enabled. If a download is blocked, use the standalone HTML lesson or build from the reviewed source.

| Platform | Example for the corresponding archive |
| --- | --- |
| macOS | `LC_ALL=C shasum -a 256 -c ReverseMaxxing-Reader-macOS-arm64.zip.sha256` |
| Windows PowerShell | `Get-FileHash .\ReverseMaxxing-Windows-x64.zip -Algorithm SHA256` and compare with the matching sidecar |
| Linux | `sha256sum -c ReverseMaxxing-Linux-x64.zip.sha256` |

For Studio, use `LC_ALL=C shasum -a 256 -c ReverseMaxxing-macOS-arm64.zip.sha256`. After extraction, check `codesign --verify --deep --strict ReverseMaxxing.app`. Studio and the Apple Silicon Reader have local ad hoc signatures. Windows, Linux and Intel Mac Reader builds are unsigned. No Developer ID signature or notarization is claimed.

### Open and quit

- **Reader** — launch `ReverseMaxxing.exe` on Windows or `./ReverseMaxxing` in a terminal in the extracted folder on Mac or Linux. If an extractor lost the executable bit, use `chmod u+x ReverseMaxxing`. Select **Choose file** to inspect a binary or **Explore the map** to open the sample. Save edited projects explicitly. See [Reader sessions, progress and recovery](PLATFORMS.md) for details.
- **Studio** — open `ReverseMaxxing.app`. Start with a new library or [copy an earlier one](MIGRATION.md). Choose **Museum tickets → admission → Compare C**. Save any edited documents, then use ⌘Q.
- **Contributors** — unpack `ReverseMaxxing-source.zip` for the full project or `ReverseMaxxing-Reader-source.zip` for the standalone Reader. See [building](BUILD.md), [tests](TESTING.md) and [release scope](RELEASE.md). The two Studio build kits are separate local inputs.

## По-русски

Откройте [демо](demo/index.html) из распакованной папки и переключите язык кнопкой **RU**. Для знакомства с приложением на Mac выберите в Studio пример с билетами. При переходе на новую версию сначала прочитайте [инструкцию по переносу и возврату](MIGRATION.md). Для Windows, Linux и Mac есть отдельный [Reader](PLATFORMS.md). В таблице выше указаны проверенные платформы и ограничения. Оставьте защиту системы включённой.

[Руководство на русском](README.ru.md) · [Приватность](../PRIVACY.md)
