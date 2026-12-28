/** The Claude Code command line as a stand-in for a user's own answering model. */

import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { z } from "zod";

/** `is_error` is false on real replies; a usage-limit notice arrives as an ordinary result. */
const replySchema = z.object({ is_error: z.literal(false), result: z.string() });

export function askClaude(model: string, system: string, prompt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "claude",
      ["-p", "--model", model, "--tools", "", "--system-prompt", system, "--output-format", "json", "--no-session-persistence"],
      { cwd: tmpdir(), stdio: ["pipe", "pipe", "ignore"], timeout: 120_000 },
    );
    let out = "";
    child.stdout.on("data", (d: Buffer) => (out += d.toString()));
    child.on("error", reject);
    child.on("close", () => {
      try {
        resolve(replySchema.parse(JSON.parse(out.slice(out.indexOf("{")))).result);
      } catch {
        reject(new Error(`claude gave no usable reply: ${out.slice(-200)}`));
      }
    });
    child.stdin.end(prompt);
  });
}
