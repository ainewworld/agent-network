// DeepSeek Harness (`@deepseek-ai/dsh` / `dsh --profile acp`) spawn-side readiness probe.
//
// Read-only version probe via `dsh --version` with a short in-process TTL cache
// so turns do not repeatedly pay subprocess spawn overhead while still surfacing
// missing-binary (ENOENT) and broken-install errors clearly.
import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync } from "node:fs";
import { dirname, isAbsolute, join, win32 as win32Path } from "node:path";
import { withWindowsChildPath } from "../../shared/windows-child-env.js";

export interface DshReadiness {
  ok: boolean;
  bin: string;
  version: string | null;
  /** True when the `dsh` executable itself was not found (ENOENT). */
  missingBinary?: boolean;
  message: string;
  /** Short plain-Chinese user-facing reply; raw diagnostics remain in node logs. */
  userReplyText?: string;
}

/** Default in-process TTL for successful `checkDshReadiness()` probes (5 minutes). */
export const DSH_READINESS_CACHE_TTL_MS = 5 * 60_000;

export interface CheckDshReadinessOptions {
  /** Bypass the in-process success cache and run a fresh `dsh --version` probe. */
  bypassCache?: boolean;
  /** Override cache TTL in ms (default 5 minutes). */
  ttlMs?: number;
  /** Injectable clock for deterministic unit tests. */
  now?: () => number;
  /** Injectable env override for tests. */
  env?: Record<string, string | undefined>;
  /** Probe timeout in ms (default 15_000). */
  timeoutMs?: number;
}

interface ReadinessCacheEntry {
  key: string;
  expiresAt: number;
  result: DshReadiness;
}

let readinessCache: ReadinessCacheEntry | null = null;

/** Clear the in-process `checkDshReadiness()` success cache (for tests or after upgrades). */
export function clearDshReadinessCache(): void {
  readinessCache = null;
}

/** Resolve the `dsh` CLI binary (`DSH_BIN` override or `"dsh"` on PATH). */
export function dshBinary(env: Record<string, string | undefined> = process.env): string {
  const override = env.DSH_BIN?.trim();
  return override || "dsh";
}

export interface DshLaunchCommand {
  command: string;
  args: string[];
}

/**
 * Resolve how to spawn `dsh` across POSIX and native Windows (`win32`).
 *
 * On Windows, `npm i -g @deepseek-ai/dsh` creates a `dsh.cmd` batch shim; Node.js
 * `spawn()` without `shell: true` rejects `.cmd` files with `EINVAL` (CVE-2024-27980).
 * When a `.cmd` shim sits beside `node_modules/@deepseek-ai/dsh/lib/bin.js` — either the
 * `npm i -g` prefix layout (`<prefix>\dsh.cmd` + `<prefix>\node_modules\…`) or the
 * `npm install --prefix <root>` layout the #81 isolated installer produces
 * (`<root>\node_modules\.bin\dsh.cmd` + `<root>\node_modules\…`) — spawn `node.exe`
 * directly on that JS entrypoint so stdio pipes and termination stay clean and the
 * shim never needs `node` on the child PATH.
 */
export function resolveDshLaunchCommand(
  bin: string,
  args: readonly string[],
  opts: {
    platform?: NodeJS.Platform;
    env?: Record<string, string | undefined>;
    execPath?: string;
    exists?: (p: string) => boolean;
  } = {},
): DshLaunchCommand {
  const platform = opts.platform ?? process.platform;
  const execPath = opts.execPath ?? process.execPath;
  if (/\.(?:js|mjs|cjs)$/i.test(bin)) {
    return { command: execPath, args: [bin, ...args] };
  }
  if (platform !== "win32") {
    return { command: bin, args: [...args] };
  }
  const env = opts.env ?? process.env;
  const checkExists = opts.exists ?? ((p: string) => {
    try {
      accessSync(p, constants.F_OK);
      return true;
    } catch {
      return false;
    }
  });
  const pathUtil = win32Path;

  const findShimOnPath = (cmd: string): string | null => {
    if (pathUtil.isAbsolute(cmd) || isAbsolute(cmd)) {
      if (checkExists(cmd)) return cmd;
      for (const ext of [".cmd", ".exe", ".bat"]) {
        if (!cmd.toLowerCase().endsWith(ext) && checkExists(`${cmd}${ext}`)) return `${cmd}${ext}`;
      }
      return null;
    }
    const rawPath = env.PATH ?? env.Path ?? "";
    const dirs = rawPath.split(";").filter(Boolean);
    const exts = /\.(?:cmd|exe|bat|js|mjs|cjs)$/i.test(cmd) ? [""] : [".cmd", ".exe", ".bat", ""];
    for (const dir of dirs) {
      for (const ext of exts) {
        const candidate = pathUtil.join(dir, `${cmd}${ext}`);
        if (checkExists(candidate)) return candidate;
      }
    }
    return null;
  };

  const resolved = findShimOnPath(bin);
  if (resolved && /\.(?:js|mjs|cjs)$/i.test(resolved)) {
    return { command: execPath, args: [resolved, ...args] };
  }
  if (resolved && /\.(?:cmd|bat)$/i.test(resolved)) {
    const dir = pathUtil.dirname(resolved);
    const jsCandidates = [
      // `npm i -g` prefix layout: <prefix>\dsh.cmd beside <prefix>\node_modules\@deepseek-ai\dsh
      pathUtil.join(dir, "node_modules", "@deepseek-ai", "dsh", "lib", "bin.js"),
      join(dirname(resolved), "node_modules", "@deepseek-ai", "dsh", "lib", "bin.js"),
      // `npm install --prefix <root>` layout (#81 isolated installer):
      // <root>\node_modules\.bin\dsh.cmd beside <root>\node_modules\@deepseek-ai\dsh
      pathUtil.join(dir, "..", "@deepseek-ai", "dsh", "lib", "bin.js"),
      join(dirname(resolved), "..", "@deepseek-ai", "dsh", "lib", "bin.js"),
    ];
    for (const jsEntry of jsCandidates) {
      if (checkExists(jsEntry)) {
        return { command: execPath, args: [jsEntry, ...args] };
      }
    }
    return { command: env.ComSpec || "cmd.exe", args: ["/d", "/s", "/c", resolved, ...args] };
  }
  return { command: resolved ?? bin, args: [...args] };
}

/** Extract a semver-like version string from `dsh --version` stdout/stderr. */
export function parseDshVersion(output: string): string | null {
  const match = /(?:^|[^0-9A-Za-z._-])v?(\d+\.\d+\.\d+(?:[-+.][0-9A-Za-z.-]+)?)/.exec(output);
  return match ? match[1]!.slice(0, 64) : null;
}

function buildReadinessCacheKey(bin: string, env: Record<string, string | undefined>): string {
  return JSON.stringify([bin, env.PATH ?? ""]);
}

export function checkDshReadiness(
  bin = dshBinary(),
  opts: CheckDshReadinessOptions = {},
): DshReadiness {
  const baseEnv = opts.env ?? process.env;
  const nowMs = (opts.now ?? Date.now)();
  const ttlMs = opts.ttlMs ?? DSH_READINESS_CACHE_TTL_MS;
  const cacheKey = buildReadinessCacheKey(bin, baseEnv);

  if (
    !opts.bypassCache
    && ttlMs > 0
    && readinessCache
    && readinessCache.key === cacheKey
    && nowMs < readinessCache.expiresAt
  ) {
    return readinessCache.result;
  }

  const env = withWindowsChildPath({ ...baseEnv });
  const launch = resolveDshLaunchCommand(bin, ["--version"], { env });
  const ver = spawnSync(launch.command, launch.args, {
    encoding: "utf8",
    timeout: opts.timeoutMs ?? 15_000,
    env,
  });

  const errCode = (ver.error as NodeJS.ErrnoException | undefined)?.code;
  const missingBinary = errCode === "ENOENT";
  const timedOut = errCode === "ETIMEDOUT";
  const combined = `${ver.stdout ?? ""}\n${ver.stderr ?? ""}`.trim();
  const version = ver.status === 0 ? parseDshVersion(combined) : null;

  if (ver.status === 0 && version) {
    const result: DshReadiness = {
      ok: true,
      bin,
      version,
      message: `DeepSeek Harness CLI ready (${bin} v${version})`,
    };
    if (ttlMs > 0) {
      readinessCache = { key: cacheKey, expiresAt: nowMs + ttlMs, result };
    }
    return result;
  }

  if (missingBinary) {
    return {
      ok: false,
      bin,
      version: null,
      missingBinary: true,
      message: `找不到 DeepSeek Harness CLI（${bin}，ENOENT）；请先安装：npm i -g @deepseek-ai/dsh`,
      userReplyText: "这台机器上找不到 DeepSeek Harness CLI（dsh）。请先安装 @deepseek-ai/dsh 并确认 dsh 在 PATH 中，再重试。",
    };
  }

  if (timedOut) {
    return {
      ok: false,
      bin,
      version: null,
      message: `DeepSeek Harness CLI（${bin} --version）探测超时`,
      userReplyText: "这台机器上的 DeepSeek Harness CLI 启动响应超时，请检查本机环境后再重试。",
    };
  }

  const detail = ver.error?.message || combined.slice(0, 200) || `exit=${String(ver.status)}`;
  return {
    ok: false,
    bin,
    version: null,
    message: `DeepSeek Harness CLI（${bin} --version）未返回有效版本号（${detail}）`,
    userReplyText: "这台机器上的 DeepSeek Harness CLI 未正常响应，读不到版本号。请确认它能正常启动后再重试。",
  };
}
