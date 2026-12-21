# Move a Studio library or go back

[Русская инструкция](#перенос-библиотеки-в-studio-20-rc-1-на-mac-и-возврат-к-прежней-версии) · [Compatibility](COMPATIBILITY.md) · [Privacy](../PRIVACY.md)

**To keep conversations, copy the whole library.** A project export moves files, annotations and project state. It omits the full conversation history. A map or a manifest carries less information.

**Studio Next build 21.** Save each [build review](REVIEWS.md) and wait for **Saved locally**. Close Studio before backing up the entire library to keep the notebook and replies. Legacy project exports omit the notebook. A review package shares one revision with Reader and cannot restore a notebook. Keep the original library until you have checked your saved reviews after reopening.

## Before opening RC 1

1. Save your documents and quit the earlier app with ⌘Q. Make a backup while it is closed. Keep that app. Allow space for another copy.
2. Choose the library with your most recent work. If you edited a 1.5 copy in the 2.0 preview, choose that preview copy. Choosing 1.5 returns to its earlier state.
3. Open Studio RC 1 and choose the appropriate copy. Hold Option at launch to show the picker again. **File → Change Library… → Choose at next launch** also brings it back.
4. Check an existing project, its original file entry, an old message, a recent message, a bookmark and a draft. Reopening identical bytes as a new file creates a separate conversation. Confirm **Local only** before enabling any provider.
5. Quit and reopen RC 1. Reusing an existing RC copy preserves its new edits. The two libraries evolve separately.

| Source under `~/Library/Application Support/` | Destination under `ReverseMaxxing Studio RC/` |
| --- | --- |
| `ReverseMaxxing/` | `From 1.5/` |
| `ReverseMaxxing Studio/` | `From 1.6/` |
| `ReverseMaxxing Studio 2/Library/` | `From Preview Library/` |
| `ReverseMaxxing Studio 2/From 1.5/` | `From Preview 1.5/` |
| `ReverseMaxxing Studio 2/From 1.6/` | `From Preview 1.6/` |
| New library | `Library/` |

The copy checks the database, file contents and message relationships. It leaves the source separate. Provider settings may carry over. Permission to use a model is reset. If a copy is cancelled or fails, quit the previous version, check available space and retry from the picker. Keep the source and any completed copies intact. [The recovery section below](#отмена-и-восстановление-после-ошибки) describes interrupted copies.

## Move one project or review notes

- **Export** writes a portable JSON containing the original file bytes. On another machine choose **Open project**. Treat all exports as potentially sensitive.
- **Manifest → Export for 1.5** checks the older file formats, JSON size, layout limit and supported draft fields. Studio refuses a transfer it cannot represent. Use the regular export in that case.
- **Library → Review notes** matches a Reader manifest or portable project against existing files. Inspect differences, select changes and confirm. **Undo** is available in the open review. If another edit has intervened, reopen the preview to protect the newer change. The review leaves the file and conversation records in place.
- To send just a lesson record, use **Playground → Progress**. For a project-free classroom example, save the lesson as Markdown. See the [export table](../PRIVACY.md).

### Recover an earlier transfer

Keep the original document and library. Work on a copy and give every export a new name.

- **Project rejected near 100 MiB.** Use a Studio build with the 108 MiB importer to open the original v2 copy. The limit is 113,246,208 UTF-8 bytes before compression, including each separately Base64-encoded file, padding, notes and settings. The shared schema still limits raw data to 64 MiB across 100 files and 10,000 notes per file. Export for 1.5 has a separate 96 MiB limit.
- **Larger project.** Keep the open Reader tab or source library intact. Save a manifest if it fits, export lesson progress separately, and create smaller projects from copies of the originals. Review notes against each receiving file. Keep the full library for conversations and settings. A rejected write leaves the previous copy intact.
- **Missing 1.5 notes.** Choose **Library → Review notes** and select the untouched manifest. Check the receiving names, addresses and comments. Studio reads notes on file entries and notes keyed by file ID. It reports ambiguous or unsupported records and the reason. Resolve conflicts in a separate copy before retrying. Repeating an unchanged review adds no duplicates.
- **Integer metadata.** Values remain JSON integer tokens. Studio sends the serialized export directly to the writer. Reader uses a browser with JSON source access and raw JSON support for large integers. A past export that already rounded a value cannot restore its missing digits. Re-export from the original library or intact JSON.

### Find and correct a saved note

1. Select a project in **Library → Search notes**. Search the comment, file name, function label or hexadecimal address. Try **Bookmarks only**. You can also type text in **⌘K** and select **Search project notes for this text**.
2. Press Enter in the search field to focus the first available **Open in Studio** button. Press Enter again to open it. Studio checks the file record and address. A missing or ambiguous function leaves the note readable in the list.
3. Edit the note and press **⌘S**. Reopen **Note** to undo or redo the saved change. The window remembers up to 32 changes across the library, including bookmark toggles. A new save replaces any redo steps for that function. Unsaved text temporarily disables these buttons. A newer edit in another window prevents an outdated undo.

Exit clears this history. **Review notes** has its own undo while the review stays open. Keep the original project if you need a longer rollback window.

## Roll back

Save changes, quit RC 1 and reopen the earlier app with its original library. Check the conversation in the original file entry. RC-only changes stay in the separate RC directory. To resume them, quit the earlier app and reopen the existing RC copy. Back up each library as a complete folder while all versions are closed. Do not replace an older database with a newer one or point two running versions at one directory.

---

# Перенос библиотеки в Studio 2.0 RC 1 на Mac и возврат к прежней версии

**Для сохранения переписки выбирайте копию всей библиотеки.** В переносимом JSON отдельного проекта есть файлы, заметки и состояние проекта. История разговоров остаётся в библиотеке и связана с прежними записями файлов.

**Studio Next, сборка 21.** Сохраните [разборы сборок](REVIEWS.md#разбор-двух-сборок), дождитесь отметки **Сохранено локально** и закройте Studio. Для сохранения блокнота и отзывов скопируйте всю библиотеку. В обычном экспорте проекта блокнота нет. Пакет для Reader содержит одну редакцию разбора. Сохраните оригинал библиотеки, пока не проверите разборы в копии.

RC 1 работает в собственной папке. Если вы продолжали работу в Preview после перехода с 1.5 или 1.6, выбирайте **копию Preview**. При выборе исходной 1.5 или 1.6 вы увидите состояние той версии без последующих правок из Preview.

## Первый запуск

1. Сохраните правки и завершите прежнее приложение через ⌘Q. Дождитесь окончания записи. Сохраните прежнее приложение и его папку данных. Если у вас нет резервной копии, сделайте её при закрытом приложении.
2. Откройте RC 1. В окне **Какую библиотеку открыть?** выберите источник из таблицы и нажмите **Открыть**. При отсутствии окна удерживайте ⌥ во время запуска. Из самого приложения выбор доступен через **Файл → Сменить библиотеку… → Выбрать при запуске** и повторный запуск.
3. Откройте знакомый проект и прежнюю запись файла. В истории загрузите ранние сообщения. Проверьте последние реплики, закладки, заметки и черновик. Повторная загрузка тех же байтов как нового файла создаёт отдельную запись.
4. Следующий запуск открывает готовую копию. Можно создать отдельные копии разных источников. Повторный выбор готовой библиотеки открывает её с сохранёнными правками. Данные между версиями не синхронизируются.

Через **Файл → Показать данные ReverseMaxxing в Finder** можно увидеть активную папку. Пути источников указаны относительно `~/Library/Application Support/`, папки RC находятся внутри `~/Library/Application Support/ReverseMaxxing Studio RC/`.

| Выбор при первом запуске | Исходная папка | Папка RC |
| --- | --- | --- |
| Создать копию из 1.5 | `ReverseMaxxing/` | `From 1.5/` |
| Создать копию из 1.6 | `ReverseMaxxing Studio/` | `From 1.6/` |
| Создать копию Preview · Новая | `ReverseMaxxing Studio 2/Library/` | `From Preview Library/` |
| Создать копию Preview · 1.5 | `ReverseMaxxing Studio 2/From 1.5/` | `From Preview 1.5/` |
| Создать копию Preview · 1.6 | `ReverseMaxxing Studio 2/From 1.6/` | `From Preview 1.6/` |
| Новая библиотека 2.0 | Пустая библиотека | `Library/` |

## Как вернуться к исходной версии

1. Сохраните новые документы в RC и завершите её через ⌘Q. Оставьте каталог RC на месте.
2. В Finder откройте сохранённую сборку 1.5, 1.6 или Preview. В Preview при необходимости удерживайте ⌥ и выберите ту же библиотеку, которую копировали. Старые версии откроют собственные данные. Подмена SQLite или перемещение папок не требуется.
3. Проверьте историю в исходном проекте. Новые сообщения и правки, сделанные только в RC, остаются в её копии. Если вы продолжите работу в прежней версии, её новые правки останутся в оригинале.
4. Для возвращения в RC завершите старую версию и выберите готовую копию RC. В ней сохранены правки из шага 1. Автоматического объединения двух историй нет. Для резервного хранения обеих версий сохраняйте обе папки целиком при закрытых приложениях.

## Что сохраняется

- Копируется вся база SQLite, включая проекты, записи о файлах, заметки, закладки, черновики и историю сообщений с их порядком, ролями, временем и связанными данными. Старые сообщения без привязки к файлу сохраняются в базе. У двух проектов с одинаковым файлом остаются разные переписки.
- Файлы из базы копируются в отдельную папку `artifacts`. Одинаковое содержимое занимает место один раз. Копируются настройки окна из `workspace.json` и сохранённые JSON-записи кэша соответствующих файлов.
- Сохраняется выбор провайдера. В копии сбрасывается прежнее разрешение на запросы к моделям, по умолчанию действует режим **Только на Mac**. Помощник переноса не обращается к связке ключей, внешнему API или модели.
- Служебные журналы, рабочие каталоги анализатора, системный кэш Java и файлы без записи в библиотеке остаются в исходной папке.

## Отмена и восстановление после ошибки

Во время копирования нажмите **Отменить перенос** или Esc. Дождитесь остановки. Пока готовая копия не получила своё имя, отмена убирает временные данные и оставляет оригинал на месте. При следующем запуске можно выбрать источник снова. Если завершающее переименование уже состоялось, приложение сохранит готовую копию.

Существующая папка назначения не перезаписывается. Не удаляйте прежнюю библиотеку, журналы SQLite или папку с уже сделанными правками. Если старая версия завершилась аварийно, снова откройте её и завершите штатно. Проверьте свободное место и повторите выбор через ⌥. При повторной ошибке сохраните оригинал и резервную копию до выяснения причины.

Приложение проверяет журналы и блокировку записи, размер и целостность базы, контрольные суммы файлов и изменения за время копирования. Файлы сначала попадают во временную папку. Только после успешной проверки эта папка получает имя новой библиотеки. При обычной ошибке временные файлы удаляются. Если процесс принудительно остановлен, в папке RC может остаться скрытая временная папка `.rmx-copy-…`. Приложение её не открывает. Такая папка может содержать данные проекта и переписку. Храните её с теми же мерами конфиденциальности, что и остальную библиотеку.

| Ограничение переноса | Значение |
| --- | ---: |
| Вся копия вместе с базой | 64 ГиБ |
| База `library.sqlite3` | 8 ГиБ |
| Один файл или запись кэша | 1 ГиБ |
| `workspace.json` | 1 МиБ |
| Число файлов с учётом базы | 200 000 |

Нужно место для самостоятельной копии, служебных данных файловой системы и запаса не менее 8 МиБ. Учитывайте дополнительное место для работы с проектами после переноса. Ссылки вместо базы, используемых файлов, их папок или настроек и несогласованные записи прерывают перенос. Закрывайте старую версию на всё время копирования. Открытое приложение без активной записи может не держать блокировку.

## Воспроизводимая проверка для разработчиков

Из корня исходников с Python 3.12 или новее выполните

```sh
python3 -I -B -X utf8 -m unittest discover -s tests -p test_migration.py -v
```

Тесты создают временные библиотеки и проверяют историю, открытый журнал, конкурирующую запись, недостаток места, повреждённые файлы, отмену и повторный запуск. Для проверки финального приложения на Mac нужны четыре доверенные локальные сборки и графический сеанс. Подставьте пути к приложениям. Не передавайте папки с данными.

```sh
RC="/path/to/RC/ReverseMaxxing.app"
"$RC/Contents/Resources/python/bin/python3.12" -IBS -X utf8 -m unittest discover -s tests -p test_migration.py -v
python3 -B port/check_libraries.py \
  "/path/to/1.5/ReverseMaxxing.app" "/path/to/1.6/ReverseMaxxing.app" "$RC" \
  --from-preview "/path/to/Preview/ReverseMaxxing.app" \
  --require-current-helper --check-cancel-window --evidence build/migration-final
```

Результат полного прогона — `Library checks passed: 5`. Флаг `--require-current-helper` требует побайтного совпадения упакованного `migrate.py` с исходником. Для снимков окна указывайте новую папку `--evidence` при каждом прогоне. Один путь можно проверить отдельно с параметром `--only` и значением `1.5`, `1.6`, `preview`, `preview-1.5` или `preview-1.6`.

Проверка работает с временными учебными профилями через 127.0.0.1. Прежние сборки создают исходные проекты. Два пути Preview проходят через настоящий помощник копирования сборки 18. В системном окне выбора тест нажимает «Выйти», проверяет отсутствие копии, заново открывает окно, выбирает источник и нажимает «Открыть». Для теста используется отдельная папка. Настройка библиотеки пользователя при запуске не меняется. Сценарий открывает копию в окне WebKit RC, загружает раннюю и последнюю страницы истории и сверяет данные обоих проектов. Затем меняет заметку и черновик, проверяет конфликт записи, отказ от отправки и ответ встроенной справки в режиме «Только на Mac».

Для проверки возврата запускается служба прежней сборки на прежнем учебном профиле. Она повторно читает исходные проекты и сохраняет независимые изменения. Начальная история и дополнительные тестовые реплики для прежних версий записываются в закрытую учебную базу без обращения к моделям. После перезапуска обеих версий проверяются разные истории, заметки, черновики, исходные байты и отсутствие переписки в переносимом JSON.

Сигнал отмены проверяется на отдельном процессе упакованного помощника. Флаг `--check-cancel-window` дополнительно вызывает действие кнопки «Отменить перенос» в системном окне во время копирования. Проверяются завершение процесса, неизменность оригинала и отсутствие незавершённой копии. Для проверки кнопки macOS вручную используйте отдельную тестовую учётную запись с учебными данными достаточного объёма. Отмените первый перенос, проверьте, что оригинал открывается, затем повторите перенос и сверьте первые и последние сообщения.
