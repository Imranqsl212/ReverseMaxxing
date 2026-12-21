# Pixel Lab and Playground

[Русская инструкция](#русская-инструкция)

## Predict the color of a pixel

Open the [offline demo](demo/index.html) from an extracted folder. On the home screen of Studio choose **Predict the shade**. In Reader choose **Predict a result**. Both editions also offer **Pixel Lab** from Playground. The exercise works without an account, a model, a compiler or a file to upload. The artwork is an original indexed pixel drawing. All pixels using the selected color change together.

1. Choose **Sky** in **Grayscale**. The red, green and blue values are 240, 130 and 75. Try entering **158** and pressing **Enter**. The output is **157**. To skip the prediction, choose **Reveal**.
2. Select step **4**. In this simple classroom filter, red contributes three parts, green six and blue one. The total is 1,575. The C function divides unsigned integers, so 157.5 becomes 157.
3. Open **Original C** and select a highlighted line. **Pseudocode** gives a generated outline of the same steps. **Compiler** displays a recorded LLVM IR excerpt. “L” marks a source line supplied by the compiler. The excerpt omits the bookkeeping needed for a complete LLVM file.
4. Drag across the image to compare the filtered scene with the original, or move the comparison slider with the arrow keys. Before checking an answer, use the arrow keys on the picture to move one pixel, or choose a named color below it.
5. Choose **Sky** again. Set **Green** to **131**, predict **158** and check again. The number changes because the new sum is 1,581. With **Green** set to **132** the output is still 158, but the lesson identifies the lack of a matching recorded run.
6. **Reset** restores the initial sky. Switch to **Two-tone**. A gray level of 157 at a cutoff of 157 prints white, or 255. Change the cutoff to 158 and it prints black, or 0. The comparison uses “greater than or equal”. In the compiler view, the select operation has no recorded source line. The dash means the mapping is unavailable.
7. Choose **Save .md** after checking or revealing a value. Open the downloaded Markdown in a text editor. It contains the inputs, optional prediction, result, explanation, teaching source and compiler excerpt. Its filename is `ReverseMaxxing-pixel.md` or `ReverseMaxxing-poster.md`.

### Find the first change

Start with the sky at 240, 131, 75. Check **158** and choose **Compare**. The lesson keeps the first result in memory and raises green by one. Make a second prediction or edit any channel first. Step 2 changes the green contribution from 786 to 792. Step 4 shows why the answer stays 158, even though the sum changes from 1,581 to 1,587. Only the first input has a matching recorded C run.

**First change** jumps to the first different calculation. The same step in the first result appears above the current one. **Save .md** includes both inputs, their results and how their steps differ. **Restore first** returns to the original result and **Keep current** ends the comparison with the second. Resetting or switching filters clears the pair. In **Two-tone**, comparison changes the cutoff instead. At 255 either control decreases by one.

### Where the evidence comes from

The two examples use [pixel.c](../shared/lessons/pixel.c) and [poster.c](../shared/lessons/poster.c). The [teaching record](../shared/lessons/evidence.json) stores source hashes, flags, the compiler version, its target, line mappings and 24 observations from compiled C. The browser computes the result locally from bounded numbers. A matching observation requires both the same inputs and the same output. You can get the right answer without any matching observation. The plain-language explanations are authored for these two examples and the pseudocode is a teaching outline.

Pixel Lab keeps the current inputs and prediction in memory. Changing a number starts a fresh prediction. Reloading the demo resets that exercise. Saving a report is explicit and leaves course progress unchanged. When arriving from Playground, use the **Playground** button or **Esc** to resume your draft answer.

Choose **Receipt map** in the browser demo for a second activity. Change the number of items, select a function and switch between the explanation and its code. On the quantity and price controls, **Up** and **Down** change one step, while **Home** and **End** jump to the minimum and maximum. **Left** and **Right** move between functions. Press **Esc** or use the map's close control to return to the pixel exercise. In the browser the URLs ending in `#lab` and `#lab-ru` open the pixel lesson. The existing `#en` and `#ru` links still open the map.

## Work through the museum course

Studio and Reader include six lessons and 18 graded exercises. Start with **Arithmetic** and exercise **1**. Three tickets at 120 cost 360, with one fee of 20 for the entire purchase. Enter **360** to see a hint, then **380** for credit. Choose **Custom inputs** and try six tickets at 75 with no fee. The new result is 450. Practice leaves the score alone.

| Lesson | Try it |
| --- | --- |
| Arithmetic | Double the number of tickets and keep one fee. |
| Conditions | Compare three and four tickets at a minimum of four. The second order qualifies. |
| Data types | Compare joining the strings “2” and “5” with adding the numbers 2 and 5. |
| Functions | Set the number of children to zero and inspect the second function call. |
| Loops | Use two equal door counts. Select the loop line twice to follow both readings. |
| Formatting | Enter `2-07 09:05` with a single space and no quotes. |

**Enter** checks an answer. Arrow keys move through lessons, exercise numbers and program steps. Select a line of Python to read the corresponding calculation. The Python listing is illustrative. The course applies fixed rules to numbers within the displayed bounds.

After solving a task or entering practice mode, choose **Open editor**. Reader and Studio both offer small Java and Rust teaching subsets. Studio also provides Python, JavaScript, Lua, C and C++ through its WebAssembly environment. Press **Run** yourself. The checker compares text output for the current inputs. It allows one final newline and distinguishes extra spaces. It cannot establish a value's type or grade an edited program.

### Progress and privacy

Studio saves exercise identifiers, completed tasks, attempt counts and valid custom numbers in the current project. Without a project, export lesson progress before closing. A failed save leaves the current window available for a retry. Merging combines completed tasks, keeps the higher attempt count per exercise and takes the current position and custom inputs from this window.

Use the lesson-only export to transfer `rmx-lessons.json`. The file contains course progress without project files, editor drafts, lab predictions, answer text or conversations. Reader can open it as a project. A full project export can also include files. See [Reader storage and export options](PLATFORMS.md) before sharing one.

To add progress to an existing Reader course, open that course and choose **Merge lessons…**. Select a lessons-only JSON file up to 64 KiB. Check the destination, completion count and attempts. The default keeps your current exercise and numbers. You can switch to the file’s position instead. Submit any answer you want to keep before confirming. The merge refreshes the exercise, combines completed tasks and keeps the higher attempt count per exercise. Cancel leaves the course unchanged.

### Repeat the checks

For a source checkout or an extracted source archive, use Node.js 22 or newer from the project root. None of the following commands starts a model or contacts a service.

    node --test tools/lesson-proof.test.mjs tools/playground.test.mjs tools/worksheet.test.mjs tools/map.test.mjs
    node tools/lesson-proof.mjs --check
    node tools/build-demo.mjs --check

With a local Clang toolchain, `node tools/lesson-proof.mjs --verify-native` compiles only the two reviewed C examples and a fixed, temporary driver. It checks 1,048 inputs against the offline calculations. It takes no user program. The optional maintainer action `--record` rewrites the observations and the embedded copy using the local compiler. Review changed locations and rebuild the demo before packaging.

The optional browser checks require the Playwright dependencies in `tools/browser` and a Chromium-family browser. Set `RMX_BROWSER` to its executable and run `node tools/lesson-proof-ui.cjs` and `node tools/demo-ui.cjs`. The full Studio source also includes `node tools/playground-ui.cjs` for simulated save, conflict and language-change checks.

For the complete source distribution, `node tools/site.mjs --serve --base /project/` previews the landing page on http://127.0.0.1:8080/project/. The preview exposes only the approved static site files. With Python 3.11 or newer on PATH, `node tools/site.mjs --out build/site` prepares a directory, ZIP and SHA-256 receipt in an empty location. Use `node tools/site.mjs --check build/site` to compare that copy with the sources. Set `RMX_SITE_SERVE=1` and run `node tools/site-ui.cjs` for both disk and loopback checks.

After editing a shared lesson, regenerate the demo with `node tools/build-demo.mjs`. Refresh the landing page's embedded preview with `node tools/site.mjs --refresh` in the complete source distribution. It reuses the painter, palette and arithmetic directly. The standalone preview has no frame or browser bridge. Use `node tools/site-capture.cjs --out build/recording` for a new recording with a local Chromium, FFmpeg and ffprobe. Add `--social` and choose a separate output folder to capture the sharing image. The capture tool leaves the shipped media in place.

## Русская инструкция

### Лаборатория пикселей

Откройте [демо](demo/index.html) из распакованной папки. На главном экране Studio нажмите **Предсказать цвет**, в Reader — **Предсказать результат**. Из курса в обеих версиях доступна кнопка **Pixel Lab**. В Studio курс открывается через **Практика**, в Reader — через **Playground**. Кнопка **RU** в демо переключит язык. Урок работает без аккаунта, модели и компилятора.

1. Выберите **Небо**. Для каналов 240, 130 и 75 введите прогноз **158**. Нажмите **Проверить**. Настоящий результат равен 157. Кнопка **Ответ** покажет его без прогноза.
2. Нажмите **4**. Три части красного, шесть зелёного и одна синего дают 1 575. Деление целых в C отбрасывает дробную часть, поэтому 157,5 превращается в 157.
3. Вкладка **Исходник C** показывает функцию, **Псевдокод** даёт учебный план вычисления, **Компилятор** показывает сохранённый фрагмент LLVM IR. Привязки к строкам взяты из вывода компилятора. Прочерк означает отсутствие привязки.
4. До ответа стрелками выбирайте пиксель. После ответа мышью или ползунком двигайте границу сравнения. Изменение цвета затрагивает все пиксели с этим цветом. Для зелёного 131 и 132 результат одинаков, но только для первого набора есть сохранённое наблюдение C.
5. Нажмите **Сбросить** и перейдите к **Два цвета**. При яркости и пороге 157 получится белый, или 255. Порог 158 даст чёрный, или 0.
6. После проверки выберите **Отчёт .md**. Файл можно прочитать в обычном текстовом редакторе. В нём будут числа, прогноз, результат, шаги, исходная функция и снимок компилятора. В проект и прогресс курса этот прогноз не записывается.

### Сравнение двух расчётов

Выберите небо и измените зелёный на 131. Введите 158, нажмите **Проверить** и **Сравнить**. В уроке останется первый результат, а зелёный увеличится до 132. Сделайте второй прогноз. На шаге 2 вклад зелёного изменится с 786 на 792. На шаге 4 видно, почему 1 581 и 1 587 после целочисленного деления дают 158. Только для первого набора чисел есть запись запуска C.

**Первое отличие** возвращает к шагу, на котором изменилось вычисление. Отчёт включает оба набора чисел, результаты и шаги. **Вернуть первый** и **Оставить текущий** завершают сравнение. Смена фильтра и сброс очищают пару. В режиме **Два цвета** меняется порог. Если число уже равно 255, оно уменьшится на единицу.

Урок рассчитывает результат локально. Только при полном совпадении входных чисел и ответа с одним из 24 [наблюдений](../shared/lessons/evidence.json) он показывает отметку о запуске C. В браузере доступна и **Карта чека**. Поменяйте число товаров, откройте функцию и сравните её с объяснением.

На кнопках количества и цены стрелки **вверх** и **вниз** меняют значение на один шаг, **Home** и **End** выбирают крайние значения. Стрелки **влево** и **вправо** переключают функции. **Esc** возвращает из карты к пикселю.

### Курс Playground

Шесть уроков и 18 заданий о том, как работает музейная касса. Числа можно менять, а за каждой строкой Python закреплён шаг разбора. Файлы программ, модели и отдельная установка Python для занятий не нужны.

В Studio нажмите **Практика** на главной или нажмите **⌘2** на Mac. Для сохранения прогресса сначала выберите проект. Начать можно с любого урока.

### Первый чек за минуту

1. Откройте **Арифметика** и выберите задание **1**. На чеке три билета по 120 и сбор 20.
2. Посмотрите на первую строку. Звёздочка означает умножение. Три билета стоят 360.
3. Попробуйте ввести **360** и нажать **Enter**. Касса напомнит о сборе. Во второй строке к сумме добавляют 20 один раз за заказ.
4. Введите **380**. Задание получит отметку о выполнении. Нажмите **Следующее задание**, чтобы перейти к первому ещё не решённому примеру.
5. Нажмите **Свои числа**. Во втором задании установите количество билетов 6, цену 75 и сбор 0. Результат обновится до 450. **Исходные числа** вернут начальные значения. **К заданию** завершит тренировку.

### Что можно проверить

| Урок | Опыт | За чем следить |
| --- | --- | --- |
| Арифметика | Увеличьте количество билетов, оставив сбор прежним. | Сбор прибавляется один раз к сумме заказа. |
| Условия | В первом задании сравните число билетов 3 и 4. | При пороге 4 условие срабатывает уже на четвёртом билете. Пропущенная ветка зачёркнута. |
| Типы данных | Сравните три задания на числах 2 и 5. | Выберите и результат, и тип. Строки показаны в кавычках. |
| Функции | Обнулите число детей и пройдите оба вызова функции. | Каждый вызов получает свои аргументы. Первый результат сохраняется. |
| Циклы | Поставьте ноль во втором поле. | Цикл учитывает все четыре входа. Подсветка показывает текущий элемент даже при повторяющихся значениях. |
| Формат текста | Выберите однозначные номер места и минуты. | Сохраняйте начальные нули, дефис, один пробел и двоеточие. Введите строку без кавычек. |

**Разобрать по шагам** показывает вычисления в порядке выполнения. Нажмите на строку кода, чтобы сразу увидеть её действие. Повторное нажатие на строке цикла переходит к следующему повторению. В разборе можно дойти до ответа. Зачёт появляется после отправки правильного ответа.

**Подсказка** объясняет правило. Пустой ответ, неверный формат и тренировка со своими числами не расходуют попытки. При повторной проверке уже решённого задания счётчик выполненных заданий не увеличивается.

### Из задания в редактор

1. Решите задание или нажмите **Свои числа**. Выберите язык в строке под ответом и нажмите **В редактор**. Неверное число сначала нужно исправить.
2. Откроется редактируемая программа. Числа записаны в поле ввода по одному в строке в том же порядке, что на чеке. Нажмите **Запустить**. Для первой задачи с числами 3, 120 и 20 получите 380.
3. Измените первую строку ввода на 4 и запустите снова. Получится 500. В Studio можно нажать **Разобрать новые числа**, чтобы перейти в режим тренировки именно с этими значениями. Кнопка **К заданию** ведёт к исходному упражнению. Повторное открытие того же примера в этом окне сохраняет ваши изменения.
4. Попробуйте заменить прибавление сбора вычитанием. При вводе 4, 120 и 20 вместо 500 получится 460. После изменения кода прежний результат больше не считается текущим.

Studio запускает Python, JavaScript, Lua, C и C++ в WebAssembly. В Studio и Reader также доступны учебные подмножества Java и Rust для чисел, строк, функций и циклов. Они не поддерживают все конструкции и библиотеки системных компиляторов. Код не запускается автоматически.

Сверка сравнивает текст вывода с ответом формулы для введённых чисел. Один перевод строки в конце допускается. Лишний пробел или пустая строка меняют результат. Совпадение не доказывает правильность алгоритма на других данных. Тип значения в уроке «Типы данных» проверяется только в самом задании. Запуск в редакторе не даёт зачёт.

### Клавиатура

| Где находится фокус | Действие |
| --- | --- |
| Поле ответа | Enter проверяет ответ. После успеха Enter открывает следующее задание. |
| Список уроков | Стрелки вверх и вниз выбирают урок. На узком экране используйте выпадающий список. |
| Номера заданий | Стрелки влево и вправо переключают примеры. |
| Кнопки разбора | Стрелки влево и вправо меняют шаг. |
| Строка кода | Стрелки вверх и вниз выбирают строку. Enter показывает её действие. |
| Свои числа | Стрелки вверх и вниз меняют число. Enter переводит фокус к следующему полю. |
| Ответ с выбором типа | Стрелки выбирают вариант. Enter отправляет ответ. |

### Как продолжить в Studio

При выбранном проекте Playground автоматически сохраняет текущий урок, номер задания, выполненные задания, счётчики попыток и действующие настройки **Своих чисел**. Дождитесь отметки **Сохранено**, особенно перед закрытием приложения или экспортом проекта. Вернувшись в тот же проект, откройте Playground. На экране появится последнее задание или незаконченная тренировка. Смена задания заменяет настройки тренировки.

- **Только в памяти** означает, что проект не выбран. Временные занятия доступны в этом окне до его закрытия. В списке проектов сверху вариант **Без проекта** возвращает к этим результатам. Для переноса в выбранный проект откройте **Прогресс → Из временного занятия в этом окне** и подтвердите объединение.
- **Повторить запись** позволяет сохранить изменения после ошибки. До успешной записи оставьте окно открытым.
- Если прогресс изменился в другом окне, **Объединить и сохранить** объединяет зачёты и берёт большее число попыток для каждого задания. Текущий урок и настройки берутся из окна, где нажата кнопка.
- При ошибке загрузки воспользуйтесь **Повторить загрузку**. Служба не заменяет неизвестный прогресс пустым документом.

В проект и его переносимую копию входят числа прогресса и идентификаторы уроков. Текст ответов остаётся в текущем интерфейсе. Для чтения и записи используется локальная служба проекта. Внешних запросов и обращений к ИИ у Playground нет.

### Как передать только уроки

На Mac выберите **Прогресс → Сохранить уроки в JSON**. Файл `rmx-lessons.json` совместим с Reader. В нём нет исходных программ, заметок, кода вкладок и чатов. На другом компьютере откройте его как проект. Чтобы сохранить уже пройденные задания текущего проекта Studio, загрузите файл через **Практика → Прогресс → Из файла уроков**. Перед подтверждением будет видно, сколько заданий окажется зачтено. Совпадающие попытки не суммируются, используется больший счётчик.

В Reader для занятий без проекта используйте **Экспорт уроков**. У открытого проекта обычный экспорт передаёт и его файлы. Подробности о [локальном профиле и редакторе Reader](PLATFORMS.md).

Чтобы добавить прогресс к открытому курсу Reader, нажмите **Объединить уроки…** и выберите учебный JSON до 64 КиБ. Сверьте курс, зачёты и попытки. По умолчанию сохраняются текущее задание и числа. Можно продолжить с позиции из файла. Перед подтверждением отправьте ответ, если хотите его зачесть. После объединения задание обновится, зачёты сохранятся из обоих курсов, для каждого задания останется большее число попыток. Отмена оставит курс без изменений.

### Проверка из исходников

Все формулы и подсказки заданы в модуле Playground. Фрагменты Python служат для чтения. Результаты рассчитываются встроенными правилами для допустимых входных данных. Пользовательские программы в этом режиме не запускаются.

Для модульных тестов достаточно Node.js 22 или новее.

    node --test tools/playground.test.mjs tools/worksheet.test.mjs

В полном архиве исходников для проверки интерфейса нужны зависимости из tools/browser и установленный Chromium-совместимый браузер. Пример для macOS с Brave после установки зависимостей тестов.

    NODE_PATH=tools/browser/node_modules RMX_BROWSER="/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" node tools/playground-ui.cjs

Браузерный сценарий работает в отдельном офлайн-профиле с имитацией проекта. В полной версии Studio тесты службы для реальных маршрутов сохранения и переноса находятся в tests/test_workspace.py. Настройка среды описана в docs/TESTING.md.
