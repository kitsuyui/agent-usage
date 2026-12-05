import { describe, expect, test } from "bun:test";
import { comparisonGroups, renderComparison, type ComparisonProvider } from "../../frontend/comparison.ts";
import type { ChartSeries } from "../../frontend/chart.ts";

const now = Date.parse("2026-12-05T06:00:00Z");
const provider = (id: string, overrides: Partial<ComparisonProvider> = {}): ComparisonProvider => ({
  id, displayName: id, status: "healthy", latestOk: true, lastSuccessAt: new Date(now - 60_000).toISOString(), ...overrides,
});
const series = (id: string, seconds: number | null, overrides: Partial<ChartSeries> = {}): ChartSeries => ({
  provider: id, seriesId: id, scope: null, window: "session", windowSeconds: seconds,
  metric: "quota", unit: "percent", attributes: {}, scale: "remaining-percent",
  points: [[now - 3_600_000, 90], [now - 60_000, 65]], ...overrides,
});

describe("cross-service comparison", () => {
  test("compares equal reported durations and keeps different or unknown cycles separate", () => {
    const providers = [provider("Claude"), provider("Codex"), provider("Other"), provider("Unknown")];
    const charts = new Map([["Claude", [series("Claude", 18000)]], ["Codex", [series("Codex", 18000)]],
      ["Other", [series("Other", 604800)]], ["Unknown", [series("Unknown", null)]]]);
    const resets = providers.map((p) => ({ seriesId: p.id, resetsAt: null }));
    const groups = comparisonGroups(providers, charts, resets);
    expect(groups.map((group) => group.series.length)).toEqual([2, 1, 1]);
    const html = renderComparison(providers, charts, resets, new Set(), now);
    expect(html).toContain("Claude");
    expect(html).toContain("Codex");
    expect(html).toContain("5-hour limits");
    expect(html).toContain("7-day limits");
    expect(html).toContain("duration unreported");
    expect(html).toContain("Past 15 hours");
    expect(html).toContain("Past 21 days");
    expect(html).toContain('data-marker="circle"');
    expect(html).toContain('data-marker="square"');
    expect(html).not.toContain("stroke-dasharray");
  });

  test("preserves historical series after a failure and marks the failed source", () => {
    const p = provider("Claude", { status: "failing", latestOk: false });
    const html = renderComparison([p], new Map([[p.id, [series(p.id, 18000)]]]), [], new Set(), now);
    expect(html).toContain("collection failing");
    expect(html).toContain("65%");
    expect(renderComparison([{ ...p, lastSuccessAt: null }], new Map([[p.id, [series(p.id, 18000)]]]), [], new Set(), now)).toContain("No comparable history");
  });

  test("does not combine absolute credits with percentages and reports failed history requests", () => {
    const p = provider("<provider>");
    const item = series(p.id, 18000, { scale: "value", unit: "credits" });
    const html = renderComparison([p], new Map([[p.id, [item]]]), [{ seriesId: p.id, resetsAt: null }], new Set([p.id]), now);
    expect(html).toContain("&lt;provider&gt;");
    expect(html).toContain("History unavailable");
    expect(html).toContain("No comparable history");
    expect(html).not.toContain("<provider>");
  });

  test("explains when all observations are outside the visible range", () => {
    const p = provider("Claude");
    const item = series(p.id, 18000, { points: [[now - 48 * 3_600_000, 80]] });
    const html = renderComparison([p], new Map([[p.id, [item]]]), [{ seriesId: p.id, resetsAt: null }], new Set(), now);
    expect(html).toContain("No comparable history");
  });

  test("does not treat a calendar month as an exact 30-day window", () => {
    const month = provider("Monthly");
    const fixed = provider("Fixed");
    const charts = new Map([
      [month.id, [series(month.id, 30 * 86400, { window: "monthly" })]],
      [fixed.id, [series(fixed.id, 30 * 86400, { window: "30d" })]],
    ]);
    const resets = [month, fixed].map((p) => ({ seriesId: p.id, resetsAt: null }));
    const groups = comparisonGroups([month, fixed], charts, resets);
    expect(groups).toHaveLength(2);
    expect(groups.map((group) => group.label)).toContain("Monthly limits");
    expect(groups.map((group) => group.label)).toContain("30-day limits");
  });
});
