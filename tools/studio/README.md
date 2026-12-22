# ReverseMaxxing Studio 2.0.0 RC 1 · Build 19

macOS 14 or later on Apple Silicon. The native Studio interface is prebuilt. This installer assembles a local application using verified downloads from the original providers. Allow 5 GiB of free space, 887 MB of downloads and several minutes for compilation. No Apple notarization or verified publisher signature.

1. Install Apple Command Line Tools if needed with `xcode-select --install`. Wait for installation to finish.
2. Compare the ZIP with the SHA-256 published on the release page. Extract the entire folder.
3. Open Terminal in the extracted folder and run `bash Install.command`. No administrator password is required by this script.
4. Open `~/Applications/ReverseMaxxing Studio 2.0.0 RC 1/ReverseMaxxing.app`. Select **Choose file** or open the included example.

## Установка на Mac

Нужен Mac с Apple Silicon и macOS 14 или новее. Установите Apple Command Line Tools командой `xcode-select --install`, если их ещё нет. Для установки потребуется 5 ГиБ свободного места и около 887 МБ загрузок. У приложения локальная подпись ad hoc без нотариального заверения Apple.

Сверьте SHA-256 архива со значением на странице выпуска. Распакуйте всю папку, откройте в ней Терминал и выполните `bash Install.command`. Готовое приложение появится в `~/Applications/ReverseMaxxing Studio 2.0.0 RC 1/`. Запустите ReverseMaxxing.app и выберите файл. Предыдущие сборки и проекты сохраняются.

## What the installer does

The package includes the project's native arm64 executable, interface, local service, examples and build scripts. React, React DOM and Scheduler carry MIT notices under `core/Contents/Resources/licenses`. Font notices are in `core/Contents/Resources/web/fonts`. Project terms and attribution are in `source/LICENSE` and `source/NOTICE.md`.

The installer checks the files listed in `contents.json`. It fetches 55 pinned inputs over HTTPS from GitHub, PyPI's file host, npm, Runno and Lua. See `downloads.json` for all URLs, sizes and SHA-256 values. The Mac verifies these files before extracting or running them. The Java image, Python runtime and packages, Ghidra and WebAssembly runtimes stay on your Mac. The helper is compiled locally, the app receives an ad hoc signature, and setup verifies the signature and dependency catalog. Keep this assembled app for local use. The downloaded components have their own terms.

If a connection fails, repeat the command to reuse verified files in `~/Library/Caches/ReverseMaxxing/Studio-19`. A changed file stops setup. Use `--cache /path/to/new-cache` to start with a fresh cache. Pass `--offline` to use a complete cache without downloads. Pass `--output /path/to/new-folder` for a separate installation. Existing destinations are never replaced. Use `--verify-only` to check the extracted setup without downloading anything. These checks detect damaged files. Verify the external ZIP checksum first.

After installation the application works offline with local files. Network-based provider features remain optional. No project files are sent during installation.
