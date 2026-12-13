# AE MCP — After Effects × AI Agent

[![CI](https://github.com/yvyvyvbing/after-effects-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/yvyvyvbing/after-effects-mcp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
![Node](https://img.shields.io/badge/node-%3E%3D18-brightgreen)

把 Adobe After Effects 变成任意 MCP AI Agent 可以直接操作的工具：读取工程、建合成、加图层、调效果、做关键帧、修图、渲染预览帧和成片。

- **50 个 MCP 工具**：45 个语义化专用工具 + 5 个通用 API 桥。
- **全量 API 可达**：AE 暴露给 ExtendScript 的任意对象、方法、属性都能通过 `ae_api_call/get/set` 调用；不是“只封装了 50 个方法”。
- **零 npm 依赖**：只用 Node.js 内置模块，离线可运行。
- **不占网络端口**：服务与 AE 面板通过本地文件信箱通信，不受防火墙、端口冲突、代理影响。
- **AI 能“看见”画面**：`ae_render_frame` / `ae_image_pipeline` 会把 PNG 作为 MCP 图片内容返回。

已在 **Windows + After Effects 2026 (26.2.1)** 上完成 35 项真实 AE 联调，覆盖通用 API、遮罩、摄像机/灯光、文字动画器、渲染队列、素材解释、预览帧导出等。

---

## 1. 架构

```
AI Agent / MCP 客户端（Cursor、Claude、Cherry Studio、Trae…）
        │  MCP over stdio（JSON-RPC）
        ▼
ae-mcp / server.mjs  （Node.js，零依赖）
        │  文件信箱：%APPDATA%\AE-MCP\ipc\
        │    server.json / panel.json / cmd-*.json / res-*.json
        ▼
AE_MCP_Bridge.jsx  （After Effects ScriptUI 面板）
        │  ExtendScript
        ▼
After Effects
```

**为什么用文件而不是 TCP？**
After Effects 的 ExtendScript `Socket.read()` 在没有数据时会阻塞约 10 秒，`timeout` 属性也不生效，放在面板定时器里会反复卡死 AE 主线程（实测）。文件信箱是毫秒级、可中断、可重试的，稳定得多。

---

## 2. 环境要求

| 项目 | 要求 |
| --- | --- |
| 系统 | Windows 10 / 11 |
| After Effects | 2020 及以上；实测 2026（26.2.1） |
| Node.js | 18 及以上；实测 24.x |
| MCP 客户端 | 支持 stdio 的任意客户端（Cursor、Claude Desktop、Cherry Studio、Trae、自研 Agent） |

---

## 3. 快速开始

### 3.1 获取代码

```powershell
git clone https://github.com/yvyvyvbing/after-effects-mcp.git
cd after-effects-mcp
```

不需要 `npm install`。

### 3.2 安装 AE 面板

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-panel.ps1 -AeRoot "C:\Program Files\Adobe\Adobe After Effects 2026"
```

把 `-AeRoot` 换成你的 AE 安装目录。脚本也会尝试自动发现常见安装位置。

等价于把 `ae\AE_MCP_Bridge.jsx` 复制到：

```text
<AE 安装目录>\Support Files\Scripts\ScriptUI Panels\
```

### 3.3 开启 AE 脚本权限（必须）

After Effects 默认禁止脚本写文件和访问网络：

```text
编辑 > 首选项 > 脚本与表达式
☑ 允许脚本写入文件和访问网络
```

### 3.4 打开面板

重启 After Effects，在 **窗口（Window）菜单最底部** 打开 **AE MCP Bridge**。

面板会自动启动桥接：

- `● 已连接 MCP 服务`：客户端已启动 `ae-mcp`，可以下指令。
- `● 等待 MCP 服务…`：面板已就绪，等待客户端启动服务。

### 3.5 配置 MCP 客户端

服务是标准 **stdio MCP Server**。把下面配置合并到客户端：

```json
{
  "mcpServers": {
    "after-effects": {
      "command": "C:\\Program Files\\nodejs\\node.exe",
      "args": [
        "C:\\path\\to\\after-effects-mcp\\server.mjs"
      ]
    }
  }
}
```

要点：

- `command` 用 `where node` 查到的**完整路径**；GUI 客户端经常没有继承 PATH。
- `args` 用 `server.mjs` 的**绝对路径**，不要用相对路径。
- 不需要端口，也不需要 `AE_MCP_PORT`。

**Cursor**：合并进 `~/.cursor/mcp.json`，重启 Cursor 或重载 MCP。

**Claude Desktop**：合并进 `%APPDATA%\Claude\claude_desktop_config.json`，重启 Claude。

**Cherry Studio**：设置 → MCP 服务器 → 添加 → 类型 `stdio`，命令填 `node.exe` 完整路径，参数填 `server.mjs` 绝对路径。

### 3.6 验证

无 AE 的协议测试：

```powershell
node test\e2e.mjs
```

应看到 `50 个工具` 和全部通过。

真实 AE 验证：打开 AE 和面板后，对 AI 说：

> 用 ae_status 检查 AE 连接，然后建一个 1080×1920、3 秒的合成，加一行文字「你好 AE」并导出预览帧给我看。

---

## 4. 工具清单（50 个）

> AE 脚本对象有 21 个对象族、数百个成员。逐条做成独立工具会让工具列表膨胀到数百个，反而拖累 Agent 选择。本项目的策略是：常用操作 → 45 个语义化工具；任意成员 → 5 个通用 API 工具。完整矩阵见 [docs/API覆盖清单.md](docs/API覆盖清单.md)。

### 工程 / 合成（6）

`ae_status`、`ae_list_comps`、`ae_get_comp`、`ae_create_comp`、`ae_open_comp`、`ae_set_time`

### 素材 / 图层（7）

`ae_import_file`、`ae_add_footage`、`ae_add_solid`、`ae_add_text`、`ae_add_shape`、`ae_add_null`、`ae_add_adjustment`

### 属性 / 动画（6）

`ae_get_layer`、`ae_set_transform`、`ae_set_property`、`ae_get_property`、`ae_add_keyframes`、`ae_set_expression`

### 效果（4）

`ae_add_effect`、`ae_list_effects`、`ae_set_effect`、`ae_remove_effect`

### 图层管理（2）

`ae_layer_op`、`ae_precompose`

### 修图 / 渲染（3）

`ae_image_pipeline`、`ae_render_frame`、`ae_render`

### 项目 / 高级（3）

`ae_save_project`、`ae_open_project`、`ae_run_script`

### 全量 API 桥（5）

| 工具 | 作用 |
| --- | --- |
| `ae_api_catalog` | 查询 21 个 AE 对象族及可达方式，支持分类/关键字过滤 |
| `ae_api_call` | 调用任意对象的任意方法 |
| `ae_api_get` | 读取任意属性，支持点路径 |
| `ae_api_set` | 写入任意属性 |
| `ae_api_inspect` | 探测对象当前实际存在的成员 |

### 高级对象族（14）

| 工具 | 作用 |
| --- | --- |
| `ae_comp_settings` | 合成尺寸/时长/帧率/背景/工作区/运动模糊/快门 |
| `ae_layer_options` | 混合模式、轨道遮罩、透明保留、运动模糊、帧混合、调整层、3D、质量、采样、音频、开关 |
| `ae_mask_op` | 遮罩增删改查：矩形/椭圆/路径，模式、羽化、不透明度、扩展、反转 |
| `ae_camera` | 新建/修改摄像机：位置、缩放、焦距、光圈、模糊、光圈形状、高光 |
| `ae_light` | 新建/修改灯光：类型、颜色、强度、锥角、衰减、阴影 |
| `ae_marker_op` | 合成/图层标记增删查 |
| `ae_expression_control` | 滑块/角度/颜色/复选框/点/3D 点/图层控制 |
| `ae_text_animator` | 文字动画器 + 范围选择器 |
| `ae_keyframe_ease` | 单关键帧插值类型、入/出时间缓动 |
| `ae_split_layer` | 在指定时间分割图层 |
| `ae_apply_effect_preset` | 应用/保存 .ffx 效果预设 |
| `ae_render_queue_op` | 渲染队列查看/渲染/清空/移除 |
| `ae_footage_op` | 素材信息、替换、解释规则、代理 |
| `ae_project_settings` | 色彩深度、表达式引擎 |

---

## 5. 使用示例

### 5.1 修图：导入 → 调色 → 导出

```json
{
  "tool": "ae_image_pipeline",
  "arguments": {
    "input": "C:\\assets\\portrait.jpg",
    "output": "C:\\assets\\portrait_retouched.png",
    "resize": { "width": 1080, "height": 1350 },
    "effects": [
      { "effect": "ADBE Curves" },
      { "effect": "ADBE HUE SATURATION", "params": { "Master Saturation": 8 } },
      { "effect": "ADBE Gaussian Blur 2", "params": { "Blurriness": 0.5 } }
    ]
  }
}
```

返回 `output`、`comp`、`effects`、`warnings`，并附带 PNG 图片内容。

> 中文版 AE 的效果参数名是本地化的。不确定参数名时，先 `ae_add_effect`，再 `ae_list_effects` 看实际名称，然后用 `ae_set_effect` 修改。

### 5.2 调用任意 AE API

```json
{
  "tool": "ae_api_call",
  "arguments": {
    "target": "app.project.items",
    "method": "addComp",
    "args": ["API_TEST", 1080, 1920, 1, 5, 30]
  }
}
```

```json
{
  "tool": "ae_api_set",
  "arguments": {
    "target": "MCPX.comp(\"API_TEST\")",
    "property": "bgColor",
    "value": { "$color": "#101820" }
  }
}
```

```json
{
  "tool": "ae_api_get",
  "arguments": {
    "target": "app.project",
    "property": "bitsPerChannel"
  }
}
```

宿主对象参数包装：

| 包装 | 转换结果 |
| --- | --- |
| `{"$file":"C:/assets/a.png"}` | `File` |
| `{"$folder":"C:/output"}` | `Folder` |
| `{"$color":"#ff8800"}` | `[r,g,b]`（0–1） |
| `{"$shape":{...}}` | `Shape` |
| `{"$marker":{...}}` | `MarkerValue` |
| `{"$keyframeEase":{"speed":0,"influence":33}}` | `KeyframeEase` |

### 5.3 文字动画

1. `ae_create_comp`：`1080x1920`、`3s`、`30fps`
2. `ae_add_text`：文字「限时优惠」，字号 120
3. `ae_add_keyframes`：`position` 从 `[540, 1200]` 到 `[540, 900]`，`ease`
4. `ae_render_frame`：预览第 1.5 秒

### 5.4 渲染成片

```json
{
  "tool": "ae_render",
  "arguments": {
    "comp": "主合成",
    "outputPath": "C:\\output\\final.mp4",
    "format": "mp4",
    "startTime": 0,
    "endTime": 10
  }
}
```

MP4 使用 H.264 输出模块模板；如果本机没有对应模板，会自动回退到 Lossless（MOV）并在 `warnings` 里说明。

---

## 6. API 覆盖

`docs/API覆盖清单.md` 给出 21 个对象族的矩阵。核心结论：

- **专用工具**：高频操作，参数校验完整。
- **通用反射桥**：按 ExtendScript 表达式定位对象，调用任意方法/属性；AE 新版本新增的成员也能直接调用。
- **`ae_run_script`**：需要循环、条件、复杂宿主对象时的最终逃生舱。

因此不需要为每个方法单独加一个 MCP 工具，也不会出现“某个成员没加就调不了”的缺口。

边界：Adobe 没有暴露为脚本 API 的纯 UI 操作、第三方插件私有接口，任何 ExtendScript 都无法调用；这不属于本插件的覆盖范围。

---

## 7. 配置

可选 `config.json`（放在项目根目录）：

```json
{
  "previewDir": "previews",
  "timeoutMs": 120000
}
```

环境变量优先：

| 变量 | 说明 |
| --- | --- |
| `AE_MCP_IPC_DIR` | 自定义文件信箱目录（默认 `%APPDATA%\AE-MCP\ipc`） |
| `AE_MCP_PREVIEW_DIR` | 预览帧输出目录 |
| `AE_MCP_TIMEOUT_MS` | 单条命令默认超时（毫秒） |

> 面板固定使用 `%APPDATA%\AE-MCP\ipc`；一般不要改 `AE_MCP_IPC_DIR`，除非同时修改面板源码。

---

## 8. 文件信箱协议

| 文件 | 方向 | 内容 |
| --- | --- | --- |
| `server.json` | 服务 → 面板 | `{ts,pid,version,serverId}` 心跳 |
| `panel.json` | 面板 → 服务 | `{ts,app,project,panel}` 心跳 |
| `cmd-<id>.json` | 服务 → 面板 | `{id,code,undo,label,ts}` |
| `res-<id>.json` | 面板 → 服务 | `{id,ok,result}` 或 `{id,ok:false,error}` |

服务每 2 秒写心跳；面板每 100ms 扫描一次命令，执行完立即回包。

---

## 9. 故障排查

**面板不在「窗口」菜单**

- 文件必须在 `<AE>\Support Files\Scripts\ScriptUI Panels\`；
- 放进去后重启 AE；
- 也可以临时用「文件 > 脚本 > 运行脚本文件」运行它（会弹出浮动窗口）。

**面板显示「等待 MCP 服务…」**

- MCP 客户端还没启动 `ae-mcp`；
- 或客户端配置里的 `server.mjs` 路径不对；
- 手动运行 `node server.mjs`，看 stderr 日志。

**报错「AE 面板未运行」**

- AE 没开，或面板没打开。

**面板日志空白 / 无法写文件**

- 没勾选「允许脚本写入文件和访问网络」；
- 勾选后重启 AE。

**`ae_render_frame` 返回的图片看不到**

- 图片大于 10MB 时只返回路径，不内联 base64；
- 客户端不支持 MCP image 内容时也只显示路径（文件仍然存在）。

**渲染很久后超时**

- `ae_render` 默认 30 分钟；其他命令 2 分钟；
- 可用 `AE_MCP_TIMEOUT_MS` 调整。

**中文版 AE 参数设置无效**

- 效果参数名被本地化，先 `ae_list_effects` 查实际名称；
- 或使用参数 matchName。

---

## 10. 安全说明

- 服务只读写本机文件信箱，**不监听端口、不访问外网**。
- `ae_run_script` 可以执行任意 ExtendScript，等同于把 AE 脚本权限交给所连接的 AI；只连接你信任的 Agent。
- 文件信箱位于当前用户 `%APPDATA%`，其他本地用户默认无权访问。
- 开启「允许脚本写入文件和访问网络」会让所有 AE 脚本获得该权限；这是 AE 脚本类工具的通病，使用完可在首选项关闭。

---

## 11. 开发

```powershell
# 协议/工具测试（无需 AE，CI 也运行这个）
node test\e2e.mjs
```

目录结构：

```text
.
├─ server.mjs                 MCP 服务入口（stdio）
├─ src/
│  ├─ mcp-server.mjs          MCP 协议实现
│  ├─ bridge.mjs              文件信箱桥接
│  ├─ tools.mjs               50 个工具
│  ├─ api-catalog.mjs         对象族覆盖清单
│  ├─ jsx.mjs                 ExtendScript 代码生成
│  ├─ validate.mjs            JSON Schema 校验
│  ├─ config.mjs / log.mjs
├─ ae/AE_MCP_Bridge.jsx       AE ScriptUI 面板
├─ scripts/                   安装与文档生成脚本
├─ configs/                   各客户端配置示例
├─ docs/API覆盖清单.md
├─ test/e2e.mjs               无 AE 端到端测试
└─ .github/workflows/ci.yml
```

欢迎提交 PR。请先跑通 `node test\e2e.mjs`。

---

## License

[MIT](LICENSE)
