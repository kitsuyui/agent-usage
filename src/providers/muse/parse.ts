import { toIsoSeconds } from "../../domain/time.ts";
import { emptySnapshot, snapshotFromWindows, type UsageSnapshot, type UsageWindow } from "../../domain/types.ts";
import { usedWindow } from "../../domain/window-builder.ts";
import { isRecord, parseObject } from "../shared.ts";

/** Muse Code reports percentages used and Unix milliseconds, independently per window. */
export function parseMuseUsage(raw: string, observedAt: string): UsageSnapshot {
  const data = parseObject(raw);
  const windows: UsageWindow[] = [];
  if (data?.schemaVersion !== 1) return snapshotFromWindows("muse", observedAt, windows);
  const allowance = data.allowance;
  if (allowance === null && data.reason === "server_sent_no_usage") {
    return emptySnapshot("muse", observedAt, "Muse Code returned no allowance", "usage_windows_unavailable");
  }
  if (isRecord(allowance)) {
    // The rolling window has no duration in the payload. Keep its period unspecified.
    for (const [key, window] of [["window", "current"], ["weekly", "weekly"]] as const) {
      const bucket = allowance[key];
      if (!isRecord(bucket)) continue;
      const { usedPercent, resetsAtMs } = bucket;
      if (typeof usedPercent !== "number" || !Number.isFinite(usedPercent) || usedPercent < 0) continue;
      const reset = typeof resetsAtMs === "number" && resetsAtMs > 0
        ? new Date(resetsAtMs)
        : undefined;
      windows.push(usedWindow({
        window,
        observedAt,
        // Muse Code 1.5.5's msp.schema.json permits overages in both windows.
        // Apply that percentage meaning to usage --json while keeping remaining quota nonnegative.
        usedPercent: Math.min(usedPercent, 100),
        ...(reset && Number.isFinite(reset.getTime()) ? { resetsAt: toIsoSeconds(reset) } : {}),
      }));
    }
  }
  return snapshotFromWindows("muse", observedAt, windows);
}
