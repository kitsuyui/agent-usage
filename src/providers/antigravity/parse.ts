import { emptySnapshot, snapshotFromWindows, type UsageSnapshot, type UsageWindow } from "../../domain/types.ts";
import { measuredWindow, remainingWindow } from "../../domain/window-builder.ts";
import { toIsoSeconds } from "../../domain/time.ts";
import { isRecord, parseObject } from "../shared.ts";

const SCOPE = /^[A-Z][A-Z ]+MODELS$/;
const WINDOW = /^(Weekly|Daily|Monthly|5h)\s+Limit/;
const PERCENT = /\]\s*([0-9.]+)%\s*$/;
const RESETS = /Refreshes in ([^·]+?)\s*$/;

/** Preserve existing series labels when switching from /usage to the JSON command. */
function windowLabel(value: string): string {
  switch (value.toLowerCase()) {
    case "weekly": return "Weekly";
    case "monthly": return "Monthly";
    case "daily": return "Daily";
    case "five_hour":
    case "five-hour":
    case "5h": return "5h";
    default: return value;
  }
}

function parseCommand(raw: string, observedAt: string): UsageSnapshot {
  const result = parseObject(raw);
  const windows: UsageWindow[] = [];
  const command = result?.command;
  // The top-level usage counters measure the command itself, not the account.
  if (result?.status !== "SUCCESS" || !isRecord(command) || command.name !== "usage" ||
      !isRecord(command.data) || !Array.isArray(command.data.groups)) {
    return snapshotFromWindows("antigravity", observedAt, windows);
  }
  const groups = command.data.groups;
  if (groups.length === 0) {
    return emptySnapshot("antigravity", observedAt, "Antigravity returned no quota groups", "usage_windows_unavailable");
  }
  for (const group of groups) {
    if (!isRecord(group) || typeof group.name !== "string" || !group.name.trim() || !Array.isArray(group.buckets)) continue;
    const scope = group.name.trim().toUpperCase();
    for (const bucket of group.buckets) {
      if (!isRecord(bucket) || typeof bucket.window !== "string" || !bucket.window.trim()) continue;
      const { remaining_fraction: fraction, remaining_count: count, reset_time: reset } = bucket;
      const timestamp = typeof reset === "string" ? Date.parse(reset) : NaN;
      const input = {
        scope,
        window: windowLabel(bucket.window.trim()),
        observedAt,
        ...(Number.isFinite(timestamp) ? { resetsAt: toIsoSeconds(new Date(timestamp)) } : {}),
      };
      if (typeof fraction === "number" && fraction >= 0 && fraction <= 1) {
        windows.push(remainingWindow({ ...input, remainingPercent: Number((fraction * 100).toFixed(8)) }));
      } else if (typeof count === "number" && Number.isSafeInteger(count) && count >= 0) {
        windows.push(measuredWindow({ ...input, metric: "requests", unit: "requests", remainingValue: count }));
      }
    }
  }
  return snapshotFromWindows("antigravity", observedAt, windows);
}

/** Parse the command envelope or a historical interactive screen. */
export function parseAntigravityUsage(raw: string, observedAt: string): UsageSnapshot {
  if (raw.trimStart().startsWith("{")) return parseCommand(raw, observedAt);
  let scope: string | undefined;
  let windowLabel = "Weekly";
  const windows: UsageWindow[] = [];
  for (const rawLine of raw.split("\n")) {
    const line = rawLine.trim();
    const scopeMatch = SCOPE.exec(line);
    if (scopeMatch) {
      scope = line;
      continue;
    }
    const windowMatch = WINDOW.exec(line);
    if (windowMatch) {
      windowLabel = windowMatch[1]!;
      continue;
    }
    const percentMatch = PERCENT.exec(line);
    if (percentMatch && scope) {
      windows.push(
        remainingWindow({
          scope,
          window: windowLabel,
          remainingPercent: Number(percentMatch[1]),
          observedAt,
        }),
      );
      continue;
    }
    const resetsMatch = RESETS.exec(line);
    const lastIndex = windows.length - 1;
    const last = windows[lastIndex];
    if (resetsMatch && last) {
      windows[lastIndex] = remainingWindow({
        window: last.window,
        remainingPercent: last.remainingPercent ?? 0,
        resetsRaw: resetsMatch[1]!.trim(),
        observedAt,
        ...(last.scope !== undefined ? { scope: last.scope } : {}),
      });
    }
  }
  return snapshotFromWindows("antigravity", observedAt, windows);
}
