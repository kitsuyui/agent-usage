import { describe, expect, test } from "bun:test";
import { renderExpirySummary } from "../../frontend/expiry-summary.ts";
import type { BalanceProvider } from "../../frontend/balances.ts";
import type { CreditBalance } from "../../src/domain/credit-balances.ts";

const now = Date.parse("2026-12-05T06:00:00Z");
const iso = (offset: number): string => new Date(now + offset).toISOString();
const hour = 3_600_000;
const balance = (overrides: Partial<CreditBalance> = {}): CreditBalance => ({
  id: "reset", kind: "manual_reset", label: "Manual resets", unit: "reset", remaining: 3,
  expiry: { kind: "unknown" }, ...overrides,
});
const provider = (current: CreditBalance, overrides: Partial<BalanceProvider> = {}): BalanceProvider => ({
  id: "codex", displayName: "Codex CLI", latestOk: true, lastAttemptAt: iso(-hour), stale: false,
  creditBalances: [current], ...overrides,
});

describe("visible expiry summary", () => {
  test("sorts portions by expiry and keeps an unknown remainder visible", () => {
    const resets = balance({ grants: [
      { remaining: 1, expiry: { kind: "at", at: iso(3 * hour) } },
      { remaining: 1, expiry: { kind: "at", at: iso(hour) } },
    ] });
    const html = renderExpirySummary([provider(resets)], now);
    expect(html.indexOf(iso(hour))).toBeLessThan(html.indexOf(iso(3 * hour)));
    expect(html).toContain("Unknown");
    expect(html).not.toContain("if unused");
    expect(html).toContain("Codex CLI");
  });

  test("distinguishes stale and passed observations from confirmed current balances", () => {
    const past = balance({ expiry: { kind: "at", at: iso(-hour) } });
    const html = renderExpirySummary([provider(past, { stale: true })], now);
    expect(html).toContain("Passed · update needed");
    expect(html).toContain("Stale");
    expect(renderExpirySummary([provider(past, { latestOk: false })], now)).toBe("");
  });

  test("does not mistake renewal, zero, or a non-expiring balance for an expiry", () => {
    const renewal = balance({ remaining: 1, expiry: { kind: "never" }, renewsAt: iso(hour) });
    expect(renderExpirySummary([provider(renewal), provider(balance({ remaining: 0 }))], now)).toBe("");
  });

  test("escapes provider and balance names", () => {
    const html = renderExpirySummary([provider(balance({ label: "<reset>" }), { displayName: "<provider>" })], now);
    expect(html).toContain("&lt;reset&gt;");
    expect(html).toContain("&lt;provider&gt;");
    expect(html).not.toContain("<provider>");
  });
});
