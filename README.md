# CodexAgy — 可安装、支持在线升级的 Codex 桌面客户端（底层由官方 Antigravity CLI `agy` 驱动）

**CodexAgy** 是一个基于 **Rust + Tauri v2 + React** 构建的跨平台桌面客户端，界面与工作流对标 OpenAI Codex Desktop App，底层 100% 通过本地子进程调用 Google 官方原版 **Antigravity CLI (`agy`)**，不提取或劫持任何 OAuth Token。

仓库地址：[`https://github.com/niocoders/CodexAgy`](https://github.com/niocoders/CodexAgy)

---

## 核心特性

1. **自动检测与安装官方 `agy` CLI**：启动时自动检测系统中的 `agy`；若未安装，自动调用官方脚本安装（Windows: `irm https://antigravity.google/cli/install.ps1 | iex`；macOS/Linux: `curl -fsSL https://antigravity.google/cli/install.sh | bash`）并实时输出日志。
2. **原生流式输出 (`--output-format stream-json`)**：逐条解析 `init`、`step_update`、`result` 事件流，实时展示工具调用卡片与 Token 用量，并通过 `--conversation <id>` 延续多轮上下文。
3. **无冲突模型家族与思考强度联动**：自动将 `agy models` 输出按模型系列分组（`Gemini 4 Neon`、`Gemini 4 Carbon`、`Gemini 4 Hydrogen`、`Orchestrator`、`Claude 5.5`），仅提供各模型支持的思考强度并精确映射变体 slug，彻底避免 `--model` 与 `--effort` 冲突。
4. **Codex 完整工作流**：多项目与隔离 **Git Worktree** 并行会话、`@` 工作区文件补全、`/` 斜杠命令（`/review`、`/plan`、`/boost`、`/goal`、`/compact`、`/learn`）、`!cmd` 本地终端执行、Git Diff 审查与提交、MCP & `AGENTS.md` 管理。
5. **可安装 + 内置 GitHub Releases 在线升级 (OTA)**：
   - 提供 Windows NSIS 安装程序（支持开始菜单/桌面快捷方式及系统卸载）、macOS `.dmg`、Linux `.AppImage` / `.deb`。
   - 客户端启动后自动检测 `https://api.github.com/repos/niocoders/CodexAgy/releases/latest`，发现新版本时左下角提示升级，支持查看 Release Notes、实时下载进度条以及一键静默升级并自动重启。

---

## 安装与在线升级

### 方式一：下载安装包（推荐）
前往 [GitHub Releases](https://github.com/niocoders/CodexAgy/releases) 下载对应系统的安装包：
- **Windows**：下载 `CodexAgy_*_x64-setup.exe` 双击安装（或下载 `CodexAgy-windows-x64-portable.zip` 解压即用）。
- **macOS**：下载 `aarch64.dmg`（Apple Silicon）或 `x64.dmg`（Intel）。
- **Linux**：下载 `.AppImage` 或 `.deb`。

### 方式二：客户端内在线升级
点击左侧边栏底部的 **`CodexAgy v0.1.0 · 在线升级`** 按钮，可随时检查最新版本、查看更新说明并一键下载安装升级。

### 方式三：本地源码构建
```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\build-windows.ps1
```
构建完成后会在 `release-windows\` 目录生成可安装的 `CodexAgy_*_x64-setup.exe` 与便携版 `CodexAgy.exe`。

---

## 如何发布新版本触发在线升级

1. 更新 `package.json`、`src-tauri/Cargo.toml` 和 `src-tauri/tauri.conf.json` 中的版本号（例如 `0.2.0`）。
2. 提交并推送版本 Tag：
   ```bash
   git tag -a v0.2.0 -m "Release v0.2.0"
   git push origin main --tags
   ```
3. GitHub Actions（`.github/workflows/release.yml`）会自动构建 Windows / macOS / Linux 安装包并发布到 GitHub Releases，所有已安装的客户端下次启动或点击检查更新即可自动检测到 `v0.2.0` 并一键升级。
