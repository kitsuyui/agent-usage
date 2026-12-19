import type { UsageProvider } from "../types.ts";
import { DEFAULT_INTERSTITIALS } from "../shared.ts";
import { AI_CREDITS, parseCopilotUsage } from "./parse.ts";

export const copilotProvider: UsageProvider = {
  id: "copilot",
  displayName: "GitHub Copilot CLI",
  versionCommand: ["copilot", "--version"],
  tui: {
    command: "copilot",
    readyPattern: /\/ commands · \? help/,
    slashCommand: "/usage",
    expectedPattern: AI_CREDITS,
    interstitials: DEFAULT_INTERSTITIALS,
  },
  parse: parseCopilotUsage,
};

export { parseCopilotUsage } from "./parse.ts";
