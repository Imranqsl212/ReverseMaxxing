# Compare an integer output in Studio 23

[Краткое руководство на русском](#как-сравнить-две-папки) · [What stays on this computer](../PRIVACY.md#studio-23-output-comparisons)

On the home screen of the local Studio 23 preview, choose **Compare builds**.

| Goal | Action |
| --- | --- |
| Try the recorded example | **Compare outputs** starts at 9 px on first use. Choose **Equal case** and inspect a model step. A highlighted instruction anchors a Ghidra operation that may combine several instructions. |
| Analyze two program folders | **Compare two folders** opens the local Deep Analysis importer. You can also choose **Two folders** from the comparison panel. |
| Revisit an indexed pair | **Compare outputs → Saved projects → Find calculations**. Choose two different projects before searching. |
| Inspect supplied measurements | **Compare outputs → Open CSV or JSON**. This loads comparison data in the panel. |

The examples and controls here refer to the preview source. The build 21 installers predate this workflow.

## Compare two folders

1. Choose **A · Choose folder** and **B · Choose folder**. Include each program and its libraries. Studio shows the folder name, total file count and byte count. **Selection** lists the first 20 relative paths and sizes per side. Check the rest of the folder yourself before copying.
2. Choose **Index both builds**. Studio checks local capacity and copies A, then B, into two new Deep projects. It sends each nonempty file’s first 4 KiB or less to the local service for identification. Inventory-only files keep their names, sizes and classification. Recognized native images are copied for static analysis. Studio does not run the selected programs.
3. After both transfers finish, Studio submits A and then B to the existing queue. One build is indexed at a time. The compact profile sets a 900 MiB Java heap. Total memory also includes native code, the interface and other local processes.
4. Once **Two saved builds** appears, you can close the panel and leave Studio running. When both projects finish, an open panel proceeds to the saved-project comparison and looks for calculations. If you closed it, reopen **Saved projects**. Check progress in **Deep Analysis** if the status is unavailable.

Each folder may have 1–100,000 files with at least one nonempty file. The selection manifest for each side must fit in 16 MiB. Relative paths must be unique and valid, at most 2,048 Unicode code points each. Studio reserves 8 GiB of disk space in addition to space for intake, files and indexing. The first capacity check covers initial inspection only. A large copy or a later analysis step can still need more space.

**Stop import** requests cancellation of newly created projects. An in-flight transfer can take time to finish its current request. **Pause both** asks the queue to pause active or waiting builds. Check each project in **Deep Analysis** and choose **Continue** where available. If a transfer stopped before all files arrived, start a fresh import. Stopping or pausing can leave local copies and partial data. See [index storage and recovery](deep-index.md#preserve-the-original).

## Use a project

**Module matches** compares the two inventories. It displays 12 rows at a time, with **Show more** for the next group. The preview can read up to 512 modules per project. If the inventory is unavailable, inspect the projects in Deep Analysis. An unavailable preview says nothing about whether a computation changed.

- Studio pairs unique identical SHA-256 values first, including renamed modules. Several possible counterparts or competing claims to one file remain ambiguous.
- For remaining modules, equal names, formats and architectures can suggest a pair with different bytes. Inspect possible matches and unpaired entries. A missing file on one side can leave the other side unbound.
- Check the analysis profile, hashes and any caller or supplier labels. Roles reflect the available calculation records. They need not cover every use of a module.

Under **Call and function**, check the choice for each side. Studio preselects a sole candidate. With several candidates you choose explicitly. File matches and shared function names alone cannot establish that two calls mean the same thing. **Compare outputs** predicts over the selected integer interval. The input is the library’s first integer argument. Use **From**, **Through** and **Apply** to narrow the interval. Inspect **Call**, **Function** and **Return use** in the evidence panel. Each relative address belongs to its own module.

**Inspect evidence and observations** separates module identity, code locations, instructions, pseudocode and measured values. A change in a module hash covers the whole file. Different instruction text does not establish a different output. Use the caller and library pseudocode buttons to inspect the original text on each side. A missing section or unsupported operation stays unknown.

In the Deep Analysis function view, **Open library implementation** is available for an external placeholder with one declared, linked supplier and an indexed full body in the same project. The original entry remains partial. Check the destination module, hash and RVA. A name alone cannot select a supplier.

### Verify an existing comparison

**Check modules against folders or saved builds** checks the file identities already declared by the selected variants. Its **Choose folder** reads a maximum of 512 files per side, hashing one file at a time in the interface. Files over 64 MiB stay unverified. This check does not create Deep projects. The separate **Check both selected Deep projects** option uses the saved module inventory when available.

A matching name with different bytes, a missing or oversized expected file, or an ambiguous match blocks the evidence, note saving and export. A unique matching hash can verify a renamed file if no exact name is present. When you swap A and B, the inventories stay with their original variants. Unrelated extra files are listed separately. **Detach** removes the current check and returns to the original record. It neither verifies nor removes any local copies.

### Attach observations

Choose **Add observations · CSV** before comparing saved projects. Assign a distinct CSV build ID to each side. Confirm that the input and unit describe the same quantity. Studio cannot authenticate that mapping. Open a CSV directly to inspect measurements without a recovered model. A missing observation stays unknown even if the model predicts a value. A conflicting row keeps its recorded value and flags the disagreement.

Use UTF-8 text up to 1 MiB, a single unit, unquoted fields, unique build/input combinations and exact decimal integers. Provide 2–16 build IDs with at most 4,096 readings each. For example

```csv
build,input,output,unit
A,9,6,px
B,9,7,px
A,11,8,px
B,11,8,px
```

## What Studio checks

* [LIEF](https://lief.re/doc/latest/intro.html) reads executable metadata. Ghidra provides disassembly, pseudocode and High P-code. Studio stores module identities, binds calls, selects the integer operation chain and checks it over a finite interval. The browser uses the [same arithmetic implementation](../port/independent/web/width-model.js).
* The [extractor](../port/independent/service/deep_integer.py) looks for a direct call via an import stub with a single resolved supplier on the same architecture. The result must be used exactly once, as a returned value or argument to a following call. Studio examines at most 64 candidate links and offers up to 12 choices per project. A clipped or incomplete function cannot supply an expression.
* A supported library function has one block, one parameter, one unambiguous return and a chain of constant operations. The method requires matching widths. One narrow exception follows [AAPCS64 rule C.9](https://github.com/ARM-software/abi-aa/blob/main/aapcs64/aapcs64.rst) when an arm64 caller writes x0 immediately before a direct call and the library consumes w0. The input here is the low 32 bits. No high bits are predicted or restored.
* Unsigned models use exact bit-vector arithmetic. The method normalizes a logical right shift to division by a power of two. An inserted zero offset for display has no address. Unresolved imports, state, branches, alternative return paths and unknown rounding are beyond this method. A use at another call proves a handoff only. The observation mapping is supplied by the user.
* An interpretation is limited to one chosen pair and 1–4,096 consecutive integers. A first unequal value need not identify a unique root cause. Equal outputs at all tested inputs cannot prove program equivalence.

## Interchange

**Open CSV or JSON** also reads a UTF-8 comparison input, version 1, up to 2 MiB. The input has a `variants` object with 2–32 entries. Each has a unique `id`, optional `rows` of input/output pairs, optional `files` mapping relative names to SHA-256, an optional `model` and optional `evidence`. A signed or unsigned model declares `bits` (8, 16, 32 or 64), `signed` and up to 32 `steps` of [operation, decimal constant]. Use strings for values beyond the safe integer range of JSON readers. The allowed operations are `add sub mul div shl shr and or xor`. Values wrap at each step. Division truncates toward zero. Invalid shifts, zero divisors and signed division overflow cannot produce a verified result. A signed declaration is accepted for an imported model. Automatic extraction currently produces unsigned models.

### Preview and save a report

**Preview export** shows the JSON that **Save JSON** writes to `studio-comparison.json`. For indexed projects, Studio rereads both selected models, profiles and revisions when you open the preview and again just before saving. A changed snapshot blocks the export. Choose the projects again to compare their new state. Selecting a different input or pair closes the preview.

The report differs from the input packet. It includes `version`, `method` (`studio-width/1`), `domain`, `unit`, two `builds`, the `selected` row, `summary`, `dependencies`, `assumptions` and `verification`. Integer inputs, outputs and intermediate values use decimal strings. Unrecognized units become `other`. Build sides A and B carry sorted module SHA-256 values and any supported models. When available, the link supplies module-relative hexadecimal offsets for the call, function entry, result use and operations. A null operation offset has no known instruction address.

Review hashes, constants, the selected input and results, traces and locations for sensitive information. The report excludes file names, paths, binaries, note text, quotations, source, listings and full observation tables. It cannot reopen a project or authenticate measurements. Keep the original comparison data separately for replay.

### Check the selected result outside Studio

From the repository root run the [offline verifier](../tools/width_verify.py) with the original measurements and the IDs you assigned. Use Python 3.10 or newer. For this example the CSV IDs are A and B.

```sh
python3 -IB tools/width_verify.py docs/width/selected.json --observations docs/width/observations.csv --a A --b B
```

If you have the exact binaries referenced in the report, add `--folder-a DIR_A --folder-b DIR_B` to check their hashes. Recompiling from source may change those hashes. The command reads the files as data. Without a CSV, the script can replay the model but cannot check the rest of an observed series. A partial result can preserve a measured difference without a supported model. Agreement says nothing about who supplied a measurement or whether the chosen instructions implement the model.

## Positions and private quotations

1. Open **Position and private notes**. Enter a note or leave it empty to save just a position. To include code, expand **Quote a listing line · optional** and choose a line from A or B. Use the arrow keys in the selector to inspect the literal preview. Select **Add to draft** or **Remove from draft** as needed.
2. Choose **Save position and note** before moving to a different position. The draft alone is temporary. Each saved position has room for one original line. Editing its note preserves that line. The note and line are each limited to 800 UTF-16 code units. All saved entries together must fit in fewer than 8,192 UTF-8 bytes of JSON, up to 32 positions. Quoting requires a listing no longer than 16,384 UTF-16 code units, separate caller and supplier sections and unique addresses for the call and entry. Blank and oversized lines are omitted.
3. Reopen the same data to resume the most recent matching position. For saved projects choose the same calls and any CSV mapping again. **Copy position** copies the input fingerprint, side indices, interval, selected input and any selected operation, call, entry, return use or pseudocode section. **Back** also retraces the steps in the evidence panel. Older links without a step still work. Paste it in **Position link** and choose **Go**. A change to the imported text, project revision, mapping or listing may invalidate the link. The original note stays visible even when its position cannot be restored.
4. Under the saved quotation, choose **Check current listings**. Studio checks both declared module hashes, call and entry RVAs, and the caller or supplier section. The original line number is trusted only for the same input fingerprint and ordered pair. A literal match and a possible match with one changed identifier are reported separately. For example, `undefined1 local_8;` and `byte local_8;` have different text. A consistent local rename can also produce a suggestion.
5. Use **Inspect** to highlight a candidate in the displayed listing. Studio shows up to five alternatives, flags weak or ambiguous matches and leaves missing lines unbound. This is a manual review of the displayed evidence. It never rewrites the original text or reactivates an invalid position link. Imported file hashes and links remain claims supplied by the author.
6. **Remove** deletes that position, note and original quotation together from the current profile. It leaves the Deep projects, input files and previously saved reports in place. The [privacy guide](../PRIVACY.md#studio-23-output-comparisons) explains where the records live.

See the [teaching experiment](width/VERIFY.md) and [benchmark protocol](WIDTH_BENCH.md) for reproducible checks. The experiment draws the images in the browser from recorded numeric results and uses no uploaded program.

## Как сравнить две папки

В локальной версии Studio 23 выберите **Сравнить сборки → Сравнить две папки**. Для учебного примера без импорта выберите **Сравнить результаты**. В установщиках сборки 21 этих новых действий нет.

1. Выберите папку A и папку B с программой и библиотеками. В разделе **Выбор** видны первые 20 путей каждой папки. Проверьте общий размер и число файлов. В каждой папке допустимо от 1 до 100 000 файлов, хотя бы один непустой. Манифест каждой стороны ограничен 16 МиБ. Пути должны быть относительными и уникальными.
2. Нажмите **Индексировать обе сборки**. Локальная служба сначала получает данные A, затем B. Она определяет тип по первым 4 КиБ каждого непустого файла. Распознанные исполняемые модули копируются, для остальных файлов остаются записи в описи. Программы не запускаются. На диске нужен резерв 8 ГиБ сверх места для копий и индекса.
3. После обеих передач проекты поступают в очередь. Одновременно индексируется одна сборка. Лимит 900 МиБ относится к куче Java. После появления **Две сохранённые сборки** панель можно закрыть, оставив Studio запущенной. При открытой панели после завершения обеих задач Studio сама перейдёт к поиску вычислений.
4. **Остановить импорт** запрашивает отмену передачи. **Приостановить обе** ставит на паузу задачи, которые уже в очереди или работают. Проверьте каждый проект в разделе **Глубокий анализ**. Если доступна кнопка **Продолжить**, можно возобновить работу. При незаконченной передаче импортируйте папки заново. Прежние копии могут остаться на диске.
5. Для сохранённых проектов выберите **Сравнить результаты → Выбрать проекты**, укажите две разные сборки и нажмите **Найти вычисления**. В разделе **Сопоставление модулей** Studio сначала ищет уникальные совпадения SHA-256, включая переименованные файлы. При разных байтах одинаковое имя, формат и архитектура дают лишь кандидата. Проверьте возможные совпадения, пропуски, роли и профиль анализа. Предварительный просмотр ограничен 512 модулями на сторону. Большие описи доступны в глубоком анализе.
6. Проверьте **Вызов и функция** на каждой стороне. Единственный вариант выбирается заранее. Для собственных измерений нажмите **Добавить наблюдения · CSV** и сопоставьте два разных идентификатора сборок. Нажмите **Сравнить результаты** и задайте до 4096 последовательных целых входов. Отсутствующие наблюдения останутся неизвестными. В разделе **Основания и наблюдения** сверьте вызов, функцию и использование результата в своих модулях.
7. Для отдельной сверки открытой записи раскройте **Сверить модули с папками или сохранёнными сборками**. Выбор папки здесь только проверяет хеши, по одному файлу за раз, до 512 файлов с каждой стороны и до 64 МиБ на файл. Если обязательный файл пропущен, изменён или неоднозначен, сохранение заметки и экспорт блокируются. **Отвязать** возвращает к исходной записи без подтверждения файлов.

### Личная заметка и отчёт

В разделе **Позиция и личные заметки** откройте **Цитата из листинга · по желанию**. Выберите строку на стороне A или B, проверьте текст и нажмите **Добавить в черновик**. До перехода на другой вход нажмите **Сохранить позицию и заметку**. Для позиции без цитаты достаточно сохранения. Для цитаты нужен листинг до 16 384 кодовых единиц UTF-16 с отдельными частями для программы и библиотеки, однозначными адресами вызова и входа в функцию. Лимиты для заметки и строки составляют по 800 кодовых единиц UTF-16. Список хранит до 32 записей и занимает меньше 8192 байт JSON в UTF-8.

Откройте те же данные, включая выбранные вызовы и привязку CSV. **Скопировать позицию** переносит отпечаток входных данных, индексы сторон, интервал, вход и выбранный шаг, включая место вызова или раздел псевдокода. **Назад** возвращает к предыдущему шагу. Старые ссылки без шага работают. Вставьте строку в поле **Ссылка на позицию** и нажмите **Перейти**. При изменении данных старая ссылка может стать недействительной.

Чтобы проверить прежнюю цитату, нажмите **Сверить с текущими листингами**. Studio сверяет хеши обоих модулей, RVA вызова и входа в функцию, а также часть листинга. Замена `undefined1` на `byte` или одного локального имени даёт возможное совпадение. Это изменение текста. При нескольких вариантах отображается до пяти кандидатов. **Посмотреть** подсвечивает выбранную строку. Слабое или неоднозначное совпадение требует ручной проверки. Старая ссылка и исходная цитата не меняются.

**Просмотр экспорта** показывает содержимое `studio-comparison.json`. Для сохранённых проектов Studio заново сверяет выбранные модели, профили и ревизии при открытии предпросмотра и перед записью по кнопке **Сохранить JSON**. При изменении данных экспорт блокируется. Выберите проекты заново. Проверьте хеши, смещения, константы и значения перед передачей. В отчёте нет текстов заметок, цитат, полных таблиц измерений, путей, листингов или самих программ. Для восстановления понадобятся исходные данные.

**Удалить** убирает позицию с заметкой и цитатой из текущего профиля. Проекты и выгруженные отчёты сохраняются отдельно. Подробнее о [хранении и удалении](../PRIVACY.md#сравнение-результатов-в-studio-23).
