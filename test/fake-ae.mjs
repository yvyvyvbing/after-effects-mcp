import fs from "node:fs";
import path from "node:path";

/**
 * 模拟 After Effects 面板（文件信箱协议），用于没有 AE 时测试服务端。
 */
export function startFakeAe(ipcDir) {
  fs.mkdirSync(ipcDir, { recursive: true });
  const panelFile = path.join(ipcDir, "panel.json");

  const writeHeartbeat = () => {
    fs.writeFileSync(
      panelFile,
      JSON.stringify({
        ts: Date.now(),
        app: "26.2.1",
        project: "test.aep",
        panel: "1.0.0",
      })
    );
  };

  writeHeartbeat();
  const heartbeatTimer = setInterval(writeHeartbeat, 1000);
  heartbeatTimer.unref?.();

  const pollTimer = setInterval(() => {
    let names = [];
    try {
      names = fs
        .readdirSync(ipcDir)
        .filter((n) => n.startsWith("cmd-") && n.endsWith(".json"))
        .sort();
    } catch {
      return;
    }
    for (const name of names.slice(0, 3)) {
      const full = path.join(ipcDir, name);
      let msg;
      try {
        msg = JSON.parse(fs.readFileSync(full, "utf8"));
      } catch {
        continue;
      }
      try {
        fs.unlinkSync(full);
      } catch {}
      let result;
      const code = String(msg.code || "");
      if (code.includes("addComp(")) {
        result = {
          id: 12,
          name: "测试合成",
          width: 1920,
          height: 1080,
          duration: 10,
          frameRate: 30,
          bgColor: "#000000",
        };
      } else if (code.includes("app.version")) {
        result = {
          aeVersion: "26.2.1",
          projectName: "test.aep",
          projectPath: "",
          compCount: 1,
          itemCount: 1,
          activeComp: "测试合成",
          panelVersion: "1.0.0",
          renderQueueItems: 0,
        };
      } else if (code.includes("layers.addText")) {
        result = { index: 1, name: "Text 1", type: "text", text: "你好" };
      } else if (code.includes("saveFrameToPng")) {
        result = { path: "C:\\fake\\frame.png", time: 0, width: 100, height: 100 };
      } else {
        result = { ok: true };
      }
      fs.writeFileSync(
        path.join(ipcDir, `res-${msg.id}.json`),
        JSON.stringify({ id: msg.id, ok: true, result, ms: 5 })
      );
    }
  }, 50);
  pollTimer.unref?.();

  return {
    ipcDir,
    close() {
      clearInterval(heartbeatTimer);
      clearInterval(pollTimer);
      try {
        fs.unlinkSync(panelFile);
      } catch {}
    },
  };
}
