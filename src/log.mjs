import fs from "node:fs";

let logFile = null;

export function initLogger(file) {
  logFile = file;
}

/** 只能写 stderr：stdout 是 MCP 协议通道，写入任何日志都会破坏协议。 */
export function log(...args) {
  const line = `[${new Date().toISOString()}] ${args
    .map((a) => (typeof a === "string" ? a : JSON.stringify(a)))
    .join(" ")}`;
  try {
    process.stderr.write(line + "\n");
  } catch {
    /* ignore */
  }
  if (logFile) {
    try {
      fs.appendFileSync(logFile, line + "\n");
    } catch {
      /* ignore */
    }
  }
}

export function logError(...args) {
  log("[ERROR]", ...args);
}
