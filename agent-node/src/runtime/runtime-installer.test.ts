// #6197 PR 1 — Unit & integration tests for host_supervisor whitelisted isolated Codex CLI installer,
// automatic PATH discovery, runtime_readiness auto-refresh, daemon_capabilities, and doorbell ops.

import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter as pathDelimiter, join } from "node:path";
import {
  buildSafeInstallerEnv,
  createRuntimeInstaller,
  existingManagedRuntimeToolBinDirs,
  INSTALLABLE_RUNTIMES,
  isInstallableRuntime,
  managedRuntimeToolBinDir,
  managedRuntimeToolRoot,
  resolveStagedVerifyCommand,
  sanitizeInstallerText,
  type NpmExecInvocation,
  type NpmExecOutcome,
} from "./runtime-installer.js";
import {
  attachRuntimeInstallCapability,
  buildConfigSnapshot,
} from "./config-apply.js";
import { minimalEnv } from "./create-node-daemon.js";
import {
  createRuntimeReadinessMonitor,
  probeRuntimeReadiness,
  realReadinessDeps,
} from "./runtime-readiness.js";
import { processRulesFileRequests, type RulesFileRequest } from "./rules-file.js";

// The integration tests below spawn the staged CLI / npm for real, so they follow the HOST platform:
// POSIX `#!/bin/sh` fixtures cannot be spawned on native Windows, where npm writes `.cmd` shims instead.
const HOST: NodeJS.Platform = process.platform;
const HOST_IS_WIN = HOST === "win32";
/** Installer env is allowlist-only; cmd.exe needs ComSpec/SystemRoot to run `.cmd` shims on Windows. */
const HOST_DAEMON_ENV_BASE: Record<string, string | undefined> = HOST_IS_WIN
  ? { ComSpec: process.env.ComSpec, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP }
  : {};
// #81 — deepseek-harness-acp is admitted on native Windows by default, so the readiness boundary is crossed
// with an EMPTY daemon env (no ANET_ALLOW_ACP_WINDOWS): this is the regression test for the default admission.
const DSH_WIN_GATE_ENV: Record<string, string | undefined> = {};

function writeFakeCliBin(stageDir: string, binName: string, versionOutput: string, exitCode = 0): string {
  const binDir = join(stageDir, "node_modules", ".bin");
  mkdirSync(binDir, { recursive: true });
  const binPath = join(binDir, HOST_IS_WIN ? `${binName}.cmd` : binName);
  if (HOST_IS_WIN) {
    // npm creates `.cmd` shims on Windows; the installer runs them through cmd.exe (shell: true),
    // or `node.exe <jsEntry> --version` (shell: false) when the package ships a JS entry (see writeFakeDshJsEntry).
    writeFileSync(binPath, `@echo off\r\necho ${versionOutput}\r\nexit /b ${exitCode}\r\n`);
    return binPath;
  }
  const script = `#!/bin/sh\necho ${JSON.stringify(versionOutput)}\nexit ${exitCode}\n`;
  writeFileSync(binPath, script, { mode: 0o755 });
  chmodSync(binPath, 0o755);
  return binPath;
}

/** Windows zero-shell verify path: `node.exe <stage>/node_modules/@deepseek-ai/dsh/lib/bin.js --version`. */
function writeFakeDshJsEntry(stageDir: string, versionOutput: string): void {
  const libDir = join(stageDir, "node_modules", "@deepseek-ai", "dsh", "lib");
  mkdirSync(libDir, { recursive: true });
  writeFileSync(join(libDir, "bin.js"), `console.log(${JSON.stringify(versionOutput)});\n`);
}

/**
 * Native Windows fake-node fixture for the DEFAULT npm runner test: the installer's Windows branch runs
 * `execPath <node_modules/npm/bin/npm-cli.js> ...` (zero shell), so the fake bin dir needs a real node.exe
 * (tests run under bun, so process.execPath is bun.exe). It lives in its own per-process temp dir — NOT under
 * the test's `home` — because a child that was just killed by `taskkill /F` keeps its image briefly locked on
 * Windows, which would turn `rmSync(home)` into a flaky EBUSY.
 */
let fakeNodeDir: string | null = null;
function fakeNodeExeDir(): string {
  if (fakeNodeDir) return fakeNodeDir;
  const realNode = Bun.which("node");
  if (!realNode) throw new Error("native Windows fixture needs node.exe on PATH");
  fakeNodeDir = mkdtempSync(join(tmpdir(), `anet-rinst-fakenode-${process.pid}-`));
  copyFileSync(realNode, join(fakeNodeDir, "node.exe"));
  return fakeNodeDir;
}
afterAll(() => {
  const dir = fakeNodeDir;
  if (!dir) return;
  rmSyncWithRetry(dir);
});

/** Windows: a child that was just killed keeps its cwd (`<home>/.anet-tools`) and image locked until the parent
 *  releases the process handle, so recursive cleanup of a temp dir needs a short retry window. */
function rmSyncWithRetry(path: string, attempts = 50, delayMs = 100): void {
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      rmSync(path, { recursive: true, force: true });
      return;
    } catch (e) {
      if (attempt === attempts - 1) throw e;
      Bun.sleepSync(delayMs);
    }
  }
}

function writeFakeCodexBin(stageDir: string, versionOutput: string, exitCode = 0): string {
  return writeFakeCliBin(stageDir, "codex", versionOutput, exitCode);
}

async function waitForJobState(
  read: () => ReturnType<ReturnType<typeof createRuntimeInstaller>["read"]>,
  targetStates: readonly string[],
  timeoutMs = 3_000,
) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const view = read();
    if (view.ok && targetStates.includes(view.state)) return view;
    await new Promise((r) => setTimeout(r, 10));
  }
  return read();
}

describe("#6197 runtime-installer: whitelist, zero-shell argv, env allowlist, redaction", () => {
  test("strictly whitelists only 'codex' and 'dsh' and rejects all other runtimes or shell injection attempts", () => {
    expect(INSTALLABLE_RUNTIMES).toEqual(["codex", "dsh"]);
    expect(isInstallableRuntime("codex")).toBe(true);
    expect(isInstallableRuntime("dsh")).toBe(true);
    for (const bad of ["claude", "grok", "opencode-cli", "codex; rm -rf /", "@openai/codex", "@deepseek-ai/dsh", "", null, undefined, 42, ["codex"]]) {
      expect(isInstallableRuntime(bad)).toBe(false);
    }

    const home = mkdtempSync(join(tmpdir(), "anet-rinst-wl-"));
    try {
      let spawnCount = 0;
      const installer = createRuntimeInstaller({
        home,
        runNpmInstall: async () => {
          spawnCount += 1;
          return { ok: true };
        },
      });
      for (const bad of ["claude", "codex && id", "", null]) {
        const res = installer.start(bad);
        expect(res.ok).toBe(false);
        if (!res.ok) expect(res.error_code).toBe("unsupported_runtime");
      }
      expect(spawnCount).toBe(0);
      installer.close();
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("buildSafeInstallerEnv inherits daemon proxy & npm settings while stripping CommHub/provider secrets", () => {
    const env = buildSafeInstallerEnv(
      {
        HOME: "/Users/user",
        PATH: "/usr/bin:/bin",
        HTTPS_PROXY: "http://127.0.0.1:7890",
        HTTP_PROXY: "http://127.0.0.1:7890",
        NO_PROXY: "localhost,127.0.0.1",
        NODE_USE_ENV_PROXY: "1",
        npm_config_registry: "https://registry.npmmirror.com",
        COMMHUB_TOKEN: "ntok_super_secret",
        OPENAI_API_KEY: "sk-proj-secret12345678901234567890",
        ANTHROPIC_API_KEY: "sk-ant-secret12345678901234567890",
        S2AGI_GITHUB_PAT: "ghp_secret12345678901234567890",
      },
      "linux",
      "/opt/nvm/v24/bin/node",
    );
    expect(env.HTTPS_PROXY).toBe("http://127.0.0.1:7890");
    expect(env.HTTP_PROXY).toBe("http://127.0.0.1:7890");
    expect(env.NO_PROXY).toBe("localhost,127.0.0.1");
    expect(env.NODE_USE_ENV_PROXY).toBe("1");
    expect(env.npm_config_registry).toBe("https://registry.npmmirror.com");
    expect(env.PATH?.startsWith("/opt/nvm/v24/bin:")).toBe(true);
    expect(env.COMMHUB_TOKEN).toBeUndefined();
    expect(env.OPENAI_API_KEY).toBeUndefined();
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(env.S2AGI_GITHUB_PAT).toBeUndefined();
  });

  test("sanitizeInstallerText redacts tokens, proxy creds, and absolute paths", () => {
    const scrubbed = sanitizeInstallerText(
      "npm ERR! http://user:superpass@proxy.local:8080 failed with ntok_abc12345 and Bearer eyJhbGciOiJIUzI1NiJ9 at /home/user/.anet-tools/codex-cli",
    );
    expect(scrubbed).not.toContain("superpass");
    expect(scrubbed).not.toContain("ntok_abc12345");
    expect(scrubbed).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(scrubbed).not.toContain("/home/user");
    expect(scrubbed).toContain("[REDACTED]");
    expect(scrubbed).toContain("[REDACTED_PATH]");
  });

  test("source invariant: default npm runner uses execFile with shell: false and zero shell exec/execSync", () => {
    const src = readFileSync(new URL("./runtime-installer.ts", import.meta.url), "utf8");
    expect(src).toContain('args: ["install", "--no-audit", "--no-fund", "--prefix", stageDir, spec.pkg]');
    expect(src).toContain("shell: false");
    expect(src).not.toMatch(/\bexecSync\s*\(/);
    expect(src).not.toMatch(/\bchild_process.*\bexec\b/);
  });
});

describe("#6197 runtime-installer: single-flight, atomic swap, failure rollback, hook refresh", () => {
  test("single-flight reuses in-flight request_id, runs zero-shell argv, verifies version, swaps atomically, and triggers onInstallSuccess", async () => {
    const home = mkdtempSync(join(tmpdir(), "anet-rinst-ok-"));
    try {
      let releaseInstall!: (outcome: NpmExecOutcome) => void;
      const seenInvocations: NpmExecInvocation[] = [];
      const hookEvents: Array<{ runtime: string; version: string; binDir: string }> = [];

      const installer = createRuntimeInstaller({
        home,
        platform: HOST,
        daemonEnv: {
          ...HOST_DAEMON_ENV_BASE,
          HOME: home,
          PATH: process.env.PATH,
          HTTPS_PROXY: "http://127.0.0.1:7890",
          COMMHUB_TOKEN: "ntok_never_leak",
        },
        runNpmInstall: (inv) => {
          seenInvocations.push(inv);
          return new Promise<NpmExecOutcome>((resolve) => {
            releaseInstall = (outcome) => {
              if (outcome.ok) {
                const stageDir = inv.args[inv.args.indexOf("--prefix") + 1];
                writeFakeCodexBin(stageDir, "codex-cli 0.177.4");
              }
              resolve(outcome);
            };
          });
        },
        onInstallSuccess: async (info) => {
          hookEvents.push(info);
        },
      });

      // Start returns immediately without waiting for npm install
      const first = installer.start("codex", "req_install_1");
      expect(first).toEqual({
        ok: true,
        request_id: "req_install_1",
        runtime: "codex",
        state: "installing",
        stage: "npm_install",
      });

      // Duplicate start while in-flight reuses the exact in-flight request_id
      const dup = installer.start("codex", "req_install_2");
      expect(dup).toEqual(first);
      expect(seenInvocations).toHaveLength(1);
      expect(seenInvocations[0].command).toBe("npm");
      expect(seenInvocations[0].args.slice(0, 4)).toEqual(["install", "--no-audit", "--no-fund", "--prefix"]);
      expect(seenInvocations[0].args[5]).toBe("@openai/codex");
      expect(seenInvocations[0].env.HTTPS_PROXY).toBe("http://127.0.0.1:7890");
      expect(seenInvocations[0].env.COMMHUB_TOKEN).toBeUndefined();

      releaseInstall({ ok: true });
      const finalView = await waitForJobState(() => installer.read("req_install_1"), ["succeeded", "failed"]);
      expect(finalView).toEqual({
        ok: true,
        request_id: "req_install_1",
        runtime: "codex",
        state: "succeeded",
        stage: "done",
        version: "0.177.4",
      });

      // Target installed cleanly, zero leftover staging/backup dirs, hook fired with live binDir
      const expectedBinDir = managedRuntimeToolBinDir(home, "codex", HOST);
      expect(existsSync(join(expectedBinDir, HOST_IS_WIN ? "codex.cmd" : "codex"))).toBe(true);
      expect(readdirSync(join(home, ".anet-tools"))).toEqual(["codex-cli"]);
      expect(hookEvents).toEqual([{ runtime: "codex", version: "0.177.4", binDir: expectedBinDir }]);
      installer.close();
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("failed npm install or failed --version cleans up staging and preserves pre-existing installation untouched", async () => {
    const home = mkdtempSync(join(tmpdir(), "anet-rinst-rollback-"));
    try {
      // Seed an existing working v0.150.0 installation
      const liveRoot = managedRuntimeToolRoot(home, "codex", HOST);
      writeFakeCodexBin(liveRoot, "codex-cli 0.150.0");
      const markerPath = join(liveRoot, "sentinel.txt");
      writeFileSync(markerPath, "keep-me-v0.150.0");

      // Case 1: npm install fails with leaked secret + path -> error is redacted & old install intact
      const failNpm = createRuntimeInstaller({
        home,
        platform: HOST,
        runNpmInstall: async () => ({
          ok: false,
          code: "npm_install_failed",
          detail: "ECONNREFUSED http://u:secretpass@proxy:8080 at /home/user/.anet-tools",
        }),
      });
      const r1 = failNpm.start("codex", "req_fail_npm");
      expect(r1.ok).toBe(true);
      const v1 = await waitForJobState(() => failNpm.read("req_fail_npm"), ["failed"]);
      expect(v1.ok).toBe(true);
      if (v1.ok) {
        expect(v1.state).toBe("failed");
        expect(v1.error_code).toBe("npm_install_failed");
        expect(v1.error_message).not.toContain("secretpass");
        expect(v1.error_message).not.toContain("/home/user");
      }
      expect(readFileSync(markerPath, "utf8")).toBe("keep-me-v0.150.0");
      expect(readdirSync(join(home, ".anet-tools"))).toEqual(["codex-cli"]);
      failNpm.close();

      // Case 2: npm succeeds but staged `codex --version` fails -> old install remains intact
      const failVerify = createRuntimeInstaller({
        home,
        platform: HOST,
        daemonEnv: HOST_DAEMON_ENV_BASE,
        runNpmInstall: async (inv) => {
          const stageDir = inv.args[inv.args.indexOf("--prefix") + 1];
          writeFakeCodexBin(stageDir, "broken binary", 1);
          return { ok: true };
        },
      });
      const r2 = failVerify.start("codex", "req_fail_verify");
      expect(r2.ok).toBe(true);
      const v2 = await waitForJobState(() => failVerify.read("req_fail_verify"), ["failed"]);
      expect(v2.ok).toBe(true);
      if (v2.ok) {
        expect(v2.state).toBe("failed");
        expect(v2.error_code).toBe("verify_failed");
      }
      expect(readFileSync(markerPath, "utf8")).toBe("keep-me-v0.150.0");
      expect(readdirSync(join(home, ".anet-tools"))).toEqual(["codex-cli"]);
      failVerify.close();
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("default execFile('npm', ..., { shell: false }) runner succeeds end-to-end with a real fake npm executable and handles install timeout cleanly", async () => {
    const home = mkdtempSync(join(tmpdir(), "anet-rinst-realnpm-"));
    const fakeBinDir = HOST_IS_WIN ? fakeNodeExeDir() : join(home, "fake-bin");
    if (!HOST_IS_WIN) mkdirSync(fakeBinDir, { recursive: true });
    try {
      // 1) Real fake npm that validates exact argv and writes a fake codex binary into stageDir.
      //    POSIX: a `#!/usr/bin/env node` executable on PATH (the default runner spawns `npm` with shell: false).
      //    Native Windows: the default runner never spawns `npm` / `npm.cmd`; it resolves
      //    `node_modules/npm/bin/npm-cli.js` beside execPath and runs `node.exe <npm-cli.js> ...` (zero shell),
      //    so give it a private node.exe copy + fake npm-cli.js inside the fake bin dir.
      const argvCapture = join(home, "npm-argv.json");
      const fakeNpmBody = [
        `const fs = require("node:fs");`,
        `const path = require("node:path");`,
        `const args = process.argv.slice(2);`,
        `fs.writeFileSync(${JSON.stringify(argvCapture)}, JSON.stringify(args));`,
        `if (process.env.FAKE_NPM_HANG === "1") {`,
        `  setTimeout(() => {}, 30000);`,
        `  return;`,
        `}`,
        `const prefixIdx = args.indexOf("--prefix");`,
        `const stageDir = args[prefixIdx + 1];`,
        `const binDir = path.join(stageDir, "node_modules", ".bin");`,
        `fs.mkdirSync(binDir, { recursive: true });`,
        `if (process.platform === "win32") {`,
        `  fs.writeFileSync(path.join(binDir, "codex.cmd"), "@echo off\\r\\necho codex-cli 0.178.0\\r\\nexit /b 0\\r\\n");`,
        `} else {`,
        `  const codexPath = path.join(binDir, "codex");`,
        `  fs.writeFileSync(codexPath, "#!/bin/sh\\necho 'codex-cli 0.178.0'\\n", { mode: 0o755 });`,
        `  fs.chmodSync(codexPath, 0o755);`,
        `}`,
        ``,
      ].join("\n");
      let fakeNpm: string;
      if (HOST_IS_WIN) {
        fakeNpm = join(fakeBinDir, "node_modules", "npm", "bin", "npm-cli.js");
        mkdirSync(join(fakeBinDir, "node_modules", "npm", "bin"), { recursive: true });
        writeFileSync(fakeNpm, fakeNpmBody);
      } else {
        fakeNpm = join(fakeBinDir, "npm");
        writeFileSync(fakeNpm, `#!/usr/bin/env node\n${fakeNpmBody}`, { mode: 0o755 });
        chmodSync(fakeNpm, 0o755);
      }

      const installer = createRuntimeInstaller({
        home,
        platform: HOST,
        daemonEnv: {
          ...HOST_DAEMON_ENV_BASE,
          HOME: home,
          PATH: `${fakeBinDir}${pathDelimiter}${process.env.PATH ?? "/usr/bin:/bin"}`,
          HTTPS_PROXY: "http://127.0.0.1:7890",
        },
        // Use the fake node/npm dir on PATH with default execFile runner (no runNpmInstall stub!)
        execPath: join(fakeBinDir, HOST_IS_WIN ? "node.exe" : "node-placeholder"),
      });

      const started = installer.start("codex", "req_real_exec");
      expect(started.ok).toBe(true);
      // Freshly created executables can sit ~3-4s in Windows reputation checks before their first spawn.
      const done = await waitForJobState(() => installer.read("req_real_exec"), ["succeeded", "failed"], HOST_IS_WIN ? 30_000 : 5_000);
      expect(done).toEqual({
        ok: true,
        request_id: "req_real_exec",
        runtime: "codex",
        state: "succeeded",
        stage: "done",
        version: "0.178.0",
      });
      const recordedArgs = JSON.parse(readFileSync(argvCapture, "utf8")) as string[];
      expect(recordedArgs.slice(0, 4)).toEqual(["install", "--no-audit", "--no-fund", "--prefix"]);
      expect(recordedArgs[5]).toBe("@openai/codex");
      installer.close();

      // 2) Timeout path kills hanging child (whole tree on Windows via taskkill /T) and cleans up staging
      //    without touching installed codex-cli
      const hangScript = "setTimeout(() => {}, 60000);\n";
      if (HOST_IS_WIN) {
        writeFileSync(fakeNpm, hangScript);
      } else {
        const slowNpm = join(fakeBinDir, "npm");
        writeFileSync(slowNpm, `#!/usr/bin/env node\n${hangScript}`, { mode: 0o755 });
        chmodSync(slowNpm, 0o755);
      }
      const timeoutInstaller = createRuntimeInstaller({
        home,
        platform: HOST,
        installTimeoutMs: 1_000,
        daemonEnv: {
          ...HOST_DAEMON_ENV_BASE,
          HOME: home,
          PATH: `${fakeBinDir}${pathDelimiter}${process.env.PATH ?? "/usr/bin:/bin"}`,
        },
        execPath: join(fakeBinDir, HOST_IS_WIN ? "node.exe" : "node-placeholder"),
      });
      timeoutInstaller.start("codex", "req_real_timeout");
      // `install_timeout` resolves only once the killed child has closed; on Windows that can take several seconds.
      const timedOut = await waitForJobState(() => timeoutInstaller.read("req_real_timeout"), ["succeeded", "failed"], HOST_IS_WIN ? 30_000 : 4_000);
      expect(timedOut.ok).toBe(true);
      if (timedOut.ok) {
        expect(timedOut.state).toBe("failed");
        expect(timedOut.error_code).toBe("install_timeout");
      }
      // Existing live install stays intact and staging dir is removed
      expect(readdirSync(join(home, ".anet-tools"))).toEqual(["codex-cli"]);
      timeoutInstaller.close();
    } finally {
      rmSyncWithRetry(home); // the killed npm child's cwd lives under home on Windows
    }
  }, HOST_IS_WIN ? 90_000 : 30_000);

  test("close() cancels active install cleanly and unknown read returns not_found", async () => {
    const home = mkdtempSync(join(tmpdir(), "anet-rinst-close-"));
    try {
      let cancelCalled = false;
      const installer = createRuntimeInstaller({
        home,
        platform: "linux",
        runNpmInstall: (_inv, onCancel) => new Promise<NpmExecOutcome>((resolve) => {
          onCancel(() => {
            cancelCalled = true;
            resolve({ ok: false, code: "cancelled" });
          });
        }),
      });
      expect(installer.read("does_not_exist")).toEqual({
        ok: false,
        request_id: "does_not_exist",
        error_code: "not_found",
        error_message: "install request not found",
      });
      const started = installer.start("codex", "req_cancel_1");
      expect(started.ok).toBe(true);
      installer.close();
      expect(cancelCalled).toBe(true);
      const after = installer.read("req_cancel_1");
      expect(after.ok).toBe(true);
      if (after.ok) {
        expect(after.state).toBe("failed");
        expect(after.error_code).toBe("cancelled");
      }
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("#6197 PATH auto-discovery, child env passthrough & readiness refresh", () => {
  test("minimalEnv and realReadinessDeps stay unchanged before install, then auto-discover ~/.anet-tools/codex-cli/node_modules/.bin after install", async () => {
    const home = mkdtempSync(join(tmpdir(), "anet-rinst-path-"));
    try {
      mkdirSync(join(home, ".codex"), { recursive: true });
      writeFileSync(join(home, ".codex", "auth.json"), JSON.stringify({ tokens: { refresh_token: "rt-test" } }));

      // Before install: managed dir does not exist -> minimalEnv PATH has no .anet-tools
      expect(existingManagedRuntimeToolBinDirs(home, HOST)).toEqual([]);
      const beforeEnv = minimalEnv({}, HOST, { HOME: home });
      expect(beforeEnv.PATH).not.toContain(".anet-tools");

      // Readiness with isolated minimal PATH reports missing_cli
      // (native Windows refuses codex-app-server at the #6238 daemon boundary -> `unknown` before any CLI step)
      const beforeDeps = {
        ...realReadinessDeps({ childEnv: { HOME: home, PATH: "/nonexistent-bin" }, platform: HOST, daemonEnv: HOST_DAEMON_ENV_BASE }),
        httpHead: async () => "reachable" as const,
        codexSharedCount: () => 0,
      };
      const beforeReady = await probeRuntimeReadiness(["codex-app-server"], beforeDeps);
      expect(beforeReady["codex-app-server"].state).toBe(HOST_IS_WIN ? "unknown" : "missing_cli");

      // Now install fake codex into ~/.anet-tools/codex-cli
      const liveRoot = managedRuntimeToolRoot(home, "codex", HOST);
      const binDir = managedRuntimeToolBinDir(home, "codex", HOST);
      writeFakeCodexBin(liveRoot, "codex-cli 0.177.4");

      // After install: BOTH minimalEnv (child node spawn) AND realReadinessDeps automatically include binDir!
      expect(existingManagedRuntimeToolBinDirs(home, HOST)).toEqual([binDir]);
      const afterEnv = minimalEnv({}, HOST, { HOME: home });
      expect(afterEnv.PATH?.split(pathDelimiter)).toContain(binDir);

      const afterDeps = {
        ...realReadinessDeps({ childEnv: { HOME: home, PATH: "/nonexistent-bin" }, platform: HOST, daemonEnv: HOST_DAEMON_ENV_BASE }),
        httpHead: async () => "reachable" as const,
        codexSharedCount: () => 0,
      };
      expect(afterDeps.childEnv.PATH?.split(pathDelimiter)).toContain(binDir);
      const afterReady = await probeRuntimeReadiness(["codex-app-server"], afterDeps);
      if (HOST_IS_WIN) {
        // codex-app-server stays daemon-unsupported on native Windows (#6238); PATH auto-discovery itself is
        // asserted above for both envs, and the dsh readiness path end-to-end is covered by the #81 test below.
        expect(afterReady["codex-app-server"].ok).toBe(false);
        expect(afterReady["codex-app-server"].state).toBe("unknown");
      } else {
        expect(afterReady["codex-app-server"].state).toBe("ready");
        expect(afterReady["codex-app-server"].ok).toBe(true);
        expect(afterReady["codex-app-server"].version).toBe("0.177.4");
      }
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("createRuntimeReadinessMonitor.refreshNow guarantees a fresh post-install probe even if an older probe was already in flight", async () => {
    let cliInstalled = false;
    let releaseFirstExec!: () => void;
    let probePass = 0;
    const changes: string[] = [];

    const mon = createRuntimeReadinessMonitor({
      runtimes: () => ["codex-app-server"],
      deps: () => {
        const pass = ++probePass;
        return {
          platform: "linux",
          home: "/tmp/fake-home",
          childEnv: { HOME: "/tmp/fake-home", PATH: "/usr/bin" },
          daemonEnv: {},
          fileExists: (p) => p.replace(/\\/g, "/").endsWith(".codex/auth.json"), // host join() may use "\" on Windows
          // Pass 1 sees a broken CLI (slow execVersion returning error); Pass 2 sees installed v0.177.4
          resolveOnPath: () => (pass === 1 || cliInstalled ? "/tmp/fake-home/.anet-tools/codex-cli/node_modules/.bin/codex" : null),
          execVersion: async () => {
            if (pass === 1) {
              await new Promise<void>((r) => { releaseFirstExec = r; });
              return { kind: "error" as const };
            }
            return { kind: "ok" as const, stdout: "codex-cli 0.177.4\n" };
          },
          httpHead: async () => "reachable" as const,
          codexSharedCount: () => 0,
          now: () => Date.now(),
        };
      },
      onChange: (r) => changes.push(r["codex-app-server"].state),
    });

    // Kick off stale probe Pass 1 (will block on releaseFirstExec)
    const p1 = mon.runOnce();
    // While Pass 1 is still in flight, install completes and calls refreshNow()
    cliInstalled = true;
    const pRefresh = mon.refreshNow();
    // Release Pass 1 -> resolves as missing_cli, then refreshNow() MUST run Pass 2 -> ready!
    releaseFirstExec();
    await p1;
    const refreshed = await pRefresh;
    expect(probePass).toBe(2);
    expect(refreshed?.["codex-app-server"].state).toBe("ready");
    expect(refreshed?.["codex-app-server"].version).toBe("0.177.4");
    expect(changes).toEqual(["missing_cli", "ready"]);
    mon.stop();
  });
});

describe("#6197 doorbell ops (runtime_install_start / read / runtime_readiness_refresh) & daemon_capabilities", () => {
  test("processes all 3 doorbell ops on host_supervisor and fails closed on non-daemon nodes", async () => {
    const home = mkdtempSync(join(tmpdir(), "anet-rinst-doorbell-"));
    try {
      let refreshCount = 0;
      const installer = createRuntimeInstaller({
        home,
        platform: HOST,
        daemonEnv: HOST_DAEMON_ENV_BASE,
        runNpmInstall: async (inv) => {
          const stageDir = inv.args[inv.args.indexOf("--prefix") + 1];
          writeFakeCodexBin(stageDir, "codex-cli 0.177.4");
          return { ok: true };
        },
        onInstallSuccess: async () => {
          refreshCount += 1;
        },
      });

      const queue: RulesFileRequest[] = [
        { request_id: "ri_start_1", op: "runtime_install_start", content: JSON.stringify({ runtime: "codex" }) },
        { request_id: "ri_bad_rt", op: "runtime_install_start", content: JSON.stringify({ runtime: "claude" }) },
        { request_id: "ri_refresh_1", op: "runtime_readiness_refresh", content: "{}" },
      ];
      const acks: Array<Record<string, unknown>> = [];

      const handled = await processRulesFileRequests({
        runtime: "codex",
        workDir: home,
        log: () => {},
        warn: () => {},
        runtimeInstaller: installer,
        onRuntimeReadinessRefresh: async () => {
          refreshCount += 1;
          return { "codex-app-server": { ok: true, state: "ready", version: "0.177.4", reason: "ok", checked_at: "2026-12-13T00:00:00.000Z" } };
        },
        callCommHub: async (method, params) => {
          if (method === "get_rules_file_request") return { request: queue.shift() ?? null };
          if (method === "ack_rules_file_request") {
            acks.push(params);
            return { ok: true };
          }
          return { ok: true };
        },
      });

      expect(handled).toBe(3);
      // 1) runtime_install_start acked done immediately
      expect(acks[0].request_id).toBe("ri_start_1");
      expect(acks[0].status).toBe("done");
      expect(acks[0].file_name).toBe("runtime-install");
      const startedBody = JSON.parse(String(acks[0].content));
      expect(startedBody.ok).toBe(true);
      expect(startedBody.request_id).toBe("ri_start_1");
      expect(startedBody.runtime).toBe("codex");
      expect(["installing", "verifying", "succeeded"]).toContain(startedBody.state);

      // 2) invalid runtime acked failed
      expect(acks[1].request_id).toBe("ri_bad_rt");
      expect(acks[1].status).toBe("failed");
      expect(acks[1].file_name).toBe("runtime-install");
      expect(String(acks[1].error)).toContain("unsupported_runtime");

      // 3) runtime_readiness_refresh acked done with readiness
      expect(acks[2].request_id).toBe("ri_refresh_1");
      expect(acks[2].status).toBe("done");
      expect(acks[2].file_name).toBe("runtime-readiness");
      expect(JSON.parse(String(acks[2].content)).runtime_readiness["codex-app-server"].state).toBe("ready");

      // Wait for async install to succeed, then read via doorbell
      await waitForJobState(() => installer.read("ri_start_1"), ["succeeded", "failed"]);
      expect(refreshCount).toBeGreaterThanOrEqual(2); // 1 from onInstallSuccess + 1 from refresh doorbell

      const readQueue: RulesFileRequest[] = [
        { request_id: "ri_read_1", op: "runtime_install_read", content: JSON.stringify({ request_id: "ri_start_1" }) },
      ];
      const readAcks: Array<Record<string, unknown>> = [];
      await processRulesFileRequests({
        runtime: "codex",
        workDir: home,
        log: () => {},
        warn: () => {},
        runtimeInstaller: installer,
        callCommHub: async (method, params) => {
          if (method === "get_rules_file_request") return { request: readQueue.shift() ?? null };
          if (method === "ack_rules_file_request") {
            readAcks.push(params);
            return { ok: true };
          }
          return { ok: true };
        },
      });
      expect(readAcks[0].status).toBe("done");
      expect(JSON.parse(String(readAcks[0].content))).toEqual({
        ok: true,
        request_id: "ri_start_1",
        runtime: "codex",
        state: "succeeded",
        stage: "done",
        version: "0.177.4",
      });

      // Non-daemon node without runtimeInstaller rejects cleanly
      const nonDaemonQueue: RulesFileRequest[] = [
        { request_id: "nd_1", op: "runtime_install_start", content: JSON.stringify({ runtime: "codex" }) },
        { request_id: "nd_2", op: "runtime_readiness_refresh", content: "{}" },
      ];
      const nonDaemonAcks: Array<Record<string, unknown>> = [];
      await processRulesFileRequests({
        runtime: "codex",
        workDir: home,
        log: () => {},
        warn: () => {},
        callCommHub: async (method, params) => {
          if (method === "get_rules_file_request") return { request: nonDaemonQueue.shift() ?? null };
          if (method === "ack_rules_file_request") {
            nonDaemonAcks.push(params);
            return { ok: true };
          }
          return { ok: true };
        },
      });
      expect(nonDaemonAcks[0].status).toBe("failed");
      expect(nonDaemonAcks[0].file_name).toBe("runtime-install");
      expect(nonDaemonAcks[1].status).toBe("failed");
      expect(nonDaemonAcks[1].file_name).toBe("runtime-readiness");

      installer.close();
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("attachRuntimeInstallCapability only populates host_supervisor snapshots & cli.ts wires capability + shutdown cleanly", () => {
    const memberSnap = buildConfigSnapshot({ role: "member" }, false, 1);
    expect(attachRuntimeInstallCapability(memberSnap, undefined)).toBe(memberSnap);
    expect(memberSnap.daemon_capabilities).toBeUndefined();

    const daemonSnap = buildConfigSnapshot({ role: "host_supervisor", runtimes_supported: ["codex-app-server", "deepseek-harness-acp"] }, false, 1);
    const withCap = attachRuntimeInstallCapability(daemonSnap, INSTALLABLE_RUNTIMES, { platform: "linux", env: {} });
    expect(withCap.daemon_capabilities?.runtime_install_capable).toBe(true);
    expect(withCap.daemon_capabilities?.installable_runtimes).toEqual(["codex", "dsh"]);

    const cli = readFileSync(new URL("../cli.ts", import.meta.url), "utf8");
    expect(cli).toContain("let runtimeInstaller: RuntimeInstaller | null = null;");
    expect(cli).toContain("attachRuntimeInstallCapability(");
    expect(cli).toContain('fileConfig.role === "host_supervisor" ? INSTALLABLE_RUNTIMES : undefined');
    expect(cli).toContain("onRuntimeReadinessRefresh: () => refreshRuntimeReadinessAndPush()");
    expect(cli).toContain("runtimeInstaller?.close();");
    // Ensure declaration precedes rulesFileDeps() usage (zero TDZ)
    expect(cli.indexOf("let runtimeInstaller:")).toBeLessThan(cli.indexOf("function rulesFileDeps()"));
  });
});

describe("#81 dsh (@deepseek-ai/dsh) isolated installer, readiness discovery & zero-shell Windows verify", () => {
  test("installs @deepseek-ai/dsh into ~/.anet-tools/dsh-cli, verifies dsh --version, auto-discovers PATH & updates deepseek-harness-acp readiness", async () => {
    const home = mkdtempSync(join(tmpdir(), "anet-rinst-dsh-"));
    try {
      mkdirSync(join(home, ".dsh"), { recursive: true });
      writeFileSync(join(home, ".dsh", ".credentials.yaml"), "version: 1\nrefs:\n  DEEPSEEK_API_KEY: test-key\n");

      // Before install: deepseek-harness-acp reports missing_cli on isolated PATH
      const beforeDeps = {
        ...realReadinessDeps({ childEnv: { HOME: home, PATH: "/nonexistent-bin" }, platform: HOST, daemonEnv: DSH_WIN_GATE_ENV }),
        httpHead: async () => "reachable" as const,
        codexSharedCount: () => 0,
      };
      const beforeReady = await probeRuntimeReadiness(["deepseek-harness-acp"], beforeDeps);
      expect(beforeReady["deepseek-harness-acp"].state).toBe("missing_cli");

      const seenInvocations: NpmExecInvocation[] = [];
      const hookEvents: Array<{ runtime: string; version: string; binDir: string }> = [];
      const installer = createRuntimeInstaller({
        home,
        platform: HOST,
        daemonEnv: { ...HOST_DAEMON_ENV_BASE, HOME: home, PATH: process.env.PATH, DEEPSEEK_API_KEY: "sk-never-pass-to-npm" },
        runNpmInstall: async (inv) => {
          seenInvocations.push(inv);
          const stageDir = inv.args[inv.args.indexOf("--prefix") + 1];
          // Windows: the `.cmd` shim deliberately exits 1, so BOTH the installer verify and the readiness
          // probe below must take the zero-shell `node.exe lib/bin.js` path PR 1's isolated install relies on.
          writeFakeCliBin(stageDir, "dsh", "dsh 0.4.0-rc.2", HOST_IS_WIN ? 1 : 0);
          if (HOST_IS_WIN) writeFakeDshJsEntry(stageDir, "dsh 0.4.0-rc.2"); // -> `node.exe lib/bin.js --version`, shell: false
          return { ok: true };
        },
        onInstallSuccess: (info) => {
          hookEvents.push(info);
        },
      });

      const started = installer.start("dsh", "ri_dsh_1");
      expect(started.ok).toBe(true);
      if (!started.ok) return;
      expect(started.runtime).toBe("dsh");
      expect(started.request_id).toBe("ri_dsh_1");

      const done = await waitForJobState(() => installer.read("ri_dsh_1"), ["succeeded", "failed"]);
      expect(done.ok).toBe(true);
      if (!done.ok) return;
      expect(done.state).toBe("succeeded");
      expect(done.stage).toBe("done");
      expect(done.version).toBe("0.4.0-rc.2");

      // Zero-shell npm argv + secret stripped from installer env
      expect(seenInvocations).toHaveLength(1);
      expect(seenInvocations[0].command).toBe("npm");
      expect(seenInvocations[0].args[seenInvocations[0].args.length - 1]).toBe("@deepseek-ai/dsh");
      expect(seenInvocations[0].env.DEEPSEEK_API_KEY).toBeUndefined();

      const expectedBinDir = managedRuntimeToolBinDir(home, "dsh", HOST);
      expect(hookEvents).toEqual([{ runtime: "dsh", version: "0.4.0-rc.2", binDir: expectedBinDir }]);
      expect(existingManagedRuntimeToolBinDirs(home, HOST)).toEqual([expectedBinDir]);
      expect(minimalEnv({}, HOST, { HOME: home }).PATH?.split(pathDelimiter)).toContain(expectedBinDir);

      // Post-install readiness automatically discovers ~/.anet-tools/dsh-cli/node_modules/.bin/dsh
      const afterDeps = {
        ...realReadinessDeps({ childEnv: { HOME: home, PATH: "/nonexistent-bin" }, platform: HOST, daemonEnv: DSH_WIN_GATE_ENV }),
        httpHead: async () => "reachable" as const,
        codexSharedCount: () => 0,
      };
      const afterReady = await probeRuntimeReadiness(["deepseek-harness-acp"], afterDeps);
      expect(afterReady["deepseek-harness-acp"].state).toBe("ready");
      expect(afterReady["deepseek-harness-acp"].ok).toBe(true);
      expect(afterReady["deepseek-harness-acp"].version).toBe("0.4.0-rc.2");

      installer.close();
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("resolveStagedVerifyCommand uses node.exe + @deepseek-ai/dsh/lib/bin.js with shell: false on Windows", () => {
    const stageDir = "C:\\Users\\dev\\.anet-tools\\.dsh-cli.staging-1";
    const cmdBin = `${stageDir}\\node_modules\\.bin\\dsh.cmd`;
    const expectedJs = `${stageDir}\\node_modules\\@deepseek-ai\\dsh\\lib\\bin.js`;

    const withJs = resolveStagedVerifyCommand(
      cmdBin,
      stageDir,
      "dsh",
      "win32",
      "C:\\Program Files\\nodejs\\node.exe",
      (p) => p === expectedJs,
    );
    expect(withJs).toEqual({
      command: "C:\\Program Files\\nodejs\\node.exe",
      args: [expectedJs, "--version"],
      shell: false,
    });

    const posixCmd = resolveStagedVerifyCommand(
      "/home/user/.anet-tools/.dsh-cli.staging-1/node_modules/.bin/dsh",
      "/home/user/.anet-tools/.dsh-cli.staging-1",
      "dsh",
      "linux",
      "/usr/local/bin/node",
      () => true,
    );
    expect(posixCmd).toEqual({
      command: "/home/user/.anet-tools/.dsh-cli.staging-1/node_modules/.bin/dsh",
      args: ["--version"],
      shell: false,
    });
  });
});
