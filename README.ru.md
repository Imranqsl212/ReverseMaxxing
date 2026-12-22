[![ReverseMaxxing](assets/banner.png)](https://imranqsl212.github.io/ReverseMaxxing/)

**ReverseMaxxing — локальный инструмент для реверс-инжиниринга бинарных файлов PE, ELF и Mach-O.** Изучайте дизассемблированный код и псевдокод функций, отслеживайте вызовы и сохраняйте заметки по адресам.

[**Скачать Studio**](#скачать-studio) · [**Скачать Reader**](#скачать-reader) · [**Открыть карту вызовов →**](https://imranqsl212.github.io/ReverseMaxxing/demo/index.html#ru) · [Скачать исходники](https://github.com/Imranqsl212/ReverseMaxxing/archive/refs/heads/main.zip) · [Руководство](docs/README.ru.md)

[English](README.md) · Русский · [简体中文](README.zh-CN.md) · [Español](README.es.md) · [Português](README.pt.md) · [日本語](README.ja.md)

[![Studio показывает функции ELF, псевдокод, сравнение с исходным кодом на C и инструкции ассемблера](assets/studio.gif)](assets/studio.png)

## Глубокий анализ · предварительная сборка 22

Выберите папку программы и добавьте библиотеки. Адреса можно изучать, пока движок разбирает функции. Вопрос по действию помогает найти место вызова, а ссылки ведут к его инструкции и объявлению. Работу можно приостановить и продолжить после перезапуска.

[Первый проект и ограничения](docs/DEEP.ru.md) · [Пример с двумя библиотеками](examples/creaseprint/STUDIO_RU.md) · [Сборка для Mac](docs/BUILD.md#studio-next-build-22-preview-on-apple-silicon). Ссылки на скачивание ниже относятся к прежней сборке 21.

## Скачать Studio

**Studio Next · Сборка 21 · Предварительная версия** позволяет сравнить две сборки, изучить граф переходов, типы и поля структур, создать [собственный отчёт](docs/EXTENSIONS.md). В строке сравнения нажмите **Разобрать**, чтобы сохранить обе позиции, наблюдение и решение. [Возможности Studio](docs/STUDIO-NEXT.md)

[![Скачать Studio Next для Windows x64 (ZIP)](assets/studio-next-windows-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-Studio-Next-windows-x86_64.zip) [![Скачать Studio Next для macOS Apple Silicon (ZIP)](assets/studio-next-macos-arm64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-Studio-Next-macos-arm64.zip) [![Скачать Studio Next для Linux x64 (tar.gz)](assets/studio-next-linux-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-Studio-Next-linux-x86_64.tar.gz)

[О выпуске](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/studio-v2.0.0-next.21) · [SHA-256](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/SHA256SUMS.txt) · [Исходники сборки 21](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-source.zip)

Распакуйте архив и запустите файл для своей системы. При первом запуске Studio скачает и проверит до 900 МБ зависимостей. Оставьте 5 ГиБ свободного места. Инструменты разработчика для установки не нужны. Затем локальный анализ работает без интернета. При обрыве установщик повторит загрузку и продолжит с места остановки, если сервер поддерживает докачку.

- **Windows x64** · `ReverseMaxxing-Studio.exe` откроет локальную вкладку браузера. Сборка экспериментальная, без подписи. Запуск в Windows ещё не проверяли.
- **macOS 14+ · Apple Silicon** · `ReverseMaxxing Studio.app` откроет отдельное окно. У приложения локальная подпись без нотариального заверения Apple.
- **Linux x64** · `./ReverseMaxxing-Studio` откроет локальную вкладку браузера. Службу проверили в Debian 12 с эмуляцией x86-64.

## Скачать Reader

**Reader 2.0.0 RC 2 · Сборка 21** — предварительная версия без подтверждённой подписи издателя. Выберите ZIP для своей системы и процессора.

[![Скачать Reader для Windows x64 (ZIP)](assets/download-windows-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Windows-x64.zip) [![Скачать Reader для macOS Apple Silicon (ZIP)](assets/download-macos-arm64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Reader-macOS-arm64.zip) [![Скачать Reader для Linux x64 (ZIP)](assets/download-linux-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Linux-x64.zip)<br>
[![Скачать Reader для Windows ARM64 (ZIP)](assets/download-windows-arm64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Windows-arm64.zip) [![Скачать Reader для macOS Intel (ZIP)](assets/download-macos-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Reader-macOS-x64.zip) [![Скачать Reader для Linux ARM64 (ZIP)](assets/download-linux-arm64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Linux-arm64.zip)

[О выпуске](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/v2.0.0-rc.2) · [SHA-256](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/SHA256SUMS) · [Проверка ZIP](docs/DOWNLOADS.md#verify-before-opening) · [Исходники Reader](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Reader-source.zip) · [Сайт для работы без сети](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-site.zip)

Распакуйте ZIP в новую папку. В Windows откройте `ReverseMaxxing.exe`, в macOS и Linux выполните в этой папке `./ReverseMaxxing`. Reader откроется в браузере и будет работать локально.

> **[Разбор двух сборок без интернета](docs/REVIEWS.md).** Перед отправкой коллеге проверьте содержимое JSON в Studio. Коллега сможет открыть файл в Reader, сверить хеши локальных копий и сохранить ответ. В Studio нажмите **Загрузить отзыв**, чтобы видеть его рядом со своим объяснением.

## С чего начать

**Studio Next** · Откройте встроенный пример с билетами в музей и выберите функцию. В **Graph → CFG** можно проследить переходы, а в **Info → Типы** посмотреть восстановленные типы. Для анализа Studio использует Ghidra и LIEF. [Сборка из исходников](docs/BUILD.md)

**Reader** · На Windows, Linux и macOS можно просмотреть заголовки, секции и символы, поставить закладку, переименовать адрес в проекте и обменяться заметками. В Reader нет декомпилятора. [↗](docs/PLATFORMS.md)

Откройте в Reader копию его собственного исполняемого файла. Выберите секцию и добавьте заметку. Сохраните манифест, чтобы передать заметки без содержимого файла. В браузере можно посмотреть готовую карту вызовов без установки.

**Сборка Reader.** Установите Go 1.26.4 и Python 3.12 или новее. В корне проекта выполните `python3 portable/release_test.py` на macOS или Linux, на Windows используйте `python portable/release_test.py`. Полученный ZIP находится в `build/portable/`. [Проверки на x64 и ARM64](docs/PLATFORMS.md).

**Приватность.** Не пересылайте ссылки на сеансы Reader и Studio. Изначально Studio работает локально. Перед обращением к модели проверьте получателя и текст запроса. Экспорт проекта может включать исходные файлы. [↗](PRIVACY.md)

<details>
<summary><strong>Дополнительный пример в браузере · Pixel Lab</strong></summary>

[**Открыть Pixel Lab →**](https://imranqsl212.github.io/ReverseMaxxing/demo/index.html#lab-ru)

[![В Pixel Lab проверяют ответ 158, сравнивают цветное и серое изображения и находят вклад зелёного в LLVM IR](assets/pixel-lab.gif)](https://imranqsl212.github.io/ReverseMaxxing/?lang=ru#challenge)

## Почему у двух цветов одинаковый оттенок серого?

1. Выберите **Небо**. Установите канал **Зелёный** на **131** и введите прогноз **158**. Нажмите **Проверить**.
2. Нажмите **Сравнить**. Значение зелёного канала вырастет до **132**. Снова введите **158**. Нажмите **Проверить**.
3. Выберите **Первое отличие**. Вклад зелёного канала вырос с 786 до 792.

При целочисленном делении на 10 обе суммы, 1581 и 1587, дают 158. Оба результата вычисляет браузер. Для первого есть и запись запуска программы на C.

[Поделиться задачей](https://imranqsl212.github.io/ReverseMaxxing/?lang=ru#challenge) · [Другие примеры](examples/README.md) · [C](shared/lessons/pixel.c) · [LLVM IR](docs/PLAYGROUND.md)

## Как работать без сети

Распакуйте ZIP исходного кода и откройте `docs/demo/index.html` в браузере. Для демо не нужны сервер, регистрация, ключ API или загрузка своих файлов. Интерфейс доступен на английском и русском.
</details>

<details>
<summary>Скорость работы с картой</summary>

На Apple M1 с Node.js 26.10.0 медиана за 21 замер составила 15,30 мс для индексации цепочки из 10 000 функций и 1,04 мс для поиска полного пути. Измеряли только операции в памяти без отрисовки и анализа файлов. Повторить замер можно командой `node tools/benchmark.mjs`. [↗](docs/BENCHMARKS.md#call-map)
</details>

[Планы](ROADMAP.md) · [Участие](CONTRIBUTING.md) · [Сообщить об ошибке](https://github.com/Imranqsl212/ReverseMaxxing/issues/new/choose) · [Авторы и лицензии](THIRD_PARTY_NOTICES.md) · [MIT](LICENSE)
