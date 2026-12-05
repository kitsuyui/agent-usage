import { expect, test } from "bun:test";
import { decodeBalanceHistory, encodeBalanceHistory, type BalanceHistoryPoint } from "../../src/domain/balance-history-encoding.ts";

test("compact balance history preserves every observation while deduplicating balances", () => {
  const balance = { id: "resets", kind: "manual_reset" as const, label: "Manual resets", unit: "reset", remaining: 1, expiry: { kind: "unknown" as const } };
  const history: BalanceHistoryPoint[] = Array.from({ length: 100 }, (_, index) => ({
    observedAt: new Date(1_000 * index).toISOString(), ok: true, creditBalances: [balance],
  }));
  history.push({ observedAt: "2026-01-01T00:00:00Z", ok: false, creditBalances: null });
  history.push({ observedAt: "2026-01-01T00:05:00Z", ok: true, creditBalances: [] });
  const encoded = encodeBalanceHistory(history);
  expect(decodeBalanceHistory(encoded)).toEqual(history);
  expect(encoded.balances).toHaveLength(2);
  expect(JSON.stringify(encoded).length).toBeLessThan(JSON.stringify(history).length / 2);
});
