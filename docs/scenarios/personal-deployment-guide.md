# Agent Network（ANet）个人使用部署与上手指南（单机 & 多机 · Windows / Linux 分平台版）

> **文档定位**：承接 [personal-and-enterprise-value.md](./personal-and-enterprise-value.md)，站在个人用户视角，按 **「单机 / 多机」×「Windows / Linux」** 拆分，从零到一给出可直接照做的部署、接入与验收步骤。
> **关联阅读**：[个人「3 分钟零配置单机速通」现状与落地路径](./personal-3min-quickstart-assessment.md) · [节点可用 Agent 优缺点与控制方式对比](./agent-runtimes-and-anet-tradeoffs.md) · [竞品调研与差异化建议](./competitive-landscape-and-positioning.md) · [未来发展方向与演进路线](./future-roadmap-and-evolution.md)

---

## 一、先选你的场景与操作系统

| 场景 | 操作系统 | 推荐路线 | 跳转章节 |
| --- | --- | --- | --- |
| **场景一：个人单机** | **Windows 10 / 11** | 优先桌面客户端（内置 Hub、零命令行）；需跑 `codex-cli` 共存等走 PowerShell CLI | [2.1 单机 Windows](#21-单机-windows-10--11从-0-到-1) |
| **场景一：个人单机** | **Linux** | 命令行 CLI + Web Dashboard（全 Runtime 与 tmux 人机共存最完整） | [2.2 单机 Linux](#22-单机-linux从-0-到-1) |
| **场景二：个人多机** | **混合（Linux + Windows + 手机）** | 1 个中心 Hub + 各执行机分别按 Linux / Windows 步骤接入 + 客户端统一登录 | [三、场景二：个人多机使用](#三场景二个人多机使用从-0-到-1) |

> **核心原则**：ANet 的基本链路是 **客户端（人发任务） → Hub（转发与保存会话） → 节点（在项目目录调用 AI 干活）**。
> - **单机**：三者都在同一台电脑上，无需云服务器与域名。
> - **多机**：**整张网只部署 1 个中心 Hub**，所有 Linux/Windows 执行机与手机客户端全部连向这同一个 Hub。

### 附：Windows vs Linux 本机 Runtime 支持差异（建节点前必看）

> 说明：在 **Windows 客户端或手机** 上可以无限制地**远程指挥 Linux 节点**；下表约束仅针对**运行节点本身的那台机器**。

| Runtime | Linux 本机 | 原生 Windows 10 / 11 本机 |
| --- | --- | --- |
| `claude-agent-sdk` | ✅ 完整支持（CLI / daemon） | ✅ 支持（桌面端与独立 CLI / daemon 默认可用） |
| `claude-code-cli` | ✅ 完整支持 | ⚠️ 建议在 WSL / Linux 使用 |
| `codex-sdk`（无头） | ✅ 完整支持 | ❌ 不支持原生 Windows（需用 WSL 或 Linux） |
| `codex-app-server` / `codex-cli`（人机共存） | ✅ 支持（tmux 共存） | ✅ 支持（通过预览通道 PowerShell CLI 选 `codex-cli` 共存） |
| `opencode-cli` | ✅ 支持（V1 / V2） | ⚠️ 仅允许连接本机已运行的 V2 共享服务 |
| `antigravity-acp` | ✅ 支持 | ⚠️ 需显式启用 `ANET_ALLOW_ACP_WINDOWS=1`（实验开关） |
| `deepseek-harness-acp`（`dsh`） | ✅ 支持 | ✅ 默认支持（#81：已在原生 Windows `cmd.exe` 实机冒烟通过：源码编译版 `DSH_BIN` 首轮回复、次轮热会话、只读工具调用、停机零孤儿进程）；本机 Daemon 支持隔离自动安装 `@deepseek-ai/dsh`（`installable_runtimes` 含 `dsh`，不含 `codex`） |

---

## 二、场景一：个人单机使用（从 0 到 1）

### 前置准备（单机通用）
至少准备好一种 AI 能力：
- **复用已有订阅**：在本机完成对应 CLI 登录（如 `claude auth login` 或 `codex login`）；
- **使用 API Key / 本地模型**：准备好兼容接口的 Base URL、模型 ID 与 API Key（或本地 Ollama / vLLM 地址）。

---

### 2.1 单机 Windows 10 / 11（从 0 到 1）

Windows 单机有两条路线：
- **路线 A（桌面客户端，零命令行）**：最省心，适合直接用 `claude-agent-sdk` 或体验完整流程；
- **路线 B（PowerShell 独立 CLI）**：适合需要跑 `codex-cli` 共存、或习惯命令行掌控本地 Hub 的用户。

#### 路线 A：Windows 桌面客户端（内置 Hub · 推荐）

1. **Step 1 · 下载并安装客户端**
   - 前往官方下载页（`https://www.anet.sh/download`），下载并安装 Windows 桌面客户端。
2. **Step 2 · 创建本地工作区（自动启动内置 Hub）**
   - 首次打开客户端，点击 **「创建本地工作区」**。
   - 应用会自动拉起内置 Hub 并检测/准备本机服务（daemon），无需安装 Linux、配端口或买域名。
3. **Step 3 · 确认本机服务与工具就绪**
   - 在左侧栏打开 **「服务器」** 页面，确认 **本机** 显示为 **在线**。
   - 点击 **「重新扫描」**，确认 `claude-agent-sdk` 等工具显示为 **已就绪**（如提示缺组件，按页面指引补装后再扫描）。
4. **Step 4 · 创建第一个本地节点**
   - 回到 **Agent 列表**，点击右上角 **「＋」**。
   - 依次选择：
     - **运行机器**：本机
     - **运行工具（Runtime）**：`claude-agent-sdk`（按向导填写模型供应商与 API Key）
     - **项目目录**：选择要处理的本地文件夹（例如 `D:\code\my-project`）
   - 填写节点名（例如 `win-dev`），点击 **「创建节点」**，等待节点状态变为 **在线**。
5. **Step 5 · 发消息验收**
   - 打开 `win-dev` 对话框，先发：
     ```text
     请只回复「已连接」。
     ```
   - 再发一条只读项目任务验证本地文件读取：
     ```text
     请在当前项目里找出测试入口，列出文件路径和一条测试命令。只读文件，不运行测试，也不要改代码。
     ```
   - 核对文件路径准确且刷新页面对话仍在，即完成单机 Windows 桌面端部署。

##### 补充说明：Agent 是否自动下载 & Hub 已保存的 Key 如何自动应用

很多用户希望在 Step 2 启动内置 Hub 后，直接把已有模型 Key 存进 Hub，然后建节点时自动下载所需 Agent 并套用该 Key。当前实际边界如下：

- **1. 哪些 Agent 无需手装 / 可自动下载，哪些仍需提前安装？**
  - **`claude-agent-sdk`（✅ 开箱自带，无需另下）**：随桌面端内置的 `agent-node` 一起打包，创建本地工作区后即可直接建节点。
  - **`codex`（⚠️ 后端已有白名单隔离安装器）**：Daemon 支持在受控白名单下自动安装 `@openai/codex` 到隔离目录（`<home>/.anet-tools/codex-cli`），但原生 Windows 下仍需遵循 `codex-cli` 共存模式（不支持无头 `codex-sdk`）。
  - **`dsh`（`deepseek-harness-acp`）**（✅ 原生 Windows 默认放行，#81）：本机 Daemon（`host_supervisor`）默认宣告 `installable_runtimes: ["dsh"]`，可经向导 / HTTP 控制面一键把 `@deepseek-ai/dsh` 隔离安装到 `<home>/.anet-tools/dsh-cli`（零 shell：`node.exe npm-cli.js install --prefix …`，校验走 `node.exe lib/bin.js --version`，原子切换，不污染全局 npm 与 PATH）。也可直接用源码编译版：在 daemon / 节点所在环境设置 `DSH_BIN=<DSH_DIR>\apps\cli\lib\bin.js`，daemon 自检、建节点门禁与节点拉起都按它判定（无需再设 `ANET_ALLOW_ACP_WINDOWS`）。注意：daemon **不会**把自己的 API Key 转发给它创建的节点（readiness 会如实报 `not_logged_in`），密钥请走 Hub 密钥金库 `env_refs`，或在节点 `config.json` 用 `"env": {"OPENAI_API_KEY": {"_envRef": "<环境变量名>"}}` 从节点进程环境间接引用。
  - **其他外部 CLI**（如 `antigravity-acp`，❌ 暂不支持客户端自动下载）：需用户先在本机安装好 CLI；`antigravity-acp` 在原生 Windows 仍需显式开启实验开关 `ANET_ALLOW_ACP_WINDOWS=1`（见路线 B / 独立联调 SOP）。
- **2. 已保存在 Hub 的 Key 能否自动应用到新建节点？**
  - **✅ 支持自动注入的 2 种方式**：
    1. **Hub 密钥金库（Key Vault → `env_refs`）**：先把 Key（如 `ANTHROPIC_API_KEY`、`DEEPSEEK_API_KEY`）加密存入 Hub 密钥金库，创建节点时勾选引用对应 `env_refs`，Hub 会在创建阶段下发到该节点私有 `secrets.env`，启动自动生效；
    2. **本机 Daemon 默认密钥（Scoped Secrets）**：在客户端为本机 Daemon 配置一次默认环境变量密钥，此后由该 Daemon 创建的所有新子节点都会自动继承（无需每个节点重复填，也支持运行中热更新）。
  - **⚠️ Hub Provider（供应商管理）的当前边界**：在客户端「供应商管理」保存的 Provider（含 Base URL + 协议 + 模型 + 加密 Key）目前不会自动下发到所有 Runtime，需显式执行绑定到 Daemon，且首批自动下发适配器主要面向 **Codex TUI** 与 **OpenCode V2**；对 `claude-agent-sdk` 或 `dsh`，建议直接用上面的 **Hub 密钥金库（`env_refs`）** 或 **Daemon 默认密钥继承** 实现建节点自动应用。

---

#### 路线 B：Windows PowerShell 独立 CLI（支持 `codex-cli` 共存 / 自主控 Hub）

> 提示：若 PowerShell 拦截 `.ps1` 脚本，以下命令统一使用 `npm.cmd`、`anet.cmd`、`codex.cmd`。

1. **Step 1 · 安装 Node.js ≥ 22.13、Bun 与预览通道 CLI**
   打开 **PowerShell**：
   ```powershell
   node --version
   # 若未安装或版本低于 22.13，执行下面一行后重开 PowerShell：
   # winget install OpenJS.NodeJS.LTS

   npm.cmd install -g bun @sleep2agi/agent-network@preview
   anet.cmd pair
   ```
   复制 `anet.cmd pair` 输出的配套 `@sleep2agi/agent-node` 精确安装命令并执行，最后核对版本：
   ```powershell
   bun --version
   anet.cmd -v
   ```
   *(若准备接入 Codex 共存，再安装并登录 Codex：`npm.cmd install -g @openai/codex` 后执行 `codex.cmd login`。)*

2. **Step 2 · 启动本地 Hub（PowerShell 窗口 1，保持打开）**
   ```powershell
   anet.cmd hub start
   ```
   - 默认监听 `http://127.0.0.1:9200`。
   - **务必当场复制**终端只显示一次的 `admin` 随机初始密码。

3. **Step 3 · 启动 Web Dashboard 并改密（PowerShell 窗口 2，保持打开）**
   ```powershell
   anet.cmd hub dashboard --ip 127.0.0.1
   ```
   - 浏览器打开 `http://127.0.0.1:3000`，用 `admin` + 刚才的初始密码登录并按提示修改密码。

4. **Step 4 · 登录本地 CLI（PowerShell 窗口 3）**
   ```powershell
   anet.cmd login --hub http://127.0.0.1:9200 --username admin
   anet.cmd whoami
   ```

5. **Step 5 · 在项目目录创建并启动节点**
   ```powershell
   cd D:\code\my-project
   anet.cmd node create win-bot
   ```
   - 向导中按需选择 **`claude-agent-sdk`** 或 **`codex-cli`（Codex 共存 TUI）**。
   - 启动节点（保持该窗口打开）：
     ```powershell
     anet.cmd node start win-bot
     ```
   - 停止节点时，另开 PowerShell 在同项目目录运行：`anet.cmd node stop win-bot`。

6. **Step 6 · 验收**
   - 回到浏览器 `http://127.0.0.1:3000` 的 **Overview**，确认 `win-bot` 在线并发送只读验证任务；收到正确回复即部署成功。

---

### 2.2 单机 Linux（从 0 到 1）

Linux 是 ANet 全生命周期支持最完整的环境（原生支持全部无头 Runtime 与 tmux 人机共存），推荐直接用命令行 CLI + Web Dashboard。

1. **Step 1 · 准备 Node.js ≥ 22.13、Bun ≥ 1.2 并安装 ANet**
   ```bash
   node --version
   # 若未安装或版本低于 22.13，建议使用 nvm 安装（避免用 sudo npm 污染系统目录）

   npm install -g bun @sleep2agi/agent-network @sleep2agi/agent-node
   bun --version
   anet -v
   ```
   *(若需最新预览功能，可改为 `npm install -g @sleep2agi/agent-network@preview` 后按 `anet pair` 输出安装配套 `agent-node`。)*

2. **Step 2 · 完成本机 AI 工具授权**
   按你打算用的 Runtime 完成其中一种授权：
   - Claude Code 订阅：`claude auth login`
   - Codex 订阅：`codex login`
   - API Key：备好对应供应商 API Key（创建节点时按向导填写）

3. **Step 3 · 启动本地 Hub（终端 1，保持打开）**
   ```bash
   anet hub start
   ```
   - 默认地址 `http://127.0.0.1:9200`。
   - **当场复制**终端只打印一次的 `admin` 随机初始密码。

4. **Step 4 · 启动 Web Dashboard 并修改密码（终端 2，保持打开）**
   ```bash
   anet hub dashboard --ip 127.0.0.1
   ```
   - **有图形界面 Linux**：直接浏览器打开 `http://127.0.0.1:3000`，用 `admin` 登录并修改初始密码。
   - **无图形界面 Linux（纯 SSH 终端）**：在你身边的电脑上做一次本地端口转发：
     ```bash
     ssh -L 3000:127.0.0.1:3000 <user>@<linux-host>
     ```
     然后在本机浏览器打开 `http://127.0.0.1:3000` 完成登录改密。

5. **Step 5 · CLI 登录本地 Hub（终端 3）**
   ```bash
   anet login --hub http://127.0.0.1:9200 --username admin
   anet whoami
   ```

6. **Step 6 · 在项目目录创建并启动节点**
   ```bash
   cd /path/to/your-project
   anet node create linux-bot
   ```
   - 按向导选 Runtime（如 `claude-code-cli`、`claude-agent-sdk`、`codex-sdk`、`codex-app-server`、`grok-build-acp`、`opencode-cli`）。
   - 启动节点：
     ```bash
     # 常规无头节点
     anet node start linux-bot

     # 若创建的是 codex-app-server 共存节点（需已安装 tmux）：
     # anet node start linux-bot --copresence
     # tmux attach -t =linux-bot
     ```
   - 终端出现 `SSE connected` 或上线提示即就绪。

7. **Step 7 · 验收与单机多节点扩展**
   - 在 Dashboard 的 **Overview** 确认 `linux-bot` 在线，发送「请只回复已连接」与只读项目任务完成验收。
   - **单机多角色协作**：在不同项目目录（或同目录）重复执行 `anet node create <另一名字>` + `anet node start <另一名字>`，即可在一台 Linux 上同时运行多个专职 Agent。
   - **长期常驻建议**：用 `tmux`、`PM2` 或 `systemd` 托管 `anet hub start` 与 `anet node start`，避免关闭终端后进程退出。

---

## 三、场景二：个人多机使用（从 0 到 1）

典型个人多机组合：
- **Linux 机器（云服务器 / 开发工作站）**：7×24h 在线，适合跑中心 Hub、运维/巡检节点及全量无头/共存编码节点；
- **Windows 机器（主力办公/开发电脑）**：作为桌面控制端，同时可按需挂载本地项目节点；
- **手机 / 平板（iOS / Android）**：外出时通过文字或语音派活与验收。

```text
  [Windows 桌面客户端 / 手机 App / 浏览器 Dashboard]
                        │  HTTPS / SSE
                        ▼
          [唯一的中心 Hub（云端或常开主机）]
             ┌──────────┴──────────┐
             ▼                     ▼
   [Linux 机器（云/工作站）]    [Windows 主力机]
   ├─ anet daemon (常驻)       ├─ 桌面端 / anet.cmd daemon
   └─ 节点: linux-ops/dev      └─ 节点: win-local
```

---

### 3.1 第一步：准备「唯一的中心 Hub」（三选一）

所有机器和手机必须连到**同一个 Hub 地址**，按条件三选一：

1. **方式 1 · 托管云 Hub（最省事，免自建服务器与域名）**
   - 登录 ANet Cloud（`https://platform.anet.sh`），一键创建私有网络，直接获得 HTTPS 地址（形如 `https://<子域>.hub.anet.sh`）。
   - 记下 Hub 地址与账号，跳至 [3.2](#32-第二步接入-linux-机器云服务器--工作站)。
2. **方式 2 · 自建 Linux 云服务器 Hub（完全自主可控）**
   - 准备一台全新公网 Linux 服务器（推荐 Ubuntu 24.04 x86_64，2 核 2 GB 起步）与一个子域名（如将 `hub.example.com` 的 A 记录指向服务器公网 IP）。
   - **防火墙安全基线**：仅放行 TCP `80`、`443`（HTTPS 证书与反代）和受控 `22`；**禁止把 `9200`、`3000` 暴露到公网**。
   - 在服务器安装 Node.js ≥ 22.13、Bun ≥ 1.2、`@sleep2agi/agent-network`、`@sleep2agi/commhub-server` 和 Caddy（将 `https://hub.example.com` 反向代理到 `127.0.0.1:9200`），用 `systemd` 或 `PM2` 设为开机自启。
   - 首次启动记下一次性 `admin` 密码并改密；浏览器访问 `https://hub.example.com/health` 返回 `{"ok":true}` 即就绪。
3. **方式 3 · 纯内网 / 局域网常开主机（不出公网）**
   - 在局域网常开 Linux 或 Windows 主机运行 `anet hub start`，确保其他机器能访问 `http://<局域网IP>:9200`（或用 Tailscale / ZeroTier 私有组网打通）。
   - 注意：HTTP 仅限完全受信任的局域网，跨公网务必使用 HTTPS。

---

### 3.2 第二步：接入 Linux 机器（云服务器 / 工作站）

对每台要加入协作网的 Linux 机器：

1. **安装 CLI 并完成本机 AI 授权**
   ```bash
   npm install -g bun @sleep2agi/agent-network @sleep2agi/agent-node
   # 按需登录本机 AI 工具，例如：claude auth login 或 codex login
   ```
2. **登录统一的中心 Hub**
   ```bash
   anet login --hub https://hub.example.com --username admin
   anet whoami
   ```
3. **选择接入方式（推荐接法 A）**
   - **接法 A：启动 `anet daemon`（强烈推荐，后续免 SSH 远程管节点）**
     ```bash
     cd /path/to/workspace-root
     anet daemon up
     ```
     确认出现 `[daemon] 已注册到 CommHub` 与 `SSE connected`，再另开终端运行 `anet daemon list` 确认 **「创建能力: 可用」**。
     *长期运行请用 `systemd` 或 `PM2` 保活 `anet daemon start`。* 此后可直接从 Windows 桌面端或手机在「服务器」页选这台 Linux 远程建/启/停节点。
   - **接法 B：直连启动单个项目节点**
     ```bash
     cd /path/to/project
     anet node create linux-ops
     anet node start linux-ops
     ```
     用 `tmux` / `PM2` / `systemd` 保持常驻。

---

### 3.3 第三步：接入 Windows 机器（主力办公 / 开发电脑）

Windows 机器在多机网络里有两种角色，可只做角色 1，也可同时做角色 1 + 角色 2：

#### 角色 1：仅把 Windows 当作控制端（最轻量、最稳定）
1. 安装并打开 Windows 桌面客户端。
2. 选择 **「使用已有 Hub 登录」**（⚠️ **切勿**点「创建本地工作区」，否则会另建一个孤立的本地 Hub）。
3. 填入统一的中心 Hub 地址（如 `https://hub.example.com`）与账号密码。
4. 登录后在 Agent 列表即可直接看到远端 Linux 节点，随时派活、语音对话或远程通过 Linux daemon 新建节点。

#### 角色 2：同时让这台 Windows 机器也作为执行机接任务
按习惯二选一：
- **接法 A（通过桌面端本机服务）**：
  - 在已登录统一 Hub 的桌面客户端中，进入 **「服务器」** 页面，确认本机已连上该 Hub 并点击 **「重新扫描」**；
  - 在 Agent 列表点 **「＋」**，选本机与 `claude-agent-sdk` 创建节点（如 `win-local`）。
- **接法 B（通过 PowerShell 独立 CLI）**：
  ```powershell
  # 1. 若尚未安装 CLI，先执行：
  npm.cmd install -g bun @sleep2agi/agent-network@preview
  anet.cmd pair
  # 按输出安装配套 agent-node

  # 2. 登录同一个中心 Hub
  anet.cmd login --hub https://hub.example.com --username admin
  anet.cmd whoami

  # 3a. 启动本机 daemon（支持远程创建 claude-agent-sdk 节点）：
  cd D:\code
  anet.cmd daemon up

  # 3b. 或在指定项目目录直接创建并启动单节点（如 claude-agent-sdk 或 codex-cli 共存）：
  cd D:\code\my-project
  anet.cmd node create win-local
  anet.cmd node start win-local
  ```
- **Windows 防断线提醒**：在系统「电源与睡眠」设置中关闭接通电源时的自动睡眠，避免锁屏/合盖断网导致本机节点离线。

---

### 3.4 第四步：接入手机客户端与多机端到端验收

1. **手机 / 平板接入**
   - 安装 iOS / Android 客户端，填写**同一个**中心 Hub 地址（HTTPS）与账号密码，选中同一个网络。
   - 确认 Agent 列表中同时出现 Linux 节点（如 `linux-ops`）和 Windows 节点（如 `win-local`）。
2. **3 项端到端验收**
   - **验证 1 · 多机独立连通**：在手机端分别给 `linux-ops` 和 `win-local` 发「请只回复已连接并报出你所在操作系统」，确认两端均正确回执，且 Windows 桌面客户端同步看到同一对话。
   - **验证 2 · 跨机协同派活**：让一个节点给另一台机器上的节点派发子任务（如让 `win-local` 协调 `linux-ops` 查询日志并汇总），验证跨机协作闭环。
   - **验证 3 · 节点清单与常驻确认**：在任意已登录终端执行 `anet node ls`（Windows 用 `anet.cmd node ls`），确认所有跨机节点状态均为在线，且云端 Hub / daemon 已配置开机自启或进程守护。

---

## 四、Windows / Linux 常见踩坑速查

| 标签 | 现象 | 常见原因 | 解决办法 |
| --- | --- | --- | --- |
| `[Windows]` | PowerShell 报脚本执行策略错误（无法加载 `npm.ps1` / `anet.ps1`） | Windows 默认限制执行未签名 `.ps1` | 改用 `npm.cmd`、`anet.cmd`、`codex.cmd`，或在 `cmd.exe` 下运行 |
| `[Windows]` | 本机建节点列表找不到 `codex-sdk` | 原生 Windows 不支持无头 `codex-sdk` | 本机改用 `claude-agent-sdk` 或预览通道的 `codex-cli` 共存；或用 Windows 客户端远程指挥 Linux 节点 |
| `[Windows]` | 合盖或离开电脑一会儿节点就离线 | Windows 自动休眠断开网络 | 调大/关闭电源睡眠时间；需要 7×24h 在线的节点放 Linux 云服务器 |
| `[Linux]` | 关掉 SSH 窗口后 Hub 或节点退出 | 前台进程随终端关闭收到 SIGHUP | 使用 `systemd`、`PM2` 或 `tmux` 托管 `anet hub start`、`anet daemon start` 与 `anet node start` |
| `[Linux]` | 无桌面服务器打不开 `http://127.0.0.1:3000` | Dashboard 仅监听本机回环地址 | 不要裸露 `3000` 到公网；通过 `ssh -L 3000:127.0.0.1:3000 user@host` 隧道访问 |
| `[通用]` | 忘记首次 `anet hub start` 的 `admin` 密码 | 新版随机生成一次性密码 | 在 Hub 所在机器执行 `anet hub admin reset-user --username admin` 重置 |
| `[通用]` | 多机时第二台电脑看不到第一台电脑的节点 | 误点「创建本地工作区」另起了 Hub，或未切到同一网络 | 改用「使用已有 Hub 登录」，核对 Hub 地址与 `network_id` 一致 |
| `[通用]` | 手机填 `http://127.0.0.1:9200` 连不上电脑 | `127.0.0.1` 在手机上指向手机自身 | 跨公网改用托管云或云服务器 HTTPS 地址；同 Wi-Fi 改填电脑局域网 IP |
| `[通用]` | 节点在线但发消息无回复或报错 | AI 工具未登录、API 额度不足或代理异常 | 在节点所在机器项目目录运行 `anet doctor`（Windows 用 `anet.cmd doctor`）并查看 `.anet/nodes/<节点名>/logs/` |
