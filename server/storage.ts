import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { PLUGIN_ID } from "../shared/types.ts";

export function paseoHomeDir(): string {
  return process.env.PASEO_HOME || join(homedir(), ".paseo");
}

export function pluginDataDir(rootOverride?: string): string {
  return rootOverride || join(paseoHomeDir(), "plugin-data", PLUGIN_ID);
}

export function botRootDir(dataDir: string, botId: string): string {
  return join(dataDir, "bots", botId);
}

export function botWorkspaceDir(dataDir: string, botId: string): string {
  return join(botRootDir(dataDir, botId), "workspace");
}

export function botProcDir(dataDir: string, botId: string): string {
  return join(botRootDir(dataDir, botId), "proc");
}

export function botMemoryPath(dataDir: string, botId: string): string {
  return join(botRootDir(dataDir, botId), "MEMORY.md");
}

export function botDailyLogDir(dataDir: string, botId: string): string {
  return join(botRootDir(dataDir, botId), "memory", "log");
}

export async function readJsonFile<T>(filePath: string, fallback: T): Promise<T> {
  try {
    const raw = await readFile(filePath, "utf8");
    return JSON.parse(raw) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw error;
  }
}

export async function writeJsonAtomic(filePath: string, data: unknown, mode = 0o600): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true, mode: 0o700 });
  const temp = `${filePath}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await writeFile(temp, JSON.stringify(data, null, 2), { encoding: "utf8", mode });
    await rename(temp, filePath);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => {});
    throw error;
  }
}

export async function writeTextAtomic(filePath: string, text: string, mode = 0o600): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true, mode: 0o700 });
  const temp = `${filePath}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await writeFile(temp, text, { encoding: "utf8", mode });
    await rename(temp, filePath);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => {});
    throw error;
  }
}

export function createSerialQueue() {
  let tail: Promise<unknown> = Promise.resolve();
  return function run<T>(work: () => Promise<T>): Promise<T> {
    const next = tail.catch(() => {}).then(work);
    tail = next.catch(() => {});
    return next;
  };
}

export function createKeyedSerialQueue() {
  const queues = new Map<string, Promise<unknown>>();
  return function run<T>(key: string, work: () => Promise<T>): Promise<T> {
    const prev = queues.get(key) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(work);
    queues.set(key, next);
    void next
      .finally(() => {
        if (queues.get(key) === next) queues.delete(key);
      })
      .catch(() => {});
    return next;
  };
}

export function createJsonStore<T>(filePath: string, initial: () => T) {
  const serialize = createSerialQueue();
  let cached: T | undefined;

  async function load(): Promise<T> {
    if (cached !== undefined) return cached;
    cached = await readJsonFile<T>(filePath, initial());
    return cached;
  }

  return {
    async read(): Promise<T> {
      return structuredClone(await load());
    },
    mutate<R>(fn: (state: T) => R | Promise<R>): Promise<R> {
      return serialize(async () => {
        const next = structuredClone(await load());
        const result = await fn(next);
        await writeJsonAtomic(filePath, next);
        cached = next;
        return result;
      });
    },
  };
}
