import type { UsageProvider } from "../types.ts";
import { parseGeminiUsage } from "./parse.ts";

export const geminiProvider: UsageProvider = {
  id: "gemini",
  displayName: "Gemini CLI",
  versionCommand: ["gemini", "--version"],
  tui: {
    command: "gemini",
    readyPattern: /Type your message/i,
    blockedPattern: /sign in with Google|failed to sign in|client is no longer supported|do you trust|trust (?:this )?(?:folder|workspace)\?/i,
    // Open the picker only. Never select a model, sign in, or approve a folder.
    slashCommand: "/model",
    expectedPattern: /Model usage[\s\S]*?▬+\s+\d+%|Remember model for future sessions:[\s\S]*Press Esc to close/i,
  },
  parse: parseGeminiUsage,
};

export { parseGeminiUsage } from "./parse.ts";
