# Build comparison and local report SDK

[Русский](#сравнение-сборок-и-расширения) · [Example report](../examples/build-health.json) · [SDK source](../port/independent/web/release-diff.js) · [Tests](../tools/extensions.test.mjs)

## Compare two builds

1. Add the baseline and the candidate to the same Studio project. Wait for analysis to finish on both.
2. Open **Tools → Build comparison**. Check the names and short SHA-256 values in the two selectors. The swap button reverses the comparison.
3. Expand **File details** for the full hashes, sizes, architecture and entry point. Pick **Sections**, **Functions**, **Imports** or **Exports**. Search by name, segment, relative address or function signature. Filter by change type. ↑ and ↓ continue across pages. Expand a row to review its source values.
4. **Save comparison** exports the complete comparison as `rmx-build-review-v1` JSON, including rows outside the current filter. It includes filenames, hashes, names, locations and available signatures. It excludes original bytes, notes, display aliases, chat and credentials. Review it before sharing.

A file hash represents the entire indexed file. Section hashes cover only the stored bytes measured during analysis. A file can change even if all sections match. Older indexes and zero-fill sections may have no content hashes. Compare again after analyzing fresh copies to get new section digests.

### How the comparison works

Studio pairs sections by segment and section name. It pairs named functions by their analysis names, ignoring project aliases. It pairs imports and exports by name. The report shows totals and combined sizes for unnamed functions and generated names such as `FUN_00100010`, without guessing which functions correspond. A renamed symbol can appear as a removal and an addition.

| Status | Meaning |
| --- | --- |
| `added` or `removed` | A name occurs on one side of the available complete index. |
| `moved` | A relative address or file offset changed without another detected change. |
| `changed` | At least one comparable field changed, possibly together with the location. |
| `same` | Comparable index fields agree. For sections, both stored content hashes must also agree. Function records can match even if their instructions differ. |
| `unknown` | Ambiguous name, incomplete opposite index or missing comparison data with no visible change in other fields. |

Relative addresses use each image base and 64-bit integer arithmetic. Old and new section flag arrays are compared in sorted order. Function comparison uses indexed signature, size, external flag and relative address. A file comparison can be useful even with stripped symbols because file digests, section sizes, stored contents and available imports and exports remain visible.

When both indexes include a complete `body_sha256` for a uniquely named function, Studio also checks the bytes Ghidra read from the loaded program. A difference adds `body` to the row’s `fields` and sets `status` to `changed` even if the sizes and signatures match. The comparison excludes both digest values. A missing or incomplete digest on either side leaves only the index fields for that pair. Relocations can change the loaded bytes. Confirm any behavioral claim with the displayed code and relevant examples.

A missing function size, unusable address or signature on just one side prevents an index match. Reviewers can [select a unique location](REVIEWS.md#cite-an-exact-line) for a repeated name. Manual choices stay in the review notebook. The comparison and its aggregates keep the original ambiguity.

## Install a report

Open **Extensions → Add example** to install and enable the built-in report. **Save example** uses the current interface language. To try a file, select the [example JSON](../examples/build-health.json) with **Import JSON**. Imported reports start disabled. Read the metric definitions and turn on **Enabled** to compute them in the current comparison. Switch the checkbox off to stop updates. **Remove** deletes the stored definition and leaves project files untouched.

| Task | Command | JSON format |
| --- | --- | --- |
| Install the same report elsewhere | **Export definition** | `rmx-report-v1` |
| Keep the measured values, definition and two file hashes | **Save results** | `rmx-report-results-v1` |
| Recalculate metrics offline from all comparison rows | **Save comparison** | `rmx-build-review-v1` |

**Import JSON** accepts only the definition. A saved results file can include a valid definition, but Studio will never install it from the surrounding output. If you selected a results file by mistake, use **Export definition** on the original report.

Extensions are declarative. Studio has no code-loading hook for a manifest. It uses the existing comparison in memory and exposes no filesystem, process, provider, scripting or network capability. Only definitions and enable switches are kept under `rmx-reports-v1` in local preferences. Use **Export definition** to keep a copy across machines or browser profiles.

The list can hold eight definitions and must stay below 8,192 UTF-8 bytes of compact JSON. Leave one spare byte per enabled report because `false` is longer than `true`. If the switch cannot be saved at this limit, the report stays enabled. Export a definition, verify your copy and remove it from the list to free space.

To recognize a new kind of file in Deep Analysis, try the [source-level format exercise](adding-a-format.md). Report definitions use an existing comparison.

### Recover local reports

If storage is temporarily unavailable, restore access and choose **Reload list**. A failed read leaves the saved list untouched. Before writing an edit, Studio checks whether another window already changed the stored text. If so, it shows the current list. Review it and repeat the edit if needed. This check does not lock concurrent windows.

An incompatible list leaves every report inactive. Studio lists the individual v1 definitions it can validate and identifies skipped positions. **Export definition** saves each one separately, including reports that share an ID. Use **Recover readable reports…** only when the listed definitions are the ones you want to keep. Confirmation replaces the original list, discards all unreadable records and disables every restored report. **Cancel** leaves the list unchanged.

If there are more than eight entries, check every page. Duplicate IDs and excess size can also prevent a single recovery. Save each useful definition separately before confirming **Reset unreadable report list…**. Reset discards the entire original list. To keep data from a newer version, leave the list untouched and reopen it in a compatible Studio.

## Public API v1

The SDK is a standalone ECMAScript module. This example runs from the project root with Node.js 22 or later. Set the file argument to a saved comparison.

```sh
node --input-type=module - ./build-review.json <<'JS'
import {readFileSync} from 'node:fs'
import {parseReport, runReport, maxManifestBytes} from './port/independent/web/release-diff.js'
const bytes = readFileSync('examples/build-health.json')
if (bytes.length > maxManifestBytes) throw new TypeError('4096 B')
const report = parseReport(new TextDecoder('utf-8', {fatal: true}).decode(bytes))
const comparison = JSON.parse(readFileSync(process.argv[2], 'utf8'))
console.log(runReport(report, comparison))
JS
```

Use `defineReport(object)` to construct a validated manifest or `parseReport(text)` to read one. Both return a fresh object and throw a `TypeError` for unsupported versions, unknown fields or invalid values. When reading a file, the decoder above checks UTF-8 and consumes a leading byte order mark before `parseReport` receives the text. Use unique JSON keys and serialize with `JSON.stringify` before import. `exampleReport()` returns a working definition. `exampleReport(true)` uses Russian labels.

```json
{
  "format": "rmx-report-v1",
  "id": "storage-review",
  "title": "Build size",
  "metrics": [
    {"label": "New exports", "group": "exports", "operation": "count", "statuses": ["added"]},
    {"label": "Text bytes", "group": "sections", "operation": "bytesDelta", "contains": "text"}
  ]
}
```

| Field | Contract |
| --- | --- |
| `format` | Exactly `rmx-report-v1`. UTF-8 file limit of 4,096 bytes including whitespace and any leading byte order mark. |
| `id` | Unique 1–48 character identifier, starting with an ASCII lowercase letter, followed by lowercase letters, digits, dots or hyphens. |
| `title` | Display label, 1–80 characters. |
| `metrics` | One to eight records, each with a unique `label` of 1–80 characters, a `group` and an `operation`. |
| `group` | `sections`, `functions`, `imports` or `exports`. |
| `operation` | `count` counts matched rows. `bytesDelta` sums candidate minus baseline byte counts for sections or functions. Results for unresolved byte totals are null. Overlapping regions may contribute more than once. |
| `statuses` | Optional nonempty list of distinct status values from the table above. Omit to include all rows. |
| `contains` | Optional literal case-insensitive name fragment of 1–80 characters. No regular expressions. |

To measure a single function, start with a `count` metric using its name fragment and all statuses. Check the matching row in **Functions**. A count of one for `pages` can still refer to `load_pages`. Reuse the filter for `bytesDelta` only after checking the name. A zero delta can mean equal sizes or no matches. **Unavailable** means that the byte total could not be established. A dash appears before the report is enabled or the comparison loads.

Use `compareBuilds(before, after)` for direct integration. Each argument is a Studio binary record with `name`, `size`, `sha256`, `metadata` and its separate analysis `functions` array. Set `clipped: true` for an incomplete function index. The resulting comparison has a `groups` object keyed by group name. Each group has `before`, `after`, `counts` and `rows`. `runReport(definition, comparison)` returns the extension ID, title and ordered metrics. Each metric includes its label, operation, numeric value or null, and a partial-data flag. Reports always use the full comparison, independent of UI filters.

In the current SDK an explicit `clipped: false` permits a complete function index of exactly 60,000 entries. Older indexes without the flag are treated as potentially incomplete at that limit. The SDK checks the groups used by the report, including status values, per-status counts and side totals. A damaged count or unfamiliar status raises a `TypeError` with the field path. If a group contains incomplete evidence, its metrics carry `partial: true` even when a visible size change can still be measured.

Manifest arrays must have an entry at every index. Labels are distinct after trimming and Unicode NFC normalization. The 80-character limit for `title`, `label` and `contains` uses JavaScript string length in UTF-16 units. A single 📝 takes two units. Unpaired surrogate code units are invalid. The file importer checks UTF-8 before parsing JSON. Run `node --test tools/extensions.test.mjs` from the project root for examples of accepted and rejected inputs.

## Сравнение сборок и расширения

1. Добавьте две сборки в один проект Studio. После анализа откройте **Инструменты → Сравнение сборок**. Выберите исходную и новую версию. Стрелка меняет их местами.
2. Раскройте сведения о файлах, чтобы сверить SHA-256 и размеры. Вкладки показывают секции, именованные функции, импорты и экспорты. Выберите тип изменения или найдите запись по имени. Раскройте строку для просмотра значений обеих сборок.
3. В **Расширениях** нажмите **Добавить пример** либо загрузите [файл JSON](../examples/build-health.json). Проверьте метрики и включите импортированный отчёт. Его можно отключить, сохранить отдельно и удалить. Расширения описывают вычисления над текущим сравнением и не запускают сторонний код.
4. **Сохранить сравнение** выгружает все записи, даже скрытые фильтром. Перед передачей проверьте имена, хеши и сигнатуры. Исходных байтов, заметок и переписки в отчёте нет. **Сохранить результаты** записывает метрики, определение расширения и хеши двух файлов.

[Учебный пример на Python](adding-a-format.md) показывает, как распознать новый тип файла в описи Deep Analysis. JSON-отчёт работает с уже готовым сравнением сборок.

### Как перенести отчёт

**Добавить пример** сразу включает встроенный отчёт. **Скачать пример** сохраняет его на языке интерфейса. Для переноса своего расширения нажмите **Сохранить расширение**, затем в другом профиле выберите **Загрузить JSON**. Импорт принимает только `rmx-report-v1` в UTF-8 размером до 4 096 байт вместе с пробелами и возможным маркером BOM. Файл результатов `rmx-report-results-v1` и полное сравнение `rmx-build-review-v1` предназначены для проверки и повторных расчётов. Вложенное в результаты описание автоматически не устанавливается.

Установленные описания и признаки включения хранятся локально в `rmx-reports-v1`. В списке может быть до восьми отчётов. Весь список в компактном JSON должен занимать меньше 8 192 байт в UTF-8. Оставьте по одному свободному байту на каждый включённый отчёт, поскольку `false` длиннее `true`. Если для записи не хватит места, отчёт останется включённым. Сохраните одно расширение отдельно, проверьте копию и удалите его из списка, чтобы освободить место.

Если хранилище временно недоступно, восстановите доступ и нажмите **Прочитать заново**. Перед записью Studio проверяет, изменилось ли содержимое с момента чтения. Если другое окно уже сохранило изменения, сверьте новый список и при необходимости повторите действие. Эта проверка не блокирует параллельную запись из других окон.

### Как восстановить отчёты

Если список несовместим с текущей версией, Studio не активирует отчёты. Для каждого проверенного описания v1 доступна команда **Сохранить расширение**. Номера пропущенных записей видны отдельно. Если хотите оставить только доступные описания, нажмите **Восстановить доступные отчёты…** и проверьте состав списка. Подтверждение заменит исходный список, отбросит нечитаемые записи и отключит все восстановленные отчёты. **Отмена** оставит исходный список без изменений.

Если записей больше восьми, просмотрите все страницы. Повторы ID и превышение объёма также могут помешать восстановлению всего списка. Сохраните нужные описания по одному, прежде чем подтверждать **Сбросить нечитаемый список…**. Сброс удалит весь исходный список. Если нужны данные новой версии, оставьте список без изменений и откройте его в совместимой Studio.

### Как интерпретировать метрики

Чтобы измерить одну функцию, сначала посчитайте строки через `count` с фильтром `contains` по имени и всеми статусами. Во вкладке **Функции** сверьте точное имя. Например, единственным совпадением для `pages` может оказаться `load_pages`. У `bytesDelta` ноль возможен и при равных размерах, и при отсутствии совпадений. Метка **Недоступно** означает, что не удалось определить итоговую разницу размеров. Прочерк появляется до включения отчёта или загрузки сравнения.

Хеш секции учитывает сохранённые байты. В старых проектах и секциях без данных на диске он может отсутствовать. Тогда Studio не утверждает совпадение содержимого. Для функций сопоставляются имена из анализа, сигнатуры, размеры и относительные адреса. Совпадение этих полей не доказывает, что поведение одинаковое. Дубли имён остаются неоднозначными, а для функций с автоматически созданными именами приводится сводка.

Когда в обоих индексах есть полный `body_sha256` функции с однозначным именем, Studio также проверяет байты, прочитанные Ghidra в загруженной программе. При различии даже у функций одинакового размера появится статус `changed` и отметка `body` в массиве `fields`. Сами хеши тел функций в сравнение не попадают. При отсутствии хотя бы одного хеша остаётся сравнение по индексу. Из-за перемещения адресов байты могут измениться при прежнем поведении. Сверьте код и подходящие примеры.

В текущей сборке поиск учитывает имя, сегмент, сигнатуру и относительный адрес. ↑ и ↓ переходят между страницами. Для одинаковых имён можно [выбрать точную позицию в разборе](REVIEWS.md#как-сослаться-на-точную-строку). В общей статистике такая строка по-прежнему неоднозначна. При исчезновении одного файла сохранённая пара не заменяется другой.

При импорте Studio проверяет UTF-8. Если читаете файл через Node.js, проверьте размер в байтах и передайте текст из `TextDecoder` в `parseReport` по [примеру выше](#public-api-v1). Так некорректная последовательность байтов вызовет ошибку, а начальный BOM не попадёт в JSON. Используйте уникальные ключи объекта.

SDK проверяет обязательные поля, непрерывность массивов и уникальность названий метрик после нормализации NFC. Для `title`, `label` и `contains` действует предел в 80 единиц UTF-16. Например, 📝 занимает две единицы. В сохранённом сравнении проверяются статусы, количество строк и итоговые числа учтённых записей в нужных группах. Признак `partial: true` означает неполные данные. Например, разницу размеров можно посчитать даже при отсутствии хеша секции. Без достоверных размеров результат будет `null`. Примеры проверок запускаются из корня проекта командой `node --test tools/extensions.test.mjs`.

## Review exporter · Экспорт разбора

[Studio Next build 21](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/studio-v2.0.0-next.21) accepts the optional field `"exporter": {"format":"rmx-evidence-v1","output":"json"}`. See [the complete definition](../examples/review-export.json) and [review workflow](REVIEWS.md). An enabled report adds a manual preview button to the saved review. The only outputs are `json` for [Reader RC 2](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/v2.0.0-rc.2) and `html` for offline reading. The extension receives no file handles, executable templates or permission to include excerpts. The user inspects and saves the exact payload. Reports without this field keep their v1 behavior. Earlier Studio builds reject the unfamiliar field. Remove it to use just the metrics there.

В Studio Next начиная со сборки 21 необязательный параметр `exporter` добавляет кнопку предпросмотра в сохранённый разбор. Поддерживаются только JSON для Reader RC 2 и автономный HTML. [Пример расширения](../examples/review-export.json) · [Как вернуть отзыв](REVIEWS.md#разбор-двух-сборок). Автор сам решает, добавлять ли фрагменты, и проверяет содержимое. Для старой Studio удалите поле `exporter`. Метрики SDK v1 останутся доступны.
# Состояние SDK в Studio 24

Доступный интерфейс расширений поддерживает декларативные отчёты.
Произвольный исполняемый код и доступ расширения к сети или файловой
системе не предоставляются. Изолированные панели и визуализации остаются
задачей дальнейшей разработки. См. [состояние реализации](../IMPLEMENTATION_STATUS.md).
