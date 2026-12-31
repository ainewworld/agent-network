// DeepSeek Harness (`@deepseek-ai/dsh` / `deepseek-harness-acp`) CLI helpers for
// `anet doctor`, `anet node create`, `anet node start`, and `anet init` / `setup`.
import { execFileSync } from "node:child_process";

export const DSH_CLI_INSTALL_CMD = "npm i -g @deepseek-ai/dsh";

export function dshCliBinary(env: Record<string, string | undefined> = process.env): string {
  return env.DSH_BIN?.trim() || "dsh";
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

export function probeDshCli(deps: ProbeDshCliDeps = {}): DshDoctorProbeResult {
  const bin = dshCliBinary(deps.env ?? process.env);
  const runVersion = deps.execVersion
    ?? ((cmd: string) =>
      String(execFileSync(cmd, ["--version"], { encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"], timeout: 10_000 })));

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
      detail: `not found (needed for deepseek-harness-acp runtime; install: ${DSH_CLI_INSTALL_CMD})`,
    };
  }
}

export function dshMissingCliWarningLines(bin = dshCliBinary()): string[] {
  return [
    `[anet] Warning: ${bin} (DeepSeek Harness CLI) not found in PATH.`,
    `[anet] Install first: ${DSH_CLI_INSTALL_CMD}`,
  ];
}
