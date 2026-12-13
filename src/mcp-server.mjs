import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { TOOLS, getTool } from "./tools.mjs";
import { validate } from "./validate.mjs";
import { log, logError } from "./log.mjs";

const SUPPORTED_PROTOCOLS = ["2024-11-05", "2025-03-26", "2025-06-18"];
const SERVER_INFO = {
  name: "ae-mcp",
  title: "Adobe After Effects MCP",
  version: "1.1.0",
};

function imagePart(filePath) {
  try {
    const ext = path.extname(filePath).toLowerCase();
    const mimeType =
      ext === ".png" ? "image/png" : ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" : null;
    if (!mimeType) return null;
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size === 0) return null;
    if (stat.size > 10 * 1024 * 1024) {
      log(`预览图超过 10MB，跳过内联返回: ${filePath}`);
      return null;
    }
    return {
      type: "image",
      data: fs.readFileSync(filePath).toString("base64"),
      mimeType,
    };
  } catch (err) {
    logError("读取预览图失败:", filePath, err.message);
    return null;
  }
}

export function startMcp({ bridge, config }) {
  let initialized = false;

  const send = (message) => {
    if (!process.stdout.writable) return;
    process.stdout.write(JSON.stringify(message) + "\n");
  };

  const sendResult = (id, result) => send({ jsonrpc: "2.0", id, result });
  const sendError = (id, code, message, data) =>
    send({ jsonrpc: "2.0", id, error: { code, message, ...(data ? { data } : {}) } });

  async function handleToolsCall(id, params) {
    const name = params?.name;
    const args = params?.arguments ?? {};
    const tool = getTool(name);
    if (!tool) {
      return sendResult(id, {
        content: [{ type: "text", text: `未知工具: ${name}` }],
        isError: true,
      });
    }

    try {
      validate(tool.inputSchema, args);
    } catch (err) {
      return sendResult(id, {
        content: [{ type: "text", text: `参数校验失败: ${err.message}` }],
        isError: true,
      });
    }

    const started = Date.now();
    log(`调用工具 ${name}`, JSON.stringify(args).slice(0, 500));

    const ctx = {
      bridge,
      config,
      call: (code, timeoutMs = tool.timeoutMs || config.defaultTimeoutMs) =>
        bridge.call(code, {
          timeoutMs,
          undo: Boolean(tool.mutates),
          label: tool.name,
        }),
    };

    try {
      const out = (await tool.run(args, ctx)) || {};
      const content = [];
      const text =
        typeof out.result === "string" ? out.result : JSON.stringify(out.result ?? null, null, 2);
      content.push({ type: "text", text });

      for (const img of out.images || []) {
        const part = imagePart(img.path || img);
        if (part) content.push(part);
      }

      log(`工具 ${name} 完成，用时 ${Date.now() - started}ms`);
      sendResult(id, { content, isError: false });
    } catch (err) {
      logError(`工具 ${name} 失败:`, err.message);
      sendResult(id, {
        content: [{ type: "text", text: `执行失败: ${err.message}` }],
        isError: true,
      });
    }
  }

  function handleMessage(msg) {
    if (!msg || typeof msg !== "object") return;
    const { id, method, params } = msg;
    const isNotification = id === undefined || id === null;

    if (method === "initialize") {
      const requested = params?.protocolVersion;
      const protocolVersion = SUPPORTED_PROTOCOLS.includes(requested)
        ? requested
        : "2025-06-18";
      initialized = true;
      log(`初始化 MCP 客户端: ${params?.clientInfo?.name || "unknown"}`);
      return sendResult(id, {
        protocolVersion,
        capabilities: {
          tools: { listChanged: false },
        },
        serverInfo: SERVER_INFO,
        instructions:
          "这是 Adobe After Effects 的本地 MCP 服务。使用前请确认 AE 已打开，并在「窗口」菜单中打开 AE MCP Bridge 面板（面板会自动启动桥接）。" +
          "建议先调用 ae_status 检查连接；用 ae_create_comp / ae_add_footage / ae_add_text / ae_add_shape / ae_add_effect 搭建画面，" +
          "用 ae_render_frame 返回当前帧预览，用 ae_image_pipeline 做修图，用 ae_render 输出成片。" +
          "需要调用未封装成员时，先用 ae_api_catalog 查对象族，再用 ae_api_call / ae_api_get / ae_api_set 调用任意方法或属性；ae_run_script 可执行任意 ExtendScript。" +
          "所有时间单位为秒，颜色用 #rrggbb，尺寸单位为像素。",
      });
    }

    if (method === "notifications/initialized") {
      return;
    }

    if (method === "ping") {
      return sendResult(id, {});
    }

    if (method === "tools/list") {
      return sendResult(id, {
        tools: TOOLS.map((t) => ({
          name: t.name,
          title: t.title,
          description: t.description,
          inputSchema: t.inputSchema,
        })),
      });
    }

    if (method === "tools/call") {
      return handleToolsCall(id, params);
    }

    if (method === "resources/list") {
      return sendResult(id, { resources: [] });
    }

    if (method === "prompts/list") {
      return sendResult(id, { prompts: [] });
    }

    if (isNotification) return;
    sendError(id, -32601, `不支持的方法: ${method}`);
  }

  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch (err) {
      logError("无法解析 MCP 消息:", err.message);
      sendError(null, -32700, "Parse error");
      return;
    }
    try {
      handleMessage(msg);
    } catch (err) {
      logError("处理 MCP 消息异常:", err.stack || err.message);
      if (msg && msg.id !== undefined) sendError(msg.id, -32603, err.message);
    }
  });

  rl.on("close", () => {
    log("MCP 客户端已断开，服务退出");
    bridge.stop();
    setTimeout(() => process.exit(0), 50);
  });

  process.on("uncaughtException", (err) => {
    logError("未捕获异常:", err.stack || err.message);
  });
  process.on("unhandledRejection", (err) => {
    logError("未处理的 Promise 拒绝:", err?.stack || String(err));
  });

  log(`ae-mcp 就绪（${initialized ? "" : "等待 MCP 初始化"}），工具数: ${TOOLS.length}`);
}
