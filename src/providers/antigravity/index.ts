import { captureCommand } from "../../capture/command.ts";
import { captureTui } from "../../capture/tmux.ts";
import type { TuiCaptureConfig, UsageProvider } from "../types.ts";
import { DEFAULT_INTERSTITIALS } from "../shared.ts";
import { parseAntigravityUsage } from "./parse.ts";

const legacyTui: TuiCaptureConfig = {
  command: "agy",
  readyPattern: /shortcuts/,
  slashCommand: "/usage",
  expectedPattern: /Refreshes in|Quota available/,
  interstitials: DEFAULT_INTERSTITIALS,
};

/** Only known versions before 1.5.22 need interactive capture. */
export function needsLegacyTui(version?: string): boolean {
  const parts = version?.match(/\bv?(\d+)\.(\d+)\.(\d+)\b/i);
  if (!parts) return false;
  const major = Number(parts[1]);
  const minor = Number(parts[2]);
  return major < 1 || (major === 1 && (minor < 5 || (minor === 5 && Number(parts[3]) < 22)));
}

export const antigravityProvider: UsageProvider = {
  id: "antigravity",
  displayName: "Antigravity",
  versionCommand: ["agy", "--version"],
  capture: (version) => needsLegacyTui(version)
    ? captureTui("antigravity", legacyTui)
    : captureCommand(["agy", "usage", "--json"]),
  parse: parseAntigravityUsage,
};

export { parseAntigravityUsage } from "./parse.ts";
