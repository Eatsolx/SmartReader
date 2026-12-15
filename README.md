<p align="center"><img src="assets/icon.svg" width="84" alt=""></p>
<h1 align="center">SmartReader</h1>
<p align="center">在同一个窗口里读 PDF、写 Markdown、核对 AI 引用。</p>
<p align="center">macOS · Windows · Linux &nbsp; / &nbsp; MIT &nbsp; / &nbsp; <a href="docs/README.en.md">English</a></p>

![SmartReader 阅读示例：左侧为原文，右侧为带页码引用的模拟对话](docs/reading.png)

SmartReader 是一款本地优先的桌面阅读器。可以直接打开一份 PDF，也可以把已有的论文文件夹作为文档库。阅读、搜索和写笔记都不需要账号或 AI 服务。

## 从一篇论文开始

1. **打开原文** `⌘O`。按 `⌘F` 搜索，`⌘⇧L` 切换深色阅读。深色模式调整文字和矢量颜色，保留图片原色。
2. **记录想法** `⌘N`。用 Markdown 写笔记，预览公式和表格。也可以从文档工具栏打开关联笔记，点击出处返回原页。
3. **对照原文提问** `⌘J`。在设置中选择本机模型或 API 服务。划词后按 `⌘⇧A`，或用 `⌘⇧X` 框选图表。点击回答中的页码回到原文。
4. **整理资料** `⌘⇧O`。按标签、文件夹和阅读状态管理 PDF。同一篇论文可以放入多个分类，原文件仍在原处。

Windows 和 Linux 用 `Ctrl` 代替 `⌘`，用 `Shift` 代替 `⇧`。更多操作见[使用指南](docs/GUIDE.md)。

## 从源码运行

准备 Node.js 22.13+（推荐 24）、Rust stable 和 [Tauri 2 系统依赖](https://v2.tauri.app/start/prerequisites/)。在仓库根目录执行：

```sh
npm ci
npm run desktop
```

| 平台 | 开发环境 | 构建产物 |
| --- | --- | --- |
| macOS 15+ | Xcode 命令行工具；原生玻璃效果需 macOS 26 SDK 和 Swift | `.app` |
| Windows 10 / 11 | Visual Studio C++ 桌面工具、Windows SDK、Rust MSVC、WebView2 | `.exe` |
| Linux | GTK 3、WebKitGTK 4.1、D-Bus、桌面门户 | `.deb` / `.rpm` |

`npm run package` 将安装包输出到 `src-tauri/target/release/bundle/`。桌面应用名为 **SmartReader Next**。开发和测试命令见[贡献指南](CONTRIBUTING.md)。

## 数据与联网

- 文档库的元数据保存在所选目录的 `.smartreader/` 中。聊天记录和附件保存在本机 SQLite 数据库中，未额外加密。桌面版通过系统凭据服务保存 API 密钥。
- 可选的文献补全会向 Crossref 或 arXiv 发送标题或标识符。打开文件不会自动向模型发送正文。
- 发送问题时，所选服务会收到问题、启用的文档上下文和所附材料。可以关闭正文上下文，或使用 Ollama、LM Studio 等本机服务。支持直连四种 API 协议及本机 OpenCode 服务。

## 参与项目

[贡献指南](CONTRIBUTING.md) · [安全问题](SECURITY.md) · [版本管理](docs/RELEASING.md) · [MIT 许可](LICENSE) · [第三方声明](THIRD_PARTY.md)
