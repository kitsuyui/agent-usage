import { snapshotFromWindows, type UsageSnapshot, type UsageWindow } from "../../domain/types.ts";
import { nextUtcMonthStart } from "../../domain/reset-time.ts";
import { measuredWindow, usedWindow } from "../../domain/window-builder.ts";

const PLAN_PERCENT = /\bPlan\b[^\n]*?(\d+(?:\.\d+)?)%\s+used/i;
export const AI_CREDITS = /(?<![\d.,])(\d+(?:,\d{3})*(?:\.\d+)?)\s*\/\s*(\d+(?:,\d{3})*(?:\.\d+)?)\s+AIC\b/i;

/**
 * Parses `copilot`'s `/usage` TUI screen into a provider-neutral snapshot.
 *
 * The screen may show a rounded countdown. For the exact reset,
 * GitHub's docs state the included AI-credit allowance always resets at
 * 00:00:00 UTC on the 1st of the month regardless of subscription date, so
 * that's computed directly rather than scraped (see `nextUtcMonthStart`).
 */
export function parseCopilotUsage(raw: string, observedAt: string): UsageSnapshot {
  const percentMatch = PLAN_PERCENT.exec(raw);
  const creditMatch = AI_CREDITS.exec(raw);
  const windows: UsageWindow[] = [];
  const resetsAt = nextUtcMonthStart(observedAt);
  if (percentMatch) {
    windows.push(
      usedWindow({
        window: "monthly",
        usedPercent: Number(percentMatch[1]),
        observedAt,
        resetsAt,
      }),
    );
  }
  if (!creditMatch) return snapshotFromWindows("copilot", observedAt, windows);
  const usedValue = Number(creditMatch[1]!.replaceAll(",", ""));
  const limitValue = Number(creditMatch[2]!.replaceAll(",", ""));
  const remainingValue = Math.max(0, limitValue - usedValue);
  windows.push(measuredWindow({
    window: "monthly",
    metric: "credits",
    unit: "AIC",
    usedValue,
    limitValue,
    remainingValue,
    observedAt,
    resetsAt,
  }));
  return {
    ...snapshotFromWindows("copilot", observedAt, windows),
    creditBalances: [{
      id: "monthly-ai-credits",
      kind: "credit",
      label: "AI Credits",
      unit: "AIC",
      remaining: remainingValue,
      expiry: { kind: "unknown" },
      renewsAt: resetsAt,
    }],
  };
}
