import { describe, expect, spyOn, test } from "bun:test";
import { collectSnapshot } from "../../src/capture/collect.ts";
import { captureCommand } from "../../src/capture/command.ts";
import { museProvider } from "../../src/providers/muse/index.ts";

describe("non-interactive usage capture", () => {
  test("uses only stdout on success and passes the captured version to the provider", async () => {
    const data = JSON.stringify({ schemaVersion: 1, allowance: { weekly: { usedPercent: 0 } } });
    const snapshot = await collectSnapshot({
      id: "muse", displayName: "Muse Code", parse: museProvider.parse,
      versionCommand: ["bun", "-e", 'console.log("test 1.2.3")'],
      capture: async (version) => {
        expect(version).toBe("test 1.2.3");
        return captureCommand(["bun", "-e", 'console.error("warning"); console.log(process.argv.at(-1))', data]);
      },
    });
    expect(snapshot).toMatchObject({ ok: true, cliVersion: "test 1.2.3", provider: "muse" });
    expect(snapshot.windows[0]?.usedPercent).toBe(0);
  });

  test("a process that hangs cannot stall the rest of the sampler", async () => {
    await expect(captureCommand(["bun", "-e", "setInterval(() => {}, 1000)"], 100)).rejects.toThrow();
  });

  test("preserves known failure codes without storing command output, hints or exception text", async () => {
    const log = spyOn(console, "error").mockImplementation(() => {});
    const secret = "someone@example.invalid";
    const cases = [
      ["authentication_required", () => captureCommand(["bun", "-e", 'console.error("not logged in: someone@example.invalid");process.exit(1)'])],
      ["authentication_required", () => captureCommand(["bun", "-e", 'console.log("Please sign in to view account usage");process.exit(1)'])],
      ["capture_failed", () => captureCommand(["bun", "-e", 'console.log("someone@example.invalid");process.exit(3)'])],
      ["capture_failed", async () => { throw new Error(secret); }],
      ["usage_windows_unavailable", async () => JSON.stringify({
        schemaVersion: 1, allowance: null, reason: "server_sent_no_usage", hint: secret,
      })],
      ["parse_failed", async () => "not JSON: " + secret],
    ] as const;
    try {
      for (const [code, capture] of cases) {
        const snapshot = await collectSnapshot({
          id: "muse", displayName: "Muse Code", versionCommand: ["bun", "--version"],
          parse: museProvider.parse, capture,
        });
        expect(snapshot).toMatchObject({ ok: false, windows: [], errorCode: code });
        expect(JSON.stringify(snapshot)).not.toContain(secret);
        expect(snapshot.cliVersion).toBeDefined();
      }
      expect(JSON.stringify(log.mock.calls)).not.toContain(secret);
    } finally {
      log.mockRestore();
    }
  });
});
