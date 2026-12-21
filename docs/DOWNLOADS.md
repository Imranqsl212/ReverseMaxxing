# Choose a ReverseMaxxing edition

**[Reader 2.0.0 RC 1 · build 19](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/v2.0.0-rc.1)** is available for macOS, Windows and Linux. Download the ZIP for the computer that will run Reader. The file you inspect can target another operating system or processor.

## App packages

| Platform | x64 | ARM64 |
| --- | --- | --- |
| macOS 12+ | [Intel Mac](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.1/ReverseMaxxing-Reader-macOS-x64.zip) | [Apple Silicon](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.1/ReverseMaxxing-Reader-macOS-arm64.zip) |
| Windows 10 or later | [Intel or AMD](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.1/ReverseMaxxing-Windows-x64.zip) | [Windows on Arm](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.1/ReverseMaxxing-Windows-arm64.zip) |
| Desktop Linux | [Intel or AMD](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.1/ReverseMaxxing-Linux-x64.zip) | [Linux on Arm](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.1/ReverseMaxxing-Linux-arm64.zip) |

Reader needs an installed desktop browser. Windows, Linux and Intel Mac builds are experimental. [Native build and browser checks](https://github.com/Imranqsl212/ReverseMaxxing/actions/runs/50803924009/attempts/2) passed for all six platforms, including a retry on Intel Mac. See [requirements and setup](PLATFORMS.md). Check the archive before extracting it into a fresh folder. Keep any existing projects and applications.

**Studio for macOS 14+ on Apple Silicon** provides disassembly and decompilation. Its [source and build instructions](BUILD.md) are available. The application and its dependency kits remain local pending [component review](THIRD-PARTY.md#review-before-external-distribution).

## Try it now

[Explore the interactive call map](https://imranqsl212.github.io/ReverseMaxxing/demo/index.html#en) without installing an application. For an offline demo, extract [the source ZIP](https://github.com/Imranqsl212/ReverseMaxxing/archive/refs/heads/main.zip) and open [docs/demo/index.html](demo/index.html). The browser demo does not inspect executable files.

## Verify before opening

Download [SHA256SUMS](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.1/SHA256SUMS) or the matching `.zip.sha256` file from the [release](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/v2.0.0-rc.1) into the same folder as the ZIP. Compare the SHA-256 digest with the entry for your exact ZIP. A matching checksum verifies the bytes, while publisher identity requires a separate check. Keep platform protections enabled. If a download is blocked, use the standalone HTML lesson or build from the reviewed source.

| Platform | Example for the corresponding archive |
| --- | --- |
| macOS | `LC_ALL=C shasum -a 256 -c ReverseMaxxing-Reader-macOS-arm64.zip.sha256` |
| Windows PowerShell | `Get-FileHash .\ReverseMaxxing-Windows-x64.zip -Algorithm SHA256` and compare with the matching sidecar |
| Linux | `sha256sum -c ReverseMaxxing-Linux-x64.zip.sha256` |

For Studio, use `LC_ALL=C shasum -a 256 -c ReverseMaxxing-macOS-arm64.zip.sha256`. After extraction, check `codesign --verify --deep --strict ReverseMaxxing.app`. Studio and the Apple Silicon Reader have local ad hoc signatures. Windows, Linux and Intel Mac Reader builds are unsigned. No Developer ID signature or notarization is claimed.

## Open and quit

- **Reader** — launch `ReverseMaxxing.exe` on Windows or `./ReverseMaxxing` in a terminal in the extracted folder on Mac or Linux. If an extractor lost the executable bit, use `chmod u+x ReverseMaxxing`. Select **Choose file** to inspect a binary or **Explore the map** to open the sample. Save edited projects explicitly. See [Reader sessions, progress and recovery](PLATFORMS.md) for details.
- **Studio** — open `ReverseMaxxing.app`. Start with a new library or [copy an earlier one](MIGRATION.md). Choose **Museum tickets → admission → Compare C**. Save any edited documents, then use ⌘Q.
- **Contributors** — unpack `ReverseMaxxing-source.zip` for the full project or `ReverseMaxxing-Reader-source.zip` for the standalone Reader. See [building](BUILD.md), [tests](TESTING.md) and [release scope](RELEASE.md). The two Studio build kits are separate local inputs.

## По-русски

Скачайте [Reader для вашей системы](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/v2.0.0-rc.1) и проверьте [контрольную сумму](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.1/SHA256SUMS). Распакуйте ZIP в новую папку. В Windows запустите `ReverseMaxxing.exe`, в macOS и Linux — `./ReverseMaxxing` из этой папки. Для работы без установки откройте [демо](demo/index.html) из распакованной папки и переключите язык кнопкой **RU**. Для знакомства с приложением на Mac выберите в Studio пример с билетами. При переходе на новую версию сначала прочитайте [инструкцию по переносу и возврату](MIGRATION.md). Для Windows, Linux и Mac есть отдельный [Reader](PLATFORMS.md). В таблице выше указаны проверенные платформы и ограничения. Оставьте защиту системы включённой.

[Руководство на русском](README.ru.md) · [Приватность](../PRIVACY.md)
