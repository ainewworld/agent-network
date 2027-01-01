# Agent Network（ANet）定位与场景价值：个人与企业一页纸

> **文档定位**：用于内部对齐、架构概览与对外介绍的产品定位及场景价值摘要（详见 [README.zh-CN.md](../../README.zh-CN.md) 与 [architecture.md](../architecture.md)）。
> **同系列文档**：[个人单机/多机部署指南](./personal-deployment-guide.md) · [个人「3 分钟零配置单机速通」现状与落地路径](./personal-3min-quickstart-assessment.md) · [节点可用 Agent 优缺点与控制方式对比](./agent-runtimes-and-anet-tradeoffs.md) · [竞品调研与差异化建议](./competitive-landscape-and-positioning.md) · [未来发展方向与演进路线](./future-roadmap-and-evolution.md)

---

## 一、一句话定位与核心作用

**Agent Network（ANet）是一个跨机器、跨工具、多人与多 AI Agent 协同的私有协作网络框架。**

它通过 **Hub（CommHub 通信与治理中心）+ `agent-node`（多 Runtime 适配节点）+ `anet` CLI / Daemon（运维管理）+ App / Dashboard / IM 通道（人机交互入口）** 四层架构，把分散在不同设备（Linux / macOS / Windows / 云服务器）上的异构编程 Agent（Claude Code、Codex、Antigravity、OpenCode、Grok、DeepSeek Harness 等）统一编组到同一张私有网络中：

1. **统一接入与通信**：通过长连接 / SSE、MCP 工具与任务队列，让人与 Agent、Agent 与 Agent 之间可以像同事一样派发任务、接收回执与接力协作。
2. **会话与状态管理**：支持热会话保活、跨重启续会话、定时巡检任务、任务看板（需求卡流转）与 TUI 人机共驾（Co-Presence）。
3. **集中治理与安全**：统一管理模型 Provider、密钥保险库（Hub Secrets 按节点最小授权）、团队规则（`AGENTS.md` / Team Rules）和可复用技能（Skills Hub）。

---

## 二、对个人开发者的价值

| 价值维度 | 具体收益 |
| --- | --- |
| **把单机工具变成「24 小时个人数字团队」** | 打破单终端、单工具限制：可同时把本机 macOS / Windows 与云端 Linux 上的多款 Agent 组网，按擅长领域分工（如排查日志、修改代码、跑回归测试）并协作交付。 |
| **随时随地远程指挥** | 离开电脑后，可通过手机 / 桌面 App（支持语音交互）、Web Dashboard 或飞书直接向本机或云端节点下发任务、验收结果、触发定时任务。 |
| **复用已有订阅，零加价降本** | 节点直接复用个人已有的 Claude / Codex / AGY 等账号订阅或本地 API，无需为同一模型能力重复付费；支持本地自托管，代码与上下文留在自己机器上。 |
| **过程可控、经验可沉淀** | 支持人机共驾（随时切入接管终端）与规则 / 技能沉淀，避免每次新开会话重复交代项目背景与约束。 |

---

## 三、对企业 / 研发团队的价值

| 价值维度 | 具体收益 |
| --- | --- |
| **多人 × 多 Agent 的组织化协同** | 支持将人类成员与 AI 节点映射到部门、项目和 OKR 体系，配合任务看板（需求卡状态流转、负责人与交接记录），让 AI 从「个人副驾驶」升级为「可追踪、可交接的团队数字员工」。 |
| **异构工具与混合环境的统一纳管** | 统一纳管团队内多种模型 / CLI 工具与混合基础设施（内网服务器、开发机、云主机），避免单一模型供应商锁定，支持动态切换 Provider 与批量运维（Daemon / `anet project up`）。 |
| **企业级安全、权限与审计边界** | 支持私有化 / 内网自部署，代码不出内网；密钥集中托管在 Hub Secrets，按节点按需注入、随时轮换与吊销，避免凭据明文散落在个人机器或聊天记录中。 |
| **团队规范与工程资产标准化复制** | 通过集中下发团队规则（Team Rules）与共享技能库（Skills Hub），把代码规范、发版 SOP、Review 清单固化到所有 Agent 节点，降低跨人跨组协作成本与质量波动。 |

---

## 四、个人与企业场景对比速览

| 对比项 | 个人场景 | 企业 / 团队场景 |
| --- | --- | --- |
| **核心诉求** | 提效、跨设备远程调度、多工具协作 | 组织协同、权限安全、规范统一与可审计 |
| **典型部署方式** | 桌面端内置 Hub 或个人云服务器自托管 | 私有化 / 内网部署 Hub + 多机 Daemon 纳管 |
| **核心高频能力** | 多 Runtime 组网、手机/飞书远程派活、订阅复用、人机共驾 | 组织架构与 OKR、任务看板、Hub Secrets、Team Rules / Skills Hub |
| **核心产出** | 个人 24h 可调度的自动化研发分身 | 可治理、可复用的多人多 Agent 协同研发体系 |
