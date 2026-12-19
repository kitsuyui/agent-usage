import { captureCommand } from "../../capture/command.ts";
import type { UsageProvider } from "../types.ts";
import { parseMuseUsage } from "./parse.ts";

export const museProvider: UsageProvider = {
  id: "muse",
  displayName: "Muse Code",
  versionCommand: ["muse", "--version"],
  capture: () => captureCommand(["muse", "usage", "--json"]),
  parse: parseMuseUsage,
};

export { parseMuseUsage } from "./parse.ts";
