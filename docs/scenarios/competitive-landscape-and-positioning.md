# Agent Network（ANet）竞品调研与差异化建议

> **文档定位**：基于官方公开文档与 ANet 仓库源码整理的竞品横向调研与产品差异化建议（调研执笔：`DSH牛`，登记需求卡 **#56**）。
> **关联文档**：[定位与个人/企业价值](./personal-and-enterprise-value.md) · [个人单机/多机部署指南](./personal-deployment-guide.md) · [个人「3 分钟零配置单机速通」现状与落地路径](./personal-3min-quickstart-assessment.md) · [节点可用 Agent 优缺点与控制方式对比](./agent-runtimes-and-anet-tradeoffs.md) · [未来发展方向与演进路线](./future-roadmap-and-evolution.md)

**核心结论：ANet 最值得重点跟踪的三个项目是 Happier、Paperclip、Agent Orchestrator。** 它们分别在跨设备 Agent 控制、组织级 AI 协作、自动化研发交付方面与 ANet 高度重叠。

ANet 最有潜力的定位是 **面向个人与企业的私有 AI Agent 协作网络**，将已有机器、编码工具、订阅账号和团队成员连接起来。

---

## 一、主要对标项目

| 赛道 | 代表项目 | 对标优先级 |
| --- | --- | --- |
| 跨设备、多编码 Agent 控制面 | [Happier](https://github.com/happier-dev/happier)、[Happy](https://github.com/slopus/happy) | P0 |
| 多 Agent 并行研发与交付 | [Agent Orchestrator](https://github.com/OrchestratorInc/agent-orchestrator)、[Vibe Kanban](https://github.com/BloopAI/vibe-kanban) | P0 |
| 组织级 AI 员工与任务治理 | [Paperclip](https://github.com/paperclipai/paperclip) | P0 |
| 个人 AI 助手与设备网关 | [OpenClaw](https://github.com/openclaw/openclaw) | P1 |
| 企业级私有研发基础设施 | [Coder](https://coder.com/docs) | P1 |
| 云端 AI 研发协作 | [GitHub Copilot](https://docs.github.com/en/copilot/concepts/copilot-surfaces/copilot-on-github) | P1 |
| 多 Agent 编排开发框架 | [LangGraph](https://docs.langchain.com/oss/python/langgraph/overview) | P2 |

---

## 二、核心维度横向对比

> 部署门槛为相对评价，主要依据官方安装方式和所需基础设施。

| 项目 | 定位与架构 | 多 Runtime / 工具 | 跨机器与移动端 | 部署门槛 | 安全与治理 | 订阅与成本 |
| --- | --- | --- | --- | --- | --- | --- |
| **ANet** | 私有 Hub＋分布式节点 | Codex、Claude、Grok、OpenCode、AGY、DSH 等 | 多机、多人、原生手机端 | 低至中；Win/Linux，部分 Runtime 有平台限制 | Vault、RBAC、网络隔离、审计 | 本地订阅复用＋API |
| **Happier** | 加密中继＋本地 Agent 守护进程 | 多种主流编码 CLI | 多机、Web、桌面、手机 | 低至中；Win/Linux，可自托管 | 默认端到端加密、会话审批 | 复用订阅、账号池、额度管理 |
| **Happy** | CLI＋加密中继＋客户端 | Claude、Codex、Grok 等 | 桌面、手机、Web | 低；Win/Linux 桌面端 | 端到端加密 | 复用现有订阅 |
| **Agent Orchestrator** | 主 Agent 调度多个 Git worktree | 35+ 编码 Agent | 桌面、手机、远程 Linux 主机 | 低至中；Win/Linux | 工作区隔离、PR 审查 | 本地 Agent 登录＋可选云工作区 |
| **Vibe Kanban** | 看板＋独立开发工作区 | 10+ 编码 Agent | 团队看板、远程访问 | 单机低、团队中；Win/Linux | 工作区、代码审查、自托管 | 已登录 CLI＋自建服务 |
| **Paperclip** | AI 组织架构＋任务控制面 | 多种 CLI、ACP、适配器 | Web、移动管理、远程执行 | 中；本地 Node.js，服务端推荐 Linux | 组织权限、审批、密钥、预算 | 按执行适配器计费，支持预算限制 |
| **OpenClaw** | Gateway＋多渠道助手＋设备节点 | 多模型、插件、工具 | 多设备、IM 渠道 | 低至中；Win/Linux | 配对、执行审批，单网关有共同信任边界 | API、本地模型、部分账号登录 |
| **Coder** | 自托管云开发环境＋AI Gateway | 多 IDE、编码 Agent | 远程工作区、多 OS | 较高；Terraform 等基础设施 | SSO、RBAC、审计、模型预算 | 基础设施＋模型＋企业功能 |
| **GitHub Copilot** | GitHub 云端 Agent＋沙箱 | GitHub 生态、可选模型 | Web、IDE、GitHub Mobile | 云端低，自定义执行环境较高 | 组织策略、仓库权限、沙箱 | Copilot 套餐、AI Credits、计算额度 |
| **LangGraph** | 有状态图编排 SDK | 模型和工具可编程接入 | 需自行开发控制面 | 原型低，产品化高 | 持久化、人工审批，自建治理 | SDK＋模型＋部署运维 |

官方资料依据：[ANet](https://github.com/sleep2agi/agent-network) · [ANet 企业部署](https://www.anet.sh/en/enterprise) · [Happier](https://github.com/happier-dev/happier) · [Happy](https://github.com/slopus/happy) · [Agent Orchestrator](https://github.com/OrchestratorInc/agent-orchestrator) · [Vibe Kanban](https://vibekanban.com/docs/self-hosting) · [Paperclip](https://github.com/paperclipai/paperclip) · [OpenClaw](https://docs.openclaw.ai/gateway/security) · [Coder](https://coder.com/docs) · [GitHub Copilot](https://docs.github.com/en/copilot/concepts/copilot-surfaces/copilot-on-github) · [LangGraph](https://docs.langchain.com/oss/python/langgraph/overview)。

---

## 三、主要竞品相对 ANet 的优缺点

### 1. Happier / Happy —— 最直接的个人用户竞品
- **优势**：
  - 手机接管、审批通知、多设备会话同步体验完整。
  - Happier 已覆盖账号池、订阅额度查看、Git worktree 和多 Agent 并行。
  - 默认端到端加密，对个人隐私用户吸引力强。
- **相对短板**：公开产品重心偏向个人及多设备 Agent 控制；ANet 的组织 OKR、跨成员任务委派、网络级授权与协作治理更适合作为差异化方向。
- **值得借鉴**：扫码接入、统一待审批中心、订阅剩余额度、会话连续性。
- 参考：[Happier 功能](https://github.com/happier-dev/happier) · [加密机制](https://docs.happier.dev/self-hosting/encryption) · [Happy](https://github.com/slopus/happy)。

### 2. Paperclip —— 最强组织协作对标
- **优势**：
  - AI 员工组织架构、上下级关系、目标分解和审批体系。
  - 公司、项目、Agent 多级预算及超限暂停。
  - 支持多组织隔离、适配器和跨角色工作流。
- **相对短板**：引入组织结构与管理配置，个人轻量使用的理解成本较高；ANet 可进一步发挥已有机器接入、原生编码终端共存、实时远程沟通优势。
- **值得借鉴**：团队成本中心、目标到任务的追踪、Agent 绩效与预算治理。
- 参考：[Paperclip](https://github.com/paperclipai/paperclip) · [Runtime 适配器](https://docs.paperclip.ing/reference/adapters/overview/) · [密钥管理](https://docs.paperclip.ing/reference/deploy/secrets/)。

### 3. Agent Orchestrator / Vibe Kanban —— 研发交付体验对标
- **优势**：
  - 每任务独立分支、worktree、终端与开发环境。
  - 看板、Diff 审阅、PR、CI、Review 形成完整交付流程。
  - Agent Orchestrator 已具备 CI 失败自动交回对应 Agent 处理的能力。
- **相对短板**：核心工作单元围绕代码仓库与研发任务；ANet 能覆盖运维、调研、产品、运营及跨团队通用协作场景。
- **值得借鉴**：需求卡自动绑定分支、PR 与 CI，失败自动回派，手机端审阅交付物。
- 参考：[Agent Orchestrator](https://github.com/OrchestratorInc/agent-orchestrator) · [Vibe Kanban](https://github.com/BloopAI/vibe-kanban)。

### 4. OpenClaw —— 生态与个人入口对标
- **优势**：IM 渠道、插件、Skills、个人助手自动化生态丰富；支持远程设备节点与命令执行。
- **相对短板**：官方明确一个 Gateway 对应共同信任边界，互不信任的用户建议使用独立 Gateway 和凭据；ANet 的多人私有网络、节点访问授权与组织级治理有更明确的团队定位。
- 参考：[OpenClaw 安全模型](https://docs.openclaw.ai/gateway/security) · [远程节点](https://docs.openclaw.ai/nodes/node-host)。

### 5. Coder / GitHub Copilot —— 企业市场对标
- **优势**：Coder 的标准化开发环境、SSO、RBAC、模型网关与成本治理；GitHub Copilot 的仓库原生集成、云端执行和 PR 协作体验。
- **相对短板**：Coder 需要更多平台工程投入；GitHub Copilot 深度绑定 GitHub 生态与自身计费体系。ANet 可以突出存量设备接入、异构工具共存和自主部署。
- 参考：[Coder](https://coder.com/docs) · [GitHub Copilot](https://docs.github.com/en/copilot/concepts/copilot-surfaces/copilot-on-github)。

### 6. LangGraph —— 底层编排能力对标
- 优势是状态化执行、断点恢复、人工介入和复杂工作流可编程性；短板是需要自行建设节点管理、用户权限、通信和移动客户端。适合作为 ANet 未来工作流能力的技术参考。
- 参考：[LangGraph](https://docs.langchain.com/oss/python/langgraph/overview) · [LangSmith 私有部署](https://docs.langchain.com/langsmith/self-hosted)。

---

## 四、ANet 的差异化机会

| 差异化方向 | 用户实际价值 |
| --- | --- |
| **已有机器组成私有协作网络** | 办公电脑、个人电脑、Linux 服务器和云机器共同工作 |
| **人与 Agent 统一协作** | 人可以派任务、接管、审批，Agent 可以跨节点委派和回复 |
| **异构 Runtime 原生共存** | 保留原生 CLI、登录态、订阅额度与已有工程环境 |
| **通信与任务闭环统一** | 聊天、需求卡、执行进度、交付回执、文件在同一网络流转 |
| **个人到企业平滑扩展** | 从本地单机起步，逐步扩展到多机、团队和企业自托管 |
| **跨 Hub 协作潜力** | 不同组织保留自己的控制面，通过授权开放部分节点协作 |

其中，多工具支持、手机远控和订阅复用已经有强竞品覆盖。**最值得建设的长期壁垒，是跨机器、跨账号、跨成员、跨 Runtime 的可信任务交付体系。**

---

## 五、建议补齐优先级

| 优先级 | 建议 | 主要对标 |
| --- | --- | --- |
| P0 | 扫码接入、一键安装、Runtime 自动发现与故障诊断 | Happier |
| P0 | 统一执行回执，区分已接收、执行中、已验证、失败及可安全重试 | Paperclip、Agent Orchestrator |
| P0 | 需求卡自动关联 worktree、PR、CI、Review，失败自动回派 | Agent Orchestrator |
| P0 | 移动端统一待办、审批、异常通知、远程接管 | Happier、Happy |
| P1 | 个人订阅额度、API 花费、团队预算与超限暂停 | Happier、Paperclip |
| P1 | 企业 SSO、细粒度授权、密钥轮换、审计导出与策略管理 | Coder |
| P1 | 跨 Hub 授权协作，完善身份、权限、撤销与来源标识 | ANet 自身差异化 |
| P2 | 可视化 DAG、失败恢复、人工审批节点、工作流模板 | LangGraph |
| P2 | IM 渠道与第三方工具生态 | OpenClaw |

---

## 六、产品定位建议

- **个人版**：一部手机，管理你所有电脑上的 AI 编程助手。
- **团队版**：让每位成员和每个 AI Agent，在同一个私有网络中协同交付。
- **企业版**：用企业自己的机器、模型和权限体系，建设可管理、可审计的 AI 数字团队。

建议持续重点跟踪 **Happier 的用户体验、Paperclip 的组织治理、Agent Orchestrator 的研发交付闭环**，把三者的核心价值整合进 ANet 的跨机器私有协作网络。

> **调研边界说明**：本轮依据官方公开文档及 ANet 仓库源码进行对照，未进行竞品实机压测；订阅复用仍受各厂商账号授权和套餐条款约束，私有部署也不自动意味着模型推理数据完全离网。
