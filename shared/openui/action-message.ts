// Turns an OpenUI action event into the message the agent receives.
// Following OpenUI's conversation-history guidance, the label alone is not enough:
// the form values behind a "Submit" are what the model needs.

export const ACTION_PREFIX = "[OpenUI]";

const ALLOWED_URL_PROTOCOLS = new Set(["https:", "http:", "mailto:"]);

export interface ActionLike {
  type: string;
  params?: Record<string, unknown>;
  humanFriendlyMessage: string;
  formState?: Record<string, unknown>;
  formName?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/** Allows only safe external URL schemes for @OpenUrl actions. */
export function isAllowedExternalUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return ALLOWED_URL_PROTOCOLS.has(parsed.protocol.toLowerCase());
  } catch {
    return false;
  }
}

/** Field entries are stored as `{ value, componentType }`; keep only the values. */
function fieldValues(fields: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, entry] of Object.entries(fields)) {
    out[name] = isRecord(entry) && "value" in entry ? entry.value : entry;
  }
  return out;
}

/** Reduces the renderer's raw form state to plain `{ field: value }` maps. */
export function summarizeFormState(
  formState: Record<string, unknown> | undefined,
  formName: string | undefined,
): Record<string, unknown> | null {
  if (!formState) return null;
  const forms: Record<string, unknown> = {};
  const variables: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(formState)) {
    if (key.startsWith("$")) variables[key] = value;
    else if (isRecord(value)) forms[key] = fieldValues(value);
  }
  let summary: Record<string, unknown> = {};
  if (formName && isRecord(forms[formName])) {
    summary = forms[formName] as Record<string, unknown>;
  } else {
    const names = Object.keys(forms);
    // Fields outside any Form live under one implicit entry; flatten a single form.
    summary = names.length === 1 ? (forms[names[0]] as Record<string, unknown>) : forms;
  }
  if (Object.keys(variables).length > 0) summary = { ...summary, ...variables };
  return Object.keys(summary).length > 0 ? summary : null;
}

export function actionToMessage(event: ActionLike): string {
  const lines = [`${ACTION_PREFIX} ${event.humanFriendlyMessage}`.trim()];
  const context = event.params?.context;
  if (context !== undefined && context !== null && context !== "") {
    lines.push(`Context: ${typeof context === "string" ? context : safeJson(context)}`);
  }
  const values = summarizeFormState(event.formState, event.formName);
  if (values) lines.push(`Form values: ${safeJson(values)}`);
  return lines.join("\n");
}

/** Picks a backtick fence longer than any backtick run inside `code` so the block cannot break out. */
function safeBacktickFence(code: string): string {
  let longest = 2;
  for (const match of code.matchAll(/`+/g)) {
    if (match[0].length > longest) longest = match[0].length;
  }
  return "`".repeat(longest + 1);
}

/** Sends the parser's errors back to the agent so it can rewrite the block. */
export function repairMessage(code: string, errors: { code: string; message: string }[]): string {
  const list = errors.map((error) => `- ${error.code}: ${error.message}`).join("\n");
  const fence = safeBacktickFence(code);
  return `${ACTION_PREFIX} The last OpenUI block did not render cleanly. Fix it and send the corrected block.\n\nErrors:\n${list}\n\nBlock:\n${fence}openui-lang\n${code}\n${fence}`;
}
