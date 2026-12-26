import { describe, expect, test } from "bun:test";
import { needsLegacyTui, parseAntigravityUsage } from "../../src/providers/antigravity/index.ts";
import { parseMuseUsage } from "../../src/providers/muse/index.ts";
import { geminiProvider, parseGeminiUsage } from "../../src/providers/gemini/index.ts";

const observed = "2026-07-18T10:00:00Z";
const reset = "2026-07-18T13:20:00Z";

describe("Muse Code usage", () => {
  test("keeps both used percentages, including zero, and converts millisecond resets", () => {
    const snapshot = parseMuseUsage(JSON.stringify({
      schemaVersion: 1,
      allowance: {
        window: { usedPercent: 0, resetsAtMs: Date.parse(reset) },
        weekly: { usedPercent: 72.5, resetsAtMs: null },
        asOfMs: Date.parse(observed),
        source: "mint",
      },
      reason: null,
      hint: null,
    }), observed);
    expect(snapshot).toMatchObject({ provider: "muse", ok: true, observedAt: observed });
    expect(snapshot.windows).toHaveLength(2);
    expect(snapshot.windows[0]).toMatchObject({ window: "current", usedPercent: 0, resetsAt: reset });
    expect(snapshot.windows[0]?.windowSeconds).toBeUndefined();
    expect(snapshot.windows[1]).toMatchObject({ window: "weekly", usedPercent: 72.5, windowSeconds: 604800 });
    expect(snapshot.windows[1]?.resetsAt).toBeUndefined();
    expect(JSON.stringify(snapshot)).not.toContain("mint");
  });

  for (const [current, weekly, expectedCurrent, expectedWeekly] of [
    [101, 72.5, 100, 72.5],
    [12.5, 125, 12.5, 100],
    [100.5, 150, 100, 100],
  ] as const) {
    test(`keeps both windows and resets with current ${current}% and weekly ${weekly}% used`, () => {
      const weeklyReset = "2026-07-24T00:00:00Z";
      const snapshot = parseMuseUsage(JSON.stringify({
        schemaVersion: 1,
        allowance: {
          window: { usedPercent: current, resetsAtMs: Date.parse(reset) },
          weekly: { usedPercent: weekly, resetsAtMs: Date.parse(weeklyReset) },
        },
      }), observed);
      expect(snapshot.ok).toBe(true);
      expect(snapshot.errorCode).toBeUndefined();
      expect(snapshot.windows).toHaveLength(2);
      expect(snapshot.windows[0]).toMatchObject({ window: "current", usedPercent: expectedCurrent, resetsAt: reset });
      expect(snapshot.windows[1]).toMatchObject({ window: "weekly", usedPercent: expectedWeekly, resetsAt: weeklyReset });
    });
  }

  test("rejects non-finite percentages without treating them as exhausted", () => {
    // JSON numbers can overflow to infinity. A literal NaN makes the entire response invalid.
    for (const value of ["1e400", "-1e400"]) {
      const raw = `{"schemaVersion":1,"allowance":{"window":{"usedPercent":${value}},"weekly":{"usedPercent":25}}}`;
      const { windows } = parseMuseUsage(raw, observed);
      expect(windows).toHaveLength(1);
      expect(windows[0]).toMatchObject({ window: "weekly", usedPercent: 25 });
    }
    expect(parseMuseUsage('{"schemaVersion":1,"allowance":{"window":{"usedPercent":NaN}}}', observed).ok).toBe(false);
  });

  test("an authenticated empty response has no implied percentage or diagnostic text", () => {
    const snapshot = parseMuseUsage(JSON.stringify({
      schemaVersion: 1, allowance: null, reason: "server_sent_no_usage", hint: "private information",
    }), observed);
    expect(snapshot).toMatchObject({ ok: false, windows: [], errorCode: "usage_windows_unavailable" });
    expect(JSON.stringify(snapshot)).not.toContain("private information");
  });

  test("ignores malformed windows individually and refuses future schemas", () => {
    const allowance = { window: { usedPercent: -3 }, weekly: { usedPercent: 100, resetsAtMs: 1e22 } };
    const snapshot = parseMuseUsage(JSON.stringify({ schemaVersion: 1, allowance }), observed);
    expect(snapshot.windows).toHaveLength(1);
    expect(snapshot.windows[0]).toMatchObject({ window: "weekly", usedPercent: 100 });
    expect(snapshot.windows[0]?.resetsAt).toBeUndefined();
    for (const bad of ["null", "{", "[]", JSON.stringify({ schemaVersion: 2, allowance }),
      JSON.stringify({ schemaVersion: 1, allowance: { window: { usedPercent: "0" } } })]) {
      expect(parseMuseUsage(bad, observed).ok).toBe(false);
    }
  });
});

describe("Antigravity usage", () => {
  test("only old releases select interactive capture", () => {
    expect(needsLegacyTui("1.5.21")).toBe(true);
    expect(needsLegacyTui("agy v1.4.99")).toBe(true);
    for (const version of ["1.5.22", "1.6.1", "2.0.0", undefined]) {
      expect(needsLegacyTui(version)).toBe(false);
    }
  });

  const usage = (groups: unknown[]) => JSON.stringify({
    status: "SUCCESS",
    response: "account text",
    usage: { input_tokens: 0, output_tokens: 0 },
    command: { name: "usage", data: { groups } },
  });

  test("preserves group and period identities when switching to command.data", () => {
    const snapshot = parseAntigravityUsage(usage([
      { name: "Gemini Models", buckets: [
        { window: "weekly", remaining_fraction: 0.4651, reset_time: reset },
        { window: "five_hour", remaining_fraction: 0, reset_time: null },
      ] },
      { name: "Other Models", buckets: [
        { window: "daily", remaining_count: 4, reset_time: "no date" },
      ] },
    ]), observed);
    expect(snapshot.windows).toHaveLength(3);
    expect(snapshot.windows[0]).toMatchObject({
      scope: "GEMINI MODELS", window: "Weekly", remainingPercent: 46.51, resetsAt: reset, windowSeconds: 604800,
    });
    expect(snapshot.windows[1]).toMatchObject({ window: "5h", remainingPercent: 0, windowSeconds: 18000 });
    expect(snapshot.windows[2]).toMatchObject({ scope: "OTHER MODELS", window: "Daily", remainingValue: 4 });
    expect(snapshot.windows[2]?.resetsAt).toBeUndefined();
    expect(JSON.stringify(snapshot)).not.toContain("account text");
  });

  test("does not treat turn statistics, errors, invalid fractions or absent groups as quota", () => {
    expect(parseAntigravityUsage(usage([]), observed).errorCode).toBe("usage_windows_unavailable");
    for (const raw of [
      usage([null, { name: "Group", buckets: [null, { window: "daily", remaining_fraction: 2 }] }]),
      JSON.stringify({ usage: { total_tokens: 0 }, status: "SUCCESS" }),
      usage([{ name: "Test", buckets: [{ window: "weekly", remaining_fraction: 1 }] }]).replace("SUCCESS", "ERROR"),
      "{broken",
    ]) expect(parseAntigravityUsage(raw, observed).ok).toBe(false);
  });
});

describe("Gemini CLI model picker", () => {
  test("reads per-tier usage, including a reset with a local clock and a countdown", () => {
    const raw = [
      "Context left 99%", "│ Model usage                              │",
      "│ Pro         ▬▬▬▬▬▬  0%   Resets: 3:15 PM (1h 20m) │",
      "│ Flash       ▬▬▬▬▬▬  100% │",
      "│ Flash Lite  ▬▬▬▬▬▬  24%  │",
      "│ (Press Esc to close) │", "Context ▬▬▬▬▬▬ 77%",
    ].join("\n");
    expect(geminiProvider.tui?.expectedPattern.test(raw)).toBe(true);
    const snapshot = parseGeminiUsage(raw, observed);
    expect(snapshot.provider).toBe("gemini");
    expect(snapshot.windows).toHaveLength(3);
    expect(snapshot.windows[0]).toMatchObject({ scope: "Pro", usedPercent: 0, resetsRaw: "3:15 PM (1h 20m)" });
    const date = new Date(snapshot.windows[0]!.resetsAt!);
    expect([date.getHours(), date.getMinutes()]).toEqual([15, 15]);
    expect(snapshot.windows[1]).toMatchObject({ scope: "Flash", usedPercent: 100 });
    expect(snapshot.windows[2]).toMatchObject({ scope: "Flash Lite", usedPercent: 24 });
    expect(snapshot.windows[2]?.resetsAt).toBeUndefined();
  });

  test("an empty picker and unrelated statistics do not count as usable quota", () => {
    expect(parseGeminiUsage("Remember model for future sessions: false\n(Press Esc to close)", observed))
      .toMatchObject({ ok: false, errorCode: "usage_windows_unavailable" });
    for (const raw of ["Flash   ▬▬▬▬▬ 80%", "Model Usage\nRequests: 42  Success Rate: 100%", "Model usage\nPro ▬▬▬ 103%"]) {
      expect(parseGeminiUsage(raw, observed).ok).toBe(false);
    }
  });
});
