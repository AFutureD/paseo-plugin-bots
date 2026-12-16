// Splits an assistant Markdown reply into prose and ```openui-lang blocks.
// Pure and synchronous: the timeline transformer calls it on every streaming update.

export type Segment =
  | { kind: "text"; text: string }
  | { kind: "block"; code: string; complete: boolean };

const OPENUI_TAGS = new Set(["openui-lang", "openui"]);
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

interface OpenFence {
  char: string;
  length: number;
  openui: boolean;
}

function closesFence(line: string, fence: OpenFence): boolean {
  const match = FENCE.exec(line);
  if (!match) return false;
  const marker = match[1];
  return marker[0] === fence.char && marker.length >= fence.length && match[2].trim() === "";
}

/** Normalizes CRLF/CR line endings so fence detection and extracted code stay clean. */
function normalizeNewlines(text: string): string {
  return text.includes("\r") ? text.replace(/\r\n?/g, "\n") : text;
}

/** Fast check: true when the text may contain an OpenUI fence opener, complete or streaming. */
export function hasOpenUiFence(text: string): boolean {
  return /(^|\r?\n) {0,3}(`{3,}|~{3,})\s*openui(-lang)?\b/.test(text);
}

export function splitOpenUi(text: string, streaming: boolean): Segment[] {
  const normalized = normalizeNewlines(text);
  const segments: Segment[] = [];
  let prose: string[] = [];
  let code: string[] = [];
  let fence: OpenFence | null = null;

  const flushProse = () => {
    const joined = prose.join("\n");
    // Drop surrounding blank lines but keep the first line's indentation.
    if (joined.trim() !== "") segments.push({ kind: "text", text: joined.replace(/^(\s*\n)+/, "").trimEnd() });
    prose = [];
  };

  for (const line of normalized.split("\n")) {
    if (fence) {
      if (closesFence(line, fence)) {
        if (fence.openui) {
          segments.push({ kind: "block", code: code.join("\n"), complete: true });
          code = [];
        } else {
          prose.push(line);
        }
        fence = null;
        continue;
      }
      (fence.openui ? code : prose).push(line);
      continue;
    }
    const match = FENCE.exec(line);
    if (match) {
      const info = match[2].trim().split(/\s+/)[0]?.toLowerCase() ?? "";
      // A backtick fence's info string cannot contain backticks; such a line is inline code.
      if (match[1][0] === "`" && match[2].includes("`")) {
        prose.push(line);
        continue;
      }
      fence = { char: match[1][0], length: match[1].length, openui: OPENUI_TAGS.has(info) };
      if (fence.openui) {
        flushProse();
      } else {
        prose.push(line);
      }
      continue;
    }
    prose.push(line);
  }

  if (fence?.openui) {
    // Unclosed block: still streaming, or the agent forgot the closing fence.
    segments.push({ kind: "block", code: code.join("\n"), complete: !streaming });
  }
  flushProse();
  return segments;
}
