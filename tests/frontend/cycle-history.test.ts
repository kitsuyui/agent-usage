import { describe, expect, test } from "bun:test";
import { loadCycleHistories } from "../../frontend/cycle-history.ts";
import type { ChartSeries } from "../../frontend/chart.ts";

const hours = 3600, days = 86400;
const item = (id: string, seconds: number | null, value: number): ChartSeries => ({
  provider: "example", seriesId: id, scope: null, window: id, windowSeconds: seconds,
  metric: "quota", unit: "percent", attributes: {}, scale: "remaining-percent", points: [[1, value]],
});

describe("cycle-specific history loading", () => {
  test("loads short and long series separately at their own resolution", async () => {
    const calls: number[] = [];
    const result = await loadCycleHistories([{ id: "example", hasData: true }], [
      { provider: "example", windowSeconds: 5 * hours }, { provider: "example", windowSeconds: 7 * days },
    ], async (_provider, seconds) => {
      calls.push(seconds);
      return [item("short", 5 * hours, seconds === 15 * hours ? 10 : 99), item("long", 7 * days, 20)];
    });
    expect(calls.sort((a, b) => a - b)).toEqual([15 * hours, 21 * days]);
    expect(result.charts.get("example")?.find((series) => series.seriesId === "short")?.points).toEqual([[1, 10]]);
    expect(result.charts.get("example")?.find((series) => series.seriesId === "long")?.points).toEqual([[1, 20]]);
    expect(result.errors.size).toBe(0);
  });

  test("discovers and refetches short windows when the latest capture failed", async () => {
    const calls: number[] = [];
    const result = await loadCycleHistories([{ id: "example", hasData: true }], [], async (_provider, seconds) => {
      calls.push(seconds);
      return [item("short", 5 * hours, seconds === 15 * hours ? 10 : 99)];
    });
    expect(calls).toEqual([21 * days, 15 * hours]);
    expect(result.charts.get("example")?.[0]?.points).toEqual([[1, 10]]);
  });

  test("keeps successful periods when another period fails", async () => {
    const result = await loadCycleHistories([{ id: "example", hasData: true }], [
      { provider: "example", windowSeconds: 5 * hours }, { provider: "example", windowSeconds: 7 * days },
    ], async (_provider, seconds) => {
      if (seconds === 15 * hours) throw new Error("unavailable");
      return [item("long", 7 * days, 20)];
    });
    expect(result.errors.has("example")).toBe(true);
    expect(result.charts.get("example")?.map((series) => series.seriesId)).toEqual(["long"]);
  });

  test("limits concurrent history requests and publishes providers as they complete", async () => {
    let active = 0;
    let maximum = 0;
    const progress: string[][] = [];
    const providers = ["a", "b", "c", "d"].map((id) => ({ id, hasData: true }));
    const windows = providers.map(({ id }) => ({ provider: id, windowSeconds: 5 * hours }));
    const result = await loadCycleHistories(providers, windows, async (id) => {
      active++;
      maximum = Math.max(maximum, active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active--;
      return [item(id, 5 * hours, 10)];
    }, ({ charts }) => progress.push([...charts.keys()]));
    expect(maximum).toBe(2);
    expect(progress.map((items) => items.length)).toEqual([1, 2, 3, 4]);
    expect(result.charts.size).toBe(4);
  });
});
