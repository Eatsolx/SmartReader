# 参与 SmartReader

欢迎中文或英文 Issue 和 Pull Request。请使用可公开分享的最小示例。安全问题走[私下报告流程](SECURITY.md)。

## 开发

安装 [README](README.md) 中的工具。Ubuntu 24.04 可用：

```sh
sudo apt install build-essential pkg-config libwebkit2gtk-4.1-dev libdbus-1-dev libssl-dev libxdo-dev librsvg2-dev rpm
```

Linux 桌面文件选择依赖 `xdg-desktop-portal` 及桌面对应的后端，保存密钥需要 Secret Service，例如 GNOME Keyring。

从 `main` 创建短期分支，例如 `fix/restore-scroll` 或 `feat/library-sort`。在根目录执行 `npm ci` 后，使用 `npm run desktop` 启动完整应用，或用 `npm run dev` 调试浏览器界面。浏览器版无法覆盖原生文件访问和系统凭据。

| 位置 | 内容 |
| --- | --- |
| `src/App.svelte`、`src/components/` | 工作区、阅读界面、编辑器和对话 |
| `src/lib/` | PDF 渲染、Markdown、文档库、模型协议、状态和平台适配 |
| `src-tauri/src/` | 文件访问、资料版本、SQLite、凭据和网络请求 |
| `src-tauri/native/` | macOS 窗口和文件选择 |
| `tests/` | 合成文档、单元测试、浏览器和桌面测试 |

## 验证

```sh
npm run check
npm test
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

交互改动请运行相关端到端测试。先关闭正在运行的开发服务器，避免复用其他检出的页面。

```sh
npx playwright install chromium webkit
npm run test:e2e
```

- macOS 原生集成：`npm run test:desktop`、`npm run test:ai:desktop`、`npm run test:library:desktop`。依次运行，共用构建目录。
- Linux：安装 `xvfb xauth xdotool xclip dbus-x11`，打包后运行 `bash tests/native/linux-smoke.sh`。
- 常规 AI 测试使用模拟服务。`npm run test:ai:live -- --endpoint http://127.0.0.1:11434/v1 --model MODEL_ID` 是可选的 macOS 真实请求测试，将发送合成数据，可能产生费用。

## 提交

一个 PR 解决一个问题，说明复现步骤、修改和实测平台。界面变更请附脱敏截图。保持现有 Prettier 和 rustfmt 风格；修改依赖时同步对应锁文件。回归用例尽量用 `tests/fixture.ts` 生成文档。

请勿提交真实论文、会话导出、令牌、签名材料或构建产物。提交的代码采用本项目的 [MIT 许可](LICENSE)，引入第三方代码时请保留上游声明并更新 [THIRD_PARTY.md](THIRD_PARTY.md)。
