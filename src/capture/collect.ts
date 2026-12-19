import { captureTui } from "./tmux.ts";
import { emptySnapshot, type UsageSnapshot } from "../domain/types.ts";
import { toIsoSeconds } from "../domain/time.ts";
import type { UsageProvider } from "../providers/types.ts";

/** Captures and parses one usage snapshot for a single provider. */
export async function collectSnapshot(provider: UsageProvider): Promise<UsageSnapshot> {
  const observedAt = toIsoSeconds(new Date());
  const cliVersion = await captureCliVersion(provider);
  let raw = "";
  try {
    raw = "capture" in provider
      ? await provider.capture(cliVersion)
      : await captureTui(provider.id, provider.tui);
    let snapshot = provider.parse(raw, observedAt);
    if (!snapshot.ok) {
      const failure = snapshot.errorCode === "usage_windows_unavailable"
        ? { code: snapshot.errorCode, message: "provider reported no quota windows" }
        : classifyCaptureFailure(raw);
      snapshot = { ...snapshot, error: failure.message, errorCode: failure.code };
      logFailure(provider.id, failure);
    }
    if (cliVersion) snapshot = { ...snapshot, cliVersion };
    return snapshot;
  } catch (error) {
    // Exceptions can contain paths, CLI diagnostics or entire RPC responses.
    const failure = error instanceof CaptureError ? error.failure : CAPTURE_FAILED;
    logFailure(provider.id, failure);
    const snapshot = emptySnapshot(provider.id, observedAt, failure.message, failure.code);
    return cliVersion ? { ...snapshot, cliVersion } : snapshot;
  }
}

export const VERSION_TIMEOUT_MS = 30_000;

export async function captureCliVersion(
  provider: UsageProvider,
  options: { timeoutMs?: number } = {},
): Promise<string | undefined> {
  try {
    const proc = Bun.spawn(provider.versionCommand, { stdout: "pipe", stderr: "pipe" });
    const output = Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
    ]);
    const timer = setTimeout(() => proc.kill(), options.timeoutMs ?? VERSION_TIMEOUT_MS);
    const exitCode = await proc.exited;
    clearTimeout(timer);
    const [stdout, stderr] = await output;
    if (exitCode !== 0) return undefined;
    return `${stdout}\n${stderr}`
      .split("\n")
      .map((line) => line.trim())
      .find(Boolean);
  } catch {
    return undefined;
  }
}

const CAPTURE_FAILED = {
  code: "capture_failed",
  message: "provider capture failed before producing usable output",
};

/** Classify process diagnostics before they leave the capture layer. */
export class CaptureError extends Error {
  readonly failure: { code: string; message: string };

  constructor(diagnostic: string) {
    const classified = classifyCaptureFailure(diagnostic);
    const failure = classified.code === "parse_failed" ? CAPTURE_FAILED : classified;
    super(failure.message);
    this.failure = failure;
  }
}

export function classifyCaptureFailure(raw: string): { code: string; message: string } {
  if (/client is no longer supported for Gemini Code Assist/i.test(raw)) {
    return { code: "unsupported_account", message: "Gemini CLI no longer supports this account type" };
  }
  if (/do you trust (?:the files|this folder)|trust (?:this )?(?:folder|workspace)\?/i.test(raw)) {
    return { code: "workspace_trust_required", message: "provider requires workspace trust" };
  }
  if (
    /please use \/login|not logged in|invalid authentication credentials|authentication failed|login required|sign in to|sign in with Google|failed to sign in|unauthorized|\b401\b/i.test(
      raw,
    )
  ) {
    return { code: "authentication_required", message: "provider authentication is required" };
  }
  if (/Loading usage data/i.test(raw)) {
    return { code: "usage_data_unavailable", message: "provider usage data did not finish loading" };
  }
  if (/API Usage Billing/i.test(raw)) {
    return {
      code: "usage_windows_unavailable",
      message: "provider returned usage statistics without rate-limit windows",
    };
  }
  if (raw.trim() === "") {
    return { code: "capture_failed", message: "provider capture returned no output" };
  }
  return { code: "parse_failed", message: "provider output contained no recognized usage windows" };
}

// Captured panes may include account identity, workspace paths, prompts, or
// conversation text. Log only the normalized product-level diagnosis.
function logFailure(
  providerId: string,
  failure: { code: string; message: string },
): void {
  console.error(`[${providerId}] capture failed (${failure.code}): ${failure.message}`);
}
