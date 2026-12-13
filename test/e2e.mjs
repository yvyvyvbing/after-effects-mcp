import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { startFakeAe } from "./fake-ae.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const IPC = path.join(ROOT, "test", ".ipc-e2e");

fs.rmSync(IPC, { recursive: true, force: true });
fs.mkdirSync(IPC, { recursive: true });

const child = spawn(process.execPath, ["server.mjs"], {
  cwd: ROOT,
  env: { ...process.env, AE_MCP_IPC_DIR: IPC },
  stdio: ["pipe", "pipe", "pipe"],
});

const serverLog = [];
child.stderr.setEncoding("utf8");
child.stderr.on("data", (d) => {
  serverLog.push(d);
  if (process.env.AE_MCP_TEST_VERBOSE) process.stderr.write("[server] " + d);
});

const rl = readline.createInterface({ input: child.stdout });
let seq = 0;
const pending = new Map();

rl.on("line", (line) => {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  if (msg.id !== undefined && pending.has(msg.id)) {
    const { resolve } = pending.get(msg.id);
    pending.delete(msg.id);
    resolve(msg);
  }
});

function rpc(method, params, timeoutMs = 20000) {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`RPC 超时: ${method}`));
    }, timeoutMs);
    pending.set(id, {
      resolve: (msg) => {
        clearTimeout(timer);
        resolve(msg);
      },
    });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
}

function textOf(msg) {
  return (msg.result?.content || [])
    .filter((c) => c.type === "text")
    .map((c) => c.text)
    .join("\n");
}

async function main() {
  const init = await rpc("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "e2e-test", version: "1.0.0" },
  });
  assert.equal(init.result.serverInfo.name, "ae-mcp");
  assert.equal(init.result.protocolVersion, "2025-06-18");

  child.stdin.write(
    JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n"
  );

  const list = await rpc("tools/list", {});
  const names = list.result.tools.map((t) => t.name);
  assert.ok(names.length >= 25, `工具数量不足: ${names.length}`);
  assert.ok(names.includes("ae_status"));
  assert.ok(names.includes("ae_image_pipeline"));
  console.log(`✓ tools/list: ${names.length} 个工具`);

  const before = await rpc("tools/call", { name: "ae_status", arguments: {} });
  assert.equal(before.result.isError, true);
  assert.ok(textOf(before).includes("AE 面板未运行"));
  console.log("✓ 未连接时返回明确错误");

  const fake = startFakeAe(IPC);
  await new Promise((r) => setTimeout(r, 300));

  const status = await rpc("tools/call", { name: "ae_status", arguments: {} });
  assert.equal(status.result.isError, false);
  assert.ok(textOf(status).includes("26.2.1"));
  console.log("✓ ae_status 通过文件信箱返回 AE 信息");

  const created = await rpc("tools/call", {
    name: "ae_create_comp",
    arguments: { name: "测试合成", width: 1920, height: 1080, duration: 10, frameRate: 30 },
  });
  assert.equal(created.result.isError, false);
  assert.ok(textOf(created).includes("测试合成"));
  console.log("✓ ae_create_comp 正常执行");

  const invalid = await rpc("tools/call", {
    name: "ae_create_comp",
    arguments: { width: 1920 },
  });
  assert.equal(invalid.result.isError, true);
  assert.ok(textOf(invalid).includes("参数校验失败"));
  console.log("✓ 参数校验生效");

  fake.close();
  await new Promise((r) => setTimeout(r, 200));

  const afterClose = await rpc("tools/call", { name: "ae_status", arguments: {} });
  assert.equal(afterClose.result.isError, true);
  console.log("✓ AE 断线后返回明确错误");

  console.log("\n全部端到端测试通过 ✅");
}

main()
  .catch((err) => {
    console.error("\n测试失败:", err.message);
    console.error(serverLog.join(""));
    process.exitCode = 1;
  })
  .finally(() => {
    try {
      child.stdin.end();
    } catch {}
    setTimeout(() => child.kill(), 300);
  });
