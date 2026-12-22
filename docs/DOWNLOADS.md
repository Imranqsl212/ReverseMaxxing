# Choose a ReverseMaxxing edition

**[Studio Next · build 21](#studio-setup)** offers local disassembly, pseudocode, control-flow graphs, type information and build comparisons on macOS, Windows and Linux.

**[Reader 2.0.0 RC 2 · build 21](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/v2.0.0-rc.2)** is available for macOS, Windows and Linux. Download the ZIP for the computer that will run Reader. The file you inspect can target another operating system or processor.

Both editions are prereleases. To [review two builds offline](REVIEWS.md), create a review in Studio, open its JSON in Reader and send the downloaded reply back to the author.

## App packages

[Reader checksums](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/SHA256SUMS) · [Reader source](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Reader-source.zip) · [Full project source](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-source.zip) · [Offline site](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-site.zip)

| Platform | x64 | ARM64 |
| --- | --- | --- |
| macOS 12+ | [Intel Mac](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Reader-macOS-x64.zip) | [Apple Silicon](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Reader-macOS-arm64.zip) |
| Windows 10 or later | [Intel or AMD](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Windows-x64.zip) | [Windows on Arm](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Windows-arm64.zip) |
| Desktop Linux | [Intel or AMD](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Linux-x64.zip) | [Linux on Arm](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Linux-arm64.zip) |

Reader needs an installed desktop browser. Windows, Linux and Intel Mac builds are experimental. Local development checks covered Apple Silicon, the Intel build via Rosetta, and the service on Debian 12 on ARM64 and emulated x64. Windows archives were inspected without launching. The [earlier six-platform CI run](https://github.com/Imranqsl212/ReverseMaxxing/actions/runs/50803924009/attempts/2), including a retry on Intel Mac, covers RC 1 only. See [requirements and setup](PLATFORMS.md). Check the archive before extracting it into a fresh folder. Keep any existing projects and applications.

## Studio setup

[Studio Next · build 21](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/studio-v2.0.0-next.21) · [SHA-256](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/SHA256SUMS.txt) · [Source ZIP](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-source.zip)

| Download | Open after extraction | Development checks |
| --- | --- | --- |
| [macOS 14+ · Apple Silicon](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-Studio-Next-macos-arm64.zip) | `ReverseMaxxing Studio.app` | Native window tested. Local signature, no Apple notarization. |
| [Windows x64](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-Studio-Next-windows-x86_64.zip) | `ReverseMaxxing-Studio.exe` | Experimental and unsigned. Native Windows launch unverified. |
| [Linux x86-64](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-Studio-Next-linux-x86_64.tar.gz) | `./ReverseMaxxing-Studio` | Service and analysis tested on Debian 12 under x86-64 emulation. Desktop unverified. |

Check the archive against the release checksums before opening it. Extract into a fresh directory. Allow 5 GiB of free space. During the first launch, keep the launcher running while it downloads and verifies up to 900 MB of runtime files. No developer tools are needed for setup. Subsequent launches use the installed copy and local analysis works offline. Keep existing applications and libraries.

Windows and Linux open a local tab in the default browser. Keep the private session link to yourself. On Linux install a browser with `xdg-open` available for automatic launch. The macOS version opens its own window. See [the Russian guide](STUDIO-NEXT.md) and [the SDK](EXTENSIONS.md).

### Previous Studio RC 1 installer

[Download Studio setup for macOS (ZIP)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-rc.1/ReverseMaxxing-Studio-macOS-arm64-Setup.zip) · [Installation instructions and checksums](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/studio-v2.0.0-rc.1)

Studio requires **macOS 14 or later, Apple Silicon and Apple Command Line Tools**. Check the setup ZIP before extracting it to a new folder. In Terminal, run `bash Install.command` inside the extracted directory. Allow 5 GiB of free space and about 887 MB for downloads. Open `~/Applications/ReverseMaxxing Studio 2.0.0 RC 1/ReverseMaxxing.app` after setup. See the [installation guide](../tools/studio/README.md) for verification and offline reuse. During installation, setup downloads dependencies once from their providers and assembles the app on your Mac. You can work offline after installation.

Apple has not notarized this release. Keep existing applications and project libraries in place. The two maintainer kits stay out of the setup ZIP pending [component review](THIRD-PARTY.md#review-before-external-distribution). See [building from source](BUILD.md) for that separate workflow.

## Try it now

[Explore the interactive call map](https://imranqsl212.github.io/ReverseMaxxing/demo/index.html#en) without installing an application. For an offline demo, extract [the site ZIP](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-site.zip) and open `demo/index.html` inside it. The browser demo does not inspect executable files.

## Verify before opening

**Reader.** Download [SHA256SUMS](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/SHA256SUMS) or the matching `.zip.sha256` file from the [release](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/v2.0.0-rc.2) into the same folder as the ZIP. Compare the SHA-256 digest with the entry for your exact ZIP. A matching checksum verifies the bytes, while publisher identity requires a separate check. Keep platform protections enabled. If a download is blocked, use the standalone HTML lesson or build from the reviewed source.

| Platform | Example for the corresponding archive |
| --- | --- |
| macOS | `LC_ALL=C shasum -a 256 -c ReverseMaxxing-Reader-macOS-arm64.zip.sha256` |
| Windows PowerShell | `Get-FileHash .\ReverseMaxxing-Windows-x64.zip -Algorithm SHA256` and compare with the matching sidecar |
| Linux | `sha256sum -c ReverseMaxxing-Linux-x64.zip.sha256` |

**Studio Next.** Calculate the digest with `shasum -a 256 ReverseMaxxing-Studio-Next-macos-arm64.zip`, `Get-FileHash .\ReverseMaxxing-Studio-Next-windows-x86_64.zip -Algorithm SHA256` or `sha256sum ReverseMaxxing-Studio-Next-linux-x86_64.tar.gz`. Compare it with the matching line in the [Studio Next checksums](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/SHA256SUMS.txt).

**Previous Studio RC 1.** Compare the output of `shasum -a 256 ReverseMaxxing-Studio-macOS-arm64-Setup.zip` with the checksum on the [Studio release page](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/studio-v2.0.0-rc.1). Once setup finishes, check `codesign --verify --deep --strict ReverseMaxxing.app` from the folder containing the assembled application. Local signatures do not verify publisher identity. The Apple Silicon Reader has an ad hoc signature. Windows, Linux and Intel Mac Reader builds are unsigned.

## Open and quit

- **Reader** — launch `ReverseMaxxing.exe` on Windows or `./ReverseMaxxing` in a terminal in the extracted folder on Mac or Linux. If an extractor lost the executable bit, use `chmod u+x ReverseMaxxing`. Select **Choose file** to inspect a binary or **Explore the map** to open the sample. Save edited projects explicitly. See [Reader sessions, progress and recovery](PLATFORMS.md) for details.
- **Studio Next** — use the [launcher for your platform](#studio-setup). Choose **Museum tickets → admission → Graph → CFG**. Save your edits, then use **Quit Studio** on Windows or Linux, or ⌘Q on the Mac. For Mac libraries see [migration](MIGRATION.md).
- **Contributors** — unpack `ReverseMaxxing-source.zip` for the full project or `ReverseMaxxing-Reader-source.zip` for the standalone Reader. See [building](BUILD.md), [tests](TESTING.md) and [release scope](RELEASE.md). The two Studio build kits are separate local inputs.

## По-русски

Обе версии предварительные. Для [обмена разборами](REVIEWS.md#разбор-двух-сборок) автору нужна Studio Next, сборка 21, а рецензенту — Reader RC 2. На Windows проверили только архивы, на Linux — службу, Reader для Intel Mac запускали через Rosetta.

[Скачайте Studio Next для вашей платформы](#studio-setup), сверьте [SHA-256](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/SHA256SUMS.txt) и распакуйте архив в новую папку. Откройте приложение или исполняемый файл из таблицы. На первом запуске понадобится до 900 МБ трафика и около 5 ГиБ свободного места. Для установки инструменты разработчика не требуются. После установки можно работать без сети. В Windows и Linux завершайте сеанс кнопкой **Закрыть Studio**. [Руководство по сборке 21](STUDIO-NEXT.md).

Скачайте [Reader для вашей системы](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/v2.0.0-rc.2) и проверьте [контрольную сумму](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/SHA256SUMS). Распакуйте ZIP в новую папку. В Windows запустите `ReverseMaxxing.exe`, в macOS и Linux — `./ReverseMaxxing` из этой папки. Чтобы попробовать демо без установки, распакуйте [архив сайта](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-site.zip), откройте `demo/index.html` и переключите язык кнопкой **RU**. Для знакомства с приложением на Mac выберите в Studio пример с билетами. При переходе на новую версию сначала прочитайте [инструкцию по переносу и возврату](MIGRATION.md). Для Windows, Linux и Mac есть отдельный [Reader](PLATFORMS.md). В таблице выше указаны проверенные платформы и ограничения. Оставьте защиту системы включённой.

[Руководство на русском](README.ru.md) · [Приватность](../PRIVACY.md)
