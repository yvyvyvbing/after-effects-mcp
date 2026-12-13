import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return {};
  }
}

/**
 * 配置优先级：环境变量 > config.json > 默认值
 *
 * 通信方式：文件信箱（不依赖网络端口，避免 AE ExtendScript Socket 的阻塞问题）
 * 默认目录：%APPDATA%\AE-MCP\ipc
 */
export function loadConfig() {
  const fileCfg = readJson(path.join(ROOT, "config.json"));

  const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
  const ipcDir = path.resolve(
    process.env.AE_MCP_IPC_DIR || fileCfg.ipcDir || path.join(appData, "AE-MCP", "ipc")
  );
  const previewDir = path.resolve(
    ROOT,
    process.env.AE_MCP_PREVIEW_DIR || fileCfg.previewDir || "previews"
  );
  const logDir = path.join(ROOT, "logs");

  fs.mkdirSync(ipcDir, { recursive: true });
  fs.mkdirSync(previewDir, { recursive: true });
  fs.mkdirSync(logDir, { recursive: true });

  return {
    root: ROOT,
    ipcDir,
    previewDir,
    logFile: path.join(logDir, "ae-mcp.log"),
    defaultTimeoutMs: Number(process.env.AE_MCP_TIMEOUT_MS || fileCfg.timeoutMs || 120000),
    heartbeatMs: 2000,
    staleMs: 10000,
  };
}
