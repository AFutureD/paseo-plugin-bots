import type { ReactNode } from "react";

/** Props of a renderer. Streaming can leave any prop missing, so every field is optional. */
export interface RenderProps<P> {
  props: Partial<P>;
  renderNode: (value: unknown) => ReactNode;
  statementId?: string;
}

export interface ElementLike {
  type: "element";
  typeName?: string;
  props: Record<string, unknown>;
}

export function asArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (value === null || value === undefined) return [];
  return [value];
}

export function isElement(value: unknown): value is ElementLike {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { type?: unknown }).type === "element" &&
    typeof (value as { props?: unknown }).props === "object"
  );
}

/** Props of child elements that are data holders (Series, Col, SelectItem, ...). */
export function childProps(value: unknown): Record<string, unknown>[] {
  return asArray(value).flatMap((item) => (isElement(item) ? [item.props] : []));
}

export function str(value: unknown, fallback = ""): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return fallback;
}

export function num(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}
