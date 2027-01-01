import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  isAgentNodeLaunchRuntime,
} from "../../../../agent-network/src/pi-runtime-cli.js";
import {
  dshCliBinary,
  parseDshCliVersion,
  probeDshCli,
} from "../../../../agent-network/src/dsh-runtime-cli.js";
import {
  normalizeRuntime,
  normalizeRuntimeStrict,
  SUPPORTED_RUNTIME_NAMES,
} from "../../../../agent-network/src/normalize-runtime.js";
import { buildAnetArgs, RUNTIMES as SERVER_RUNTIMES } from "../../../../server/src/create-node-validate.js";
import { normalizeSessionRuntime } from "../../../../server/src/runtime-label.js";
import { runtimeBucket } from "../../goals/store.js";
import { projectAcpInheritedEnv } from "../acp-runner/child-env.js";
import { reduceGrokAcpNotification, newGrokTurnState } from "../acp-runner/events.js";
import { acpPermissionDecision, grokAcpPolicy } from "../acp-runner/permission-policy.js";
import { formatAcpUserError } from "../acp-runner/user-error.js";
import { computeApplyMode, isDeepSeekHarnessRuntime, validateLocalPatch } from "../config-apply.js";
import { _internals as daemonInternals } from "../create-node-daemon.js";
import {
  computeBootShadowedKeys,
  createHotSecretController,
  isHotSecretActivationSupported,
} from "../hot-secrets.js";
import { operateNodeSecrets } from "../node-secrets.js";
import { matchesManagedChildProcessKind } from "../managed-child-registry.js";
import { skillRootsForRuntime, teamSkillDests } from "../node-skills.js";
import { resolveReportedSessionId } from "../reported-session-id.js";
import { probeRuntimeReadiness, type ReadinessDeps } from "../runtime-readiness.js";
import {
  buildDshAcpArgv,
  checkDshReadiness,
  clearDshReadinessCache,
  createDshWarmSessionManager,
  DSH_ACP_ALLOWED_ENV_KEYS,
  dshBinary,
  extractDshModelChoices,
  normalizeDshMcpServers,
  parseDshVersion,
  resolveDshLaunchCommand,
  resolveDshModelOption,
  runDshAcpTurn,
} from "./index.js";
import { windowsRuntimeSupported } from "../../shared/windows-runtime.js";

const temps: string[] = [];

function makeTempDir(prefix = "anet-dsh-acp-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  clearDshReadinessCache();
});

afterAll(() => {
  for (const dir of temps) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const SAMPLE_CONFIG_OPTIONS = [
  {
    id: "model",
    name: "Model",
    category: "model",
    type: "select",
    currentValue: JSON.stringify(["deepseek-official", "deepseek-v4-flash"]),
    options: [
      {
        group: "deepseek-official",
        name: "DeepSeek Official",
        options: [
          { value: JSON.stringify(["deepseek-official", "deepseek-v4-flash"]), name: "DeepSeek V4 Flash" },
          { value: JSON.stringify(["deepseek-official", "deepseek-v4-pro"]), name: "DeepSeek V4 Pro" },
        ],
      },
      {
        group: "openai",
        name: "OpenAI",
        options: [
          { value: JSON.stringify(["openai", "gpt-5"]), name: "GPT-5" },
          { value: JSON.stringify(["openai", "shared-model"]), name: "Shared Model" },
        ],
      },
      {
        group: "anthropic",
        name: "Anthropic",
        options: [
          { value: JSON.stringify(["anthropic", "shared-model"]), name: "Shared Model" },
        ],
      },
    ],
  },
  {
    id: "reasoning_effort",
    name: "Reasoning effort",
    category: "thought_level",
    type: "select",
    currentValue: "medium",
    options: [
      { value: "low", name: "Low" },
      { value: "medium", name: "Medium" },
      { value: "high", name: "High" },
    ],
  },
];

describe("deepseek-harness-acp model-option resolver", () => {
  test("extracts grouped choices and resolves opaque, canonical, and bare model ids", () => {
    const extracted = extractDshModelChoices(SAMPLE_CONFIG_OPTIONS);
    expect(extracted.currentCanonical).toBe("deepseek-official/deepseek-v4-flash");
    expect(extracted.choices.length).toBe(5);

    const byOpaque = resolveDshModelOption(SAMPLE_CONFIG_OPTIONS, JSON.stringify(["deepseek-official", "deepseek-v4-pro"]));
    expect("value" in byOpaque && byOpaque.canonicalModel).toBe("deepseek-official/deepseek-v4-pro");

    const byCanonical = resolveDshModelOption(SAMPLE_CONFIG_OPTIONS, "openai/gpt-5");
    expect("value" in byCanonical && byCanonical.value).toBe(JSON.stringify(["openai", "gpt-5"]));

    const byBare = resolveDshModelOption(SAMPLE_CONFIG_OPTIONS, "deepseek-v4-pro");
    expect("value" in byBare && byBare.canonicalModel).toBe("deepseek-official/deepseek-v4-pro");

    const ambiguous = resolveDshModelOption(SAMPLE_CONFIG_OPTIONS, "shared-model");
    expect("error" in ambiguous && ambiguous.error).toContain("multiple providers");

    const unknown = resolveDshModelOption(SAMPLE_CONFIG_OPTIONS, "nonexistent-model");
    expect("error" in unknown && unknown.error).toContain("not in the advertised DeepSeek Harness catalog");
  });
});

describe("deepseek-harness-acp helpers & readiness", () => {
  test("builds argv with --profile acp and optional --patch overlays", () => {
    expect(buildDshAcpArgv()).toEqual(["--profile", "acp"]);
    expect(buildDshAcpArgv(["/tmp/a.yml", "  ", "/tmp/b.yml"])).toEqual([
      "--profile",
      "acp",
      "--patch",
      "/tmp/a.yml",
      "--patch",
      "/tmp/b.yml",
    ]);
  });

  test("normalizes stdio MCP commands to absolute paths and drops unresolvable relative ones", () => {
    const warnings: string[] = [];
    const normalized = normalizeDshMcpServers(
      [
        { type: "http", name: "commhub", url: "http://127.0.0.1:9200/mcp", headers: [] },
        { name: "commhub_upload", command: "bun", args: ["/tmp/upload.ts"], env: [] },
        { name: "missing_stdio", command: "definitely-not-installed-bin", args: [], env: [] },
      ],
      {
        resolveCmd: (cmd) => (cmd === "bun" ? "/usr/local/bin/bun" : null),
        warn: (msg) => warnings.push(msg),
      },
    );
    expect(normalized).toEqual([
      { type: "http", name: "commhub", url: "http://127.0.0.1:9200/mcp", headers: [] },
      { name: "commhub_upload", command: "/usr/local/bin/bun", args: ["/tmp/upload.ts"], env: [] },
    ]);
    expect(warnings.length).toBe(1);
    expect(warnings[0]).toContain("missing_stdio");
  });

  test("parses version and caches checkDshReadiness", () => {
    expect(parseDshVersion("0.4.1-alpha.1")).toBe("0.4.1-alpha.1");
    expect(parseDshCliVersion("dsh v0.4.1")).toBe("0.4.1");
    expect(dshBinary({ DSH_BIN: "/opt/dsh" })).toBe("/opt/dsh");
    expect(dshCliBinary({ DSH_BIN: "/opt/dsh" })).toBe("/opt/dsh");

    const dir = makeTempDir();
    const fakeBin = join(dir, "fake-dsh");
    if (process.platform === "win32") {
      // Native Windows: the resolver appends `.cmd` (npm's shim shape) and runs it through ComSpec.
      writeFileSync(`${fakeBin}.cmd`, "@echo off\r\necho 0.4.1-alpha.1\r\n", "utf8");
    } else {
      writeFileSync(fakeBin, "#!/bin/sh\necho '0.4.1-alpha.1'\n", "utf8");
      chmodSync(fakeBin, 0o755);
    }

    const first = checkDshReadiness(fakeBin, { now: () => 1000 });
    expect(first.ok).toBe(true);
    expect(first.version).toBe("0.4.1-alpha.1");

    const missing = checkDshReadiness(join(dir, "no-such-dsh"), { bypassCache: true });
    expect(missing.ok).toBe(false);
    expect(missing.missingBinary).toBe(true);
    expect(missing.userReplyText).toContain("DeepSeek Harness CLI");

    const cliProbe = probeDshCli({ execVersion: () => "0.4.1-alpha.1\n" });
    expect(cliProbe.installed).toBe(true);
    expect(cliProbe.version).toBe("0.4.1-alpha.1");
  });
});

describe("deepseek-harness-acp end-to-end ACP stdio protocol", () => {
  function writeFakeDshScript(dir: string): string {
    const script = join(dir, "fake-dsh.mjs");
    const body = `#!/usr/bin/env node
import { createInterface } from "node:readline";
import { writeFileSync } from "node:fs";

if (process.argv.includes("--version")) {
  console.log("0.4.1-alpha.1");
  process.exit(0);
}

const logPath = process.env.FAKE_DSH_LOG || "";
const record = (entry) => {
  if (!logPath) return;
  writeFileSync(logPath, JSON.stringify(entry) + "\\n", { flag: "a" });
};
record({ kind: "boot", argv: process.argv.slice(2), env: {
  DSH_HOME: process.env.DSH_HOME ?? null,
  DSH_PERMISSION_MODE: process.env.DSH_PERMISSION_MODE ?? null,
  DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY ?? null,
  COMMHUB_TOKEN: process.env.COMMHUB_TOKEN ?? null,
  AWS_SECRET_ACCESS_KEY: process.env.AWS_SECRET_ACCESS_KEY ?? null,
}});

const send = (msg) => process.stdout.write(JSON.stringify(msg) + "\\n");

let currentModel = JSON.stringify(["deepseek-official", "deepseek-v4-flash"]);
let currentEffort = "medium";
let sessionCounter = 0;

function configOptions() {
  return [
    {
      id: "model",
      name: "Model",
      category: "model",
      type: "select",
      currentValue: currentModel,
      options: [
        {
          group: "deepseek-official",
          name: "DeepSeek Official",
          options: [
            { value: JSON.stringify(["deepseek-official", "deepseek-v4-flash"]), name: "V4 Flash" },
            { value: JSON.stringify(["deepseek-official", "deepseek-v4-pro"]), name: "V4 Pro" },
          ],
        },
      ],
    },
    {
      id: "reasoning_effort",
      name: "Reasoning effort",
      category: "thought_level",
      type: "select",
      currentValue: currentEffort,
      options: [
        { value: "low", name: "Low" },
        { value: "medium", name: "Medium" },
        { value: "high", name: "High" },
      ],
    },
  ];
}

let pendingPermId = null;
let pendingPrompt = null;

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  record({ kind: "rx", method: msg.method ?? null, id: msg.id ?? null, params: msg.params ?? null, result: msg.result ?? null });

  if (msg.id && pendingPermId === msg.id && msg.result) {
    const decision = msg.result?.outcome?.optionId ?? "cancelled";
    pendingPermId = null;
    const { id, sessionId } = pendingPrompt;
    pendingPrompt = null;
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId,
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "perm=" + decision + " model=" + currentModel + " effort=" + currentEffort } },
      },
    });
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId,
        update: { sessionUpdate: "usage_update", used: 4200, size: 128000 },
      },
    });
    send({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
    return;
  }

  if (msg.method === "initialize") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        protocolVersion: 1,
        agentInfo: { name: "deepseek-harness-acp", version: "0.0.1" },
        agentCapabilities: {
          mcpCapabilities: { http: true },
          promptCapabilities: { image: false, audio: false, embeddedContext: false },
          sessionCapabilities: { close: {}, list: {}, resume: {} },
        },
        authMethods: [],
      },
    });
    return;
  }

  if (msg.method === "authenticate") {
    send({ jsonrpc: "2.0", id: msg.id, error: { code: -32600, message: "authenticate should be skipped when authMethods is empty" } });
    return;
  }

  if (msg.method === "session/load") {
    send({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "session/load is unsupported by dsh-acp" } });
    return;
  }

  if (msg.method === "session/new") {
    const sid = "dsh-sess-" + (++sessionCounter);
    send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: sid, configOptions: configOptions() } });
    return;
  }

  if (msg.method === "session/resume") {
    send({ jsonrpc: "2.0", id: msg.id, result: { configOptions: configOptions() } });
    return;
  }

  if (msg.method === "session/set_config_option") {
    if (msg.params?.configId === "model") currentModel = msg.params.value;
    if (msg.params?.configId === "reasoning_effort") currentEffort = msg.params.value;
    send({ jsonrpc: "2.0", id: msg.id, result: { configOptions: configOptions() } });
    return;
  }

  if (msg.method === "session/close") {
    send({ jsonrpc: "2.0", id: msg.id, result: {} });
    return;
  }

  if (msg.method === "session/prompt") {
    const sessionId = msg.params.sessionId;
    const text = msg.params.prompt?.[0]?.text ?? "";
    if (text.includes("TRIGGER_PERM_READ")) {
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId,
          update: { sessionUpdate: "tool_call", toolCallId: "tc-1", title: "read", kind: "other", status: "in_progress" },
        },
      });
      pendingPermId = 9001;
      pendingPrompt = { id: msg.id, sessionId };
      send({
        jsonrpc: "2.0",
        id: 9001,
        method: "session/request_permission",
        params: {
          sessionId,
          toolCall: { toolCallId: "tc-1" },
          options: [
            { optionId: "allow-once", name: "Allow once", kind: "allow_once" },
            { optionId: "reject-once", name: "Reject", kind: "reject_once" },
          ],
        },
      });
      return;
    }
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId,
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "echo:" + text + "|model=" + currentModel + "|effort=" + currentEffort } },
      },
    });
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId,
        update: { sessionUpdate: "usage_update", used: 3100, size: 128000 },
      },
    });
    send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
    return;
  }
});
`;
    writeFileSync(script, body, "utf8");
    chmodSync(script, 0o755);
    return script;
  }

  test("handles initialize(1), skip-auth, config_option model+effort, usage_update, warm hot-switch, session/resume, session/close, and env isolation", async () => {
    const dir = makeTempDir();
    const fakeDsh = writeFakeDshScript(dir);
    const logPath = join(dir, "wire.jsonl");
    const warm = createDshWarmSessionManager({ idleTtlMs: 60_000 });

    const prevCommhubToken = process.env.COMMHUB_TOKEN;
    const prevAwsSecret = process.env.AWS_SECRET_ACCESS_KEY;
    const prevDeepSeekKey = process.env.DEEPSEEK_API_KEY;
    process.env.COMMHUB_TOKEN = "ntok_should_never_leak";
    process.env.AWS_SECRET_ACCESS_KEY = "aws_should_never_leak";
    process.env.DEEPSEEK_API_KEY = "sk-deepseek-test-key";

    try {
      // Grok/AGY default projection must NOT inherit DEEPSEEK_API_KEY or DSH_HOME.
      const defaultAcpEnv = projectAcpInheritedEnv({
        ...process.env,
        DSH_HOME: "/tmp/custom-dsh-home",
      });
      expect(defaultAcpEnv.DEEPSEEK_API_KEY).toBeUndefined();
      expect(defaultAcpEnv.DSH_HOME).toBeUndefined();
      expect(DSH_ACP_ALLOWED_ENV_KEYS.has("COMMHUB_TOKEN")).toBe(false);

      const observedUsages: Array<{ context_tokens: number | null; context_limit: number | null }> = [];
      // Turn 1: cold session/new + model config_option + reasoning_effort + usage_update
      const t1 = await runDshAcpTurn({
        binary: fakeDsh,
        cwd: dir,
        prompt: "hello-1",
        model: "deepseek-v4-pro",
        reasoningEffort: "high",
        warmSession: warm,
        env: { FAKE_DSH_LOG: logPath, DSH_HOME: "/tmp/test-dsh-home" },
        mcpServers: [{ type: "http", name: "commhub", url: "http://127.0.0.1:9200/mcp", headers: [] }],
        onUsage: (u) => {
          if (u.contextSnapshot) {
            observedUsages.push({
              context_tokens: u.contextSnapshot.context_tokens,
              context_limit: u.contextSnapshot.context_limit,
            });
          }
        },
      });
      expect(t1.sessionId).toBe("dsh-sess-1");
      expect(t1.effectiveModel).toBe("deepseek-official/deepseek-v4-pro");
      expect(t1.modelSource).toBe("readback");
      expect(t1.replyText).toContain('model=["deepseek-official","deepseek-v4-pro"]');
      expect(t1.replyText).toContain("effort=high");
      expect(observedUsages.at(-1)).toEqual({ context_tokens: 3100, context_limit: 128000 });

      // Turn 2: warm hit + hot model switch back to deepseek-v4-flash without restarting child!
      const t2 = await runDshAcpTurn({
        binary: fakeDsh,
        cwd: dir,
        sessionId: t1.sessionId,
        prompt: "hello-2",
        model: "deepseek-official/deepseek-v4-flash",
        reasoningEffort: "high",
        warmSession: warm,
        env: { FAKE_DSH_LOG: logPath, DSH_HOME: "/tmp/test-dsh-home" },
        mcpServers: [{ type: "http", name: "commhub", url: "http://127.0.0.1:9200/mcp", headers: [] }],
      });
      expect(t2.reusedWarmSession).toBe(true);
      expect(t2.hotSwitchedModel).toBe(true);
      expect(t2.effectiveModel).toBe("deepseek-official/deepseek-v4-flash");
      expect(t2.replyText).toContain('model=["deepseek-official","deepseek-v4-flash"]');

      // Invalidate warm session -> triggers session/close before exit!
      await warm.invalidate("test-cold-resume");

      // Turn 3: cold session/resume + restricted tool permission check (toolCall without kind -> title="read" allowed!)
      const t3 = await runDshAcpTurn({
        binary: fakeDsh,
        cwd: dir,
        sessionId: t1.sessionId,
        prompt: "TRIGGER_PERM_READ",
        permissions: grokAcpPolicy(["Read"], true),
        warmSession: warm,
        env: { FAKE_DSH_LOG: logPath, DSH_HOME: "/tmp/test-dsh-home" },
      });
      expect(t3.reusedWarmSession).toBeUndefined();
      expect(t3.sessionId).toBe("dsh-sess-1");
      expect(t3.replyText).toContain("perm=allow-once");

      await warm.close("test-done");

      const { readFileSync } = await import("node:fs");
      const frames = readFileSync(logPath, "utf8")
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l));
      const boots = frames.filter((f) => f.kind === "boot");
      expect(boots.length).toBe(2);
      expect(boots[0].argv).toEqual(["--profile", "acp"]);
      expect(boots[0].env.DEEPSEEK_API_KEY).toBe("sk-deepseek-test-key");
      expect(boots[0].env.DSH_HOME).toBe("/tmp/test-dsh-home");
      expect(boots[0].env.DSH_PERMISSION_MODE).toBe("danger-full-access");
      expect(boots[0].env.COMMHUB_TOKEN).toBeNull();
      expect(boots[0].env.AWS_SECRET_ACCESS_KEY).toBeNull();
      // Turn 3 had restricted tools, so DSH_PERMISSION_MODE falls back to workspace-write.
      expect(boots[1].env.DSH_PERMISSION_MODE).toBe("workspace-write");

      const methods = frames.filter((f) => f.kind === "rx" && f.method).map((f) => f.method);
      expect(methods).toContain("initialize");
      expect(methods).not.toContain("authenticate");
      expect(methods).not.toContain("session/load");
      expect(methods).toContain("session/new");
      expect(methods).toContain("session/resume");
      expect(methods).toContain("session/set_config_option");
      expect(methods).toContain("session/close");

      const initFrame = frames.find((f) => f.kind === "rx" && f.method === "initialize");
      expect(initFrame.params.protocolVersion).toBe(1);
      expect(initFrame.params._meta).toBeUndefined();
    } finally {
      await warm.close("cleanup").catch(() => undefined);
      if (prevCommhubToken === undefined) delete process.env.COMMHUB_TOKEN;
      else process.env.COMMHUB_TOKEN = prevCommhubToken;
      if (prevAwsSecret === undefined) delete process.env.AWS_SECRET_ACCESS_KEY;
      else process.env.AWS_SECRET_ACCESS_KEY = prevAwsSecret;
      if (prevDeepSeekKey === undefined) delete process.env.DEEPSEEK_API_KEY;
      else process.env.DEEPSEEK_API_KEY = prevDeepSeekKey;
    }
  });

  test("hot-secret rotation & revocation invalidate warm DSH child and propagate new DEEPSEEK_API_KEY without node restart", async () => {
    const dir = makeTempDir("dsh-hot-secret-");
    const logPath = join(dir, "dsh-hot.jsonl");
    const fakeDsh = writeFakeDshScript(dir);
    const warm = createDshWarmSessionManager({ idleTtlMs: 60_000 });
    const prevKey = process.env.DEEPSEEK_API_KEY;
    const prevAnthropicAuth = process.env.ANTHROPIC_AUTH_TOKEN;

    delete process.env.DEEPSEEK_API_KEY;
    process.env.ANTHROPIC_AUTH_TOKEN = "sk-ant-auth-token-ok";

    let busy = false;
    let invalidateCount = 0;
    const nodeId = "n_dsh_hot_1";
    const netId = "net_dsh_hot";

    writeFileSync(
      join(dir, "config.json"),
      JSON.stringify({ node_id: nodeId, network_id: netId, runtime: "deepseek-harness-acp" }),
      { mode: 0o600 },
    );
    chmodSync(join(dir, "config.json"), 0o600);

    const shadowed = computeBootShadowedKeys({
      initialEnvKeys: Object.keys(process.env),
      configEnv: null,
    });

    const controller = createHotSecretController({
      nodeDir: dir,
      env: process.env,
      shadowedKeys: shadowed,
      initialManagedKeys: [],
      hotCapable: isHotSecretActivationSupported({
        runtime: "deepseek-harness",
        hasNodeSecretsDir: true,
        hasNodeIdentity: true,
      }),
      isBusy: () => busy,
      onEnvApplied: async () => {
        invalidateCount += 1;
        await warm.invalidate("hot-secret-applied");
      },
    });

    try {
      // 1. Initial key applied before first turn -> Turn 1 spawns warm child #1
      operateNodeSecrets(dir, {
        request_id: `nsk_${randomUUID()}`,
        network_id: netId,
        daemon_node_id: null,
        node_id: nodeId,
        action: "put",
        key: "DEEPSEEK_API_KEY",
        value: "sk-dsh-initial-v1",
        revision: 0,
      });
      expect(await controller.applyAfterPersist({ action: "put", key: "DEEPSEEK_API_KEY" })).toBe("hot_applied");
      expect(process.env.DEEPSEEK_API_KEY).toBe("sk-dsh-initial-v1");

      const t1 = await runDshAcpTurn({
        binary: fakeDsh,
        cwd: dir,
        prompt: "turn 1",
        warmSession: warm,
        env: { FAKE_DSH_LOG: logPath },
      });
      expect(t1.sessionId).toBe("dsh-sess-1");
      expect(DSH_ACP_ALLOWED_ENV_KEYS.has("ANTHROPIC_AUTH_TOKEN")).toBe(true);

      // 2. Idle hot-rotation -> invalidates warm child #1; Turn 2 spawns child #2 with new key & resumes session
      operateNodeSecrets(dir, {
        request_id: `nsk_${randomUUID()}`,
        network_id: netId,
        daemon_node_id: null,
        node_id: nodeId,
        action: "put",
        key: "DEEPSEEK_API_KEY",
        value: "sk-dsh-rotated-v2",
        revision: 1,
      });
      expect(await controller.applyAfterPersist({ action: "put", key: "DEEPSEEK_API_KEY" })).toBe("hot_applied");
      expect(process.env.DEEPSEEK_API_KEY).toBe("sk-dsh-rotated-v2");
      expect(invalidateCount).toBe(2);

      const t2 = await runDshAcpTurn({
        binary: fakeDsh,
        cwd: dir,
        sessionId: t1.sessionId,
        prompt: "turn 2",
        warmSession: warm,
        env: { FAKE_DSH_LOG: logPath },
      });
      expect(t2.reusedWarmSession).toBeUndefined();
      expect(t2.sessionId).toBe("dsh-sess-1");

      // 3. Rotation while busy -> deferred (hot_pending_idle), applied on flushPendingOnIdle()
      busy = true;
      operateNodeSecrets(dir, {
        request_id: `nsk_${randomUUID()}`,
        network_id: netId,
        daemon_node_id: null,
        node_id: nodeId,
        action: "put",
        key: "DEEPSEEK_API_KEY",
        value: "sk-dsh-rotated-v3",
        revision: 2,
      });
      expect(await controller.applyAfterPersist({ action: "put", key: "DEEPSEEK_API_KEY" })).toBe("hot_pending_idle");
      expect(process.env.DEEPSEEK_API_KEY).toBe("sk-dsh-rotated-v2");
      busy = false;
      expect(await controller.flushPendingOnIdle()).toBe(true);
      expect(process.env.DEEPSEEK_API_KEY).toBe("sk-dsh-rotated-v3");

      const t3 = await runDshAcpTurn({
        binary: fakeDsh,
        cwd: dir,
        sessionId: t2.sessionId,
        prompt: "turn 3",
        warmSession: warm,
        env: { FAKE_DSH_LOG: logPath },
      });
      expect(t3.reusedWarmSession).toBeUndefined();

      // 4. Revocation -> deletes DEEPSEEK_API_KEY & invalidates warm child #3; Turn 4 never sees revoked key
      operateNodeSecrets(dir, {
        request_id: `nsk_${randomUUID()}`,
        network_id: netId,
        daemon_node_id: null,
        node_id: nodeId,
        action: "delete",
        key: "DEEPSEEK_API_KEY",
        revision: 3,
      });
      expect(await controller.applyAfterPersist({ action: "delete", key: "DEEPSEEK_API_KEY" })).toBe("hot_applied");
      expect(process.env.DEEPSEEK_API_KEY).toBeUndefined();

      await runDshAcpTurn({
        binary: fakeDsh,
        cwd: dir,
        sessionId: t3.sessionId,
        prompt: "turn 4",
        warmSession: warm,
        env: { FAKE_DSH_LOG: logPath },
      });

      await warm.close("test-done");

      const { readFileSync } = await import("node:fs");
      const frames = readFileSync(logPath, "utf8")
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l));
      const boots = frames.filter((f) => f.kind === "boot");
      expect(boots.map((b) => b.env.DEEPSEEK_API_KEY)).toEqual([
        "sk-dsh-initial-v1",
        "sk-dsh-rotated-v2",
        "sk-dsh-rotated-v3",
        null,
      ]);
      const closeFrames = frames.filter((f) => f.kind === "rx" && f.method === "session/close");
      expect(closeFrames.length).toBeGreaterThanOrEqual(3);
    } finally {
      controller.dispose();
      await warm.close("cleanup").catch(() => undefined);
      if (prevKey === undefined) delete process.env.DEEPSEEK_API_KEY;
      else process.env.DEEPSEEK_API_KEY = prevKey;
      if (prevAnthropicAuth === undefined) delete process.env.ANTHROPIC_AUTH_TOKEN;
      else process.env.ANTHROPIC_AUTH_TOKEN = prevAnthropicAuth;
    }
  });
});

describe("deepseek-harness-acp cross-package wiring & parity", () => {
  test("canonical runtime name and aliases stay in parity across CLI, daemon, and server", () => {
    for (const alias of ["deepseek-harness-acp", "deepseek-harness", "dsh-acp", "dsh"]) {
      expect(normalizeRuntime(alias)).toBe("deepseek-harness-acp");
      expect(normalizeRuntimeStrict(alias)).toBe("deepseek-harness-acp");
      expect(runtimeBucket(alias)).toBe("deepseek-harness");
      expect(isDeepSeekHarnessRuntime(alias)).toBe(true);
      expect(normalizeSessionRuntime(`agent-node:${alias}`)).toBe("deepseek-harness-acp");
    }
    expect(SUPPORTED_RUNTIME_NAMES).toContain("deepseek-harness-acp");
    expect(daemonInternals.VALID_RUNTIMES.has("deepseek-harness-acp")).toBe(true);
    expect([...daemonInternals.VALID_RUNTIMES].sort()).toEqual([...SUPPORTED_RUNTIME_NAMES].sort());
    expect([...SERVER_RUNTIMES].sort()).toEqual([...SUPPORTED_RUNTIME_NAMES].sort());
    expect(isAgentNodeLaunchRuntime("deepseek-harness-acp")).toBe(true);
    expect(buildAnetArgs({ name: "dsh-bot", runtime: "deepseek-harness-acp", model: "deepseek-v4-pro" })).toEqual([
      "node",
      "create",
      "dsh-bot",
      "--runtime",
      "deepseek-harness-acp",
      "--model",
      "deepseek-v4-pro",
    ]);
  });

  test("event reducer, permission policy, user error, skills, hot-secrets, config-apply, and orphan registry", () => {
    const state = newGrokTurnState("s1");
    const reduced = reduceGrokAcpNotification(state, {
      method: "session/update",
      params: { update: { sessionUpdate: "usage_update", used: 5500, size: 131072 } },
    });
    expect(reduced.kind).toBe("usage_update");
    expect(state.usageUsed).toBe(5500);
    expect(state.usageSize).toBe(131072);

    const restricted = grokAcpPolicy(["Read"], true);
    const permOpts = [
      { optionId: "allow-once", kind: "allow_once" },
      { optionId: "reject-once", kind: "reject_once" },
    ];
    expect(acpPermissionDecision(restricted, undefined, permOpts, "read")).toEqual({
      outcome: { outcome: "selected", optionId: "allow-once" },
    });
    expect(acpPermissionDecision(restricted, undefined, permOpts, "bash")).toEqual({
      outcome: { outcome: "selected", optionId: "reject-once" },
    });

    expect(formatAcpUserError("deepseek-harness", new Error("MISSING_CREDENTIAL: DEEPSEEK_API_KEY"))).toContain(
      "DeepSeek Harness",
    );
    expect(isHotSecretActivationSupported({
      runtime: "deepseek-harness",
      hasNodeSecretsDir: true,
      hasNodeIdentity: true,
    })).toBe(true);
    expect(matchesManagedChildProcessKind("acp-turn-child", "/usr/local/bin/dsh", ["dsh", "--profile", "acp"])).toBe(true);
    expect(matchesManagedChildProcessKind("acp-turn-child", "/usr/local/bin/node", ["node", "/opt/dsh/bin/dsh.js", "--profile", "acp"])).toBe(true);
    expect(matchesManagedChildProcessKind("acp-turn-child", "/usr/local/bin/dsh", ["dsh", "web"])).toBe(false);

    expect(computeApplyMode({ model: "deepseek-v4-pro" }, { runtime: "deepseek-harness-acp" })).toBe("hot");
    expect(computeApplyMode({ flags: { modelReasoningEffort: "high" } }, { runtime: "deepseek-harness-acp" })).toBe("hot");
    expect(validateLocalPatch({ flags: { modelReasoningEffort: "high" } }, { runtime: "deepseek-harness-acp" })).toBeNull();

    const roots = skillRootsForRuntime("deepseek-harness-acp", { workDir: "/tmp/proj", home: "/tmp/home" });
    expect(roots.map((r) => r.label)).toEqual([".dsh/skills", ".agents/skills", "~/.dsh/skills", "~/.agents/skills"]);
    expect(teamSkillDests("deepseek-harness-acp", { workDir: "/tmp/proj", home: "/tmp/home" }).length).toBe(2);

    expect(resolveReportedSessionId({
      phase: "report_status",
      runtime: "deepseek-harness",
      dshSessionId: "dsh-123",
    })).toBe("dsh-123");
  });

  test("resolves Windows dsh.cmd shim directly to node + @deepseek-ai/dsh/lib/bin.js", () => {
    const npmDir = "C:\\Users\\dev\\AppData\\Roaming\\npm";
    const shim = `${npmDir}\\dsh.cmd`;
    const binJs = `${npmDir}\\node_modules\\@deepseek-ai\\dsh\\lib\\bin.js`;
    const resolved = resolveDshLaunchCommand("dsh", ["--profile", "acp"], {
      platform: "win32",
      env: { PATH: npmDir },
      execPath: "C:\\Program Files\\nodejs\\node.exe",
      exists: (p) => p === shim || p === binJs,
    });
    expect(resolved).toEqual({
      command: "C:\\Program Files\\nodejs\\node.exe",
      args: [binJs, "--profile", "acp"],
    });
    expect(matchesManagedChildProcessKind("acp-turn-child", resolved.command, [resolved.command, ...resolved.args])).toBe(true);

    // #81 isolated installer layout (`npm install --prefix <root>`): <root>\node_modules\.bin\dsh.cmd
    // beside <root>\node_modules\@deepseek-ai\dsh\lib\bin.js — must also resolve to node.exe + bin.js
    // (zero shell, no `node` lookup through the shim).
    const toolRoot = "C:\\Users\\dev\\.anet-tools\\dsh-cli";
    const binDir = `${toolRoot}\\node_modules\\.bin`;
    const managedShim = `${binDir}\\dsh.cmd`;
    const managedBinJs = `${toolRoot}\\node_modules\\@deepseek-ai\\dsh\\lib\\bin.js`;
    const resolvedManaged = resolveDshLaunchCommand("dsh", ["--profile", "acp"], {
      platform: "win32",
      env: { PATH: binDir },
      execPath: "C:\\Program Files\\nodejs\\node.exe",
      exists: (p) => p === managedShim || p === managedBinJs,
    });
    expect(resolvedManaged).toEqual({
      command: "C:\\Program Files\\nodejs\\node.exe",
      args: [managedBinJs, "--profile", "acp"],
    });
    expect(matchesManagedChildProcessKind("acp-turn-child", resolvedManaged.command, [resolvedManaged.command, ...resolvedManaged.args])).toBe(true);

    // Fallback to cmd.exe when custom .cmd has no sibling bin.js
    const fallback = resolveDshLaunchCommand("dsh", ["--version"], {
      platform: "win32",
      env: { PATH: npmDir, ComSpec: "C:\\Windows\\System32\\cmd.exe" },
      exists: (p) => p === shim,
    });
    expect(fallback).toEqual({
      command: "C:\\Windows\\System32\\cmd.exe",
      args: ["/d", "/s", "/c", shim, "--version"],
    });

    // Source-built entrypoint `apps/cli/lib/bin.js` via DSH_BIN (Windows & POSIX)
    const srcBinJs = "C:\\src\\deepseek-harness\\apps\\cli\\lib\\bin.js";
    const resolvedSrc = resolveDshLaunchCommand(srcBinJs, ["--profile", "acp"], {
      platform: "win32",
      execPath: "C:\\Program Files\\nodejs\\node.exe",
    });
    expect(resolvedSrc).toEqual({
      command: "C:\\Program Files\\nodejs\\node.exe",
      args: [srcBinJs, "--profile", "acp"],
    });
    expect(matchesManagedChildProcessKind("acp-turn-child", resolvedSrc.command, [resolvedSrc.command, ...resolvedSrc.args])).toBe(true);

    // #81 — native Windows admits deepseek-harness-acp by default (cmd.exe smoke passed); the opt-in switch is irrelevant
    expect(windowsRuntimeSupported("deepseek-harness-acp", "win32", {})).toBe(true);
    expect(windowsRuntimeSupported("deepseek-harness-acp", "win32", { ANET_ALLOW_ACP_WINDOWS: "1" })).toBe(true);
    expect(windowsRuntimeSupported("antigravity-acp", "win32", {})).toBe(false);
  });

  test("daemon runtime-readiness probes deepseek-harness-acp", async () => {
    const baseDeps: ReadinessDeps = {
      platform: "linux",
      home: "/home/test",
      childEnv: { PATH: "/usr/local/bin:/usr/bin", DEEPSEEK_API_KEY: "sk-test" },
      daemonEnv: { PATH: "/usr/local/bin:/usr/bin" },
      fileExists: () => false,
      resolveOnPath: (bin) => (bin === "dsh" ? "/usr/local/bin/dsh" : null),
      execVersion: async () => ({ kind: "ok", stdout: "0.4.1-alpha.1\n" }),
      httpHead: async () => "reachable",
      codexSharedCount: () => null,
      now: () => 1_700_000_000_000,
    };

    const readyMap = await probeRuntimeReadiness(["deepseek-harness-acp"], baseDeps);
    const ready = readyMap["deepseek-harness-acp"]!;
    expect(ready.ok).toBe(true);
    expect(ready.state).toBe("ready");
    expect(ready.version).toBe("0.4.1-alpha.1");

    const noAuthMap = await probeRuntimeReadiness(["deepseek-harness-acp"], {
      ...baseDeps,
      childEnv: { PATH: "/usr/local/bin:/usr/bin" },
    });
    const noAuth = noAuthMap["deepseek-harness-acp"]!;
    expect(noAuth.ok).toBe(false);
    expect(noAuth.state).toBe("not_logged_in");

    const missingCliMap = await probeRuntimeReadiness(["deepseek-harness-acp"], {
      ...baseDeps,
      resolveOnPath: () => null,
    });
    const missingCli = missingCliMap["deepseek-harness-acp"]!;
    expect(missingCli.ok).toBe(false);
    expect(missingCli.state).toBe("missing_cli");
  });
});
