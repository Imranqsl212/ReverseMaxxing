# Журнал разработки Studio 24

## Исходное состояние

Ветка создана от `f40551c`, совпадавшего с `origin/main` при проверке.
Рабочая копия была чистой. Изучены служба Python, интерфейс JavaScript,
хост Swift, Reader и загрузчик Go, интеграция Ghidra, схемы SQLite,
сравнение, адаптеры моделей, расширения, сборка и проверки CI.

Последние доступные запуски публичных проверок и переносимого Reader
для исходного коммита завершились ошибками. В журналах присутствовали
ошибки проверки файлов в Windows, различия путей временных каталогов и
тайм-аут браузерного теста. Исправления Windows проверены локальными
регрессиями с имитацией различий метаданных. Нативная проверка Windows
остаётся необходимой.

## Исправления

- Добавлен регрессионный тест существующей защиты очереди от потери
  пробуждения во время пустого чтения SQLite.
- Проверка сохранённых файлов сравнивает метаданные пути с путём,
  а дескриптора с дескриптором. SHA-256 по-прежнему проверяется.
- Исправлена работа временного пути при проверке Linux с имитацией macOS.
- Браузерная проверка отмены использует два разных пути. Тест вывода
  дочернего процесса больше не зависит от перевода строк Windows.
- Проверка подсказок о поставщиках получила детерминированные часы
  в функциональном тесте. Отдельные тесты проверяют остановку по сроку.

## Новые возможности

- Добавлен просмотр целочисленного значения с разрядностью, шагами и
  переходами к инструкциям. Для неподдерживаемых операций возвращается
  причина неопределённости.
- Добавлены постраничное сравнение списков имён, сравнение записанных
  байтов и просмотр листингов рядом. Структура и наблюдения выполнения
  показаны отдельно.
- Ускорен опрос статуса SQLite. Добавлены индекс имён, сравнительные
  замеры, учебные программы и проверка восстановления выражений.
- Добавлена браузерная проверка панели и включена в публичный процесс CI.
  Метаданные интерфейса и хоста обновлены до сборки 24.
- Добавлена панель локальных показателей Python и SQLite с ограниченной
  историей. Суммы времени заданий обновляются по новым записям журнала.

## Проверки и ограничения

На macOS arm64 исходный набор Python выполнил 942 теста с одной ошибкой
проверки временного пути и 77 пропусками. После изменений выполнено 962
тестов, 77 пропущены без дополнительных декодеров, ошибок нет. С локальным
Capstone 5.0.6 выполнено 962 теста, 8 пропущены, ошибок нет. Первый
расширенный прогон не прошёл из-за отсутствия метаданных Capstone в
тестовом пути. После добавления каталога метаданных прогон прошёл.
Полный набор JavaScript выполнил 645
проверок, две пропущены. Проверки Go, инструменты macOS и 29 проверок
документов Swift прошли. Отдельно собран и проверен нативный хост Swift.

В Chromium проверены ввод и отмена расчёта значения, отображение ошибок,
переключение языка, сравнение списков функций, объяснение различий и
переключение листингов и панель производительности. Для этих проверок
использован локальный стенд API.
Все шесть архивов Reader прошли проверку содержимого. На macOS arm64
прошли запуск упакованного Reader и браузерные проверки. Проверки установки
Studio и анализа через Ghidra на чистой машине не выполнены.

Проверка документов Swift и браузерный стенд требуют доступа к локальным
службам. Проверки выполнены вне ограниченного режима среды разработки.

Замеры и команды приведены в [BENCHMARKS.md](BENCHMARKS.md).
Статус платформ и незавершённые задачи перечислены в
[IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md).
Публикация, отправка ветки и изменение удалённых выпусков не выполнялись.

## Изменённые файлы относительно f40551c

- `.github/workflows/checks.yml`
- `ARCHITECTURE.md`
- `BENCHMARKS.md`
- `BUILD.md`
- `CHANGELOG.md`
- `CONTRIBUTING.md`
- `DEVELOPMENT_LOG.md`
- `IMPLEMENTATION_STATUS.md`
- `README.md`
- `README.ru.md`
- `ROADMAP.md`
- `SECURITY.md`
- `TROUBLESHOOTING.md`
- `benchmarks/studio24/expressions.json`
- `benchmarks/studio24/samples.json`
- `benchmarks/studio24/sqlite-after.json`
- `benchmarks/studio24/sqlite-before.json`
- `docs/EXTENSIONS.md`
- `port/Info.plist`
- `port/independent/service/app.py`
- `port/independent/service/components.py`
- `port/independent/service/deep_api.py`
- `port/independent/service/deep_compare.py`
- `port/independent/service/deep_index.py`
- `port/independent/service/deep_performance.py`
- `port/independent/service/deep_reports.py`
- `port/independent/service/deep_value.py`
- `port/independent/service/deep_views.py`
- `port/independent/service/engine.py`
- `port/independent/service/storage.py`
- `port/independent/web/app.js`
- `port/independent/web/deep-inspector.js`
- `port/independent/web/deep.css`
- `port/independent/web/deep.js`
- `port/main.swift`
- `tests/fixtures/studio24_samples.c`
- `tests/test_deep_api.py`
- `tests/test_deep_dependencies.py`
- `tests/test_deep_page_hints.py`
- `tests/test_deep_performance.py`
- `tests/test_deep_queue.py`
- `tests/test_deep_value.py`
- `tests/test_independent_engine.py`
- `tests/test_independent_storage.py`
- `tests/test_studio24_compare.py`
- `tests/test_studio24_samples.py`
- `tools/reader-ui.cjs`
- `tools/source-files.txt`
- `tools/studio/benchmark_24.py`
- `tools/studio/compare_samples.py`
- `tools/studio/expression_bench_24.py`
- `tools/studio/stage24.py`
- `tools/studio/studio24-compare-fixture.js`
- `tools/studio/studio24-ui.cjs`
- `tools/width-demo.test.mjs`
