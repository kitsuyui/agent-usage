interface CollectorHealth {
  status: "healthy" | "failing" | "stale" | "no_data";
  errorCode: string | null;
}

/** Show the kind of failure next to the provider without displaying CLI output. */
export function statusLabel({ status, errorCode }: CollectorHealth): string {
  if (status === "no_data") return "No data";
  if (status === "healthy") return "Healthy";
  if (status === "stale") return "Stale";
  switch (errorCode) {
    case "authentication_required": return "Sign-in required";
    case "unsupported_account": return "Account type unsupported";
    case "workspace_trust_required": return "Folder trust required";
    case "usage_windows_unavailable": return "No quota reported";
    case "parse_failed": return "Unrecognized output";
    default: return "Failing";
  }
}

export interface CollectorResetStatus {
  latestOk: boolean | null;
  stale: boolean;
  resetCredits: number | null;
}

/** A current count is only meaningful when the most recent collection succeeded. */
export function manualResetsLabel(provider: CollectorResetStatus): string {
  if (provider.latestOk !== true) return "Unavailable";
  if (provider.resetCredits === null) return "Not reported";
  return `${provider.resetCredits}${provider.stale ? " · stale" : ""}`;
}
