# ReverseMaxxing · architecture in one page

**ReverseMaxxing Studio Next** is a local reverse engineering workbench. Studio combines binary analysis, assembly, pseudocode, projects and optional AI. The [native Mac host and browser hosts](STUDIO-NEXT.md) have different setup and provider requirements. Reader opens local binaries and project copies on macOS, Windows and Linux. The static demo is a separate browser preview. English and Russian are supported.

## Start with one workflow

In Reader, open a copy of a local executable, add an address note and save a manifest. In Studio, use the matching file to review the annotation. See [project exchange](MIGRATION.md#move-one-project-or-review-notes) for matching rules.

## Follow the data

1. [AppKit](../port/main.swift) hosts WKWebView and starts a bundled Python service on loopback. The [native bridge](../port/bridge.js) handles menus, preferences, file dialogs and save requests. [Document writes](../port/documents.swift) check file identity and coordinate replacement. Use a disposable directory for [window checks](../port/window_checks.swift).
2. [The app shell](../port/independent/web/app.js) owns project, file and function selection. [Studio](../port/independent/web/studio.js) displays the listing, notes, saved layout and sample comparison. [The recent list](../port/independent/web/reading.js) holds up to 24 project positions per library.
3. [The service](../port/independent/service/app.py) accepts private requests from the shell. [The static worker](../port/independent/service/engine_worker.py) uses LIEF and Ghidra. [The client](../port/independent/service/engine.py) manages worker lifetime. Importing a program for analysis does not launch it.
4. [The owner’s 1.5 library core](../port/independent/service/core15.py) supplies the base schema, project records, settings and jobs. [Storage](../port/independent/service/storage.py) extends it. File contents use a digest. Project and file-record identifiers keep notes and chats separate even for identical bytes. The active library lives under `~/Library/Application Support/ReverseMaxxing Studio RC/`. [Copy and rollback](MIGRATION.md) preserve older libraries.
5. [Project exchange](../port/independent/service/project_io.py) handles the versioned formats. [Note review](../port/independent/service/note_exchange.py) previews changes and checks for conflicting edits before commit or undo. A whole-library copy is needed for conversations.
6. [The assistant](../port/guide.js) uses [local help](../port/independent/service/copilot.py), [file-level context](../port/program.py) and [request review](../port/independent/service/message_review.py). [Evidence checks](../port/independent/service/source_check.py) and [study sheets](../port/independent/service/study_sheet.py) use the current file and checked classroom assets. Preserve local-only defaults and never exercise providers with real credentials in tests.
7. [Reader](../portable/) is a Go loopback host and browser workspace. It shares [lessons](../shared/lessons/), [maps](../port/map-model.js) and course modules with the other editions. [The standalone generator](../tools/build-demo.mjs) builds a single-file demo. [The site builder](../tools/site.mjs) packages the landing page and demo.
8. [Review exchange](REVIEWS.md) connects the [Studio notebook](../port/independent/service/evidence.py) and [Reader review dialog](../portable/web/review-dialog.js) through two data files. The [review model](../port/independent/web/review-model.js) keeps local record IDs separate from public references. A reply carries the review ID, revision and ordered pair of file hashes.

## Check a model suggestion

In Studio Next build 21, **Assistant → One function** separates model statements from their citations. Clicking **Source** or **ASM** checks the project, file record, bytes, engine version and quoted row. Even opposite interpretations can cite the same line. Uncited text and archived responses without a known analysis version remain readable. Local help works with models off.

Choose **Review for note**, edit the draft and select **Check and append hypothesis**. The existing note stays intact. **Undo addition** restores the previous version during this session. Concurrent edits block the write. The appended text travels with exported notes. The assistant’s separate JSON export includes the question, response and evidence. Inspect it before sharing. [Mock provider tests](../tests/test_copilot_policy.py) and the [offline UI walkthrough](../tools/privacy-ui.cjs) cover this path.

## Как проверить гипотезу модели

В Studio Next, сборка 21, **Помощник → Одна функция** показывает источник утверждения и доступные ссылки. Нажмите **Source** или **ASM**, чтобы сверить проект, запись файла, его содержимое, версию движка и строку. Одна и та же строка может сопровождать противоположные выводы. Ответы без ссылок и архив с неизвестной версией анализа остаются доступны для чтения. Локальная справка работает при отключённых моделях.

Нажмите **В заметку…**, отредактируйте черновик и выберите **Сверить и добавить гипотезу**. Текст добавится в конец заметки. В течение сеанса **Отменить добавление** восстановит прежнюю версию. Если другой редактор изменил запись, Studio остановит сохранение. Добавленный текст попадёт в экспорт заметок. Отдельный JSON помощника содержит вопрос, ответ и ссылки с цитатами. Проверьте его перед передачей.

## Make a change

Start with [contributor checks](../CONTRIBUTING.md). Edit the source and regenerate affected output. Review and list new public files in [the inventory](../tools/source-files.txt). Keep user profiles, native test homes, runtime kits, build products and raw logs out of it. The [edition guide](DOWNLOADS.md), [build recipe](BUILD.md), [privacy guide](../PRIVACY.md), [compatibility table](PARITY.md) and [component provenance](THIRD-PARTY.md) define the public boundaries.
