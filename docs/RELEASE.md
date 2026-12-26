# ReverseMaxxing releases

## Studio 22 Preview · local source candidate

Open a file or an application folder in **Deep Analysis**. Add companion libraries before starting. The local index exposes the first catalog pages while background work continues. You can pause the queue, inspect a result, attach a note and resume later. Existing Reader documents keep their own size limits.

Try [CreasePrint](../examples/creaseprint/README.md) to follow an export through two libraries. **Questions → By action** searches imported names on supported x86-64 ELF images. Check the caller, the selected site and each possible supplier. A nearby name can lead to another question. A gap in a static path stays open.

This candidate uses a separate index profile for a different engine. [Keep your workspace and verify the profile](deep-index.md#preserve-the-original) before changing installations. The [Apple silicon build guide](BUILD.md#studio-next-build-22-preview-on-apple-silicon) lists the locked runtime inputs. The Windows and Linux packages below belong to build 21. Preview 22 has no public release here.

## Published prereleases

Both build 21 editions are prereleases. Keep your earlier installation and back up your library before switching. Choose the [package for your platform](DOWNLOADS.md) and verify the archive against the checksum list for that edition.

## Studio Next · build 21

[Release files and SHA-256](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/studio-v2.0.0-next.21) · [Download by platform](DOWNLOADS.md#studio-setup) · [Compare builds and extend reports](EXTENSIONS.md)

Three launchers cover macOS on Apple Silicon, Linux x86-64 and Windows x64. The Mac launcher opens a native window. Windows and Linux open the local service in an installed browser. The launchers verify the runtime downloads during setup. Keep the assembled runtime and private build inputs out of the release. See [packaging and checks](BUILD.md#studio-next-build-21).

[Review two builds](REVIEWS.md) side by side, separate observations from interpretations and check the references on each side. Preview a JSON for Reader or save offline HTML. The local notebook stores review history separately from legacy project exports. Keep the library to retain reviews and feedback. [Model suggestions](AI_CONTEXT.md#check-a-model-suggestion) require an explicit action to append a hypothesis to a note.

## Reader 2.0.0 RC 2 · build 21

[Reader releases and checksums](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/v2.0.0-rc.2) · [Open a review](PLATFORMS.md#reply-to-a-studio-review) · [Source for Reader](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Reader-source.zip)

Open a review JSON without installing Studio. If both files are available, compare their hashes with those in the review. Send a reply JSON to the author. Studio matches it to a review, revision and ordered pair of hashes. Earlier and conflicting replies remain visible. Reader does not independently validate the interpretation.

## Platform checks during development

Studio and Reader ran on Apple Silicon. The Intel Reader ran through Rosetta. Linux service checks used Debian 12 with ARM64 and emulated x64 for Reader and emulated x64 for Studio. Windows packages were checked without launching. For the current verification procedure see [tests](TESTING.md) and [Windows setup checks](BUILD.md#windows-x64-installation-and-restart-check).

## ReverseMaxxing 2.0.0 RC 1 · build 19

**[Archived Reader RC 1](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/v2.0.0-rc.1)** · [Installation](DOWNLOADS.md) · [Changes](../CHANGELOG.md) · [Русский отчёт](RELEASE_READINESS.ru.md)

ReverseMaxxing brings local binary inspection, function analysis and address notes into one project. [Download or build Reader](DOWNLOADS.md#app-packages) to inspect an executable, check the [Studio requirements](BUILD.md) for decompilation, or open the [sample call map](https://imranqsl212.github.io/ReverseMaxxing/demo/index.html#en).

### What changed

- **Studio for Mac** combines the project storage core from 1.5 with the Studio shell. The library picker can copy a closed earlier library. Existing copies keep independent conversation histories. Open **Museum tickets → admission → Compare C** to check the original source, use the ticket calculator, then try a local explanation.
- **Reader** provides an offline route for Windows, Linux, Apple Silicon and Intel Macs. Review a file, change an annotation, export, reopen and exchange notes with Studio. Reader uses an installed browser and local server. It has no decompiler or AI account.
- **Browser demo** contains the same Pixel Lab and receipt map, including a keyboard path. No server is required to try the HTML from disk. The [site](site/README.md) includes a [short video](site/media/walkthrough.mp4).
- **Privacy** starts with local help and no provider calls. Model actions require enablement and review. Each part of a file-wide review has its own confirmation. Use [a suitable export](../PRIVACY.md) to share only the work you intend to share.

### Before switching

Save documents and quit the older version. Keep both the earlier application and its data. Use the [migration procedure](MIGRATION.md) for chats. A standalone portable project includes file bytes. To go back, close RC 1 and select the original library in the earlier version. RC changes stay in their own copy.

[Compatibility](COMPATIBILITY.md) describes the retained and changed behavior. RC 1 is not a complete replacement for 1.5. A matching reference confirms the evidence location. Reconstructed code, inferred call paths and explanations can be incomplete.

## Distribution boundary

| Item | Scope |
| --- | --- |
| `ReverseMaxxing-source.zip` | Complete reviewed source list, public tests, site, lessons, Studio and Reader source. No private runtime or user libraries. |
| `ReverseMaxxing-Reader-source.zip` | Separate Reader tree, teaching material, tests, licenses and build instructions. |
| `ReverseMaxxing-site.zip` | Standalone site, demo, media and notices. Extract the entire folder. |
| Reader ZIPs | See [system requirements and observed test coverage](PLATFORMS.md). Experimental targets require a matching native session. |
| [Studio Next build 21](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/studio-v2.0.0-next.21) | Three launchers, [source archive](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-source.zip) and [checksums](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/SHA256SUMS.txt). Runtime components are fetched during setup. |
| [Archived Studio RC 1 setup for macOS arm64](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/studio-v2.0.0-rc.1) | Native Studio interface and [local assembly scripts](../tools/studio/README.md). Requires macOS 14+, Apple Silicon, Apple Command Line Tools and internet access for the initial downloads. |
| `ReverseMaxxing-macOS-arm64.zip` | Local Studio evaluation. Ad hoc signature, no notarization. Runtime notices and corresponding source remain under review. |
| `ReverseMaxxing-macOS-inputs.zip` and `ReverseMaxxing-editor-inputs.zip` | Separate offline build dependencies. Keep outside the public tree and end-user downloads. |

Use the [Reader RC 2 checksums](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/SHA256SUMS) for [all six Reader ZIPs](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/v2.0.0-rc.2). The Reader release also includes the [full source](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-source.zip), [Reader source](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Reader-source.zip) and [site](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-site.zip). These prereleases have no verified publisher signature. Inspect [credits](../NOTICE.md) and [the component record](THIRD-PARTY.md) before considering redistribution.

## Reproduce the source packages

Use Node.js 22+ and Python 3.12+ at the extracted source root. Choose a fresh output folder for each attempt.

```sh
python3 -IB tools/package_source.py --check
python3 -IB tools/package_source.py --output build/archives --tree build/github --reader-tree build/reader
python3 -IB tools/public_check.py --tree build/github --archive build/archives/ReverseMaxxing-source.zip
python3 -IB tools/public_check.py --reader --tree build/reader --archive build/archives/ReverseMaxxing-Reader-source.zip
node tools/site.mjs --out build/site
node tools/site.mjs --check build/site
python3 -IB tools/mac/sbom.py generate build/archives build/site --scope sources --output build/bom
python3 -IB tools/mac/sbom.py verify build/archives build/site --scope sources --output build/bom
```

1. Keep a copy of the source digest printed by `public_check.py`. Review [the explicit inventory](../tools/source-files.txt) and ensure there are no personal paths, archives, runtime kits or private evidence in the staged tree.
2. Extract the source archive into two clean folders. Run the [documented builds](BUILD.md) and [tests](TESTING.md) with the same inputs. Compare the resulting archives and file manifests. Distinguish a new build host from a repeat on the same host.
3. Verify checksums and signatures after extraction. Exercise the **exact** artifacts in fresh profiles. Include a save, cancel, external change, relaunch, failed write, recovery and rollback. Record skipped cases and host limitations.
4. Rebuild the affected artifacts after a change. Recompute the checksums and use the [SBOM instructions](THIRD-PARTY.md) with the matching sources. Each inventory describes the specified artifact, including the indicated exclusions.
5. Keep local logs, fixture data, provider mocks, experimental downloads and the Studio runtime review separate from source. Use the [five-minute walkthrough](LAUNCH.md) to check the browser demo.
