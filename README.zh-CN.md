[![ReverseMaxxing](assets/banner.png)](https://imranqsl212.github.io/ReverseMaxxing/)

**ReverseMaxxing 是一个离线实验室，带你看懂 C 代码的编译过程。** 改变一个像素的颜色，预测结果，再对照 C 源码和 LLVM 中间表示，逐步追踪计算过程。

[**试用 Pixel Lab →**](https://imranqsl212.github.io/ReverseMaxxing/demo/index.html) · [下载源码](https://github.com/Imranqsl212/ReverseMaxxing/archive/refs/heads/main.zip) · [英文文档](docs/README.md)

[English](README.md) · [Русский](README.ru.md) · 简体中文 · [Español](README.es.md) · [Português](README.pt.md) · [日本語](README.ja.md)

[![在 Pixel Lab 中验证灰度值 158，对比彩色图和灰度图，并在 LLVM IR 中定位绿色通道的计算](assets/pixel-lab.gif)](https://imranqsl212.github.io/ReverseMaxxing/#challenge)

## 为什么两种颜色会得到相同的灰度值？

1. 在英文界面中选择 **Sky**，将 **Green** 设为 **131**，输入预测值 **158**。点击 **Check**。
2. 点击 **Compare**。绿色通道的值变为 **132**，再次输入 **158**。点击 **Check**。
3. 选择 **First change**，可以看到绿色通道的加权值从 786 增加到了 792。

用整数除法把 1581 和 1587 分别除以 10，得到的商都是 158。两个结果都由浏览器计算。只有第一组输入有对应的 C 程序运行记录。

[分享挑战](https://imranqsl212.github.io/ReverseMaxxing/#challenge) · [更多示例](examples/README.md) · [C](shared/lessons/pixel.c) · [LLVM IR](docs/PLAYGROUND.md)

## 离线使用

解压源码 ZIP 包，用浏览器打开 `docs/demo/index.html`。无需启动服务器、注册账号、提供 API 密钥或上传文件。界面支持英语和俄语。

| ReverseMaxxing | 功能 |
| --- | --- |
| **Pixel Lab** | 体验两种滤镜，查看收据示例的函数调用图。 |
| **Reader** | 在本地浏览器中学习 6 节课、完成 18 道练习、保存进度、查看文件并添加注释。 |
| **Studio** | 对照 C 源码，可按需使用 AI 辅助讲解。试用版需要搭载 Apple 芯片的 Mac、macOS 14 或更高版本以及[额外的构建材料](docs/BUILD.md)。 |

**构建 Reader。** 安装 Go 1.26.4 和 Python 3.12 或更高版本。在项目根目录下，macOS 和 Linux 用户运行 `python3 portable/release_test.py`，Windows 用户运行 `python portable/release_test.py`。将 `build/portable/` 下生成的 ZIP 包解压到新文件夹，运行 `./ReverseMaxxing` 或 `ReverseMaxxing.exe`。请查看 [x64 和 ARM64 的测试范围](docs/PLATFORMS.md)。源码包不含预编译的桌面应用。

**隐私。** 请勿分享 Reader 的会话地址。Studio 默认仅在本地运行。使用模型前，请核对发送内容和接收方。导出的项目可能包含原始文件。 [↗](PRIVACY.md)

<details>
<summary>调用图性能测试</summary>

在 Apple M1 上使用 Node.js 26.10.0 测量 21 次。为含有 10,000 个函数的调用链建立索引，耗时中位数为 15.30 毫秒。查找完整路径的耗时中位数为 1.04 毫秒。仅测量内存操作，不包括渲染和文件分析。可运行 `node tools/benchmark.mjs` 复测。 [↗](docs/BENCHMARKS.md#call-map)
</details>

[路线图](ROADMAP.md) · [参与贡献](CONTRIBUTING.md) · [反馈问题](https://github.com/Imranqsl212/ReverseMaxxing/issues/new/choose) · [致谢与许可](THIRD_PARTY_NOTICES.md) · [MIT](LICENSE)
