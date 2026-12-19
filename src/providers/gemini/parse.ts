import { emptySnapshot, snapshotFromWindows, type UsageSnapshot, type UsageWindow } from "../../domain/types.ts";
import { usedWindow } from "../../domain/window-builder.ts";

const ROW = /^(.{1,32}?)\s*▬+\s+(\d+(?:\.\d+)?)%(?:\s+Resets:\s*(\d{1,2}:\d{2}\s*[AP]M(?:\s*\([\dhm ]+\))?))?$/i;

/** Gemini CLI's /model table displays usage, even though the API reports remaining fractions. */
export function parseGeminiUsage(raw: string, observedAt: string): UsageSnapshot {
  const windows: UsageWindow[] = [];
  let inTable = false;
  for (const line of raw.split("\n")) {
    const text = line.replace(/^\s*│|│\s*$/g, "").trim();
    if (/^Model usage$/i.test(text)) {
      inTable = true;
      continue;
    }
    if (!inTable || !text) continue;
    if (!text.includes("▬")) break;
    const row = ROW.exec(text);
    if (!row || Number(row[2]) > 100) continue;
    windows.push(usedWindow({
      observedAt,
      scope: row[1]!.trim(),
      window: "model",
      usedPercent: Number(row[2]),
      ...(row[3] ? { resetsRaw: row[3] } : {}),
    }));
  }
  if (!inTable && /Remember model for future sessions:[\s\S]*Press Esc to close/i.test(raw)) {
    return emptySnapshot("gemini", observedAt, "Gemini CLI returned no model quotas", "usage_windows_unavailable");
  }
  return snapshotFromWindows("gemini", observedAt, windows);
}
