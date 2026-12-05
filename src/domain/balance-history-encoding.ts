import type { CreditBalance } from "./credit-balances.ts";

export interface BalanceHistoryPoint {
  observedAt: string;
  ok: boolean;
  creditBalances: CreditBalance[] | null;
}

/** Deduplicate repeated balance payloads without discarding observations or gaps. */
export interface CompactBalanceHistory {
  balances: CreditBalance[][];
  points: [observedAt: string, ok: boolean, balanceIndex: number][];
}

export function encodeBalanceHistory(history: BalanceHistoryPoint[]): CompactBalanceHistory {
  const balances: CreditBalance[][] = [];
  const indices = new Map<string, number>();
  const points: CompactBalanceHistory["points"] = history.map(({ observedAt, ok, creditBalances }) => {
    if (creditBalances === null) return [observedAt, ok, -1];
    const key = JSON.stringify(creditBalances);
    let index = indices.get(key);
    if (index === undefined) {
      index = balances.length;
      indices.set(key, index);
      balances.push(creditBalances);
    }
    return [observedAt, ok, index];
  });
  return { balances, points };
}

export function decodeBalanceHistory(history: CompactBalanceHistory): BalanceHistoryPoint[] {
  return history.points.map(([observedAt, ok, index]) => ({
    observedAt, ok, creditBalances: index === -1 ? null : history.balances[index]!,
  }));
}
