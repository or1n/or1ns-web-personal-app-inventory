// Server log: every API call, job and error, with the time, shown in the server's window and appended to
// data/logs/server-YYYY.MM.DD.log, so what happened can always be read back.
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { DATA } from "./config.mjs";

const dir = join(DATA, "logs");
const C = { reset: "\x1b[0m", dim: "\x1b[90m", red: "\x1b[31m", green: "\x1b[32m", cyan: "\x1b[36m", yellow: "\x1b[33m" };
// Local date, like the times on each line (an ISO date is UTC and would put the hours after midnight in yesterday's file).
const day = () => { const d = new Date(); const p = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())}`; };
const time = () => new Date().toTimeString().slice(0, 8);

/** level: info | job | ok | warn | error */
export function log(text, level = "info") {
  const line = `[${time()}] ${level === "info" ? "" : `${level.toUpperCase()} `}${text}`;
  const color = { job: C.cyan, ok: C.green, warn: C.yellow, error: C.red }[level] || C.dim;
  process.stdout.write(`${color}${line}${C.reset}\n`);
  try {
    mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, `server-${day()}.log`), line + "\n", "utf8");
  } catch { /* a log that cannot be written never stops the server */ }
}

export const LOG_DIR = dir;
