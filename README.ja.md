# ReverseMaxxing

**同じプログラムの 2 つのビルドに幅 9 ピクセルを渡すと、結果は 6 と 7 に分かれます。11 ピクセルではどちらも 8 になります。**

[ローカルで試す](docs/width/index.html) · [C で検証](docs/width/VERIFY.md) · [画面例](docs/width/share.png) · [検証範囲と制約](docs/WIDTH_BENCH.md)

このソースツリーの `docs/width/index.html` をブラウザーで開きます。英語とロシア語に対応し、オフラインで利用できます。Java のインストールもファイルのアップロードも不要です。Studio 23 は Ghidra が生成した High P-code から計算式を抽出しました。ブラウザーは記録済みの幅に合わせてサムネイルを描画し、計算を検証します。

[![入力幅を 9 から 11 ピクセルに変えると余分な 1 列が消えます。](assets/width-preview.gif)](docs/width/index.html)

[English](README.md) · [Русский](README.ru.md) · [简体中文](README.zh-CN.md) · [Español](README.es.md) · [Português](README.pt.md) · 日本語

**Studio 23 は Apple Silicon 搭載 Mac 用のローカルプレビュー版です。** 以下のインストーラーはビルド 21 用です。初回の依存ファイルのダウンロード量は Windows で約 734 MB、Linux で約 749 MB、macOS で約 887 MB です。

[**Studio をダウンロード**](#studio-をダウンロード) · [**Reader をダウンロード**](#reader-をダウンロード) · [**コールグラフを試す →**](https://imranqsl212.github.io/ReverseMaxxing/demo/index.html#en) · [公開 main ブランチのソースコードをダウンロード](https://github.com/Imranqsl212/ReverseMaxxing/archive/refs/heads/main.zip) · [英語のガイド](docs/README.md)

**ReverseMaxxing は PE、ELF、Mach-O 形式のバイナリをローカルで解析するリバースエンジニアリングツールです。** 関数の逆アセンブル結果と疑似コードを確認し、呼び出し関係をたどり、アドレスごとにメモを残せます。

## Studio をダウンロード

**Studio Next · ビルド 21 · プレビュー版** では、2 つのビルドを並べて比較し、制御フローグラフや型、構造体を確認して[独自のレポート](docs/EXTENSIONS.md)を作成できます。比較結果の行で **Review** を選ぶと、両方の参照先、観察した事実、判断を記録できます。

[![Windows x64 用 Studio Next をダウンロード（ZIP）](assets/studio-next-windows-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-Studio-Next-windows-x86_64.zip) [![macOS Apple Silicon 用 Studio Next をダウンロード（ZIP）](assets/studio-next-macos-arm64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-Studio-Next-macos-arm64.zip) [![Linux x64 用 Studio Next をダウンロード（tar.gz）](assets/studio-next-linux-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-Studio-Next-linux-x86_64.tar.gz)

[リリースノート](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/studio-v2.0.0-next.21) · [SHA-256](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/SHA256SUMS.txt) · [ビルド 21 のソースコード](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-source.zip)

アーカイブを展開し、お使いの環境に合ったファイルを起動してください。初回は最大 900 MB の依存ファイルをダウンロードして検証します。5 GiB の空き容量を確保してください。開発ツールは不要です。セットアップ後はオフラインで解析できます。ダウンロードが中断すると、インストーラーが再試行します。サーバーが対応していれば途中から再開します。

- **Windows x64** · `ReverseMaxxing-Studio.exe` でブラウザーのタブにローカル画面を開きます。実験版のため署名はなく、Windows 上での動作は未確認です。
- **macOS 14 以降 · Apple Silicon** · `ReverseMaxxing Studio.app` でネイティブウインドウを開きます。ローカル署名済みで、Apple の公証は受けていません。
- **Linux x64** · `./ReverseMaxxing-Studio` でブラウザーのタブにローカル画面を開きます。サービスは x86-64 エミュレーション環境の Debian 12 で検証しました。Linux のデスクトップ画面は未検証です。

## Reader をダウンロード

**Reader 2.0.0 RC 2 · ビルド 21** はリリース候補版です。発行元の身元を確認できる署名はありません。OS とプロセッサに合った ZIP を選んでください。

Reader RC 2 の Windows 版、Linux 版、Intel Mac 版は試験的な提供です。Apple Silicon での動作、Rosetta 経由の Intel 版、Debian 上のサービスを確認しました。Windows 版はアーカイブの検査のみで、実行はしていません。[6 環境でのテスト](docs/DOWNLOADS.md)は RC 1 が対象です。

[![Windows x64 用 Reader をダウンロード（ZIP）](assets/download-windows-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Windows-x64.zip) [![macOS Apple Silicon 用 Reader をダウンロード（ZIP）](assets/download-macos-arm64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Reader-macOS-arm64.zip) [![Linux x64 用 Reader をダウンロード（ZIP）](assets/download-linux-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Linux-x64.zip)<br>
[![Windows ARM64 用 Reader をダウンロード（ZIP）](assets/download-windows-arm64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Windows-arm64.zip) [![macOS Intel 用 Reader をダウンロード（ZIP）](assets/download-macos-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Reader-macOS-x64.zip) [![Linux ARM64 用 Reader をダウンロード（ZIP）](assets/download-linux-arm64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Linux-arm64.zip)

[リリースノート](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/v2.0.0-rc.2) · [SHA-256](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/SHA256SUMS) · [ZIP の検証方法](docs/DOWNLOADS.md#verify-before-opening) · [Reader のソースコード](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Reader-source.zip) · [オフラインサイト](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-site.zip)

ZIP を新しいフォルダーに展開します。Windows では `ReverseMaxxing.exe` を開き、macOS と Linux ではそのフォルダーで `./ReverseMaxxing` を実行します。Reader はブラウザーで開き、処理は手元のコンピューターで行われます。

> **[2 つのビルドをオフラインでレビューする](docs/REVIEWS.md)。** Studio で JSON の内容を確認してから共有します。受け取った人は Reader で開き、手元のファイルのハッシュを照合して返信を保存できます。Studio で **Import feedback** を選ぶと、自分の説明と一緒に返信を確認できます。

## エディションを選ぶ

**Studio** · Ghidra と LIEF を使った静的解析、逆アセンブル、逆コンパイル、コールグラフに対応し、必要に応じて AI も利用できます。 [↗](docs/BUILD.md)

**Reader** · Windows、Linux、macOS でヘッダー、セクション、シンボルを確認し、アドレスにブックマークを付けてメモを共有できます。逆コンパイラは含まれていません。 [↗](docs/PLATFORMS.md)

Reader 自身の実行ファイルのコピーを開き、セクションを選択してメモを追加します。マニフェストを保存すると、元のファイルの中身を含めずにメモを共有できます。ブラウザーではインストールせずにサンプルのコールグラフを試せます。

**Reader のビルド。** Go 1.26.4 と Python 3.12 以降を用意します。プロジェクトのルートで、macOS と Linux では `python3 portable/release_test.py`、Windows では `python portable/release_test.py` を実行します。ZIP は `build/portable/` に生成されます。[x64 と ARM64 の検証状況](docs/PLATFORMS.md) をご確認ください。

**プライバシー。** Reader と Studio のセッション URL は共有しないでください。Studio は初期設定ではローカルで動作します。モデルに送信する前に内容と送信先を確認してください。書き出したプロジェクトには元のファイルが含まれる場合があります。 [↗](PRIVACY.md)

[![Studio の関数一覧、疑似コード、元の C コードとの比較、逆アセンブル表示](assets/studio.gif)](assets/studio.png)

<details>
<summary><strong>ブラウザーで試せる追加の例 · Pixel Lab</strong></summary>

[**Pixel Lab を試す →**](https://imranqsl212.github.io/ReverseMaxxing/demo/index.html)

[![Pixel Lab でグレーの値 158 を確認し、カラーとグレースケールの画像を比較して LLVM IR で緑の成分の計算をたどる様子](assets/pixel-lab.gif)](https://imranqsl212.github.io/ReverseMaxxing/#challenge)

## 違う色なのに、なぜ同じ濃さのグレーになるのでしょうか？

1. 英語の画面で **Sky** を選び、**Green** を **131** に設定します。予想値に **158** と入力します。**Check** を押します。
2. **Compare** を押すと緑の値が **132** になります。もう一度 **158** と入力します。**Check** を押します。
3. **First change** を選ぶと、緑の成分に重みを掛けた値が 786 から 792 に増えたことがわかります。

1581 と 1587 をそれぞれ 10 で割り、小数点以下を切り捨てると、どちらも 158 になります。どちらもブラウザーで計算した結果です。最初の入力だけ、C プログラムの実行記録と照合できます。

[課題を共有](https://imranqsl212.github.io/ReverseMaxxing/#challenge) · [ほかの例](examples/README.md) · [C](shared/lessons/pixel.c) · [LLVM IR](docs/PLAYGROUND.md)

## オフラインで使う

ソースコードの ZIP を展開し、ブラウザーで `docs/demo/index.html` を開きます。デモにサーバーの起動、アカウント登録、API キー、ファイルのアップロードは不要です。画面の表示言語は英語とロシア語です。
</details>

<details>
<summary>呼び出しグラフの処理時間</summary>

Apple M1 と Node.js 26.10.0 で 21 回計測したところ、1 万個の関数が連なるグラフの索引作成にかかった時間の中央値は 15.30 ミリ秒、経路全体の探索は 1.04 ミリ秒でした。計測対象はメモリ上の処理で、描画とファイルの解析は含みません。`node tools/benchmark.mjs` で再計測できます。 [↗](docs/BENCHMARKS.md#call-map)
</details>

[ロードマップ](ROADMAP.md) · [開発への参加](CONTRIBUTING.md) · [問題を報告](https://github.com/Imranqsl212/ReverseMaxxing/issues/new/choose) · [謝辞とライセンス](THIRD_PARTY_NOTICES.md) · [MIT](LICENSE)

[![ReverseMaxxing](assets/banner.png)](https://imranqsl212.github.io/ReverseMaxxing/)
