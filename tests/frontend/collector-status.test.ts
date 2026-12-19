import { describe, expect, test } from "bun:test";
import { manualResetsLabel, statusLabel } from "../../frontend/collector-status.ts";

describe("statusLabel", () => {
  test("distinguishes missing quota from authentication and account restrictions", () => {
    const failed = (errorCode: string) => statusLabel({ status: "failing", errorCode });
    expect(failed("usage_windows_unavailable")).toBe("No quota reported");
    expect(failed("unsupported_account")).toBe("Account type unsupported");
    expect(failed("authentication_required")).toBe("Sign-in required");
    expect(failed("workspace_trust_required")).toBe("Folder trust required");
    expect(failed("unknown")).toBe("Failing");
    expect(statusLabel({ status: "healthy", errorCode: null })).toBe("Healthy");
    expect(statusLabel({ status: "no_data", errorCode: null })).toBe("No data");
  });
});

describe("manualResetsLabel", () => {
  test("preserves a zero count", () => {
    expect(manualResetsLabel({ latestOk: true, stale: false, resetCredits: 0 })).toBe("0");
  });

  test("distinguishes a missing count from an unavailable latest capture", () => {
    expect(manualResetsLabel({ latestOk: true, stale: false, resetCredits: null })).toBe("Not reported");
    expect(manualResetsLabel({ latestOk: false, stale: false, resetCredits: null })).toBe("Unavailable");
    expect(manualResetsLabel({ latestOk: null, stale: false, resetCredits: null })).toBe("Unavailable");
  });

  test("marks a stale reported count", () => {
    expect(manualResetsLabel({ latestOk: true, stale: true, resetCredits: 3 })).toBe("3 · stale");
  });
});
