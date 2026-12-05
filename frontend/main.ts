// Dependency-free dashboard: bounded history queries, per-unit charts, and a
// next-resets table. The API downsamples each logical series before rendering.

import { activeChartSeries, buildChartSvg, buildLegend, chartTimeDomain, groupChartSeries, type ChartSeries } from "./chart.ts";
import { escapeHtml, formatLocalDateTime, formatNumber, scopeLabel } from "./format.ts";
import { manualResetsLabel } from "./collector-status.ts";
import { renderBalanceSummary, renderBalances, type BalanceObservation } from "./balances.ts";
import { renderComparison } from "./comparison.ts";
import { loadCycleHistories } from "./cycle-history.ts";
import { renderExpirySummary } from "./expiry-summary.ts";
import type { CreditBalance } from "../src/domain/credit-balances.ts";
import { decodeBalanceHistory, type CompactBalanceHistory } from "../src/domain/balance-history-encoding.ts";
import { cycleHistorySeconds, durationLabel, HISTORY_RANGES } from "./history-range.ts";

interface ProviderInfo {
  id: string;
  displayName: string;
  hasData: boolean;
  status: "healthy" | "failing" | "stale" | "no_data";
  latestOk: boolean | null;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  consecutiveFailures: number;
  stale: boolean;
  errorCode: string | null;
  error: string | null;
  cliVersion: string | null;
  resetCredits: number | null;
  creditBalances: CreditBalance[] | null;
}

interface HistoryPoint {
  provider: string;
  seriesId?: string;
  scope: string | null;
  window: string;
  windowSeconds: number | null;
  metric?: string;
  unit?: string | null;
  value?: number | null;
  limitValue?: number | null;
  remainingValue?: number | null;
  usedValue?: number | null;
  attributes?: Record<string, string>;
  cliVersion?: string | null;
  observedAt: string;
  remainingPercent: number | null;
  usedPercent: number | null;
  resetsRaw: string | null;
  resetsAt: string | null;
}

interface CyclePace {
  firstObservedAt: string;
  firstRemainingPercent: number;
  latestObservedAt: string;
  latestRemainingPercent: number;
}

type NextReset = Omit<HistoryPoint, "observedAt" | "resetsRaw" | "seriesId"> & {
  seriesId: string;
  /** First observed point of the estimate segment, retained under the legacy API name. */
  previousResetAt: string | null;
  cyclePace: CyclePace | null;
};

const REFRESH_MS = 60_000;
const MAX_POINTS_PER_SERIES = 480;
const HISTORY_LIMIT = 100_000;
let refreshVersion = 0;

async function main(): Promise<void> {
  setupSamplingControls();
  await refreshSamplingSettings();
  await refresh();
  const schedule = (): void => { setTimeout(() => { void refresh().finally(schedule); }, REFRESH_MS); };
  schedule();
}

async function refresh(): Promise<void> {
  const version = ++refreshVersion;
  const resetsEl = document.getElementById("resets");
  const balancesEl = document.getElementById("balances");
  const chartsEl = document.getElementById("charts");
  const collectorsEl = document.getElementById("collector-status-table");
  const comparisonEl = document.getElementById("comparison");
  const alertEl = document.getElementById("collection-alert");
  const expiryEl = document.getElementById("expiry-summary");
  if (!resetsEl || !chartsEl || !collectorsEl || !balancesEl || !comparisonEl || !alertEl || !expiryEl) return;

  try {
    const [providers, resets, sampling] = await Promise.all([
      fetchJson<ProviderInfo[]>("/api/providers"),
      fetchJson<NextReset[]>("/api/usage/next-resets"),
      fetchJson<SamplingSettings>("/api/sampling").catch(() => null),
    ]);
    if (version !== refreshVersion) return;
    expiryEl.innerHTML = renderExpirySummary(providers, Date.now());
    const problems = providers.filter((provider) => provider.status !== "healthy");
    alertEl.innerHTML = problems.length ? `<p class="overview-issue">${problems.map((provider) => `${escapeHtml(provider.displayName)}: ${escapeHtml(statusLabel(provider.status))}${provider.lastSuccessAt ? ` (last success ${escapeHtml(formatTimestamp(provider.lastSuccessAt))})` : " (no successful collection yet)"}`).join(" · ")} <a href="#collection">Collection</a></p>` : "";
    renderCollectors(collectorsEl, providers);
    renderResets(resetsEl, resets, providers);

    const withData = providers.filter((provider) => provider.hasData);
    if (chartsEl.children.length === 0) {
      chartsEl.innerHTML = withData
        .map((provider) => card(provider.displayName, '<p class="empty-state">Loading chart data…</p>'))
        .join("");
    }
    const currentBalanceSummary = renderBalanceSummary(providers, new Map(), Date.now());
    const previousBalanceTable = balancesEl.querySelector(".balance-table")?.closest(".table-scroll");
    if (previousBalanceTable) previousBalanceTable.outerHTML = currentBalanceSummary;
    else balancesEl.innerHTML = card("Balances & expiry", `${currentBalanceSummary}<p class="empty-state">Loading history…</p>`);
    const queryNow = Date.now();
    const renderProgress = ({ charts, errors }: { charts: Map<string, ChartSeries[]>; errors: Set<string> }): void => {
      if (version !== refreshVersion) return;
      comparisonEl.innerHTML = renderComparison(providers, charts, resets, errors, Date.now())
        + (charts.size < withData.length ? '<p class="chart-hint">Loading other histories…</p>' : "");
      renderCharts(chartsEl, providers, charts, errors, resets);
    };
    const { charts: chartsByProvider, errors: errorsByProvider } = await loadCycleHistories(
      withData, resets, async (provider, seconds) => {
        const query = new URLSearchParams({
          provider,
          since: new Date(queryNow - seconds * 1000).toISOString(),
          limit: String(HISTORY_LIMIT),
          maxPoints: String(MAX_POINTS_PER_SERIES),
        });
        return fetchJson<ChartSeries[]>(`/api/usage/chart?${query}`);
      }, renderProgress,
    );
    if (version !== refreshVersion) return;
    comparisonEl.innerHTML = renderComparison(providers, chartsByProvider, resets, errorsByProvider, Date.now());
    renderCharts(
      chartsEl,
      providers,
      chartsByProvider,
      errorsByProvider,
      resets,
    );
    const balanceResults = await Promise.allSettled(providers.map(async (provider) => {
      const query = new URLSearchParams({ provider: provider.id, range: "21d", limit: String(HISTORY_LIMIT), compact: "1" });
      const response = await fetchJson<CompactBalanceHistory | BalanceObservation[]>(`/api/usage/credit-balances/history?${query}`);
      return [provider.id, Array.isArray(response) ? response : decodeBalanceHistory(response)] as const;
    }));
    if (version !== refreshVersion) return;
    const balancesByProvider = new Map<string, BalanceObservation[]>();
    const balanceErrors = new Set<string>();
    balanceResults.forEach((result, index) => {
      if (result.status === "fulfilled") balancesByProvider.set(result.value[0], result.value[1]);
      else balanceErrors.add(providers[index]!.id);
    });
    balancesEl.innerHTML = renderBalances(providers.map((provider) => ({
      ...provider, ...(sampling ? { sampleIntervalSeconds: sampling.intervalSeconds } : {}),
    })), balancesByProvider, balanceErrors, Date.now(), HISTORY_RANGES["21d"].seconds);
  } catch (error) {
    console.error(error);
    if (version === refreshVersion) {
      expiryEl.innerHTML = "";
      alertEl.innerHTML = '<p class="overview-load-error" role="status">Data unavailable · retrying</p>';
      comparisonEl.innerHTML = card("Usage comparison", '<p class="empty-state">Unavailable</p>');
      balancesEl.innerHTML = card("Balances & expiry", '<p class="empty-state">Unavailable</p>');
      collectorsEl.innerHTML = '<p class="empty-state">Unavailable</p>';
      resetsEl.innerHTML = card("Current limits", '<p class="empty-state">Unavailable</p>');
      chartsEl.innerHTML = card("Usage history", '<p class="empty-state">Unavailable</p>');
    }
  }
}

function renderCollectors(container: HTMLElement, providers: ProviderInfo[]): void {
  const rows = providers
    .map(
      (provider) => `<tr>
        <td>${escapeHtml(provider.displayName)}</td>
        <td><span class="status status-${escapeHtml(provider.status)}">${escapeHtml(statusLabel(provider.status))}</span></td>
        <td>${escapeHtml(manualResetsLabel(provider))}</td>
        <td><code>${escapeHtml(provider.cliVersion ?? "Unavailable")}</code></td>
        <td>${formatTimestamp(provider.lastAttemptAt)}</td>
        <td>${formatTimestamp(provider.lastSuccessAt)}</td>
        <td>${provider.consecutiveFailures || "—"}</td>
      </tr>`,
    )
    .join("");
  const errors = providers.filter((provider) => provider.errorCode || provider.error).map((provider) => `<li><strong>${escapeHtml(provider.displayName)}</strong> · ${escapeHtml(provider.errorCode ?? provider.error ?? "")}</li>`).join("");
  container.innerHTML = `<div class="table-scroll"><table>
      <thead><tr><th>Provider</th><th>Status</th><th>Manual resets</th><th>CLI version</th><th>Last attempt</th><th>Last success</th><th>Failures</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>${errors ? `<ul class="collection-errors">${errors}</ul>` : ""}`;
}

function statusLabel(status: ProviderInfo["status"]): string {
  return status === "no_data" ? "No data" : status[0]!.toUpperCase() + status.slice(1);
}

function formatTimestamp(value: string | null): string {
  return value ? formatLocalDateTime(Date.parse(value)) : "—";
}

async function fetchJson<T>(path: string): Promise<T> {
  const response = await fetch(path, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`request failed: ${path} (${response.status})`);
  return (await response.json()) as T;
}

function renderResets(container: HTMLElement, resets: NextReset[], providers: ProviderInfo[]): void {
  if (resets.length === 0) {
    const message = providers.some((provider) => provider.hasData)
      ? "Unavailable"
      : "No data yet";
    container.innerHTML = card("Current limits", `<p class="empty-state">${message}</p>`);
    return;
  }
  const rows = resets
    .map(
      (reset) => `<tr>
        <td>${escapeHtml(providers.find((provider) => provider.id === reset.provider)?.displayName ?? reset.provider)}</td>
        <td>${escapeHtml(scopeLabel(reset))}</td>
        <td>${escapeHtml(reset.window)}</td>
        <td>${escapeHtml(metricLabel(reset))}</td>
        <td class="${remainingClass(reset)}">${escapeHtml(remainingLabel(reset))}</td>
        <td>${formatResetsAt(reset.resetsAt)}</td>
      </tr>`,
    )
    .join("");
  container.innerHTML = card(
    "Current limits",
    `<div class="table-scroll"><table>
      <thead><tr><th>Provider</th><th>Scope</th><th>Window</th><th>Metric</th><th>Remaining</th><th>Resets</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`,
  );
}

function renderCharts(
  container: HTMLElement,
  providers: ProviderInfo[],
  chartsByProvider: Map<string, ChartSeries[]>,
  errorsByProvider: Set<string>,
  resets: NextReset[],
): void {
  const now = Date.now();
  const withData = providers.filter((provider) => provider.hasData);
  if (withData.length === 0) {
    container.innerHTML = card("Usage history", '<p class="empty-state">No data yet</p>');
    return;
  }
  container.innerHTML = withData
    .map((provider) => {
      if (!chartsByProvider.has(provider.id)) return card(provider.displayName, '<p class="empty-state">Loading…</p>');
      const lastSuccessfulAt = provider.latestOk === false ? provider.lastSuccessAt : null;
      const series = activeChartSeries(chartsByProvider.get(provider.id) ?? [], resets, lastSuccessfulAt);
      const groups = groupChartSeries(series);
      const collectionNote = provider.latestOk === false && provider.lastSuccessAt
        ? `<p class="chart-hint">Collection failed · last success ${escapeHtml(formatTimestamp(provider.lastSuccessAt))}</p>`
        : "";
      const loadNote = errorsByProvider.has(provider.id) ? '<p class="chart-hint">Some history unavailable</p>' : "";
      const body = groups.length === 0
          ? '<p class="empty-state">No history in range</p>'
          : groups
              .map((group) => {
                const rangeSeconds = cycleHistorySeconds(group.cycleSeconds);
                const domain = chartTimeDomain(group.series, resets, now, group.cycleSeconds, rangeSeconds);
                const past = durationLabel(Math.round((now - domain.min) / 1000));
                const future = Math.round((domain.max - now) / 1000);
                const rangeLabel = future > 0 ? `${past} past · ${durationLabel(future)} ahead` : `Past ${past}`;
                const svg = buildChartSvg(
                  group.series,
                  group.scale,
                  resets,
                  now,
                  group.cycleSeconds,
                  rangeSeconds,
                );
                return `<section class="chart-group">
                  <div class="chart-heading"><span>${escapeHtml(scaleLabel(group.series[0]!, group.scale))}</span><span>${escapeHtml(rangeLabel)}</span></div>
                  <div class="chart-scroll" tabindex="0" role="region" aria-label="${escapeHtml(provider.displayName)} ${escapeHtml(scaleLabel(group.series[0]!, group.scale))} history, reset times, and average pace">${svg}</div>
                  <div class="chart-legend" role="list">${buildLegend(group.series, resets, now)}</div>
                </section>`;
              })
              .join("");
      return card(provider.displayName, collectionNote + loadNote + body);
    })
    .join("");
}

function card(title: string, body: string): string {
  return `<div class="card"><h2>${escapeHtml(title)}</h2>${body}</div>`;
}

function scaleLabel(series: ChartSeries, scale: string): string {
  if (scale === "remaining-percent") return "Quota remaining (%)";
  return `${series.metric} (${series.unit ?? "value"})`;
}

function percentRemainingOf(point: { remainingPercent: number | null; usedPercent: number | null }): number | null {
  if (point.remainingPercent !== null) return point.remainingPercent;
  if (point.usedPercent !== null) return 100 - point.usedPercent;
  return null;
}

function measurementValue(point: HistoryPoint): number | null {
  const percent = percentRemainingOf(point);
  if (percent !== null) return percent;
  if (point.value != null) return point.value;
  if (point.remainingValue != null) return point.remainingValue;
  if (point.limitValue != null && point.usedValue != null) return point.limitValue - point.usedValue;
  if (point.usedValue != null) return point.usedValue;
  return point.limitValue ?? null;
}

function metricLabel(point: { metric?: string; unit?: string | null }): string {
  const metric = point.metric ?? "quota";
  return point.unit && point.unit !== "percent" ? `${metric} (${point.unit})` : metric;
}

function remainingLabel(point: HistoryPoint | NextReset): string {
  const percent = percentRemainingOf(point);
  if (percent !== null) return `${percent.toFixed(0)}%`;
  const value = measurementValue(point as HistoryPoint);
  if (value === null) return "—";
  return `${formatNumber(value)}${point.unit ? ` ${point.unit}` : ""}`;
}

function remainingClass(point: HistoryPoint | NextReset): string {
  const percent = percentRemainingOf(point);
  return percent !== null && percent < 15 ? "remaining-low" : "remaining-ok";
}

function formatResetsAt(resetsAt: string | null): string {
  if (!resetsAt) return "—";
  const target = new Date(resetsAt);
  const absolute = formatLocalDateTime(target.getTime());
  return target.getTime() <= Date.now() ? `${absolute} · past` : absolute;
}

void main();

interface SamplingSettings {
  intervalSeconds: number;
  refreshRequestedAt: string | null;
  controlTokenRequired?: boolean;
}

async function refreshSamplingSettings(): Promise<void> {
  const input = document.getElementById("sampling-minutes") as HTMLInputElement;
  const status = document.getElementById("sampling-status")!;
  try {
    const settings = await fetchJson<SamplingSettings>("/api/sampling");
    input.value = String(settings.intervalSeconds / 60);
    document.getElementById("sampling-token-field")!.hidden = !settings.controlTokenRequired;
    status.textContent = settings.controlTokenRequired ? "Control token required for changes." : "";
  } catch {
    status.textContent = "Collection controls unavailable.";
  }
}

function setupSamplingControls(): void {
  const form = document.getElementById("sampling-form") as HTMLFormElement;
  const refreshButton = document.getElementById("sampling-refresh") as HTMLButtonElement;
  const status = document.getElementById("sampling-status")!;
  const submit = async (refreshNow: boolean): Promise<void> => {
    const buttons = form.querySelectorAll("button");
    buttons.forEach((button) => { button.disabled = true; });
    try {
      const token = (document.getElementById("sampling-token") as HTMLInputElement).value;
      const minutes = Number((document.getElementById("sampling-minutes") as HTMLInputElement).value);
      const response = await fetch(refreshNow ? "/api/sampling/refresh" : "/api/sampling", {
        method: refreshNow ? "POST" : "PUT",
        headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(refreshNow ? {} : { intervalSeconds: Math.round(minutes * 60) }),
      });
      const result = await response.json() as SamplingSettings & { error?: string };
      if (response.status === 401) {
        document.getElementById("sampling-token-field")!.hidden = false;
        throw new Error("This server requires a valid control token.");
      }
      if (!response.ok) throw new Error(result.error ?? `HTTP ${response.status}`);
      status.textContent = refreshNow
        ? "Collection requested · active capture finishes first."
        : `Saved: ${result.intervalSeconds / 60} minutes · applies after active capture.`;
    } catch (error) {
      status.textContent = `Sampling control failed: ${error instanceof Error ? error.message : String(error)}`;
    } finally {
      buttons.forEach((button) => { button.disabled = false; });
    }
  };
  form.addEventListener("submit", (event) => { event.preventDefault(); void submit(false); });
  refreshButton.addEventListener("click", () => { void submit(true); });
}
