import { activeChartSeries, seriesLabel, type ChartReset, type ChartSeries } from "./chart.ts";
import { escapeHtml, formatAxisTime, formatLocalDateTime, formatNumber } from "./format.ts";
import { cycleHistorySeconds, durationLabel } from "./history-range.ts";

export interface ComparisonProvider {
  id: string;
  displayName: string;
  status: "healthy" | "failing" | "stale" | "no_data";
  latestOk: boolean | null;
  lastSuccessAt: string | null;
}

interface TrendSeries { provider: ComparisonProvider; series: ChartSeries }
interface TrendGroup { label: string; series: TrendSeries[] }

/** Group only percentage series with matching durations and calendar semantics. */
export function comparisonGroups(providers: ComparisonProvider[], charts: Map<string, ChartSeries[]>, resets: ChartReset[]): TrendGroup[] {
  const groups = new Map<string, TrendGroup>();
  for (const provider of providers) {
    if (provider.latestOk === false && !provider.lastSuccessAt) continue;
    const series = activeChartSeries(charts.get(provider.id) ?? [], resets, provider.latestOk === false ? provider.lastSuccessAt : null);
    for (const item of series) {
      if (item.scale !== "remaining-percent" || !item.points.length) continue;
      const seconds = item.windowSeconds && item.windowSeconds > 0 ? item.windowSeconds : null;
      const monthly = /^(month|monthly)$/i.test(item.window);
      // An unknown duration is not evidence that different windows are comparable.
      const key = !seconds ? `unknown:${provider.id}:${item.seriesId}` : monthly ? "calendar-month" : `duration:${seconds}`;
      const duration = seconds && seconds % 86400 === 0 ? `${seconds / 86400}-day`
        : seconds && seconds % 3600 === 0 ? `${seconds / 3600}-hour`
        : seconds ? `${formatNumber(seconds / 60)}-minute` : `${item.window} (duration unreported)`;
      const group = groups.get(key) ?? { label: monthly && seconds ? "Monthly limits" : `${duration} limits`, series: [] };
      group.series.push({ provider, series: item });
      groups.set(key, group);
    }
  }
  return [...groups.values()].sort((a, b) => (a.series[0]!.series.windowSeconds ?? Infinity) - (b.series[0]!.series.windowSeconds ?? Infinity));
}

const colors = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--series-4)", "var(--series-5)", "var(--series-6)", "var(--series-7)", "var(--series-8)"];
const markerNames = ["circle", "square", "diamond", "triangle", "inverted-triangle", "plus", "cross", "pentagon"];

/** Mark only observed points, using shape as a second cue independent of color. */
function marker(index: number, x: number, y: number, color: string): string {
  const shape = index % markerNames.length;
  const geometry = [
    '<circle r="4"/>',
    '<rect x="-4" y="-4" width="8" height="8"/>',
    '<path d="M0 -5 L5 0 L0 5 L-5 0 Z"/>',
    '<path d="M0 -5 L5 4 L-5 4 Z"/>',
    '<path d="M-5 -4 L5 -4 L0 5 Z"/>',
    '<path d="M-1.5 -5 H1.5 V-1.5 H5 V1.5 H1.5 V5 H-1.5 V1.5 H-5 V-1.5 H-1.5 Z"/>',
    '<path d="M-3.5 -5 L0 -1.5 L3.5 -5 L5 -3.5 L1.5 0 L5 3.5 L3.5 5 L0 1.5 L-3.5 5 L-5 3.5 L-1.5 0 L-5 -3.5 Z"/>',
    '<path d="M0 -5 L5 -1.5 L3 4.5 L-3 4.5 L-5 -1.5 Z"/>',
  ][shape]!;
  return `<g data-marker="${markerNames[shape]}" transform="translate(${x.toFixed(1)} ${y.toFixed(1)})" fill="${color}">${geometry}</g>`;
}

export function renderComparison(providers: ComparisonProvider[], charts: Map<string, ChartSeries[]>, resets: ChartReset[], errors: Set<string>, now: number): string {
  const groups = comparisonGroups(providers, charts, resets);
  const styles = new Map<string, number>();
  for (const group of groups) for (const { provider, series } of group.series) {
    const key = JSON.stringify([provider.id, series.scope, series.attributes]);
    if (!styles.has(key)) styles.set(key, styles.size);
  }
  const styleOf = (provider: ComparisonProvider, item: ChartSeries): number => styles.get(JSON.stringify([provider.id, item.scope, item.attributes]))!;
  const errorsText = providers.filter((provider) => errors.has(provider.id)).map((provider) => provider.displayName);
  const warning = errorsText.length ? `<p class="overview-issue">History unavailable: ${escapeHtml(errorsText.join(", "))}</p>` : "";
  if (!groups.length) return `${warning}<div class="card"><p class="empty-state">No comparable history.</p></div>`;
  const left = 54, right = 932, top = 22, bottom = 224;
  const y = (value: number): number => bottom - value / 100 * (bottom - top);
  const grid = [0, 25, 50, 75, 100].map((n) => `<line x1="${left}" y1="${y(n)}" x2="${right}" y2="${y(n)}" class="comparison-grid"/><text x="${left - 10}" y="${y(n) + 4}" text-anchor="end" class="axis-label">${n}%</text>`).join("");
  const rendered = groups.map((group) => {
    const rangeSeconds = cycleHistorySeconds(group.series[0]!.series.windowSeconds);
    const rangeLabel = durationLabel(rangeSeconds);
    const start = now - rangeSeconds * 1000;
    const x = (t: number): number => left + (t - start) / (now - start) * (right - left);
    const series = group.series.map(({ provider, series: item }) => ({ provider, item, points: item.points.filter(([t, value]) => t >= start && t <= now && Number.isFinite(value)) })).filter((item) => item.points.length);
    if (!series.length) return "";
    const lines = series.map(({ provider, item, points }) => {
      const style = styleOf(provider, item);
      const color = colors[style % colors.length]!;
      const positions = points.map(([t, value]) => `${x(t).toFixed(1)},${y(value).toFixed(1)}`).join(" ");
      const indices = [...new Set([0, 1, 2, 3].map((i) => Math.round((points.length - 1) * i / 3)))];
      const markers = indices.map((i) => { const [t, value] = points[i]!; return marker(style, x(t), y(value), color); }).join("");
      return `<polyline points="${positions}" fill="none" stroke="${color}" stroke-width="2.5"/>${markers}`;
    }).join("");
    const legend = series.map(({ provider, item, points }) => {
      const style = styleOf(provider, item);
      const color = colors[style % colors.length]!;
      const last = points.at(-1)!;
      const status = provider.status === "healthy" ? "" : ` · ${provider.status === "failing" ? "collection failing" : provider.status}`;
      const series = item.scope || Object.keys(item.attributes).length ? ` · ${escapeHtml(seriesLabel(item))}` : "";
      const observed = formatLocalDateTime(last[0]);
      return `<li><svg class="comparison-swatch" viewBox="0 0 32 16" aria-hidden="true"><line x1="1" y1="8" x2="31" y2="8" stroke="${color}" stroke-width="2.5"/>${marker(style, 16, 8, color)}</svg><span><strong>${escapeHtml(provider.displayName)}</strong>${series}${escapeHtml(status)} <span class="comparison-value" title="Observed ${escapeHtml(observed)}" aria-label="${escapeHtml(formatNumber(last[1]))}% observed ${escapeHtml(observed)}">${escapeHtml(formatNumber(last[1]))}%</span></span></li>`;
    }).join("");
    return `<section class="card comparison-card"><div class="comparison-heading"><h3>${escapeHtml(group.label)}</h3><span>Past ${escapeHtml(rangeLabel)}</span></div><div class="comparison-scroll" role="region" tabindex="0" aria-label="${escapeHtml(group.label)} comparison"><svg class="comparison-chart" viewBox="0 0 960 260" role="img" aria-label="${escapeHtml(group.label)} remaining usage over ${escapeHtml(rangeLabel)}"><title>${escapeHtml(group.label)} remaining usage</title>${grid}${lines}<text x="${left}" y="250" class="axis-label">${escapeHtml(formatAxisTime(start))}</text><text x="${right}" y="250" text-anchor="end" class="axis-label">Now</text></svg></div><ul class="comparison-legend">${legend}</ul></section>`;
  }).join("");
  return warning + (rendered || '<div class="card"><p class="empty-state">No comparable history.</p></div>');
}
