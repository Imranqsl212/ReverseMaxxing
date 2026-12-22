# Build ReverseMaxxing

[Russian Mac build notes](#сборка-reversemaxxing-200-rc-1-для-mac) · [Test commands](TESTING.md) · [Components](THIRD-PARTY.md)

## Studio Next build 22 preview on Apple silicon

Use the new source tree for this preview. The release links below describe build 21. The preview keeps the Reader database separate from the [Deep Analysis index](deep-index.md).

Use macOS 14 or later on arm64, Apple Command Line Tools, Python 3.12, Node 22 or later, `ld.lld` and `lld-link`. The two optional GNU binaries are pinned to Apple clang 16.0.0 (clang-1600.0.26.6) with SDK 15.2. The builder rejects different products. Leave room for the expanded runtime, compiler and a separate output ZIP. Keep 8 GiB free beyond these files. On small machines set `RMX_BUILD_JOBS=1`.

For a fully offline build put the following files together in a folder named `Inputs` alongside the extracted source directory. Review their provenance in [Components](THIRD-PARTY.md). The source ZIP does not contain the vendor kits. An ordinary source checkout can run the synthetic tests without installing them.

| File | Expected SHA-256 |
| --- | --- |
| ReverseMaxxing-macOS-inputs.zip | `4eaa303b324afe556806601c9181e3f3d772339a1651c28e9d60e18d3fcb0d33` |
| ReverseMaxxing-editor-inputs.zip | `6cbce5a85c246618de6d8ad9359c2a9b5c2e9e52a8de80aee6242dd6ba4e8867` |
| ghidra_12.2_PUBLIC_20261016.zip | `2c2cd776db3c1f6a097ba418922378ac3649cadd5e844a6f5f088ae628a7be67` |
| OpenJDK25U-jdk_aarch64_mac_hotspot_25.0.5.1_2.tar.gz | `248353ea41be39d5d2c1c67c7ce0ae4d1668966aacd0c5308464bc1be42f677b` |
| capstone-5.0.9-py3-none-macosx_11_0_arm64.whl | `fc269c5082e17d7f9f265cd6980e2fdc6ab572df913951d76db0357e06b8001d` |

Run from the source root. Choose an unused output directory.

```sh
INPUTS="$PWD/../Inputs"
export RMX_BUILD_JOBS=1
export RMX_CAPSTONE_WHEEL="$INPUTS/capstone-5.0.9-py3-none-macosx_11_0_arm64.whl"
bash port/rebuild.sh "$INPUTS/ReverseMaxxing-macOS-inputs.zip" \
  --engine-122 "$INPUTS" --gnu-demanglers --output build/preview22 --headless
APP="$PWD/build/preview22/ReverseMaxxing.app"
codesign --verify --deep --strict "$APP"
python3.12 -IB port/check_app.py "$APP"
codesign --verify --deep --strict "$APP"
open "$APP"
```

The Mac builder compiles the decompiler locally. The optional `--gnu-demanglers` switch builds the 2.41 and 2.24 helpers from the locked archive, checks their sources and licenses, and verifies both local signatures before installing the pair. The staged sources, commands and hashes remain in `build/preview22/build/gnu`. Without that switch no GNU helper pair is bundled. Without the wheel the early instruction reader is unavailable. Without `--engine-122` the base engine and its matching runtime are retained. Changing the engine changes the analysis profile.

The [smoke test](../port/check_app.py) starts the local service twice on a private library. It does not test an AppKit window. Local ad hoc signing does not provide an Apple Developer ID or notarization. Keep the assembled application local. See [the Russian guide](DEEP.ru.md) for a first project.

## Studio Next build 21

Use the [full source archive](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-source.zip) for the prerelease. See [the Russian guide](STUDIO-NEXT.md), [review exchange](REVIEWS.md) and the [report SDK](EXTENSIONS.md). The older RC 1 archives predate this workflow. An Apple Silicon maintainer machine builds all three launchers. Use the locked Mac and editor inputs described below with the usual Mac build tools, Python 3.12 and Go 1.23 or later. Keep the uncompressed build directory including the parser notices in `build/cpp`. Choose fresh output directories each time.

```sh
python3.12 -IB tools/package_source.py --check
bash port/rebuild.sh /path/to/ReverseMaxxing-macOS-inputs.zip --output build/next21 --headless
(cd tools/studio/launcher && go test -count=1 ./...)
python3.12 -IB tools/studio/build_next.py build/next21/ReverseMaxxing.app build/next-launchers
python3.12 -IB tools/studio/check_next.py build/next-launchers
```

The builder verifies the signed input, staged service and UI, catalog and exact Mac helper digest. A compiler change may require reviewing and updating that digest. The generated launchers carry the application core, the platform-specific installer and the vendor manifest. Python, Java, editor engines, Ghidra and wheels come from the pinned vendor downloads. The Mac helper is already compiled. The Linux and Windows helpers come from the checked Ghidra archive. The builder does not publish anything.

Extract the release archive on the target host. Run the launcher with `--install-root` pointing to a new, writable parent directory. `--cache` selects a platform-specific vendor cache. `--install-only` prints the resulting app path. Subsequent launches use the same version directory. Older versions and libraries are kept separately. For an offline test, supply all files in the cache. Test the second launch with a different, empty cache. The archive checker also accepts `--target linux-x86_64 --cache /path/to/linux-cache` or the equivalent for `windows-x86_64` and `macos-arm64`.

```sh
./ReverseMaxxing-Studio --install-root ./test-runtime --cache ./linux-cache --offline --self-check
./ReverseMaxxing-Studio --install-root ./test-runtime --cache ./empty --offline --self-check
```

On Windows use `./ReverseMaxxing-Studio.exe` with the same options. On macOS the launcher is `ReverseMaxxing Studio.app/Contents/MacOS/ReverseMaxxing`. Its self-check exercises native windows and needs a graphical session. The browser self-check uses a temporary profile. It never prints a session URL. The separate `--headless` option on Windows and Linux prints a private link which should stay out of CI logs.

To reproduce the DWARF and CFG check below, use a development machine with Clang, LLD, the browser tools and `RMX_BROWSER` configured. The test compiles a local fixture and reads it as data.

```sh
mkdir -p build/visit
clang -target x86_64-linux-gnu -gdwarf-4 -g -fdebug-compilation-dir=. -O0 -c examples/visit.c -o build/visit/visit.o
ld.lld --entry main -o build/visit/museum build/visit/visit.o
node tools/desktop-ui.cjs build/next21/ReverseMaxxing.app/Contents/Resources build/visit/museum
node tools/assistant-structure.cjs build/next21/ReverseMaxxing.app
node --test tools/extensions.test.mjs tools/flow.test.mjs tools/review.test.mjs portable/build-review.test.mjs
```

### Setup recovery

Run a freshly built launcher in a terminal to see verified files, the percentage of verified bytes and network traffic. Allow 5 GiB for assembly. Setup checks the space for input copies before downloading. Use `--install-root` and `--cache` to choose larger volumes. Press Ctrl+C to interrupt setup. Relaunch with the same cache to resume. If a vendor ignores a byte range, the launcher restarts that file. A transient error gets one automatic retry. Each input must pass the full size and SHA-256 checks, including after a cache hit. A damaged named cache entry is preserved. Choose a new cache folder to retry.

### Windows x64 installation and restart check

On Windows x64 use Python 3.12, Node 22+ and Chrome. Start in the source tree from which the ZIP was built. Supply the expected SHA-256 from the build receipt or another trusted source. These PowerShell commands install the locked test driver and run three independent installations. Each installation downloads and verifies its pinned runtime inputs.

```powershell
npm ci --prefix tools/browser --ignore-scripts --no-audit --no-fund
$env:RMX_BROWSER = Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'
$zip = 'D:\Candidate\ReverseMaxxing-Studio-Next-windows-x86_64.zip'
$sha = Read-Host 'Expected ZIP SHA-256'
$out = Join-Path 'build' ('windows-check-' + [guid]::NewGuid())
python -IB -X utf8 tools/studio/windows_archive.py $zip --sha256 $sha --download --runs 3 --output $out
if ($LASTEXITCODE -ne 0) { throw 'Studio check failed' }
```

For offline testing use an already installed driver and replace `--download` with `--cache 'D:\Studio cache'`. For inspection alone on any platform use `--inspect-only`. Supply a fresh output directory each time. The [archive verifier](../tools/studio/windows_archive.py) records the exact ZIP, launcher, embedded source set, worker, bundled example and test script digests. A different embedded source set stops the run unless you explicitly request `--historical`. An optional `--source-revision` records the declared commit separately.

The [browser check](../tools/studio/windows-smoke.cjs) uses a new runtime and distinct Cyrillic and ASCII library names. It records whether the full path actually contains Unicode. Both launches per library run offline with a separate empty download cache. The first must analyse the built-in ticket example, show the exact function and save a note at its address. The second must reopen the same binary, function and note in a fresh browser context. Both must exit cleanly.

The verifier writes `identity.json` before installation. Inspect `summary.json` and `run-*.jsonl` in the output directory. The smoke runner enables service phase markers for its own processes. Timestamps show when the runner observed each marker. Terminal analysis failures stop the wait immediately. For a timeout, `waitingFor` identifies the next missing observation. A completed index containing the target with no visible row points to rendering. An independently visible target while the locator still waits points to the automation. A timeout on its own does not prove the cause. Reports exclude launch URLs, user paths, project IDs, note contents, code, raw errors and browser traces.

The [manual workflow](../.github/workflows/studio-windows.yml) accepts exactly one release tag or a run ID from this repository with an artifact named `studio-windows-x64` containing the ZIP at its root. It requires an independent ZIP digest, captures the package commit, and retains only the identity, summary and event records for seven days. A successful inspection, cross-build or browser-only run with `--resources` cannot verify Windows installation.

## Browser demo and site

Open [the single HTML file](demo/index.html) from the extracted archive to use the demo. Use Node.js 22+ to verify the demo. Creating the site ZIP also needs Python 3.11+ on your path as `python3`. Run the commands from the project root. Choose a fresh destination each time.

```sh
node tools/build-demo.mjs --check
node tools/lesson-proof.mjs --check
node tools/site.mjs --out build/website
node tools/site.mjs --check build/website
```

Open `build/website/ReverseMaxxing-site/index.html`. For a local HTTP preview run `node tools/site.mjs --serve build/website`. See the [site guide](site/README.md).

### Reproduce the artwork and recordings

Install the pinned browser tools with `npm ci --prefix tools/browser --ignore-scripts --no-audit --no-fund`. Set `RMX_BROWSER` to a local Chromium executable. Video capture also needs FFmpeg and ffprobe on your path. Use a Mac with Swift and AppKit to generate the PNG app icons.

```sh
node tools/brand.cjs --out build/artwork
node tools/site-capture.cjs --out build/footage --all
```

Each command writes to a fresh directory. Inspect the images and captions before copying selected files into `assets/` or `docs/site/media/`. Recording and encoding can vary across machines.

## Standalone Reader

For Reader 2.0.0 RC 2, build 21, use the [full source ZIP](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-source.zip) or the [smaller Reader source ZIP](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Reader-source.zip). Install Go 1.26.4 and Python 3.12+ to build. No Studio dependencies are required. In the extracted source root run the following command, using `python` in place of `python3` on Windows.

```sh
python3 portable/release_test.py
```

This exercises two local builds and the unpacked host. Use `python3 portable/build.py --target all` in a fresh checkout to produce all six ZIPs and their SHA-256 files. Native checks require matching systems. [Reader instructions](PLATFORMS.md) include host requirements, browser tests and the native smoke procedure.

## Studio for Apple Silicon

The Studio app needs macOS 14+ on Apple Silicon. Building also requires Apple Command Line Tools, a macOS SDK for that target, Python 3.11+, Node.js 22+, LLVM LLD with `ld.lld` and `lld-link` in PATH, and the two checked input kits. The verification host used macOS 15.1.1 arm64, SDK 15.2, Swift 6.0.3, Apple Clang 16.0.0, Python 3.14.7 and Node 26.10.0. The bundled service uses its own CPython 3.12.

**Availability.** Both input ZIPs are separate maintainer dependencies under redistribution review. The public tree includes their build scripts, checks and locks. It does not distribute the kits. The [bootstrap instructions below](#получение-зависимостей-разработчиком) describe recreating them from independently sourced inputs. That network route has not been tested for this candidate. Use the verified offline route when you have both kits.

From a clean extraction, put these files together in a sibling directory called `Inputs`. Do not rename them.

| Build input | Expected SHA-256 |
| --- | --- |
| `ReverseMaxxing-macOS-inputs.zip` | `4eaa303b324afe556806601c9181e3f3d772339a1651c28e9d60e18d3fcb0d33` |
| `ReverseMaxxing-editor-inputs.zip` | `6cbce5a85c246618de6d8ad9359c2a9b5c2e9e52a8de80aee6242dd6ba4e8867` |

```sh
KIT="$PWD/../Inputs/ReverseMaxxing-macOS-inputs.zip"
python3 -B tools/mac/inputs.py verify "$KIT"
python3 -B tools/mac/editor_inputs.py verify "$PWD/../Inputs/ReverseMaxxing-editor-inputs.zip"
bash port/rebuild.sh "$KIT" --output build/local --compact --headless
(cd build/local && LC_ALL=C shasum -a 256 -c ReverseMaxxing-macOS-arm64.zip.sha256)
codesign --verify --deep --strict build/local/ReverseMaxxing.app
```

The build validates the dependencies, compiles the app, checks local service workflows, verifies its catalog, creates a ZIP and compares it with a fresh extraction. `--compact` releases generated compiler caches and duplicated build inputs. `--headless` skips the AppKit window check. Run the [window tests](TESTING.md) separately. The local signature is ad hoc. No Apple service is contacted.

The builder uses a private scratch directory for Swift when TMPDIR contains non-ASCII characters. The runtime uses temporary file-system links for the Java class path when an install path requires them. The Java cache stays separate. No installation folder rename is needed.

## Reproduce a Studio archive

Make two new, independent extractions of the same source archive. Use the same two kits and tool versions. Set the output to a different empty destination in each invocation. From a matching source root run the comparison with the two resulting directories.

```sh
python3 -B tools/mac/repeat.py --compare ../run-a/bundle ../run-b/bundle
```

The comparison applies to locally ad hoc signed builds. It checks file manifests and the ZIP bytes. A match on one Mac does not establish reproducibility on another SDK or of time-stamped distribution signatures. Keep the source digest, kit digests, tool versions and both package checksums together.

---

# Сборка ReverseMaxxing 2.0.0 RC 1 для Mac

**Готовое приложение для macOS 14+ на Apple Silicon включает Java, Python и Ghidra.** Для запуска пользователю не нужны инструменты сборки. Версия и номер сборки заданы в [Info.plist](../port/Info.plist). Отдельные инструкции для Windows и Linux находятся в [описании Reader](PLATFORMS.md).

## Что проверять в исходниках

[Точка входа Swift](../port/main.swift) открывает окно AppKit с WebKit. [Сценарий подготовки](../port/independent/stage.py) собирает локальную службу из [модулей проекта](../port/independent/service), добавляет диалог по файлу, модули подключения к выбранным провайдерам, ресурсы интерфейса и учебные примеры. Код службы можно сравнить с файлами `.py` внутри `ReverseMaxxing.app/Contents/Resources/reversemaxxing/`. Выбор сторонних библиотек, их происхождение и ограничения описаны в [THIRD-PARTY.md](THIRD-PARTY.md).

## Чистая сборка с комплектом зависимостей

Выполняйте команды из корня копии исходников RC 1, сборка 19. Для сборки нужны Mac с Apple Silicon, Apple Command Line Tools со Swift и SDK для целевой версии macOS, Python 3.11+, Node.js 22+ и утилиты `lld-link` и `ld.lld`. Утилиты для сборки учебных файлов можно установить командой `brew install lld` при наличии Homebrew. Для проверок службы нужен доступ к локальному адресу `127.0.0.1`. Оставьте около 8 ГиБ свободного места для двух сборок и временных копий.

Положите **ReverseMaxxing-macOS-inputs.zip** и **ReverseMaxxing-editor-inputs.zip** в один каталог отдельно от исходников. Для второго архива можно явно задать `RMX_EDITOR_INPUTS`. Внутри него находятся зафиксированные среды выполнения WebAssembly и уведомления. Готовое приложение уже включает эти файлы. Контрольная сумма SHA-256 второго комплекта равна `6cbce5a85c246618de6d8ad9359c2a9b5c2e9e52a8de80aee6242dd6ba4e8867`.

Для повторного получения компонентов редактора из сети используйте [манифест](../tools/mac/editor.lock.json) и [сценарий проверки](../tools/mac/editor_inputs.py). Если исходный сервер изменит содержимое по тому же адресу, проверка прервётся. Сохраните локальную копию второго комплекта для автономной сборки.

```sh
python3 -B tools/mac/editor_inputs.py fetch build/editor-download
python3 -B tools/mac/editor_inputs.py archive build/editor-download ../Inputs/ReverseMaxxing-editor-inputs.zip
```

В примерах ниже используются два локальных комплекта. Положите их в отдельный каталог рядом с корневой папкой исходников. В командах он называется `Inputs`. Исходный архив этих ZIP не содержит.

```sh
KIT="$PWD/../Inputs/ReverseMaxxing-macOS-inputs.zip"
mkdir -p build
bash port/rebuild.sh "$KIT" --output build/local --compact --headless
```

[Сборщик](../port/rebuild.sh) создаёт новый каталог. Если `build/local` уже существует, выберите другое имя или опустите `--output` для автоматического выбора. Параметр `--compact` после компиляции удаляет из нового каталога сборки только временные копии зависимостей и кэши компилятора. Архивы входов и другие каталоги сохраняются. Для такой же очистки при двойной сборке передайте `--compact` вместе с `--inputs` сценарию `repeat.py`. Параметр `--headless` пропускает проверки, которым нужен графический сеанс. Для проверки окна запустите сборку в сеансе пользователя без этого параметра.

В каталоге вывода появятся `ReverseMaxxing.app`, `ReverseMaxxing-macOS-arm64.zip` и `ReverseMaxxing-macOS-arm64.zip.sha256`. Готовую сборку проверьте после распаковки. Не меняйте файлы подписанного приложения. Для повторного запуска используйте новую папку.

### Отпечатки входных файлов

[Зафиксированный манифест](../tools/mac/inputs.lock.json) описывает комплект и три файла зависимостей. [Загрузчик комплекта](../tools/mac/inputs.py) проверяет их перед распаковкой, затем сверяет имена, типы, содержимое, относительные ссылки и признаки исполняемых файлов. [Проверка Ghidra](../port/unpack.py) дополнительно сверяет 2 699 отобранных файлов движка.

| Что проверяется | Значение для сборки 19 |
| --- | --- |
| Размер ZIP с зависимостями | 342 335 195 байт |
| SHA-256 ZIP с зависимостями | `4eaa303b324afe556806601c9181e3f3d772339a1651c28e9d60e18d3fcb0d33` |
| Записей после распаковки | 5 360 |
| SHA-256 манифеста распакованного комплекта | `ebc18c4148edc1a462c9d863bc0951b0a116a8a9ff768fdbf13b8a9f67bc455a` |

Для отдельной проверки без сборки используйте новую папку. В ней останутся подкаталоги `engine`, `jre`, `runtime`, `node_modules` и `packages`.

```sh
python3 -B tools/mac/inputs.py restore "$KIT" build/inspected
```

## Как проверить воспроизводимость

Соберите два раза один и тот же снимок исходников без изменений между запусками. Используйте одинаковые версии инструментов и один комплект зависимостей.

```sh
PAIR="$PWD/build/check-pair"
python3 -B tools/mac/repeat.py --inputs "$KIT" --output "$PAIR" --compact
```

[Сценарий сравнения](../tools/mac/repeat.py) создаёт два независимых каталога, проверяет подписи ad hoc, сопоставляет манифесты приложений, сверяет контрольные суммы с файлами `.sha256` и сравнивает SHA-256 самих архивов. При различии манифестов выводит первые отличающиеся имена. Независимые готовые каталоги можно проверить отдельно. Вторая команда сравнивает каждый байт архивов.

```sh
python3 -B tools/mac/repeat.py --compare "$PAIR/first" "$PAIR/second-build"
cmp "$PAIR/first/ReverseMaxxing-macOS-arm64.zip" "$PAIR/second-build/ReverseMaxxing-macOS-arm64.zip"
```

[Отчёт о готовности RC 1](RELEASE_READINESS.ru.md) содержит результат сравнения на одном Mac. Воспроизводимость на другом Mac, в другой версии SDK или при сборке всех зависимостей из исходников требует отдельной проверки.

Для локальных сборок используются фиксированная дата ZIP, стабильный порядок записей, именованные объектные файлы, повторяемая линковка и подпись без сетевой метки времени. [Упаковщик](../tools/mac/package_app.py) распаковывает ZIP в каталог с пробелами и кириллицей, проверяет подпись копии и сверяет каждую запись с исходным пакетом.

Для сравнения окружений запишите версии инструментов. В локальной среде подготовки использовались macOS 15.1.1 arm64, SDK 15.2, Swift 6.0.3, Apple clang 16.0.0 (1600.0.26.6), LLD 23.1.2, Node.js 26.10.0, Python 3.14.7 для сценариев и zlib 1.2.12. Смена SDK, компилятора, версии Python или сжатия может изменить байты. Подпись издателя с меткой времени и билет Apple тоже меняют файлы. Сравнивайте локальные сборки до этих операций.

```sh
sw_vers
uname -m
xcrun --show-sdk-version
xcrun swiftc --version
xcrun clang --version
lld-link --version
node --version
python3 --version
python3 -c 'import zlib; print(zlib.ZLIB_RUNTIME_VERSION)'
```

## Получение зависимостей разработчиком

Для подготовки комплекта с нуля нужны JDK 21 с `jlink`, npm, `uv`, доступ к реестрам и проверенные файлы движка. Рекомендованные источники и сведения о версиях перечислены в [реестре компонентов](THIRD-PARTY.md).

### Подготовка движка

Скачайте бинарный ZIP [Ghidra 12.1.4 из релиза разработчиков](https://github.com/NationalSecurityAgency/ghidra/releases/tag/Ghidra_12.1.4_build). Укажите путь к нему и сравните SHA-256 со значением на странице релиза до распаковки. Это контрольная сумма исходного дистрибутива Ghidra. У комплекта ReverseMaxxing своя контрольная сумма в таблице выше.

```sh
GHIDRA_ZIP="$HOME/Downloads/ghidra.zip"
printf '%s  %s\n' ddac49f903da9d5bac833e5cc79395098b9c33cfd3279be5f31bd00387d2d4db "$GHIDRA_ZIP" | LC_ALL=C shasum -a 256 -c -
```

Распакуйте проверенный архив и назначьте `ENGINE` каталогом, внутри которого находятся `Ghidra`, `GPL`, `licenses` и `support`. Для сборки требуются также исходники C++ и пакет PyGhidra в местах, определённых в [unpack.py](../port/unpack.py). Следующая команда проверит подходящий каталог без запуска кода из него.

```sh
ENGINE=/path/to/ghidra-12.1.4
python3 -B - "$ENGINE" <<'PY'
from pathlib import Path
import sys
from port.unpack import selected_files
print(len(selected_files(Path(sys.argv[1]))))
PY
```

Если в полученной копии отсутствуют нужные файлы или отличается отпечаток, возьмите уже проверенную папку `engine` из распакованного комплекта. Например, после команды `restore` выше можно указать `ENGINE="$PWD/build/inspected/engine"`. Совпадение версии движка само по себе не подтверждает состав конкретной папки. Для сборки с загрузкой остальных зависимостей передайте каталог вместо ZIP.

```sh
RMX_EDITOR_INPUTS="$PWD/../Inputs/ReverseMaxxing-editor-inputs.zip" \
  bash port/rebuild.sh "$ENGINE" --output build/from-dependencies --headless
```

### Подготовка отдельного ZIP

[Генератор](../tools/mac/inputs.py) принимает каталог с `runtime`, `packages`, `node_modules` и `ghidra-12.1.4`. Если движок находится отдельно, передайте `--engine`. Параметры примера соответствуют [списку Python](../port/requirements.txt), [проекту npm](../port/package.json) и [зафиксированным версиям npm](../port/package-lock.json). Для первоначальной подготовки использовались uv 0.13.5 и npm 11.19.1.

```sh
PREP="$PWD/build/dependency-work"
mkdir -p build
mkdir "$PREP"
cp port/package.json port/package-lock.json "$PREP/"
npm ci --prefix "$PREP" --ignore-scripts --no-fund --no-audit
uv python install --install-dir "$PREP/runtime" --no-bin 3.12.15
PY="$PREP/runtime/cpython-3.12-macos-aarch64-none/bin/python3.12"
WHEEL="$ENGINE/Ghidra/Features/PyGhidra/pypkg/dist/pyghidra-3.1.0-py3-none-any.whl"
uv pip install --python "$PY" --target "$PREP/packages" --only-binary=:all: \
  --no-deps -r port/requirements.txt "$WHEEL"
python3 -B tools/mac/inputs.py create "$PREP" build/ReverseMaxxing-macOS-inputs.zip \
  --engine "$ENGINE"
```

Генератор создаёт Java-среду из JDK 21, выбранного через `/usr/libexec/java_home -v 21`. Он удаляет из подготовленной копии служебные пути и кэши установщиков. По умолчанию готовый комплект должен совпасть с закреплённым отпечатком. При повторном получении пакетов из сети даже те же номера версий могут дать другие байты.

При намеренном обновлении добавьте `--record build/candidate.lock.json` к команде `create` и выберите новое имя архива. Сравните полученный файл с `tools/mac/inputs.lock.json`, проверьте состав и уведомления, затем повторите независимые сборки. Параметр `--record` сам не заменяет манифест проекта.

## Проверка архива и подписи

Перейдите в каталог с ZIP и контрольной суммой. Для полученного извне архива сначала сверьте хеш с независимым доверенным источником. Выберите новый каталог для распаковки.

```sh
LC_ALL=C shasum -a 256 -c ReverseMaxxing-macOS-arm64.zip.sha256
mkdir checked
ditto -x -k ReverseMaxxing-macOS-arm64.zip checked
APP="$PWD/checked/ReverseMaxxing.app"
codesign --verify --deep --strict --verbose=2 "$APP"
codesign -dv --verbose=4 "$APP"
```

Метка `Signature=adhoc` обозначает локальную подпись без удостоверения издателя. Gatekeeper может остановить запуск загруженной копии. В доверенной сборке можно проверить встроенные программы с очищенным окружением.

```sh
RES="$APP/Contents/Resources"
env -i LANG=en_US.UTF-8 PATH=/usr/bin:/bin "$RES/jre/bin/java" -version
env -i LANG=en_US.UTF-8 PATH=/usr/bin:/bin "$RES/python/bin/python3.12" -IBS --version
```

## Дополнительные действия владельца Developer ID

Из корня исходников [сценарий выпуска](../tools/mac/distribute.py) позволяет отдельно проверить план подписи и создать подписанную копию. Первая команда только показывает план. Вторая использует указанный сертификат **Developer ID Application**, его закрытый ключ в Связке ключей и сетевую службу меток времени. Переменная `DEVELOPER_ID` содержит полное имя или отпечаток удостоверения. Подробности приведены в [инструкции Apple по подписи](https://developer.apple.com/documentation/xcode/creating-distribution-signed-code-for-the-mac).

```sh
python3 -B tools/mac/distribute.py plan build/local/ReverseMaxxing.app
python3 -B tools/mac/distribute.py sign build/local/ReverseMaxxing.app \
  --identity "$DEVELOPER_ID" --output build/distribution
```

После проверки подписанной копии владелец может отдельно инициировать [нотариальную проверку Apple](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow). **Следующая команда отправляет архив приложения в Apple.** Укажите в `NOTARY_PROFILE` имя подготовленного профиля `notarytool` в Связке ключей.

```sh
python3 -B tools/mac/distribute.py notarize build/distribution/ReverseMaxxing.app \
  --profile "$NOTARY_PROFILE"
```

После ответа `Accepted` сценарий прикрепляет билет, проверяет его после распаковки, запускает оценку Gatekeeper и создаёт новую контрольную сумму. Самостоятельно проверяйте результат для каждой конкретной сборки.

## Тесты без сборки приложения

```sh
python3 -B -m unittest discover -s tools/mac -p 'test_*.py' -v
uv run --isolated --python 3.12 --with-requirements tests/requirements.txt \
  python -I -B -m unittest discover -s tests -p 'test_independent_storage.py' -v
```

Второй запуск может загрузить тестовые зависимости. Он проверяет временные библиотеки SQLite, перенос JSON, совместимость кэша, одновременные импорты и сохранность заметок при ошибках. См. также [публичные тесты](TESTING.md) и [проверку упаковки в CI](../.github/workflows/macos.yml).

