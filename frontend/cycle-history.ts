import type { ChartSeries } from "./chart.ts";
import { cycleHistorySeconds } from "./history-range.ts";

interface Provider { id: string; hasData: boolean }
interface Window { provider: string; windowSeconds: number | null }
interface HistoryResult { charts: Map<string, ChartSeries[]>; errors: Set<string> }

/**
 * Query each distinct horizon separately. A provider may report both short and
 * long windows: downsampling a long query first would erase short-term detail.
 */
export async function loadCycleHistories(
  providers: Provider[],
  windows: Window[],
  fetchRange: (provider: string, seconds: number) => Promise<ChartSeries[]>,
  onProgress?: (result: HistoryResult) => void,
): Promise<HistoryResult> {
  const charts = new Map<string, ChartSeries[]>();
  const errors = new Set<string>();
  const completed = new Set<string>();
  const waiting: (() => void)[] = [];
  let active = 0;
  const boundedFetch = async (provider: string, seconds: number): Promise<ChartSeries[]> => {
    if (active >= 2) await new Promise<void>((resolve) => waiting.push(resolve));
    else active++;
    try { return await fetchRange(provider, seconds); }
    finally {
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
  await Promise.all(providers.filter((provider) => provider.hasData).map(async (provider) => {
    const current = windows.filter((window) => window.provider === provider.id);
    const discovery = current.length === 0;
    const initialHorizons = new Set(current.map((window) => cycleHistorySeconds(window.windowSeconds)));
    if (discovery) initialHorizons.add(cycleHistorySeconds(null));
    const responses = new Map<number, ChartSeries[]>();
    const query = async (seconds: number): Promise<void> => {
      try { responses.set(seconds, await boundedFetch(provider.id, seconds)); }
      catch { errors.add(provider.id); }
      const byId = new Map<string, ChartSeries>();
      for (const [range, series] of responses) for (const item of series) {
        if (cycleHistorySeconds(item.windowSeconds) === range) byId.set(item.seriesId, item);
      }
      charts.set(provider.id, [...byId.values()]);
    };
    await Promise.all([...initialHorizons].map(query));

    // A failed latest capture has no current windows. Discover durations from
    // recent history, then refetch each horizon at its own resolution.
    if (discovery) {
      const discovered = new Set([...responses.values()].flat().map((series) => cycleHistorySeconds(series.windowSeconds)));
      await Promise.all([...discovered].filter((seconds) => !initialHorizons.has(seconds)).map(query));
    }
    completed.add(provider.id);
    onProgress?.({
      charts: new Map([...charts].filter(([id]) => completed.has(id))),
      errors: new Set([...errors].filter((id) => completed.has(id))),
    });
  }));
  return { charts, errors };
}
