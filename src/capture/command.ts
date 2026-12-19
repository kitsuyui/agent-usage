import { CaptureError } from "./collect.ts";

/** Read a one-shot usage command without a shell, prompts or a conversation. */
export async function captureCommand(command: string[], timeoutMs = 30_000): Promise<string> {
  const proc = Bun.spawn(command, { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    proc.kill("SIGKILL");
  }, timeoutMs);
  try {
    const [exitCode, stdout, stderr] = await Promise.all([
      proc.exited,
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
    ]);
    if (timedOut) throw new CaptureError("command timed out");
    if (exitCode !== 0) throw new CaptureError(stderr || stdout);
    return stdout;
  } finally {
    clearTimeout(timer);
  }
}
