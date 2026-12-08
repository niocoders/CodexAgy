# CodexAgy v0.2.0 — 1:1 OpenAI Codex Desktop Experience Powered by Official Antigravity CLI (`agy`)

**CodexAgy** 是一个基于 **Rust + Tauri v2 + React** 构建的跨平台桌面客户端，界面与工作流按 OpenAI Codex 桌面客户端 1:1 复刻，底层 100% 通过本地子进程调用 Google 官方原版 **Antigravity CLI (`agy`)**，不提取、不劫持任何 OAuth Token。

仓库地址：[`https://github.com/niocoders/CodexAgy`](https://github.com/niocoders/CodexAgy)

---

## 核心特性

1. **极简 Codex 首页与完整桌面布局**
   - 启动即进入极简居中的 `What are we building?` 对话首页：宽版输入卡片内集成 **Project 选择**、**Local / Git Worktree**、**Execution Mode**、**Model & Effort** 与 **Computer Use** 开关。
   - 左侧栏对齐 Codex App 结构：`+ New thread`、`Threads` / `Automations` / `Skills` 三大视图、置顶与按项目分组的线程列表，以及极简底部 **`⚙ Settings`** 入口。
   - 会话视图支持上下文 Token 用量环形指示器、`Open` 外部编辑器（VS Code / Cursor / 文件管理器 / 原生 `agy` TUI）、一键 `Review` 以及可收起的 **Unified / Split Side-by-Side Diff** 审查抽屉。
2. **原生 Computer Use（内置 MCP 服务）**
   - 内置跨平台 `stdio` MCP Server（`CodexAgy.exe --mcp-computer-use`），由客户端自动注册到 `~/.gemini/config/mcp_config.json`（`codex-computer-use`）。
   - 提供桌面屏幕截取（DPI 自适应 + 自动坐标缩放）、窗口列表与聚焦、鼠标移动/点击/拖拽/滚轮、Unicode 文本输入（支持中文）、快捷键组合（`Ctrl+C`、`Alt+Tab`、`Win+R` 等）与应用启动能力。
   - 在 **Settings > Computer use** 中可独立开关 **Desktop Apps**、**Browser Use** 以及 **Always-Allowed Apps** 应用白名单策略，并支持一键截取桌面预览自检。
3. **Automations & Skills**
   - **Automations**：创建可复用的项目后台巡检任务并一键执行。
   - **Skills**：可视化编辑仓库 `AGENTS.md`、管理 `.agents/skills/*/SKILL.md` 技能包与 `agy plugin`。
4. **可安装 + 设置内置在线自动升级 (OTA)**
   - 提供 Windows NSIS 安装程序（`CodexAgy_*_x64-setup.exe`）、macOS `.dmg`、Linux `.AppImage` / `.deb` 与 Windows 便携版。
   - **在线升级已整合进 `Settings > Updates & About`**：自动检测 `niocoders/CodexAgy` 最新 Release，支持实时下载进度条、Windows NSIS 静默升级与自动重启。

---

## 安装与开发

- **下载安装包**：前往 [GitHub Releases](https://github.com/niocoders/CodexAgy/releases) 下载对应系统的安装包。
- **本地构建**：
  ```powershell
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\build-windows.ps1
  ```
  产物输出至 `release-windows\`（包含 `CodexAgy_0.2.0_x64-setup.exe` 与便携版 `CodexAgy.exe`）。
