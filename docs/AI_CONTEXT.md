# ReverseMaxxing · architecture in one page

**2.0.0 RC 1 · build 19** is a local workspace for learning how compiled programs work. The standalone demo and Reader need no model, account or private Studio runtime. Studio adds persistent libraries, static program views, an offline guide and optional AI. English and Russian are supported.

## Start with one workflow

Open [Pixel Lab](demo/index.html), set green to 131, check 158, compare with 132 and check 158 again. **First change** exposes the calculation that differed. In Studio choose **Museum tickets → admission → Compare C → Try inputs**. Read the original function alongside the reconstructed code. **Ask → Explain simply → Check all references** connects an explanation to file evidence. A match confirms a location. The interpretation still needs review.

## Follow the data

1. [AppKit](../port/main.swift) hosts WKWebView and starts a bundled Python service on loopback. The [native bridge](../port/bridge.js) handles menus, preferences, file dialogs and save requests. [Document writes](../port/documents.swift) check file identity and coordinate replacement. Use a disposable directory for [window checks](../port/window_checks.swift).
2. [The app shell](../port/independent/web/app.js) owns project, file and function selection. [Studio](../port/independent/web/studio.js) displays the listing, notes, saved layout and sample comparison. [The recent list](../port/independent/web/reading.js) holds up to 24 project positions per library.
3. [The service](../port/independent/service/app.py) accepts private requests from the shell. [The static worker](../port/independent/service/engine_worker.py) uses LIEF and Ghidra. [The client](../port/independent/service/engine.py) manages worker lifetime. Importing a program for analysis does not launch it.
4. [The owner’s 1.5 library core](../port/independent/service/core15.py) supplies the base schema, project records, settings and jobs. [Storage](../port/independent/service/storage.py) extends it. File contents use a digest. Project and file-record identifiers keep notes and chats separate even for identical bytes. The active library lives under `~/Library/Application Support/ReverseMaxxing Studio RC/`. [Copy and rollback](MIGRATION.md) preserve older libraries.
5. [Project exchange](../port/independent/service/project_io.py) handles the versioned formats. [Note review](../port/independent/service/note_exchange.py) previews changes and checks for conflicting edits before commit or undo. A whole-library copy is needed for conversations.
6. [The assistant](../port/guide.js) uses [local help](../port/independent/service/copilot.py), [file-level context](../port/program.py) and [request review](../port/independent/service/message_review.py). [Evidence checks](../port/independent/service/source_check.py) and [study sheets](../port/independent/service/study_sheet.py) use the current file and checked classroom assets. Preserve local-only defaults and never exercise providers with real credentials in tests.
7. [Reader](../portable/) is a Go loopback host and browser workspace. It shares [lessons](../shared/lessons/), [maps](../port/map-model.js) and course modules with the other editions. [The standalone generator](../tools/build-demo.mjs) builds a single-file demo. [The site builder](../tools/site.mjs) packages the landing page and demo.

## Make a change

Start with [contributor checks](../CONTRIBUTING.md). Edit the source and regenerate affected output. Review and list new public files in [the inventory](../tools/source-files.txt). Keep user profiles, native test homes, runtime kits, build products and raw logs out of it. The [edition guide](DOWNLOADS.md), [build recipe](BUILD.md), [privacy guide](../PRIVACY.md), [compatibility table](PARITY.md) and [component provenance](THIRD-PARTY.md) define the public boundaries.
