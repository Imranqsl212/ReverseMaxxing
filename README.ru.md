# ReverseMaxxing

**При входной ширине 9 пикселей одна сборка возвращает 6 пикселей, другая — 7. При 11 обе возвращают 8.**

[**Открыть локальный эксперимент**](docs/width/index.html#lang=ru) · [Проверить на C](docs/width/VERIFY.md) · [**Установить Studio 21**](#скачать-studio) · [Скачать Reader](#скачать-reader)

Откройте в браузере `docs/width/index.html` из этой копии проекта и выберите **RU**. Устанавливать программы и загружать файлы не нужно. Ghidra разобрала машинный код и построила High P-code. **Studio 23** восстановила по нему вычисления. Когда вы двигаете ползунок, браузер рисует миниатюры по записанным результатам и проверяет арифметику.

[![Лишний столбец пикселей в сборке B исчезает при смене ширины с 9 на 11](assets/width-preview.gif)](docs/width/index.html#lang=ru)

[English](README.md) · Русский · [简体中文](README.zh-CN.md) · [Español](README.es.md) · [Português](README.pt.md) · [日本語](README.ja.md)

[Как сравнить свои сборки и прочитать отчёт](docs/WIDTH.md)

**Studio 24 разрабатывается локально.** См. [состояние реализации](IMPLEMENTATION_STATUS.md),
[архитектуру](ARCHITECTURE.md) и [замеры](BENCHMARKS.md). Существующие
установщики в этом руководстве относятся к сборке 21.

## Откуда взялся лишний пиксель?

В [примере на C](docs/width/fixture.py) программа запрашивает у библиотеки `libsize.dylib` ширину и выводит число. В запусках на Mac исполняемый файл во всех трёх сборках совпал побайтно. Изменилась только библиотека.

1. При ширине **9 пикселей** нажмите **«Почему?»**, чтобы сравнить шаги. Обе библиотеки умножают ширину на 3, а B прибавляет 2 перед делением на 4. При целочисленном делении получаем `27 / 4 = 6` и `29 / 4 = 7`.
2. При ширине **11 пикселей** числители по-прежнему разные. Но `33 / 4` и `35 / 4` после отбрасывания остатка дают **8**. Откройте **Данные Studio** и проследите путь от вызова по смещению `0x3f58` в программе через импорт до функции в библиотеке. Выберите адрес, чтобы увидеть инструкцию.
3. Переключитесь на **A / A′**. После повторной компиляции того же кода с `-O2` вместо `-O0` байты библиотеки изменились. На отрезке **8–255 пикселей** совпали все 248 результатов. За его пределами сравнение не проводилось.

<details>
<summary>Снимок экрана с результатами опыта</summary>

![При ширине 9 пикселей в сборке B появляется заштрихованный столбец справа.](docs/width/share.png)
</details>

[Запись измерений и инструкций](docs/width/observations.js) · [Независимая проверка](docs/width/VERIFY.md)

Из корня проекта можно сверить [отчёт Studio](docs/width/selected.json) с [измерениями](docs/width/observations.csv). Нужен Python 3.10 или новее. Скрипт проверяет обе модели по 496 значениям. Для проверки связи с инструкциями откройте данные Studio в демо.

```sh
python3 -IB tools/width_verify.py docs/width/selected.json --observations docs/width/observations.csv
```

**Когда ответа нет.** В [тесте 03](docs/WIDTH_BENCH.md) на входе 17 программы вернули 11 и 12. Функции сравнения намеренно не передали формулу B, и для всех 27 входов она вернула «неизвестно». Этот тест проверяет расчёт по готовым формулам. По нему нельзя судить, как часто Studio удаётся восстановить формулу по машинному коду.

Чтобы повторить опыт с миниатюрами на macOS или Linux, нужны Python 3 и компилятор `cc`. Выполните команду в корне этой копии проекта. Она соберёт и запустит только учебный пример на C и создаст новую папку `thumbnail-demo/`.

```sh
python3 docs/width/fixture.py
```

У A и B должно быть 124 расхождения, первое при ширине 9. У A и A′ должны совпасть все 248 ответов.

## Что выбрать

ReverseMaxxing помогает локально исследовать файлы PE, ELF и Mach-O с одной архитектурой.

| Инструмент | Где работает | Что можно проверить |
| --- | --- | --- |
| [Демо с миниатюрами](docs/width/index.html#lang=ru) | Браузер, без сети, на русском или английском | Измерения, шаги вычисления и инструкции в учебном примере |
| [Reader RC 2](#скачать-reader) | macOS, Windows и Linux на x64 или ARM64, нужен браузер | Заголовки, секции, символы, заметки по адресам и отзывы |
| [Studio Next 21](#скачать-studio) | macOS 14+ на Apple Silicon, экспериментальные версии для Windows и Linux на x64 | Дизассемблирование, псевдокод, граф переходов и сравнение сборок |
| Studio 24 | Локальная разработка | Проверка записанных целочисленных значений и сравнение листингов функций |

**Studio 24 доступна здесь только в локальной копии.** Ниже приведены установщики сборки 21. При первом запуске она загружает до 900 МБ и требует 5 ГиБ свободного места. Для браузерного опыта не нужны ни Studio, ни Java.

[Приватность](PRIVACY.md) · [Сборка из исходников](docs/BUILD.md) · [Участие](CONTRIBUTING.md) · [Руководство](docs/README.ru.md) · [Архив публичной ветки main](https://github.com/Imranqsl212/ReverseMaxxing/archive/refs/heads/main.zip)

## Скачать Studio

**Studio Next · Сборка 21 · Предварительная версия** позволяет сравнить две сборки, изучить граф переходов, типы и поля структур, создать [собственный отчёт](docs/EXTENSIONS.md). В строке сравнения нажмите **Разобрать**, чтобы сохранить обе позиции, наблюдение и решение. [Возможности Studio](docs/STUDIO-NEXT.md)

[![Скачать Studio Next для Windows x64 (ZIP)](assets/studio-next-windows-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-Studio-Next-windows-x86_64.zip) [![Скачать Studio Next для macOS Apple Silicon (ZIP)](assets/studio-next-macos-arm64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-Studio-Next-macos-arm64.zip) [![Скачать Studio Next для Linux x64 (tar.gz)](assets/studio-next-linux-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-Studio-Next-linux-x86_64.tar.gz)

[О выпуске](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/studio-v2.0.0-next.21) · [SHA-256](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/SHA256SUMS.txt) · [Исходники сборки 21](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-source.zip)

Сверьте контрольную сумму, распакуйте архив в новую папку и запустите файл для своей системы. По [спискам зависимостей](tools/studio/build_next.py) установщик скачает около 734 МБ на Windows, 749 МБ на Linux и 887 МБ на macOS. Оставьте 5 ГиБ свободного места. Инструменты разработчика для установки не нужны. Затем локальный анализ работает без интернета. При обрыве установщик повторит загрузку и продолжит с места остановки, если сервер поддерживает докачку.

- **Windows x64** · `ReverseMaxxing-Studio.exe` откроет локальную вкладку браузера. Сборка экспериментальная, без подписи. Запуск в Windows ещё не проверяли.
- **macOS 14+ · Apple Silicon** · `ReverseMaxxing Studio.app` откроет отдельное окно. У приложения локальная подпись без нотариального заверения Apple.
- **Linux x64** · `./ReverseMaxxing-Studio` откроет локальную вкладку браузера. Службу проверили в Debian 12 с эмуляцией x86-64. Запуск графического интерфейса на Linux пока не проверяли.

## Скачать Reader

**Reader 2.0.0 RC 2 · Сборка 21** — предварительная версия без подтверждённой подписи издателя. Сборки для Windows, Linux и Mac с Intel экспериментальные. Выберите ZIP для своей системы и процессора.

[![Скачать Reader для Windows x64 (ZIP)](assets/download-windows-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Windows-x64.zip) [![Скачать Reader для macOS Apple Silicon (ZIP)](assets/download-macos-arm64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Reader-macOS-arm64.zip) [![Скачать Reader для Linux x64 (ZIP)](assets/download-linux-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Linux-x64.zip)<br>
[![Скачать Reader для Windows ARM64 (ZIP)](assets/download-windows-arm64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Windows-arm64.zip) [![Скачать Reader для macOS Intel (ZIP)](assets/download-macos-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Reader-macOS-x64.zip) [![Скачать Reader для Linux ARM64 (ZIP)](assets/download-linux-arm64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Linux-arm64.zip)

[О выпуске](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/v2.0.0-rc.2) · [SHA-256](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/SHA256SUMS) · [Проверка ZIP](docs/DOWNLOADS.md#verify-before-opening) · [Исходники Reader](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Reader-source.zip) · [Сайт для работы без сети](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-site.zip)

Распакуйте ZIP в новую папку. В Windows откройте `ReverseMaxxing.exe`, в macOS и Linux выполните в этой папке `./ReverseMaxxing`. Reader откроется в браузере и будет работать локально.

> **[Разбор двух сборок без интернета](docs/REVIEWS.md).** Перед отправкой коллеге проверьте содержимое JSON в Studio. Коллега сможет открыть файл в Reader, сверить хеши локальных копий и сохранить ответ. В Studio нажмите **Загрузить отзыв**, чтобы видеть его рядом со своим объяснением.

## С чего начать

**Studio Next** · Откройте встроенный пример с билетами в музей и выберите функцию. В **Graph → CFG** можно проследить переходы, а в **Info → Типы** посмотреть восстановленные типы. Для анализа Studio использует Ghidra и LIEF. [Сборка из исходников](docs/BUILD.md)

**Reader** · На Windows, Linux и macOS можно просмотреть заголовки, секции и символы, поставить закладку, переименовать адрес в проекте и обменяться заметками. В Reader нет декомпилятора. [↗](docs/PLATFORMS.md)

Откройте в Reader копию его собственного исполняемого файла. Выберите секцию и добавьте заметку. Сохраните манифест, чтобы передать заметки без содержимого файла. В браузере можно [посмотреть карту вызовов](https://imranqsl212.github.io/ReverseMaxxing/demo/index.html#ru) без установки.

**Сборка Reader.** Установите Go 1.26.4 и Python 3.12 или новее. В корне проекта выполните `python3 portable/release_test.py` на macOS или Linux, на Windows используйте `python portable/release_test.py`. Полученный ZIP находится в `build/portable/`. [Проверка на шести платформах](docs/DOWNLOADS.md) относилась к RC 1. Для RC 2 проверили запуск на Apple Silicon, версию для Intel через Rosetta и службу на Debian. Архивы для Windows проверили без запуска. [Поддержка платформ](docs/PLATFORMS.md).

**Приватность.** Не пересылайте ссылки на сеансы Reader и Studio. Изначально Studio работает локально. Перед обращением к модели проверьте получателя и текст запроса. Экспорт проекта может включать исходные файлы. [↗](PRIVACY.md)

## Глубокий анализ · предварительная сборка 22

Выберите папку программы и добавьте библиотеки. Адреса можно изучать, пока движок разбирает функции. Вопрос по действию помогает найти место вызова, а ссылки ведут к его инструкции и объявлению. Работу можно приостановить и продолжить после перезапуска.

[Первый проект и ограничения](docs/DEEP.ru.md) · [Пример с двумя библиотеками](examples/creaseprint/STUDIO_RU.md) · [Сборка для Mac](docs/BUILD.md#studio-next-build-22-preview-on-apple-silicon). Ссылки на скачивание ниже относятся к прежней сборке 21.

[![Studio показывает функции ELF, псевдокод, сравнение с исходным кодом на C и инструкции ассемблера](assets/studio.gif)](assets/studio.png)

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

[Сайт проекта](https://imranqsl212.github.io/ReverseMaxxing/) · [Баннер](assets/banner.png) · [Планы](ROADMAP.md) · [Участие](CONTRIBUTING.md) · [Сообщить об ошибке](https://github.com/Imranqsl212/ReverseMaxxing/issues/new/choose) · [Авторы и лицензии](THIRD_PARTY_NOTICES.md) · [MIT](LICENSE)
