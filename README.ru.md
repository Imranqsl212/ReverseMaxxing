[![ReverseMaxxing](assets/banner.png)](https://imranqsl212.github.io/ReverseMaxxing/)

**ReverseMaxxing — локальный инструмент для реверс-инжиниринга бинарных файлов PE, ELF и Mach-O.** Изучайте дизассемблированный код и псевдокод функций, отслеживайте вызовы и сохраняйте заметки по адресам.

[**Открыть карту вызовов →**](https://imranqsl212.github.io/ReverseMaxxing/demo/index.html#ru) · [Скачать исходники](https://github.com/Imranqsl212/ReverseMaxxing/archive/refs/heads/main.zip) · [Руководство](docs/README.ru.md)

[English](README.md) · Русский · [简体中文](README.zh-CN.md) · [Español](README.es.md) · [Português](README.pt.md) · [日本語](README.ja.md)

[![Studio показывает функции ELF, псевдокод, сравнение с исходным кодом на C и инструкции ассемблера](assets/studio.gif)](assets/studio.png)

## С чего начать

**Studio** · На Mac с Apple Silicon и macOS 14 или новее доступны статический анализ с Ghidra и LIEF, дизассемблирование, декомпиляция и граф вызовов. При желании можно подключить ИИ. Для сборки нужны дополнительные компоненты. [↗](docs/BUILD.md)

**Reader** · На Windows, Linux и macOS можно просмотреть заголовки, секции и символы, поставить закладку, переименовать адрес в проекте и обменяться заметками. В Reader нет декомпилятора. [↗](docs/PLATFORMS.md)

Откройте в Reader копию его собственного исполняемого файла. Выберите секцию и добавьте заметку. Сохраните манифест, чтобы передать заметки без содержимого файла. В браузере можно посмотреть готовую карту вызовов без установки.

**Сборка Reader.** Установите Go 1.26.4 и Python 3.12 или новее. В корне проекта выполните `python3 portable/release_test.py` на macOS или Linux, на Windows используйте `python portable/release_test.py`. Распакуйте ZIP из `build/portable/` в новую папку и запустите `./ReverseMaxxing` или `ReverseMaxxing.exe`. [Проверки на x64 и ARM64](docs/PLATFORMS.md). Готовые приложения в исходники не входят.

**Приватность.** Не пересылайте адрес сеанса Reader. Изначально Studio работает локально. Перед обращением к модели проверьте получателя и текст запроса. Экспорт проекта может включать исходные файлы. [↗](PRIVACY.md)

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

Распакуйте ZIP и откройте `docs/demo/index.html` в браузере. Для демо не нужны сервер, регистрация, ключ API или загрузка своих файлов. Интерфейс доступен на английском и русском.
</details>

<details>
<summary>Скорость работы с картой</summary>

На Apple M1 с Node.js 26.10.0 медиана за 21 замер составила 15,30 мс для индексации цепочки из 10 000 функций и 1,04 мс для поиска полного пути. Измеряли только операции в памяти без отрисовки и анализа файлов. Повторить замер можно командой `node tools/benchmark.mjs`. [↗](docs/BENCHMARKS.md#call-map)
</details>

[Планы](ROADMAP.md) · [Участие](CONTRIBUTING.md) · [Сообщить об ошибке](https://github.com/Imranqsl212/ReverseMaxxing/issues/new/choose) · [Авторы и лицензии](THIRD_PARTY_NOTICES.md) · [MIT](LICENSE)
