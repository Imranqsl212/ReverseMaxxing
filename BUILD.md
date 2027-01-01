# Сборка из исходного кода

Основное руководство с требованиями и проверкой входных пакетов находится
в [docs/BUILD.md](docs/BUILD.md). Список платформ приведён в
[docs/PLATFORMS.md](docs/PLATFORMS.md).

## Ресурсы Studio 24 для разработки

Установите Python 3.12, Node.js 22 или новее и зависимости из
`port/package-lock.json`. Из корня проекта выполните

```sh
npm ci --prefix port --ignore-scripts --no-audit --no-fund
python3 -B tools/studio/stage24.py --output build/studio24-workspace
```

Каталог назначения должен быть новым. Скрипт сверяет версии React,
React DOM, scheduler и esbuild с файлом закреплённых зависимостей.
Он собирает веб-ресурсы и копирует службу. Для запуска анализа нужен
совместимый локальный комплект Python, Java и Ghidra. Полученный каталог
не является установщиком или подписанным приложением.

## Reader

```sh
python3 -B portable/build.py --target all
python3 -IB portable/release_test.py --target macos-arm64 --verify-only
```

Для переноса вывода используйте переменную `RMX_READER_OUTPUT`.
Сборка требует Go 1.26.4. Запуск интерфейса проверяется командой
`python3 -B portable/release_test.py --check-only --target host --ui`
на соответствующей машине с Chromium и зависимостями
`tools/browser`.
