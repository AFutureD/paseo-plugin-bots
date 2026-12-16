import { Linking, Platform } from "react-native";

// This plugin typechecks without the DOM library. Declare only what this module uses.
declare const window: {
  open(url: string, target: string, features: string): unknown;
  localStorage?: {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
  };
};

interface DomFile {
  name: string;
  type: string;
  size: number;
}

interface DomFileInput {
  type: string;
  multiple: boolean;
  files: { length: number; [index: number]: DomFile } | null;
  onchange: (() => void) | null;
  click(): void;
}

interface DomFileReader {
  result: string | null;
  onload: (() => void) | null;
  onerror: (() => void) | null;
  readAsDataURL(file: DomFile): void;
}

declare const document: {
  createElement(tag: string): DomFileInput;
};

declare const FileReader: {
  new (): DomFileReader;
};

export interface PickedLocalFile {
  name: string;
  mimeType: string;
  base64: string;
}

const DRAFT_PREFIX = "paseo-plugin-bots:channel-draft:";
const memoryDrafts = new Map<string, string>();

export async function openExternal(url: string): Promise<void> {
  if (Platform.OS === "web") {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  await Linking.openURL(url);
}

export function isDesktopWebPlatform(): boolean {
  return Platform.OS === "web";
}

export function readChannelDraft(channelId: string): string {
  const cached = memoryDrafts.get(channelId);
  if (cached !== undefined) return cached;
  if (Platform.OS === "web") {
    try {
      const stored = window.localStorage?.getItem(`${DRAFT_PREFIX}${channelId}`);
      if (typeof stored === "string") {
        memoryDrafts.set(channelId, stored);
        return stored;
      }
    } catch {
      // Ignore storage quota or private-browsing errors.
    }
  }
  return "";
}

export function writeChannelDraft(channelId: string, text: string): void {
  if (!text) {
    memoryDrafts.delete(channelId);
  } else {
    memoryDrafts.set(channelId, text);
  }
  if (Platform.OS === "web") {
    try {
      if (!text) {
        window.localStorage?.removeItem(`${DRAFT_PREFIX}${channelId}`);
      } else {
        window.localStorage?.setItem(`${DRAFT_PREFIX}${channelId}`, text);
      }
    } catch {
      // Ignore storage errors.
    }
  }
}

/**
 * Guard against CJK IME composition Enter/Arrow/Escape events on web/desktop
 * (matches Raft's `isComposing || keyCode === 229` check).
 */
export function isImeComposingKeyEvent(event: unknown): boolean {
  if (!event || typeof event !== "object") return false;
  const e = event as {
    isComposing?: boolean;
    keyCode?: number;
    nativeEvent?: {
      isComposing?: boolean;
      keyCode?: number;
      key?: string;
    };
  };
  const ne = e.nativeEvent;
  if (e.isComposing || ne?.isComposing) return true;
  if (e.keyCode === 229 || ne?.keyCode === 229) return true;
  if (ne?.key === "Process") return true;
  return false;
}

/**
 * Opens a browser file picker on Web/Desktop Paseo to attach images or files
 * to a channel message. Returns an empty list on non-web platforms.
 */
export function pickLocalFilesWeb(): Promise<PickedLocalFile[]> {
  if (Platform.OS !== "web" || typeof document === "undefined" || typeof FileReader === "undefined") {
    return Promise.resolve([]);
  }
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.onchange = () => {
      const files = input.files;
      if (!files || files.length === 0) {
        resolve([]);
        return;
      }
      const tasks: Promise<PickedLocalFile | null>[] = [];
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        if (!file) continue;
        tasks.push(
          new Promise((resFile) => {
            const reader = new FileReader();
            reader.onload = () => {
              if (typeof reader.result === "string") {
                resFile({
                  name: file.name || "attachment",
                  mimeType: file.type || "application/octet-stream",
                  base64: reader.result,
                });
              } else {
                resFile(null);
              }
            };
            reader.onerror = () => resFile(null);
            reader.readAsDataURL(file);
          }),
        );
      }
      void Promise.all(tasks).then((list) => resolve(list.filter((x): x is PickedLocalFile => Boolean(x))));
    };
    input.click();
  });
}
