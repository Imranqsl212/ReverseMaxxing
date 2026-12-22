# ReverseMaxxing · Local reverse engineering workbench

Inspect PE, ELF and Mach-O files locally. [Studio Next](media/studio.png) provides disassembly, control flow graphs, data types, Ghidra pseudocode and build comparisons. AI assistance is optional. Reader lets you inspect sections and available symbols, bookmark addresses and exchange project notes on Windows, Linux and macOS.

[Download Studio Next, build 21 (pre-release)](index.html#studio-setup) for macOS 14+ on Apple Silicon, Windows x64 or Linux x64. Verify SHA-256, extract the archive and open the launcher. Allow 5 GiB of disk space and up to 900 MB of downloads on first use. The installer retries interrupted downloads. The Mac build has an ad hoc signature without Apple notarization. Linux was tested under x86-64 emulation. The experimental Windows build has not been run on Windows.

[Download Reader 2.0.0 RC 2, build 21](index.html#downloads) for macOS, Windows or Linux. Choose the ZIP that matches your processor and check the SHA-256 checksum before opening it. Downloads link to GitHub Releases and require an internet connection. This release candidate has no verified publisher signature.

**Offline build review.** Select **Review** on a comparison row in Studio. Record a decision with references to both builds and preview the JSON before sharing. A colleague can open it in Reader, check local file hashes and save a reply. Choose **Import feedback** in Studio to see their response alongside your explanation.

[Compare the editions](index.html#editions) for build requirements and limitations. Reader can also be [built from source](index.html#build). This website package contains the map viewer and Pixel Lab only.

## Open the browser demo

Open [index.html](index.html) or go directly to the [map viewer](../demo/index.html#en).
The browser edition works from a local folder. Keep the extracted folders together.
On the hosted page, choose **Download the offline demo (HTML)** under **Browser** to keep the self-contained HTML file. If you already have the entire folder, choose **Open offline demo**. Its Pixel Lab and receipt map work without a server.

## Explore the call map

Open [the receipt map](../demo/index.html#en). Start at four items costing 225 cents each and increase the quantity to five. Select **shipping**. The discounted net rises from 800 to 1,025 cents, so delivery drops from 45 cents to zero. Including packing, the total moves from 857 to 1,040 cents.

Bring an existing ReverseMaxxing map with **Open map**. The viewer accepts an `rmx-map-v1` JSON file up to 16 MiB. It reads names, addresses and calls for display. The C teaching example stays separate from imported maps. This edition has no binary loader, decompiler or AI provider.

## Try the challenge

[Will the sky get brighter?](index.html#challenge) Predict the result of increasing the green channel by one. Compare the two sums and try a second increase. Use **Copy challenge link** to invite someone else to start at the first question. The button copies the public Pages address even if you are using a local copy. If clipboard access is unavailable, select the link and copy it manually.

## Try the [Pixel Lab filter](../demo/index.html)

1. Leave the sky selected. Set green to 131, keeping red at 240 and blue at 75.
2. Predict the brightness and choose **Check**. The weighted sum is 1,581. Integer division by 10 keeps 158.
3. Drag the divider to compare the original and the filtered landscape. A keyboard also works. Tab to the comparison slider and use the arrow keys.
4. Select the division step. Compare the C source, generated outline and captured LLVM IR. Only a matching recorded C run gets a match label. Other inputs still produce a local calculation.
5. Choose **Save .md** to keep the inputs, prediction and explanation. Open the Markdown file in a text editor.
6. Choose **Compare**. Green increases to 132. Enter a prediction and choose **Check** again. The second calculation step changes first. The fourth explains why both sums give 158 after integer division. Only the first input matches a recorded run. Save a report while comparing to keep both calculations.
7. Try **Two-tone** with both numbers set to 128. The result is white (255) because equality passes the cutoff. One compiler operation has no source line. The lesson leaves that operation unmapped.

The [silent video](media/walkthrough.mp4) covers the sky, prediction, comparison and integer division in 28 seconds. Its chapter controls on the [home page](index.html#video) double as text instructions.

## Run a static copy

The release directory contains the home page, the demo, local fonts, notices and media. Any prefix works if you keep the relative paths. For a local HTTP preview, run this optional command inside the extracted site directory.

```sh
python3 -m http.server 8080 --bind 127.0.0.1
```

Then open http://127.0.0.1:8080/ in a modern browser with JavaScript enabled. Stop with Ctrl+C. No server is required when opening the HTML directly from disk. A hosted copy needs JavaScript, CSS, WOFF2, PNG, SVG and MP4 content types. Byte ranges let browsers seek directly to a chapter. The canonical address, the share link and [social preview](media/social.png) point to the project’s GitHub Pages location. A fork using a different host should update the absolute URLs in the page, builder and tests before publishing.

## По-русски

ReverseMaxxing — локальная среда для реверс-инжиниринга. Reader показывает секции и символы в файлах PE, ELF и Mach-O. В Studio Next можно изучать графы, типы, дизассемблированный код и псевдокод Ghidra, а также сравнивать сборки.

[Скачайте Studio Next, сборка 21 (предварительная версия)](index.html?lang=ru#studio-setup) для macOS 14+ на Apple Silicon, Windows x64 или Linux x64. Сверьте SHA-256, распакуйте архив и откройте приложение. Для первого запуска потребуется 5 ГиБ свободного места и до 900 МБ загрузок. При обрыве установщик повторит загрузку. У версии для Mac локальная подпись без нотариального заверения Apple. Сборка для Linux проверена под эмуляцией x86-64. Экспериментальную сборку для Windows на этой системе ещё не запускали.

[Скачайте Reader 2.0.0 RC 2, сборка 21](index.html?lang=ru#downloads) для своей системы и процессора. Для загрузки с GitHub нужен интернет. У предварительной версии нет подтверждённой подписи издателя. Перед запуском сверьте контрольную сумму SHA-256.

**Разбор двух сборок без интернета.** В строке сравнения в Studio нажмите **Разобрать**. Запишите решение со ссылками на обе сборки и проверьте JSON перед отправкой. Коллега сможет открыть его в Reader, сверить хеши местных копий и сохранить ответ. Нажмите **Загрузить отзыв** в Studio, чтобы прочитать ответ рядом со своим объяснением.

В браузере доступны [карта вызовов](../demo/index.html#ru) и [Pixel Lab](../demo/index.html#lab-ru). На [главной странице](index.html?lang=ru) можно сравнить версии и решить [задачу](index.html?lang=ru#challenge). Для первого примера выберите небо, измените зелёный канал на 131, введите 158 и проверьте прогноз. Сравните шаг деления с исходным кодом и снимком компилятора. Для сохранения используйте **Отчёт .md**. На карте увеличьте количество товаров до пяти и выберите **shipping**. Из-за бесплатной доставки итог вырастет лишь на 183 цента.

## Credits

The page and examples use the [project MIT license](../../LICENSE). The bundled fonts carry separate [Inter](fonts/Inter-OFL.txt) and [JetBrains Mono](fonts/JetBrainsMono-OFL.txt) licenses. Read [Privacy](PRIVACY.md) before sharing an exported map.
