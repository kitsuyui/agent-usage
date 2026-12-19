import type { UsageSnapshot } from "../domain/types.ts";

/** How to drive a provider's interactive TUI to reveal its usage/quota screen. */
export interface TuiCaptureConfig {
  /** Shell command that launches the provider's interactive CLI. */
  command: string;
  /** Tested against the captured pane; matches once the CLI is ready for input. */
  readyPattern: RegExp;
  /** Slash command sent once ready, e.g. "/usage". */
  slashCommand: string;
  /** Tested against the captured pane; matches once the usage screen has rendered. */
  expectedPattern: RegExp;
  /** Stop before typing into a login, unsupported-client, or trust dialog. */
  blockedPattern?: RegExp;
  /** Known interstitial prompts to auto-dismiss while waiting for `readyPattern`. */
  interstitials?: { pattern: RegExp; sendKeys: string }[];
}

type CaptureSource =
  | { /** Select a capture source using the installed version, if known. */ capture: (cliVersion?: string) => Promise<string>; tui?: never }
  | { /** Interactive fallback for CLIs that expose usage only in their TUI. */ tui: TuiCaptureConfig; capture?: never };

/** A pluggable source of rate-limit/usage data for one agent CLI. */
export type UsageProvider = CaptureSource & {
  id: string;
  displayName: string;
  /** Argument vector that prints the CLI version without starting its TUI. */
  versionCommand: string[];
  /** Turns captured provider output into a provider-neutral snapshot. */
  parse(raw: string, observedAt: string): UsageSnapshot;
};
