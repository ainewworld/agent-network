// DeepSeek Harness (`@deepseek-ai/dsh` / `deepseek-harness-acp`) CLI helpers for
// `anet doctor`, `anet node create`, `anet node start`, and `anet init` / `setup`.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { isAbsolute, win32 as win32Path } from "node:path";

export const DSH_CLI_INSTALL_CMD = "npm i -g @deepseek-ai/dsh";

export function dshCliBinary(env: Record<string, string | undefined> = process.env): string {
  return env.DSH_BIN?.trim() || "dsh";
}

export function isExplicitDshPath(bin: string): boolean {
  return isAbsolute(bin) || win32Path.isAbsolute(bin) || bin.includes("/") || bin.includes("\\");
}

export function parseDshCliVersion(output: string): string | null {
  const m = /(?:^|[^0-9A-Za-z._-])v?(\d+\.\d+\.\d+(?:[-+.][0-9A-Za-z.-]+)?)/.exec(output);
  return m ? m[1]!.slice(0, 64) : null;
}

export interface DshDoctorProbeResult {
  installed: boolean;
  bin: string;
  version: string | null;
  detail: string;
}

export interface ProbeDshCliDeps {
  env?: Record<string, string | undefined>;
  execVersion?: (bin: string) => string;
}

function execDshVersionDefault(cmd: string): string {
  if (/\.(?:js|mjs|cjs)$/i.test(cmd)) {
    return String(execFileSync(process.execPath, [cmd, "--version"], {
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 10_000,
    }));
  }
  if (process.platform === "win32" && /\.(?:cmd|bat)$/i.test(cmd)) {
    return String(execFileSync(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", cmd, "--version"], {
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 10_000,
    }));
  }
  return String(execFileSync(cmd, ["--version"], {
    encoding: "utf-8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 10_000,
  }));
}

export function probeDshCli(deps: ProbeDshCliDeps = {}): DshDoctorProbeResult {
  const bin = dshCliBinary(deps.env ?? process.env);
  const runVersion = deps.execVersion ?? execDshVersionDefault;

  try {
    const raw = runVersion(bin);
    const version = parseDshCliVersion(raw);
    return {
      installed: true,
      bin,
      version,
      detail: version ? `v${version}` : raw.trim().split(/\r?\n/)[0]?.trim() || "installed",
    };
  } catch {
    return {
      installed: false,
      bin,
      version: null,
      detail: `not found (needed for deepseek-harness-acp runtime; install: ${DSH_CLI_INSTALL_CMD} or set DSH_BIN)`,
    };
  }
}

export function hasDshBinary(bin = dshCliBinary(), commandExistsFn?: (name: string) => boolean): boolean {
  if (isExplicitDshPath(bin)) return existsSync(bin);
  return commandExistsFn ? commandExistsFn(bin) : false;
}

export function dshMissingCliWarningLines(bin = dshCliBinary()): string[] {
  return [
    `[anet] Warning: ${bin} (DeepSeek Harness CLI) not found in PATH.`,
    `[anet] Install first: ${DSH_CLI_INSTALL_CMD} (or set DSH_BIN to compiled apps/cli/lib/bin.js)`,
  ];
}
