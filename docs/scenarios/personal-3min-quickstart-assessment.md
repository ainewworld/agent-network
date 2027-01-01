# Agent Network（ANet）个人用户「3 分钟零配置单机速通」现状评估与落地路径

> **文档定位**：针对「个人用户能否在 3 分钟内零配置完成单机跑通」这一关键体验门槛，给出基于当前源码与实际安装链路的客观现状评估、4 大核心短板拆解及最小落地改造路径。
> **关联文档**：[定位与个人/企业价值](./personal-and-enterprise-value.md) · [个人单机/多机部署指南](./personal-deployment-guide.md) · [节点可用 Agent 优缺点与控制方式对比](./agent-runtimes-and-anet-tradeoffs.md) · [竞品调研与差异化建议](./competitive-landscape-and-positioning.md) · [未来发展方向与演进路线](./future-roadmap-and-evolution.md)

---

## 一、核心结论

**直白结论：目前只有在极窄的条件下勉强接近，离「普通个人用户通用 3 分钟零配置单机跑通」还有明显差距。**

从底座能力看，**技术上已经具备约 80% 的积木**（内置 Hub、桌面端自带 `claude-agent-sdk`、密钥金库、Daemon 隔离安装器框架均已存在），真正缺的是把最后 **20% 的「默认自动化编排 + Key 自动注入 + Windows 体验抹平」** 串成一条面向新手的傻瓜式主路径。

---

## 二、按单机路径拆解现状（真实体感）

| 单机路径 | 现在能否 3 分钟零配置跑通？ | 真实情况与卡点 |
| --- | --- | --- |
| **桌面端「创建本地工作区」+ AI 新手引导模板** | **✅ 能（1–2 分钟）** | 点一次就能起内置 Hub 并跑引导模板，但这一步**还没连上真正能读写本地项目的 Agent 节点**。 |
| **桌面端 + `claude-agent-sdk`（自带）+ 已有 API Key** | **⚠️ 勉强接近（3–5 分钟，非纯零配置）** | `@anthropic-ai/claude-agent-sdk` 已随桌面端 `agent-node` 自带；网络顺畅且手头有兼容 API Key 时较快。但仍要经历首启组件检测、手填供应商/Base URL/模型 ID/Key、服务器重新扫描、手工建节点等步骤，稍遇代理或扫描异常就会超 5 分钟。 |
| **桌面端想用本机其他 Agent（Codex / DSH / OpenCode / AGY）** | **❌ 目前做不到** | 需额外安装外部 CLI 并单独登录；原生 Windows 本机默认放行 `claude-agent-sdk` 与 `deepseek-harness-acp`（#81 起已实机冒烟，daemon 可隔离安装 `@deepseek-ai/dsh`），其余要么切 PowerShell 预览版 CLI（`codex-cli`），要么需开实验开关（`antigravity-acp`：`ANET_ALLOW_ACP_WINDOWS=1`）或自装 CLI。 |
| **纯命令行 CLI（Linux / Windows）** | **❌ 做不到（通常 5–15 分钟）** | 需准备 Node.js ≥ 22.13 + Bun ≥ 1.2 + 安装 CLI/node（预览版还要 `anet pair`）+ 开 3 个终端（`hub start` 记一次性密码、`dashboard` 改密、`login` + `node create` + `node start`）。 |

---

## 三、卡住「真正 3 分钟零配置」的 4 个核心短板

1. **概念与步骤偏工程化**
   - 新用户需要先理解 Hub、Daemon（服务器）、节点（Runtime）、Provider、Key Vault 等内部概念；任何一步漏了（如未点重新扫描、选错当前平台不支持的 Runtime）都会中断流程。
2. **「填一次 Key → 建任意节点自动生效」尚未全打通**
   - Hub Provider 保存后尚未对 `claude-agent-sdk`、`deepseek-harness-acp`（DSH）等做到一键自动下发；不同 Runtime 在「Provider 绑定 / 密钥金库 `env_refs` / Daemon 默认密钥 / 本地 CLI 登录」之间仍存在割裂（具体边界见 [个人单机/多机部署指南 2.1](./personal-deployment-guide.md#补充说明agent-是否自动下载--hub-已保存的-key-如何自动应用)）。
3. **外部 Agent 缺少客户端一键隔离安装**
   - 目前除了自带的 `claude-agent-sdk` 和后端白名单里的 `codex`（隔离目录 `<home>/.anet-tools/codex-cli`）外，`dsh`、`opencode`、`agy`、`pi` 都还不能由客户端自动下载安装。
4. **原生 Windows 仍是体验短板**
   - 个人桌面用户 Windows 占比高，但原生 Windows 本机可用 Runtime 远少于 Linux，容易出现「按教程装完后，发现想用的 Agent 选不了或要配环境变量开关」的落差。

---

## 四、把「3 分钟零配置单机跑通」做出来的最小改动路径

不需要推翻现有架构，只需要把**桌面端首次启动的黄金路径**收口成 **3 步闭环**：

### 第 1 步：自动准备环境（后台静默就绪）
- 桌面端安装包内聚内置 Hub + 配套 `agent-node`（自带 `claude-agent-sdk`），首次打开自动拉起内置 Hub 并完成本机 Daemon 就绪检测，不再要求新手手动进「服务器」页点「重新扫描」。
- 复用现有 `runtime-installer` 隔离安装框架，逐步把 `dsh`、`opencode`、`agy` 等纳入白名单自动安装，实现「勾选即下载，不污染用户全局环境」。

### 第 2 步：3 步向导合屏（填一次、点一次）
将「配模型 + 选目录 + 建节点 + 自检」合并为一个向导页：
1. **选模型能力**：填 1 次 API Key（自动识别常见供应商默认 Base URL 与推荐模型），或一键探测本机已登录 CLI（Claude / Codex / AGY / DSH）；
2. **选 1 个项目目录**：选择本地代码或工作目录；
3. **点击「开始」**：后台自动将 Key 存入 Hub / Daemon 默认凭据 → 自动注入新建节点 → 自动拉起节点 → 自动发送一条「只回复已连接」自检消息并直达对话界面。

### 第 3 步：把故障留在界面内闭环
- 代理不通、API Key 无效、端口被占用、缺少外部 CLI 等常见失败，直接在向导内展示**人类可读原因 + 一键重试 / 一键安装 / 切换镜像**按钮，不让新手去翻终端、查日志或手工跑 `anet doctor`。

---

## 五、落地验收标准（Checklist）

后续推进个人速通体验改造时，建议以以下可量化指标作为验收门禁：

| 验收维度 | 目标标准 |
| --- | --- |
| **冷启动到首条有效回复耗时** | 全新安装桌面客户端后，在已有 1 个 API Key（或本机已登录 CLI）前提下，**≤ 3 分钟**完成从启动到收到本地项目节点首条只读项目分析回复 |
| **用户显式交互步数** | 首次向导不超过 **3 屏 / 5 次点击**，全程无需打开终端、无需手动记忆一次性密码、无需手工点「重新扫描」 |
| **凭据一次录入复用** | 首次录入的 Key 自动沉淀至 Hub / Daemon 安全存储，后续再建第 2 个同类型节点时**无需重复填写** |
| **Windows / Linux 一致性** | 原生 Windows 10/11 与 Linux 桌面端均可走通同一套默认速通路径；受限 Runtime 在选择前明确标注原因与替代推荐，不出现选完才报错 |
| **失败可自愈率** | 网络超时、Key 鉴权失败、依赖缺失 3 类高频故障均可在向导内给出明确提示与一键恢复入口 |
