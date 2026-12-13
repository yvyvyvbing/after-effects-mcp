#!/usr/bin/env node
import { loadConfig } from "./src/config.mjs";
import { initLogger, log, logError } from "./src/log.mjs";
import { createBridge } from "./src/bridge.mjs";
import { startMcp } from "./src/mcp-server.mjs";

const config = loadConfig();
initLogger(config.logFile);

log("========================================");
log("启动 ae-mcp v1.1.0（文件信箱模式）");
log(`IPC 目录: ${config.ipcDir}`);
log(`预览目录: ${config.previewDir}`);

const bridge = createBridge(config);

try {
  await bridge.start();
} catch (err) {
  logError("启动失败:", err.message);
  process.exit(1);
}

startMcp({ bridge, config });

process.on("SIGINT", () => {
  log("收到 SIGINT，关闭服务");
  bridge.stop();
  process.exit(0);
});
process.on("SIGTERM", () => {
  bridge.stop();
  process.exit(0);
});
