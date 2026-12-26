# Components and provenance · ReverseMaxxing

[Русский раздел](#проверка-компонентов-на-mac) · [Project notices](../NOTICE.md) · [Build instructions](BUILD.md) · [Reader guide](PLATFORMS.md)

The [MIT license](../LICENSE) covers the owner's contributions, including the authorized project-storage code adapted from 1.5. Third-party files keep their terms. Keep **the fully assembled Studio runtime and its two input kits** local for review. The browser demo and Reader can be built without them. No model weights, provider keys or saved projects are required.

## Local Studio preview · build 22

The [offline Mac variant](BUILD.md#studio-next-build-22-preview-on-apple-silicon) accepts a separate [Ghidra 12.2 archive](https://github.com/NationalSecurityAgency/ghidra/releases/tag/Ghidra_12.2_build) and [Temurin 25.0.5.1+2 JDK](https://github.com/adoptium/temurin25-binaries/releases/tag/jdk-25.0.5.1%2B2). The [engine loader](../tools/mac/engine122.py) pins both archives, the PyGhidra 3.2.0 wheel inside the Ghidra release, the C++ source inventory and the resulting runtime. It preserves the vendor notices and JDK license directory. The [optional Capstone 5.0.9 wheel](../tools/mac/decoder.py) supplies the early instruction decoder under BSD-3-Clause with its upstream notices.

The optional [GNU helper builder](../tools/mac/gnu.py) uses the sources and GNU license texts in the same locked Ghidra archive. Keep the corresponding source inventory, licenses, recorded commands and modifications with the local review materials. The public source list includes the builder and synthetic checks. It excludes the compiled helpers, third-party source archive, JDK, wheels and test applications. Review distribution rights and corresponding-source requirements before any separate binary release.

## Studio Next launchers · build 21

The [release archives](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/studio-v2.0.0-next.21) include the Studio core, examples, report SDK and the Go launcher. Each archive carries `GO-LICENSE.txt`, the original project notices, the MIT texts for React, React DOM and Scheduler in `licenses/` and the two font notices in `shared/fonts/`.

On macOS the installer also includes the native UI and a locally compiled helper from the Ghidra 12.1.4 decompiler sources. Its archive carries `GHIDRA-LICENSE.txt`, `HELPER-NOTICE.txt` with the Bison parser exception and `GPL_3.html`. See the [build script](../port/decompiler.py) and [pinned helper digest](../tools/studio/build_next.py). Windows and Linux obtain their helper from the verified upstream Ghidra archive during setup.

Java, Python, the complete Ghidra distribution, Python wheels and WebAssembly language runtimes are downloaded separately. See the [base download list](../tools/studio/downloads.json) and [Windows and Linux overrides](../tools/studio/platforms.json). The assembler writes the selected list to `Contents/Resources/licenses/studio-downloads.json`. The installed app and offline build kits remain local review artifacts.

## Studio RC 1 setup for Apple Silicon

The [public installer](../tools/studio/README.md) includes the native arm64 executable, the local service, the interface and the project examples. React, React DOM and Scheduler retain their MIT texts. The two WOFF2 subsets retain their OFL notices. The installer excludes the assembled Java, Python, Ghidra and WebAssembly trees, compiled Ghidra helper and both offline input kits. [Vendor URLs and SHA-256 values](../tools/studio/downloads.json) describe what is fetched separately during setup.

The original editor lock labels the LLVM 8.0.1 license as `clang-LICENSE`. Setup retrieves those exact bytes from LLVM and adds the distinct Clang text under `licenses/clang-8.0.1-LICENSE`. The installer preserves the recorded runtime hashes. The assembled application is for local use. See the review items below before redistributing a full copy.

## Which files travel together?

| Delivery | Actual external content | Where to check |
| --- | --- | --- |
| Full source and Reader source | Two WOFF2 subsets with their notices. The same fonts and notices are also embedded in the generated lesson. Tool and package manifests describe additional build requirements. | [Reviewed file list](../tools/source-files.txt), [source packager](../tools/package_source.py) and [font directory](../shared/fonts) |
| Standalone demo and static site | Embedded fonts with combined OFL texts in the HTML template `font-licenses`. The site also has the two individual notices next to its fonts. The lesson record and SVG mark come from the project. | [Map and lesson generator](../tools/build-demo.mjs), [classroom originals](../shared/lessons), [project mark](../port/mark.svg) |
| Reader on macOS, Linux and Windows | A Go executable with an embedded local interface, lesson, fonts, Go runtime, standard library and linked code from the toolchain's vendored modules. No Go module download is required. | `LICENSE`, `licenses/Go-LICENSE.txt`, `licenses/Inter-OFL.txt`, `licenses/JetBrainsMono-OFL.txt`, [Reader packager](../portable/build.py) |
| Studio on macOS arm64 | Native shell, generated teaching programs, Python service, Java image, selected Ghidra files, Python packages, bundled React UI and WebAssembly lessons. | Within `Contents/Resources/`, see `THIRD-PARTY.md`, `DEPENDENCIES.json`, `licenses/`, `jre/legal/` and package-specific notices. |
| Development and tests | Swift and compiler tools, Go, Node.js, Python, npm, esbuild 0.25.12, [Playwright Core 1.61.1](../tools/browser/package-lock.json) and an installed browser. Test dependencies are listed in [tests/requirements.txt](../tests/requirements.txt). | [Studio lockfile](../port/package-lock.json), [Go module](../portable/go.mod) and [CI recipes](../.github/workflows) |

**Fonts.** [Inter UIMix](../shared/fonts/Inter-OFL.txt) reports 4.001, git-66647c0bb. [JetBrains Mono UIMix](../shared/fonts/JetBrainsMono-OFL.txt) reports 2.211. The installed WOFF2 name tables identify both as OFL 1.1. The subsets and attribution files are preserved byte for byte. [The notice generator](../tools/mac/notices.py) pins all four hashes. These are the supplied subsets. A reproducible subsetting recipe for the original TTF files is unavailable.

**Go.** The reference Reader uses [Go 1.26.4](https://go.dev/dl/#go1.26.4) with no CGO. The release check reads the executable's build record and platform header, compares the embedded web resources and verifies the shared BSD-3-Clause text. For `golang.org/x` packages the version comes from that toolchain's `src/vendor/modules.txt`. The report includes a package only when its path is present in the executable. A new toolchain needs a fresh review of those versions and license texts. A compiled target still needs native testing.

Add `--go-root "$(GOTOOLCHAIN=local go env GOROOT)"` to either SBOM command when inspecting a Reader ZIP on the build host. This rechecks the installed version, full vendor manifest and five license files against reviewed hashes. The tool reads metadata locally, records no installation path and produces the same bill with or without this extra check. The runtime entry includes the reviewed manifest hash.

**Studio.** The base snapshot fixes CPython 3.12.15, 25 [package pins](../port/requirements.txt) plus PyGhidra 3.1.0, [Eclipse Temurin 21.0.12.1+1](https://github.com/adoptium/temurin21-binaries/releases/tag/jdk-21.0.12.1%2B1) and the selected parts of [Ghidra 12.1.4](https://github.com/NationalSecurityAgency/ghidra/releases/tag/Ghidra_12.1.4_build). The installed React 19.2.4, React DOM 19.2.4 and Scheduler 0.27.0 share `web/react.js`. Each has an MIT copy under `licenses/`. The reference Java image has 39 modules. Its 145 legal file entries include internal symlinks. Ghidra has 36 component notice files plus 8 under `GPL/licenses/`.

The [engine selector](../port/unpack.py) checks 2,699 inputs before filtering. The optional YAJSW 13.18 server launcher, 57 files including 42 JARs, stays in the sealed input archive. Studio retains the server interface JAR. The build separately compiles the engine helper from C++ and copies the other runtime files. The reference projection compares 4,024 unchanged files against the base ZIP.

**Script editor.** The [editor input lock](../tools/mac/editor.lock.json) records source URLs and hashes for 25 inputs. The [staging tool](../tools/mac/editor_inputs.py) also checks the six unpacked or derived outputs and package metadata for `@runno/wasi` 0.10.3 and `@antonz/lua-wasi` 5.4.6. Other inputs include CPython 3.11.3, WasmEdge QuickJS, Clang and LLD 8.0.1 and WASI system files. The Go Reader's teaching interpreters use the project's own Java and Rust subsets. The Java runtime in Studio supports the program reader separately.

## Verify a source candidate offline

Run from a matching full checkout with Python 3.12 or later. Use fresh directories. The [public source check](../tools/public_check.py) compares reviewed paths, digest, file type, executable flags, link targets and archive metadata. It refuses symlinks in the public sources. The reported source identity is SHA-256 of the compact sorted UTF-8 JSON mapping of relative file names to SHA-256 values. Archive hashes also cover packaging.

```sh
python3 -IB tools/package_source.py --output build/archives --tree build/github --reader-tree build/reader
python3 -IB tools/public_check.py --tree build/github --archive build/archives/ReverseMaxxing-source.zip --report build/source.json
python3 -IB tools/public_check.py --reader --tree build/reader --archive build/archives/ReverseMaxxing-Reader-source.zip --report build/reader.json
python3 -IB tools/mac/sbom.py generate build/archives --scope sources --output build/bom
python3 -IB tools/mac/sbom.py verify build/archives --scope sources --output build/bom
```

The [SBOM exporter](../tools/mac/sbom.py) reads ZIPs directly, without extracting programs or executing them. It writes one [CycloneDX 1.5 JSON](https://cyclonedx.org/docs/1.5/json/) per selected artifact. Each ZIP gets its own SHA-256 and the hash of every regular file and symlink payload. Directory records have no payload. The exporter compares receipts when present. Use `--demo path/to/index.html` to check an independently staged copy against the checkout. Multiple input folders are allowed. The same named ZIP in two folders stops the check.

| `--scope` | Selection |
| --- | --- |
| `sources` | Both source ZIPs, standalone demo and the site ZIP if present |
| `site` | Required `ReverseMaxxing-site.zip` and standalone demo |
| `readers` | Available Reader ZIPs only. Add `--all-readers` to require x64 and arm64 for all three operating systems. |
| `public` | Source set plus available Readers. Excludes Studio. Select only the intended candidate directories. |
| `studio` | Local Mac application ZIP only |
| `release` | Default local inventory. Requires both sources, Studio and Windows and Linux x64 Readers, adds the demo and any other recognized Reader or site ZIP. |

Each JSON records provenance in `rmx:` properties. A component's own `hashes` refer to its exact bytes where available. `rmx:evidence-sha256` identifies the inspected file, such as a shared bundle or Python METADATA. Each Python distribution's RECORD is checked against its installed files. Java entries distinguish JAR manifests, Maven metadata, filename versions and digest-only identities. Nested editor archives include the exact member digest. Empty archive placeholders are omitted from the library list.

Where available, `externalReferences` records a public release page, credited project or locked input. A digest attached to a distribution URL identifies the upstream input in the lock. The audit works offline and never fetches the referenced URL.

For the 26 installed Python distributions the exporter checks each repository or home page against its installed metadata and a reviewed list. These declarations provide leads for finding source releases. They do not identify the exact source commit for an installed wheel. The Studio inventory also records separate digests for 22 `LICENSE`, 13 `NOTICE` and one `COPYING` file found at JAR roots or under `META-INF`, including files with a `.txt` extension. Module notices are listed separately.

The root properties `rmx:recipe` and `rmx:recipe-sha256` identify the entry script. `rmx:review-source-sha256` identifies the matching checkout used for the inspection. For compiled Reader packages this is the Reader source tree. For all other artifacts it is the full tree, which contains the source packager. Each source ZIP also records its own extracted identity in `rmx:source-sha256`. Compare those identities with the two source reports above. Rebuild independently to establish whether a compiled executable follows from the same sources.

The composition is marked **incomplete**. Studio's dependency graph includes only unconditional Python `Requires-Dist` statements and regular dependencies of the three bundled npm packages. Optional extras, conditional declarations, peer dependencies and links inside compiled programs are outside this graph. Package inclusion cannot prove every runtime dependency, upstream revision or licensing obligation. The `verify` command compares all generated JSON bytes with a fresh local calculation. Match the release checksum list with a trusted independent copy and check signatures separately.

## Check a local Studio kit

```sh
python3 -B tools/mac/inputs.py verify ReverseMaxxing-macOS-inputs.zip
python3 -B tools/mac/editor_inputs.py verify ReverseMaxxing-editor-inputs.zip
python3 -B tools/mac/dependencies.py verify build/local/ReverseMaxxing.app --inputs ReverseMaxxing-macOS-inputs.zip
```

The first two commands accept `--report` with a new JSON path. They check actual archive members in place. [The base lock](../tools/mac/inputs.lock.json) fixes the ZIP and its logical tree. For editor inputs, the required member hashes and a byte match of the outer ZIP are reported separately. Studio's **Tools → Components** checks the resource catalog on demand without reading user projects or contacting any service.

The base report also reconstructs the engine selection fingerprint and identifies the five installed npm packages. The esbuild package and its Darwin arm64 executable are build inputs only. The platform package declares MIT but has no separate license file in the kit. Its row links to `node_modules/esbuild/LICENSE.md` and marks the notice as shared. The npm tarball integrity strings come from the lockfile. The installed file hashes are calculated separately from the ZIP entries.

### Review before external distribution

- **LIEF 0.16.6.** The installed `packages/lief-0.16.6.dist-info/METADATA` declares Apache 2.0. The installed distribution has no dedicated license text. The catalog points to the shared Apache 2.0 text. Obtain the exact release's notices and the conditions for its bundled libraries.
- **JPype1.** The installed Python distribution is 1.5.2. Its verified `packages/org.jpype.jar` reports Implementation-Version 1.5.1. The inventory preserves both versions.
- **Java, Ghidra and Python.** Check module and JAR notices, the selected GPL components, required source availability and any modifications against the exact upstream builds. The CPython tree came from an [Astral-managed distribution](https://docs.astral.sh/uv/concepts/python-versions/). The runtime's LICENSE text alone leaves the provenance of some linked native libraries open. A fresh rebuild from upstream downloads has not been shown to reproduce the private snapshots.
- **WebAssembly.** Some locked URLs track upstream branches. The binary hashes fix the local files. Verify the corresponding QuickJS and WASI library revisions, required notices for embedded code and source availability before redistribution. Related notices for the nonempty libraries in `web/languages/clang.fs` and `python.fs` are identified separately.
- **Ownership and earlier inputs.** The old compiled UI, third-party dependency trees and experiment archives remain excluded. The [owner's notice](../NOTICE.md) records authorized code adaptations. An exact-file exclusion list cannot establish authorship of later edits.

## Проверка компонентов на Mac

Здесь описан комплект для macOS arm64. [Лицензия проекта](../LICENSE) относится к собственному коду. Для поставляемых библиотек, шрифтов и инструментов сохранены отдельные условия. Состав Reader для macOS, Windows и Linux описан в [руководстве по платформам](PLATFORMS.md).

### Как сверить конкретное приложение

Откройте **Инструменты → Компоненты**. В английской навигации выберите **Tools → Components**. В списке указаны версии из файлов приложения и пути к необходимым ресурсам. Раскройте компонент, чтобы увидеть эти пути. Само открытие списка не запускает инструменты и не сверяет контрольные суммы.

Нажмите **Сверить файлы**. Служба прочитает файлы внутри приложения и сравнит их с ведомостью по SHA-256. Результат показывает общее число расхождений и первые 30 имён. В разделе **Состав по ведомости** можно искать по названию, версии, лицензии и пути. Если номер выпуска отсутствует, показано начало SHA-256. Для сохранения результата выберите **Сохранить отчёт JSON**. В отчёт входят версии, контрольные суммы, относительные пути, сведения о лицензиях и обнаруженные расхождения. При проверке служба не читает проекты и ключи, не обращается к моделям и не отправляет отчёт.

В Finder откройте меню `ReverseMaxxing.app` и выберите **Показать содержимое пакета**. Пути в ведомости указаны относительно `Contents/Resources/`.

| Файл | Содержание |
| --- | --- |
| `THIRD-PARTY.md` | Относительные ссылки на тексты лицензий, уведомления и метаданные установленных пакетов. |
| `DEPENDENCIES.json` | Версия и номер сборки, отпечатки входных данных, список зависимостей и SHA-256 всех обычных файлов и внутренних ссылок в `Resources`, за исключением самой ведомости. |
| `licenses/editor/editor.lock.json` | Источники и SHA-256 загруженных материалов для редактора. |

Для проверки готовой сборки из соответствующего дерева исходников используйте первую команду. Вторая также сравнит напрямую скопированные файлы Java, Python, Ghidra и лицензии интерфейса с зафиксированным архивом для сборки. Обе команды выполняются офлайн, без изменения приложения.

```sh
python3 -B tools/mac/dependencies.py verify build/local/ReverseMaxxing.app
python3 -B tools/mac/dependencies.py verify build/local/ReverseMaxxing.app --inputs ReverseMaxxing-macOS-inputs.zip
```

Сборку и проверку контрольных сумм можно повторить по [инструкции по сборке](BUILD.md). Для сопоставления доступны [манифест исходного комплекта](../tools/mac/inputs.lock.json), [версии Python-пакетов](../port/requirements.txt), [фиксация npm](../port/package-lock.json) и [список редактора](../tools/mac/editor.lock.json). В режиме подготовки из каталога разработчика сверка с ZIP пропускается.

## Как формируется ведомость

[Генератор уведомлений](../tools/mac/notices.py) проверяет наличие лицензий и метаданных. [Генератор ведомости](../tools/mac/dependencies.py) проверяет версии, повторно формирует ресурсы редактора из проверенных исходных архивов и сверяет копии исходных модулей. Он записывает JSON в стабильном порядке, без времени запуска и абсолютных путей. Эти шаги уже встроены в сборку. Для ручной подготовки нужен каталог `build/` рядом с приложением с подкаталогами `editor-inputs` и `node_modules`. Выполняйте следующие команды только в рабочей копии **до подписи**.

```sh
python3 -B tools/mac/notices.py build/local/ReverseMaxxing.app
python3 -B tools/mac/normalize.py build/local/ReverseMaxxing.app
python3 -B tools/mac/dependencies.py generate build/local/ReverseMaxxing.app
```

В каждой строке зависимости указана сумма конкретного файла в поле `path`. Для Python-пакетов это `METADATA`, для библиотек React — общий модуль `web/react.js`. Раздел `files` охватывает также все их остальные файлы в пакете. Права запуска различаются на уровне наличия исполняемого бита. Для символических ссылок сверяется текст относительной ссылки и проверяется её внутренний адресат. Пустые каталоги, расширенные атрибуты и исполняемый файл оболочки в `Contents/MacOS/` находятся за пределами проверки. Сведения о сборке сверяются с `Contents/Info.plist`.

Встроенный отчёт обнаруживает расхождения с локальной ведомостью. Проверяйте отдельно подпись приложения, происхождение архивов и полноту уведомлений. Замена файлов и ведомости одновременно находится за пределами этой проверки. При повторной подписи вложенных программ и JAR сначала обновите ведомость в рабочей копии, затем подпишите внешний пакет. Сверка с исходным ZIP ожидает неизменённых байтов вложенных программ в локальной сборке.

## Python и пакеты

**CPython 3.12.15 для macOS arm64** подготовлен через `uv`. Для управляемых сборок CPython [uv использует дистрибутивы Astral python-build-standalone](https://docs.astral.sh/uv/concepts/python-versions/). Исходные материалы доступны на [странице Python 3.12.15](https://www.python.org/downloads/release/python-31215/). Копия условий расположена в `python/lib/python3.12/LICENSE.txt`. См. также [историю и лицензии CPython](https://docs.python.org/3.12/license.html).

Приложение поставляет собственный интерпретатор, разделяемую библиотеку и сокращённый набор стандартных модулей для локальной службы. Средства установки пакетов, Tkinter и тестовый набор исключены при подготовке. Для проверки лицензий зависимостей, встроенных в готовые модули, сопоставьте точную сборку с [метаданными полного архива Astral](https://docs.astral.sh/python-build-standalone/distributions/). Текст лицензии интерпретатора сам по себе не описывает каждую связанную библиотеку.

В приложение входят 25 пакетов с версиями из [requirements.txt](../port/requirements.txt) и PyGhidra 3.1.0 из дистрибутива движка. Во время подготовки `uv` получает пакеты из настроенного индекса Python. [По умолчанию uv использует PyPI](https://docs.astral.sh/uv/concepts/indexes/). Внутри пакета смотрите `packages/*.dist-info/METADATA`, `LICENSE*`, `NOTICE` и подкаталоги `licenses/`.

| Назначение | Установленные версии |
| --- | --- |
| Работа с файлами и Java | lief 0.16.6, jpype1 1.5.2, pyghidra 3.1.0 |
| Локальный HTTP-сервис | fastapi 0.115.12, starlette 0.46.2, uvicorn 0.34.3, websockets 15.0.1 (BSD-3-Clause), h11 0.16.0, python-multipart 0.0.36, click 8.5.1 |
| Данные и типы | pydantic 2.11.5, pydantic-core 2.33.2, annotated-types 0.8.0, typing-extensions 4.16.0, typing-inspection 0.4.5 |
| Запросы и ввод-вывод | httpx 0.28.1, httpcore 1.0.9, anyio 4.16.0, certifi 2026.11.20, idna 3.22 |
| Системные службы и вспомогательные библиотеки | keyring 25.6.0, jaraco.classes 3.4.0, jaraco.context 6.1.2, jaraco.functools 4.6.0, more-itertools 11.2.1, packaging 25.0 |

**Особый случай LIEF.** У 25 пакетов в `.dist-info` есть отдельные тексты лицензий. В файле `packages/lief-0.16.6.dist-info/METADATA` указана Apache License 2.0, а отдельный файл лицензии в этой сборке LIEF отсутствует. Локальный список указывает на общий текст `engines/ghidra/licenses/Apache_License_2.0.txt`. Для сверки доступны [лицензия проекта LIEF](https://github.com/lief-project/LIEF/blob/main/LICENSE) и [условия Apache 2.0](https://www.apache.org/licenses/LICENSE-2.0). При подготовке дистрибутива дополнительно проверьте уведомления именно для версии 0.16.6 и её встроенных зависимостей.

Для пакета jpype1 версии 1.5.2 в манифесте поставляемого org.jpype.jar указана версия 1.5.1. В отчёте сохранены обе версии.

## Java и Ghidra

| Компонент | Источник и состав | Где искать условия |
| --- | --- | --- |
| Java 21.0.12.1 | [Eclipse Temurin JDK 21.0.12.1+1](https://github.com/adoptium/temurin21-binaries/releases/tag/jdk-21.0.12.1%2B1) для macOS AArch64. [jlink](https://docs.oracle.com/en/java/javase/21/docs/specs/man/jlink.html) создаёт среду с 39 модулями, выбранными для приложения. | `jre/legal/` содержит 145 файловых записей с учётом внутренних ссылок. Начните с `java.base/LICENSE`, `ADDITIONAL_LICENSE_INFO` и `ASSEMBLY_EXCEPTION` в этом каталоге. |
| Ghidra 12.1.4 | [Официальный выпуск Ghidra](https://github.com/NationalSecurityAgency/ghidra/releases/tag/Ghidra_12.1.4_build). Подготовленный комплект включает JAR, ресурсы, пакет PyGhidra и исходные файлы C++ для сборки служебного компонента arm64. | `engines/ghidra/LICENSE`, 36 файлов в `engines/ghidra/licenses/` и ещё 8 в `engines/ghidra/GPL/licenses/`. |

Среда Java рассчитана на приложение. Для её повторного получения нужен полный JDK с `jlink`. При обновлении проверьте [условия OpenJDK и область действия исключения Classpath](https://github.com/openjdk/jdk21u/blob/master/LICENSE), тексты конкретных модулей и доступность соответствующих исходников. В составе Ghidra есть библиотеки с собственными лицензиями, включая материалы в дереве `GPL/`. [Основная лицензия Ghidra](https://github.com/NationalSecurityAgency/ghidra/blob/master/LICENSE) не заменяет их уведомления.

[Отбор файлов Ghidra](../port/unpack.py) исключает часть материалов исходного дистрибутива и проверяет отпечаток выбранных входов. После сверки отпечатка из приложения исключены 57 файлов необязательной серверной оболочки YAJSW 13.18. В комплекте зависимостей они остаются для проверки исходного состава. Офлайн-комплект предназначен для сборки ReverseMaxxing. Перед его передачей отдельно сверьте исходные архивы, лицензии JAR и нативных библиотек, а также доступность соответствующего исходного кода.

## Интерфейс и шрифты

- React 19.2.4, React DOM 19.2.4 и Scheduler 0.27.0 входят в локальный модуль `web/react.js`. Условия MIT скопированы в `licenses/react/LICENSE`, `licenses/react-dom/LICENSE` и `licenses/scheduler/LICENSE`. См. [лицензию React](https://github.com/react/react/blob/main/LICENSE).
- Inter и JetBrains Mono используются в виде локальных файлов WOFF2. Условия SIL Open Font License 1.1 и атрибуция включены в `web/fonts/`. В исходниках доступны [Inter-OFL.txt](../shared/fonts/Inter-OFL.txt) и [JetBrainsMono-OFL.txt](../shared/fonts/JetBrainsMono-OFL.txt). Сверить материалы можно с [Inter](https://github.com/rsms/inter/blob/master/LICENSE.txt) и [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono/blob/master/OFL.txt).

[package.json](../port/package.json) указывает прямые зависимости, а [package-lock.json](../port/package-lock.json) содержит точные архивы npm, их контрольные суммы и зависимости для разных платформ. При подготовке используется [npm ci](https://docs.npmjs.com/cli/v11/commands/npm-ci/). В комплекте для сборки также находятся esbuild 0.25.12, его исполняемый файл для Apple Silicon и `node_modules/esbuild/LICENSE.md`. Для запуска готового интерфейса Node.js и esbuild не нужны.

## Перед передачей файлов

Проверяйте приложение, архив исходников и комплект зависимостей по отдельности. Для каждого набора сверяйте фактически вложенные файлы, уведомления об авторстве и изменениях, тексты лицензий и требуемые исходные материалы. [Инструкция по сборке](BUILD.md) содержит команды получения зависимостей и проверки воспроизводимости. Автоматический список служит для проверки состава и не подтверждает права на распространение.


## Среды выполнения редактора

Приложение Studio и оба архива зависимостей пока предназначены для локальной проверки. В экспортируемом отчёте CycloneDX личные проекты отсутствуют. Для Java и Rust в Studio 2.0 предусмотрены небольшие учебные интерпретаторы с ограниченным синтаксисом. Исходник находится в `web/lessons.js`. Проверка также охватывает упакованный `web/runtime-worker.js`. Комплектная Java для Ghidra работает отдельно от учебных заданий редактора.

Редактор на Mac локально запускает модули WebAssembly в отдельном потоке с виртуальными файлами. [Runno WASI](https://github.com/taybenlor/runno) предоставляет интерфейс WASI. В [перечне загрузок](../tools/mac/editor.lock.json) зафиксированы адреса и SHA-256 для CPython 3.11.3, [WasmEdge QuickJS](https://github.com/second-state/wasmedge-quickjs), [Lua WASI](https://github.com/nalgeon/lua-wasi) 5.4.6, [Clang, компоновщика и системных файлов](https://github.com/binji/wasm-clang), включая [wasi-libc](https://github.com/WebAssembly/wasi-libc). Версия Python в редакторе отличается от версии Python локальной службы.

[Сценарий подготовки](../tools/mac/editor_inputs.py) формирует отдельный комплект `ReverseMaxxing-editor-inputs.zip`. Контрольная сумма SHA-256 проверенного комплекта равна `6cbce5a85c246618de6d8ad9359c2a9b5c2e9e52a8de80aee6242dd6ba4e8867`. В приложении тексты лицензий и список загрузок находятся в `Contents/Resources/licenses/editor/`. Архив исходников содержит сценарий и перечень загрузок. Сами среды в архив исходников не входят. Перед публичной раздачей приложения проверьте комплектность уведомлений и условия распространения всех вложенных библиотек и системных файлов.
