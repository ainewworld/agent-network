// DeepSeek Harness (`dsh --profile acp`) turn runner.
//
// Reuses agent-node's shared ACP stdio runner + warm session manager with standard
// ACP v1 protocol capabilities:
//   - numeric `protocolVersion: 1`
//   - empty `authMethods: []` skips `authenticate`
//   - `session/resume` instead of `session/load`
//   - `session/set_config_option` (`model` + `reasoning_effort`) with readback + warm hot-switch
//   - `session/close` on discard for clean persistence flush
//   - strict absolute-path normalization for stdio MCP servers (e.g. `commhub_upload`)
//   - runtime-scoped env allowlist (DSH_* & provider keys) without widening Grok/AGY boundaries

import { accessSync, constants } from "node:fs";
import { delimiter, isAbsolute, join, resolve } from "node:path";
import {
  runGrokAcpTurn,
  type AcpMcpServerEntry,
  type GrokAcpTurnOptions,
  type GrokAcpTurnResult,
} from "../grok-build-acp/runtime";
import {
  createAcpWarmSessionManager,
  DEFAULT_ACP_WARM_IDLE_TTL_MS,
  resolveAcpWarmIdleTtlMs,
  type AcpWarmSessionManager,
  type AcpWarmSessionManagerOptions,
} from "../grok-build-acp/warm-session";
import { resolveDshModelOption } from "./model-option";
import { dshBinary, resolveDshLaunchCommand } from "./readiness";

export const DSH_ACP_ARGV = ["--profile", "acp"] as const;

/** Default idle keep-alive TTL for a warm `dsh --profile acp` child process (60 minutes). */
export const DEFAULT_DSH_WARM_IDLE_TTL_MS = DEFAULT_ACP_WARM_IDLE_TTL_MS;

/**
 * Standard ACP v1 `dsh-acp` does not emit Grok's `_x.ai/session/prompt_complete`.
 * Keep a short 50ms tail-drain safety window instead of Grok's legacy 15s wait.
 */
export const DEFAULT_DSH_PROMPT_DRAIN_MS = 50;

/**
 * Runtime-scoped extra env allowlist forwarded ONLY to `deepseek-harness-acp` children.
 * Keeps `COMMHUB_TOKEN` and unrelated host secrets strictly blocked while letting DSH
 * read its home, permission mode, telemetry opt-out, and configured LLM provider keys.
 */
export const DSH_ACP_ALLOWED_ENV_KEYS: ReadonlySet<string> = new Set([
  "DSH_HOME",
  "DSH_BIN",
  "DSH_PERMISSION_MODE",
  "DSH_TELEMETRY_DISABLED",
  "DSH_TELEMETRY_MODE",
  "DSH_TELEMETRY_OTLP_URL",
  "DSH_PRIMARY_RUNTIME",
  "DEEPSEEK_API_KEY",
  "DEEPSEEK_BASE_URL",
  "OPENAI_API_KEY",
  "OPENAI_BASE_URL",
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "GEMINI_API_KEY",
  "OPENROUTER_API_KEY",
  "XAI_API_KEY",
  "GROQ_API_KEY",
]);

export function resolveDshWarmIdleTtlMs(env: NodeJS.ProcessEnv = process.env): number {
  return resolveAcpWarmIdleTtlMs(env.ANET_DSH_WARM_IDLE_TTL_MS, DEFAULT_DSH_WARM_IDLE_TTL_MS);
}

export function createDshWarmSessionManager(
  opts: AcpWarmSessionManagerOptions = {},
): AcpWarmSessionManager {
  return createAcpWarmSessionManager({
    ...opts,
    idleTtlMs: opts.idleTtlMs ?? resolveDshWarmIdleTtlMs(),
  });
}

let defaultDshWarmSession: AcpWarmSessionManager | null = null;

/** Process-wide default warm keep-alive manager reused by `cli.ts` `processWithDeepSeekHarness`. */
export function getDefaultDshWarmSession(): AcpWarmSessionManager {
  if (!defaultDshWarmSession || defaultDshWarmSession.isClosed()) {
    defaultDshWarmSession = createDshWarmSessionManager();
  }
  return defaultDshWarmSession;
}

/** Evict the currently warm DSH child (e.g. session reset / hot-secret rotation). */
export async function invalidateDshWarmSession(reason?: string): Promise<void> {
  if (!defaultDshWarmSession) return;
  await defaultDshWarmSession.invalidate(reason);
}

/** Permanently close the warm DSH child on node shutdown with zero orphan processes. */
export async function closeDshWarmSession(reason?: string): Promise<void> {
  const mgr = defaultDshWarmSession;
  defaultDshWarmSession = null;
  if (!mgr) return;
  await mgr.close(reason);
}

/** Build `dsh` argv for the shipped `acp` profile plus any optional `--patch` overlays. */
export function buildDshAcpArgv(patchPaths?: readonly string[]): string[] {
  const argv: string[] = [...DSH_ACP_ARGV];
  if (patchPaths) {
    for (const raw of patchPaths) {
      const trimmed = raw.trim();
      if (trimmed) argv.push("--patch", trimmed);
    }
  }
  return argv;
}

function resolveExecutableOnPath(
  cmd: string,
  pathEnv: string | undefined,
  platform: NodeJS.Platform = process.platform,
): string | null {
  if (!cmd || isAbsolute(cmd)) return cmd || null;
  const dirs = (pathEnv ?? "").split(delimiter).filter(Boolean);
  const exts = platform === "win32"
    ? (process.env.PATHEXT ?? ".EXE;.CMD;.BAT;.COM").split(";").filter(Boolean)
    : [""];
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = join(dir, ext && !cmd.toLowerCase().endsWith(ext.toLowerCase()) ? `${cmd}${ext}` : cmd);
      try {
        accessSync(candidate, platform === "win32" ? constants.F_OK : constants.X_OK);
        return candidate;
      } catch {
        /* try next */
      }
    }
  }
  return null;
}

/**
 * `dsh-acp` validates `isAbsolute(server.command)` for every stdio MCP server and
 * rolls back `session/new` when invalid. Resolve bare command names (e.g. `"bun"`
 * in source dev mode) against `PATH`; drop and warn if unresolvable so the core
 * `commhub` HTTP MCP server can still mount.
 */
export function normalizeDshMcpServers(
  servers: readonly AcpMcpServerEntry[] | undefined,
  opts: {
    pathEnv?: string;
    platform?: NodeJS.Platform;
    warn?: (msg: string) => void;
    resolveCmd?: (cmd: string) => string | null;
  } = {},
): AcpMcpServerEntry[] | undefined {
  if (!servers) return undefined;
  const out: AcpMcpServerEntry[] = [];
  for (const entry of servers) {
    if ("type" in entry) {
      out.push(entry);
      continue;
    }
    if (isAbsolute(entry.command)) {
      out.push(entry);
      continue;
    }
    const resolved = opts.resolveCmd
      ? opts.resolveCmd(entry.command)
      : resolveExecutableOnPath(entry.command, opts.pathEnv ?? process.env.PATH, opts.platform);
    if (resolved && isAbsolute(resolved)) {
      out.push({ ...entry, command: resolved });
    } else {
      opts.warn?.(
        `[deepseek-harness] skipping stdio MCP server "${entry.name}": command "${entry.command}" could not be resolved to an absolute path (required by dsh-acp)`,
      );
    }
  }
  return out;
}

export type DshTurnOptions = Omit<
  GrokAcpTurnOptions,
  | "argv"
  | "enforceModelReadback"
  | "trustSetModelResult"
  | "skipAuthenticateIfEmpty"
  | "resumeMethod"
  | "disableBackendToolsHint"
  | "modelConfigStrategy"
  | "resolveConfigOptionModel"
  | "sendSessionCloseOnDiscard"
  | "extraAllowedEnvKeys"
> & {
  /** Override path to `dsh` binary (defaults to `DSH_BIN` or `"dsh"` on PATH). */
  binary?: string;
  /** Optional Cordis `--patch` overlay files applied on top of `--profile acp`. */
  patchPaths?: readonly string[];
  /** When true, reuse the process-wide default warm session manager (when `warmSession` is omitted). */
  keepAlive?: boolean;
};

export type DshTurnResult = GrokAcpTurnResult;

export async function runDshAcpTurn(opts: DshTurnOptions): Promise<DshTurnResult> {
  const warmSession = opts.warmSession ?? (opts.keepAlive ? getDefaultDshWarmSession() : undefined);
  const absCwd = resolve(opts.cwd ?? process.cwd());
  const normalizedMcp = normalizeDshMcpServers(opts.mcpServers, {
    pathEnv: opts.env?.PATH ?? process.env.PATH,
    warn: opts.warn,
  });

  // For unattended full-access nodes (no explicit tool restriction and autoApprove !== false),
  // default `DSH_PERMISSION_MODE` to `danger-full-access` unless already set by the operator
  // so `dsh-base`'s `workspace-write` + `ask` does not stall or fail inside headless runs.
  const effectivePermissionMode =
    opts.env?.DSH_PERMISSION_MODE
    ?? process.env.DSH_PERMISSION_MODE
    ?? (opts.permissions?.autoApprove === false
      ? "workspace-write"
      : (!opts.permissions?.tools ? "danger-full-access" : "workspace-write"));

  const childEnv: NodeJS.ProcessEnv = {
    ...(opts.env ?? {}),
    DSH_PERMISSION_MODE: effectivePermissionMode,
  };

  const launch = resolveDshLaunchCommand(
    opts.binary ?? dshBinary(),
    buildDshAcpArgv(opts.patchPaths),
    { env: { ...process.env, ...childEnv } },
  );

  return runGrokAcpTurn({
    ...opts,
    cwd: absCwd,
    env: childEnv,
    mcpServers: normalizedMcp,
    warmSession,
    runtimeLabel: opts.runtimeLabel ?? "deepseek-harness",
    binary: launch.command,
    argv: launch.args,
    protocolVersion: 1,
    skipAuthenticateIfEmpty: true,
    resumeMethod: "session/resume",
    disableBackendToolsHint: true,
    modelConfigStrategy: "config_option",
    resolveConfigOptionModel: resolveDshModelOption,
    hotModelSwitch: opts.hotModelSwitch ?? true,
    sendSessionCloseOnDiscard: true,
    drainMs: opts.drainMs ?? DEFAULT_DSH_PROMPT_DRAIN_MS,
    extraAllowedEnvKeys: DSH_ACP_ALLOWED_ENV_KEYS,
  });
}
