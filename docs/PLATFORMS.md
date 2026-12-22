# ReverseMaxxing Reader 2.0.0 RC 2 · build 21

[Русская инструкция](#русская-инструкция) · [Check a download](#check-a-download) · [Reply to a Studio review](#reply-to-a-studio-review) · [Exchange notes with Studio](#exchange-notes-with-studio) · [Build from source](#build-from-source)

**Inspect a binary locally.** Select **Choose file** to browse sections and symbols in a PE, ELF or single-architecture Mach-O file. Add notes at specific addresses and export a project to resume later. **Explore the map** opens a sample call map without a file.

Reader runs in an installed browser and supports English and Russian. It needs no account, cloud service, model, Java, Python or compiler. Studio Next is a separate application with a persistent project library, decompilation and optional AI providers. It runs in a native window on Apple Silicon and in a local browser session on Linux x64 and experimental Windows x64. Reader does not include those services.

**Prerelease.** To exchange reviews, use [Reader RC 2](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/v2.0.0-rc.2) and [Studio Next build 21](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/studio-v2.0.0-next.21). Earlier Reader build 19 and Studio Next build 20 cannot exchange reviews.

## Choose a package

Match the ZIP to the **computer**. Every Reader target can open PE, ELF and single-architecture Mach-O files from other systems. These local evaluation packages have no verified publisher.

| Computer | ZIP | Local checks during development |
| --- | --- | --- |
| Windows x64 | `ReverseMaxxing-Windows-x64.zip` | Experimental, archive checked without launching |
| Windows ARM64 | `ReverseMaxxing-Windows-arm64.zip` | Experimental, archive checked without launching |
| Linux x64 | `ReverseMaxxing-Linux-x64.zip` | Experimental, service on Debian 12 under x64 emulation |
| Linux ARM64 | `ReverseMaxxing-Linux-arm64.zip` | Experimental, service on Debian 12 ARM64 |
| Apple Silicon Mac | `ReverseMaxxing-Reader-macOS-arm64.zip` | Native Reader and local browser session on Apple Silicon |
| Intel Mac | `ReverseMaxxing-Reader-macOS-x64.zip` | Experimental, tested on Apple Silicon using Rosetta |

The [Go 1.26 runtime minimums](https://go.dev/wiki/MinimumRequirements) are Windows 10 or Server 2016, Linux kernel 3.2 and macOS 12 for the hosts listed here. CPU targets are x86-64 v1 and ARMv8.0. Use a supported desktop OS with a current browser that supports JavaScript modules, Web Workers, local downloads and access to `127.0.0.1`. The browser may require a newer OS. Browser checks ran on macOS. Linux checks covered service startup and metadata reading. The Windows and Linux desktop launchers, physical Intel Mac and native file chooser require separate host checks.

## Check a download

1. Download [SHA256SUMS](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/SHA256SUMS) and compare the digest with the line for your ZIP. You can also use a matching `.zip.sha256` file alongside the ZIP. For example, in PowerShell use `Get-FileHash .\ReverseMaxxing-Windows-x64.zip -Algorithm SHA256`. On Linux use `sha256sum -c ReverseMaxxing-Linux-x64.zip.sha256`. On Mac use `LC_ALL=C shasum -a 256 -c ReverseMaxxing-Reader-macOS-arm64.zip.sha256`. Substitute the actual file name.
2. Windows, Linux and Intel Mac builds are unsigned. The Apple Silicon executable has a local ad hoc signature produced by the Go linker. Neither Mac Reader has a Developer ID signature or Apple notarization. A checksum verifies bytes. It cannot establish publisher identity. If a platform blocks a launch, keep its protections enabled and use the offline HTML demo from the source package.
3. Extract the whole ZIP to a **new folder** with ordinary user permissions. Keep any earlier working copy. On Windows run **ReverseMaxxing.exe**. On Linux and macOS open a terminal in the extracted folder and run `./ReverseMaxxing`. If extraction removed the executable permission, use `chmod u+x ReverseMaxxing` first. Keep the terminal open during use.

The program opens a browser window or tab. Choose the globe **EN → Русский** for Russian. If the browser does not open, use the private local address printed in the terminal or shown by the Windows launcher. On Linux or Mac, `./ReverseMaxxing --headless` prints a fresh address for a browser on **the same computer**. Avoid sharing this URL or saving it in a report.

## Work with a file

1. Choose **Open…** or drop a file onto Reader. For a local example, select a copy of the extracted Reader executable. Reader displays its format, architecture, size, SHA-256, sections and available symbols. It never runs the selected file. **Stop reading** or Escape cancels a batch before it replaces the current files.
2. Select a section bar or a row. Type a comment in **Note** and choose **Bookmark**. Press F2 to assign a project-only name such as `ticketPrice`. With **+ Note** you can enter an address such as `0x1000`. The original file stays intact. The same address in two lists of one file shares a note.
3. Open **Notes → Bookmarks only** or **Find in project**. Searches cover file names, sections, symbols, addresses and notes. Refine the filter if the list reaches 80 results. **History** restores the project title, note edits and batches. It can undo a file added to an existing file list and restore the selected file. Up to 80 changes stay in this tab. Opening the first file, attaching originals and course progress are outside this history. A new edit after undo replaces the redo branch.
4. **Map** uses available symbol names and your address names. **Open address** returns to that entry in Files. A file alone supplies no call relationships. Open an `rmx-map-v1` JSON to see its supplied edges and optional code, or choose **Explore the map** on the welcome screen. Imported maps remain separate from the open file.
5. Choose **Export project**, verify the JSON in Downloads and then click **I saved the file**. The browser controls the download. Dismissing a message does not confirm a save. Open the exported JSON to resume at the saved file, tab and address when available.

In browsers that offer **Save project as…**, choose a new JSON copy. Once verified, Reader links that copy for this tab. Ctrl+S asks before replacing it. If another program changed the linked file, save under a different name. **Unlink** keeps the existing file on disk. **Download JSON** remains available for backups. The browser’s file picker and system permissions determine whether a direct write is possible.

## Reply to a Studio review

1. Use **Open…** or drop one `rmx-evidence-v1` JSON file up to 128 KiB into Reader. It opens over your current project. Your unsaved edits stay in place.
2. Read the author’s observations separately from their interpretation and decision. Check the origin of any example. Expand **Reference details** for the recorded file SHA-256, engine and available item metadata. The author can optionally include text excerpts.
3. If you have the originals, choose **Check file A** and **Check file B**. Reader compares each chosen file’s SHA-256 in the tab at selection time, up to 128 MiB per file. Select again after any change. This does not reproduce the analysis or verify output. Different bytes alone cannot establish a change in behavior. Without the files you have only the author’s report.
4. Choose **Reply** and confirm, dispute or ask for evidence. Explain what you checked or what is missing. **Preview reply JSON** shows exactly what will travel. It includes your text, decision, IDs, revision and both file hashes. Check for private details before sharing.
5. **Download reply** or press Ctrl+S or ⌘S. Check that the file was saved before closing the review. Send the `rmx-feedback-v1` JSON to the author to import into the original Studio review. Repeating the download without edits keeps the same reply ID.

## Exchange notes with Studio

| Choose | What travels |
| --- | --- |
| **Export project** | **All original file bytes**, project and file names, notes, layout, project course and any saved Studio pipeline. Reader carries the pipeline as data. |
| **Save manifest** | Project and file names, sizes, SHA-256, addresses, note text, names and bookmarks. No original bytes or lessons. |
| **1.5 manifest** | When a full nested manifest was opened, preserves its original file list, structure and extra metadata with the edited notes. Review those fields before sharing. Export a v2 project to keep any files added later. |
| **Preview notes report** | Plain UTF-8 text for the selected note, bookmarks or all notes in the current file. Address names and comments are off until selected. Only the preview is exported. |
| **Export lessons only** | A portable `rmx-lessons.json` with exercise progress and no attached files or notes. |

**Reader → Save manifest → Studio → Library → Review notes.** Open the matching project in Studio, select the manifest, compare the old and proposed values, select changes and confirm. Undo is available while the Studio review dialog remains open.

**Reader → Reader.** Open the target file, choose **Review notes…** and select a manifest or a portable project from Reader or Studio. A compact manifest is enough for sharing notes. When reviewing a full v1 or v2 project, the browser checks every embedded file against its SHA-256 locally. This review sends no file bytes to the local file reader and imports no settings.

Reader matches size and SHA-256, using the file name to distinguish duplicates. Ambiguous matches stop the review. Select up to 50 new or replacement notes, then **Apply selection**. Each replacement updates name, comment and bookmark together for this file only. Undo the batch in **History** if needed and export your project again.

**Reattach originals.** Opening a manifest by itself lets you edit notes without the programs. Use **Attach originals** to supply matching files. If any selected file fails the match, the entire batch is left out. Once all originals are attached, export a complete v2 project.

**Migration.** Keep a separate copy of the original JSON before editing. Reader opens `rmx-portable-project-v1` and `rmx-portable-project-v2`, exports v2 and handles both compact and nested `rmx-project-manifest-v1` documents. A compact manifest omits legacy extensions. Use **1.5 manifest** to retain them. Reader never opens a Studio database directly. To roll back, use the previous app with your untouched originals. Earlier releases may ignore new layout fields.

## Learn and resume

- **Predict a result** opens Pixel Lab from the welcome screen. Enter **157** and press Enter. Select step 4 to see why the weighted color sum of 1,575 becomes 157. **Compare** raises the green channel by one. Check **158**, then choose **First change** to see which part of the calculation changed. **Save .md** keeps both results and the teaching references.
- **Start a lesson** opens Playground. The first task uses three tickets at 120 plus a fee of 20. Enter **380**. Select a line to see the calculation. **Custom inputs** is for practice.
- After a correct answer or in practice mode, choose Java or Rust and open the example in the editor. Run it, change `subtotal + fee` to `subtotal - fee` and run again. With the original inputs, the output changes from 380 to 340. The browser worker supports a teaching subset of each language. It checks the current output only. Runs stop after three seconds or when you choose **Stop**.
- **Drafts** reopens edits for that exercise and language. Personal drafts and project drafts stay separate in memory. Copy any code you need before replacing a project, refreshing or closing. Profiles, projects and lesson exports omit edited examples.
- With no project, your personal course starts in memory. Choose **Remember progress** to store the lesson, exercise, completions, attempt counts and practice numbers. **Remove from device** removes that record after confirmation. Exported files stay on disk. A conflicting save offers a merge of completions and the higher attempt count per exercise, using this window’s current lesson and numbers.
- A complete project has its own course. Use **Personal course** to switch without replacing the project. With missing originals or a read-only file, Playground uses the personal course. **Export lessons** or **Export lessons only** creates a file you can reopen in Reader or import in Studio.

**Merge progress without replacing a project.** In Playground select the receiving course, then **Merge lessons…**. Choose a lessons-only JSON up to 64 KiB. Check the destination, new completion total and exercises with higher attempt counts. The default keeps your current exercise and numbers. Tick **Use the exercise and numbers from the file** to continue at the other position. Cancel leaves the course untouched. **Merge** keeps the union of completed exercises and the higher attempt count per exercise. It refreshes the lesson, clearing any answer you have not submitted. Files, notes and edited examples stay in place.

**If a save fails**, choose **Retry save** or **Keep in this tab**. The latter pauses automatic writes in that tab, leaving the existing device copy in place. Export lessons before you close. Reopen Reader and merge the exported JSON when storage becomes available.

## Keyboard

Use Command in place of Ctrl on Mac where the browser allows it. Some browser shortcuts take priority. The same actions are available from the interface.

| Shortcut | Action |
| --- | --- |
| Alt+1, Alt+2, Alt+3 | Files, Playground, Map |
| Ctrl+, | Language settings and End session |
| Ctrl+O, Ctrl+S | Open, export or update a linked copy |
| Ctrl+Shift+S | Save a project copy when supported |
| Ctrl+F, Ctrl+Shift+F | Search this list, find across files |
| Arrows, Home, End, Page Up, Page Down | Move within a list |
| Enter, Escape | Edit the selected note, return to the list |
| Alt+N, F2 | New address note, edit the project name for an address |
| Ctrl+Z, Ctrl+Shift+Z | Undo and redo project edits outside text fields |
| Ctrl+Enter, Escape in the teaching editor | Run, stop and return to the lesson |

## Privacy, limits and recovery

- Reader uses a temporary port on `127.0.0.1`. The browser sends selected file bytes to that local process. A separate Reader worker has 15 seconds to read a file. Reader sends no project data to an external service. Browser extensions, history, downloads and synced folders have their own policies.
- The settings folder is `ReverseMaxxing Reader` under `%AppData%` on Windows, `$XDG_CONFIG_HOME` or `~/.config` on Linux, and `~/Library/Application Support` on macOS. Choosing a language saves `language-v1.txt` separately. Opting in to a personal course creates `progress-v1.json`. If that folder is unavailable or busy, export a lessons-only JSON before closing.
- File bytes, notes and edit history stay in tab memory until you export. History, search strings and editor drafts are excluded from project exports. Project settings, legacy metadata, maps and free text can contain private information. Inspect copies before sharing. The plain text preview is the narrowest way to share selected notes.
- Up to 100 project files and 64 MiB combined. A single file over 64 MiB and up to 128 MiB opens read-only in an empty session. An oversized addition leaves your open work editable. Save it before starting a separate session. The list is limited to 2,048 sections and 4,000 symbols per file. Stripped files may have no names. A project or manifest can be up to 108 MiB of UTF-8 JSON, a map up to 16 MiB. The 108 MiB include Base64 padding per file, annotations and settings. When only the new reading position would exceed the limit, Reader keeps the previous layout and tells you. Use a browser with lossless JSON integer support to keep large metadata values exact.
- Each file supports 10,000 notes of up to 10,000 characters each. Use `0x` plus 1–16 hexadecimal digits. Address names start with a Latin letter or underscore and may continue with digits. Address names and project titles are limited to 120 characters. A text report is limited to 1 MiB.
- Save before closing, refreshing or putting the computer to sleep. **Settings → End session** stops the local service for every tab using that address. Otherwise, it exits about five minutes after the last request. A fresh session starts empty.
- If another tab ends the session, keep this tab open. You can still undo changes and export the project, notes or lessons. Check your downloads before closing or using **Clear this tab**. Relaunch Reader and open the saved copy. Browsers that block tab notifications report a lost connection on their next check.

## Test a packaged Reader

The matching [Reader source archive](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Reader-source.zip) includes an optional check for contributors. It needs Python 3.12+ and works without Go, Node or an installed browser. Keep the ZIP and its `.zip.sha256` file in a folder such as `packages` under the extracted source root. Run these commands from the source root. Substitute `python` for `python3` on Windows.

    python3 portable/release_test.py --archive-dir packages --verify-only

This checks the host ZIP, notice files, embedded resources and architecture without launching Reader. To check a different target, add `--target windows-arm64` or another target listed below. Add `--sha256` followed by a separately trusted 64-digit hexadecimal digest to compare it too. Use source and application packages from the same build.

After checking the origin of the package, test the matching host with

    python3 portable/release_test.py --archive-dir packages

This launches the included Reader in an empty temporary profile. It tests the program, local service and shutdown. It does not open a browser or rebuild the program. On a different OS or CPU, it reports a skipped launch.

## Build from source

This section requires the standalone Reader source archive or full project source. From the extracted source root use Go 1.26.4 and Python 3.12+. Use `python` instead of `python3` on Windows.

    python3 portable/release_test.py

This command builds the current target twice, compares the program, ZIP and checksum byte for byte, extracts one archive into a fresh folder and checks version, self-test, local page, packaged file reader and shutdown. Output goes to `build/portable/`. No Go module download or Studio runtime is required.

    python3 portable/build.py --target all

This produces all six archives. Individual targets are `windows`, `linux`, `windows-arm64`, `linux-arm64`, `macos-arm64` and `macos-x64`. The first two are x64. A cross-build checks the executable type and embedded assets. Only launching on the matching system tests that host. Use `python3 portable/release_test.py --target linux --check-only` to check an existing Linux x64 ZIP and its sidecar.

For contributor checks use Node.js 22+ and npm. Preparing the browser driver requires the packages from the included lockfile. Set `RMX_BROWSER` to an installed Chromium-based browser executable if automatic discovery fails.

    node tools/build-demo.mjs --check
    node --test tools/map.test.mjs tools/playground.test.mjs tools/worksheet.test.mjs tools/lesson-proof.test.mjs portable/project.test.mjs portable/reader.test.mjs
    cd portable
    go vet ./...
    go test -count=1 ./...
    cd ..
    npm ci --prefix tools/browser --ignore-scripts --no-audit --no-fund
    python3 portable/release_test.py --check-only --ui

The UI test uses a temporary profile and built-in teaching data. To check the Studio handoff too, use copies from a disposable Studio profile. Set `RMX_READER_LESSONS` to a fresh `rmx-lessons.json` to compare progress in both the opened project and the merged personal course. Set `RMX_READER_NOTE_FIXTURES` to a directory containing `rmx-project.json` and `rmx-manifest-1.5.json` for the same teaching project with one file and one note. Keep each export under 2 MiB.

To run just one scenario, build with `python3 portable/build.py --target host` and set `RMX_BROWSER`. Run `node tools/reader-ui.cjs --course` for lessons, `node tools/reader-ui.cjs --exchange` for notes or `node tools/reader-ui.cjs --recovery` to check a second tab after shutdown. Run `node tools/reader-review-ui.cjs` for the build review test. To automate a sample reply in a disposable project, pass the path to your locally built Reader executable, a test review JSON and an unused output path as three arguments.

The workflow in `.github/workflows/portable.yml` requests all six host types. A configured job does not establish that a runner is available or that an OS passed. Artifact retention is opt-in. Keep the root MIT license and the supplied Go, Inter and JetBrains Mono notices when redistributing.

## Русская инструкция

Для обмена рецензиями используйте предварительные версии [Reader RC 2](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/v2.0.0-rc.2) и [Studio Next, сборка 21](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/studio-v2.0.0-next.21). В Reader 19 и Studio Next 20 этой функции нет. Windows проверяли только по содержимому архивов, Linux — на уровне службы, версию для Intel Mac запускали через Rosetta.

1. Выберите ZIP для своей ОС и процессора по таблице выше. Сверьте SHA-256 со строкой для вашего архива в [SHA256SUMS](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/SHA256SUMS). У этих сборок нет подтверждённой подписи издателя. Если ОС блокирует запуск, сохраните настройки защиты и откройте автономный HTML-пример из архива исходников.
2. Распакуйте ZIP в отдельную папку. В Windows запустите **ReverseMaxxing.exe**, в Linux и macOS выполните `./ReverseMaxxing` из этой папки. Откроется локальное окно браузера. Нажмите **EN → Русский**. Не пересылайте адрес сеанса.
3. Нажмите **Выбрать файл** и откройте копию программы. Выберите секцию или символ, напишите заметку и поставьте закладку. F2 меняет имя в проекте. **История** позволяет отменить правки заметок и названия проекта.
4. В **Карте** можно вернуться к адресу из списка имён. Связи загружаются из карты JSON. Чтобы посмотреть пример без своего файла, на начальном экране нажмите **Открыть карту**.
5. **Экспорт проекта** содержит копии всех исходных файлов. Проверьте JSON в загрузках и нажмите **Файл сохранён**. Для отправки без файлов выберите **Сохранить манифест**. В нём останутся имена файлов, размеры, SHA-256 и заметки. Для передачи части записей откройте **Отчёт по заметкам** и проверьте предпросмотр.
6. В Reader получателя откройте нужный файл и выберите **Сверить заметки…**. Подойдёт манифест или переносимый проект v1 либо v2. Во втором случае браузер проверит SHA-256 всех приложенных файлов без передачи их местной службе. Сравните версии, отметьте до 50 записей и нажмите **Применить выбранные**. Отмена доступна в **Истории**. В Studio откройте **Library → Review notes** в нужном проекте. Выберите записи и подтвердите перенос. Отменить его можно, пока диалог открыт.
7. Для переноса из 1.5 сохраните исходный JSON отдельно. Кнопка **Манифест 1.5** сохраняет дополнительные поля старого документа. **Добавить оригиналы** сверяет размер и SHA-256. После добавления всех файлов можно экспортировать полный проект v2.
8. На начальном экране доступны дополнительные примеры. Нажмите **Предсказать результат**, введите **157**, выберите **Сравнить** и проверьте **158**. Первое отличие появится на втором шаге. Сохраните оба расчёта в отчёт Markdown. В разделе **Начать урок** за три билета по 120 и сбор 20 получится **380**.

   Уроки проекта и личный курс ведутся отдельно. **Запомнить прогресс** сохраняет на устройстве номера упражнений, зачёты, попытки и введённые числа. **Удалить с устройства** удаляет эту запись. Учебные черновики Java и Rust остаются в памяти окна. Скопируйте нужный код перед закрытием.
9. **Объединить уроки…** позволяет добавить прогресс из небольшого учебного JSON к текущему курсу. Можно продолжить с задания и чисел из файла. Если личный курс перестал сохраняться, выберите **Оставить в окне**, экспортируйте уроки и объедините их с личными результатами после перезапуска.
10. Перед обновлением страницы или выходом сохраните изменения. **Завершить сеанс** в настройках остановит локальную службу для всех вкладок этого сеанса. Если служба остановлена из другой вкладки, остаются доступны история и экспорт. Проверьте загрузку перед **Очистить вкладку**. Для продолжения запустите Reader и откройте сохранённый JSON.

### Как ответить на рецензию Studio

1. Нажмите **Открыть…** и выберите файл `rmx-evidence-v1` в формате JSON до 128 КиБ. Рецензия откроется поверх текущего проекта. Несохранённые правки останутся в нём.
2. Сопоставьте наблюдение автора с его объяснением и решением. Проверьте происхождение примера. В разделе **Данные ссылки** видны SHA-256 файла, движок и доступные сведения о записи. Автор может приложить фрагмент кода.
3. Если у вас есть оригиналы, нажмите **Сверить файл A** и **Сверить файл B**. Reader сверяет SHA-256 в самой вкладке в момент выбора файла. Лимит на один файл составляет 128 МиБ. После изменений выберите файл заново. Совпадение хеша не подтверждает выводы автора, а разные байты сами по себе не доказывают различие в поведении. Без оригиналов доступен только отчёт автора.
4. Нажмите **Ответить**. Подтвердите вывод, оспорьте его или запросите дополнительные данные. Напишите, что удалось проверить или чего не хватает. В разделе **Предпросмотр ответа в JSON** проверьте текст, решение, идентификаторы, версию и хеши обеих сборок. Уберите из текста личные данные.
5. Нажмите **Скачать ответ** или Ctrl+S (⌘S на Mac). Проверьте загрузку перед закрытием окна. Передайте JSON `rmx-feedback-v1` автору для импорта в исходную рецензию Studio. При повторном скачивании без правок идентификатор ответа сохранится.
