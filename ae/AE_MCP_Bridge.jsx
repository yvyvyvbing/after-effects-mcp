/*
 * AE MCP Bridge v1.1.0
 * ---------------------------------------------------------------
 * 在 After Effects 内运行的 ScriptUI 面板。
 * 通过文件信箱与 ae-mcp 服务通信（不使用网络，稳定且不会被
 * ExtendScript Socket.read 的阻塞卡死）：
 *
 *   %APPDATA%\AE-MCP\ipc\
 *     server.json      MCP 服务心跳
 *     panel.json       AE 面板心跳
 *     cmd-*.json       服务下发的命令
 *     res-*.json       面板执行后的回包
 *
 * 安装：复制到 <AE>/Support Files/Scripts/ScriptUI Panels/
 * 使用：AE 菜单「窗口」底部打开 AE MCP Bridge。
 *
 * 必须开启：编辑 > 首选项 > 脚本与表达式 >
 *           “允许脚本写入文件和访问网络”
 * ---------------------------------------------------------------
 */

(function (thisObj) {
    var global = this;
    var root = global;
    try {
        if (typeof $ !== "undefined" && $.global) { root = $.global; }
    } catch (eRoot) {}
    var VERSION = "1.1.0";

    /* ============================================================
     * 1. JSON（ExtendScript 是 ES3，没有原生 JSON）
     * ============================================================ */

    function jsonEscape(s) {
        var out = "";
        var i;
        var c;
        var code;
        var h;
        for (i = 0; i < s.length; i++) {
            c = s.charAt(i);
            code = s.charCodeAt(i);
            if (c === '"') { out += '\\"'; }
            else if (c === "\\") { out += "\\\\"; }
            else if (c === "\n") { out += "\\n"; }
            else if (c === "\r") { out += "\\r"; }
            else if (c === "\t") { out += "\\t"; }
            else if (c === "\b") { out += "\\b"; }
            else if (c === "\f") { out += "\\f"; }
            else if (code < 32) {
                h = code.toString(16);
                while (h.length < 4) { h = "0" + h; }
                out += "\\u" + h;
            } else {
                out += c;
            }
        }
        return out;
    }

    function stringifyValue(v, depth, seen) {
        if (v === null || v === undefined) { return "null"; }
        var t = typeof v;
        if (t === "number") { return isFinite(v) ? String(v) : "null"; }
        if (t === "boolean") { return v ? "true" : "false"; }
        if (t === "string") { return '"' + jsonEscape(v) + '"'; }
        if (t === "function") { return "null"; }
        if (t !== "object") { return "null"; }

        try { if (v instanceof File) { return '"' + jsonEscape(v.fsName) + '"'; } } catch (eF) {}
        try { if (v instanceof Folder) { return '"' + jsonEscape(v.fsName) + '"'; } } catch (eD) {}

        if (depth > 8) { return '"[max-depth]"'; }

        var s;
        for (s = 0; s < seen.length; s++) {
            if (seen[s] === v) { return '"[circular]"'; }
        }
        seen.push(v);

        var out;
        var i;
        var n;
        var val;
        if (v instanceof Array) {
            var parts = [];
            n = v.length > 500 ? 500 : v.length;
            for (i = 0; i < n; i++) {
                parts.push(stringifyValue(v[i], depth + 1, seen));
            }
            out = "[" + parts.join(",") + "]";
        } else {
            var kv = [];
            var count = 0;
            var k;
            for (k in v) {
                if (count >= 200) { break; }
                try { if (!v.hasOwnProperty(k)) { continue; } } catch (eOwn) {}
                count++;
                try { val = v[k]; } catch (eGet) { continue; }
                kv.push('"' + jsonEscape(String(k)) + '":' + stringifyValue(val, depth + 1, seen));
            }
            out = "{" + kv.join(",") + "}";
        }
        seen.pop();
        return out;
    }

    function jsonParse(text) {
        var at = 0;
        var len = text.length;

        function fail(msg) { throw new Error("JSON " + msg + " @" + at); }
        function skip() {
            while (at < len) {
                var c = text.charAt(at);
                if (c === " " || c === "\t" || c === "\n" || c === "\r") { at++; }
                else { break; }
            }
        }
        function parseString() {
            var out = "";
            at++;
            while (at < len) {
                var c = text.charAt(at);
                at++;
                if (c === '"') { return out; }
                if (c === "\\") {
                    var e = text.charAt(at);
                    at++;
                    if (e === '"') { out += '"'; }
                    else if (e === "\\") { out += "\\"; }
                    else if (e === "/") { out += "/"; }
                    else if (e === "b") { out += "\b"; }
                    else if (e === "f") { out += "\f"; }
                    else if (e === "n") { out += "\n"; }
                    else if (e === "r") { out += "\r"; }
                    else if (e === "t") { out += "\t"; }
                    else if (e === "u") {
                        var hex = text.substr(at, 4);
                        at += 4;
                        out += String.fromCharCode(parseInt(hex, 16));
                    } else { fail("bad escape"); }
                } else {
                    out += c;
                }
            }
            fail("unterminated string");
        }
        function parseNumber() {
            var start = at;
            while (at < len && "-+.eE0123456789".indexOf(text.charAt(at)) >= 0) { at++; }
            var n = Number(text.substring(start, at));
            if (isNaN(n)) { fail("bad number"); }
            return n;
        }
        function parseObject() {
            var obj = {};
            at++;
            skip();
            if (text.charAt(at) === "}") { at++; return obj; }
            while (true) {
                skip();
                var key = parseString();
                skip();
                if (text.charAt(at) !== ":") { fail("expected :"); }
                at++;
                obj[key] = parseValue();
                skip();
                var c = text.charAt(at);
                if (c === ",") { at++; continue; }
                if (c === "}") { at++; return obj; }
                fail("expected , or }");
            }
        }
        function parseArray() {
            var arr = [];
            at++;
            skip();
            if (text.charAt(at) === "]") { at++; return arr; }
            while (true) {
                arr.push(parseValue());
                skip();
                var c = text.charAt(at);
                if (c === ",") { at++; continue; }
                if (c === "]") { at++; return arr; }
                fail("expected , or ]");
            }
        }
        function parseValue() {
            skip();
            if (at >= len) { fail("unexpected end"); }
            var c = text.charAt(at);
            if (c === "{") { return parseObject(); }
            if (c === "[") { return parseArray(); }
            if (c === '"') { return parseString(); }
            if (c === "-" || (c >= "0" && c <= "9")) { return parseNumber(); }
            if (text.substr(at, 4) === "true") { at += 4; return true; }
            if (text.substr(at, 5) === "false") { at += 5; return false; }
            if (text.substr(at, 4) === "null") { at += 4; return null; }
            fail("unexpected char " + c);
        }

        var result = parseValue();
        skip();
        if (at < len) { fail("trailing characters"); }
        return result;
    }

    /* ============================================================
     * 2. MCPX：给 AI 生成的脚本使用的辅助库
     * ============================================================ */

    var MCPX = {};
    MCPX.version = VERSION;

    MCPX.hex = function (arr) {
        if (!arr || arr.length < 3) { return "#000000"; }
        var s = "#";
        var i;
        var v;
        var h;
        for (i = 0; i < 3; i++) {
            v = Math.round(arr[i] * 255);
            if (v < 0) { v = 0; }
            if (v > 255) { v = 255; }
            h = v.toString(16);
            if (h.length < 2) { h = "0" + h; }
            s += h;
        }
        return s;
    };

    MCPX.rgb = function (value) {
        if (value instanceof Array) { return value; }
        var s = String(value === undefined || value === null ? "#000000" : value);
        s = s.replace(/^\s*#/, "");
        if (s.length === 3) {
            s = s.charAt(0) + s.charAt(0) + s.charAt(1) + s.charAt(1) + s.charAt(2) + s.charAt(2);
        }
        if (s.length !== 6) { return [0, 0, 0]; }
        return [
            parseInt(s.substr(0, 2), 16) / 255,
            parseInt(s.substr(2, 2), 16) / 255,
            parseInt(s.substr(4, 2), 16) / 255
        ];
    };

    MCPX.plain = function (v) {
        if (v === null || v === undefined) { return null; }
        if (v instanceof Array) { return v; }
        var t = typeof v;
        if (t === "number" || t === "string" || t === "boolean") { return v; }
        try { return String(v); } catch (e) { return null; }
    };

    MCPX.value = function (prop) {
        try { return MCPX.plain(prop.value); } catch (e) { return null; }
    };

    MCPX.describe = function (v) {
        if (v === null || v === undefined) { return null; }
        if (v instanceof Array) { return MCPX.plain(v); }
        var t = typeof v;
        if (t !== "object") { return MCPX.plain(v); }
        try {
            if (v instanceof CompItem) {
                return {
                    __type: "CompItem",
                    id: v.id,
                    name: v.name,
                    width: v.width,
                    height: v.height,
                    duration: v.duration,
                    frameRate: v.frameRate
                };
            }
        } catch (e1) {}
        try {
            if (v instanceof FootageItem) {
                return {
                    __type: "FootageItem",
                    id: v.id,
                    name: v.name,
                    file: (v.file ? v.file.fsName : ""),
                    width: MCPX.safe(function () { return v.width; }, null),
                    height: MCPX.safe(function () { return v.height; }, null),
                    duration: MCPX.safe(function () { return v.duration; }, null),
                    frameRate: MCPX.safe(function () { return v.frameRate; }, null)
                };
            }
        } catch (e2) {}
        try {
            if (v instanceof FolderItem) {
                return { __type: "FolderItem", id: v.id, name: v.name, numItems: v.numItems };
            }
        } catch (e3) {}
        try {
            if (v instanceof Item) {
                return { __type: String(v.typeName), id: v.id, name: v.name };
            }
        } catch (e4) {}
        try {
            if (v instanceof Layer) {
                return MCPX.layerSummary(v);
            }
        } catch (e5) {}
        try {
            if (v instanceof MaskPropertyGroup) {
                return {
                    __type: "MaskPropertyGroup",
                    name: v.name,
                    matchName: v.matchName,
                    mode: MCPX.plain(v.maskMode)
                };
            }
        } catch (e6) {}
        try {
            if (v instanceof PropertyGroup) {
                return {
                    __type: "PropertyGroup",
                    name: v.name,
                    matchName: v.matchName,
                    numProperties: v.numProperties
                };
            }
        } catch (e7) {}
        try {
            if (v instanceof Property) {
                return {
                    __type: "Property",
                    name: v.name,
                    matchName: v.matchName,
                    value: MCPX.value(v),
                    numKeys: MCPX.safe(function () { return v.numKeys; }, 0)
                };
            }
        } catch (e8) {}
        try {
            if (v.propertyIndex !== undefined && v.matchName !== undefined && v.enabled !== undefined) {
                return {
                    __type: "Effect",
                    name: v.name,
                    matchName: v.matchName,
                    index: v.propertyIndex,
                    enabled: v.enabled,
                    numProperties: MCPX.safe(function () { return v.numProperties; }, 0)
                };
            }
        } catch (e9) {}
        try {
            if (v instanceof File) { return v.fsName; }
        } catch (e10) {}
        try {
            if (v instanceof Folder) { return v.fsName; }
        } catch (e11) {}
        return MCPX.plain(v);
    };

    MCPX.safe = function (fn, fallback) {
        try {
            var v = fn();
            return (v === undefined) ? fallback : v;
        } catch (e) {
            return fallback;
        }
    };

    MCPX.findComp = function (ref) {
        var p = app.project;
        var i;
        var it;
        if (ref === null || ref === undefined || ref === "" || ref === "active") {
            if (p.activeItem instanceof CompItem) { return p.activeItem; }
            var only = null;
            var count = 0;
            for (i = 1; i <= p.numItems; i++) {
                it = p.item(i);
                if (it instanceof CompItem) {
                    count++;
                    only = it;
                }
            }
            return (count === 1) ? only : null;
        }
        if (typeof ref === "number") {
            var nth = 0;
            for (i = 1; i <= p.numItems; i++) {
                it = p.item(i);
                if (it instanceof CompItem) {
                    nth++;
                    if (nth === ref) { return it; }
                }
            }
            return null;
        }
        var s = String(ref);
        if (s.indexOf("id:") === 0) {
            var id = parseInt(s.substr(3), 10);
            for (i = 1; i <= p.numItems; i++) {
                it = p.item(i);
                if (it instanceof CompItem && it.id === id) { return it; }
            }
            return null;
        }
        for (i = 1; i <= p.numItems; i++) {
            it = p.item(i);
            if (it instanceof CompItem && it.name === s) { return it; }
        }
        var low = s.toLowerCase();
        for (i = 1; i <= p.numItems; i++) {
            it = p.item(i);
            if (it instanceof CompItem && String(it.name).toLowerCase() === low) { return it; }
        }
        return null;
    };

    MCPX.comp = function (ref) {
        var c = MCPX.findComp(ref);
        if (!c) {
            throw new Error("找不到合成: " + (ref === null || ref === undefined ? "(当前活动合成)" : ref));
        }
        return c;
    };

    MCPX.findLayer = function (comp, ref) {
        if (!comp) { return null; }
        var i;
        var l;
        if (ref === null || ref === undefined || ref === "" || ref === "active") {
            try {
                if (comp.selectedLayers && comp.selectedLayers.length > 0) {
                    return comp.selectedLayers[0];
                }
            } catch (eSel) {}
            return comp.numLayers > 0 ? comp.layer(1) : null;
        }
        if (typeof ref === "number") {
            return (ref >= 1 && ref <= comp.numLayers) ? comp.layer(ref) : null;
        }
        var s = String(ref);
        if (s.indexOf("id:") === 0) {
            var id = parseInt(s.substr(3), 10);
            for (i = 1; i <= comp.numLayers; i++) {
                l = comp.layer(i);
                if (l.id === id) { return l; }
            }
            return null;
        }
        for (i = 1; i <= comp.numLayers; i++) {
            l = comp.layer(i);
            if (l.name === s) { return l; }
        }
        var low = s.toLowerCase();
        for (i = 1; i <= comp.numLayers; i++) {
            l = comp.layer(i);
            if (String(l.name).toLowerCase() === low) { return l; }
        }
        return null;
    };

    MCPX.layer = function (comp, ref) {
        var l = MCPX.findLayer(comp, ref);
        if (!l) { throw new Error("找不到图层: " + ref); }
        return l;
    };

    MCPX.deepFind = function (group, token, depth) {
        if (!group || depth > 6) { return null; }
        var n = 0;
        try { n = group.numProperties; } catch (e0) { return null; }
        var i;
        var p;
        for (i = 1; i <= n; i++) {
            p = group.property(i);
            if (p && (p.matchName === token || p.name === token)) { return p; }
        }
        for (i = 1; i <= n; i++) {
            p = group.property(i);
            var np = 0;
            try { np = p.numProperties; } catch (e1) { np = 0; }
            if (np > 0) {
                var found = MCPX.deepFind(p, token, depth + 1);
                if (found) { return found; }
            }
        }
        return null;
    };

    MCPX.ALIASES = {
        "position": "ADBE Transform Group/ADBE Position",
        "锚点": "ADBE Transform Group/ADBE Anchor Point",
        "anchor": "ADBE Transform Group/ADBE Anchor Point",
        "anchorpoint": "ADBE Transform Group/ADBE Anchor Point",
        "scale": "ADBE Transform Group/ADBE Scale",
        "缩放": "ADBE Transform Group/ADBE Scale",
        "rotation": "ADBE Transform Group/ADBE Rotate Z",
        "旋转": "ADBE Transform Group/ADBE Rotate Z",
        "opacity": "ADBE Transform Group/ADBE Opacity",
        "不透明度": "ADBE Transform Group/ADBE Opacity",
        "orientation": "ADBE Transform Group/ADBE Orientation",
        "位置": "ADBE Transform Group/ADBE Position"
    };

    MCPX.prop = function (layer, path) {
        if (!layer) { throw new Error("图层为空"); }
        var str = String(path);
        if (str.indexOf("/") < 0) {
            var alias = MCPX.ALIASES[str.toLowerCase()];
            if (alias) { str = alias; }
        }
        var tokens = str.split("/");
        var current = layer;
        var i;
        for (i = 0; i < tokens.length; i++) {
            var token = tokens[i];
            var next = null;
            try { next = current.property(token); } catch (e1) { next = null; }
            if (!next) { next = MCPX.deepFind(current, token, 0); }
            if (!next) {
                throw new Error("找不到属性: " + path + "（在 " + token + " 处失败）");
            }
            current = next;
        }
        return current;
    };

    MCPX.setPropValue = function (prop, value, time) {
        var pvt = -1;
        try { pvt = prop.propertyValueType; } catch (e) {}
        var v = value;
        if (typeof value === "string") {
            var isColor = false;
            try { isColor = (pvt === PropertyValueType.COLOR); } catch (e2) {}
            if (isColor || value.charAt(0) === "#") { v = MCPX.rgb(value); }
        }
        if (time === undefined || time === null) {
            prop.setValue(v);
        } else {
            prop.setValueAtTime(time, v);
        }
    };

    MCPX.setEffectParams = function (effect, params, warnings) {
        var key;
        for (key in params) {
            if (!params.hasOwnProperty(key)) { continue; }
            var p = null;
            try { p = effect.property(key); } catch (e1) { p = null; }
            if (!p) { p = MCPX.deepFind(effect, key, 0); }
            if (!p) {
                warnings.push("找不到效果参数: " + key);
                continue;
            }
            try {
                MCPX.setPropValue(p, params[key]);
            } catch (e2) {
                warnings.push("设置参数 " + key + " 失败: " + e2.toString());
            }
        }
    };

    MCPX.effectParams = function (effect) {
        var out = [];
        var n = 0;
        try { n = effect.numProperties; } catch (e) { return out; }
        var i;
        for (i = 1; i <= n && i <= 40; i++) {
            var p = effect.property(i);
            if (!p) { continue; }
            var item = { index: i, name: p.name, matchName: p.matchName };
            try { item.value = MCPX.plain(p.value); } catch (e2) { item.value = null; }
            out.push(item);
        }
        return out;
    };

    MCPX.findEffect = function (parade, ref) {
        if (!parade) { return null; }
        var i;
        if (typeof ref === "number") {
            return (ref >= 1 && ref <= parade.numProperties) ? parade.property(ref) : null;
        }
        var s = String(ref);
        if (s.charAt(0) === "#") {
            var idx = parseInt(s.substr(1), 10);
            return (idx >= 1 && idx <= parade.numProperties) ? parade.property(idx) : null;
        }
        for (i = 1; i <= parade.numProperties; i++) {
            var e = parade.property(i);
            if (e.name === s || e.matchName === s) { return e; }
        }
        return null;
    };

    MCPX.layerType = function (l) {
        try { if (l instanceof TextLayer) { return "text"; } } catch (e1) {}
        try { if (l instanceof ShapeLayer) { return "shape"; } } catch (e2) {}
        try { if (l instanceof CameraLayer) { return "camera"; } } catch (e3) {}
        try { if (l instanceof LightLayer) { return "light"; } } catch (e4) {}
        try {
            if (l instanceof AVLayer) {
                if (l.adjustmentLayer) { return "adjustment"; }
                if (l.nullLayer) { return "null"; }
                if (l.source && l.source.mainSource) { return "footage"; }
            }
        } catch (e5) {}
        return "unknown";
    };

    MCPX.layerSummary = function (l) {
        var o = {
            index: l.index,
            name: l.name,
            type: MCPX.layerType(l)
        };
        try { o.enabled = l.enabled; } catch (e0) {}
        try { o.solo = l.solo; } catch (e1) {}
        try { o.locked = l.locked; } catch (e2) {}
        try { o.inPoint = l.inPoint; o.outPoint = l.outPoint; o.startTime = l.startTime; } catch (e3) {}
        try { o.parent = l.parent ? l.parent.name : null; } catch (e4) {}
        try { o.threeD = !!l.threeDLayer; } catch (e5) {}
        try { o.source = l.source ? l.source.name : null; } catch (e6) {}
        try {
            var tg = l.property("ADBE Transform Group");
            o.position = MCPX.value(tg.property("ADBE Position"));
            o.scale = MCPX.value(tg.property("ADBE Scale"));
            o.rotation = MCPX.value(tg.property("ADBE Rotate Z"));
            o.opacity = MCPX.value(tg.property("ADBE Opacity"));
        } catch (e7) {}
        try { o.numEffects = l.property("ADBE Effect Parade").numProperties; } catch (e8) {}
        try {
            if (l instanceof TextLayer) {
                o.text = String(l.property("ADBE Text Properties").property("ADBE Text Document").value.text);
            }
        } catch (e9) {}
        return o;
    };

    MCPX.layerDetail = function (l) {
        var o = MCPX.layerSummary(l);
        o.effects = [];
        try {
            var parade = l.property("ADBE Effect Parade");
            var i;
            for (i = 1; i <= parade.numProperties; i++) {
                var e = parade.property(i);
                o.effects.push({
                    index: i,
                    name: e.name,
                    matchName: e.matchName,
                    enabled: e.enabled,
                    params: MCPX.effectParams(e)
                });
            }
        } catch (eEff) {}
        return o;
    };

    MCPX.importOrReuse = function (file) {
        var target = file.fsName;
        var i;
        for (i = 1; i <= app.project.numItems; i++) {
            var it = app.project.item(i);
            try {
                if (it instanceof FootageItem && it.mainSource && it.mainSource.file &&
                    it.mainSource.file.fsName === target) {
                    return it;
                }
            } catch (e) {}
        }
        return app.project.importFile(new ImportOptions(file));
    };

    MCPX.ensureFolder = function (folder) {
        if (folder && !folder.exists) { folder.create(); }
    };

    /* ---------- 通用 API 桥：让任意 AE 对象方法/属性都可被调用 ---------- */

    MCPX.makeShape = function (spec) {
        var vertices = [];
        var inTangents = [];
        var outTangents = [];
        var i;
        var pts = (spec && spec.vertices) ? spec.vertices : [];
        for (i = 0; i < pts.length; i++) {
            var p = pts[i];
            vertices.push((p instanceof Array) ? [p[0], p[1]] : [p.x, p.y]);
        }
        var ins = (spec && spec.inTangents) ? spec.inTangents : [];
        var outs = (spec && spec.outTangents) ? spec.outTangents : [];
        for (i = 0; i < vertices.length; i++) {
            var pin = ins[i];
            var pout = outs[i];
            inTangents.push(pin ? ((pin instanceof Array) ? [pin[0], pin[1]] : [pin.x, pin.y]) : [0, 0]);
            outTangents.push(pout ? ((pout instanceof Array) ? [pout[0], pout[1]] : [pout.x, pout.y]) : [0, 0]);
        }
        var shape = new Shape();
        shape.vertices = vertices;
        shape.inTangents = inTangents;
        shape.outTangents = outTangents;
        shape.closed = (spec && spec.closed === false) ? false : true;
        return shape;
    };

    MCPX.decodeArg = function (value) {
        if (value === null || value === undefined) { return value; }
        if (value instanceof Array) {
            var arr = [];
            var i;
            for (i = 0; i < value.length; i++) { arr.push(MCPX.decodeArg(value[i])); }
            return arr;
        }
        if (typeof value !== "object") { return value; }
        if (value.$file !== undefined) { return new File(String(value.$file)); }
        if (value.$folder !== undefined) { return new Folder(String(value.$folder)); }
        if (value.$color !== undefined) { return MCPX.rgb(String(value.$color)); }
        if (value.$shape !== undefined) { return MCPX.makeShape(value.$shape); }
        if (value.$marker !== undefined) {
            var m = value.$marker;
            return new MarkerValue(
                m.comment || "", m.chapter || "", m.url || "",
                m.frameTarget || "", m.cuePointName || "", m.params || ""
            );
        }
        if (value.$keyframeEase !== undefined) {
            var ke = value.$keyframeEase;
            return new KeyframeEase(Number(ke.speed || 0), Number(ke.influence || 33));
        }
        var out = {};
        var k;
        for (k in value) {
            if (!value.hasOwnProperty(k)) { continue; }
            out[k] = MCPX.decodeArg(value[k]);
        }
        return out;
    };

    MCPX.decodeArgs = function (arr) {
        var out = [];
        if (!arr) { return out; }
        var i;
        for (i = 0; i < arr.length; i++) { out.push(MCPX.decodeArg(arr[i])); }
        return out;
    };

    MCPX.apiCall = function (obj, method, args) {
        if (!obj) { throw new Error("目标对象为空"); }
        var fn = obj[method];
        if (typeof fn !== "function") { throw new Error("对象没有可调用的方法: " + method); }
        var decoded = MCPX.decodeArgs(args);
        try {
            return MCPX.describe(fn.apply(obj, decoded));
        } catch (eApply) {
            switch (decoded.length) {
                case 0: return MCPX.describe(fn.call(obj));
                case 1: return MCPX.describe(fn.call(obj, decoded[0]));
                case 2: return MCPX.describe(fn.call(obj, decoded[0], decoded[1]));
                case 3: return MCPX.describe(fn.call(obj, decoded[0], decoded[1], decoded[2]));
                case 4: return MCPX.describe(fn.call(obj, decoded[0], decoded[1], decoded[2], decoded[3]));
                case 5: return MCPX.describe(fn.call(obj, decoded[0], decoded[1], decoded[2], decoded[3], decoded[4]));
                case 6: return MCPX.describe(fn.call(obj, decoded[0], decoded[1], decoded[2], decoded[3], decoded[4], decoded[5]));
                default: throw eApply;
            }
        }
    };

    MCPX.apiGet = function (obj, prop) {
        if (!obj) { throw new Error("目标对象为空"); }
        var v = obj[prop];
        return {
            value: (typeof v === "function") ? "[function]" : MCPX.describe(v),
            type: typeof v
        };
    };

    MCPX.apiSet = function (obj, prop, value) {
        if (!obj) { throw new Error("目标对象为空"); }
        obj[prop] = MCPX.decodeArg(value);
        return { value: MCPX.describe(obj[prop]) };
    };

    MCPX.apiInspect = function (obj) {
        if (!obj) { throw new Error("目标对象为空"); }
        var out = [];
        var count = 0;
        var k;
        for (k in obj) {
            if (count >= 200) { break; }
            count++;
            var item = { name: String(k), type: "unknown" };
            try {
                var v = obj[k];
                item.type = typeof v;
                if (typeof v !== "function") { item.value = MCPX.describe(v); }
            } catch (e) {}
            out.push(item);
        }
        return out;
    };

    MCPX.stringify = function (value) {
        return stringifyValue(value, 0, []);
    };

    MCPX.jsonParse = jsonParse;

    /* ============================================================
     * 3. 全局单例状态
     * ============================================================ */

    var MCP = root.__AE_MCP__;
    if (!MCP) {
        MCP = root.__AE_MCP__ = {
            version: VERSION,
            running: false,
            serverOnline: false,
            ipcPath: "",
            lastHeartbeat: 0,
            lastServerCheck: 0,
            panel: null,
            ui: null,
            logLines: [],
            schedulerStarted: false,
            autoStart: true
        };
    }
    MCP.MCPX = MCPX;

    function now() {
        return new Date().getTime();
    }

    function timeString() {
        var d = new Date();
        function p(n) { return (n < 10 ? "0" : "") + n; }
        return p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds());
    }

    function debugLog(msg) {
        var path = root.__AE_MCP_DEBUG__;
        if (!path) { return; }
        try {
            var f = new File(path);
            if (f.open("a")) {
                f.writeln("[" + timeString() + "] " + msg);
                f.close();
            }
        } catch (e) {}
    }

    function log(msg) {
        var line = "[" + timeString() + "] " + msg;
        MCP.logLines.push(line);
        while (MCP.logLines.length > 300) { MCP.logLines.shift(); }
        if (MCP.ui && MCP.ui.logBox) {
            try { MCP.ui.logBox.text = MCP.logLines.join("\n"); } catch (e) {}
        }
        debugLog(msg);
    }

    function setStatus(kind, text) {
        if (!MCP.ui || !MCP.ui.statusText) { return; }
        try {
            MCP.ui.statusText.text = text;
            var color = kind === "ok" ? [0.16, 0.65, 0.28, 1] :
                        kind === "err" ? [0.82, 0.22, 0.2, 1] : [0.5, 0.5, 0.5, 1];
            MCP.ui.statusText.graphics.foregroundColor =
                MCP.ui.statusText.graphics.newPen(
                    MCP.ui.statusText.graphics.PenType.SOLID_COLOR, color, 1);
        } catch (e) {}
    }

    function updateStatus() {
        if (!MCP.running) {
            setStatus("err", "● 未启动");
            return;
        }
        if (MCP.serverOnline) {
            setStatus("ok", "● 已连接 MCP 服务  ·  " + String(app.version));
        } else {
            setStatus("wait", "● 等待 MCP 服务…（面板已就绪）");
        }
    }

    /* ============================================================
     * 4. 文件信箱
     * ============================================================ */

    function ensureIpcFolder() {
        var base = null;
        try {
            base = new Folder(Folder.userData.fsName + "/AE-MCP");
        } catch (eBase) {
            base = new Folder(Folder.temp.fsName + "/AE-MCP");
        }
        if (!base.exists) { base.create(); }
        var ipc = new Folder(base.fsName + "/ipc");
        if (!ipc.exists) { ipc.create(); }
        MCP.ipcPath = ipc.fsName;
        return ipc;
    }

    function ipcFile(name) {
        return new File(MCP.ipcPath + "/" + name);
    }

    function readTextFile(file) {
        try {
            if (!file.open("r")) { return null; }
            var text = file.read(file.length);
            file.close();
            return text;
        } catch (e) {
            try { file.close(); } catch (e2) {}
            return null;
        }
    }

    function writeJsonFile(file, obj) {
        var text;
        try {
            text = MCPX.stringify(obj);
        } catch (e) {
            text = MCPX.stringify({ ok: false, error: "回包序列化失败: " + e.toString() });
        }
        try {
            if (!file.open("w")) { return false; }
            file.write(text);
            file.close();
            return true;
        } catch (e2) {
            try { file.close(); } catch (e3) {}
            return false;
        }
    }

    function writeHeartbeat() {
        if (!MCP.ipcPath) { return; }
        var projectName = "Untitled";
        try {
            if (app.project && app.project.file) { projectName = app.project.file.name; }
        } catch (eP) {}
        var f = ipcFile("panel.json");
        writeJsonFile(f, {
            ts: now(),
            app: String(app.version),
            project: projectName,
            panel: VERSION
        });
        MCP.lastHeartbeat = now();
    }

    function checkServer() {
        var f = ipcFile("server.json");
        var online = false;
        if (f.exists) {
            var text = readTextFile(f);
            if (text) {
                var info = null;
                try { info = jsonParse(text); } catch (e) {}
                if (info && info.ts && (now() - info.ts < 6000)) { online = true; }
            }
        }
        if (online !== MCP.serverOnline) {
            MCP.serverOnline = online;
            log(online ? "MCP 服务已连接" : "MCP 服务已断开，等待中…");
        }
        updateStatus();
        MCP.lastServerCheck = now();
    }

    function describeError(err) {
        if (err === null || err === undefined) { return "未知错误"; }
        var parts = [];
        try {
            if (err.message !== undefined && err.message !== null) {
                parts.push(String(err.message));
            } else {
                parts.push(String(err));
            }
        } catch (e1) {
            parts.push("错误对象无法读取");
        }
        try { if (err.line) { parts.push("行 " + err.line); } } catch (e2) {}
        try { if (err.file) { parts.push(String(err.file)); } } catch (e3) {}
        return parts.join(" | ");
    }

    function execute(msg) {
        var started = now();
        var reply = { id: msg.id, ok: false };
        var undoStarted = false;
        debugLog("exec " + (msg.label || "") + " len=" + String(msg.code).length);
        try {
            if (msg.undo) {
                try {
                    app.beginUndoGroup("AE MCP: " + (msg.label || "command"));
                    undoStarted = true;
                } catch (eUndo) {}
            }
            var fn = new Function("MCPX", msg.code);
            var result = fn(MCPX);
            reply.ok = true;
            reply.result = (result === undefined) ? null : result;
        } catch (err) {
            reply.ok = false;
            reply.error = describeError(err);
        } finally {
            if (undoStarted) {
                try { app.endUndoGroup(); } catch (eEnd) {}
            }
        }
        reply.ms = now() - started;
        var resFile = ipcFile("res-" + msg.id + ".json");
        if (!writeJsonFile(resFile, reply)) {
            log("回包写入失败: res-" + msg.id + ".json");
        }
        if (reply.ok) {
            log("✓ " + (msg.label || "执行完成") + " (" + reply.ms + "ms)");
        } else {
            log("✗ " + (msg.label || "执行失败") + ": " + reply.error);
        }
        writeHeartbeat();
    }

    function processCommands() {
        if (!MCP.ipcPath) { return; }
        var folder = new Folder(MCP.ipcPath);
        var files = folder.getFiles("cmd-*.json");
        if (!files || files.length === 0) { return; }

        files.sort(function (a, b) {
            if (a.name < b.name) { return -1; }
            if (a.name > b.name) { return 1; }
            return 0;
        });

        var processed = 0;
        var i;
        for (i = 0; i < files.length && processed < 2; i++) {
            var f = files[i];
            var text = readTextFile(f);
            f.remove();
            if (!text) { continue; }
            var msg = null;
            try { msg = jsonParse(text); } catch (e) { log("命令解析失败: " + e.toString()); continue; }
            if (!msg || !msg.id) { continue; }
            if (msg.ts && (now() - msg.ts > 300000)) {
                log("忽略过期命令: " + msg.id);
                continue;
            }
            execute(msg);
            processed++;
        }
    }

    function startBridge() {
        if (!MCP.ipcPath) { ensureIpcFolder(); }
        MCP.running = true;
        MCP.lastHeartbeat = 0;
        writeHeartbeat();
        checkServer();
        log("桥接已启动，信箱: " + MCP.ipcPath);
        updateStatus();
        if (MCP.ui && MCP.ui.startBtn) { MCP.ui.startBtn.enabled = false; }
        if (MCP.ui && MCP.ui.stopBtn) { MCP.ui.stopBtn.enabled = true; }
    }

    function stopBridge() {
        MCP.running = false;
        MCP.serverOnline = false;
        try {
            var f = ipcFile("panel.json");
            if (f.exists) { f.remove(); }
        } catch (e) {}
        log("桥接已停止");
        updateStatus();
        if (MCP.ui && MCP.ui.startBtn) { MCP.ui.startBtn.enabled = true; }
        if (MCP.ui && MCP.ui.stopBtn) { MCP.ui.stopBtn.enabled = false; }
    }

    /* ============================================================
     * 5. UI
     * ============================================================ */

    function buildUI(thisObj) {
        var win = (thisObj instanceof Panel) ?
            thisObj :
            new Window("palette", "AE MCP Bridge v" + VERSION, undefined, { resizeable: true });

        win.orientation = "column";
        win.alignChildren = ["fill", "top"];
        win.spacing = 8;
        win.margins = 12;
        try { win.minimumSize = [360, 300]; } catch (eMin) {}

        var title = win.add("statictext", undefined, "After Effects  ⇄  MCP");
        try {
            title.graphics.font = ScriptUI.newFont("dialog", ScriptUI.FontStyle.BOLD, 14);
        } catch (eFont) {}

        var subtitle = win.add("statictext", undefined, "本地 AI 桥接  ·  v" + VERSION);

        var statusText = win.add("statictext", undefined, "● 未启动");
        statusText.alignment = ["left", "top"];

        var row = win.add("group");
        row.orientation = "row";
        row.alignChildren = ["left", "center"];
        row.spacing = 8;
        var startBtn = row.add("button", undefined, "启动桥接");
        var stopBtn = row.add("button", undefined, "停止");
        stopBtn.enabled = false;
        var autoBox = row.add("checkbox", undefined, "面板打开时自动启动");
        autoBox.value = MCP.autoStart;

        var toolsRow = win.add("group");
        toolsRow.orientation = "row";
        toolsRow.alignChildren = ["left", "center"];
        var clearBtn = toolsRow.add("button", undefined, "清空日志");
        var openBtn = toolsRow.add("button", undefined, "打开信箱目录");

        var logBox = win.add("edittext", undefined, "", { multiline: true, scrolling: true });
        logBox.editable = false;
        try { logBox.preferredSize = [420, 220]; } catch (eSize) {}

        var hint = win.add("statictext", undefined,
            "需开启 首选项 > 脚本与表达式 > 允许脚本写入文件和访问网络");

        var ui = {
            statusText: statusText,
            startBtn: startBtn,
            stopBtn: stopBtn,
            autoBox: autoBox,
            logBox: logBox,
            clearBtn: clearBtn,
            openBtn: openBtn
        };
        MCP.ui = ui;
        MCP.panel = win;

        startBtn.onClick = function () {
            startBridge();
        };
        stopBtn.onClick = function () {
            stopBridge();
        };
        autoBox.onClick = function () {
            MCP.autoStart = autoBox.value;
        };
        clearBtn.onClick = function () {
            MCP.logLines = [];
            logBox.text = "";
        };
        openBtn.onClick = function () {
            try { new Folder(MCP.ipcPath).execute(); } catch (e) {}
        };

        if (win instanceof Window) {
            win.onResizing = win.onResize = function () { this.layout.resize(); };
            try { win.center(); } catch (eC) {}
            win.show();
        } else {
            try { win.layout.layout(true); } catch (eL) {}
        }

        try { logBox.text = MCP.logLines.join("\n"); } catch (eLog) {}
        updateStatus();
        return win;
    }

    /* ============================================================
     * 6. 定时轮询
     * ============================================================ */

    root.__aeMcpTick = function () {
        if (!MCP.running) { return; }
        try {
            var t = now();
            if (t - MCP.lastHeartbeat >= 2000) {
                writeHeartbeat();
            }
            if (t - MCP.lastServerCheck >= 2000) {
                checkServer();
            }
            processCommands();
        } catch (e) {
            log("桥接异常: " + describeError(e));
            updateStatus();
        }
    };

    if (!MCP.schedulerStarted) {
        MCP.schedulerStarted = true;
        app.scheduleTask("__aeMcpTick()", 100, true);
    }

    ensureIpcFolder();
    buildUI(thisObj);
    debugLog("panel loaded v" + VERSION + " ipc=" + MCP.ipcPath);

    if (MCP.autoStart) {
        startBridge();
    }
})(this);
