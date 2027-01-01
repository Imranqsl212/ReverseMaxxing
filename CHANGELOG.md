# Changes

# Studio 24 · рабочая ветка

- Добавлены проверка целочисленных значений и просмотр листингов рядом.
- Добавлена панель производительности локальной службы с историей замеров.
- Сравнение показывает кандидатов по именам и отдельно описывает байты,
  структуру и доступные наблюдения выполнения.
- Исправлена проверка файловых метаданных и добавлена проверка пробуждения очереди.
- Добавлены воспроизводимые учебные проверки и замеры SQLite.

Статус выпуска указан в [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md).

## [Studio Next · build 21](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/studio-v2.0.0-next.21)

- In this prerelease, [review two builds](docs/REVIEWS.md) side by side. Press R on a comparison row or Shift+R for another tab. Jump to the first differing line of text and record observations separately from your interpretation.
- Save a local review with references to both files. Recheck missing or outdated references before sharing. Preview JSON for Reader RC 2 or export offline HTML. [Report extensions](docs/EXTENSIONS.md) can offer the same preview. Adding excerpts requires separate consent.
- Import feedback into the original review. Studio keeps older and conflicting replies separate and skips exact duplicates.
- [Check a model citation](docs/AI_CONTEXT.md#check-a-model-suggestion) against the current function before adding an edited hypothesis to a note. Undo the addition in the same session. A matching line alone cannot verify a conclusion.
- Studio setup reports transfer and verification progress in the terminal, retries interrupted downloads and resumes when the server supports byte ranges. It checks the complete file before use. The Windows launcher remains experimental.

## [Reader 2.0.0 RC 2 · build 21](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/v2.0.0-rc.2)

- [Open a Studio review](docs/PLATFORMS.md#reply-to-a-studio-review) over your project. Inspect the references and optionally compare both file hashes locally. The original binaries are optional.
- Confirm, dispute or ask for evidence. Preview the reply before downloading the JSON to send back to the author. The reply includes the review ID, revision and ordered file hashes.
- [Choose a prerelease ZIP](docs/DOWNLOADS.md#app-packages) for macOS, Linux or Windows on x64 or ARM64. The Intel Mac check used Rosetta. Linux checks covered the service. Windows archives were inspected without launching.

## [Studio Next · build 20](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/studio-v2.0.0-next.20)

- [Download Studio build 20](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/studio-v2.0.0-next.20) for macOS on Apple Silicon, Windows x64 or Linux x86-64. Windows and Linux use a local browser tab. The launchers download and verify the runtime on first use. No developer tools are required for setup.
- Navigate basic blocks in **Graph → CFG** and inspect parameters, structures, field offsets and type provenance in **Info → Types**.
- [Compare two builds and create a report](docs/EXTENSIONS.md) with the JSON report SDK. Review optional type and branch context before sending a function question to a model.
- The Windows launcher is experimental. Linux service tests ran under x86-64 emulation. Reader stays on build 19.

## [Studio 2.0.0 RC 1 · build 19](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/studio-v2.0.0-rc.1)

- [Install Studio RC 1](docs/DOWNLOADS.md#previous-studio-rc-1-installer) on macOS 14+ with Apple Silicon and Apple Command Line Tools. The setup ZIP includes the native interface. The installer retrieves 55 pinned files directly from their providers, checks file sizes and SHA-256, and assembles a separate application on the Mac.

## [Reader 2.0.0 RC 1 · build 19](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/v2.0.0-rc.1)

- Download the six Reader ZIPs for Windows, Linux and macOS on x64 and ARM64 from GitHub Releases. [Check the archive](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.1/SHA256SUMS) before use.
- Open a file directly from the start screen in Reader and Studio. The call map is available alongside file selection in Reader.

## First public source edition

- Keep the last complete cache entry on Windows while a competing handle briefly blocks replacement. Check open and path-based file timestamps separately during library copies.
- Inspect binaries locally in Reader and use Studio on macOS for function analysis, assembly and pseudocode. The [sample map](https://imranqsl212.github.io/ReverseMaxxing/demo/index.html#en) previews navigation in a browser.
- Try a [shareable Pixel Lab question](https://imranqsl212.github.io/ReverseMaxxing/#challenge) and a recording of the same example.
- Follow the quick start in English, Russian, Simplified Chinese, Spanish, Portuguese or Japanese. The application interface supports English and Russian.
- Verify the standalone site, source archives and component inventories using [the release checklist](docs/RELEASE.md).

## 2.0.0 RC 1 · build 19 · Desktop evaluation

### Reliability fixes

- Reader keeps unsaved lessons editable when an oversized addition is refused. Undo and redo now distinguish adding a second file from clearing a title.
- Reader and Studio share a 108 MiB UTF-8 JSON limit for v2 transfers. Studio preserves integer metadata during export and reviews inline as well as keyed legacy notes.
- Map exports keep the complete import list. The Conditions lesson explains the branch that ran in both languages.

### Learn

- New offline Pixel Lab with two filters, recorded C results, a compiler snapshot, an editable input comparison and a Markdown report.
- Studio can place the original classroom C next to recovered pseudocode for a matching sample. The museum example demonstrates the discount boundary with editable ticket counts.
- Local explanations include checkable function and listing references. Verified locations can be saved as a separate study sheet.

### Keep working

- Studio uses the 1.5 project schema and extends it with a separate library, note review, export options and a bounded list of reading positions.
- Search saved notes and bookmarks across a project. Undo and redo saved edits in the current window with checks for conflicting writes.
- The desktop editor checks file identity and refuses unsafe replacement. Save As keeps the original intact. Existing libraries remain separate during a copy.
- Reader supports local course progress, project exchange and note review. [Platform coverage](docs/PLATFORMS.md) distinguishes packaged builds from host checks.

### Privacy and distribution

- New and migrated libraries start in local-only mode. Provider requests require review. The guide runs without a model.
- The source and Reader bundles have explicit inventories. Packaging includes component records, local checksums and offline checks. The Studio runtime is retained for separate review.
- Review [differences from 1.5](docs/COMPATIBILITY.md), [migration and rollback](docs/MIGRATION.md) and [release notes](docs/RELEASE.md) before switching.

## Earlier versions

The migration path covers compatible 1.5 and 1.6 libraries and the earlier 2.0 preview. These are source formats and local build identifiers. This file makes no claim that historical binaries were publicly distributed.
