// Pure parser & resolver for DeepSeek Harness (`dsh --profile acp`) ACP `configOptions`.
//
// `dsh-acp` advertises provider-grouped select choices on `configOptions` with
// `id: "model"` and opaque values encoded as `JSON.stringify([provider, model])`
// (see `deepseek-harness/packages/acp/acp/src/model-control.ts`).

export interface DshModelChoice {
  /** Opaque ACP `session/set_config_option` value (e.g. `["deepseek-official","deepseek-v4-pro"]`). */
  value: string;
  /** Provider route id when decoded from tuple value or group header. */
  provider?: string;
  /** Exact model id within the provider route. */
  model: string;
  /** Human-readable canonical `provider/model` label (or raw model when provider is absent). */
  canonicalModel: string;
  /** Display name advertised by DSH. */
  name: string;
}

export type ResolveDshModelResult =
  | { value: string; canonicalModel: string; available: string[] }
  | { error: string; available: string[] };

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function decodeTupleValue(raw: string): { provider: string; model: string } | null {
  try {
    const parsed = JSON.parse(raw);
    if (
      Array.isArray(parsed)
      && parsed.length === 2
      && typeof parsed[0] === "string"
      && typeof parsed[1] === "string"
      && parsed[0].length > 0
      && parsed[1].length > 0
    ) {
      return { provider: parsed[0], model: parsed[1] };
    }
  } catch {
    /* non-JSON opaque value */
  }
  return null;
}

/** Format an opaque DSH ACP model option value as `provider/model` when possible. */
export function formatDshModelValue(rawValue: string): string {
  const tuple = decodeTupleValue(rawValue);
  return tuple ? `${tuple.provider}/${tuple.model}` : rawValue;
}

/** Extract all selectable model choices and the current model value from ACP `configOptions`. */
export function extractDshModelChoices(configOptions: readonly unknown[] | undefined): {
  currentValue?: string;
  currentCanonical?: string;
  choices: DshModelChoice[];
} {
  if (!Array.isArray(configOptions)) return { choices: [] };
  const modelOpt = configOptions
    .map(asRecord)
    .find((opt) => opt && (opt.id === "model" || opt.category === "model"));
  if (!modelOpt) return { choices: [] };

  const currentValue = typeof modelOpt.currentValue === "string" ? modelOpt.currentValue : undefined;
  const choices: DshModelChoice[] = [];
  const rawOptions = Array.isArray(modelOpt.options) ? modelOpt.options : [];

  const pushEntry = (entry: Record<string, unknown>, groupProvider?: string) => {
    const value = typeof entry.value === "string" ? entry.value : "";
    if (!value) return;
    const tuple = decodeTupleValue(value);
    const provider = tuple?.provider ?? groupProvider;
    const model = tuple?.model ?? value;
    const canonicalModel = provider ? `${provider}/${model}` : model;
    const name = typeof entry.name === "string" && entry.name.trim() ? entry.name.trim() : canonicalModel;
    choices.push({ value, provider, model, canonicalModel, name });
  };

  for (const item of rawOptions) {
    const rec = asRecord(item);
    if (!rec) continue;
    if (Array.isArray(rec.options)) {
      const groupId = typeof rec.group === "string" && rec.group.trim() ? rec.group.trim() : undefined;
      for (const child of rec.options) {
        const childRec = asRecord(child);
        if (childRec) pushEntry(childRec, groupId);
      }
    } else {
      pushEntry(rec);
    }
  }

  return {
    currentValue,
    currentCanonical: currentValue ? formatDshModelValue(currentValue) : undefined,
    choices,
  };
}

/**
 * Resolve a configured model string (`provider/model`, opaque JSON tuple, or bare `modelId`)
 * against the live ACP `configOptions` advertised by `dsh --profile acp`.
 */
export function resolveDshModelOption(
  configOptions: readonly unknown[],
  requestedModel: string,
): ResolveDshModelResult {
  const requested = requestedModel.trim();
  const { choices } = extractDshModelChoices(configOptions);
  const available = choices.map((c) => c.canonicalModel);

  if (!requested) {
    return { error: "empty model id", available };
  }
  if (choices.length === 0) {
    return {
      error: "DeepSeek Harness ACP advertised no selectable model options (check DEEPSEEK_API_KEY or ~/.dsh/.credentials.yaml)",
      available,
    };
  }

  // 1. Exact opaque value match (e.g. `["deepseek-official","deepseek-v4-pro"]`).
  const byValue = choices.find((c) => c.value === requested);
  if (byValue) {
    return { value: byValue.value, canonicalModel: byValue.canonicalModel, available };
  }

  // 2. Exact `provider/model` match.
  const byCanonical = choices.find((c) => c.canonicalModel === requested);
  if (byCanonical) {
    return { value: byCanonical.value, canonicalModel: byCanonical.canonicalModel, available };
  }

  // 3. Bare model id match (when configured without `provider/` prefix).
  if (!requested.includes("/")) {
    const matches = choices.filter((c) => c.model === requested);
    if (matches.length === 1) {
      return { value: matches[0]!.value, canonicalModel: matches[0]!.canonicalModel, available };
    }
    if (matches.length > 1) {
      const official = matches.find((c) => c.provider === "deepseek-official");
      if (official) {
        return { value: official.value, canonicalModel: official.canonicalModel, available };
      }
      return {
        error: `model "${requested}" matches multiple providers (${matches.map((m) => m.canonicalModel).join(", ")}); specify provider/model explicitly`,
        available,
      };
    }
  }

  return {
    error: `model "${requested}" is not in the advertised DeepSeek Harness catalog`,
    available,
  };
}
