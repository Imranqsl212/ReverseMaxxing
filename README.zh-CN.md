# ReverseMaxxing

**输入宽度为 9 像素时，同一程序的两个构建版本分别返回 6 和 7。改为 11 像素时，两者都返回 8。**

[在本地体验](docs/width/index.html) · [用 C 验证结果](docs/width/VERIFY.md) · [界面截图](docs/width/share.png) · [测试范围与局限](docs/WIDTH_BENCH.md)

在浏览器中打开这份源码里的 `docs/width/index.html`。页面可离线使用，支持英语和俄语，无需安装 Java 或上传文件。Studio 23 从 Ghidra 生成的 High P-code 中提取了计算式。浏览器根据已记录的宽度绘制缩略图，并核对运算结果。

[![输入宽度从 9 变为 11 像素时，多出的一列消失。](assets/width-preview.gif)](docs/width/index.html)

[English](README.md) · [Русский](README.ru.md) · 简体中文 · [Español](README.es.md) · [Português](README.pt.md) · [日本語](README.ja.md)

**Studio 23 是适用于 Apple Silicon Mac 的本地预览版。** 下方的安装程序均为构建版本 21。首次启动时，Windows 需下载约 734 MB 的依赖项，Linux 约 749 MB，macOS 约 887 MB。

[**下载 Studio**](#下载-studio) · [**下载 Reader**](#下载-reader) · [**浏览函数调用图 →**](https://imranqsl212.github.io/ReverseMaxxing/demo/index.html#en) · [下载公开 main 分支的源码](https://github.com/Imranqsl212/ReverseMaxxing/archive/refs/heads/main.zip) · [英文文档](docs/README.md)

**ReverseMaxxing 是一款在本地运行的逆向工程工具，支持 PE、ELF 和 Mach-O 二进制文件。** 查看函数的汇编代码和反编译伪代码，跟踪调用关系，在具体地址上添加注释。

## 下载 Studio

**Studio Next · 构建版本 21 · 预发布版** 支持并排比较两个构建版本、查看控制流图、类型及结构体，并可生成[自定义报告](docs/EXTENSIONS.md)。在对比结果中选择某一行的 **Review**，即可记录两个版本中的对应位置、观察结果和评审结论。

[![下载适用于 Windows x64 的 Studio Next（ZIP）](assets/studio-next-windows-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-Studio-Next-windows-x86_64.zip) [![下载适用于 macOS Apple Silicon 的 Studio Next（ZIP）](assets/studio-next-macos-arm64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-Studio-Next-macos-arm64.zip) [![下载适用于 Linux x64 的 Studio Next（tar.gz）](assets/studio-next-linux-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-Studio-Next-linux-x86_64.tar.gz)

[发行说明](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/studio-v2.0.0-next.21) · [SHA-256](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/SHA256SUMS.txt) · [构建版本 21 源码](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/studio-v2.0.0-next.21/ReverseMaxxing-source.zip)

解压后，启动对应平台的程序。首次启动时，Studio 会下载并验证最多 900 MB 的依赖项。请预留 5 GiB 可用空间。安装无需开发工具，之后可离线分析本地文件。下载中断后，安装程序会重试。如果服务器支持断点续传，安装程序将从中断处继续下载。

- **Windows x64** · `ReverseMaxxing-Studio.exe` 在浏览器标签页中打开本地界面。此实验版未签名，尚未在 Windows 上运行验证。
- **macOS 14 及以上版本 · Apple Silicon** · `ReverseMaxxing Studio.app` 打开原生窗口。应用已在本地签名，未经过 Apple 公证。
- **Linux x64** · `./ReverseMaxxing-Studio` 在浏览器标签页中打开本地界面。服务已在模拟 x86-64 的 Debian 12 环境中测试。Linux 桌面界面尚未验证。

## 下载 Reader

**Reader 2.0.0 RC 2 · 构建版本 21** 是候选发布版，没有经过验证的发布者签名。请选择与操作系统和处理器匹配的 ZIP 文件。

Reader RC 2 的 Windows、Linux 和 Intel Mac 版本仍处于实验阶段。本地测试覆盖了 Apple Silicon、通过 Rosetta 运行的 Intel 版本和 Debian 上的服务。Windows 版仅检查了压缩包，未实际运行。[六个平台的测试](docs/DOWNLOADS.md)针对的是 RC 1。

[![下载适用于 Windows x64 的 Reader（ZIP）](assets/download-windows-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Windows-x64.zip) [![下载适用于 macOS Apple Silicon 的 Reader（ZIP）](assets/download-macos-arm64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Reader-macOS-arm64.zip) [![下载适用于 Linux x64 的 Reader（ZIP）](assets/download-linux-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Linux-x64.zip)<br>
[![下载适用于 Windows ARM64 的 Reader（ZIP）](assets/download-windows-arm64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Windows-arm64.zip) [![下载适用于 macOS Intel 的 Reader（ZIP）](assets/download-macos-x64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Reader-macOS-x64.zip) [![下载适用于 Linux ARM64 的 Reader（ZIP）](assets/download-linux-arm64.svg)](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Linux-arm64.zip)

[发行说明](https://github.com/Imranqsl212/ReverseMaxxing/releases/tag/v2.0.0-rc.2) · [SHA-256](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/SHA256SUMS) · [验证 ZIP 文件](docs/DOWNLOADS.md#verify-before-opening) · [Reader 源码](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-Reader-source.zip) · [离线网站](https://github.com/Imranqsl212/ReverseMaxxing/releases/download/v2.0.0-rc.2/ReverseMaxxing-site.zip)

将 ZIP 解压到新文件夹。在 Windows 上打开 `ReverseMaxxing.exe`，在 macOS 或 Linux 上进入该文件夹，运行 `./ReverseMaxxing`。Reader 在浏览器中打开，所有处理均在本机进行。

> **[离线评审两个构建版本](docs/REVIEWS.md)。** 请先在 Studio 中预览 JSON 文件，再与同事分享。同事可以在 Reader 中打开文件、核对本地文件的哈希值并保存回复。回到 Studio，选择 **Import feedback**，即可将回复与原来的分析说明一起查看。

## 选择版本

**Studio** · 使用 Ghidra 和 LIEF 进行静态分析，支持反汇编、反编译和函数调用图，可按需接入 AI。 [↗](docs/BUILD.md)

**Reader** · 在 Windows、Linux 和 macOS 上查看文件头、节和符号，标记地址并交换注释。Reader 不含反编译器。 [↗](docs/PLATFORMS.md)

用 Reader 打开其可执行文件的副本，选择一个节并添加注释。保存清单即可分享注释，无需附带原文件的内容。也可以直接在浏览器中查看示例调用图，无需安装。

**构建 Reader。** 安装 Go 1.26.4 和 Python 3.12 或更高版本。在项目根目录下，macOS 和 Linux 用户运行 `python3 portable/release_test.py`，Windows 用户运行 `python portable/release_test.py`。ZIP 文件会生成在 `build/portable/` 目录中。请查看 [x64 和 ARM64 的测试范围](docs/PLATFORMS.md)。

**隐私。** 请勿分享 Reader 或 Studio 的会话地址。Studio 默认仅在本地运行。使用模型前，请核对发送内容和接收方。导出的项目可能包含原始文件。 [↗](PRIVACY.md)

[![Studio 中的函数列表、反编译伪代码、C 源码对照和反汇编视图](assets/studio.gif)](assets/studio.png)

<details>
<summary><strong>浏览器中的附加示例 · Pixel Lab</strong></summary>

[**试用 Pixel Lab →**](https://imranqsl212.github.io/ReverseMaxxing/demo/index.html)

[![在 Pixel Lab 中验证灰度值 158，对比彩色图和灰度图，并在 LLVM IR 中定位绿色通道的计算](assets/pixel-lab.gif)](https://imranqsl212.github.io/ReverseMaxxing/#challenge)

## 为什么两种颜色会得到相同的灰度值？

1. 在英文界面中选择 **Sky**，将 **Green** 设为 **131**，输入预测值 **158**。点击 **Check**。
2. 点击 **Compare**。绿色通道的值变为 **132**，再次输入 **158**。点击 **Check**。
3. 选择 **First change**，可以看到绿色通道的加权值从 786 增加到了 792。

用整数除法把 1581 和 1587 分别除以 10，得到的商都是 158。两个结果都由浏览器计算。只有第一组输入有对应的 C 程序运行记录。

[分享挑战](https://imranqsl212.github.io/ReverseMaxxing/#challenge) · [更多示例](examples/README.md) · [C](shared/lessons/pixel.c) · [LLVM IR](docs/PLAYGROUND.md)

## 离线使用

解压源码 ZIP 包，用浏览器打开 `docs/demo/index.html`。无需启动服务器、注册账号、提供 API 密钥或上传文件。界面支持英语和俄语。
</details>

<details>
<summary>调用图性能测试</summary>

在 Apple M1 上使用 Node.js 26.10.0 测量 21 次。为含有 10,000 个函数的调用链建立索引，耗时中位数为 15.30 毫秒。查找完整路径的耗时中位数为 1.04 毫秒。仅测量内存操作，不包括渲染和文件分析。可运行 `node tools/benchmark.mjs` 复测。 [↗](docs/BENCHMARKS.md#call-map)
</details>

[路线图](ROADMAP.md) · [参与贡献](CONTRIBUTING.md) · [反馈问题](https://github.com/Imranqsl212/ReverseMaxxing/issues/new/choose) · [致谢与许可](THIRD_PARTY_NOTICES.md) · [MIT](LICENSE)

[![ReverseMaxxing](assets/banner.png)](https://imranqsl212.github.io/ReverseMaxxing/)
