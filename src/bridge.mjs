import fs from "node:fs";
import path from "node:path";
import { log, logError } from "./log.mjs";

/**
 * 文件信箱桥接：
 *
 *   %APPDATA%\AE-MCP\ipc\
 *     server.json                 服务心跳 {ts,pid,version}
 *     panel.json                  AE 面板心跳 {ts,app,version,project,panel}
 *     cmd-<serverId>-<seq>.json   服务 -> 面板 {id,code,undo,label}
 *     res-<serverId>-<seq>.json   面板 -> 服务 {id,ok,result} 或 {id,ok:false,error}
 *
 * 之所以不用 TCP：After Effects 的 ExtendScript Socket.read() 在无数据时会
 * 阻塞约 10 秒，且 timeout 属性无效，会卡死 AE 主线程。文件轮询稳定可控。
 */
export function createBridge(config) {
  const dir = config.ipcDir;
  const serverId = `s${process.pid.toString(36)}${Date.now().toString(36)}`;
  let seq = 0;
  let timer = null;
  let queue = Promise.resolve();

  const panelFile = path.join(dir, "panel.json");
  const serverFile = path.join(dir, "server.json");

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function ensureDir() {
    fs.mkdirSync(dir, { recursive: true });
  }

  function readJson(file) {
    try {
      return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      return null;
    }
  }

  function writeAtomic(file, obj) {
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(obj), "utf8");
    fs.renameSync(tmp, file);
  }

  function readPanel() {
    const info = readJson(panelFile);
    if (!info || !info.ts) return null;
    if (Date.now() - info.ts > config.staleMs) return null;
    return info;
  }

  function writeServerHeartbeat() {
    try {
      ensureDir();
      writeAtomic(serverFile, {
        ts: Date.now(),
        pid: process.pid,
        version: "1.1.0",
        serverId,
      });
    } catch (err) {
      logError("写入服务心跳失败:", err.message);
    }
  }

  function cleanupStale() {
    const cutoff = Date.now() - 60 * 60 * 1000;
    try {
      for (const name of fs.readdirSync(dir)) {
        if (!/^(cmd|res)-/.test(name) && !name.endsWith(".tmp")) continue;
        const full = path.join(dir, name);
        try {
          const st = fs.statSync(full);
          if (st.mtimeMs < cutoff) fs.unlinkSync(full);
        } catch {
          /* ignore */
        }
      }
    } catch {
      /* ignore */
    }
  }

  function start() {
    ensureDir();
    cleanupStale();
    writeServerHeartbeat();
    timer = setInterval(() => {
      writeServerHeartbeat();
      cleanupStale();
    }, config.heartbeatMs);
    timer.unref?.();
    log(`文件信箱桥接就绪: ${dir}`);
    return Promise.resolve();
  }

  async function execCall(code, options) {
    const { timeoutMs, undo, label } = options;
    const panel = readPanel();
    if (!panel) {
      throw new Error(
        "AE 面板未运行。请：① 打开 After Effects；② 在「窗口」菜单底部打开 AE MCP Bridge 面板。" +
          "若面板显示“等待 MCP 服务”，请确认 AI 客户端已启动 ae-mcp 服务。"
      );
    }

    const id = `${serverId}-${String(++seq).padStart(6, "0")}`;
    const cmdFile = path.join(dir, `cmd-${id}.json`);
    const resFile = path.join(dir, `res-${id}.json`);

    writeAtomic(cmdFile, { id, code, undo: Boolean(undo), label, ts: Date.now() });

    const deadline = Date.now() + timeoutMs;
    let lastError = null;

    while (Date.now() < deadline) {
      if (fs.existsSync(resFile)) {
        const msg = readJson(resFile);
        if (msg) {
          try {
            fs.unlinkSync(resFile);
          } catch {
            /* ignore */
          }
          try {
            fs.unlinkSync(cmdFile);
          } catch {
            /* ignore */
          }
          if (msg.ok) return msg.result;
          const err = new Error(msg.error || "AE 端执行失败");
          err.aeError = true;
          throw err;
        }
        lastError = "响应文件不完整";
      }
      await sleep(30);
    }

    try {
      fs.unlinkSync(cmdFile);
    } catch {
      /* ignore */
    }
    throw new Error(
      `等待 AE 响应超时（${Math.round(timeoutMs / 1000)}s）${
        lastError ? `：${lastError}` : ""
      }。若正在渲染大工程，请减少范围或调大超时。`
    );
  }

  /**
   * 串行执行：AE 面板一次只处理一条命令，排队可以保证顺序和回包对应。
   */
  function call(code, options = {}) {
    const opts = {
      timeoutMs: options.timeoutMs || config.defaultTimeoutMs,
      undo: options.undo !== false,
      label: options.label || "command",
    };
    const run = () => execCall(code, opts);
    const p = queue.then(run, run);
    queue = p.then(
      () => undefined,
      () => undefined
    );
    return p;
  }

  function stop() {
    if (timer) clearInterval(timer);
    try {
      const info = readJson(serverFile);
      if (info && info.serverId === serverId) fs.unlinkSync(serverFile);
    } catch {
      /* ignore */
    }
  }

  return {
    start,
    stop,
    call,
    isConnected: () => Boolean(readPanel()),
    getClient: () => readPanel(),
    getIpcDir: () => dir,
  };
}
