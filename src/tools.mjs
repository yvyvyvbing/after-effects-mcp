import { lit, num, wrap, stamp } from "./jsx.mjs";
import { API_CATALOG, API_NOTES } from "./api-catalog.mjs";

/**
 * 工具注册表。
 * 每个工具：
 *  - name / title / description：给 AI Agent 看的能力说明
 *  - inputSchema：JSON Schema 子集（由 src/validate.mjs 校验）
 *  - mutates：是否会修改工程（决定是否创建撤销组）
 *  - run(args, ctx)：生成 ExtendScript 并调用桥接，返回 { result, images? }
 */

const COMP = {
  type: ["string", "number"],
  description: '合成引用：合成名称、合成序号（从 1 开始）或 "active"（当前活动合成）。',
};
const LAYER = {
  type: ["string", "number"],
  description:
    '图层引用：图层名称、图层序号（从 1 开始）或 "id:123"；省略时使用当前选中图层。',
};
const COLOR = {
  type: "string",
  description: '颜色，十六进制字符串，例如 "#ff8800"。',
};
const POSITION = {
  type: "array",
  items: { type: "number" },
  minItems: 2,
  maxItems: 2,
  description: "二维坐标 [x, y]（像素）。",
};

const tools = [];
function tool(def) {
  tools.push(def);
  return def;
}

/* ------------------------------------------------------------------ */
/* 工程 / 合成                                                          */
/* ------------------------------------------------------------------ */

tool({
  name: "ae_status",
  title: "AE 状态",
  description:
    "检查 After Effects 连接状态，返回 AE 版本、当前项目、合成数量、活动合成等。开始任何操作前先调用它确认面板已连接。",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  timeoutMs: 15000,
  mutates: false,
  async run(args, ctx) {
    const result = await ctx.call(
      wrap(`
      var p = app.project;
      var comps = 0;
      var i;
      for (i = 1; i <= p.numItems; i++) {
        if (p.item(i) instanceof CompItem) { comps = comps + 1; }
      }
      var active = null;
      if (p.activeItem instanceof CompItem) { active = p.activeItem.name; }
      return {
        aeVersion: String(app.version),
        projectName: p.file ? p.file.name : "Untitled",
        projectPath: p.file ? p.file.fsName : "",
        compCount: comps,
        itemCount: p.numItems,
        activeComp: active,
        panelVersion: MCPX.version,
        renderQueueItems: p.renderQueue ? p.renderQueue.numItems : 0
      };
    `),
      15000
    );
    return { result: { connected: true, ...result, client: ctx.bridge.getClient() } };
  },
});

tool({
  name: "ae_list_comps",
  title: "列出合成",
  description: "列出当前项目中所有合成的名称、尺寸、时长、帧率、图层数量。",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  timeoutMs: 20000,
  mutates: false,
  async run(args, ctx) {
    const result = await ctx.call(
      wrap(`
      var p = app.project;
      var out = [];
      var i;
      for (i = 1; i <= p.numItems; i++) {
        var it = p.item(i);
        if (!(it instanceof CompItem)) { continue; }
        out.push({
          id: it.id,
          name: it.name,
          width: it.width,
          height: it.height,
          duration: it.duration,
          frameRate: it.frameRate,
          numLayers: it.numLayers,
          bgColor: MCPX.hex(it.bgColor)
        });
      }
      return { count: out.length, comps: out };
    `),
      20000
    );
    return { result };
  },
});

tool({
  name: "ae_get_comp",
  title: "合成详情",
  description:
    "获取指定合成的详细信息：尺寸、帧率、时长、工作区、当前时间，以及全部图层的类型、出入点、变换、效果数量。",
  inputSchema: {
    type: "object",
    properties: { comp: COMP },
    required: ["comp"],
    additionalProperties: false,
  },
  timeoutMs: 30000,
  mutates: false,
  async run(args, ctx) {
    const result = await ctx.call(
      wrap(`
      var c = MCPX.comp(${lit(args.comp)});
      var layers = [];
      var i;
      for (i = 1; i <= c.numLayers; i++) {
        layers.push(MCPX.layerSummary(c.layer(i)));
      }
      return {
        id: c.id,
        name: c.name,
        width: c.width,
        height: c.height,
        duration: c.duration,
        frameRate: c.frameRate,
        pixelAspect: c.pixelAspect,
        bgColor: MCPX.hex(c.bgColor),
        workAreaStart: c.workAreaStart,
        workAreaDuration: c.workAreaDuration,
        time: c.time,
        numLayers: c.numLayers,
        layers: layers
      };
    `),
      30000
    );
    return { result };
  },
});

tool({
  name: "ae_create_comp",
  title: "新建合成",
  description:
    "新建一个合成。常用尺寸：1920x1080（横屏）、1080x1920（竖屏/抖音）、1080x1080（方图）。返回新合成的信息。",
  inputSchema: {
    type: "object",
    properties: {
      name: { type: "string", description: "合成名称。" },
      width: { type: "integer", minimum: 1, maximum: 16384, description: "宽度，默认 1920。" },
      height: { type: "integer", minimum: 1, maximum: 16384, description: "高度，默认 1080。" },
      duration: { type: "number", minimum: 0.01, description: "时长（秒），默认 10。" },
      frameRate: { type: "number", minimum: 1, maximum: 120, description: "帧率，默认 30。" },
      bgColor: { ...COLOR, description: '背景色，默认 "#000000"。' },
    },
    required: ["name"],
    additionalProperties: false,
  },
  timeoutMs: 30000,
  mutates: true,
  async run(args, ctx) {
    const width = args.width ?? 1920;
    const height = args.height ?? 1080;
    const duration = args.duration ?? 10;
    const frameRate = args.frameRate ?? 30;
    const bgColor = args.bgColor ?? "#000000";
    const result = await ctx.call(
      wrap(`
      var comp = app.project.items.addComp(${lit(args.name)}, ${num(width)}, ${num(
        height
      )}, 1, ${num(duration)}, ${num(frameRate)});
      comp.bgColor = MCPX.rgb(${lit(bgColor)});
      try { comp.openInViewer(); } catch (e) {}
      return {
        id: comp.id,
        name: comp.name,
        width: comp.width,
        height: comp.height,
        duration: comp.duration,
        frameRate: comp.frameRate,
        bgColor: MCPX.hex(comp.bgColor)
      };
    `),
      30000
    );
    return { result };
  },
});

tool({
  name: "ae_open_comp",
  title: "打开合成",
  description: "在 AE 查看器中打开指定合成，方便用户看到 AI 的操作结果。",
  inputSchema: {
    type: "object",
    properties: { comp: COMP },
    required: ["comp"],
    additionalProperties: false,
  },
  timeoutMs: 20000,
  mutates: false,
  async run(args, ctx) {
    const result = await ctx.call(
      wrap(`
      var c = MCPX.comp(${lit(args.comp)});
      try { c.openInViewer(); } catch (e) {}
      return { name: c.name, id: c.id };
    `),
      20000
    );
    return { result };
  },
});

tool({
  name: "ae_set_time",
  title: "设置当前时间",
  description: "把合成的当前时间（播放头）移动到指定秒数，影响预览帧和未指定时间的属性读写。",
  inputSchema: {
    type: "object",
    properties: {
      comp: COMP,
      time: { type: "number", minimum: 0, description: "时间（秒）。" },
    },
    required: ["comp", "time"],
    additionalProperties: false,
  },
  timeoutMs: 15000,
  mutates: false,
  async run(args, ctx) {
    const result = await ctx.call(
      wrap(`
      var c = MCPX.comp(${lit(args.comp)});
      c.time = ${num(args.time)};
      return { time: c.time };
    `),
      15000
    );
    return { result };
  },
});

/* ------------------------------------------------------------------ */
/* 素材 / 图层                                                          */
/* ------------------------------------------------------------------ */

tool({
  name: "ae_import_file",
  title: "导入素材",
  description:
    "把本机图片、视频、音频导入到 AE 项目。若同路径素材已存在则复用。支持 png/jpg/gif/mp4/mov/wav 等 AE 可识别的格式。",
  inputSchema: {
    type: "object",
    properties: {
      path: { type: "string", description: "素材的绝对路径，例如 D:\\\\assets\\\\photo.png。" },
    },
    required: ["path"],
    additionalProperties: false,
  },
  timeoutMs: 60000,
  mutates: true,
  async run(args, ctx) {
    const result = await ctx.call(
      wrap(`
      var f = new File(${lit(args.path)});
      if (!f.exists) { throw new Error("文件不存在: " + ${lit(args.path)}); }
      var item = MCPX.importOrReuse(f);
      var out = { id: item.id, name: item.name, type: String(item.typeName) };
      try { out.width = item.width; out.height = item.height; } catch (e1) {}
      try { out.duration = item.duration; } catch (e2) {}
      try { out.frameRate = item.frameRate; } catch (e3) {}
      return out;
    `),
      60000
    );
    return { result };
  },
});

tool({
  name: "ae_add_footage",
  title: "添加素材图层",
  description:
    "把图片/视频/音频放到合成中作为图层。可传 path（自动导入并复用）或 itemId（引用已导入素材）。静态图片会自动延长到合成时长。",
  inputSchema: {
    type: "object",
    properties: {
      comp: COMP,
      path: { type: "string", description: "素材路径（与 itemId 二选一）。" },
      itemId: { type: "integer", description: "已导入素材的项目 item id（与 path 二选一）。" },
      startTime: { type: "number", description: "图层开始时间（秒），默认 0。" },
      name: { type: "string", description: "图层名称（可选）。" },
    },
    required: ["comp"],
    additionalProperties: false,
  },
  timeoutMs: 60000,
  mutates: true,
  async run(args, ctx) {
    const start = args.startTime ?? 0;
    let resolve;
    if (args.path) {
      resolve = `
      var f = new File(${lit(args.path)});
      if (!f.exists) { throw new Error("文件不存在: " + ${lit(args.path)}); }
      var item = MCPX.importOrReuse(f);
      `;
    } else if (args.itemId !== undefined) {
      resolve = `
      var item = null;
      for (var i = 1; i <= app.project.numItems; i++) {
        var it = app.project.item(i);
        if (it.id === ${num(args.itemId)}) { item = it; break; }
      }
      if (!item) { throw new Error("找不到素材 itemId: " + ${num(args.itemId)}); }
      `;
    } else {
      throw new Error("必须提供 path 或 itemId");
    }

    const result = await ctx.call(
      wrap(`
      var c = MCPX.comp(${lit(args.comp)});
      ${resolve}
      var layer = c.layers.add(item);
      layer.startTime = ${num(start)};
      try {
        if (item.mainSource && item.mainSource.isStill) { layer.outPoint = c.duration; }
      } catch (e1) {}
      ${args.name ? `layer.name = ${lit(args.name)};` : ""}
      return MCPX.layerSummary(layer);
    `),
      60000
    );
    return { result };
  },
});

tool({
  name: "ae_add_solid",
  title: "新建纯色层",
  description: "在合成中新建纯色层（Solid），可用于背景、遮罩底色或调整层基础。",
  inputSchema: {
    type: "object",
    properties: {
      comp: COMP,
      name: { type: "string", description: "图层名，默认 Solid。" },
      color: { ...COLOR, description: '颜色，默认 "#808080"。' },
      width: { type: "integer", minimum: 1, description: "宽度，默认合成宽度。" },
      height: { type: "integer", minimum: 1, description: "高度，默认合成高度。" },
      position: POSITION,
    },
    required: ["comp"],
    additionalProperties: false,
  },
  timeoutMs: 30000,
  mutates: true,
  async run(args, ctx) {
    const color = args.color ?? "#808080";
    const name = args.name ?? "Solid";
    const w = args.width ?? null;
    const h = args.height ?? null;
    const pos = args.position
      ? `layer.property("ADBE Transform Group").property("ADBE Position").setValue(${lit(
          args.position
        )});`
      : "";
    const result = await ctx.call(
      wrap(`
      var c = MCPX.comp(${lit(args.comp)});
      var w = ${w === null ? "c.width" : num(w)};
      var h = ${h === null ? "c.height" : num(h)};
      var layer = c.layers.addSolid(MCPX.rgb(${lit(color)}), ${lit(name)}, w, h, 1, c.duration);
      layer.name = ${lit(name)};
      ${pos}
      return MCPX.layerSummary(layer);
    `),
      30000
    );
    return { result };
  },
});

tool({
  name: "ae_add_text",
  title: "新建文字层",
  description:
    "新建文字图层并设置字体、字号、颜色、对齐、字距、描边等。position 为文字锚点位置（默认合成中心）。返回图层信息与 warnings。",
  inputSchema: {
    type: "object",
    properties: {
      comp: COMP,
      text: { type: "string", description: "文字内容，可包含换行符。" },
      name: { type: "string", description: "图层名。" },
      font: {
        type: "string",
        description: '字体 PostScript 名称，例如 "MicrosoftYaHei-Bold"、"Arial-BoldMT"；不传则用 AE 默认字体。',
      },
      fontSize: { type: "number", minimum: 1, maximum: 2000, description: "字号（像素），默认 72。" },
      color: { ...COLOR, description: '填充色，默认 "#ffffff"。' },
      position: POSITION,
      justification: {
        type: "string",
        enum: ["left", "center", "right"],
        description: "段落对齐，默认 center。",
      },
      tracking: { type: "number", description: "字距（1/1000 em），例如 50。" },
      leading: { type: "number", description: "行距（像素）。" },
      boxWidth: { type: "number", minimum: 1, description: "启用文本框时的宽度（像素）。" },
      boxHeight: { type: "number", minimum: 1, description: "文本框高度，默认字号×1.5。" },
      strokeColor: { type: "string", description: '描边颜色，例如 "#000000"；不传则无描边。' },
      strokeWidth: { type: "number", minimum: 0, description: "描边宽度，默认 2。" },
    },
    required: ["comp", "text"],
    additionalProperties: false,
  },
  timeoutMs: 40000,
  mutates: true,
  async run(args, ctx) {
    const fontSize = args.fontSize ?? 72;
    const color = args.color ?? "#ffffff";
    const justification = args.justification ?? "center";

    const extra = [];
    if (args.font !== undefined) {
      extra.push(`try { doc.font = ${lit(args.font)}; } catch (eFont) { warnings.push("字体不可用: " + ${lit(
        args.font
      )}); }`);
    }
    if (args.tracking !== undefined) extra.push(`doc.tracking = ${num(args.tracking)};`);
    if (args.leading !== undefined) extra.push(`doc.leading = ${num(args.leading)};`);
    if (args.boxWidth !== undefined) {
      extra.push(
        `doc.boxText = true; doc.boxTextSize = [${num(
          args.boxWidth
        )}, ${num(args.boxHeight ?? fontSize * 1.5)}];`
      );
    }
    if (args.strokeColor !== undefined) {
      extra.push(
        `doc.applyStroke = true; doc.strokeColor = MCPX.rgb(${lit(
          args.strokeColor
        )}); doc.strokeWidth = ${num(args.strokeWidth ?? 2)};`
      );
    }

    const result = await ctx.call(
      wrap(`
      var c = MCPX.comp(${lit(args.comp)});
      var warnings = [];
      var layer = c.layers.addText(${lit(args.text)});
      var td = layer.property("ADBE Text Properties").property("ADBE Text Document");
      var doc = td.value;
      doc.text = ${lit(args.text)};
      doc.fontSize = ${num(fontSize)};
      doc.applyFill = true;
      doc.fillColor = MCPX.rgb(${lit(color)});
      var jmap = {
        left: ParagraphJustification.LEFT_JUSTIFY,
        center: ParagraphJustification.CENTER_JUSTIFY,
        right: ParagraphJustification.RIGHT_JUSTIFY
      };
      try { doc.justification = jmap[${lit(justification)}] || ParagraphJustification.CENTER_JUSTIFY; } catch (eJ) {}
      ${extra.join("\n      ")}
      td.setValue(doc);
      ${args.name ? `layer.name = ${lit(args.name)};` : ""}
      ${
        args.position
          ? `layer.property("ADBE Transform Group").property("ADBE Position").setValue(${lit(
              args.position
            )});`
          : ""
      }
      return { layer: MCPX.layerSummary(layer), warnings: warnings };
    `),
      40000
    );
    return { result };
  },
});

tool({
  name: "ae_add_shape",
  title: "绘制形状",
  description:
    "创建矢量形状图层：矩形 rectangle、椭圆 ellipse、星形 star、多边形 polygon、自定义路径 path。可设置填充色、描边、尺寸、位置、旋转。",
  inputSchema: {
    type: "object",
    properties: {
      comp: COMP,
      shape: {
        type: "string",
        enum: ["rectangle", "ellipse", "star", "polygon", "path"],
        description: "形状类型，默认 rectangle。",
      },
      name: { type: "string", description: "图层名，默认 Shape。" },
      width: { type: "number", minimum: 1, description: "矩形/椭圆宽度，默认 200。" },
      height: { type: "number", minimum: 1, description: "矩形/椭圆高度，默认 200。" },
      points: { type: "integer", minimum: 3, maximum: 64, description: "星形/多边形的顶点数，默认 5。" },
      outerRadius: { type: "number", minimum: 1, description: "星形外半径，默认 100。" },
      innerRadius: { type: "number", minimum: 0, description: "星形内半径，默认外半径的一半。" },
      pathPoints: {
        type: "array",
        items: {
          type: "array",
          items: { type: "number" },
          minItems: 2,
          maxItems: 2,
        },
        minItems: 2,
        description: "path 模式下的顶点数组，例如 [[0,0],[200,0],[100,150]]。",
      },
      closed: { type: "boolean", description: "path 是否闭合，默认 true。" },
      fill: { type: ["string", "null"], description: '填充色，默认 "#ffffff"；传 null 表示不填充。' },
      stroke: { type: ["string", "null"], description: "描边色；不传或 null 表示无描边。" },
      strokeWidth: { type: "number", minimum: 0, description: "描边宽度，默认 2。" },
      position: POSITION,
      rotation: { type: "number", description: "旋转角度（度）。" },
    },
    required: ["comp"],
    additionalProperties: false,
  },
  timeoutMs: 40000,
  mutates: true,
  async run(args, ctx) {
    const shape = args.shape ?? "rectangle";
    const w = args.width ?? 200;
    const h = args.height ?? 200;
    const fill = args.fill === undefined ? "#ffffff" : args.fill;
    const stroke = args.stroke ?? null;

    let shapeCode;
    if (shape === "rectangle") {
      shapeCode = `
        shapeProp = contents.addProperty("ADBE Vector Shape - Rect");
        shapeProp.property("ADBE Vector Rect Size").setValue([${num(w)}, ${num(h)}]);
        shapeProp.property("ADBE Vector Rect Position").setValue([0, 0]);`;
    } else if (shape === "ellipse") {
      shapeCode = `
        shapeProp = contents.addProperty("ADBE Vector Shape - Ellipse");
        shapeProp.property("ADBE Vector Ellipse Size").setValue([${num(w)}, ${num(h)}]);`;
    } else if (shape === "star" || shape === "polygon") {
      shapeCode = `
        shapeProp = contents.addProperty("ADBE Vector Shape - Star");
        try { shapeProp.property("ADBE Vector Star Type").setValue(${
          shape === "polygon" ? 2 : 1
        }); } catch (eType) {}
        shapeProp.property("ADBE Vector Star Points").setValue(${num(args.points ?? 5)});
        shapeProp.property("ADBE Vector Star Outer Radius").setValue(${num(args.outerRadius ?? 100)});
        shapeProp.property("ADBE Vector Star Inner Radius").setValue(${num(
          args.innerRadius ?? (args.outerRadius ?? 100) / 2
        )});`;
    } else {
      shapeCode = `
        var pts = ${lit(args.pathPoints ?? [])};
        var verts = [];
        var ins = [];
        var outs = [];
        for (var pi = 0; pi < pts.length; pi++) {
          var pt = pts[pi];
          var px = (pt instanceof Array) ? pt[0] : pt.x;
          var py = (pt instanceof Array) ? pt[1] : pt.y;
          verts.push([px, py]);
          ins.push([0, 0]);
          outs.push([0, 0]);
        }
        var pathShape = new Shape();
        pathShape.vertices = verts;
        pathShape.inTangents = ins;
        pathShape.outTangents = outs;
        pathShape.closed = ${args.closed === false ? "false" : "true"};
        shapeProp = contents.addProperty("ADBE Vector Shape - Group");
        shapeProp.property("ADBE Vector Shape").setValue(pathShape);`;
    }

    const fillCode =
      fill === null
        ? ""
        : `
        var fillProp = contents.addProperty("ADBE Vector Graphic - Fill");
        fillProp.property("ADBE Vector Fill Color").setValue(MCPX.rgb(${lit(fill)}));`;
    const strokeCode =
      stroke === null
        ? ""
        : `
        var strokeProp = contents.addProperty("ADBE Vector Graphic - Stroke");
        strokeProp.property("ADBE Vector Stroke Color").setValue(MCPX.rgb(${lit(stroke)}));
        strokeProp.property("ADBE Vector Stroke Width").setValue(${num(args.strokeWidth ?? 2)});`;

    const result = await ctx.call(
      wrap(`
      var c = MCPX.comp(${lit(args.comp)});
      var layer = c.layers.addShape();
      layer.name = ${lit(args.name ?? "Shape")};
      var root = layer.property("ADBE Root Vectors Group");
      var group = root.addProperty("ADBE Vector Group");
      var contents = group.property("ADBE Vectors Group");
      var shapeProp = null;
      ${shapeCode}
      ${fillCode}
      ${strokeCode}
      var tg = layer.property("ADBE Transform Group");
      ${
        args.position
          ? `tg.property("ADBE Position").setValue(${lit(args.position)});`
          : ""
      }
      ${
        args.rotation !== undefined
          ? `tg.property("ADBE Rotate Z").setValue(${num(args.rotation)});`
          : ""
      }
      return MCPX.layerSummary(layer);
    `),
      40000
    );
    return { result };
  },
});

tool({
  name: "ae_add_null",
  title: "新建空对象",
  description: "新建空对象（Null）图层，常用作父子链接控制器。",
  inputSchema: {
    type: "object",
    properties: {
      comp: COMP,
      name: { type: "string", description: "图层名，默认 Null。" },
      position: POSITION,
    },
    required: ["comp"],
    additionalProperties: false,
  },
  timeoutMs: 20000,
  mutates: true,
  async run(args, ctx) {
    const result = await ctx.call(
      wrap(`
      var c = MCPX.comp(${lit(args.comp)});
      var layer = c.layers.addNull(c.duration);
      layer.name = ${lit(args.name ?? "Null")};
      ${
        args.position
          ? `layer.property("ADBE Transform Group").property("ADBE Position").setValue(${lit(
              args.position
            )});`
          : ""
      }
      return MCPX.layerSummary(layer);
    `),
      20000
    );
    return { result };
  },
});

tool({
  name: "ae_add_adjustment",
  title: "新建调整层",
  description:
    "新建调整层（Adjustment Layer）。调整层上的效果会影响其下方所有图层，适合整体调色、模糊、发光。",
  inputSchema: {
    type: "object",
    properties: {
      comp: COMP,
      name: { type: "string", description: "图层名，默认 Adjustment。" },
    },
    required: ["comp"],
    additionalProperties: false,
  },
  timeoutMs: 30000,
  mutates: true,
  async run(args, ctx) {
    const result = await ctx.call(
      wrap(`
      var c = MCPX.comp(${lit(args.comp)});
      var layer = c.layers.addSolid([0, 0, 0], ${lit(args.name ?? "Adjustment")}, c.width, c.height, 1, c.duration);
      layer.adjustmentLayer = true;
      layer.name = ${lit(args.name ?? "Adjustment")};
      return MCPX.layerSummary(layer);
    `),
      30000
    );
    return { result };
  },
});

/* ------------------------------------------------------------------ */
/* 图层属性 / 关键帧 / 表达式                                            */
/* ------------------------------------------------------------------ */

tool({
  name: "ae_get_layer",
  title: "图层详情",
  description:
    "获取图层完整信息：类型、出入点、父级、3D、变换值、全部效果及参数、文字内容等。",
  inputSchema: {
    type: "object",
    properties: { comp: COMP, layer: LAYER },
    required: ["comp", "layer"],
    additionalProperties: false,
  },
  timeoutMs: 30000,
  mutates: false,
  async run(args, ctx) {
    const result = await ctx.call(
      wrap(`
      var c = MCPX.comp(${lit(args.comp)});
      var l = MCPX.layer(c, ${lit(args.layer)});
      return MCPX.layerDetail(l);
    `),
      30000
    );
    return { result };
  },
});

tool({
  name: "ae_set_transform",
  title: "设置图层变换",
  description:
    "设置图层的 position 位置、scale 缩放（数字或 [x,y] 百分比）、rotation 旋转（度）、opacity 不透明度（0-100）、anchorPoint 锚点、orientation 3D 朝向、threeD 是否 3D。",
  inputSchema: {
    type: "object",
    properties: {
      comp: COMP,
      layer: LAYER,
      position: POSITION,
      scale: {
        type: ["number", "array"],
        description: "缩放百分比：数字（等比）或 [x, y]，100 为原始大小。",
      },
      rotation: { type: "number", description: "旋转角度（度）。" },
      opacity: { type: "number", minimum: 0, maximum: 100, description: "不透明度 0-100。" },
      anchorPoint: POSITION,
      orientation: {
        type: "array",
        items: { type: "number" },
        minItems: 3,
        maxItems: 3,
        description: "3D 朝向 [x, y, z]（度），会自动把图层设为 3D。",
      },
      threeD: { type: "boolean", description: "是否启用 3D 图层。" },
    },
    required: ["comp", "layer"],
    additionalProperties: false,
  },
  timeoutMs: 30000,
  mutates: true,
  async run(args, ctx) {
    const lines = [];
    if (args.position !== undefined) {
      lines.push(`tg.property("ADBE Position").setValue(${lit(args.position)});`);
    }
    if (args.anchorPoint !== undefined) {
      lines.push(`tg.property("ADBE Anchor Point").setValue(${lit(args.anchorPoint)});`);
    }
    if (args.scale !== undefined) {
      const scale =
        typeof args.scale === "number"
          ? `[${num(args.scale)}, ${num(args.scale)}]`
          : lit(args.scale);
      lines.push(`tg.property("ADBE Scale").setValue(${scale});`);
    }
    if (args.rotation !== undefined) {
      lines.push(`tg.property("ADBE Rotate Z").setValue(${num(args.rotation)});`);
    }
    if (args.opacity !== undefined) {
      lines.push(`tg.property("ADBE Opacity").setValue(${num(args.opacity)});`);
    }
    if (args.threeD !== undefined) {
      lines.push(`try { l.threeDLayer = ${args.threeD ? "true" : "false"}; } catch (e3d) {}`);
    }
    if (args.orientation !== undefined) {
      lines.push(
        `try { l.threeDLayer = true; tg.property("ADBE Orientation").setValue(${lit(
          args.orientation
        )}); } catch (eOr) {}`
      );
    }
    if (!lines.length) {
      throw new Error("没有提供任何要修改的变换属性");
    }
    const result = await ctx.call(
      wrap(`
      var c = MCPX.comp(${lit(args.comp)});
      var l = MCPX.layer(c, ${lit(args.layer)});
      var tg = l.property("ADBE Transform Group");
      ${lines.join("\n      ")}
      return MCPX.layerSummary(l);
    `),
      30000
    );
    return { result };
  },
});

tool({
  name: "ae_set_property",
  title: "设置任意属性",
  description:
    '按 matchName 路径设置图层属性/效果参数，例如 "ADBE Transform Group/ADBE Position"、"ADBE Effect Parade/ADBE Gaussian Blur 2/ADBE Gaussian Blur 2-0001"。也支持别名 position/scale/rotation/opacity/anchorPoint。value 可为数字、数组、颜色 "#rrggbb"。',
  inputSchema: {
    type: "object",
    properties: {
      comp: COMP,
      layer: LAYER,
      property: { type: "string", description: "属性路径（用 / 分隔），或别名。" },
      value: { description: "属性值：数字、数组、字符串或颜色。" },
      time: { type: "number", minimum: 0, description: "在指定时间设置关键帧；省略则设置当前值。" },
    },
    required: ["comp", "layer", "property", "value"],
    additionalProperties: false,
  },
  timeoutMs: 30000,
  mutates: true,
  async run(args, ctx) {
    const at = args.time === undefined ? "null" : num(args.time);
    const result = await ctx.call(
      wrap(`
      var c = MCPX.comp(${lit(args.comp)});
      var l = MCPX.layer(c, ${lit(args.layer)});
      var p = MCPX.prop(l, ${lit(args.property)});
      var v = ${lit(args.value)};
      var t = ${at};
      if (t === null) { MCPX.setPropValue(p, v); }
      else { MCPX.setPropValue(p, v, t); }
      return { name: p.name, matchName: p.matchName, value: MCPX.value(p), time: t };
    `),
      30000
    );
    return { result };
  },
});

tool({
  name: "ae_get_property",
  title: "读取任意属性",
  description: "读取图层属性或效果参数的当前值；可指定时间读取该时间点的值。",
  inputSchema: {
    type: "object",
    properties: {
      comp: COMP,
      layer: LAYER,
      property: { type: "string", description: "属性路径或别名，同 ae_set_property。" },
      time: { type: "number", minimum: 0, description: "可选：读取指定时间（秒）的值。" },
    },
    required: ["comp", "layer", "property"],
    additionalProperties: false,
  },
  timeoutMs: 20000,
  mutates: false,
  async run(args, ctx) {
    const at = args.time === undefined ? "null" : num(args.time);
    const result = await ctx.call(
      wrap(`
      var c = MCPX.comp(${lit(args.comp)});
      var l = MCPX.layer(c, ${lit(args.layer)});
      var p = MCPX.prop(l, ${lit(args.property)});
      var t = ${at};
      var v = (t === null) ? p.value : p.valueAtTime(t, false);
      return {
        name: p.name,
        matchName: p.matchName,
        value: MCPX.plain(v),
        numKeys: (p.numKeys !== undefined) ? p.numKeys : 0,
        time: t
      };
    `),
      20000
    );
    return { result };
  },
});

tool({
  name: "ae_add_keyframes",
  title: "添加关键帧",
  description:
    "为属性批量添加关键帧。keyframes 按时间升序传 [{time, value}]，interpolation 可选 auto/linear/ease/hold。适合做位移、缩放、透明度、旋转动画。",
  inputSchema: {
    type: "object",
    properties: {
      comp: COMP,
      layer: LAYER,
      property: { type: "string", description: "属性路径或别名，例如 position、opacity、scale。" },
      keyframes: {
        type: "array",
        minItems: 1,
        items: {
          type: "object",
          properties: {
            time: { type: "number", minimum: 0, description: "时间（秒）。" },
            value: { description: "该时间点的值。" },
          },
          required: ["time", "value"],
          additionalProperties: false,
        },
        description: "关键帧数组，按 time 升序。",
      },
      interpolation: {
        type: "string",
        enum: ["auto", "linear", "ease", "hold"],
        description: "插值方式，默认 auto。",
      },
    },
    required: ["comp", "layer", "property", "keyframes"],
    additionalProperties: false,
  },
  timeoutMs: 40000,
  mutates: true,
  async run(args, ctx) {
    const keys = [...args.keyframes].sort((a, b) => a.time - b.time);
    const interpolation = args.interpolation ?? "auto";
    const result = await ctx.call(
      wrap(`
      var c = MCPX.comp(${lit(args.comp)});
      var l = MCPX.layer(c, ${lit(args.layer)});
      var p = MCPX.prop(l, ${lit(args.property)});
      var keys = ${lit(keys)};
      var i;
      for (i = 0; i < keys.length; i++) {
        MCPX.setPropValue(p, keys[i].value, keys[i].time);
      }
      var mode = ${lit(interpolation)};
      if (mode === "linear" || mode === "hold") {
        var it = (mode === "linear") ? KeyframeInterpolationType.LINEAR : KeyframeInterpolationType.HOLD;
        for (i = 1; i <= p.numKeys; i++) { p.setInterpolationTypeAtKey(i, it, it); }
      } else if (mode === "ease") {
        for (i = 1; i <= p.numKeys; i++) {
          try { p.setInterpolationTypeAtKey(i, KeyframeInterpolationType.BEZIER, KeyframeInterpolationType.BEZIER); } catch (eEase) {}
        }
      }
      return { property: p.name, numKeys: p.numKeys, interpolation: mode };
    `),
      40000
    );
    return { result };
  },
});

tool({
  name: "ae_set_expression",
  title: "设置表达式",
  description:
    '为属性写入 AE 表达式，例如 "wiggle(3, 30)"、"loopOut()"。传空字符串可清除表达式。',
  inputSchema: {
    type: "object",
    properties: {
      comp: COMP,
      layer: LAYER,
      property: { type: "string", description: "属性路径或别名。" },
      expression: { type: "string", description: "表达式代码；空字符串表示清除。" },
    },
    required: ["comp", "layer", "property", "expression"],
    additionalProperties: false,
  },
  timeoutMs: 30000,
  mutates: true,
  async run(args, ctx) {
    const result = await ctx.call(
      wrap(`
      var c = MCPX.comp(${lit(args.comp)});
      var l = MCPX.layer(c, ${lit(args.layer)});
      var p = MCPX.prop(l, ${lit(args.property)});
      var src = ${lit(args.expression)};
      if (src === "") {
        p.expression = "";
        try { p.expressionEnabled = false; } catch (eOff) {}
      } else {
        p.expression = src;
        try { p.expressionEnabled = true; } catch (eOn) {}
      }
      return {
        property: p.name,
        expression: String(p.expression),
        enabled: p.expressionEnabled
      };
    `),
      30000
    );
    return { result };
  },
});

/* ------------------------------------------------------------------ */
/* 效果                                                                 */
/* ------------------------------------------------------------------ */

tool({
  name: "ae_add_effect",
  title: "添加效果",
  description:
    '给图层添加效果。effect 可传英文 matchName（如 "ADBE Gaussian Blur 2"、"ADBE Curves"、"ADBE HUE SATURATION"）或 AE 界面中的效果名称（中文版可传中文名，如 "高斯模糊"）。params 是参数名到值的映射，例如 {"Blurriness": 20}。',
  inputSchema: {
    type: "object",
    properties: {
      comp: COMP,
      layer: LAYER,
      effect: { type: "string", description: "效果 matchName 或效果名称。" },
      params: {
        type: "object",
        additionalProperties: true,
        description: "效果参数：{参数名: 值}，颜色支持 \"#rrggbb\"。",
      },
      enabled: { type: "boolean", description: "是否启用，默认 true。" },
    },
    required: ["comp", "layer", "effect"],
    additionalProperties: false,
  },
  timeoutMs: 40000,
  mutates: true,
  async run(args, ctx) {
    const params = args.params ?? null;
    const result = await ctx.call(
      wrap(`
      var c = MCPX.comp(${lit(args.comp)});
      var l = MCPX.layer(c, ${lit(args.layer)});
      var warnings = [];
      var parade = l.property("ADBE Effect Parade");
      var e = parade.addProperty(${lit(args.effect)});
      ${params ? `MCPX.setEffectParams(e, ${lit(params)}, warnings);` : ""}
      ${args.enabled === undefined ? "" : `try { e.enabled = ${args.enabled ? "true" : "false"}; } catch (eEn) {}`}
      return {
        name: e.name,
        matchName: e.matchName,
        index: e.propertyIndex,
        enabled: e.enabled,
        params: MCPX.effectParams(e),
        warnings: warnings
      };
    `),
      40000
    );
    return { result };
  },
});

tool({
  name: "ae_list_effects",
  title: "列出图层效果",
  description: "列出图层上的所有效果及其参数当前值，便于确认效果名和参数名后再修改。",
  inputSchema: {
    type: "object",
    properties: { comp: COMP, layer: LAYER },
    required: ["comp", "layer"],
    additionalProperties: false,
  },
  timeoutMs: 30000,
  mutates: false,
  async run(args, ctx) {
    const result = await ctx.call(
      wrap(`
      var c = MCPX.comp(${lit(args.comp)});
      var l = MCPX.layer(c, ${lit(args.layer)});
      var parade = l.property("ADBE Effect Parade");
      var out = [];
      var i;
      for (i = 1; i <= parade.numProperties; i++) {
        var e = parade.property(i);
        out.push({
          index: i,
          name: e.name,
          matchName: e.matchName,
          enabled: e.enabled,
          params: MCPX.effectParams(e)
        });
      }
      return { count: out.length, effects: out };
    `),
      30000
    );
    return { result };
  },
});

tool({
  name: "ae_set_effect",
  title: "修改效果参数",
  description:
    '修改已有效果的参数，effect 可传效果名、matchName 或序号。params 同样是 {参数名: 值}。也可用 enabled 开关效果。',
  inputSchema: {
    type: "object",
    properties: {
      comp: COMP,
      layer: LAYER,
      effect: { type: ["string", "number"], description: "效果名 / matchName / 序号。" },
      params: { type: "object", additionalProperties: true, description: "要修改的参数。" },
      enabled: { type: "boolean", description: "可选：启用或关闭效果。" },
    },
    required: ["comp", "layer", "effect"],
    additionalProperties: false,
  },
  timeoutMs: 30000,
  mutates: true,
  async run(args, ctx) {
    const params = args.params ?? null;
    const result = await ctx.call(
      wrap(`
      var c = MCPX.comp(${lit(args.comp)});
      var l = MCPX.layer(c, ${lit(args.layer)});
      var parade = l.property("ADBE Effect Parade");
      var e = MCPX.findEffect(parade, ${lit(args.effect)});
      if (!e) { throw new Error("找不到效果: " + ${lit(args.effect)}); }
      var warnings = [];
      ${params ? `MCPX.setEffectParams(e, ${lit(params)}, warnings);` : ""}
      ${args.enabled === undefined ? "" : `try { e.enabled = ${args.enabled ? "true" : "false"}; } catch (eEn) {}`}
      return {
        name: e.name,
        matchName: e.matchName,
        enabled: e.enabled,
        params: MCPX.effectParams(e),
        warnings: warnings
      };
    `),
      30000
    );
    return { result };
  },
});

tool({
  name: "ae_remove_effect",
  title: "删除效果",
  description: "删除图层上的指定效果（按名称 / matchName / 序号）。",
  inputSchema: {
    type: "object",
    properties: {
      comp: COMP,
      layer: LAYER,
      effect: { type: ["string", "number"], description: "效果名 / matchName / 序号。" },
    },
    required: ["comp", "layer", "effect"],
    additionalProperties: false,
  },
  timeoutMs: 20000,
  mutates: true,
  async run(args, ctx) {
    const result = await ctx.call(
      wrap(`
      var c = MCPX.comp(${lit(args.comp)});
      var l = MCPX.layer(c, ${lit(args.layer)});
      var parade = l.property("ADBE Effect Parade");
      var e = MCPX.findEffect(parade, ${lit(args.effect)});
      if (!e) { throw new Error("找不到效果: " + ${lit(args.effect)}); }
      var name = e.name;
      e.remove();
      return { removed: name, remaining: parade.numProperties };
    `),
      20000
    );
    return { result };
  },
});

/* ------------------------------------------------------------------ */
/* 图层管理                                                             */
/* ------------------------------------------------------------------ */

tool({
  name: "ae_layer_op",
  title: "图层操作",
  description:
    "图层管理操作：delete 删除、duplicate 复制、rename 重命名、moveToTop/moveToBottom/moveUp/moveDown 调整顺序、setParent 父子链接、setInOut 设置出入点、setEnabled/setSolo/setLocked 开关。",
  inputSchema: {
    type: "object",
    properties: {
      comp: COMP,
      layer: LAYER,
      op: {
        type: "string",
        enum: [
          "delete",
          "duplicate",
          "rename",
          "moveToTop",
          "moveToBottom",
          "moveUp",
          "moveDown",
          "setParent",
          "setInOut",
          "setEnabled",
          "setSolo",
          "setLocked",
        ],
        description: "操作类型。",
      },
      value: {
        description:
          "操作值：rename 传新名称；setParent 传父层名称（null 取消）；setEnabled/setSolo/setLocked 传布尔值；duplicate 可传新名称。",
      },
      inPoint: { type: "number", minimum: 0, description: "setInOut 的入点（秒）。" },
      outPoint: { type: "number", minimum: 0, description: "setInOut 的出点（秒）。" },
    },
    required: ["comp", "layer", "op"],
    additionalProperties: false,
  },
  timeoutMs: 30000,
  mutates: true,
  async run(args, ctx) {
    const result = await ctx.call(
      wrap(`
      var c = MCPX.comp(${lit(args.comp)});
      var l = MCPX.layer(c, ${lit(args.layer)});
      var op = ${lit(args.op)};
      var value = ${lit(args.value === undefined ? null : args.value)};

      if (op === "delete") {
        var oldName = l.name;
        l.remove();
        return { op: op, deleted: oldName, numLayers: c.numLayers };
      }
      if (op === "duplicate") {
        var d = l.duplicate();
        if (value) { d.name = String(value); }
        return { op: op, layer: MCPX.layerSummary(d) };
      }
      if (op === "rename") {
        if (value === null || value === "") { throw new Error("rename 需要提供 value"); }
        l.name = String(value);
        return { op: op, layer: MCPX.layerSummary(l) };
      }
      if (op === "moveToTop") { l.moveToBeginning(); return { op: op, layer: MCPX.layerSummary(l) }; }
      if (op === "moveToBottom") { l.moveToEnd(); return { op: op, layer: MCPX.layerSummary(l) }; }
      if (op === "moveUp") {
        if (l.index > 1) { l.moveBefore(c.layer(l.index - 1)); }
        return { op: op, layer: MCPX.layerSummary(l) };
      }
      if (op === "moveDown") {
        if (l.index < c.numLayers) { l.moveAfter(c.layer(l.index + 1)); }
        return { op: op, layer: MCPX.layerSummary(l) };
      }
      if (op === "setParent") {
        l.parent = value ? MCPX.layer(c, value) : null;
        return { op: op, layer: MCPX.layerSummary(l) };
      }
      if (op === "setInOut") {
        if (${args.inPoint === undefined ? "false" : "true"}) { l.inPoint = ${num(args.inPoint ?? 0)}; }
        if (${args.outPoint === undefined ? "false" : "true"}) { l.outPoint = ${num(args.outPoint ?? 0)}; }
        return { op: op, layer: MCPX.layerSummary(l) };
      }
      if (op === "setEnabled") { l.enabled = !!value; return { op: op, layer: MCPX.layerSummary(l) }; }
      if (op === "setSolo") { l.solo = !!value; return { op: op, layer: MCPX.layerSummary(l) }; }
      if (op === "setLocked") { l.locked = !!value; return { op: op, layer: MCPX.layerSummary(l) }; }
      throw new Error("不支持的操作: " + op);
    `),
      30000
    );
    return { result };
  },
});

tool({
  name: "ae_precompose",
  title: "预合成图层",
  description: "把指定图层预合成（Pre-compose）为一个新合成，返回新合成信息。",
  inputSchema: {
    type: "object",
    properties: {
      comp: COMP,
      layers: {
        type: "array",
        minItems: 1,
        items: LAYER,
        description: "要预合成的图层引用数组。",
      },
      name: { type: "string", description: "新合成名称。" },
      moveAllAttributes: { type: "boolean", description: "是否移动所有属性（效果、变换等），默认 true。" },
    },
    required: ["comp", "layers", "name"],
    additionalProperties: false,
  },
  timeoutMs: 60000,
  mutates: true,
  async run(args, ctx) {
    const result = await ctx.call(
      wrap(`
      var c = MCPX.comp(${lit(args.comp)});
      var refs = ${lit(args.layers)};
      var indices = [];
      for (var i = 0; i < refs.length; i++) {
        var l = MCPX.layer(c, refs[i]);
        indices.push(l.index);
      }
      indices.sort(function (a, b) { return a - b; });
      var nested = c.layers.precompose(indices, ${lit(args.name)}, ${
        args.moveAllAttributes === false ? "false" : "true"
      });
      return {
        id: nested.id,
        name: nested.name,
        width: nested.width,
        height: nested.height,
        duration: nested.duration,
        numLayers: nested.numLayers
      };
    `),
      60000
    );
    return { result };
  },
});

/* ------------------------------------------------------------------ */
/* 修图 / 渲染                                                          */
/* ------------------------------------------------------------------ */

tool({
  name: "ae_image_pipeline",
  title: "图片处理流水线",
  description:
    "一站式修图：导入图片 → 按图片尺寸新建合成 →（可选）缩放到目标尺寸 → 依次添加效果 → 导出 PNG。适合调色、磨皮柔化、锐化、加颗粒、风格化。effects 示例：[{\"effect\":\"ADBE Curves\"},{\"effect\":\"ADBE HUE SATURATION\",\"params\":{\"Master Saturation\":10}}]。返回输出路径、合成名和 warnings，并附带预览图。",
  inputSchema: {
    type: "object",
    properties: {
      input: { type: "string", description: "输入图片绝对路径。" },
      output: { type: "string", description: "输出 PNG 路径；不传则保存到服务端 previews 目录。" },
      effects: {
        type: "array",
        items: {
          type: "object",
          properties: {
            effect: { type: "string", description: "效果 matchName 或名称。" },
            params: { type: "object", additionalProperties: true, description: "效果参数。" },
          },
          required: ["effect"],
          additionalProperties: false,
        },
        description: "按顺序应用的效果链。",
      },
      resize: {
        type: "object",
        properties: {
          width: { type: "integer", minimum: 1, maximum: 16384 },
          height: { type: "integer", minimum: 1, maximum: 16384 },
        },
        required: ["width", "height"],
        additionalProperties: false,
        description: "输出尺寸（像素）；不传则保持原图尺寸。",
      },
      name: { type: "string", description: "生成的合成名称（可选）。" },
    },
    required: ["input"],
    additionalProperties: false,
  },
  timeoutMs: 120000,
  mutates: true,
  async run(args, ctx) {
    const output =
      args.output ||
      `${ctx.config.previewDir}\\retouch-${stamp()}.png`.replace(/\//g, "\\");
    const effects = args.effects ?? [];
    const resize = args.resize ?? null;
    const compName = args.name || `修图_${stamp()}`;

    const resizeCode = resize
      ? `
        var outW = ${num(resize.width)};
        var outH = ${num(resize.height)};
        var scaleX = outW / sw * 100;
        var scaleY = outH / sh * 100;
      `
      : `
        var outW = sw;
        var outH = sh;
        var scaleX = 100;
        var scaleY = 100;
      `;

    const result = await ctx.call(
      wrap(`
      var warnings = [];
      var src = new File(${lit(args.input)});
      if (!src.exists) { throw new Error("输入图片不存在: " + ${lit(args.input)}); }
      var footage = MCPX.importOrReuse(src);
      var sw = footage.width;
      var sh = footage.height;
      ${resizeCode}
      var comp = app.project.items.addComp(${lit(compName)}, outW, outH, 1, 0.1, 30);
      var layer = comp.layers.add(footage);
      try { if (footage.mainSource && footage.mainSource.isStill) { layer.outPoint = comp.duration; } } catch (eStill) {}
      var tg = layer.property("ADBE Transform Group");
      tg.property("ADBE Position").setValue([outW / 2, outH / 2]);
      tg.property("ADBE Scale").setValue([scaleX, scaleY]);
      var specs = ${lit(effects)};
      var applied = [];
      for (var i = 0; i < specs.length; i++) {
        try {
          var e = layer.property("ADBE Effect Parade").addProperty(specs[i].effect);
          if (specs[i].params) { MCPX.setEffectParams(e, specs[i].params, warnings); }
          applied.push({ name: e.name, matchName: e.matchName });
        } catch (eAdd) {
          warnings.push("效果 " + specs[i].effect + " 添加失败: " + eAdd.toString());
        }
      }
      comp.time = 0;
      var out = new File(${lit(output)});
      MCPX.ensureFolder(out.parent);
      comp.saveFrameToPng(0, out);
      var check = new File(out.fsName);
      var tries = 0;
      while ((!check.exists || check.length === 0) && tries < 50) {
        $.sleep(100);
        check = new File(out.fsName);
        tries++;
      }
      if (!check.exists || check.length === 0) { throw new Error("导出失败: " + check.fsName); }
      return {
        output: check.fsName,
        comp: comp.name,
        width: outW,
        height: outH,
        effects: applied,
        warnings: warnings
      };
    `),
      120000
    );
    return { result, images: [{ path: result.output }] };
  },
});

tool({
  name: "ae_render_frame",
  title: "导出当前帧",
  description:
    "把合成指定时间的一帧导出为 PNG，并把图片返回给 AI 查看。用于确认 AI 操作后的画面效果。",
  inputSchema: {
    type: "object",
    properties: {
      comp: COMP,
      time: { type: "number", minimum: 0, description: "时间（秒）；不传则用当前播放头时间。" },
      outputPath: { type: "string", description: "PNG 输出路径；不传则保存到 previews 目录。" },
    },
    required: ["comp"],
    additionalProperties: false,
  },
  timeoutMs: 60000,
  mutates: true,
  async run(args, ctx) {
    const output =
      args.outputPath || `${ctx.config.previewDir}\\frame-${stamp()}.png`.replace(/\//g, "\\");
    const result = await ctx.call(
      wrap(`
      var c = MCPX.comp(${lit(args.comp)});
      var t = ${args.time === undefined ? "c.time" : num(args.time)};
      c.time = t;
      var out = new File(${lit(output)});
      MCPX.ensureFolder(out.parent);
      c.saveFrameToPng(t, out);
      var check = new File(out.fsName);
      var tries = 0;
      while ((!check.exists || check.length === 0) && tries < 50) {
        $.sleep(100);
        check = new File(out.fsName);
        tries++;
      }
      if (!check.exists || check.length === 0) { throw new Error("导出帧失败: " + check.fsName); }
      return { path: check.fsName, time: t, width: c.width, height: c.height, size: check.length };
    `),
      60000
    );
    return { result, images: [{ path: result.path }] };
  },
});

tool({
  name: "ae_render",
  title: "渲染输出",
  description:
    '把合成加入渲染队列并渲染。format：mov（无损）、mp4（H.264，取决于本机输出模块模板）、png/jpg（序列帧，outputPath 传文件夹）。大数据量渲染会阻塞 AE，请耐心等待。',
  inputSchema: {
    type: "object",
    properties: {
      comp: COMP,
      outputPath: { type: "string", description: "输出文件路径；序列帧时传文件夹路径。" },
      format: {
        type: "string",
        enum: ["mov", "mp4", "png", "jpg"],
        description: "输出格式，默认 mov。",
      },
      template: { type: "string", description: "自定义输出模块模板名（可选，优先于 format）。" },
      startTime: { type: "number", minimum: 0, description: "渲染起始时间（秒），默认 0。" },
      endTime: { type: "number", minimum: 0, description: "渲染结束时间（秒），默认合成时长。" },
      keepInQueue: { type: "boolean", description: "渲染后是否保留在渲染队列，默认 false。" },
    },
    required: ["comp", "outputPath"],
    additionalProperties: false,
  },
  timeoutMs: 1800000,
  mutates: true,
  async run(args, ctx) {
    const format = args.format ?? "mov";
    const isSeq = format === "png" || format === "jpg";
    const candidates =
      args.template
        ? [args.template]
        : format === "mp4"
        ? [
            "H.264 - Match Render Settings - 15 Mbps",
            "H.264 - Match Render Settings - 10 Mbps",
            "H.264",
            "高品质",
          ]
        : format === "png"
        ? ["PNG Sequence", "PNG 序列"]
        : format === "jpg"
        ? ["JPEG Sequence", "JPEG 序列"]
        : ["Lossless", "无损"];

    const start = args.startTime ?? 0;
    const end = args.endTime === undefined ? null : args.endTime;

    const result = await ctx.call(
      wrap(`
      var c = MCPX.comp(${lit(args.comp)});
      var format = ${lit(format)};
      var isSeq = ${isSeq ? "true" : "false"};
      var warnings = [];
      var outPath = ${lit(args.outputPath)};
      var target = isSeq ? new Folder(outPath) : new File(outPath);
      MCPX.ensureFolder(isSeq ? target : target.parent);
      var rq = app.project.renderQueue;
      var item = rq.items.add(c);
      var startT = ${num(start)};
      var endT = ${end === null ? "c.duration" : num(end)};
      if (endT > startT) {
        item.timeSpanStart = startT;
        item.timeSpanDuration = endT - startT;
      }
      var om = item.outputModule(1);
      var candidates = ${lit(candidates)};
      var applied = null;
      for (var ci = 0; ci < candidates.length; ci++) {
        try {
          om.applyTemplate(candidates[ci]);
          applied = candidates[ci];
          break;
        } catch (eTpl) {}
      }
      if (applied === null) { warnings.push("没有匹配到输出模块模板，使用默认（Lossless/MOV）"); }
      try { om.file = target; } catch (eFile) { throw new Error("设置输出路径失败: " + eFile.toString()); }
      var renderError = null;
      try { rq.render(); } catch (eRender) { renderError = eRender; }
      var actual = "unknown";
      try { actual = om.file.fsName; } catch (eAct) { actual = outPath; }
      var status = "unknown";
      try { status = String(item.status); } catch (eStat) {}
      if (!${args.keepInQueue ? "true" : "false"}) {
        try { item.remove(); } catch (eRm) {}
      }
      if (renderError) { throw new Error("渲染失败: " + renderError.toString()); }
      var outFile = new File(actual);
      return {
        status: status,
        output: actual,
        exists: isSeq ? (new Folder(actual)).exists : outFile.exists,
        template: applied,
        sequence: isSeq,
        warnings: warnings
      };
    `),
      1800000
    );
    return { result };
  },
});

/* ------------------------------------------------------------------ */
/* 项目管理 / 高级                                                       */
/* ------------------------------------------------------------------ */

tool({
  name: "ae_save_project",
  title: "保存项目",
  description: "保存当前 AE 项目。首次保存需提供 path；已保存过的项目可省略。",
  inputSchema: {
    type: "object",
    properties: {
      path: { type: "string", description: "另存为的 .aep 绝对路径（可选）。" },
    },
    additionalProperties: false,
  },
  timeoutMs: 60000,
  mutates: true,
  async run(args, ctx) {
    const result = await ctx.call(
      wrap(`
      var p = app.project;
      if (${args.path ? `true` : `false`}) {
        var f = new File(${lit(args.path ?? "")});
        MCPX.ensureFolder(f.parent);
        p.save(f);
      } else {
        if (!p.file) { throw new Error("项目尚未保存过，请提供 path"); }
        p.save();
      }
      return { name: p.file.name, path: p.file.fsName };
    `),
      60000
    );
    return { result };
  },
});

tool({
  name: "ae_open_project",
  title: "打开项目",
  description: "打开本机已有的 .aep 项目文件（会替换当前项目，AE 可能弹出保存提示）。",
  inputSchema: {
    type: "object",
    properties: { path: { type: "string", description: ".aep 绝对路径。" } },
    required: ["path"],
    additionalProperties: false,
  },
  timeoutMs: 120000,
  mutates: true,
  async run(args, ctx) {
    const result = await ctx.call(
      wrap(`
      var f = new File(${lit(args.path)});
      if (!f.exists) { throw new Error("项目文件不存在: " + ${lit(args.path)}); }
      app.open(f);
      return {
        name: app.project.file ? app.project.file.name : "",
        path: app.project.file ? app.project.file.fsName : "",
        numItems: app.project.numItems
      };
    `),
      120000
    );
    return { result };
  },
});

tool({
  name: "ae_run_script",
  title: "执行 ExtendScript",
  description:
    "高级逃生舱：直接执行一段 ExtendScript（ES3）。代码可用全局 app / MCPX 辅助对象；优先按表达式求值，失败再按语句执行（语句里请写 return）。当内置工具覆盖不到某个 AE 功能时使用。返回值必须可 JSON 序列化。",
  inputSchema: {
    type: "object",
    properties: {
      code: { type: "string", description: "ExtendScript 代码。" },
      timeoutSeconds: { type: "number", minimum: 1, maximum: 3600, description: "超时秒数，默认 120。" },
    },
    required: ["code"],
    additionalProperties: false,
  },
  timeoutMs: 3600000,
  mutates: true,
  async run(args, ctx) {
    const timeoutSeconds = args.timeoutSeconds ?? 120;
    const result = await ctx.call(
      wrap(`
      var src = ${lit(args.code)};
      var out = null;
      var exprError = null;
      try {
        var fnExpr = new Function("MCPX", "return (" + src + ");");
        out = fnExpr(MCPX);
      } catch (e1) {
        exprError = e1;
        try {
          var fnStmt = new Function("MCPX", src);
          out = fnStmt(MCPX);
        } catch (e2) {
          throw new Error("脚本执行失败: " + e2.toString() + "（表达式模式: " + exprError.toString() + "）");
        }
      }
      return { value: (out === undefined) ? null : out };
    `),
      timeoutSeconds * 1000
    );
    return { result };
  },
});

/* ------------------------------------------------------------------ */
/* 全量 API 桥 / 高级对象族                                             */
/* ------------------------------------------------------------------ */

tool({
  name: "ae_api_catalog",
  title: "AE API 覆盖清单",
  description:
    "返回 After Effects 脚本对象族清单与可达方式（专用工具 / ae_api_call / ae_run_script）。用于审计“某个对象或成员能不能调用”。可按 category 或 query 过滤。",
  inputSchema: {
    type: "object",
    properties: {
      category: { type: "string", description: "按分类过滤：核心/素材/合成/图层/属性/效果/遮罩/渲染/标记/文字/形状/表达式控制/项目设置。" },
      query: { type: "string", description: "按对象名、成员名或描述关键字过滤。" },
    },
    additionalProperties: false,
  },
  timeoutMs: 5000,
  mutates: false,
  async run(args) {
    const q = (args.query || "").toLowerCase();
    const cat = (args.category || "").toLowerCase();
    const items = API_CATALOG.filter((item) => {
      if (cat && String(item.category).toLowerCase().indexOf(cat) < 0) return false;
      if (!q) return true;
      const hay = [
        item.object,
        item.description,
        ...(item.examples || []),
        ...(item.dedicated || []),
      ]
        .join(" ")
        .toLowerCase();
      return hay.indexOf(q) >= 0;
    }).map((item) => ({ ...item, universal: ["ae_api_call", "ae_api_get", "ae_api_set", "ae_api_inspect", "ae_run_script"] }));
    return { result: { ...API_NOTES, total: items.length, items } };
  },
});

tool({
  name: "ae_api_call",
  title: "调用任意 AE 方法",
  description:
    '通用反射桥：用表达式定位任意 AE 对象，调用它的任意方法。target 示例："app.project"、"MCPX.comp(\\"主合成\\")"、"MCPX.layer(MCPX.comp(\\"主合成\\"), \\"文字\\")"、"app.project.renderQueue.items"；args 支持 JSON 值，以及 {$file:"路径"}、{$folder:"路径"}、{$color:"#ff0000"}、{$shape:{...}}、{$marker:{...}}、{$keyframeEase:{...}} 宿主对象包装。',
  inputSchema: {
    type: "object",
    properties: {
      target: { type: "string", description: "返回 AE 对象的 ExtendScript 表达式。" },
      method: { type: "string", description: "要调用的方法名，例如 duplicate、addCamera、setValue、render。" },
      args: {
        type: "array",
        items: {},
        description: "方法参数数组（可省略）。",
      },
      timeoutSeconds: { type: "number", minimum: 1, maximum: 3600, description: "超时秒数，默认 120。" },
    },
    required: ["target", "method"],
    additionalProperties: false,
  },
  timeoutMs: 3600000,
  mutates: true,
  async run(args, ctx) {
    const timeout = (args.timeoutSeconds ?? 120) * 1000;
    const result = await ctx.call(
      wrap(`
      var obj = eval(${lit(args.target)});
      if (!obj) { throw new Error("target 解析为空: " + ${lit(args.target)}); }
      var out = MCPX.apiCall(obj, ${lit(args.method)}, ${lit(args.args ?? [])});
      return {
        target: ${lit(args.target)},
        method: ${lit(args.method)},
        result: (out === undefined) ? null : out
      };
    `),
      timeout
    );
    return { result };
  },
});

tool({
  name: "ae_api_get",
  title: "读取任意属性",
  description:
    '通用反射桥：读取任意 AE 对象属性，支持点路径（如 "file.name"、"interpretFootage.frameRate"）。target 同 ae_api_call。',
  inputSchema: {
    type: "object",
    properties: {
      target: { type: "string", description: "返回 AE 对象的表达式。" },
      property: { type: "string", description: "属性名或点路径，例如 name、bgColor、layers.1。" },
    },
    required: ["target", "property"],
    additionalProperties: false,
  },
  timeoutMs: 120000,
  mutates: false,
  async run(args, ctx) {
    const result = await ctx.call(
      wrap(`
      var obj = eval(${lit(args.target)});
      if (!obj) { throw new Error("target 解析为空: " + ${lit(args.target)}); }
      var parts = String(${lit(args.property)}).split(".");
      var cur = obj;
      var i;
      for (i = 0; i < parts.length - 1; i++) {
        cur = cur[parts[i]];
        if (!cur) { throw new Error("属性路径中断: " + parts[i]); }
      }
      var last = parts[parts.length - 1];
      var v = cur[last];
      return {
        target: ${lit(args.target)},
        property: ${lit(args.property)},
        value: (typeof v === "function") ? "[function]" : MCPX.plain(v),
        type: typeof v
      };
    `),
      120000
    );
    return { result };
  },
});

tool({
  name: "ae_api_set",
  title: "写入任意属性",
  description:
    '通用反射桥：写入任意 AE 对象属性，支持点路径。value 支持 {$file}、{$color} 等包装（同 ae_api_call）。',
  inputSchema: {
    type: "object",
    properties: {
      target: { type: "string", description: "返回 AE 对象的表达式。" },
      property: { type: "string", description: "属性名或点路径。" },
      value: { description: "要写入的值。" },
    },
    required: ["target", "property", "value"],
    additionalProperties: false,
  },
  timeoutMs: 120000,
  mutates: true,
  async run(args, ctx) {
    const result = await ctx.call(
      wrap(`
      var obj = eval(${lit(args.target)});
      if (!obj) { throw new Error("target 解析为空: " + ${lit(args.target)}); }
      var parts = String(${lit(args.property)}).split(".");
      var cur = obj;
      var i;
      for (i = 0; i < parts.length - 1; i++) {
        cur = cur[parts[i]];
        if (!cur) { throw new Error("属性路径中断: " + parts[i]); }
      }
      var last = parts[parts.length - 1];
      cur[last] = MCPX.decodeArg(${lit(args.value)});
      return {
        target: ${lit(args.target)},
        property: ${lit(args.property)},
        value: MCPX.plain(cur[last])
      };
    `),
      120000
    );
    return { result };
  },
});

tool({
  name: "ae_api_inspect",
  title: "探测对象成员",
  description:
    "列出某个 AE 对象当前可枚举到的成员（属性/方法）及类型，用于发现当前 AE 版本实际存在哪些 API。query 可按名称过滤。",
  inputSchema: {
    type: "object",
    properties: {
      target: { type: "string", description: "返回 AE 对象的表达式。" },
      query: { type: "string", description: "按成员名过滤（可选）。" },
    },
    required: ["target"],
    additionalProperties: false,
  },
  timeoutMs: 30000,
  mutates: false,
  async run(args, ctx) {
    const result = await ctx.call(
      wrap(`
      var obj = eval(${lit(args.target)});
      if (!obj) { throw new Error("target 解析为空: " + ${lit(args.target)}); }
      var members = MCPX.apiInspect(obj);
      var q = ${lit((args.query || "").toLowerCase())};
      if (q !== "") {
        var filtered = [];
        var i;
        for (i = 0; i < members.length; i++) {
          if (String(members[i].name).toLowerCase().indexOf(q) >= 0) { filtered.push(members[i]); }
        }
        members = filtered;
      }
      return { target: ${lit(args.target)}, count: members.length, members: members };
    `),
      30000
    );
    return { result };
  },
});

tool({
  name: "ae_comp_settings",
  title: "修改合成设置",
  description:
    "修改合成尺寸、像素宽高比、时长、帧率、背景色、工作区、运动模糊、快门角度/相位、显示起始时间。",
  inputSchema: {
    type: "object",
    properties: {
      comp: COMP,
      width: { type: "integer", minimum: 1, maximum: 16384 },
      height: { type: "integer", minimum: 1, maximum: 16384 },
      pixelAspect: { type: "number", minimum: 0.01 },
      duration: { type: "number", minimum: 0.01 },
      frameRate: { type: "number", minimum: 1, maximum: 120 },
      bgColor: COLOR,
      workAreaStart: { type: "number", minimum: 0 },
      workAreaDuration: { type: "number", minimum: 0 },
      motionBlur: { type: "boolean" },
      shutterAngle: { type: "number" },
      shutterPhase: { type: "number" },
      displayStartTime: { type: "number" },
    },
    required: ["comp"],
    additionalProperties: false,
  },
  timeoutMs: 60000,
  mutates: true,
  async run(args, ctx) {
    const lines = [];
    const set = (field, expr) => {
      if (args[field] !== undefined) lines.push(`c.${field} = ${expr};`);
    };
    set("width", num(args.width, 1920));
    set("height", num(args.height, 1080));
    set("pixelAspect", num(args.pixelAspect, 1));
    set("duration", num(args.duration, 10));
    set("frameRate", num(args.frameRate, 30));
    if (args.bgColor !== undefined) lines.push(`c.bgColor = MCPX.rgb(${lit(args.bgColor)});`);
    set("workAreaStart", num(args.workAreaStart, 0));
    set("workAreaDuration", num(args.workAreaDuration, 0));
    if (args.motionBlur !== undefined) lines.push(`c.motionBlur = ${args.motionBlur ? "true" : "false"};`);
    set("shutterAngle", num(args.shutterAngle, 180));
    set("shutterPhase", num(args.shutterPhase, 0));
    set("displayStartTime", num(args.displayStartTime, 0));
    if (!lines.length) throw new Error("没有提供任何要修改的合成设置");

    const result = await ctx.call(
      wrap(`
      var c = MCPX.comp(${lit(args.comp)});
      ${lines.join("\n      ")}
      return {
        name: c.name,
        width: c.width,
        height: c.height,
        pixelAspect: c.pixelAspect,
        duration: c.duration,
        frameRate: c.frameRate,
        bgColor: MCPX.hex(c.bgColor),
        workAreaStart: c.workAreaStart,
        workAreaDuration: c.workAreaDuration,
        motionBlur: c.motionBlur,
        shutterAngle: c.shutterAngle,
        shutterPhase: c.shutterPhase
      };
    `),
      60000
    );
    return { result };
  },
});

tool({
  name: "ae_layer_options",
  title: "图层选项 / 混合 / 轨道遮罩",
  description:
    "设置图层混合模式、轨道遮罩（matte + matteType）、透明保留、运动模糊、帧混合、调整层、引导层、3D、折叠变换、渲染质量、采样、音频、solo/shy/lock/enabled。",
  inputSchema: {
    type: "object",
    properties: {
      comp: COMP,
      layer: LAYER,
      blendingMode: {
        type: "string",
        description: "混合模式：normal/multiply/screen/overlay/darken/lighten/colorDodge/colorBurn/hardLight/softLight/difference/exclusion/hue/saturation/color/luminosity/add/alphaAdd 等。",
      },
      matte: { type: ["string", "number", "null"], description: "轨道遮罩图层；传 \"none\" 或 null 取消。" },
      matteType: { type: "string", enum: ["alpha", "alphaInverted", "luma", "lumaInverted"], description: "遮罩类型，默认 alpha。" },
      preserveTransparency: { type: "boolean" },
      motionBlur: { type: "boolean" },
      frameBlending: { type: "boolean" },
      adjustmentLayer: { type: "boolean" },
      guideLayer: { type: "boolean" },
      threeDLayer: { type: "boolean" },
      collapseTransformation: { type: "boolean" },
      audioActive: { type: "boolean" },
      solo: { type: "boolean" },
      shy: { type: "boolean" },
      locked: { type: "boolean" },
      enabled: { type: "boolean" },
      quality: { type: "string", enum: ["best", "draft", "wireframe"] },
      sampling: { type: "string", enum: ["bilinear", "bicubic"] },
    },
    required: ["comp", "layer"],
    additionalProperties: false,
  },
  timeoutMs: 30000,
  mutates: true,
  async run(args, ctx) {
    const lines = [];
    if (args.blendingMode !== undefined) {
      lines.push(`
        var bm = {
          normal: BlendingMode.NORMAL, multiply: BlendingMode.MULTIPLY, screen: BlendingMode.SCREEN,
          overlay: BlendingMode.OVERLAY, darken: BlendingMode.DARKEN, lighten: BlendingMode.LIGHTEN,
          colorDodge: BlendingMode.COLOR_DODGE, colorBurn: BlendingMode.COLOR_BURN,
          hardLight: BlendingMode.HARD_LIGHT, softLight: BlendingMode.SOFT_LIGHT,
          difference: BlendingMode.DIFFERENCE, exclusion: BlendingMode.EXCLUSION,
          hue: BlendingMode.HUE, saturation: BlendingMode.SATURATION,
          color: BlendingMode.COLOR, luminosity: BlendingMode.LUMINOSITY,
          add: BlendingMode.ADD, alphaAdd: BlendingMode.ALPHA_ADD
        };
        var bmv = bm[${lit(args.blendingMode)}];
        if (bmv === undefined) { throw new Error("不支持的混合模式: " + ${lit(args.blendingMode)}); }
        l.blendingMode = bmv;
      `);
    }
    if (args.matte !== undefined) {
      lines.push(`
        if (${lit(args.matte)} === null || ${lit(args.matte)} === "none") {
          try { l.trackMatteLayer = null; } catch (eMatteOff) {}
        } else {
          var matteLayer = MCPX.layer(c, ${lit(args.matte)});
          var tmMap = {
            alpha: TrackMatteType.ALPHA, alphaInverted: TrackMatteType.ALPHA_INVERTED,
            luma: TrackMatteType.LUMA, lumaInverted: TrackMatteType.LUMA_INVERTED
          };
          var tm = tmMap[${lit(args.matteType ?? "alpha")}];
          try { l.setTrackMatte(matteLayer, tm); }
          catch (eSTM) { l.trackMatteLayer = matteLayer; }
        }
      `);
    }
    const bools = [
      ["preserveTransparency", "preserveTransparency"],
      ["motionBlur", "motionBlur"],
      ["frameBlending", "frameBlending"],
      ["adjustmentLayer", "adjustmentLayer"],
      ["guideLayer", "guideLayer"],
      ["threeDLayer", "threeDLayer"],
      ["collapseTransformation", "collapseTransformation"],
      ["audioActive", "audioActive"],
      ["solo", "solo"],
      ["shy", "shy"],
      ["locked", "locked"],
      ["enabled", "enabled"],
    ];
    for (const [arg, field] of bools) {
      if (args[arg] !== undefined) lines.push(`l.${field} = ${args[arg] ? "true" : "false"};`);
    }
    if (args.quality !== undefined) {
      lines.push(`l.quality = { best: LayerQuality.BEST, draft: LayerQuality.DRAFT, wireframe: LayerQuality.WIREFRAME }[${lit(args.quality)}];`);
    }
    if (args.sampling !== undefined) {
      lines.push(`l.sampling = { bilinear: LayerSampling.BILINEAR, bicubic: LayerSampling.BICUBIC }[${lit(args.sampling)}];`);
    }
    if (!lines.length) throw new Error("没有提供任何图层选项");

    const result = await ctx.call(
      wrap(`
      var c = MCPX.comp(${lit(args.comp)});
      var l = MCPX.layer(c, ${lit(args.layer)});
      ${lines.join("\n      ")}
      return MCPX.layerSummary(l);
    `),
      30000
    );
    return { result };
  },
});

tool({
  name: "ae_mask_op",
  title: "遮罩管理",
  description:
    "给图层添加/列出/修改/删除遮罩。支持矩形、椭圆、多边形路径，模式 add/subtract/intersect/lighten/darken/difference/none，羽化、不透明度、扩展、反转。",
  inputSchema: {
    type: "object",
    properties: {
      comp: COMP,
      layer: LAYER,
      op: { type: "string", enum: ["add", "list", "set", "remove"], description: "操作类型。" },
      mask: { type: ["string", "number"], description: "遮罩名称或序号（set/remove 用）。" },
      name: { type: "string", description: "新遮罩名称。" },
      shape: { type: "string", enum: ["rectangle", "ellipse", "path"], description: "形状类型，默认 rectangle。" },
      size: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2, description: "矩形/椭圆尺寸 [w,h]，默认合成尺寸。" },
      position: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2, description: "左上角位置 [x,y]，默认 [0,0]。" },
      pathPoints: { type: "array", items: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 }, minItems: 2, description: "自定义路径顶点。" },
      closed: { type: "boolean", description: "路径是否闭合，默认 true。" },
      mode: { type: "string", enum: ["add", "subtract", "intersect", "lighten", "darken", "difference", "none"], description: "遮罩模式。" },
      inverted: { type: "boolean", description: "是否反转。" },
      feather: { type: ["number", "array"], description: "羽化：数字或 [x,y]。" },
      opacity: { type: "number", minimum: 0, maximum: 100 },
      expansion: { type: "number" },
    },
    required: ["comp", "layer", "op"],
    additionalProperties: false,
  },
  timeoutMs: 60000,
  mutates: true,
  async run(args, ctx) {
    const size = args.size || null;
    const pos = args.position || [0, 0];
    const feather =
      args.feather === undefined
        ? null
        : typeof args.feather === "number"
        ? [args.feather, args.feather]
        : args.feather;

    const result = await ctx.call(
      wrap(`
      var c = MCPX.comp(${lit(args.comp)});
      var l = MCPX.layer(c, ${lit(args.layer)});
      var parade = l.property("ADBE Mask Parade");
      var MODES = {
        add: MaskMode.ADD, subtract: MaskMode.SUBTRACT, intersect: MaskMode.INTERSECT,
        lighten: MaskMode.LIGHTEN, darken: MaskMode.DARKEN, difference: MaskMode.DIFFERENCE,
        none: MaskMode.NONE
      };
      function findMask(ref) {
        if (ref === null || ref === undefined || ref === "") { return null; }
        if (typeof ref === "number") {
          return (ref >= 1 && ref <= parade.numProperties) ? parade.property(ref) : null;
        }
        var s = String(ref);
        var i;
        for (i = 1; i <= parade.numProperties; i++) {
          if (parade.property(i).name === s) { return parade.property(i); }
        }
        return null;
      }
      function modeName(v) {
        var k;
        for (k in MODES) { if (MODES[k] === v) { return k; } }
        return String(v);
      }
      function maskInfo(m, idx) {
        var verts = 0;
        try { verts = m.maskShape.value.vertices.length; } catch (eV) {}
        return {
          index: idx,
          name: m.name,
          mode: modeName(m.maskMode),
          inverted: !!m.inverted,
          feather: MCPX.value(m.maskFeather),
          opacity: MCPX.value(m.maskOpacity),
          expansion: MCPX.value(m.maskExpansion),
          vertices: verts
        };
      }

      var op = ${lit(args.op)};
      if (op === "list") {
        var out = [];
        var i;
        for (i = 1; i <= parade.numProperties; i++) { out.push(maskInfo(parade.property(i), i)); }
        return { count: out.length, masks: out };
      }

      if (op === "remove") {
        var mrm = findMask(${lit(args.mask)});
        if (!mrm) { throw new Error("找不到遮罩: " + ${lit(args.mask)}); }
        var rmName = mrm.name;
        mrm.remove();
        return { removed: rmName, remaining: parade.numProperties };
      }

      var mask;
      if (op === "add") {
        mask = parade.addProperty("ADBE Mask Atom");
        if (${args.name ? `true` : `false`}) { mask.name = ${lit(args.name ?? "")}; }
      } else {
        mask = findMask(${lit(args.mask)});
        if (!mask) { throw new Error("找不到遮罩: " + ${lit(args.mask)}); }
      }

      if (op === "add") {
        var w = ${size ? num(size[0], 100) : "c.width"};
        var h = ${size ? num(size[1], 100) : "c.height"};
        var x = ${num(pos[0], 0)};
        var y = ${num(pos[1], 0)};
        var sh = null;
        var shapeType = ${lit(args.shape ?? "rectangle")};
        if (shapeType === "path") {
          sh = MCPX.makeShape({ vertices: ${lit(args.pathPoints ?? [])}, closed: ${args.closed === false ? "false" : "true"} });
        } else if (shapeType === "ellipse") {
          var kx = w * 0.27615;
          var ky = h * 0.27615;
          sh = MCPX.makeShape({
            vertices: [[x + w / 2, y], [x + w, y + h / 2], [x + w / 2, y + h], [x, y + h / 2]],
            inTangents: [[-kx, 0], [0, -ky], [kx, 0], [0, ky]],
            outTangents: [[kx, 0], [0, ky], [-kx, 0], [0, -ky]],
            closed: true
          });
        } else {
          sh = MCPX.makeShape({
            vertices: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]],
            closed: true
          });
        }
        mask.maskShape.setValue(sh);
      }

      if (${args.mode !== undefined ? "true" : "false"}) {
        var mv = MODES[${lit(args.mode ?? "add")}];
        if (mv === undefined) { throw new Error("不支持的遮罩模式: " + ${lit(args.mode ?? "")}); }
        mask.maskMode = mv;
      }
      if (${args.inverted !== undefined ? "true" : "false"}) { mask.inverted = ${args.inverted ? "true" : "false"}; }
      if (${feather ? "true" : "false"}) { mask.maskFeather.setValue(${lit(feather)}); }
      if (${args.opacity !== undefined ? "true" : "false"}) { mask.maskOpacity.setValue(${num(args.opacity ?? 100)}); }
      if (${args.expansion !== undefined ? "true" : "false"}) { mask.maskExpansion.setValue(${num(args.expansion ?? 0)}); }

      return { mask: maskInfo(mask, mask.propertyIndex), count: parade.numProperties };
    `),
      60000
    );
    return { result };
  },
});

tool({
  name: "ae_camera",
  title: "摄像机",
  description:
    "新建或修改摄像机：位置、缩放、焦距、光圈、模糊级别、光圈形状/旋转/圆度/宽高比、衍射边缘、高光增益/阈值/饱和度。",
  inputSchema: {
    type: "object",
    properties: {
      comp: COMP,
      op: { type: "string", enum: ["add", "set"], description: "add 新建；set 修改已存在的摄像机。" },
      name: { type: "string", description: "摄像机图层名，默认 Camera。" },
      position: { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3, description: "3D 位置 [x,y,z]。" },
      zoom: { type: "number", minimum: 1 },
      focusDistance: { type: "number", minimum: 0 },
      aperture: { type: "number", minimum: 0 },
      blurLevel: { type: "number", minimum: 0, maximum: 100 },
      irisShape: { type: "number", description: "光圈形状枚举索引（AE 下拉项编号）。" },
      irisRotation: { type: "number" },
      irisRoundness: { type: "number", minimum: 0, maximum: 100 },
      irisAspectRatio: { type: "number", minimum: 0.01 },
      irisDiffractionFringe: { type: "number", minimum: 0, maximum: 400 },
      highlightGain: { type: "number", minimum: 0, maximum: 400 },
      highlightThreshold: { type: "number", minimum: 0, maximum: 255 },
      highlightSaturation: { type: "number", minimum: -100, maximum: 100 },
    },
    required: ["comp", "op"],
    additionalProperties: false,
  },
  timeoutMs: 60000,
  mutates: true,
  async run(args, ctx) {
    const opts = [
      ["zoom", "ADBE Camera Zoom"],
      ["focusDistance", "ADBE Camera Focus Distance"],
      ["aperture", "ADBE Camera Aperture"],
      ["blurLevel", "ADBE Camera Blur Level"],
      ["irisShape", "ADBE Camera Iris Shape"],
      ["irisRotation", "ADBE Camera Iris Rotation"],
      ["irisRoundness", "ADBE Camera Iris Roundness"],
      ["irisAspectRatio", "ADBE Camera Iris Aspect Ratio"],
      ["irisDiffractionFringe", "ADBE Camera Iris Diffraction Fringe"],
      ["highlightGain", "ADBE Camera Highlight Gain"],
      ["highlightThreshold", "ADBE Camera Highlight Threshold"],
      ["highlightSaturation", "ADBE Camera Highlight Saturation"],
    ];
    const setLines = opts
      .filter(([key]) => args[key] !== undefined)
      .map(
        ([key, matchName]) =>
          `try { opts.property(${lit(matchName)}).setValue(${num(args[key], 0)}); } catch (e_${key}) { warnings.push(${lit(
            matchName
          )} + " 设置失败"); }`
      );
    const name = args.name ?? "Camera";
    const addCode =
      args.op === "add"
        ? `
        var l = c.layers.addCamera(${lit(name)}, [c.width / 2, c.height / 2]);
        l.name = ${lit(name)};
        if (${args.position ? "true" : "false"}) {
          l.property("ADBE Transform Group").property("ADBE Position").setValue(${lit(
            args.position ?? [0, 0, 0]
          )});
        }
        `
        : `var l = MCPX.layer(c, ${lit(name)});`;
    const result = await ctx.call(
      wrap(`
      var c = MCPX.comp(${lit(args.comp)});
      var warnings = [];
      ${addCode}
      var opts = l.property("ADBE Camera Options Group");
      ${setLines.join("\n      ")}
      return { layer: MCPX.layerSummary(l), warnings: warnings };
    `),
      60000
    );
    return { result };
  },
});

tool({
  name: "ae_light",
  title: "灯光",
  description:
    "新建或修改灯光：类型（parallel/spot/point/ambient）、颜色、强度、锥角、锥角羽化、衰减、半径、阴影暗度/扩散、3D 位置。",
  inputSchema: {
    type: "object",
    properties: {
      comp: COMP,
      op: { type: "string", enum: ["add", "set"], description: "add 新建；set 修改已存在的灯光。" },
      name: { type: "string", description: "灯光图层名，默认 Light。" },
      type: { type: "string", enum: ["parallel", "spot", "point", "ambient"], description: "灯光类型，默认 point。" },
      color: COLOR,
      intensity: { type: "number", minimum: 0 },
      coneAngle: { type: "number", minimum: 0, maximum: 180 },
      coneFeather: { type: "number", minimum: 0, maximum: 100 },
      falloff: { type: "string", enum: ["none", "smooth", "inverseSquare", "inverseSquareClamped"], description: "衰减类型。" },
      radius: { type: "number", minimum: 0 },
      shadowDarkness: { type: "number", minimum: 0, maximum: 100 },
      shadowDiffusion: { type: "number", minimum: 0, maximum: 1000 },
      position: { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3 },
    },
    required: ["comp", "op"],
    additionalProperties: false,
  },
  timeoutMs: 60000,
  mutates: true,
  async run(args, ctx) {
    const name = args.name ?? "Light";
    const addCode =
      args.op === "add"
        ? `
        var l = c.layers.addLight(${lit(name)}, [c.width / 2, c.height / 2]);
        l.name = ${lit(name)};
        if (${args.position ? "true" : "false"}) {
          l.property("ADBE Transform Group").property("ADBE Position").setValue(${lit(
            args.position ?? [0, 0, 0]
          )});
        }
        `
        : `var l = MCPX.layer(c, ${lit(name)});`;
    const lines = [];
    if (args.type !== undefined) {
      lines.push(`
        try {
          var typeMap = {
            parallel: LightType.PARALLEL, spot: LightType.SPOT,
            point: LightType.POINT, ambient: LightType.AMBIENT
          };
          var typeValue = typeMap[${lit(args.type)}];
          var typeProp = opts.property("ADBE Light Type");
          if (typeProp && typeValue !== undefined) { typeProp.setValue(typeValue); }
          else { warnings.push("灯光类型设置失败（枚举不可用）"); }
        } catch (eType) { warnings.push("灯光类型设置失败: " + eType.toString()); }
      `);
    }
    if (args.color !== undefined) {
      lines.push(`opts.property("ADBE Light Color").setValue(MCPX.rgb(${lit(args.color)}));`);
    }
    const numeric = [
      ["intensity", "ADBE Light Intensity"],
      ["coneAngle", "ADBE Light Cone Angle"],
      ["coneFeather", "ADBE Light Cone Feather"],
      ["radius", "ADBE Light Radius"],
      ["shadowDarkness", "ADBE Light Shadow Darkness"],
      ["shadowDiffusion", "ADBE Light Shadow Diffusion"],
    ];
    for (const [key, matchName] of numeric) {
      if (args[key] !== undefined) {
        lines.push(`try { opts.property(${lit(matchName)}).setValue(${num(args[key], 0)}); } catch (e_${key}) { warnings.push(${lit(
          matchName
        )} + " 设置失败"); }`);
      }
    }
    if (args.falloff !== undefined) {
      lines.push(`
        try {
          var fallMap = {
            none: LightFalloff.NONE, smooth: LightFalloff.SMOOTH,
            inverseSquare: LightFalloff.INVERSE_SQUARE, inverseSquareClamped: LightFalloff.INVERSE_SQUARE_CLAMPED
          };
          var fallValue = fallMap[${lit(args.falloff)}];
          var fallProp = opts.property("ADBE Light Falloff");
          if (fallProp && fallValue !== undefined) { fallProp.setValue(fallValue); }
          else { warnings.push("灯光衰减设置失败（枚举不可用）"); }
        } catch (eFall) { warnings.push("灯光衰减设置失败: " + eFall.toString()); }
      `);
    }
    const result = await ctx.call(
      wrap(`
      var c = MCPX.comp(${lit(args.comp)});
      var warnings = [];
      ${addCode}
      var opts = l.property("ADBE Light Options Group");
      ${lines.join("\n      ")}
      return { layer: MCPX.layerSummary(l), warnings: warnings };
    `),
      60000
    );
    return { result };
  },
});

tool({
  name: "ae_marker_op",
  title: "标记管理",
  description:
    "合成或图层标记：添加、列出、删除。可设置注释、章节、URL、帧目标、cue 点、参数。",
  inputSchema: {
    type: "object",
    properties: {
      target: { type: "string", enum: ["comp", "layer"], description: "标记挂载对象，默认 comp。" },
      comp: COMP,
      layer: LAYER,
      op: { type: "string", enum: ["add", "list", "remove"], description: "操作类型。" },
      time: { type: "number", minimum: 0, description: "标记时间（秒）。" },
      comment: { type: "string" },
      chapter: { type: "string" },
      url: { type: "string" },
      frameTarget: { type: "string" },
      cuePointName: { type: "string" },
      params: { type: "string" },
      duration: { type: "number", minimum: 0, description: "标记持续时间（可选）。" },
      index: { type: "integer", minimum: 1, description: "remove 时的标记序号。" },
    },
    required: ["comp", "op"],
    additionalProperties: false,
  },
  timeoutMs: 30000,
  mutates: true,
  async run(args, ctx) {
    const target = args.target ?? "comp";
    const result = await ctx.call(
      wrap(`
      var c = MCPX.comp(${lit(args.comp)});
      var prop = null;
      if (${lit(target)} === "layer") {
        var l = MCPX.layer(c, ${lit(args.layer)});
        prop = l.markerProperty;
      } else {
        prop = c.markerProperty;
      }
      var op = ${lit(args.op)};
      if (op === "add") {
        var mv = new MarkerValue(
          ${lit(args.comment ?? "")}, ${lit(args.chapter ?? "")}, ${lit(args.url ?? "")},
          ${lit(args.frameTarget ?? "")}, ${lit(args.cuePointName ?? "")}, ${lit(args.params ?? "")}
        );
        if (${args.duration !== undefined ? "true" : "false"}) {
          try { mv.duration = ${num(args.duration ?? 0)}; } catch (eDur) {}
        }
        prop.setValueAtTime(${num(args.time ?? 0)}, mv);
        return { added: true, time: ${num(args.time ?? 0)}, numMarkers: prop.numKeys };
      }
      if (op === "list") {
        var out = [];
        var i;
        for (i = 1; i <= prop.numKeys; i++) {
          var v = prop.keyValue(i);
          out.push({
            index: i,
            time: prop.keyTime(i),
            comment: (v.comment === undefined) ? "" : String(v.comment),
            chapter: (v.chapter === undefined) ? "" : String(v.chapter),
            url: (v.url === undefined) ? "" : String(v.url),
            frameTarget: (v.frameTarget === undefined) ? "" : String(v.frameTarget),
            cuePointName: (v.cuePointName === undefined) ? "" : String(v.cuePointName),
            params: (v.params === undefined) ? "" : String(v.params),
            duration: (v.duration === undefined) ? 0 : v.duration
          });
        }
        return { count: out.length, markers: out };
      }
      if (op === "remove") {
        if (${args.index !== undefined ? "true" : "false"}) {
          prop.removeKey(${num(args.index ?? 1)});
        } else {
          prop.removeKey(prop.nearestKeyIndex(${num(args.time ?? 0)}));
        }
        return { removed: true, numMarkers: prop.numKeys };
      }
      throw new Error("不支持的标记操作: " + op);
    `),
      30000
    );
    return { result };
  },
});

tool({
  name: "ae_expression_control",
  title: "表达式控制",
  description:
    "添加表达式控制效果：slider 滑块、angle 角度、color 颜色、checkbox 复选框、point 点、point3d 3D 点、layer 图层。可同时设置初始值。",
  inputSchema: {
    type: "object",
    properties: {
      comp: COMP,
      layer: LAYER,
      type: { type: "string", enum: ["slider", "angle", "color", "checkbox", "point", "point3d", "layer"] },
      name: { type: "string", description: "控制效果名称。" },
      value: { description: "初始值：数字 / 布尔 / 颜色字符串 / 数组 / 图层名。" },
    },
    required: ["comp", "layer", "type"],
    additionalProperties: false,
  },
  timeoutMs: 30000,
  mutates: true,
  async run(args, ctx) {
    const map = {
      slider: "ADBE Slider Control",
      angle: "ADBE Angle Control",
      color: "ADBE Color Control",
      checkbox: "ADBE Checkbox Control",
      point: "ADBE Point Control",
      point3d: "ADBE Point3D Control",
      layer: "ADBE Layer Control",
    };
    const type = args.type;
    const valueCode =
      args.value === undefined
        ? ""
        : type === "layer"
        ? `var targetLayer = MCPX.layer(c, ${lit(args.value)}); e.property(1).setValue(targetLayer);`
        : `MCPX.setPropValue(e.property(1), ${lit(args.value)});`;
    const result = await ctx.call(
      wrap(`
      var c = MCPX.comp(${lit(args.comp)});
      var l = MCPX.layer(c, ${lit(args.layer)});
      var e = l.property("ADBE Effect Parade").addProperty(${lit(map[type])});
      if (${args.name ? `true` : `false`}) { e.name = ${lit(args.name ?? "")}; }
      ${valueCode}
      return {
        name: e.name,
        matchName: e.matchName,
        index: e.propertyIndex,
        value: MCPX.plain(e.property(1).value)
      };
    `),
      30000
    );
    return { result };
  },
});

tool({
  name: "ae_render_queue_op",
  title: "渲染队列",
  description:
    "查看/渲染/清空/移除渲染队列条目。list 返回每个条目的合成、状态、输出路径、模板、时间范围。",
  inputSchema: {
    type: "object",
    properties: {
      op: { type: "string", enum: ["list", "render", "clear", "remove"], description: "操作类型。" },
      index: { type: "integer", minimum: 1, description: "remove 时的队列序号。" },
    },
    required: ["op"],
    additionalProperties: false,
  },
  timeoutMs: 3600000,
  mutates: true,
  async run(args, ctx) {
    const result = await ctx.call(
      wrap(`
      var rq = app.project.renderQueue;
      var op = ${lit(args.op)};
      function itemInfo(item, idx) {
        var out = {
          index: idx,
          comp: "",
          status: "",
          output: "",
          template: "",
          timeSpanStart: 0,
          timeSpanDuration: 0
        };
        try { out.comp = item.comp.name; } catch (e1) {}
        try { out.status = String(item.status); } catch (e2) {}
        try { out.timeSpanStart = item.timeSpanStart; } catch (e3) {}
        try { out.timeSpanDuration = item.timeSpanDuration; } catch (e4) {}
        try {
          var om = item.outputModule(1);
          out.output = om.file ? om.file.fsName : "";
          out.template = String(om.template);
        } catch (e5) {}
        return out;
      }
      if (op === "list") {
        var out = [];
        var i;
        for (i = 1; i <= rq.numItems; i++) { out.push(itemInfo(rq.item(i), i)); }
        return { count: out.length, items: out };
      }
      if (op === "render") {
        rq.render();
        var after = [];
        var j;
        for (j = 1; j <= rq.numItems; j++) { after.push(itemInfo(rq.item(j), j)); }
        return { rendered: true, items: after };
      }
      if (op === "clear") {
        var removed = 0;
        while (rq.numItems > 0) { rq.item(1).remove(); removed++; }
        return { removed: removed, numItems: rq.numItems };
      }
      if (op === "remove") {
        var idx = ${num(args.index ?? 1)};
        if (idx < 1 || idx > rq.numItems) { throw new Error("队列序号越界: " + idx); }
        rq.item(idx).remove();
        return { removed: idx, numItems: rq.numItems };
      }
      throw new Error("不支持的队列操作: " + op);
    `),
      1800000
    );
    return { result };
  },
});

tool({
  name: "ae_footage_op",
  title: "素材 / 解释 / 代理",
  description:
    "查看素材信息、替换素材文件、设置解释规则（帧率、像素比、Alpha、场序、下拉、循环）、设置/启用代理。",
  inputSchema: {
    type: "object",
    properties: {
      op: { type: "string", enum: ["info", "replace", "proxy", "interpret"], description: "操作类型。" },
      item: { type: ["string", "number"], description: "素材名、素材 item id 或项目条目序号。" },
      path: { type: "string", description: "replace 时的新文件路径。" },
      proxyPath: { type: "string", description: "proxy 时的代理文件路径。" },
      useProxy: { type: "boolean", description: "是否启用代理。" },
      frameRate: { type: "number", minimum: 0.01 },
      pixelAspect: { type: "number", minimum: 0.01 },
      alphaMode: { type: "string", enum: ["ignore", "straight", "premultiplied"] },
      fieldSeparationType: { type: "string", enum: ["off", "upper", "lower"] },
      removePulldown: { type: "string", enum: ["off", "wssww", "wsww", "wwssw", "wwsww"] },
      loop: { type: "number", minimum: 0 },
    },
    required: ["op", "item"],
    additionalProperties: false,
  },
  timeoutMs: 120000,
  mutates: true,
  async run(args, ctx) {
    const lines = [];
    if (args.frameRate !== undefined) lines.push(`try { interp.frameRate = ${num(args.frameRate, 30)}; } catch (eFR) { warnings.push("帧率设置失败"); }`);
    if (args.pixelAspect !== undefined) lines.push(`try { interp.pixelAspect = ${num(args.pixelAspect, 1)}; } catch (ePA) { warnings.push("像素比设置失败"); }`);
    if (args.alphaMode !== undefined) {
      lines.push(`
        var amMap = { ignore: AlphaMode.IGNORE, straight: AlphaMode.STRAIGHT, premultiplied: AlphaMode.PREMULTIPLIED };
        try { interp.alphaMode = amMap[${lit(args.alphaMode)}]; } catch (eAM) { warnings.push("Alpha 模式设置失败"); }
      `);
    }
    if (args.fieldSeparationType !== undefined) {
      lines.push(`
        var fsMap = { off: FieldSeparationType.OFF, upper: FieldSeparationType.UPPER_FIELD_FIRST, lower: FieldSeparationType.LOWER_FIELD_FIRST };
        try { interp.fieldSeparationType = fsMap[${lit(args.fieldSeparationType)}]; } catch (eFS) { warnings.push("场序设置失败"); }
      `);
    }
    if (args.removePulldown !== undefined) {
      lines.push(`
        var pdMap = { off: PulldownPhase.OFF, wssww: PulldownPhase.WSSWW, wsww: PulldownPhase.WSWW, wwssw: PulldownPhase.WWSSW, wwsww: PulldownPhase.WWSWW };
        try { interp.removePulldown = pdMap[${lit(args.removePulldown)}]; } catch (ePD) { warnings.push("下拉设置失败"); }
      `);
    }
    if (args.loop !== undefined) lines.push(`try { interp.loop = ${num(args.loop, 1)}; } catch (eLoop) { warnings.push("循环设置失败"); }`);

    const result = await ctx.call(
      wrap(`
      var warnings = [];
      var item = null;
      var ref = ${lit(args.item)};
      if (typeof ref === "number") {
        if (ref >= 1 && ref <= app.project.numItems) {
          var candidate = app.project.item(ref);
          if (candidate instanceof FootageItem) { item = candidate; }
        }
      } else {
        var s = String(ref);
        var idMatch = s.match(/^id:(\\d+)$/);
        var i;
        for (i = 1; i <= app.project.numItems; i++) {
          var it = app.project.item(i);
          if (!(it instanceof FootageItem)) { continue; }
          if (idMatch && it.id === parseInt(idMatch[1], 10)) { item = it; break; }
          if (it.name === s) { item = it; break; }
        }
      }
      if (!item) { throw new Error("找不到素材: " + ref); }

      function info() {
        var o = {
          id: item.id,
          name: item.name,
          type: String(item.typeName),
          file: "",
          width: null,
          height: null,
          duration: null,
          frameRate: null,
          hasVideo: null,
          hasAudio: null,
          useProxy: null,
          proxySource: ""
        };
        try { o.file = item.file ? item.file.fsName : ""; } catch (e1) {}
        try { o.width = item.width; } catch (e2) {}
        try { o.height = item.height; } catch (e3) {}
        try { o.duration = item.duration; } catch (e4) {}
        try { o.frameRate = item.frameRate; } catch (e5) {}
        try { o.hasVideo = item.hasVideo; } catch (e6) {}
        try { o.hasAudio = item.hasAudio; } catch (e7) {}
        try { o.useProxy = item.useProxy; } catch (e8) {}
        try { o.proxySource = item.proxySource ? String(item.proxySource) : ""; } catch (e9) {}
        try {
          if (item.interpretFootage) {
            o.alphaMode = String(item.interpretFootage.alphaMode);
            o.fieldSeparationType = String(item.interpretFootage.fieldSeparationType);
            o.removePulldown = String(item.interpretFootage.removePulldown);
            o.loop = item.interpretFootage.loop;
            o.interpretFrameRate = item.interpretFootage.frameRate;
            o.interpretPixelAspect = item.interpretFootage.pixelAspect;
          }
        } catch (e10) {}
        return o;
      }

      var op = ${lit(args.op)};
      if (op === "info") { return info(); }
      if (op === "replace") {
        var f = new File(${lit(args.path ?? "")});
        if (!f.exists) { throw new Error("替换文件不存在: " + f.fsName); }
        item.replace(f);
        return { replaced: true, info: info() };
      }
      if (op === "proxy") {
        if (${args.proxyPath !== undefined ? "true" : "false"}) {
          var pf = new File(${lit(args.proxyPath ?? "")});
          if (!pf.exists) { throw new Error("代理文件不存在: " + pf.fsName); }
          item.setProxy(pf);
        }
        if (${args.useProxy !== undefined ? "true" : "false"}) { item.useProxy = ${args.useProxy ? "true" : "false"}; }
        return { info: info() };
      }
      if (op === "interpret") {
        var interp = item.interpretFootage;
        ${lines.join("\n        ")}
        return { info: info(), warnings: warnings };
      }
      throw new Error("不支持的素材操作: " + op);
    `),
      120000
    );
    return { result };
  },
});

tool({
  name: "ae_project_settings",
  title: "项目设置",
  description:
    "读取/修改工程级设置：色彩深度 bitsPerChannel（8/16/32）、表达式引擎 expressionEngine。",
  inputSchema: {
    type: "object",
    properties: {
      op: { type: "string", enum: ["get", "set"], description: "操作类型，默认 get。" },
      bitsPerChannel: { type: "integer", enum: [8, 16, 32] },
      expressionEngine: { type: "string", description: "表达式引擎，例如 extendscript / javascript-1.0。" },
    },
    additionalProperties: false,
  },
  timeoutMs: 120000,
  mutates: true,
  async run(args, ctx) {
    const result = await ctx.call(
      wrap(`
      var p = app.project;
      var warnings = [];
      if (${lit(args.op ?? "get")} === "set") {
        if (${args.bitsPerChannel !== undefined ? "true" : "false"}) {
          try { p.bitsPerChannel = ${num(args.bitsPerChannel ?? 8)}; } catch (eB) { warnings.push("色彩深度设置失败: " + eB.toString()); }
        }
        if (${args.expressionEngine !== undefined ? "true" : "false"}) {
          try { p.expressionEngine = ${lit(args.expressionEngine ?? "extendscript")}; } catch (eE) { warnings.push("表达式引擎设置失败: " + eE.toString()); }
        }
      }
      return {
        bitsPerChannel: p.bitsPerChannel,
        expressionEngine: String(p.expressionEngine),
        numItems: p.numItems,
        renderQueueItems: p.renderQueue.numItems,
        warnings: warnings
      };
    `),
      120000
    );
    return { result };
  },
});

tool({
  name: "ae_split_layer",
  title: "分割图层",
  description: "在指定时间把图层分割成两个图层，返回分割后的图层信息。",
  inputSchema: {
    type: "object",
    properties: {
      comp: COMP,
      layer: LAYER,
      time: { type: "number", minimum: 0, description: "分割时间（秒）。" },
    },
    required: ["comp", "layer", "time"],
    additionalProperties: false,
  },
  timeoutMs: 30000,
  mutates: true,
  async run(args, ctx) {
    const result = await ctx.call(
      wrap(`
      var c = MCPX.comp(${lit(args.comp)});
      var l = MCPX.layer(c, ${lit(args.layer)});
      var parts = l.splitLayer(${num(args.time)});
      var out = [];
      var i;
      if (parts) {
        for (i = 0; i < parts.length; i++) { out.push(MCPX.layerSummary(parts[i])); }
      }
      return { split: true, time: ${num(args.time)}, layers: out, numLayers: c.numLayers };
    `),
      30000
    );
    return { result };
  },
});

tool({
  name: "ae_keyframe_ease",
  title: "关键帧缓动",
  description:
    "设置某个关键帧的插值类型和入/出时间缓动（速度、影响度）。keyIndex 从 1 开始。",
  inputSchema: {
    type: "object",
    properties: {
      comp: COMP,
      layer: LAYER,
      property: { type: "string", description: "属性路径或别名。" },
      keyIndex: { type: "integer", minimum: 1, description: "关键帧序号（从 1 开始）。" },
      interpolation: { type: "string", enum: ["linear", "ease", "hold"], description: "插值类型。" },
      inSpeed: { type: "number", description: "入缓动速度，默认 0。" },
      inInfluence: { type: "number", minimum: 0.1, maximum: 100, description: "入缓动影响度，默认 33。" },
      outSpeed: { type: "number", description: "出缓动速度，默认 0。" },
      outInfluence: { type: "number", minimum: 0.1, maximum: 100, description: "出缓动影响度，默认 33。" },
    },
    required: ["comp", "layer", "property", "keyIndex"],
    additionalProperties: false,
  },
  timeoutMs: 30000,
  mutates: true,
  async run(args, ctx) {
    const inSpeed = args.inSpeed ?? 0;
    const inInf = args.inInfluence ?? 33;
    const outSpeed = args.outSpeed ?? 0;
    const outInf = args.outInfluence ?? 33;
    const result = await ctx.call(
      wrap(`
      var c = MCPX.comp(${lit(args.comp)});
      var l = MCPX.layer(c, ${lit(args.layer)});
      var p = MCPX.prop(l, ${lit(args.property)});
      var idx = ${num(args.keyIndex, 1)};
      if (idx < 1 || idx > p.numKeys) { throw new Error("关键帧序号越界: " + idx); }
      ${
        args.interpolation
          ? `
        var itMap = {
          linear: KeyframeInterpolationType.LINEAR,
          ease: KeyframeInterpolationType.BEZIER,
          hold: KeyframeInterpolationType.HOLD
        };
        var it = itMap[${lit(args.interpolation)}];
        p.setInterpolationTypeAtKey(idx, it, it);
      `
          : ""
      }
      var dims = 1;
      try {
        dims = p.isSpatial ? 1 : ((p.value instanceof Array) ? p.value.length : 1);
      } catch (eDim) { dims = 1; }
      var inArr = [];
      var outArr = [];
      var d;
      for (d = 0; d < dims; d++) { inArr.push(new KeyframeEase(${num(inSpeed)}, ${num(
        inInf
      )})); }
      for (d = 0; d < dims; d++) { outArr.push(new KeyframeEase(${num(outSpeed)}, ${num(
        outInf
      )})); }
      p.setTemporalEaseAtKey(idx, inArr, outArr);
      return {
        keyIndex: idx,
        keyTime: p.keyTime(idx),
        dimensions: dims,
        inEase: ${num(inSpeed)} + "/" + ${num(inInf)},
        outEase: ${num(outSpeed)} + "/" + ${num(outInf)}
      };
    `),
      30000
    );
    return { result };
  },
});

tool({
  name: "ae_apply_effect_preset",
  title: "应用效果预设",
  description: "把 .ffx 效果预设应用到图层，或把图层当前效果保存为 .ffx。",
  inputSchema: {
    type: "object",
    properties: {
      comp: COMP,
      layer: LAYER,
      op: { type: "string", enum: ["apply", "save"], description: "apply 应用；save 保存。" },
      path: { type: "string", description: ".ffx 文件绝对路径。" },
    },
    required: ["comp", "layer", "op", "path"],
    additionalProperties: false,
  },
  timeoutMs: 60000,
  mutates: true,
  async run(args, ctx) {
    const result = await ctx.call(
      wrap(`
      var c = MCPX.comp(${lit(args.comp)});
      var l = MCPX.layer(c, ${lit(args.layer)});
      var f = new File(${lit(args.path)});
      var op = ${lit(args.op)};
      var parade = l.property("ADBE Effect Parade");
      if (op === "apply") {
        if (!f.exists) { throw new Error("预设文件不存在: " + f.fsName); }
        if (typeof l.applyPreset !== "function") { throw new Error("当前 AE 版本不支持 Layer.applyPreset，请用 ae_run_script"); }
        l.applyPreset(f);
        return { applied: true, path: f.fsName, numEffects: parade.numProperties };
      }
      if (op === "save") {
        if (typeof l.savePreset !== "function") { throw new Error("当前 AE 版本不支持 Layer.savePreset，请用 ae_run_script"); }
        MCPX.ensureFolder(f.parent);
        l.savePreset(f);
        return { saved: true, path: f.fsName, numEffects: parade.numProperties };
      }
      throw new Error("不支持的预设操作: " + op);
    `),
      60000
    );
    return { result };
  },
});

tool({
  name: "ae_text_animator",
  title: "文字动画器",
  description:
    "给文字层添加/列出/删除文字动画器：位置、缩放、旋转、透明度、填充色、字距，以及范围选择器的起止/偏移。",
  inputSchema: {
    type: "object",
    properties: {
      comp: COMP,
      layer: LAYER,
      op: { type: "string", enum: ["add", "list", "remove"], description: "操作类型。" },
      name: { type: "string", description: "动画器名称。" },
      position: { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3, description: "位置偏移 [x,y,z]。" },
      scale: { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3, description: "缩放百分比 [x,y,z]。" },
      rotation: { type: "number", description: "旋转角度。" },
      opacity: { type: "number", minimum: 0, maximum: 100 },
      fillColor: COLOR,
      tracking: { type: "number" },
      selectorStart: { type: "number", minimum: 0, maximum: 100 },
      selectorEnd: { type: "number", minimum: 0, maximum: 100 },
      selectorOffset: { type: "number", minimum: -100, maximum: 100 },
      index: { type: "integer", minimum: 1, description: "remove 时的动画器序号。" },
    },
    required: ["comp", "layer", "op"],
    additionalProperties: false,
  },
  timeoutMs: 60000,
  mutates: true,
  async run(args, ctx) {
    const propLines = [];
    if (args.position !== undefined) {
      propLines.push(`props.addProperty("ADBE Text Position 3D").setValue(${lit(args.position)});`);
    }
    if (args.scale !== undefined) {
      propLines.push(`props.addProperty("ADBE Text Scale 3D").setValue(${lit(args.scale)});`);
    }
    if (args.rotation !== undefined) {
      propLines.push(`props.addProperty("ADBE Text Rotation").setValue(${num(args.rotation)});`);
    }
    if (args.opacity !== undefined) {
      propLines.push(`props.addProperty("ADBE Text Opacity").setValue(${num(args.opacity)});`);
    }
    if (args.fillColor !== undefined) {
      propLines.push(`props.addProperty("ADBE Text Fill Color").setValue(MCPX.rgb(${lit(args.fillColor)}));`);
    }
    if (args.tracking !== undefined) {
      propLines.push(`props.addProperty("ADBE Text Tracking Amount").setValue(${num(args.tracking)});`);
    }
    const selectorLines = [];
    if (args.selectorStart !== undefined) selectorLines.push(`sel.property("ADBE Text Percent Start").setValue(${num(args.selectorStart)});`);
    if (args.selectorEnd !== undefined) selectorLines.push(`sel.property("ADBE Text Percent End").setValue(${num(args.selectorEnd)});`);
    if (args.selectorOffset !== undefined) selectorLines.push(`sel.property("ADBE Text Percent Offset").setValue(${num(args.selectorOffset)});`);

    const result = await ctx.call(
      wrap(`
      var c = MCPX.comp(${lit(args.comp)});
      var l = MCPX.layer(c, ${lit(args.layer)});
      var textProps = l.property("ADBE Text Properties");
      var animators = textProps.property("ADBE Text Animators");
      var op = ${lit(args.op)};

      if (op === "list") {
        var out = [];
        var i;
        for (i = 1; i <= animators.numProperties; i++) {
          var a = animators.property(i);
          out.push({
            index: i,
            name: a.name,
            numProperties: a.property("ADBE Text Animator Properties").numProperties,
            numSelectors: a.property("ADBE Text Selectors").numProperties
          });
        }
        return { count: out.length, animators: out };
      }

      if (op === "remove") {
        var idx = ${num(args.index ?? 1)};
        var target = null;
        if (${args.name ? `true` : `false`}) {
          var i2;
          for (i2 = 1; i2 <= animators.numProperties; i2++) {
            if (animators.property(i2).name === ${lit(args.name ?? "")}) { target = animators.property(i2); break; }
          }
        } else if (idx >= 1 && idx <= animators.numProperties) {
          target = animators.property(idx);
        }
        if (!target) { throw new Error("找不到文字动画器"); }
        var removedName = target.name;
        target.remove();
        return { removed: removedName, remaining: animators.numProperties };
      }

      var animator = animators.addProperty("ADBE Text Animator");
      if (${args.name ? `true` : `false`}) { animator.name = ${lit(args.name ?? "")}; }
      var props = animator.property("ADBE Text Animator Properties");
      ${propLines.join("\n      ")}
      var selectors = animator.property("ADBE Text Selectors");
      var sel = selectors.addProperty("ADBE Text Selector");
      ${selectorLines.join("\n      ")}
      return {
        name: animator.name,
        numProperties: props.numProperties,
        numSelectors: selectors.numProperties,
        index: animator.propertyIndex
      };
    `),
      60000
    );
    return { result };
  },
});

export const TOOLS = tools;

export function getTool(name) {
  return tools.find((t) => t.name === name);
}
