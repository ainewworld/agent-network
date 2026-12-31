// Scope: ACP requests made to this client. An ACP program can also run
// internal tools without asking the client; this is not OS isolation.
export interface AcpPermissionPolicy {
  readonly tools?: readonly string[];
  readonly autoApprove: boolean;
}

export function grokAcpPolicy(tools: unknown, skip: unknown): AcpPermissionPolicy {
  // Missing settings preserve legacy behaviour. An explicitly empty list
  // means no tools. Do not reuse the Claude preset or its injected Read.
  const list = tools === undefined || tools === "all" ? undefined
    : Array.isArray(tools) ? tools : typeof tools === "string" ? tools.split(",") : [];
  return {
    tools: list?.filter((t): t is string => typeof t === "string")
      .map(t => t.trim()).filter(Boolean).sort(),
    autoApprove: skip === undefined || skip === true,
  };
}

function permits(policy: AcpPermissionPolicy | undefined, tool: string): boolean {
  return !policy?.tools || policy.tools.includes(tool);
}

export function acpFileCapabilities(policy?: AcpPermissionPolicy) {
  return {
    readTextFile: permits(policy, "Read"),
    writeTextFile: policy?.autoApprove !== false && permits(policy, "Write"),
  };
}

function mayApproveByTitle(policy: AcpPermissionPolicy, title: unknown): boolean {
  if (typeof title !== "string") return false;
  const name = title.trim().toLowerCase();
  if (!name) return false;
  if (policy.tools?.some((t) => t.toLowerCase() === name)) return true;
  if (name === "bash" || name === "pwsh" || name === "shell" || name === "run_code" || name.startsWith("job_")) {
    return permits(policy, "Bash");
  }
  if (name === "read" || name === "read_file" || name === "view_file" || name === "list_dir") {
    return permits(policy, "Read");
  }
  if (name === "write" || name === "write_file" || name === "create_file") {
    return permits(policy, "Write");
  }
  if (name === "edit" || name === "str_replace_editor" || name === "edit_file" || name === "apply_patch") {
    return permits(policy, "Edit");
  }
  if (name === "grep" || name === "search" || name === "ripgrep") {
    return permits(policy, "Grep");
  }
  if (name === "glob" || name === "find" || name === "find_files") {
    return permits(policy, "Glob");
  }
  if (name === "web_fetch" || name === "webfetch") return permits(policy, "WebFetch");
  if (name === "web_search" || name === "websearch") return permits(policy, "WebSearch");
  return false;
}

function mayApprove(policy: AcpPermissionPolicy, kind: unknown, toolTitle?: unknown): boolean {
  if (!policy.autoApprove) return false;
  if (!policy.tools) return true;
  switch (kind) {
    case "read": return permits(policy, "Read");
    case "execute": return permits(policy, "Bash");
    case "fetch": return permits(policy, "WebFetch");
    // A coarse kind cannot distinguish the individual tools in the pair.
    case "edit": return permits(policy, "Write") && permits(policy, "Edit");
    case "search": return permits(policy, "Grep") && permits(policy, "Glob");
    case undefined:
    case null:
    case "other":
      return mayApproveByTitle(policy, toolTitle);
    default: return false;
  }
}

export function acpPermissionDecision(
  policy: AcpPermissionPolicy,
  kind: unknown,
  options: ReadonlyArray<Record<string, unknown>>,
  toolTitle?: unknown,
) {
  const select = (wanted: string) => options.find(option => option.kind === wanted
    && typeof option.optionId === "string" && option.optionId.length > 0
    && !options.some(other => other.optionId === option.optionId && other.kind !== wanted));
  const once = mayApprove(policy, kind, toolTitle) ? select("allow_once") : undefined;
  const selected = once ?? select("reject_once");
  return selected
    ? { outcome: { outcome: "selected", optionId: selected.optionId } }
    : { outcome: { outcome: "cancelled" } };
}
