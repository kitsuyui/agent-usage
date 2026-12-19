import { describe, expect, test } from "bun:test";
import { buildTmuxCommand, captureTui, type TmuxResult } from "../../src/capture/tmux.ts";
import { geminiProvider } from "../../src/providers/gemini/index.ts";
import { classifyCaptureFailure } from "../../src/capture/collect.ts";

describe("tmux capture isolation", () => {
  test("uses a dedicated socket and ignores user tmux configuration", () => {
    expect(buildTmuxCommand(["list-sessions"], "agent-usage-test")).toEqual([
      "tmux",
      "-L",
      "agent-usage-test",
      "-f",
      "/dev/null",
      "list-sessions",
    ]);
  });
});

const success: TmuxResult = { stdout: "", stderr: "", exitCode: 0 };

describe("TUI readiness", () => {
  test("does not press Enter if the Gemini login screen appears after typing /model", async () => {
    const calls: string[][] = [];
    const screens = ["Type your message", "Sign in with Google"];
    const raw = await captureTui("gemini", geminiProvider.tui!, {
      runTmux: async (args) => {
        calls.push(args);
        return { ...success, stdout: args[0] === "capture-pane" ? screens.shift() ?? "" : "0" };
      },
      sleep: async () => {},
    });
    expect(raw).toBe("Sign in with Google");
    expect(calls.some(args => args.includes("/model"))).toBe(true);
    expect(calls.some(args => args.includes("Enter"))).toBe(false);
  });

  test("stops at a Gemini login or trust dialog without typing into it", async () => {
    for (const [dialog, code] of [
      ["Failed to sign in. This client is no longer supported for Gemini Code Assist for individuals.", "unsupported_account"],
      ["Sign in with Google", "authentication_required"],
      ["Do you trust the files in this folder?", "workspace_trust_required"],
    ] as const) {
      const calls: string[][] = [];
      const pane = "Type your message\n" + dialog;
      const raw = await captureTui("gemini", geminiProvider.tui!, {
        runTmux: async (args) => {
          calls.push(args);
          return { ...success, stdout: args[0] === "capture-pane" ? pane : "0" };
        },
        sleep: async () => {},
      });
      expect(classifyCaptureFailure(raw).code).toBe(code);
      expect(calls.filter(args => args[0] === "send-keys").every(args => args.includes("C-c"))).toBe(true);
      expect(calls.at(-1)?.[0]).toBe("kill-session");
    }
  });

  test("does not expose raw tmux stderr when launch fails", async () => {
    const stderrSentinel = "private-account-context@example.invalid";
    const runTmux = async (args: string[]): Promise<TmuxResult> => (
      args[0] === "new-session"
        ? { stdout: "", stderr: stderrSentinel, exitCode: 42 }
        : success
    );

    await expect(captureTui("test", {
      command: "test-cli",
      readyPattern: /ready/,
      slashCommand: "/usage",
      expectedPattern: /usage/,
    }, { runTmux })).rejects.toThrow('provider "test" TUI failed to launch (exit code 42)');

    try {
      await captureTui("test", {
        command: "test-cli",
        readyPattern: /ready/,
        slashCommand: "/usage",
        expectedPattern: /usage/,
      }, { runTmux });
    } catch (error) {
      expect(error).not.toHaveProperty("message", expect.stringContaining(stderrSentinel));
    }
  });

  test("waits through a delayed healthy startup before sending the usage command", async () => {
    const calls: string[][] = [];
    let captures = 0;
    const runTmux = async (args: string[]): Promise<TmuxResult> => {
      calls.push(args);
      if (args[0] === "capture-pane") {
        captures += 1;
        return { ...success, stdout: captures < 3 ? "loading" : captures === 3 ? "ready" : "usage" };
      }
      if (args[0] === "list-panes") return { ...success, stdout: "0" };
      return success;
    };

    await expect(captureTui("test", {
      command: "test-cli",
      readyPattern: /ready/,
      slashCommand: "/usage",
      expectedPattern: /usage/,
    }, {
      pollAttempts: 4,
      pollIntervalMs: 0,
      expectedAttempts: 1,
      sleep: async () => {},
      runTmux,
    })).resolves.toBe("usage");

    const captureIndexes = calls
      .map((args, index) => args[0] === "capture-pane" ? index : -1)
      .filter((index) => index >= 0);
    expect(calls.findIndex((args) => args.includes("/usage"))).toBeGreaterThan(captureIndexes[2] ?? -1);
  });

  test("does not send a slash command when startup never becomes ready and cleans up", async () => {
    const calls: string[][] = [];
    const runTmux = async (args: string[]): Promise<TmuxResult> => {
      calls.push(args);
      if (args[0] === "capture-pane") return { ...success, stdout: "still loading" };
      if (args[0] === "list-panes") return { ...success, stdout: "0" };
      return success;
    };

    await expect(captureTui("test", {
      command: "test-cli",
      readyPattern: /ready/,
      slashCommand: "/usage",
      expectedPattern: /usage/,
    }, {
      pollAttempts: 2,
      pollIntervalMs: 0,
      sleep: async () => {},
      runTmux,
    })).rejects.toThrow('provider "test" TUI did not become ready before startup timeout');

    expect(calls.some((args) => args.includes("/usage"))).toBe(false);
    expect(calls.filter((args) => args[0] === "kill-session")).toHaveLength(2);
  });
});
