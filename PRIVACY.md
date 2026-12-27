# Privacy and data handling

**Studio starts in Local only for new libraries and copies made from 1.5, 1.6 or Preview.** The app can import a file, explain a function, build a map, teach a lesson and save work without a model. Local only blocks cloud providers, local Ollama, the Codex CLI and the assistant’s Keychain operations.

[Русская версия](#приватность-в-reversemaxxing) · [What exports contain](#choose-what-to-share) · [Move or restore a library](docs/MIGRATION.md) · [Reporting](SECURITY.md)

[Website and challenge privacy](docs/site/PRIVACY.md) covers hosting requests and the shared challenge URL.

### Studio Next preview

Windows and Linux use a browser on the same computer. The browser can keep history and a temporary session in the open tab. Choose **Quit Studio** to stop the local service. API keys for this mode stay in server memory until the session ends. Report extensions are JSON definitions. The original build comparison can export file names, hashes, symbols and locations. The [Studio 23 output report](#studio-23-output-comparisons) has a separate format. The optional model context can include type names, fields and branch counts. Check the request preview before sending it. First launch downloads runtime files from the vendors listed in the Studio download manifests.

Development builds save paired reviews and replies in the local project database. They are separate from older project and manifest exports. A review file includes user-entered text, the selected symbol or section, hashes, relative addresses, engine labels, a random review ID and an optional example. Pseudocode is opt-in for each export. Check the exact preview for private names or text you entered. Reader hashes relinked files locally. The return file contains the review and reply identifiers, review revision, two file hashes, decision and response text.

### Предпросмотр Studio Next

В Windows и Linux Studio открывается в браузере на том же компьютере. Браузер может сохранять историю посещений и временный сеанс во вкладке. Кнопка **Закрыть Studio** останавливает локальную службу. Ключ API хранится в её памяти до конца сеанса. Расширения отчётов хранятся в виде JSON. Прежний отчёт о сравнении сборок может содержать имена файлов, хеши, символы и адреса. В [отчёте о результатах Studio 23](#сравнение-результатов-в-studio-23) используется отдельный формат. Имена типов, поля и число ветвлений попадают в запрос к модели по выбору. Проверьте запрос перед отправкой. При первом запуске Studio загружает компоненты с сайтов поставщиков.

В версии для разработки разборы и отзывы сохраняются в локальной базе проекта отдельно от прежнего экспорта проектов и манифестов. Пакет содержит введённый текст, имя символа или секции, хеши, относительные адреса, версии движка, случайный ID разбора и необязательный пример. Псевдокод включается отдельно для каждого экспорта. Проверьте в предпросмотре имена и личные данные в тексте. Reader сверяет файлы локально. В ответ входят идентификаторы разбора и отзыва, редакция разбора, два хеша, решение и текст отзыва.

## Where data goes

| Edition | What runs | What remains |
| --- | --- | --- |
| One-file demo | JavaScript in your browser. The supplied artwork, C, compiler excerpts, map and fonts are embedded. | Calculations and opened maps live in the tab. Your downloads remain on disk. Opening a hosted page involves ordinary requests to that host. |
| Reader | Reader opens a temporary session at `127.0.0.1` in an installed browser. Your browser may retain the address in its history. Keep the session URL private. The browser sends selected program bytes to that process for file reading. No external model provider is built in. | Undo and redo can retain added file bytes in tab memory until the history entry is discarded or the tab closes. Saving excludes this history. Choosing a language writes `language-v1.txt`. Opting into a personal course writes `progress-v1.json`. [Locations, limits and recovery](docs/PLATFORMS.md) |
| Studio | The native window talks to a local Python service on loopback. It uses a session token, local database and private worker processes. Analysis reads your selected file locally. | The active library includes projects, original file copies, annotations, drafts, conversation records, analysis cache, preferences and diagnostic logs. |

No analytics account or automatic crash upload is part of these workflows. Other software such as your browser, extensions, backups, sync tools, OS, third-party services and installed command-line clients has separate behavior. Keep local addresses, tokens, exports and any diagnostics private. A browser’s location bar can reveal the Reader session address.

Studio searches saved notes through its local service. Search text travels in a request body and stays out of URLs. The Studio window remembers up to 32 note edits and bookmark changes in memory for undo and redo. Quitting clears that history. Saved notes and bookmarks persist in the library.

## Studio 23 output comparisons

The [local Studio 23 preview](docs/WIDTH.md) compares integer outputs without calling a model provider or executing the selected programs. The browser experiment uses its own recorded example. User files are handled by the local Studio workflow.

**Importing two folders.** Before you choose **Index both builds**, the picker prepares a list of relative paths and sizes. Its preview shows the first 20 entries per side. Starting the import sends the manifests and file data to Studio’s local service, first A and then B. The service inspects up to 4 KiB of each nonempty file to classify it. Inventory-only entries keep metadata. Recognized native images are copied for analysis. Folder names can appear in project titles. The [Deep store](docs/deep-index.md#preserve-the-original) contains the inventory, analysis results and progress in `deep-v1/index.sqlite3`, retained module bytes in `deep-v1/objects/` and pending transfers in `deep-v1/upload/`.

**Checking existing data.** The separate folder check in a comparison reads local files for hashing without creating projects. **Detach** removes that check from the current comparison. CSV and comparison JSON inputs are read in the panel. They can contain sensitive identifiers, measurements and code that appear on screen. Saving a position does not save a copy of the entire imported packet.

**Saving a note.** Under **Position and private notes**, saving stores a position, the text you entered and an optional listing line that you explicitly selected and added to the draft. The quotation includes its literal text, original line number, side, caller or supplier section, two module hashes and the call and function offsets. It can include private code. Reviewing a candidate in another listing leaves the saved text unchanged. A changed data fingerprint keeps the old position unavailable even if the line still matches.

These entries share the profile preference `rmx-width-v1` with a total limit of 32 entries and fewer than 8,192 UTF-8 bytes. Notes and quotations are each limited to 800 UTF-16 code units. The [Mac bridge](port/bridge.js) persists the preference in `workspace.json` in the active data directory. The [local browser launcher](port/desktop.py) saves it as `desktop.rmx-width-v1` in the library settings. If a preferences write fails, use **Retry** in **Display settings** before quitting.

**Removing data.** Choose **Remove** beside a saved entry to remove its position, note and quotation together. Clearing recent reading positions is a separate action. Neither stopping an import, pausing an index nor removing a note deletes the Deep projects. The comparison panel has no command to erase a Deep project. Avoid deleting individual objects that may be shared between projects. Review the [whole library](#control-retention), backups, clipboard and exported files separately. Removing an entry from the active profile cannot erase earlier copies.

## Optional models in Studio

1. **Allow models** enables provider setup for this library. This permission persists on relaunch. It does not by itself submit a prompt.
2. Check the exact destination, model, instructions and prompt before each submission. A question can include identifiers, addresses, constants and pseudocode. One-function requests omit notes and instruction listings by default. History and past summaries can be sensitive. Review any option to include them.
3. A whole-program Codex review can cover many functions. Each part needs its own confirmation. A stale or already-used approval cannot submit another request. Reviews time out after five minutes. Cancel to keep the current payload local.
4. **Local only** blocks new provider requests and stops active work. It cannot retract content already sent. A service or local CLI may retain requests under its own settings. A model reply or explanation can be incorrect even when the cited location matches.

Requests contain selected text. Studio keeps the binary itself local. Common home paths and some credential-like strings are masked on a best-effort basis. A filter cannot recognize every sensitive value. Inspect the preview. Your library can retain the original question. Saved API credentials use macOS Keychain, with separate provider and endpoint bindings. CLI sign-in is managed by the external client. A project export cannot transfer that sign-in.

## Choose what to share

| File or action | Contents and boundaries |
| --- | --- |
| **Copy position** in Studio 23 | Copies the comparison fingerprint, two side indices, interval and selected input. It omits paths, project names, notes and quotations. The clipboard can reveal the values and identify the comparison. |
| **Preview export → Save JSON** in Studio 23 | `studio-comparison.json` contains module hashes, available arithmetic models and offsets, selected values and traces, interval and summary. Excludes file names, paths, program bytes, source, listings, notes, quotations, chat and full measurement tables. Review even the numeric fields before sharing. |
| Pixel Lab Markdown | Inputs, calculations, comparison if used and classroom references. |
| Checked study sheet | Numeric references from the checked file. A matching supplied example can include its packaged C source and license. Excludes the conversation and personal source text. Addresses can still identify a program. |
| Lesson-only JSON | Lesson identifiers, exercise status, attempts and supported input values. Omits program bytes and editor drafts. |
| Map JSON | Function names, links, labels and addresses can reveal structure. Check all names before sharing. |
| Short manifest | Names, sizes, digests and annotations, without the original bytes. A full 1.5 manifest can also contain extracted strings, layout and listings. |
| Portable project, including export for 1.5 | Original files in Base64, notes, bookmarks and project state. Base64 offers no privacy. This is not a conversation backup. |
| Whole library | Keep private. Contains conversations and linked file records. Use a closed copy for backup or migration. |

## Control retention

Studio uses `~/Library/Application Support/ReverseMaxxing Studio RC/`. Pick the current directory from the File menu. The local SQLite database has no separate app-level encryption or scheduled expiry. **Display settings** lets you clear and disable saved reading positions. The recent list stores project and file identifiers, addresses and tabs for up to 24 projects. Closing an open preview does not erase previous exports.

Before removing a library, quit the app and verify a separate backup. Keep earlier libraries if you need rollback. Review saved credentials, the external CLI account, backups, logs and downloads separately. Deleting a local file cannot remove a recipient’s copy. For reproducible checks use [these tests](docs/TESTING.md) with synthetic examples and mock providers. No live account is required.

---

# Приватность в ReverseMaxxing

Studio Next и Reader 2.0.0 RC 2 · сборка 21 · [Проверки поведения](docs/TESTING.md) · [Главная](README.md)

[Передача данных](#какие-действия-передают-данные) · [Библиотека Mac](#что-хранится-на-mac) · [Экспорт](#экспорт-и-обмен-файлами) · [Демо и Reader](#демо-и-reader-для-windows-linux-и-macos) · [Удаление](#резервная-копия-и-удаление)

**В новой библиотеке по умолчанию включён режим «Только на Mac».** При первом переносе из 1.5, 1.6 или Preview копия также начинает работу в этом режиме, даже если прежняя версия запомнила согласие. Импорт, декомпиляция, поиск, карта и локальная справка работают без учётной записи и API-ключа.

Режим действует на всю библиотеку, обе вкладки Assistant и импорт. Служба блокирует запуск Codex CLI и Ollama, запросы к API моделей, включая серверы на `localhost`, и действия Assistant со Связкой ключей. Сохранённый провайдер временно отключается. Его параметры, ключи и диалоги сохраняются. Переключатель ограничивает Assistant. Программы, которые вы сами запускаете отдельно через Debug session, сохраняют собственные права доступа.

Чтобы разрешить работу с моделями, в Assistant нажмите **Разрешить модели… → Разрешить для библиотеки**. Решение сохранится после перезапуска. Подтверждение само по себе не отправляет данные. Дальше нужно увидеть получателя и текст и отдельно подтвердить конкретный запрос. Кнопка **Только на Mac** снова блокирует модели и останавливает текущие запросы Assistant. Уже переданные данные у получателя остаются.

У вкладок общая история по записи файла. **Прежние разговоры и сводки по умолчанию не добавляются в новые запросы.** Для одного действия в Codex на вкладке «Вся программа» можно отметить **Один раз добавить историю моделей и сводки этого файла**. Тогда в контекст могут попасть и прошлые сообщения Ollama. Запросы и ответы встроенной локальной справки исключаются.

## Сравнение результатов в Studio 23

[Локальная версия Studio 23](docs/WIDTH.md#как-сравнить-две-папки) сравнивает целочисленные результаты без обращения к провайдеру ИИ и без запуска выбранных программ. Браузерный опыт с миниатюрами использует готовый учебный пример.

**Импорт двух папок.** До нажатия **Индексировать обе сборки** окно готовит опись относительных путей и размеров. Предпросмотр показывает первые 20 записей с каждой стороны. При запуске Studio передаёт манифесты и содержимое файлов локальной службе, сначала для A, затем для B. Служба определяет тип каждого непустого файла по первым 4 КиБ или меньшему объёму. Для файлов, попавших только в опись, остаются метаданные. Распознанные исполняемые модули копируются для анализа. Имена папок могут попасть в названия проектов.

**Сверка открытой записи.** Отдельная проверка папки читает файлы для расчёта хешей без создания проектов. Кнопка **Отвязать** снимает эту проверку с текущего сравнения. Открытые в панели CSV и JSON могут показывать на экране имена, измерения и код. Сохранение позиции не создаёт полной копии импортированного документа.

**Личные заметки.** Кнопка **Сохранить позицию и заметку** запоминает ссылку на позицию и введённый текст. Если вы явно выбрали строку листинга и добавили её в черновик, сохранится также дословная цитата. Вместе с ней записываются номер строки, сторона, часть листинга, хеши обоих модулей и смещения вызова и входа в функцию. В самой строке может быть личный код. Ручная сверка кандидата не заменяет исходный текст. При другом отпечатке данных старая ссылка остаётся недоступной даже при совпадении строки.

В настройке профиля `rmx-width-v1` помещается до 32 записей общим объёмом меньше 8192 байт в UTF-8. Для заметки и цитаты действует отдельный предел по 800 кодовых единиц UTF-16. На Mac [мост приложения](port/bridge.js) записывает настройку в `workspace.json`. В режиме [локальной вкладки](port/desktop.py) служба сохраняет её в настройках библиотеки под ключом `desktop.rmx-width-v1`. При ошибке записи настроек перед выходом нажмите **Повторить** в настройках отображения.

**Удаление.** В разделе **Позиция и личные заметки** нажмите **Удалить** у нужной записи. Вместе с позицией удалятся заметка и цитата. Очистка последних мест чтения действует отдельно. После остановки импорта, паузы или удаления заметки проекты глубокого анализа остаются на диске. В панели сравнения нет команды удаления проекта. Одну копию модуля могут использовать несколько проектов. Сохраняйте [папку индекса](docs/deep-index.md#preserve-the-original) целиком. Отдельно проверьте [библиотеку и резервные копии](#резервная-копия-и-удаление), буфер обмена и выгруженные файлы.

## Что выполняется локально

- Служба Studio отправляет окну события задач и отладки через WebSocket на `127.0.0.1`. При запуске выбирается временный порт. Окно передаёт уникальный для этого запуска токен первым сообщением. Пока идёт сеанс, последние 1 000 событий могут содержать имя функции и файла, строку исходника, идентификатор дочернего процесса и описание точки останова. Эти сведения доступны локально в канале событий и в журнале открытого сеанса. При закрытии расширенные сведения удаляются из памяти службы. Сокращённый журнал отладки LLDB сохраняется в `library.sqlite3`. В новых записях есть время, номер события, случайный идентификатор сеанса, вид действия и счётчики. Имена файлов, PID, вывод, аргументы и переменные в новые записи журнала не входят. После закрытия приложения журнал остаётся. Для удаления откройте **Debug session → Журнал библиотеки** и подтвердите очистку. Записи, которые поступили после выбора границы очистки, сохраняются.
- **Локальная справка** показывает сведения о функции и доступные строки Source и ASM. В режиме «Вся программа» доступны обзор, сводка по графу и поиск по имени или адресу. «Локальный просмотр 1.5» отдельно показывает расширенные сведения об инструкциях и связях. Дополнительные поля этого просмотра остаются на Mac.
- **Редактор** использует собственное локальное соединение WebSocket. При работе через команды 1.5 текст, ввод и вывод проходят через службу на этом Mac. Служба не записывает эти сообщения в базу и не рассылает их другим подписчикам. Для запуска нужен подключённый редактор Studio. Код выполняется в одноразовом рабочем процессе WebAssembly внутри WebKit. У старого интерфейса предел 128 КиБ на текст и на ввод. При большем размере редактор Studio использует прямой запуск в том же WebKit.
- Ширина и сторона панели функций, расположение, порядок и видимость вкладок и настройки вида конвейера хранятся в проекте. Переносимый JSON содержит эти настройки и сохранённые тексты таблиц.
- Вкладка **Strings** читает печатный текст и статистику байтов локально. Это содержимое может быть личным. Полный манифест по запросу `export` без заголовка Studio или `export?legacy=true` включает обнаруженные строки, разметку, исходный листинг из настроек проекта и заметки. В Studio можно явно выбрать краткий манифест. В API ему соответствует `export?legacy=false`. В окне редактора можно экспортировать вкладки отдельным JSON. Он включает исходники и по выбору введённые данные. Вывод в этот файл не записывается.

- Импорт и статический просмотр не запускают выбранную программу. **Tools → Debug session → Run** после подтверждения запускает **реальную копию** выбранного Mach-O с правами текущей учётной записи. У программы может быть доступ к сети и личным файлам. Используйте только собственные доверенные программы. Перед отладкой приложение сверяет SHA-256 копии. На Mac процесс получает отдельный временный каталог `/private/tmp/studio-lldb-…` с доступом только для владельца. При аварийном завершении его содержимое может остаться на диске. Выход из раздела закрывает сеанс и удаляет его временную папку при штатной работе. Действия самой программы вне этой папки сохраняются.
- Для LLDB нужны средства разработчика Apple. Интерфейс показывает стек, локальные значения и последние символы вывода. Аргументы и вывод не попадают в переносимый проект. Вывод можно отдельно сохранить в файл. Отдельная кнопка журнала сохраняет до 500 событий сеанса в JSON. В нём могут быть имена функций, исходных файлов и номера строк. Журнал не включает аргументы, содержимое консоли и значения переменных. Запросы во вкладке Search обрабатывает локальная служба. При переходе из результатов в код последняя страница остаётся в памяти представления файла.
- **Script editor** хранит черновики в памяти окна. Для Python, JavaScript, Lua, C и C++ приложение создаёт отдельный Web Worker и запускает [языковые модули](port/independent/web/runtime-worker.js) из комплекта. Код и ввод передаются в локальную среду WebAssembly. Доступные там файлы виртуальные. Рабочие папки Mac и сетевые соединения программе не предоставляются. Закрытие редактора или остановка выполнения удаляет эту среду. Запуск ограничен 30 секундами, линейная память каждого модуля ограничена 256 МиБ. Локальная служба также сохраняет отдельный API учебного интерпретатора Python для совместимости.
- **Java и Rust в редакторе** используют [учебные интерпретаторы](port/independent/web/lessons.js) в отдельном рабочем потоке. Ввод и текст программы ограничены 128 КиБ каждый. Исходники из вкладки не передаются системным компиляторам.
- **Playground** сохраняет в выбранном проекте идентификатор урока, номер задания, свои числа, счётчики попыток и зачтённые ответы в виде номеров заданий. Текст ошибочного ответа не сохраняется. Эти сведения переносятся с раскладкой в JSON проекта. Без проекта результат остаётся в памяти окна до экспорта или явного объединения с выбранным проектом. Кнопка **В редактор** создаёт вкладку с учебным исходником и числами. Вы сами запускаете программу. Вывод сопоставляется с результатом формулы в памяти окна. Это действие не изменяет зачёт.
- **Заметки** меняются в библиотеке после сохранения. Escape прячет несохранённую правку до следующего открытия заметки в этом окне. Сравнение версий проходит локально. Явное копирование помещает выбранный текст в системный буфер обмена.
- Конвейер обрабатывает данные в окне приложения. Кнопка **Сохранить** записывает в проект операции, входные данные и, при наличии, ссылку на выбранный диапазон или функцию. Экспорт проекта и JSON конвейера включают эти данные. Экспортированный код может содержать входные байты. В базе остаются до 12 предыдущих версий документа с вводом, таблицами и ссылкой на источник. Переносимый JSON включает текущую сохранённую версию. При копировании библиотеки целиком сохраняется и архив.
- Сохранённый в проекте листинг ассемблера с аргументами и позицией включается в переносимый JSON. Краткий манифест не содержит листинг. В полном манифесте 1.5 он может находиться в настройках проекта. Числа для отдельного предпросмотра «C 1.5» обрабатывает локальная служба, эти поля не сохраняются. Перед обменом проверьте исходный текст и метаданные. Несохранённые черновики закрываются вместе с окном.

Поиск заметок проходит через локальную службу. Запрос передаётся в теле сообщения. Текст поиска не попадает в адресную строку. Окно Studio хранит до 32 изменений заметок и закладок в памяти для отмены и повтора. При выходе история очищается, сохранённые записи остаются в библиотеке.

## Какие действия передают данные

| Действие | Куда идут данные | Какие данные используются |
| --- | --- | --- |
| **Только на Mac**, локальная карта, просмотр кода | Локальная служба приложения | Копия файла, результаты анализа, связи между функциями. Приложение не обращается к модели. |
| **Обзор с Codex** при импорте или **Обзор в Codex** в чате | Codex CLI через ваш вход в ChatGPT | Один запрос со структурой программы и выбранными фрагментами псевдокода. |
| **Вся программа с Codex**, **Все функции** или **Продолжить разбор** | Codex CLI через ChatGPT | Последовательные запросы с доступным псевдокодом найденных функций, связями и промежуточными сводками. |
| Вопрос в **Assistant → Вся программа → Codex**, в том числе через ⌘↵ | Codex CLI через ChatGPT | Вопрос, сведения о программе и фрагменты кода. Прежняя переписка и сводки передаются по отдельному выбору. |
| **Assistant → Одна функция · Provider → Отправить вопрос и контекст** | Выбранная модель или сервер | Вопрос и данные выбранной функции. Состав зависит от провайдера. |

На карте кнопка **Подготовить вопрос Codex** заполняет черновик с названием и адресом функции. Текст можно изменить или удалить. Запрос по программе уйдёт только после отправки из чата.

При выборе Codex для импорта сначала проходит локальный разбор файла. Перед отправкой приложение показывает получателя и текст. Каждая часть полного обзора требует отдельного подтверждения. Одно подтверждение нельзя использовать повторно. После пяти минут ожидания нужна новая проверка. **Стоп** прерывает оставшуюся работу. Уже переданные фрагменты остаются у получателя, завершённые части сохраняются локально.

Приложение не прикрепляет к запросу двоичный файл целиком. Оно скрывает некоторые типичные пути и похожие на ключи или пароли фрагменты отправляемого текста. Фильтр может пропустить персональные данные, секреты, строки и названия. Проверьте всё окно предварительного просмотра и отмените отправку, если что-то лишнее попало в запрос. Исходные данные на диске и история вопросов на Mac могут содержать исходный текст.

### Контекст программы

Один запрос может включать формат и архитектуру файла, точку входа, до 80 импортов, индекс до 220 функций с именами, адресами и вызовами, текущий адрес и до 32 фрагментов кода. На фрагмент приходится до 8 000 символов для обзора или вопроса и до 22 000 при полном разборе. В полном режиме длинная функция может занимать несколько запросов.

При явном выборе истории старая сводка, недавние сообщения в пределах 36 000 символов, до восьми подходящих старых реплик и найденные части предыдущего разбора могут попасть в запрос. Даже с выключенной историей во время одного полного разбора в следующие части передаются промежуточные выводы этого же разбора. Повторный импорт файла создаёт новую запись с отдельным диалогом. Копия файла и кэш анализа могут использоваться повторно.

### Контекст одной функции

Перед отправкой проверьте провайдера, адрес и модель. **Локальный просмотр 1.5** показывает доступные сведения на этом Mac. Для отправки функции нужен отдельный просмотр вопроса и контекста. По умолчанию заметки, инструкции, операции и ссылки исключены. Включите их явно, если провайдер поддерживает такой контекст. После изменения параметров или содержимого сформируйте новый запрос.

- **Ollama · local** получает вопрос, имя, адрес и до 6 000 символов псевдокода. Приложение использует уже установленную модель, запускает отдельный процесс на локальном адресе с `OLLAMA_NO_CLOUD=1` и не скачивает модель.
- **Codex · ChatGPT sign-in** использует вход через отдельный Codex CLI. ReverseMaxxing передаёт текст через стандартный ввод, запрашивает режим `--ephemeral` и отключает веб-поиск. В самой библиотеке ReverseMaxxing беседа сохраняется.
- **GPT · OpenAI API** отправляет запрос на `https://api.openai.com/v1/responses` с параметром `store: false`. Этот параметр сам по себе не гарантирует отсутствие журналов у получателя.
- **OpenAI-compatible** и **Anthropic** используют указанный базовый URL и путь `/chat/completions` или `/messages`. По умолчанию выбраны `https://api.openai.com/v1` и `https://api.anthropic.com/v1` соответственно. Для удалённых адресов приложение требует HTTPS. Сервер на `localhost` тоже может пересылать запросы дальше.

Условия хранения и обработки запросов зависят от выбранного сервиса, вашего аккаунта и настроек сервера. ReverseMaxxing не управляет удалением данных из систем получателей.

### Как проверить объяснение

В **Проверить по файлу** приведены сведения из локальной карточки и графа. Для некоторых простых выражений показаны строки псевдокода и сопоставленные Ghidra инструкции. При переходе приложение сверяет адрес и текст строки с текущей функцией. Если строка изменилась, переход будет отклонён.

Для ответа модели **Ссылки в контексте** показывает совпадения с данными, переданными именно в этом запросе. В разборе программы различаются ссылки на индекс и ссылки на доступные фрагменты кода. Совпадение строки или адреса не доказывает смысл ответа. В ответе могут встречаться неизвестные адреса, числовые константы и ошибочные утверждения. Декомпиляция и граф вызовов тоже могут быть неполными.

В истории на Mac вместе с ответом могут сохраняться до 12 ссылок, включая имена, адреса и цитаты строк длиной до 320 символов. Эта дополнительная разметка не входит в контекст модели. Старые сообщения без разметки доступны для чтения.

## Что хранится на Mac

Откройте **Файл → Показать данные ReverseMaxxing в Finder**. По умолчанию это `~/Library/Application Support/ReverseMaxxing Studio RC/Library/`. Интерфейс обращается по HTTP к службе на `127.0.0.1` со случайным портом и токеном текущего запуска. Для веб-интерфейса используется непостоянное хранилище WebKit. Библиотеку сохраняет сама служба.

| Путь внутри папки | Содержимое |
| --- | --- |
| `artifacts/<sha256>` | Полная копия импортированного файла. Одинаковые файлы могут ссылаться на одну копию. |
| `library.sqlite3` и соседние файлы SQLite | Проекты, имена и метаданные файлов, раскладки, журнал отладки, аннотации, закладки, задания, сохранённые данные прежних проектов, диалоги, сводки, поисковые индексы, выбор провайдера, модели и сервера. |
| `cache/`, `settings/`, `tmp/` | Результаты анализа, в том числе псевдокод и графы, рабочие файлы и настройки инструментов. |
| `workspace.json` | Настройки отображения, состояние рабочего пространства, явно сохранённые позиции, личные заметки и цитаты сравнения результатов. |
| `deep-v1/index.sqlite3` и соседние файлы SQLite | Опись файлов, результаты анализа, связи, аннотации и ход работы над проектами глубокого анализа. |
| `deep-v1/objects/` и `deep-v1/upload/` | Копии распознанных модулей и файлы незавершённых передач. |
| `analysis.log` и `analysis-*.log` | Предупреждения и ошибки локальной службы. В них могут встречаться пути и сведения о проекте. При запуске журнал размером более 4 МиБ переносится в отдельный файл. |

Приложение не шифрует библиотеку самостоятельно и не устанавливает срок автоматического удаления проектов или чатов. Доступ к файлам и резервным копиям зависит от настроек компьютера.


### Перенос библиотеки из 1.5 и 1.6

Полностью закройте прежнюю версию. В начале работы выберите **Создать копию из 1.5** или **Создать копию из 1.6**. В папке `~/Library/Application Support/ReverseMaxxing Studio RC/` появится отдельный каталог `From 1.5` или `From 1.6`. Копия включает базу с диалогами, файлы проектов, кэш JSON и настройки интерфейса. Прежняя папка остаётся на месте. Новые правки между ними не синхронизируются. Для смены библиотеки удерживайте ⌥ при запуске или выберите **Файл → Сменить библиотеку…** перед перезапуском.

[Мастер переноса](port/migrate.py) не обращается к Связке ключей. Согласие на работу с моделями нужно оформить заново. Проверьте выбранного получателя до первого запроса. Условия, ограничения размера и состав копии описаны в [инструкции по переносу](docs/MIGRATION.md).

### Ключи и учётные записи

При сохранении ключа приложение записывает его в Связку ключей macOS под именем `ReverseMaxxing` отдельно для каждой пары «провайдер и адрес сервера». В SQLite сохраняются настройки подключения без поля API-ключа. Вводите ключ только в **Новый ключ для Связки ключей macOS**. Не вставляйте его в URL, вопросы или комментарии.

В режиме «Только на Mac» приложение не управляет ключами. Удалить сохранённый ключ можно в Связке ключей macOS. Для удаления через Studio сначала разрешите модели, затем выберите сохранённого провайдера и тот же адрес, отметьте **Удалить сохранённый ключ этого адреса** и сохраните настройки. После этого можно сразу вернуть режим «Только на Mac». Если пользовались несколькими адресами, проверьте каждый. Удаление локальной записи не отзывает ключ у провайдера. Вход в Codex CLI управляется отдельно.

## Экспорт и обмен файлами

| Формат | Что получает тот, кому вы передаёте JSON |
| --- | --- |
| **Скопировать позицию** в Studio 23 | Отпечаток данных, индексы сторон, интервал и выбранный вход. В буфер обмена не попадают пути, названия проектов, заметки и цитаты. Числа и отпечаток могут раскрыть, что вы проверяли. |
| **Просмотр экспорта → Сохранить JSON** в Studio 23 | В `studio-comparison.json` входят хеши модулей, доступные модели и смещения, выбранные значения и шаги вычислений, интервал и сводка. Исключены имена файлов, пути, программы, исходники, листинги, заметки, цитаты, переписка и полные таблицы измерений. Перед отправкой проверьте и численные данные. |
| Карта `rmx-map-v1` из приложения Mac | Название, точку входа, сведения о пропущенных связях, имена, адреса и размеры функций, вызовы и внешние символы. Экспорт исключает тела функций, чат и сам файл. Имена могут быть конфиденциальными. |
| Переносимый проект `rmx-portable-project-v2` | **Полное содержимое файлов в Base64**, имена, контрольные суммы, заметки, закладки, раскладку и сохранённый сценарий. Суммарный размер исходных файлов ограничен 64 МиБ. Base64 легко декодируется. Чаты, ключи и кэш в этот экспорт не входят. |
| **Прогресс → Сохранить уроки в JSON** | Только идентификаторы занятий, номер упражнения, зачёты, попытки и текущие числа. У документа `rmx-lessons.json` пустой список программ. Перенос в другой проект из этого файла требует подтверждения. |
| Полный манифест 1.5 в окне экспорта, `rmx-manifest-1.5.json` | Настройки проекта, в том числе сохранённый листинг, полные метаданные, извлечённые строки и заметки. |
| Краткий манифест Studio `rmx-project-manifest-v1` | Имя проекта, имена и размеры файлов, SHA-256 и аннотации. Байты исходных файлов не вкладываются. |

Выбирайте экспорт карты, если хотите передать только структуру программы. Перед отправкой проверьте содержимое JSON и имя файла. Карта, которую создала другая программа, может содержать исходный текст в поле `code`.

## Демо и Reader для Windows, Linux и macOS

### Карта в браузере

Откройте [демо](docs/demo/index.html) с диска. Учебный пример, шрифты и код страницы встроены в HTML. Для расчёта чека, поиска пути по карте и простых объяснений не нужны сервер и подключение к интернету. Если открыть демо на сайте, хостинг получит запрос страницы.

Кнопка **Открыть карту** читает выбранный JSON `rmx-map-v1` размером до 16 МиБ в памяти вкладки. Демо не загружает его на сайт и не записывает в локальное хранилище браузера. Если в узле есть поле `code`, его содержимое может появиться на экране. При повторном экспорте карта сохраняется без этого поля. Имена, адреса и связи остаются видимыми.

### Файлы и заметки в Reader

[Reader](docs/PLATFORMS.md) открывает интерфейс в обычном браузере на `127.0.0.1`. Адрес может сохраниться в истории браузера. Не передавайте его другим людям. При каждом запуске служба выбирает свободный порт и случайный адрес сеанса. Не публикуйте этот адрес. Для работы достаточно локального соединения.

- **Карта JSON** открывается в том же просмотрщике, что и демо. Она не заменяет текущий проект. Карта символов, построенная из файла, может включать имена из ваших аннотаций.
- **Программа или переносимый проект** открывается в памяти вкладки. Браузер передаёт байты каждой программы локальной службе, включая файлы, извлечённые из проекта. Служба передаёт их через стандартный ввод отдельному процессу Reader для чтения структуры. Reader не запускает выбранную программу и не отправляет её внешним провайдерам.
- **Заметки и закладки** остаются в памяти текущей вкладки при переключении между картой и библиотекой. Если закрыть проект, обновить или закрыть страницу, несохранённые правки пропадут. Чтобы сохранить их, выберите **Экспорт проекта** и проверьте загрузку. **В таком JSON будут и полные копии файлов.**

- **Playground** сохраняет прогресс открытого проекта в его раскладке. Личный курс включается по желанию. В папке настроек Reader файл progress-v1.json содержит состояние занятий. После явного выбора языка Reader сохраняет language-v1.txt. Кнопка экспорта только занятий создаёт отдельную копию без программ. Подробнее в [руководстве Reader](docs/PLATFORMS.md).

Вкладка каждые 30 секунд отправляет локальной службе пустой запрос для поддержания сеанса. Без обращений служба завершается примерно через пять минут. Если вкладка осталась открытой, экспортируйте проект до перезапуска. Скачанные файлы, историю и работу расширений контролирует браузер.

## Резервная копия и удаление

1. Если вы хотите удалить сохранённые API-ключи, сделайте это в настройках провайдера до удаления библиотеки.
2. Для полной копии закройте приложение и скопируйте **всю** папку данных. Переносимый проект не сохраняет диалоги.
3. Если хотите убрать всю локальную библиотеку, включая копии файлов, заметки и диалоги, при закрытом приложении переместите эту папку в Корзину. Удаление одного `.app` оставляет библиотеку на диске.
4. Отдельно проверьте учётную запись CLI, экспортированные JSON, резервные копии и исходные файлы вне библиотеки. Удаление локальных данных не отзывает выполненные сетевые запросы.

## Где проверить реализацию

- [Запуск приложения](port/main.swift), [локальная служба](port/server.py), [хранилище](port/independent/service/storage.py) и [чтение прежнего кэша](port/library.py).
- [Выбор режима](port/guide.js), [контекст программы](port/program.py), [провайдеры Mac](port/mac_ai.py), [контекст функции и ключи](port/independent/service/copilot.py) и [локальный API](port/independent/service/app.py).
- [Экспорт проекта](port/independent/service/project_io.py), [модель карты](port/map-model.js), [экспорт и просмотр карты](port/map-view.js) и [сборка автономного HTML](tools/build-demo.mjs).
- [Служба Reader](portable/main.go), [сеанс браузера](portable/web/reader.js) и [обмен проектами в Reader](portable/web/project.js).
- [Проверки режима и ссылок](tests/test_copilot_policy.py) охватывают новую и скопированную библиотеки, остановку двух одновременных запросов и отбрасывание непроверенных ссылок. [Тесты с искусственными данными](tests/test_public.py) показывают состав запросов, историю двух режимов и различия между экспортами.
