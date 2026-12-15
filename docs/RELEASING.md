# 版本与发布

`main` 是集成分支。功能和修复通过短期分支提交 PR，合并后删除分支。版本标签使用 `vMAJOR.MINOR.PATCH`，已发布的标签不移动。

1. 在发布 PR 中同步 `package.json`、`package-lock.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock` 和 `src-tauri/tauri.conf.json` 的应用版本，列出变更和数据迁移说明。
2. 核对 [桌面 CI](../.github/workflows/desktop.yml) 的三个系统、[本地测试](../CONTRIBUTING.md) 和实际安装体验。使用 `gitleaks git --redact` 检查提交历史。
3. 从 `main` 的已验证提交创建附注标签。CI 构建产物用于验证，不自动发布。正式二进制按目标平台从同一提交构建，记录架构、签名和公证状态。
4. 根据锁文件核对 [第三方许可](../THIRD_PARTY.md)，将相关版权声明及许可文本随对应二进制分发。核对 PDF.js 字体、字符映射及解码器附带的声明。
5. 在 GitHub Releases 新建草稿，选择对应标签，附安装说明、已知问题、安装包及最终文件的 SHA-256 清单。下载复验后发布。源码仓库不提交安装包。
