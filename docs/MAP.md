# Follow a receipt through six C functions

[Open the receipt map](demo/index.html#en) · [Try Pixel Lab](demo/index.html#lab) · [Русская инструкция](#русская-инструкция)

Why does adding a 225¢ item increase the bill by only 183¢? Open the map in a browser. If you opened the [offline demo](demo/index.html) directly, choose **Receipt map** in Pixel Lab. No account, compiler, model or upload is needed.

## Compare three orders

1. Leave the price at 225¢. With four items, **Discount** takes 100¢ off 900¢. The 800¢ left after the discount is below the free shipping threshold. The total is 857¢.
2. Increase **Quantity** to five. Select **Shipping** on the map or in the equation. The discounted amount is now 1,025¢. Shipping drops from 45¢ to zero and packing increases by 3¢. The change is 225 + 3 − 45 = **183¢**.
3. Choose **Explain simply** to see the numbers beside the rule. **Code** isolates the C function body. In `net >= 1000`, equality qualifies too. Set the quantity to **11** and the price to **100¢** to try it.
4. Choose **Reset example**, then reduce the quantity to three. The discount disappears. Select **Total** to follow the calculation back to `invoice`.

| Items at 225¢ | Subtotal | Discount | After discount | Shipping | Packing | Total |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 3 | 675¢ | 0¢ | 675¢ | 45¢ | 9¢ | **729¢** |
| 4 | 900¢ | 100¢ | 800¢ | 45¢ | 12¢ | **857¢** |
| 5 | 1,125¢ | 100¢ | 1,025¢ | 0¢ | 15¢ | **1,040¢** |

The edges connect functions in [receipt.c](../port/receipt.c). Each `L` label points to the corresponding source line. The original C entry point always uses four items at 225¢. A local JavaScript model recomputes the receipt when you change the inputs. The browser does not compile C or run imported code.

**Keyboard.** Tab to either quantity button. ↑ and ↓ change the count, Home and End choose 1 or 12. The same keys on the price buttons select 25¢ to 500¢ in 25¢ steps. ← and → move between functions. In the standalone demo, Esc closes an open search dialog or returns from the map to Pixel Lab. The same tab remembers both exercises until you reload it.

[See the receipt map](site/media/receipt.png)

## Compare two calculations in Pixel Lab

Return to the sky in **Grayscale**. Set green to 131, leave red at 240 and blue at 75, enter **158** and choose **Check**. Press **Compare**. Green becomes 132. Check the same prediction again and select **First change**.

Step 2 shows the green contribution rising from 786 to 792. Step 4 divides 1,581 or 1,587 by ten using integer arithmetic. Both outputs are 158. Only the first input matches a [recorded C run](../shared/lessons/evidence.json). Use **Save .md** while comparing to keep both calculations. See [Pixel Lab and Playground](PLAYGROUND.md) for the C lines, compiler excerpts and two-tone exercise.

## Follow calls in a saved map

Save this example as `receipt-map.json`, then use **Open map**. The addresses below are invented for this exercise.

```json
{
  "format": "rmx-map-v1",
  "name": "receipt",
  "entrypoint": "0x100",
  "nodes": [
    {"address": "0x100", "name": "main", "calls": ["0x120"]},
    {"address": "0x120", "name": "invoice", "calls": ["0x140"]},
    {"address": "0x140", "name": "shipping", "calls": [], "imports": []}
  ]
}
```

- **Find function** accepts a name or hexadecimal address. Type `shipping` and press Enter. The strip below the diagram shows the shortest directed path `main → invoice → shipping`. Selecting a name revisits that step.
- Choose **Start here** on `shipping`, then find `main`. There is no directed path back. **Groups** still puts the three functions together because it ignores edge direction. These groups need not match source modules.
- **Example** returns to the interactive receipt. Input controls belong to that example. Imported maps are static. A blank route can mean missing calls. Indirect calls may be absent, and a path does not establish runtime order.

### What the editions can show

**Browser.** Open a saved JSON map, inspect its recorded edges and any supplied text, then export a copy with the text omitted. The standalone demo keeps the loaded map in the tab. Reload to clear it.

**Reader.** **Map** can show named symbols and renamed records in the current file. **Open address** returns to the corresponding record. A file's symbol list gives names. For call relationships use **Open map**. Imported JSON and teaching examples have no link back to a project address.

**Studio on Mac.** Open an authorized teaching file and choose **Map**. The local index may take a moment. Select a recorded caller or callee, or page through longer lists. The map starts with the selected function when possible. **Open in Studio** takes you to its address. **Draft a Codex question** prepares editable text. Review the question, context and recipient before sending. The map does not submit it automatically.

### Format and privacy

Each node has a unique hexadecimal address, name and array of target addresses. Addresses have a `0x` prefix and 1–16 digits. Leading zeros are ignored. Optional fields include a nonnegative byte size, import names and code text. Unresolved targets cause a **Partial map** notice. A JSON file can contain up to 60,000 nodes and 500,000 call references, with a 16 MiB file limit.

The preview shows a sample and the total import count. Export preserves all accepted import names in order, including duplicates and Unicode. The limit is 5,000 names per node. Re-export an older shortened map from the original data to restore missing names.

Choose **Export** to keep a map. Review its metadata prompt first. Names, addresses, sizes, imports, calls and the file name may disclose information. The map export excludes code, annotations, project files and chat. Read [Data handling](../PRIVACY.md) before sharing.

## Reproduce the checks

Run these commands in a source checkout with Node.js 22 or newer. A Unix C compiler enables the optional executable comparison. The browser scripts require Playwright Core and an installed Chromium-family browser.

```sh
node tools/build-demo.mjs --check
node --test tools/map.test.mjs tools/lesson-proof.test.mjs
node tools/benchmark.mjs
npm ci --prefix tools/browser --ignore-scripts
# Set RMX_BROWSER to your browser executable. On Linux with Chromium in PATH, use
export RMX_BROWSER="$(command -v chromium)"
node tools/demo-ui.cjs --timings
node tools/lesson-proof-ui.cjs --timings
```

The dependency installation can contact the npm registry. Neither the sample nor the timed browser checks require a connection. On macOS, for example, set `RMX_BROWSER` to `/Applications/Brave Browser.app/Contents/MacOS/Brave Browser`. To test an extracted site, set `RMX_DEMO` to the full path of its `demo/index.html` first. On PowerShell use `$env:RMX_BROWSER` and `$env:RMX_DEMO`. Omit `--timings` for the regular UI tests.

**Accuracy.** The receipt test compares the model against compiled C across all 240 combinations of quantity and price when a suitable compiler is available. Separate tests check equality at each threshold. The browser checks use a six-node receipt with five edges, invalid JSON, pagination, both languages and keyboard controls. They also check that imported maps cannot inherit a previous Reader address link.

**Model only.** `benchmark.mjs` builds a chain of 10,000 nodes and 9,999 calls. It times validation, indexing and connected groups together, then separately reconstructs the shortest directed route from the first node to the last. Each measurement uses three warm-ups and 21 timed samples. The median is the eleventh sorted sample and P95 is the twentieth. The model timer excludes file reads, browser rendering and desktop analysis.

**Browser.** Each script runs its UI checks, then uses three new offline contexts in one headless browser process. Each fresh navigation is followed by a reload of that tab. The view is 1280 × 800 with reduced motion. Every column gives cumulative milliseconds from file navigation. Take the middle of each group of three separately. Startup, context creation and human reading time are excluded. Automation, layout and assertions are included.

| Script | First check | Second | Third | Last |
| --- | --- | --- | --- | --- |
| `demo-ui.cjs` | Drawn receipt, 857¢ | Five items, 1,040¢ and zero shipping | Shipping explanation | C view includes `>= 1000` |
| `lesson-proof-ui.cjs` | Pixel Lab visible | Confirmed answer 158 | Compiler excerpt for `pixel.c:7` | Markdown downloaded and its contents checked |

For example, the map's `source` value includes the preceding steps. Adding the four columns would count them repeatedly. Background CPU activity and cached resources can change the measurements. See [local results](BENCHMARKS.md).

## Русская инструкция

[Открыть карту чека](demo/index.html#ru) · [Перейти в Pixel Lab](demo/index.html#lab-ru)

### Почему пятый товар добавляет к чеку только 183 цента

В [автономном демо](demo/index.html#lab-ru) нажмите **Карта чека**. Для урока достаточно браузера. Не понадобится загружать файл, подключать модель или устанавливать компилятор.

1. Оставьте четыре товара по 225 центов. Откройте **Скидка**. Из 900 центов вычитается 100. После скидки остаётся 800, поэтому доставка стоит ещё 45. Вместе с упаковкой получается 857 центов.
2. Увеличьте количество до пяти. Выберите **Доставка** на схеме или в строке расчёта. После скидки осталось 1 025 центов. Доставка стала бесплатной, а упаковка подорожала на 3 цента. Чек вырос на **225 + 3 − 45 = 183 цента**.
3. Переключите **Простыми словами** на **Код**. В условии `net >= 1000` важно равенство. Поставьте 11 товаров по 100 центов. После скидки останется ровно 1 000, доставка уже бесплатна. Вместе с упаковкой получится 1 033 цента.
4. Нажмите **Вернуть исходные значения** и уменьшите число товаров до трёх. Скидка исчезнет. Нажмите **Итого**, чтобы перейти к `invoice`.

| Товаров по 225¢ | До скидки | Скидка | После скидки | Доставка | Упаковка | Итого |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 3 | 675¢ | 0¢ | 675¢ | 45¢ | 9¢ | **729¢** |
| 4 | 900¢ | 100¢ | 800¢ | 45¢ | 12¢ | **857¢** |
| 5 | 1 125¢ | 100¢ | 1 025¢ | 0¢ | 15¢ | **1 040¢** |

Линии на схеме соединяют функции из [receipt.c](../port/receipt.c). Метка `L` обозначает номер строки. В исходной `main` всегда четыре товара по 225 центов. Для других входных данных результат пересчитывается локально на JavaScript. Демо не компилирует C и не исполняет текст из карт.

Клавишей **Tab** перейдите к любой кнопке количества. Стрелки ↑ и ↓ меняют число на единицу, **Home** и **End** выбирают 1 и 12. На кнопках цены те же клавиши меняют значение от 25 до 500 центов с шагом 25. Стрелки ← и → переходят между функциями. В автономном демо **Esc** закрывает поиск или возвращает из карты к пикселю. До перезагрузки вкладки оба примера сохраняют ваши изменения.

### Как сравнить два расчёта

В [Pixel Lab](demo/index.html#lab-ru) выберите небо и задайте зелёный 131. Оставьте красный 240 и синий 75. Введите **158**, нажмите **Проверить**, затем **Сравнить**. Зелёный станет 132. Проверьте тот же прогноз и нажмите **Первое отличие**.

На втором шаге вклад зелёного вырос с 786 до 792. На четвёртом суммы 1 581 и 1 587 после целочисленного деления на 10 дают одинаковые 158. Только первый набор совпадает с [сохранённым запуском C](../shared/lessons/evidence.json). Пока открыто сравнение, нажмите **Отчёт .md**, чтобы сохранить оба расчёта. Подробнее о [переходе к исходнику и фрагменту компилятора](PLAYGROUND.md#русская-инструкция).

### Как прочитать свою карту

Скопируйте [пример JSON](#follow-calls-in-a-saved-map) в файл `receipt-map.json` и нажмите **Открыть карту**. Адреса в этом примере условные.

- Нажмите **Найти функцию**, введите `shipping` и нажмите Enter. Снизу появится кратчайший путь по вызовам `main → invoice → shipping`. Поиск принимает имя или шестнадцатеричный адрес. Нажатие на имя в пути открывает функцию.
- На `shipping` нажмите **Начать здесь** и найдите `main`. Обратного пути нет. В списке **Группы** все три функции вместе, поскольку для групп направление связи неважно. Группы могут пересекать границы исходных модулей.
- **Пример** возвращает к чеку. На загруженной карте менять входные данные нельзя. Статические связи могут не включать косвенные вызовы. Реальный порядок выполнения по ним определить нельзя.

В **Reader** карта текущего файла показывает имена символов и названия из заметок. Кнопка **Перейти к адресу** возвращает к соответствующей записи. Для связей вызовов откройте карту JSON. У карты из JSON и учебного примера нет перехода к адресам проекта.

В **Studio на Mac** откройте свой учебный файл, нажмите **Карта** и дождитесь локальной индексации. Если выбранная функция доступна, она появится в центре. У длинных списков соседей есть страницы. **Открыть в Studio** возвращает к адресу. **Подготовить вопрос Codex** создаёт редактируемый черновик. Перед отправкой проверьте текст, контекст и получателя. Карта сама его не отправляет.

У каждой функции есть уникальный шестнадцатеричный адрес с префиксом `0x` и 1–16 цифрами, имя и список адресов вызовов. Начальные нули не меняют адрес. Размер в байтах, импорты и текст функции необязательны. Если адрес назначения отсутствует, появится пометка **Неполная карта**. Пределы файла JSON — 16 МиБ, 60 000 функций и 500 000 ссылок вызовов.

**Экспорт** предлагает сохранить имя файла, имена функций, адреса, размеры, импорты и связи. В экспорт карты не входят код, заметки, файлы проекта и чаты. Даже имена и адреса могут быть конфиденциальными. Перед передачей прочтите [о работе с данными](../PRIVACY.md).

### Как повторить измерения

Выполните [команды из раздела проверки](#reproduce-the-checks) в корне исходников. Нужны Node.js 22 или новее, установленный браузер семейства Chromium и Playwright Core. Установка через npm может обратиться к реестру пакетов. Браузерные испытания выполняются без сети. В `RMX_BROWSER` укажите полный путь к браузеру, в `RMX_DEMO` при необходимости укажите распакованный `demo/index.html`. В Unix с доступным компилятором тест сверяет все 240 сочетаний количества и цены с результатом C.

Для проверки модели `benchmark.mjs` строит цепочку из 10 000 функций и 9 999 вызовов. Отдельно измеряются проверка с индексацией и группировкой, затем поиск и восстановление кратчайшего пути между концами цепочки. После трёх прогревов выполняется 21 замер. В отсортированном ряду медиана идёт одиннадцатой, P95 двадцатым. Чтение файла, отрисовка и анализ в Studio не входят в этот замер.

С параметром `--timings` каждый браузерный тест после обычных проверок открывает три чистых контекста в одном запущенном процессе. После каждой первой навигации та же вкладка перезагружается. Размер 1 280 × 800, движение ограничено. На карте проверяются начальный чек, пятый товар, объяснение доставки и условие C. В Pixel Lab проверяются появление урока, ответ 158, фрагмент компилятора для `pixel.c:7` и содержимое скачанного отчёта.

Время в каждом столбце отсчитывается от начала открытия файла. Столбцы складывать не нужно. Считайте медиану трёх замеров отдельно для новых контекстов и перезагрузок. Включены автоматические действия с клавиатуры, отрисовка и проверки. Запуск браузера и чтение человеком исключены. [Результаты](BENCHMARKS.md) зависят от нагрузки и кеша.
