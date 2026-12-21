// E.D.I.T.H. helper core logic. No Firebase imports here, so it can be tested on its own.
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const STYLE_FILE = path.join(here, "style.md");
export const JSON_FILE = path.join(here, "json.md");
export const WORK_DIR = path.join(homedir(), "edith-work");
export const MAX_AGE_MS = 5 * 60 * 1000;
export const RUN_TIMEOUT_MS = 150000;

// Tidy a reply for speaking aloud: no markdown symbols, sensible length.
export function clean(text) {
  let t = String(text || "").replace(/```[\s\S]*?```/g, " ").replace(/[*_`#>]+/g, "").replace(/\s+/g, " ").trim();
  if (t.length > 1500) t = t.slice(0, 1500).replace(/\s\S*$/, "") + "...";
  return t || "I have nothing to add.";
}

// Run the Claude Code command line once, with no tools, and return its plain-text answer.
export function runClaude(text, spawnFn = spawn, kind) {
  return new Promise((resolve, reject) => {
    mkdirSync(WORK_DIR, { recursive: true });
    const env = { ...process.env };
    delete env.ANTHROPIC_API_KEY; // never fall back to pay-per-use billing
    delete env.ANTHROPIC_AUTH_TOKEN;
    // "json" requests (calendar actions) get a strict JSON-only prompt instead of the spoken persona
    const isJson = kind === "json";
    const args = ["-p", "--append-system-prompt-file", isJson ? JSON_FILE : STYLE_FILE, "--tools", "", "--max-turns", isJson ? "2" : "3", "--output-format", "text"];
    const child = spawnFn("claude", args, { cwd: WORK_DIR, env, stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "", finished = false;
    const timer = setTimeout(() => {
      if (finished) return;
      finished = true;
      child.kill("SIGKILL");
      reject(new Error("timed out"));
    }, RUN_TIMEOUT_MS);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (code === 0 && out.trim()) resolve(out.trim());
      else reject(new Error((err.trim().split("\n").pop() || "exit code " + code).slice(0, 200)));
    });
    child.stdin.end(String(text).slice(0, isJson ? 12000 : 4000));
  });
}

// Handle one request document. `deps` = { run, now, serverTimestamp }.
export async function handle(ref, data, deps) {
  const created = data.createdAt && data.createdAt.toMillis ? data.createdAt.toMillis() : deps.now();
  if (deps.now() - created > MAX_AGE_MS) {
    await ref.update({ status: "expired" });
    return "expired";
  }
  const claimed = await ref.firestore.runTransaction(async (t) => {
    const snap = await t.get(ref);
    if (!snap.exists || snap.data().status !== "pending") return false;
    t.update(ref, { status: "working" });
    return true;
  });
  if (!claimed) return "skipped";
  try {
    const out = await deps.run(data.text, undefined, data.kind);
    const reply = data.kind === "json" ? String(out).slice(0, 8000) : clean(out);
    await ref.update({ status: "done", reply, doneAt: deps.serverTimestamp() });
    return "done";
  } catch (e) {
    await ref.update({ status: "error", reply: "I couldn't get an answer just now. " + String(e.message || e).slice(0, 120) });
    return "error";
  }
}

// Process requests one at a time so a small server isn't overloaded.
export function makeQueue() {
  let chain = Promise.resolve();
  return (job) => {
    chain = chain.then(job).catch((e) => console.error("job failed:", e && e.message));
    return chain;
  };
}
