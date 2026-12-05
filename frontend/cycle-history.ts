import type { ChartSeries } from "./chart.ts";
import { cycleHistorySeconds } from "./history-range.ts";

interface Provider { id: string; hasData: boolean }
interface Window { provider: string; windowSeconds: number | null }

/**
 * Query each distinct horizon separately. A provider may report both short and
 * long windows: downsampling a long query first would erase short-term detail.
 */
export async function loadCycleHistories(
  providers: Provider[],
  windows: Window[],
  fetchRange: (provider: string, seconds: number) => Promise<ChartSeries[]>,
): Promise<{ charts: Map<string, ChartSeries[]>; errors: Set<string> }> {
  const charts = new Map<string, ChartSeries[]>();
  const errors = new Set<string>();
  await Promise.all(providers.filter((provider) => provider.hasData).map(async (provider) => {
    const current = windows.filter((window) => window.provider === provider.id);
    const discovery = current.length === 0;
    const initialHorizons = new Set(current.map((window) => cycleHistorySeconds(window.windowSeconds)));
    if (discovery) initialHorizons.add(cycleHistorySeconds(null));
    const responses = new Map<number, ChartSeries[]>();
    const query = async (seconds: number): Promise<void> => {
      try { responses.set(seconds, await fetchRange(provider.id, seconds)); }
      catch { errors.add(provider.id); }
    };
    await Promise.all([...initialHorizons].map(query));

    // A failed latest capture has no current windows. Discover durations from
    // recent history, then refetch each horizon at its own resolution.
    if (discovery) {
      const discovered = new Set([...responses.values()].flat().map((series) => cycleHistorySeconds(series.windowSeconds)));
      await Promise.all([...discovered].filter((seconds) => !initialHorizons.has(seconds)).map(query));
    }
    const byId = new Map<string, ChartSeries>();
    for (const [seconds, series] of responses) for (const item of series) {
      if (cycleHistorySeconds(item.windowSeconds) === seconds) byId.set(item.seriesId, item);
    }
    charts.set(provider.id, [...byId.values()]);
  }));
  return { charts, errors };
}
