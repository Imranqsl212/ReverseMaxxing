# Build comparison and local report SDK

[Русский](#сравнение-сборок-и-расширения) · [Example report](../examples/build-health.json) · [SDK source](../port/independent/web/release-diff.js) · [Tests](../tools/extensions.test.mjs)

## Compare two builds

1. Add the baseline and the candidate to the same Studio project. Wait for analysis to finish on both.
2. Open **Tools → Build comparison**. Check the names and short SHA-256 values in the two selectors. The swap button reverses the comparison.
3. Expand **File details** for the full hashes, sizes, architecture and entry point. Pick **Sections**, **Functions**, **Imports** or **Exports**. Filter by name or change type. Expand a row to review its source values.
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
| `unknown` | Ambiguous name, incomplete opposite index or missing section checksum with no visible change in other fields. |

Relative addresses use each image base and 64-bit integer arithmetic. Old and new section flag arrays are compared in sorted order. Function comparison uses indexed signature, size, external flag and relative address. It cannot establish behavioral equivalence. Project aliases do not take part in matching. A file comparison can be useful even with stripped symbols because file digests, section sizes, stored contents and available imports and exports remain visible.

## Install a report

Open **Extensions → Add example** or import the [example JSON](../examples/build-health.json) with **Import JSON**. Imported reports start disabled. Read the metric definitions and turn on **Enabled** to compute them in the current comparison. Switch the checkbox off to stop updates. **Export definition** saves a reusable extension. **Save results** saves that definition, aggregate metrics and the two file hashes. **Remove** deletes the stored definition and leaves project files untouched.

Extensions are declarative. Studio has no code-loading hook for a manifest. It uses the existing comparison in memory and exposes no filesystem, process, provider, scripting or network capability. Only definitions and enable switches are kept under `rmx-reports-v1` in local preferences. The catalog holds up to eight definitions and must fit in 8 KiB of compact JSON. Use **Export definition** to keep a copy across machines or browser profiles.

## Public API v1

The SDK is a standalone ECMAScript module. This example runs from the project root with Node.js 22 or later. Set the file argument to a saved comparison.

```sh
node --input-type=module - ./build-review.json <<'JS'
import {readFileSync} from 'node:fs'
import {parseReport, runReport} from './port/independent/web/release-diff.js'
const report = parseReport(readFileSync('examples/build-health.json', 'utf8'))
const comparison = JSON.parse(readFileSync(process.argv[2], 'utf8'))
console.log(runReport(report, comparison))
JS
```

Use `defineReport(object)` to construct a validated manifest or `parseReport(text)` to read one. Both return a fresh object and throw a `TypeError` for unsupported versions, unknown fields or invalid values. Serialize with `JSON.stringify` before import. `exampleReport()` returns a working definition. `exampleReport(true)` uses Russian labels.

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
| `format` | Exactly `rmx-report-v1`. UTF-8 file limit of 4,096 bytes. |
| `id` | Unique 1–48 character identifier, starting with an ASCII lowercase letter, followed by lowercase letters, digits, dots or hyphens. |
| `title` | Display label, 1–80 characters. |
| `metrics` | One to eight records, each with a unique `label` of 1–80 characters, a `group` and an `operation`. |
| `group` | `sections`, `functions`, `imports` or `exports`. |
| `operation` | `count` counts matched rows. `bytesDelta` sums candidate minus baseline byte counts for sections or functions. Results for unresolved byte totals are null. Overlapping regions may contribute more than once. |
| `statuses` | Optional nonempty list of distinct status values from the table above. Omit to include all rows. |
| `contains` | Optional literal case-insensitive name fragment of 1–80 characters. No regular expressions. |

Use `compareBuilds(before, after)` for direct integration. Each argument is a Studio binary record with `name`, `size`, `sha256`, `metadata` and its separate analysis `functions` array. Set `clipped: true` for an incomplete function index. The resulting comparison has a `groups` object keyed by group name. Each group has `before`, `after`, `counts` and `rows`. `runReport(definition, comparison)` returns the extension ID, title and ordered metrics. Each metric includes its label, operation, numeric value or null, and a partial-data flag. Reports always use the full comparison, independent of UI filters.

## Сравнение сборок и расширения

1. Добавьте две сборки в один проект Studio. После анализа откройте **Инструменты → Сравнение сборок**. Выберите исходную и новую версию. Стрелка меняет их местами.
2. Раскройте сведения о файлах, чтобы сверить SHA-256 и размеры. Вкладки показывают секции, именованные функции, импорты и экспорты. Выберите тип изменения или найдите запись по имени. Раскройте строку для просмотра значений обеих сборок.
3. В **Расширениях** нажмите **Добавить пример** либо загрузите [файл JSON](../examples/build-health.json). Проверьте метрики и включите импортированный отчёт. Его можно отключить, сохранить отдельно и удалить. Расширения описывают вычисления над текущим сравнением и не запускают сторонний код.
4. **Сохранить сравнение** выгружает все записи, даже скрытые фильтром. Перед передачей проверьте имена, хеши и сигнатуры. Исходных байтов, заметок и переписки в отчёте нет. **Сохранить результаты** записывает метрики, определение расширения и хеши двух файлов.

Хеш секции учитывает сохранённые байты. В старых проектах и секциях без данных на диске он может отсутствовать. Тогда Studio не утверждает совпадение содержимого. Для функций сопоставляются имена из анализа, сигнатуры, размеры и относительные адреса. Совпадение этих полей не доказывает, что поведение одинаковое. Дубли имён остаются неоднозначными, а для функций с автоматически созданными именами приводится сводка.

## Review exporter · Экспорт разбора

[Studio Next build 21](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/studio-v2.0.0-next.21) accepts the optional field `"exporter": {"format":"rmx-evidence-v1","output":"json"}`. See [the complete definition](../examples/review-export.json) and [review workflow](REVIEWS.md). An enabled report adds a manual preview button to the saved review. The only outputs are `json` for [Reader RC 2](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/v2.0.0-rc.2) and `html` for offline reading. The extension receives no file handles, executable templates or permission to include excerpts. The user inspects and saves the exact payload. Reports without this field keep their v1 behavior. Earlier Studio builds reject the unfamiliar field. Remove it to use just the metrics there.

В Studio Next начиная со сборки 21 необязательный параметр `exporter` добавляет кнопку предпросмотра в сохранённый разбор. Поддерживаются только JSON для Reader RC 2 и автономный HTML. [Пример расширения](../examples/review-export.json) · [Как вернуть отзыв](REVIEWS.md#разбор-двух-сборок). Автор сам решает, добавлять ли фрагменты, и проверяет содержимое. Для старой Studio удалите поле `exporter`. Метрики SDK v1 останутся доступны.
