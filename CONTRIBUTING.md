# Contributing to ReverseMaxxing

# Проверка Studio 24

Для изменений сравнения и проверки значений используйте [сценарии замеров](BENCHMARKS.md).
Добавляйте новые файлы в отсортированный [список исходников](tools/source-files.txt).
При изменении хранения проверяйте открытие старых проектов и сохранность заметок.

[Русская инструкция](#как-помочь-reversemaxxing) · [Architecture](docs/AI_CONTEXT.md) · [Public tests](docs/TESTING.md) · [Support](SUPPORT.md) · [Private reporting](SECURITY.md)

Read the [community guidelines](CODE_OF_CONDUCT.md). Start with the [live demo](https://imranqsl212.github.io/ReverseMaxxing/demo/index.html) or [downloaded HTML](docs/demo/index.html). It runs from disk. To make changes, use an extracted source archive or a normal checkout and the [build guide](docs/BUILD.md). Only the Studio build requires separate Mac kits.

## First contribution

Fork the repository, clone your fork and create a branch with `git switch -c docs/pixel-walkthrough`. Try the [classroom exercise](docs/LAUNCH.md). If a step is confusing, [report the lesson and input](https://github.com/Imranqsl212/ReverseMaxxing/issues/new?template=lesson.md) or edit the relevant guide. Keep translated steps aligned with the English controls. Run `node --test tools/launch.test.mjs` and the source check below. Open a pull request against `main` with the problem, your change and the checks you ran.

Prefer Python? Try the [file inventory exercise](docs/adding-a-format.md) with a fictional color header. You only need the standard library.

## Make a focused change

1. Describe the observed behavior in an included lesson. Record edition, OS, architecture and language. Add a small regression test using synthetic data. Avoid private binaries, service tokens, transcripts and screenshots from a personal library.
2. Edit the relevant source. If a module is shared between Reader, Studio and the browser, test all affected paths. Keep English and Russian labels, focus and keyboard access in sync. Provide a textual way to inspect visual results.
3. Update documentation, licenses, generated output and the [source list](tools/source-files.txt). Review every added path. Keep it sorted. The clean packager rejects missing or unlisted files. Only submit material you have permission to distribute under the stated terms.
4. Run the commands below, then the applicable [service, browser or native tests](docs/TESTING.md). When changing persistence, include a reopen and rollback check on temporary copies. If you cannot run a host, explain which command still needs that host.

```sh
node tools/build-demo.mjs --check
node tools/lesson-proof.mjs --check
node --test tools/*.test.mjs portable/*.test.mjs tools/mac/example_test.cjs
python3 -IB tools/package_source.py --check
python3 -IB tools/test_public_check.py -v
```

## Starter issues

These are drafts. They can be reproduced without a cloud account.

### 1. Add a third named color comparison test

Pick the Lake swatch in the [pixel lesson](docs/PLAYGROUND.md). Check the result, then adjust one channel and export both states. Add a keyboard-only browser test that uses the same calculation as the source example.

**Acceptance** — both sides and their labels match the computed values, the Markdown agrees with the UI, and the test passes with networking disabled in English and Russian.

### 2. Document an actual Windows Reader session

Use [the Windows instructions](docs/PLATFORMS.md) on an available x64 or ARM64 machine. Exercise the package from a new folder containing spaces and Cyrillic text. Use a supplied teaching file or a locally compiled example.

**Acceptance** — report OS, CPU, browser and exact package digest. Verify the first lesson, a note edit, export, quit, reopen, and the same note in the saved copy. Redact the session address. Record any missing native dialogs or permissions.

### 3. Check the Studio comparison with VoiceOver

In a fresh Mac profile open **Museum tickets → admission → Compare C**. Navigate to **Try inputs**, change the number of children, choose another definition and close the comparison.

**Acceptance** — document focus order and spoken labels. The two source views are distinguishable, the updated total is announced once, and keyboard focus returns to a usable control after closing. Add a regression for any change in focus behavior. Report the OS and screen reader version.

---

# Как помочь ReverseMaxxing

Начните с [демо](docs/demo/index.html) или [проверок из исходников](docs/TESTING.md). Для тестов службы и карты можно обойтись без приложения для Mac, ключей и личных файлов.

## Сообщить об ошибке

Укажите версию приложения, ОС и архитектуру процессора, выбранный режим, действия до ошибки, ожидаемый и фактический результат. Для ошибки импорта добавьте формат и примерный размер файла. Для проблемы с картой полезны названия узлов и ожидаемая связь на небольшом искусственном примере.

Воспроизведите проблему на учебном примере или на файле, которым можно делиться. Проверьте снимки экрана и сообщения об ошибках на наличие имён, путей, комментариев и переписки. Оставьте ключи, токены, личную библиотеку и полные журналы на своём компьютере.

**Переносимый JSON содержит исходные файлы целиком.** JSON карты может раскрыть имена функций и внешних символов. Перед публикацией изучите [состав экспортов](PRIVACY.md#экспорт-и-обмен-файлами).

## Подготовить изменение

1. Воспроизведите нужное поведение на синтетических данных. По возможности добавьте регрессионный тест, который показывает проблему до исправления.
2. Правьте исходники. Для службы учитывайте [общие модули](port/independent/service/) и [компоновку пакета](port/independent/stage.py). Карта использует [общую модель](port/map-model.js) и [интерфейс](port/map-view.js). У [Reader](portable/) свой локальный процесс и веб-интерфейс.
3. Выполните [подходящие проверки](docs/TESTING.md). После изменения карты обновите демо командой `node tools/build-demo.mjs`. При изменении правил обмена данными обновите [описание приватности](PRIVACY.md) и проверьте чтение ранее сохранённых данных.
4. Перед отправкой проверьте список изменённых файлов. Исключите локальные проекты, ключи, содержимое `build/`, готовые пакеты приложений и личные логи.

В описании pull request объясните, что изменилось для пользователя, как это проверить и на каких системах вы запускали тесты. Для заметного изменения интерфейса приложите снимок на учебных данных. Если проверка требует оборудования или учётной записи, к которым у вас нет доступа, укажите, что осталось непроверенным.