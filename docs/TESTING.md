# Verify a source or application package

[Setup](BUILD.md) · [English Reader instructions](PLATFORMS.md) · [Русская инструкция](#проверки-reversemaxxing) · [Checks workflow](../.github/workflows/checks.yml)

Use the root of an extracted source ZIP. All stateful tests below require independent test folders and generated data. Use no personal projects, provider accounts or credentials. Keep screenshots and raw logs out of the public tree. A configured CI job is not evidence of a completed run.

The service suite runs on macOS, Linux and Windows. Studio bundle traversal requires POSIX directory descriptors and executable bits. Windows validates the catalog with a synthetic fixture and exercises the portable metadata checks. The migration suite also compares file creation and change times while a handle is open. Reader has a separate six-target [CI workflow](../.github/workflows/portable.yml).

## Offline smoke checks

Use Node.js 22+ for the first two checks. The full Node test suite also runs the site packager, which needs Python 3.11+ as `python3`. When a C compiler is installed, the tests additionally compare the classroom models with the original C programs. Check the skip count. The source inventory uses Python 3.12+.

```sh
node tools/build-demo.mjs --check
node tools/lesson-proof.mjs --check
node --test tools/*.test.mjs portable/*.test.mjs tools/mac/example_test.cjs
python3 -IB tools/package_source.py --check
python3 -IB tools/test_public_check.py -v
python3 -IB -m unittest discover -s tools/mac -p 'test_*.py'
```

For an explicit native run of the pixel examples, install Clang and run `node tools/lesson-proof.mjs --verify-native`. The ticket comparison tests compile the supplied `tickets.c`. They enumerate 100 × 100 classroom counts and check both fares, the discount and the final price. No private input is required.

## Service and Reader

Install the [test requirements](../tests/requirements.txt) in an isolated Python 3.12 environment. The first installation can contact package registries. After provisioning, the service tests use local examples, temporary libraries and controlled provider doubles. The optional native tests require extra resources. Report skips separately.

```sh
python3.12 -m venv build/test-env
build/test-env/bin/python -m pip install --only-binary=:all: -r tests/requirements.txt
build/test-env/bin/python -m pip check
build/test-env/bin/python -I -B -X utf8 -m unittest discover -s tests -v
python3 portable/release_test.py
```

On Windows use `py -3.12` for setup, `build\test-env\Scripts\python.exe` in the environment and `python` for the last command. The Reader host test needs Go 1.26.4. The [Reader guide](PLATFORMS.md) describes native and browser coverage separately. For a site check, follow [the site recipe](site/README.md) and the [browser test procedure](PLAYGROUND.md).

### Build 21 review exchange

Run these checks from the full source tree with Node.js 22+ and the test environment above. The Reader-only source tree contains the interchange parser tests in `portable/build-review.test.mjs`.

```sh
node --test tools/review.test.mjs tools/extensions.test.mjs portable/build-review.test.mjs
build/test-env/bin/python -IB -m unittest discover -s tests -p test_evidence.py
build/test-env/bin/python -IB -m unittest discover -s tests -p test_copilot_policy.py
```

For a manual [exchange](REVIEWS.md), save a review of two test files in Studio, preview it without excerpts and open the downloaded JSON in Reader. Try a mismatched local file, then the matching one. Preview a reply and import it twice into the same review. Confirm there is one copy. Edit and save the review, then import a different reply to the earlier revision. Check that Studio preserves your new text and marks the earlier revision. Relaunch and verify both replies. Keep generated reviews and private drafts out of the source tree.

### Project round trip

With the test environment above and Node.js 22+, run the following command from the full source tree.

```sh
build/test-env/bin/python -IB tools/transfer_test.py
```

This offline test generates two files with different Base64 padding and Unicode notes. It measures the final UTF-8 bytes at 100 and 108 MiB, including one byte to either side. Allow several GiB of free memory and temporary storage. It uses the Reader encoder, Studio service through in-process HTTP, a reopened SQLite store, the Studio export client and bridge, and Reader again. Python verifies signed and unsigned integer values independently. The transport and native save callback are simulated. Temporary test files are removed on exit. Use the two native transfer checks below for a separate WebKit and disk check with a small fixture.

## Native Mac checks

Use a matching Studio build on Apple Silicon. `--self-check` creates an isolated profile under the working folder. The flags below exercise visible controls in an actual AppKit window with WebKit. The script drives selections. Timings exclude human reading. Run one foreground session at a time. Keep the same fresh working folder for each pair of launches.

```sh
APP="$PWD/build/preview22/ReverseMaxxing.app"
HOST="$APP/Contents/MacOS/ReverseMaxxing"
codesign --verify --deep --strict "$APP"
node port/bridge_test.cjs "$APP"
python3 -B port/check_app.py "$APP"
mkdir -p build/qa
TRANSFER="$(mktemp -d "$PWD/build/qa/transfer.XXXXXX")"
TRANSFER_RU="$(mktemp -d "$PWD/build/qa/transfer-ru.XXXXXX")"
(cd "$TRANSFER" && "$HOST" --self-check --check-transfer)
(cd "$TRANSFER_RU" && "$HOST" --self-check --check-transfer --ru)
INTRO="$(mktemp -d "$PWD/build/qa/first.XXXXXX")"
GUIDE="$(mktemp -d "$PWD/build/qa/guide.XXXXXX")"
(cd "$INTRO" && "$HOST" --self-check --check-onboarding --check-small)
(cd "$GUIDE" && "$HOST" --self-check --check-guide --check-small && "$HOST" --self-check --check-resume --check-small)

# Exercise macOS Launch Services in a separate instance. Keep the paired
# checks above in their own working directory for relaunch and recovery.
RUN="$(mktemp -d "$PWD/build/qa/launch.XXXXXX")"
mkdir "$RUN/Home" "$RUN/Temp"
open -n -W --stdout "$RUN/launch.log" --stderr "$RUN/launch.err" \
  --env "HOME=$RUN/Home" --env "CFFIXED_USER_HOME=$RUN/Home" --env "TMPDIR=$RUN/Temp/" \
  "$APP" --args --self-check --check-onboarding
grep -Fx 'GUI CHECK OK' "$RUN/launch.log"
```

A pass prints `GUI CHECK OK`. Inspect the screenshots. Repeat in fresh folders with `--check-wide` in place of `--check-small` for a 1920 × 1080 WebKit viewport. This renders the same application in an oversized view. The host display and window preferences stay unchanged. The log records the measured view size. A second physical monitor is not required. Check the default English interface, Russian switch, compact toolbar at enlarged scale, first differing calculation, Markdown export, checked C comparison, local guide, saved position, and conversation links. For the full classroom sequence use `--check-worksheets`. The standard window sequence uses `--check-mac-demo`. Both require the matching packaged exercises.

### Save, replace and reopen

Run the document tests and then the interactive case. Use a fresh empty folder. Do not select an existing personal document. Keep the generated test directory for the second launch. In the manual case accept the test's replacement prompt only for the generated copy. A timeout or an interrupted panel is a failed check.

```sh
xcrun swiftc -swift-version 5 -target arm64-apple-macosx14.0 port/documents.swift tools/mac/document_tests.swift -o build/qa/documents
build/qa/documents
PANELS="$(mktemp -d "$PWD/build/qa/panels.XXXXXX")"
(cd "$PANELS" && "$HOST" --self-check --check-panels --confirm-panel-save)
(cd "$PANELS" && "$HOST" --self-check --check-reopen)
```

Check that cancelling an external change leaves the existing file intact. Confirm the later replacement and inspect the reopened copy for the expected text, BOM and CRLF. The original must still have the original text. Omitting `--confirm-panel-save` runs the automated panel path.

### Migration, performance and session health

Use trusted local copies of the earlier applications where available. They are excluded from the source ZIP. `OLD`, `STUDIO` and `PREVIEW` must point to those application bundles. The migration check generates synthetic profiles for each version. It drives Quit and Open on the native library picker before copying into a disposable folder. With `--check-cancel-window` it also presses the live Cancel transfer button and checks the source and output folders. To test a single source add `--only 1.5`. Missing historical applications leave those cases unverified.

```sh
python3 -B port/check_libraries.py "$OLD" "$STUDIO" "$APP" --from-preview "$PREVIEW" --check-cancel-window --require-current-helper
python3 -B port/check_performance.py "$APP" --native --first-use --trials 3
python3 -B port/check_stability.py "$APP" --sessions 4 --rounds 161 --interval 8
codesign --verify --deep --strict "$APP"
```

Check that closing each test also stops its helper processes. The timing and stability tools report their own scope. See [measurement notes](BENCHMARKS.md) and [migration behavior](MIGRATION.md). No simulation of a model provider can confirm account access or service quality.

---

# Проверки ReverseMaxxing

[Исходники тестов](../tests/test_public.py) · [GitHub Actions](../.github/workflows/checks.yml) · [Приватность](../PRIVACY.md)

Выполняйте команды из корня репозитория. Для тестов локальной службы достаточно Python 3.12 и [небольшого списка зависимостей](../tests/requirements.txt). Для проверки карты и демо нужен Node.js 22. Готовое приложение, Java, Ghidra, ключи и аккаунты провайдеров для этих проверок не требуются.

## Локальная служба

Если установлен `uv`, достаточно одной команды.

```sh
uv run --isolated --python 3.12 --with-requirements tests/requirements.txt python -I -B -X utf8 -m unittest discover -s tests -v
```

Для запуска через `pip` создайте виртуальное окружение. На macOS или Linux выполните следующие команды.

```sh
python3.12 -m venv build/test-env
source build/test-env/bin/activate
```

На Windows в командной строке `cmd.exe` выполните следующие команды.

```bat
py -3.12 -m venv build\test-env
build\test-env\Scripts\activate.bat
```

После активации команды одинаковы для всех трёх систем.

```sh
python -m pip install --only-binary=:all: -r tests/requirements.txt
python -m pip check
python -I -B -X utf8 -m unittest discover -s tests -v
```

Первичная установка может загрузить интерпретатор и пакеты. После установки последняя команда работает без сети. Если используете `uv`, при повторном запуске с заполненным кэшем можно добавить `--offline` после `uv run`.

### Что проверяется

| Группа | Проверка |
| --- | --- |
| Импорт и перенос проекта | Пустые, неподходящие и слишком большие файлы отклоняются. При повреждённой контрольной сумме и превышении общего лимита новый проект не появляется. Читаются проекты v1. В формате v2 после экспорта и повторного импорта сохраняются данные файла, заметки и раскладка. |
| Сохранность библиотеки | Повторный импорт использует сохранённую копию и кэш с отдельными аннотациями. После открытия базы сохраняются история и карта, прерванные задания отмечаются. Чтение кэша прошлой версии оставляет исходные данные целыми. |
| Контекст и согласие | Получатель запроса совпадает с подтверждённым выбором. Локальное чтение карты обходится без вызова Codex. Проверяются границы предпросмотра, содержимое запроса и `store: false` при прямом обращении к GPT. |
| Приватность | История локального ответа по функции может попасть в следующий запрос по всей программе. При этом проверяются ограничение длины переданной истории и сохранение полной локальной версии. Диалог другой записи с теми же байтами остаётся отдельно. Ключ сохраняется через интерфейс хранилища ключей. Манифест и переносимый экспорт содержат разные данные. |
| Остановка и продолжение | Тест приостанавливает ответ на вторую часть, останавливает разбор и продолжает его. Уже завершённая часть не отправляется повторно. |

[Компоновщик](../port/independent/stage.py) собирает пакет из тех же исходников, которые используются в приложении. [Хранилище](../tests/test_independent_storage.py) проверяется во временной директории. [Миграция](../tests/test_migration.py) проверяет отдельную копию библиотеки, несовпадение SHA-256, блокировку активной базы и защиту от перезаписи. В тестах чата используются имитации провайдеров и Связки ключей. Запросы к FastAPI проходят в памяти.

[Тест движка](../tests/test_independent_engine.py) включает дополнительный прогон на Mac с Ghidra. Для проверки с настоящим движком укажите пути к распакованному приложению и используйте включённый интерпретатор.

```sh
R="$PWD/build/preview22/ReverseMaxxing.app/Contents/Resources"
JAVA_HOME="$R/jre" JAVA_HOME_OVERRIDE="$R/jre" GHIDRA_INSTALL_DIR="$R/engines/ghidra" \
RMX_SECTION_RESOURCES="$R" RMX_ENGINE_PACKAGES="$R/packages" PYTHONPATH="$R/packages" \
"$R/python/bin/python3.12" -BS -m unittest discover -s tests -v
```

[Пять тестов состава](../tests/test_source_inventory.py) проверяют исключение известных копий, обработку отсутствующего списка, контроль дерева Git и наличие лицензий в обеих редакциях.

## Интерактивная карта и демо

```sh
node --test tools/*.test.mjs portable/project.test.mjs tools/mac/example_test.cjs
node tools/build-demo.mjs --check
```

Первая команда проверяет [карту](../tools/map.test.mjs), [арифметику](../tools/arithmetic.test.mjs), [конвейер](../tools/pipeline.test.mjs) и выбор примеров. Генерация программ сверяется с результатами на фиксированных данных. Отсутствие локального компилятора отмечается пропуском соответствующего теста. Вторая собирает автономную страницу в памяти и сравнивает её с [файлом демо](demo/index.html). Если вы меняли исходники карты, обновите HTML командой `node tools/build-demo.mjs`, затем повторите обе проверки. Пакеты npm для этих команд не нужны.

Для ручной проверки откройте `docs/demo/index.html` с диска без сети. Измените количество товаров или цену. Проверьте итог и попробуйте перейти к соответствующей функции по карте. Откройте объяснение и убедитесь, что оно относится к выбранному узлу.

## Как читать результаты CI

Процесс **Public tests** запускается на `push`, `pull_request` и вручную через `workflow_dispatch`. Он проверяет службу на macOS, Linux и Windows, а карту и совпадение демо с исходниками на Linux. В журнале каждой задачи видны команды и названия отдельных тестов. Для запуска не нужны секреты репозитория.

Успешная проверка Python на Windows или Linux покрывает логику службы. Отдельный [процесс Portable Reader](../.github/workflows/portable.yml) проверяет обмен проектами и повторную сборку пакетов для этих систем. За командами для нативных тестов, описанием подписи и проверкой воспроизводимости обратитесь к разделам [Сборка для Mac](BUILD.md) и [Платформы и Reader](PLATFORMS.md).

## Проверка браузера и запись GIF

Тест открывает локальный HTML в одноразовом профиле Chromium с отключённой сетью. Он проверяет шесть размеров окна, оба языка, клавиатуру, импорт испорченного и правильного JSON, переходы, поиск и экспорт. Перед запуском укажите путь к установленному браузеру в `RMX_BROWSER`. Ниже дан пример для Linux.

```sh
npm ci --prefix tools/browser --ignore-scripts --no-audit --no-fund
export NODE_PATH="$PWD/tools/browser/node_modules"
export RMX_BROWSER="$(command -v google-chrome)"
node tools/demo-ui.cjs
node tools/lesson-proof-ui.cjs --timings
RMX_SITE_SERVE=1 node tools/site-ui.cjs
node tools/studio-ui.cjs
node tools/editor-ui.cjs
node tools/pipeline-ui.cjs
node tools/arithmetic-ui.cjs
node tools/playground-ui.cjs
```

[Проверка Studio](../tools/studio-ui.cjs) открывает исходный модуль с имитацией локального API. Она проверяет переключение функций, листинги и байты, сохранение заметок и закладок, вызов карты и кнопки вопроса.

При наличии FFmpeg команда `node tools/capture-demo.cjs` обновит снимок и GIF карты чека в `docs/media/`. Как собрать видео и карточку сайта в новом каталоге через `tools/site-capture.cjs`, описано в [руководстве](PLAYGROUND.md).

## Проверка готового приложения на Mac

```sh
python3 -B port/check_app.py build/preview22/ReverseMaxxing.app
build/preview22/ReverseMaxxing.app/Contents/MacOS/ReverseMaxxing --self-check
```

[Первый тест](../port/check_app.py) открывает свою временную библиотеку через API дважды, проверяет авторизацию, три формата, вызовы, аннотации, экспорт и повторное открытие. [Второй](../port/main.swift) запускает окно с отдельной библиотекой в `build/`. Он проверяет главный экран, исходный и пересчитанный чек, Studio с ELF, экспорт, карту, библиотеку и поиск. Снимки остаются в тестовом каталоге. Эти тесты не используют учётные записи.

[Сборка и повторяемость](BUILD.md) · [Состав пакета](THIRD-PARTY.md)

Чтобы проверить ещё и запуск комплектного учебного примера в LLDB, установите Apple Command Line Tools и выполните расширенный тест. Он использует отдельную библиотеку. Обычный тест без второго флага не запускает программу в отладчике.

```sh
build/preview22/ReverseMaxxing.app/Contents/MacOS/ReverseMaxxing --self-check --check-mac-demo
```

Расширенная проверка открывает настоящее окно WebKit с новой библиотекой. Проверяются соединение WebSocket, панель Studio, оба направления перехода между псевдокодом и ASM, поиск, строки, сведения о файле, символы, секции и переход к байтам. Затем проверяются входящие вызовы, локальная справка без ИИ и карта. В редакторе tickets.py выводит 850. Для JavaScript, Lua, C, C++ и Python при вводе 65 ожидается 100. Ещё одно задание останавливается после появления 12345 в потоке вывода до завершения программы.

Дополнительно проверяются закрепление вкладок, сводка функции, локальный ответ по программе, контекст и манифест 1.5. В переводчике проверяется сумма 30 и 12, в конвейере — запись и чтение старого формата. В отладчике комплектный пример останавливается в add35 и после продолжения выводит 100. Дальше тест сохраняет конвейер, текст таблиц, вид и листинг проекта, проверяет два режима перевода в C, экран учебной арифметики, список компонентов, загрузку примера LLDB и открытие журнала. На последнем этапе шесть байтов из примера Byte map передаются в конвейер. Отдельный HTTP-тест проверяет заголовки четырёх файлов, поиск, компоненты, аннотации, сохранение сценария и повторный импорт проекта.

Для отдельного теста LLDB нужны Apple Command Line Tools. Команда запускает в одноразовой папке комплектную программу из [demo.c](../port/demo.c) и собственную двухпоточную программу из исходника теста. [Проверяются](../tools/mac/check_debug.py) строки исходника, остановки по именам функций и строкам, кадры стека, список модулей, значение 65, вывод 100, история остановок, отключение и повторное включение точки и повторный запуск.

```sh
APP=build/preview22/ReverseMaxxing.app
"$APP/Contents/Resources/python/bin/python3.12" -IBS tools/mac/check_debug.py "$APP"
```

[Проверка старого интерфейса LLDB](../port/check_compat.py) использует локальный сокет, два сеанса и учебную программу. Проверяются отказ без согласия, очередь событий, остановка в add35, вывод 100 и завершение службы.

```sh
"$APP/Contents/Resources/python/bin/python3.12" -BS port/check_compat.py "$APP"
```

## Как сравнить две версии

[Таблица команд 1.5](PARITY.md) содержит сценарии и ограничения для каждого метода. В конце таблицы приведены команды для проверки полноты списка и повторного вызова всех поддержанных маршрутов.

Используйте только две доверенные локальные сборки. [Сценарий сравнения](../port/compare_versions.py) запускает каждую службу с отдельным временным домашним каталогом на адресе 127.0.0.1. Старое приложение не входит в ZIP исходников. Интерпретатор получает путь к нему только для теста.

```sh
python3 -B port/compare_versions.py /path/to/1.5/ReverseMaxxing.app /path/to/2.0/ReverseMaxxing.app
```

Тест читает примеры, собранные из исходников RC 1, через обе версии. Для каждой внутренней функции он сравнивает псевдокод, адреса и байты инструкций, привязки текста, представление HEX и ссылки на функцию. На уровне файла и проекта проверяет метаданные, граф, поиск с продолжением, метки, закладки, черновики и повторное открытие. JSON, сформированный версией 1.5, отдельно передаётся в 1.6 с проверкой повторного экспорта. При несовпадении данных тест завершается ошибкой. Обозначение формата Mach-O сравнивается через `?legacy=true`. В обычном ответе Studio использует написание `Mach-O`, в режиме совместимости возвращается `MACHO`.

## Проверка RC 1

[Отчёт о готовности сборки 19](RELEASE_READINESS.ru.md) разделяет проверки в окне macOS, на локальной службе, в браузере и без запуска целевой системы. Публичные тесты запускаются из исходников. Для прямого сравнения со старыми версиями нужны отдельные доверенные приложения. Архивы исходников не содержат старые приложения и пользовательские библиотеки.

### Окно macOS и обработка ошибок

```sh
APP="$PWD/build/local/ReverseMaxxing.app"
HOST="$APP/Contents/MacOS/ReverseMaxxing"
"$HOST" --self-check --check-small
"$HOST" --self-check --check-worksheets
node port/bridge_test.cjs "$APP"
python3 -B -m unittest discover -s tools/mac -p 'test_*.py'
python3 -B tools/package_source.py --check
```

Первый запуск ограничивает окно размерами 900 × 610. Для проверки широкой области в новой папке замените `--check-small` на `--check-wide`. WebKit отрисует интерфейс 1920 × 1080 внутри приложения на том же дисплее. Второй выполняет задания из шести уроков на семи языках. В журнале ожидаются 126 записей `Checked match-` и `GUI CHECK OK`. Снимки и тестовые файлы остаются в отдельном каталоге, который напечатан в строке `Check folder`.

Проверка настроек намеренно обращается к отсутствующей папке тестового профиля. Ожидается предупреждение при закрытии, затем успешная повторная запись и чтение языка из файла. Экспорт записывает реальные байты в тестовый каталог. Для выбора имени и каталога используются заданные тестовые пути. Отдельно проверьте руками выбор пути в Finder, диалог замены файла и отмену сохранения перед выпуском.

### Проекты, сопоставление версий и повторный запуск

```sh
OLD="/path/to/1.5/ReverseMaxxing.app"
STUDIO="/path/to/1.6/ReverseMaxxing.app"
APP="$PWD/build/local/ReverseMaxxing.app"
python3 -B tools/mac/compatibility.py "$OLD" "$APP" --check docs/PARITY.md
python3 -B port/compare_versions.py "$OLD" "$APP"
python3 -B port/check_manifests.py "$OLD" "$APP"
python3 -B port/check_projects.py "$OLD" "$STUDIO" "$APP"
python3 -B port/check_libraries.py "$OLD" "$STUDIO" "$APP" --check-cancel-window --require-current-helper
"$APP/Contents/Resources/python/bin/python3.12" -BS port/check_routes.py "$OLD" "$APP" --evidence build/qa/routes
python3 -B port/check_stability.py "$APP" --sessions 4 --rounds 32
```

Параметр `--evidence` сохраняет снимки проверки WebKit и счётчик выполненных шагов в `window.json`. Каждый запуск требует новой папки. Эти файлы предназначены для локальной проверки. Параметр можно опустить.

[Проверка переноса](../port/check_libraries.py) работает на созданных для теста копиях с искусственной историей. [Контроль манифеста](../port/check_manifests.py) сравнивает документацию проекта, порядок записей, все общие метаданные и десять свойств секций. [Проверка конкурентной записи](../port/check_stability.py) использует повторные запуски службы и проверяет SQLite. Для продолжительного теста укажите большее число раундов и `--interval` в секундах.

### Дополнительные проверки в браузере

Для этих тестов используйте браузер Chromium, определённый выше. Укажите отдельный пустой каталог отчёта для каждой команды с `--report`. Нужен Python 3.12 с зависимостями тестов, установленный React из зафиксированного npm-комплекта и готовое приложение для двух последних команд.

```sh
APP="$PWD/build/local/ReverseMaxxing.app"
mkdir -p build
cp port/package.json port/package-lock.json build/
npm ci --prefix build --ignore-scripts --no-audit --no-fund
RMX_PYTHON="$PWD/build/test-env/bin/python" node tools/acceptance-ui.cjs
RMX_UI_REPORT_DIR=build/qa/privacy node tools/privacy-ui.cjs "$APP" --report
RMX_UI_REPORT_DIR=build/qa/worker node tools/worker-ui.cjs "$APP" --full --worksheets --strict --report
```

[Интеграционный тест](../tools/acceptance-ui.cjs) соединяет интерфейс с ASGI и подменяет только нативные операции и действия, требующие внешних программ. [Проверка помощника](../tools/privacy-ui.cjs) использует контролируемые ответы и блокирует внешние запросы. [Проверка редактора](../tools/worker-ui.cjs) исполняет локальные программы, обрабатывает ошибки и измеряет остановку. Формат `summary.json` содержит итоги без текста чата. Полные диагностические материалы остаются локальными.

### Проверка учебных языков

При установленном JDK 21 и rustc команда `node tools/check-lessons.mjs` компилирует фиксированные примеры проекта в отдельной временной папке. Для выбора компиляторов используйте `JAVA_HOME` и `RUSTC`. Сопоставляется фактический вывод со встроенными интерпретаторами. Ввод произвольных файлов не предусмотрен. Для сверки Reader и переноса прогресса см. [тесты платформ](PLATFORMS.md).
