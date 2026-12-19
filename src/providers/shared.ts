import type { TuiCaptureConfig } from "./types.ts";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function parseObject(raw: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(raw);
    return isRecord(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Interstitial prompts seen across multiple agent CLIs on first launch. */
export const DEFAULT_INTERSTITIALS: NonNullable<TuiCaptureConfig["interstitials"]> = [
  { pattern: /Update now/, sendKeys: "2" },
  {
    pattern: /Do you trust the files|Quick safety check: Is this a project/i,
    sendKeys: "1",
  },
  { pattern: /Claude in Chrome extension detected/, sendKeys: "2" },
];
