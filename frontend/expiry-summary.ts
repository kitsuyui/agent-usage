import { expiryBreakdown, type BalanceProvider } from "./balances.ts";
import { escapeHtml, formatLocalDateTime, formatNumber } from "./format.ts";

interface ExpiryRow {
  provider: BalanceProvider;
  label: string;
  amount: string;
  at: number | null;
}

/** Display actionable reported expiries in date order, including unknown dates. */
export function renderExpirySummary(providers: BalanceProvider[], now: number): string {
  const rows: ExpiryRow[] = [];
  for (const provider of providers) {
    if (provider.latestOk !== true || !provider.creditBalances) continue;
    for (const balance of provider.creditBalances) {
      const amount = (value: number): string => `${formatNumber(value)} ${balance.unit === "reset" && value !== 1 ? "resets" : balance.unit}`;
      if (balance.unlimited) {
        const at = balance.expiry.kind === "at" ? Date.parse(balance.expiry.at) : null;
        if (at !== null && Number.isFinite(at)) rows.push({ provider, label: balance.label, amount: "Unlimited", at });
        else if (balance.expiry.kind === "unknown") rows.push({ provider, label: balance.label, amount: "Unlimited", at: null });
        continue;
      }
      if (!balance.remaining) continue;
      const breakdown = expiryBreakdown(balance);
      for (const event of breakdown.events) rows.push({ provider, label: balance.label, amount: amount(event.amount), at: event.at });
      if (breakdown.unknown > 0) rows.push({ provider, label: balance.label, amount: amount(breakdown.unknown), at: null });
    }
  }
  if (!rows.length) return "";
  rows.sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
  const items = rows.map((row) => {
    const when = row.at === null ? "Unknown" : formatLocalDateTime(row.at);
    const state = [row.at !== null && row.at <= now ? "Passed · update needed" : "", row.provider.stale ? "Stale" : ""].filter(Boolean).join(" · ");
    return `<li><span class="expiry-when">${row.at === null ? escapeHtml(when) : `<time datetime="${new Date(row.at).toISOString()}">${escapeHtml(when)}</time>`}</span><span><strong>${escapeHtml(row.amount)}</strong><span class="expiry-source">${escapeHtml(row.provider.displayName)} · ${escapeHtml(row.label)}</span>${state ? `<span class="expiry-state">${escapeHtml(state)}</span>` : ""}</span></li>`;
  }).join("");
  return `<div class="expiry-card"><div class="expiry-heading"><h2>Upcoming expiry</h2><a href="#balances">Balances</a></div><ol class="expiry-list">${items}</ol></div>`;
}
