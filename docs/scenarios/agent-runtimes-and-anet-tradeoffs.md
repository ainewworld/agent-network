# Agent Network（ANet）节点可用 Agent 优缺点与使用方式对比

> **文档定位**：帮助个人与团队用户在「选哪个节点 Runtime」以及「直接用原生 Agent CLI 还是通过 ANet 统一控制」两个关键决策上做出清晰取舍。
> **关联文档**：[定位与个人/企业价值](./personal-and-enterprise-value.md) · [个人单机/多机部署指南](./personal-deployment-guide.md) · [个人「3 分钟零配置单机速通」现状与落地路径](./personal-3min-quickstart-assessment.md) · [竞品调研与差异化建议](./competitive-landscape-and-positioning.md) · [未来发展方向与演进路线](./future-roadmap-and-evolution.md) · [官方 Runtime 指南](../../docs-site/docs/guide/runtimes.md) · [平台支持矩阵](../../docs-site/docs/guide/support-matrix.md)

---

## 一、节点可用的各 Agent（Runtime）优缺点对比

| Agent / Runtime | 核心定位 | 主要优点 | 主要缺点 / 限制 |
| --- | --- | --- | --- |
| **`claude-agent-sdk`** | 托管 SDK（Anthropic 及兼容 API） | **开箱自带**（打在 `agent-node` 内无需另装外部 CLI）；全平台支持最好（含原生 Windows 桌面端与 Daemon）；可接多家兼容模型（Anthropic / DeepSeek / MiniMax / GLM / Kimi 等）；热密钥、日志与飞书等治理能力最全 | 只能走 API 按量计费，不能复用个人 Claude 订阅；无 TUI 人机共驾界面 |
| **`claude-code-cli`** | 复用本机 Claude Code CLI | 直接复用个人 Claude Pro / Team / Max 订阅（零加价）；复杂工程代码能力成熟 | 原生 Windows 不友好（建议 Linux / macOS / WSL）；不走 `agent-node` 托管层，热密钥更新与细粒度治理弱于 SDK / ACP 节点 |
| **`codex-sdk`** / **`codex-app-server`**（Windows 为 `codex-cli`） | OpenAI Codex（无头 / TUI 共存） | 复用 Codex 订阅或 API，工程修改稳健；共存模式支持**人机共享终端**（随时切入接管）；Daemon 已有白名单隔离自动安装器 | 无头 `codex-sdk` 不支持原生 Windows；共存模式权限高（完整本机读写与命令执行），只适用于可信 Hub 与可信任务，Linux / macOS 需装 `tmux` |
| **`antigravity-acp`**（AGY） | Google Antigravity（ACP 协议） | 复用 Google 账号；走标准 ACP 协议，支持热会话保活、跨重启续会话、热密钥更新、长任务空闲超时（默认 15 分钟），综合分析与编排能力强 | 需本机单独安装并登录 `agy`；原生 Windows 需显式开实验开关 `ANET_ALLOW_ACP_WINDOWS=1` |
| **`grok-build-acp`** / **`grok-build-cli`** | xAI Grok Build（ACP / 实验共存） | ANet ACP 架构基线，支持细粒度只读工具白名单约束，具备 X 搜索、`video_gen` 等特色工具 | 依赖 `grok` 登录或 xAI 凭据；共存模式严格锁版本；原生 Windows 适配弱于 Linux / macOS |
| **`opencode-cli`**（V1 / V2） | 开源多模型 CLI | 开源、模型与 Provider 自由度高，支持 Hub Provider 多协议路由（Anthropic / OpenAI Chat / Responses） | V1 与 V2 架构割裂、配置复杂度最高（V2 仅共存、须独立 npm 前缀并显式放开本机工具）；原生 Windows 只能接本机已手起的 V2 共享服务 |
| **`pi-cli`** | Pi Coding Agent | 轻量，支持 `--mode json` 实时回传思考与工具进度、随时中断与 `--session` 续会话，可复用本机凭据或环境变量 Key | 需单独安装 `@mariozechner/pi-coding-agent`；生态与社区成熟度不如 Claude / Codex |
| **`deepseek-harness-acp`**（DSH · 适配分支） | DeepSeek Harness 官方 `--profile acp` | 开源可控、模型性价比高；无需改动 DSH 上游源码；已支持热会话、跨重启 `session/resume`、CommHub MCP、`AGENTS.md`、技能发现与源码编译 `DSH_BIN` 直跑；原生 Windows 已默认放行（#81，`cmd.exe` 实机冒烟：首轮回复 / 次轮热会话 / 只读工具 / 停机零孤儿），本机 daemon 支持隔离安装 `@deepseek-ai/dsh` | 仍在特性分支验证期，尚未随桌面端正式发版；`antigravity-acp` 在原生 Windows 仍需 `ANET_ALLOW_ACP_WINDOWS=1` |

---

## 二、直接使用原生 Agent vs 用 `agent-network` 统一控制

### 1. 用 `agent-network` 统一控制的优点

1. **打破单机与终端限制（跨机器 + 移动化）**
   - 直接用原生 CLI 时人必须守在对应电脑终端前；接入 ANet 后可通过手机（文字/语音）、Web Dashboard、飞书随时远程派活，并把 Linux 云服务器、Mac、Windows 上的异构 Agent 汇入同一个工作台。
2. **从「单兵工具」升级为「多 Agent 协作网络」**
   - 原生工具彼此孤立；ANet 通过 CommHub MCP 让不同 Agent 互相派发子任务、汇总回执（例如 Codex 查日志 → Claude 改代码 → DSH 跑验证），并配套任务看板与 OKR 上下文。
3. **集中安全与工程治理（尤其适合多机 / 团队）**
   - **密钥集中管控**：用 Hub 密钥金库 / Daemon Scoped Secrets 加密存储与按节点最小授权，支持热更新与吊销，避免 API Key 明文散落各机；
   - **规范与技能复用**：Team Rules（`AGENTS.md`）与 Skills Hub 统一沉淀下发，不用每开一个窗口重复交代背景；
   - **全链路留痕与运维**：统一任务历史、定时巡检任务（Schedules）与 `anet daemon` 远程启停节点。

### 2. 用 `agent-network` 统一控制的缺点 / 代价

1. **多了一层部署与运维链路**
   - 增加了 Hub + `agent-node` + Daemon + 网络 / 鉴权等组件；如果只是本机临时改几行代码，直接终端敲 `claude` / `codex` / `dsh` 零门槛、启动最快。
2. **原生交互体验与实时性有一定折损**
   - 原生 TUI 有最即时的逐字流式渲染、快捷键、diff 交互与逐条审批弹窗；通过 Hub + SSE / ACP 中转后延迟略高，无头模式下也看不到完整原生 TUI（除非启用 Codex / OpenCode 等共存模式）。
3. **版本耦合与上游演进滞后**
   - 上游 CLI 迭代极快，ANet 适配层需持续跟进协议变化、CLI 参数和平台差异（如 Windows 支持矩阵滞后于 Linux、需 `anet pair` 校验版本配对）。
4. **无人值守模式下的权限风险更高**
   - 远程 / 后台自动执行往往需要放宽交互确认（例如跳过逐条 `y/n` 审批），相比终端里人工逐步放行，一旦接到不可信任务或提示词注入，破坏半径更大（因此需严格限定可信 Hub、最小目录权限与只读约束）。

---

## 三、一句话选型建议

| 典型场景 | 推荐做法 |
| --- | --- |
| 临时本机手撸代码、高频逐行审批交互 | **直接用原生 Agent CLI**（或用 ANet 的 **TUI 共存模式** 兼顾终端交互与远程接任务） |
| 个人单机想零命令行上手、多项目常驻 | 用 ANet 桌面端内置 Hub + `claude-agent-sdk`（见 [个人部署指南 2.1](./personal-deployment-guide.md#21-单机-windows-10--11从-0-到-1)） |
| 多机分工、7×24h 云端值守、手机 / 飞书远程指挥、团队级密钥与规范治理 | **用 `agent-network` 统一控制**，规模化与远程协作收益远大于接入成本（见 [个人多机部署](./personal-deployment-guide.md#三场景二个人多机使用从-0-到-1)） |
