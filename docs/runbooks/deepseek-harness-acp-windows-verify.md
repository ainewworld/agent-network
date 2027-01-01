# DeepSeek Harness ACP 本地验证 SOP（Windows 11 `cmd.exe` · 源码编译版）

本手册用于在 **Windows 11 `cmd.exe`（命令提示符）** 下，基于本地源码编译运行的 `deepseek-harness`（`<DSH_DIR>\apps\cli\lib\bin.js`）与 `agent-network`（分支 `feat/deepseek-harness-acp-runtime`），完成本地隔离 Hub 启动、`deepseek-harness-acp`（短别名 `dsh` / `dsh-acp`）节点创建与端到端回归验证。

## 适用前提

- 已拉取 `agent-network`（切到 `feat/deepseek-harness-acp-runtime` 分支）与 `deepseek-harness` 源码仓库。
- 本机已安装 `Node.js`、`Bun` 与 `pnpm`（若 `deepseek-harness` 尚未编译）。
- 已配置 DeepSeek 模型凭据：`DEEPSEEK_API_KEY` 环境变量，或 `%USERPROFILE%\.dsh\.credentials.yaml`（可通过 `DSH_HOME` 覆写）。
- 所有多步命令均采用纯 `cmd.exe` 语法（不依赖 PowerShell），通过 `node` 读写 UTF-8 文件并精确记录后台子进程 PID，便于 `taskkill /T /F` 清理整棵进程树。

### 验证状态（2027-01-01 · #81 · 原生 Windows `cmd.exe` 实机冒烟）

| 冒烟项 | 结果 | 关键证据 |
| --- | --- | --- |
| 单元测试基线（`runtime-installer` / `user-error` / `rename-overwrite`） | ✅ 58 + 16 + 6 | 原生 Windows 下跑绿；夹具已改为宿主感知（`.cmd` 假 CLI、`;` 分隔 PATH、`.bin` 布局的 `node_modules\.bin\dsh.cmd` → `lib\bin.js`） |
| 源码编译版 `DSH_BIN` 直通自检 | ✅ | `dsh --patch %USERPROFILE%\.dsh\invoice-llm.patch.yml` 回复「已连接」；patch 只含 `apiKeyEnv: OPENAI_API_KEY` 引用，不含明文 Key |
| PR 1 隔离安装器（`@deepseek-ai/dsh` → `%TEMP%\anet-win-dsh-home`） | ✅ `ready` | 零 shell `node.exe npm-cli.js`、`node.exe lib/bin.js --version` 校验、`renameOverExistingSync` 原子切换 |
| 本地 Hub + `host_supervisor` daemon + 节点 | ✅ | `installable_runtimes: ["dsh"]`（不含 `codex`）；任务 A「请只回复已连接。」6.2s 回复并写回 `session`；任务 B 只读列目录，次轮 `warm=hit`；`anet node stop` 后 node.exe 进程数回到基线（零孤儿） |

已据此把 `deepseek-harness-acp` 从 `WINDOWS_ACP_OPT_IN_RUNTIMES` 移入 `WINDOWS_DEFAULT_RUNTIMES`（`antigravity-acp` 仍为 opt-in）。

实测注意点（照本 SOP 时会碰到）：

- `DSH_BIN` 现在会被 daemon 继承给子进程并参与 readiness / 建节点门禁的 CLI 查找，无需再把 `bin.js` 塞进 PATH。
- daemon **不会**把自己的 API Key 转发给它创建的节点；若凭据只在 daemon 进程环境里，`runtime_readiness["deepseek-harness-acp"]` 会如实报 `not_logged_in`（`cli: found`）。密钥请走 Hub 密钥金库 `env_refs`，或对直接 `anet node start` 的节点在 `config.json` 用 `"env": {"OPENAI_API_KEY": {"_envRef": "<变量名>"}}` 引用节点进程环境。
- daemon 建节点链路（`anet node create` / 向导）的 flag 白名单目前不含 `dshPatch`（也只接受 Hub 下发的密钥）；需要 `--patch` 时按本 SOP 直接启动节点并编辑 `config.json`。
- `deepseek-harness` 0.4.1-alpha.2 的 CLI **没有 `--model` 选项**，模型经 `agent-default-model` 插件（patch 覆盖）或 ACP `session/set_config_option` 设置。

---

## Step 0：切 UTF-8、拉取补丁、绑定源码编译的 `DSH_BIN` 并检查前置

```cmd
chcp 65001 >nul

:: 按本机实际路径修改这两个目录
set "REPO_DIR=D:\code\agent-network"
set "DSH_DIR=D:\code\deepseek-harness"

:: 1. 在 agent-network 拉取最新分支代码
cd /d "%REPO_DIR%"
git pull --ff-only origin feat/deepseek-harness-acp-runtime || exit /b 1

:: 2. 定位 deepseek-harness 编译产物（若未编译则先编译）
set "DSH_BIN_JS=%DSH_DIR%\apps\cli\lib\bin.js"
if not exist "%DSH_BIN_JS%" (
  echo 未找到 %DSH_BIN_JS%，开始构建 deepseek-harness...
  pushd "%DSH_DIR%"
  call pnpm install && call pnpm run build || exit /b 1
  popd
)
if not exist "%DSH_BIN_JS%" (echo 缺少 %DSH_BIN_JS% & exit /b 1)

:: 3. 导出 DSH_BIN 并校验源码编译版 dsh 可用
set "DSH_BIN=%DSH_BIN_JS%"
node -v || exit /b 1
bun -v || exit /b 1
node "%DSH_BIN%" --version || exit /b 1
node "%DSH_BIN%" --profile acp --help || exit /b 1

:: 4. 备份真实 USERPROFILE 与 DSH_HOME，并检查模型凭据
set "REAL_USERPROFILE=%USERPROFILE%"
if defined DSH_HOME (
  set "REAL_DSH_HOME=%DSH_HOME%"
) else (
  set "REAL_DSH_HOME=%REAL_USERPROFILE%\.dsh"
)
if not defined DEEPSEEK_API_KEY if not exist "%REAL_DSH_HOME%\.credentials.yaml" (
  echo 缺少 DEEPSEEK_API_KEY 环境变量且未找到 %REAL_DSH_HOME%\.credentials.yaml
  exit /b 1
)
echo Step 0 通过 (DSH_BIN=%DSH_BIN%, DSH_HOME=%REAL_DSH_HOME%)
```

---

## Step 1：安装依赖并构建本地 `agent-node` 与 `agent-network`

```cmd
pushd "%REPO_DIR%\server"        && bun install && popd || exit /b 1
pushd "%REPO_DIR%\agent-node"    && call npm install && call npm run build && popd || exit /b 1
pushd "%REPO_DIR%\agent-network" && call npm install && call npm run build && popd || exit /b 1

if not exist "%REPO_DIR%\agent-node\dist\cli.js"                  (echo 缺少 agent-node\dist\cli.js & exit /b 1)
if not exist "%REPO_DIR%\agent-node\dist\upload-file-mcp-stdio.js" (echo 缺少 upload-file-mcp-stdio.js & exit /b 1)
if not exist "%REPO_DIR%\agent-network\dist\bin\anet.cjs"         (echo 缺少 anet.cjs & exit /b 1)
echo Step 1 本地构建完成
```

---

## Step 2：运行单元测试与类型检查（门禁）

```cmd
cd /d "%REPO_DIR%"
bun test ^
  agent-node/src/runtime/deepseek-harness-acp/deepseek-harness-acp.test.ts ^
  agent-node/src/runtime/runtime-set-parity.test.ts ^
  agent-node/src/runtime/acp-runner/ ^
  agent-node/src/runtime/grok-build-acp/ ^
  agent-node/src/runtime/antigravity-acp/ ^
  agent-node/src/runtime/runtime-readiness.test.ts ^
  agent-node/src/runtime/config-apply.test.ts ^
  agent-node/src/runtime/node-skills.test.ts ^
  agent-network/src/normalize-runtime.test.ts ^
  agent-network/src/windows-runtime.test.ts ^
  server/src/create-node-validate.test.ts ^
  server/src/runtime-label.test.ts || exit /b 1

pushd "%REPO_DIR%\agent-node"    && call npx tsc --noEmit  && popd || exit /b 1
pushd "%REPO_DIR%\agent-network" && call npm run typecheck && popd || exit /b 1
echo Step 2 单元测试与类型检查全绿
```

---

## Step 3：启动本地隔离 Hub（端口 `19200`）并注册管理员

```cmd
set "VERIFY_DIR=%TEMP%\anet-dsh-verify"
set "HUB_PORT=19200"
set "HUB_URL=http://127.0.0.1:%HUB_PORT%"

if exist "%VERIFY_DIR%" rmdir /s /q "%VERIFY_DIR%"
mkdir "%VERIFY_DIR%\home"
mkdir "%VERIFY_DIR%\project"

:: 1. 后台启动本地 Hub（通过 node spawn 精确记录 PID 到 hub.pid，日志写入 hub.log）
set "COMMHUB_SERVER=1"
set "PORT=%HUB_PORT%"
set "COMMHUB_DB=%VERIFY_DIR%\commhub.db"

node -e "const fs=require('fs'),{spawn}=require('child_process');const out=fs.openSync(process.env.VERIFY_DIR+'\\hub.log','a');const p=spawn('bun',['run',process.env.REPO_DIR+'\\server\\src\\index.ts'],{cwd:process.env.REPO_DIR,detached:true,stdio:['ignore',out,out]});fs.writeFileSync(process.env.VERIFY_DIR+'\\hub.pid',String(p.pid));p.unref();console.log('Hub PID:',p.pid);"

:: 2. 等待 /health 就绪
node -e "(async()=>{for(let i=0;i<30;i++){try{const r=await fetch(process.env.HUB_URL+'/health');const j=await r.json();if(j.ok){console.log('Local Hub ready:',process.env.HUB_URL);return;}}catch{}await new Promise(r=>setTimeout(r,500));}console.error('Hub 启动超时');process.exit(1);})();" || exit /b 1

:: 3. 首次注册管理员账号，并将 USER_TOKEN / NETWORK_ID 写入临时 auth.cmd 加载到当前会话
node -e "(async()=>{const fs=require('fs');const r=await fetch(process.env.HUB_URL+'/api/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'verify-admin',password:'VerifyPass123!',display_name:'Verify Admin'})});const j=await r.json();if(!j.token){console.error('注册失败:',j);process.exit(1);}const nid=j.network_id||(j.network&&j.network.id)||'';fs.writeFileSync(process.env.VERIFY_DIR+'\\auth.cmd','set \x22USER_TOKEN='+j.token+'\x22\r\nset \x22NETWORK_ID='+nid+'\x22\r\n','utf8');console.log('Admin registered, network_id='+nid);})();" || exit /b 1

call "%VERIFY_DIR%\auth.cmd"
```

---

## Step 4：用本地 `anet` + 源码编译 `DSH_BIN` 创建并启动 `dsh-test` 节点

```cmd
set "ANET_CJS=%REPO_DIR%\agent-network\dist\bin\anet.cjs"
set "PROJ_DIR=%VERIFY_DIR%\project"
set "ISO_HOME=%VERIFY_DIR%\home"

:: 1. 写入 UTF-8 格式的 AGENTS.md 规则与 DSH 技能文件
node -e "const fs=require('fs'),p=require('path');fs.writeFileSync(p.join(process.env.PROJ_DIR,'AGENTS.md'),'# Local Verify Rule\n当被问及\x22校验标签\x22时，必须在回复中包含固定标记 [VERIFY_RULE_OK]。\n','utf8');const sd=p.join(process.env.PROJ_DIR,'.dsh','skills','verify-skill');fs.mkdirSync(sd,{recursive:true});fs.writeFileSync(p.join(sd,'SKILL.md'),'---\nname: verify-skill\ndescription: Local DSH ACP verification skill\n---\nTest skill content.\n','utf8');"

:: 2. 隔离 USERPROFILE/HOME（不污染真实 ~/.anet），保留真实 DSH_HOME 与 DSH_BIN
set "USERPROFILE=%ISO_HOME%"
set "HOME=%ISO_HOME%"
set "DSH_HOME=%REAL_DSH_HOME%"
set "DSH_BIN=%DSH_BIN_JS%"
:: #81（2027-01-01）起 deepseek-harness-acp 在原生 Windows 默认放行，不再需要 ANET_ALLOW_ACP_WINDOWS=1
:: （该开关现在只影响 antigravity-acp；保留一行是为了在旧版 agent-node 上也能照跑本 SOP）。
set "ANET_ALLOW_ACP_WINDOWS=1"
set "ANET_CONFIG_UPDATE_CAPABLE=1"
set "LOG_LEVEL=debug"

cd /d "%PROJ_DIR%"

:: 3. 登录本地 Hub、验证 doctor 识别到源码编译的 DSH_BIN、创建节点
node "%ANET_CJS%" login --hub "%HUB_URL%" --username verify-admin --password "VerifyPass123!" || exit /b 1
node "%ANET_CJS%" doctor | findstr /I "DeepSeek Harness"
node "%ANET_CJS%" node create dsh-test --runtime dsh || exit /b 1

findstr /C:"\"runtime\": \"deepseek-harness-acp\"" "%PROJ_DIR%\.anet\nodes\dsh-test\config.json" || exit /b 1

:: 4. 后台启动 dsh-test 节点并记录 PID
node -e "const fs=require('fs'),{spawn}=require('child_process');const out=fs.openSync(process.env.VERIFY_DIR+'\\node.log','a');const p=spawn(process.execPath,[process.env.ANET_CJS,'node','start','dsh-test'],{cwd:process.env.PROJ_DIR,detached:true,stdio:['ignore',out,out]});fs.writeFileSync(process.env.VERIFY_DIR+'\\node.pid',String(p.pid));p.unref();console.log('Node PID:',p.pid);"

timeout /t 5 /nobreak >nul
findstr /I /C:"agent-node" /C:"deepseek-harness" "%VERIFY_DIR%\node.log"
```

---

## Step 5：执行 6 项端到端验收

### 5.1 将以下脚本保存为 `%VERIFY_DIR%\run-e2e.mjs`（UTF-8）

```javascript
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const { createHubClient } = await import(
  pathToFileURL(
    join(process.env.REPO_DIR, "integrations", "dsh-anet", "src", "hub-client.mjs"),
  ).href
);

const hub = createHubClient({
  hub: process.env.HUB_URL,
  token: process.env.USER_TOKEN,
  networkId: process.env.NETWORK_ID || undefined,
});

async function waitNodeOnline(alias, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const status = await hub.call("get_all_status", {});
    const rows = Array.isArray(status) ? status : (status.sessions ?? status.agents ?? []);
    const node = rows.find((r) => r.alias === alias && r.status !== "offline");
    if (node) return node;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("Node " + alias + " did not come online");
}

async function sendAndWait(alias, task, timeoutMs = 180_000) {
  const sent = await hub.call("send_task", { alias, task, priority: "normal" });
  const taskId = sent.task_id ?? sent.message_id;
  if (!taskId) throw new Error("send_task missing id: " + JSON.stringify(sent));
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const info = await hub.call("get_task", { task_id: taskId });
    const t = info.task ?? info;
    if (t.status === "replied" || t.status === "completed") {
      return { taskId, status: t.status, reply: t.reply ?? t.result ?? "" };
    }
    if (t.status === "failed" || t.status === "error" || t.status === "cancelled") {
      throw new Error(
        "Task " + taskId + " ended with " + t.status + ": " + (t.reply ?? t.error ?? JSON.stringify(t)),
      );
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error("Task " + taskId + " timed out");
}

const mode = process.argv[2] || "part1";

if (mode === "part1") {
  const node = await waitNodeOnline("dsh-test");
  console.log("CHECK 1 [ONLINE]:", {
    alias: node.alias,
    status: node.status,
    agent: node.agent,
    model: node.model,
  });

  const r1 = await sendAndWait("dsh-test", "请记住暗号：紫鲸-42，同时输出你的校验标签。简短回复即可。");
  console.log("CHECK 2 [COLD TURN + AGENTS.md]:", r1.reply);
  if (!r1.reply.includes("[VERIFY_RULE_OK]")) throw new Error("AGENTS.md rule marker missing!");

  const r2 = await sendAndWait("dsh-test", "刚才让你记住的暗号是什么？只答暗号本身。");
  console.log("CHECK 3 [WARM HIT + MEMORY]:", r2.reply);
  if (!r2.reply.includes("紫鲸-42")) throw new Error("Turn 2 lost memory of 紫鲸-42!");

  const r3 = await sendAndWait(
    "dsh-test",
    "请调用 commhub 的 get_all_status 工具查看当前在线节点，并把你看到的节点 alias 列出来。",
  );
  console.log("CHECK 4 [COMMHUB MCP TOOL]:", r3.reply);
  if (!r3.reply.includes("dsh-test")) throw new Error("MCP get_all_status did not return dsh-test!");

  const rulesRes = await hub.call("read_node_rules_file", { alias: "dsh-test" });
  console.log("CHECK 5a [RULES READ]:", String(rulesRes.content ?? JSON.stringify(rulesRes)).slice(0, 120));
  const skillsRes = await hub.call("list_node_skills", { alias: "dsh-test" });
  console.log("CHECK 5b [SKILLS LIST]:", JSON.stringify(skillsRes));
  if (!JSON.stringify(skillsRes).includes("verify-skill")) throw new Error("verify-skill not discovered!");

  console.log("PART 1 ALL PASSED");
} else if (mode === "part2-resume") {
  await waitNodeOnline("dsh-test");
  const r4 = await sendAndWait("dsh-test", "重启后验证：之前让你记住的暗号是什么？只答暗号本身。");
  console.log("CHECK 6 [COLD SESSION/RESUME AFTER RESTART]:", r4.reply);
  if (!r4.reply.includes("紫鲸-42")) throw new Error("session/resume did not preserve 紫鲸-42!");
  console.log("PART 2 (SESSION/RESUME) PASSED");
}
```

### 5.2 运行 Part 1、检查热会话并验证跨重启 `session/resume`

```cmd
:: 1. 跑 Part 1（上线 / AGENTS.md / 热保活 / CommHub MCP / 规则与技能）
bun run "%VERIFY_DIR%\run-e2e.mjs" part1 || exit /b 1

:: 2. 验证日志命中热会话
findstr /C:"warm=hit" "%VERIFY_DIR%\node.log" && echo Confirmed warm session hit

:: 3. 杀掉 dsh-test 节点进程树并重启，验证跨进程 session/resume
set /p NODE_PID=<"%VERIFY_DIR%\node.pid"
taskkill /PID %NODE_PID% /T /F >nul 2>&1
timeout /t 2 /nobreak >nul

node -e "const fs=require('fs'),{spawn}=require('child_process');const out=fs.openSync(process.env.VERIFY_DIR+'\\node2.log','a');const p=spawn(process.execPath,[process.env.ANET_CJS,'node','start','dsh-test'],{cwd:process.env.PROJ_DIR,detached:true,stdio:['ignore',out,out]});fs.writeFileSync(process.env.VERIFY_DIR+'\\node.pid',String(p.pid));p.unref();console.log('Node2 PID:',p.pid);"

:: 4. 跑 Part 2（跨重启续会话）
bun run "%VERIFY_DIR%\run-e2e.mjs" part2-resume || exit /b 1
```

---

## Step 6：清理测试进程树、删除临时鉴权文件并恢复环境变量

```cmd
if exist "%VERIFY_DIR%\node.pid" (
  set /p NODE_PID=<"%VERIFY_DIR%\node.pid"
  taskkill /PID %NODE_PID% /T /F >nul 2>&1
)
if exist "%VERIFY_DIR%\hub.pid" (
  set /p HUB_PID=<"%VERIFY_DIR%\hub.pid"
  taskkill /PID %HUB_PID% /T /F >nul 2>&1
)
if exist "%VERIFY_DIR%\auth.cmd" del /f /q "%VERIFY_DIR%\auth.cmd"

:: 恢复当前 cmd 会话的 USERPROFILE / HOME
set "USERPROFILE=%REAL_USERPROFILE%"
set "HOME=%REAL_USERPROFILE%"
echo 清理完成
```

## 排障日志查看

若任一步失败，可用以下命令查看 `%VERIFY_DIR%\node.log`、`node2.log` 或 `hub.log` 末尾 80 行（提交反馈前请脱敏凭据信息）：

```cmd
node -e "console.log(require('fs').readFileSync(process.env.TEMP+'\\anet-dsh-verify\\node.log','utf8').split(/\r?\n/).slice(-80).join('\n'))"
```
