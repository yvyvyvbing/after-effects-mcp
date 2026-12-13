# AE 脚本 API 覆盖清单

> 适用版本：ae-mcp v1.1.0 ｜ 验证环境：Windows + After Effects 2026 (26.2.1)

## 结论

- AE 脚本对象整理为 **21 个对象族**。
- 其中 **45 个** 常用操作封装为专用工具，另有 **5 个** 通用 API 桥。
- 其余任意成员通过 **5 个通用 API 工具**（`ae_api_catalog` / `ae_api_call` / `ae_api_get` / `ae_api_set` / `ae_api_inspect`）查询与调用；`ae_run_script` 作为复杂场景的逃生舱。
- 结论：**所有 Adobe 暴露给 ExtendScript 的脚本成员都可调用**；不是“只覆盖了 50 个方法”。

## 三级可达模型

| 层级 | 工具 | 适合场景 |
| --- | --- | --- |
| 1. 专用工具 | 45 个语义化工具 | 建合成、加图层、效果、遮罩、摄像机、渲染等高频操作 |
| 2. 通用 API 工具 | 5 个工具（`ae_api_call` / `ae_api_get` / `ae_api_set` / `ae_api_inspect` / `ae_api_catalog`） | 任意对象、任意方法/属性；新版本新增 API 也无需改插件 |
| 3. 逃生舱 | `ae_run_script` | 需要构造复杂宿主对象、循环、条件判断或特殊表达式时 |

通用桥用 ExtendScript 表达式定位对象，例如：

```text
app.project
app.project.items
MCPX.comp("主合成")
MCPX.layer(MCPX.comp("主合成"), "标题")
MCPX.prop(MCPX.layer(MCPX.comp("主合成"), "标题"), "position")
app.project.renderQueue.items
```

## 宿主对象参数编码

`ae_api_call` / `ae_api_set` 的 JSON 参数无法直接表达 File、Shape 等宿主对象，使用以下包装：

| 包装 | 转换结果 | 示例 |
| --- | --- | --- |
| `{"$file":"D:/a.png"}` | `File` | 导入、替换素材、保存 |
| `{"$folder":"D:/out"}` | `Folder` | 输出目录 |
| `{"$color":"#ff8800"}` | `[r,g,b]`（0–1） | 设置颜色属性 |
| `{"$shape":{...}}` | `Shape` | 遮罩路径、形状 |
| `{"$marker":{...}}` | `MarkerValue` | 标记 |
| `{"$keyframeEase":{"speed":0,"influence":33}}` | `KeyframeEase` | 关键帧缓动 |

## 对象族矩阵

> “常用成员示例”不是全部成员；它用于说明该对象族可通过通用桥访问哪些类型的成员。

| 分类 | 对象族 | 专用工具 | 常用成员示例 |
| --- | --- | --- | --- |
| 核心 | **Application**<br>应用级对象：版本、项目、撤销组、打开/退出、定时任务。 | `ae_status`<br>`ae_open_project`<br>`ae_save_project` | `version`<br>`buildName`<br>`project`<br>`beginUndoGroup(name)`<br>`endUndoGroup()`<br>`newProject()`<br>`open(file)`<br>`quit()`<br>`scheduleTask(script, delay, repeat)`<br>`cancelTask(taskId)` |
| 核心 | **Project**<br>项目：条目、活动合成、导入、保存、色彩深度、表达式引擎、渲染队列。 | `ae_project_settings`<br>`ae_import_file`<br>`ae_save_project`<br>`ae_open_project` | `file`<br>`numItems`<br>`item(index)`<br>`activeItem`<br>`bitsPerChannel`<br>`expressionEngine`<br>`renderQueue`<br>`importFile(importOptions)`<br>`remove(item)`<br>`save(file)`<br>`close(closeOptions)` |
| 核心 | **Item / FolderItem**<br>项目面板条目基类与文件夹：命名、移动、删除、嵌套条目。 | `ae_list_comps`<br>`ae_get_comp` | `name`<br>`id`<br>`typeName`<br>`parentFolder`<br>`comment`<br>`label`<br>`remove()`<br>`moveTo(folder)` |
| 素材 | **FootageItem**<br>素材项：文件、尺寸、时长、帧率、解释规则、代理、替换素材。 | `ae_import_file`<br>`ae_add_footage`<br>`ae_footage_op` | `file`<br>`mainSource`<br>`width`<br>`height`<br>`duration`<br>`frameRate`<br>`hasVideo`<br>`hasAudio`<br>`interpretFootage`<br>`replace(file)`<br>`setProxy(file)`<br>`useProxy`<br>`proxySource` |
| 合成 | **CompItem**<br>合成：尺寸、时长、帧率、背景、工作区、图层集合、标记、预览帧、渲染。 | `ae_create_comp`<br>`ae_get_comp`<br>`ae_comp_settings`<br>`ae_precompose`<br>`ae_render`<br>`ae_render_frame` | `width`<br>`height`<br>`duration`<br>`frameRate`<br>`pixelAspect`<br>`bgColor`<br>`workAreaStart`<br>`workAreaDuration`<br>`motionBlur`<br>`shutterAngle`<br>`shutterPhase`<br>`time`<br>`numLayers`<br>`layer(index)`<br>`layers`<br>`selectedLayers`<br>`markerProperty`<br>`openInViewer()`<br>`duplicate()`<br>`saveFrameToPng(time, file)`<br>`exportAsMotionGraphicsTemplate(overwrite, path)` |
| 图层 | **Layer**<br>图层基类：出入点、父子、开关、顺序、复制、分割、标记、变换属性。 | `ae_get_layer`<br>`ae_set_transform`<br>`ae_layer_op`<br>`ae_layer_options`<br>`ae_split_layer` | `name`<br>`index`<br>`id`<br>`parent`<br>`inPoint`<br>`outPoint`<br>`startTime`<br>`stretch`<br>`enabled`<br>`solo`<br>`shy`<br>`locked`<br>`threeDLayer`<br>`adjustmentLayer`<br>`guideLayer`<br>`nullLayer`<br>`blendingMode`<br>`trackMatteLayer`<br>`motionBlur`<br>`frameBlending`<br>`quality`<br>`sampling`<br>`audioActive`<br>`markerProperty`<br>`duplicate()`<br>`remove()`<br>`splitLayer(time)`<br>`moveToBeginning()`<br>`moveToEnd()`<br>`moveBefore(layer)`<br>`moveAfter(layer)`<br>`setTrackMatte(layer, type)` |
| 图层 | **AVLayer**<br>音视频图层：源、源矩形、替换源、音频电平、透明保留、折叠变换。 | `ae_add_footage`<br>`ae_layer_options`<br>`ae_footage_op` | `source`<br>`sourceRect`<br>`replaceSource(newSource, fixExpressions)`<br>`audioLevels`<br>`audioActive`<br>`preserveTransparency`<br>`collapseTransformation`<br>`autoOrient` |
| 图层 | **TextLayer**<br>文字层：源文本、字符样式、段落样式、文本动画器。 | `ae_add_text`<br>`ae_text_animator` | `sourceText`<br>`property("ADBE Text Properties").property("ADBE Text Document")`<br>`property("ADBE Text Properties").property("ADBE Text Animators")`<br>`property("ADBE Text Properties").property("ADBE Text More Options")` |
| 图层 | **ShapeLayer**<br>形状层：根矢量组、内容组、形状、填充/描边、Repeater/Trim/Merge/Offset 等操作器。 | `ae_add_shape` | `property("ADBE Root Vectors Group")`<br>`property("ADBE Vectors Group").addProperty("ADBE Vector Shape - Rect")`<br>`contents`<br>`addProperty(...)` |
| 图层 | **CameraLayer**<br>摄像机层：类型、缩放、焦距、光圈、模糊、光圈形状/旋转/圆度/宽高比、高光。 | `ae_camera` | `property("ADBE Camera Options Group")`<br>`zoom`<br>`focusDistance`<br>`aperture`<br>`blurLevel`<br>`irisShape`<br>`irisRotation`<br>`irisRoundness`<br>`irisAspectRatio`<br>`irisDiffractionFringe`<br>`highlightGain`<br>`highlightThreshold`<br>`highlightSaturation` |
| 图层 | **LightLayer**<br>灯光层：类型、颜色、强度、锥角、羽化、衰减、半径、阴影。 | `ae_light` | `property("ADBE Light Options Group")`<br>`lightType`<br>`lightColor`<br>`intensity`<br>`coneAngle`<br>`coneFeather`<br>`falloff`<br>`radius`<br>`shadowDarkness`<br>`shadowDiffusion` |
| 属性 | **Property / PropertyGroup**<br>任意属性：值、关键帧、插值、缓动、空间切线、表达式、维度、matchName。 | `ae_set_property`<br>`ae_get_property`<br>`ae_add_keyframes`<br>`ae_set_expression`<br>`ae_keyframe_ease` | `value`<br>`valueAtTime(time, preExpression)`<br>`setValue(value)`<br>`setValueAtTime(time, value)`<br>`numKeys`<br>`keyTime(index)`<br>`keyValue(index)`<br>`nearestKeyIndex(time)`<br>`removeKey(index)`<br>`setInterpolationTypeAtKey(index, inType, outType)`<br>`setTemporalEaseAtKey(index, inEase, outEase)`<br>`setSpatialTangentsAtKey(index, inTangent, outTangent)`<br>`expression`<br>`expressionEnabled`<br>`propertyValueType`<br>`dimensions`<br>`isSpatial`<br>`matchName`<br>`property(index)`<br>`numProperties` |
| 效果 | **Effect**<br>效果实例：名称、matchName、启用状态、参数、删除、预设。 | `ae_add_effect`<br>`ae_list_effects`<br>`ae_set_effect`<br>`ae_remove_effect`<br>`ae_apply_effect_preset` | `name`<br>`matchName`<br>`enabled`<br>`numProperties`<br>`property(index)`<br>`remove()`<br>`applyPreset(file)` |
| 遮罩 | **MaskPropertyGroup**<br>遮罩：形状、模式、反转、羽化、不透明度、扩展、颜色、锁定。 | `ae_mask_op` | `maskShape`<br>`maskMode`<br>`inverted`<br>`maskFeather`<br>`maskOpacity`<br>`maskExpansion`<br>`color`<br>`locked`<br>`rotoBezier`<br>`remove()` |
| 渲染 | **RenderQueue / RenderQueueItem / OutputModule**<br>渲染队列：条目、状态、时间范围、输出模块、模板、渲染、移除。 | `ae_render`<br>`ae_render_queue_op` | `items`<br>`numItems`<br>`render()`<br>`item(index)`<br>`items.add(comp)`<br>`status`<br>`comp`<br>`timeSpanStart`<br>`timeSpanDuration`<br>`outputModule(1)`<br>`applyTemplate(name)`<br>`file`<br>`template`<br>`remove()` |
| 标记 | **MarkerValue**<br>合成/图层标记：注释、章节、URL、帧目标、 cue 点、参数、持续时间。 | `ae_marker_op` | `comment`<br>`chapter`<br>`url`<br>`frameTarget`<br>`cuePointName`<br>`params`<br>`duration`<br>`new MarkerValue(comment, chapter, url, frameTarget, cuePointName, params)` |
| 文字 | **TextDocument**<br>文字文档：内容、字体、字号、填充/描边、对齐、字距、行距、缩放、大小写、文本框。 | `ae_add_text` | `text`<br>`font`<br>`fontSize`<br>`fillColor`<br>`applyFill`<br>`strokeColor`<br>`applyStroke`<br>`strokeWidth`<br>`justification`<br>`tracking`<br>`leading`<br>`baselineShift`<br>`horizontalScale`<br>`verticalScale`<br>`fauxBold`<br>`fauxItalic`<br>`allCaps`<br>`boxText`<br>`boxTextSize` |
| 形状 | **Shape / ShapeGroup**<br>矢量形状数据与组：顶点、切线、闭合、填充、描边、操作器。 | `ae_add_shape` | `new Shape()`<br>`vertices`<br>`inTangents`<br>`outTangents`<br>`closed`<br>`property("ADBE Vectors Group")`<br>`addProperty("ADBE Vector Graphic - Fill")`<br>`addProperty("ADBE Vector Graphic - Stroke")`<br>`addProperty("ADBE Vector Filter - Repeater")`<br>`addProperty("ADBE Vector Filter - Trim")`<br>`addProperty("ADBE Vector Filter - Merge")`<br>`addProperty("ADBE Vector Filter - Offset")`<br>`addProperty("ADBE Vector Filter - Round Corners")`<br>`addProperty("ADBE Vector Filter - Zig Zag")` |
| 文字 | **Text Animator / Selector**<br>文字动画器与范围选择器：位置/缩放/旋转/透明度/填充色/字距，起止、偏移、形状。 | `ae_text_animator` | `addProperty("ADBE Text Animator")`<br>`property("ADBE Text Animator Properties").addProperty("ADBE Text Position 3D")`<br>`property("ADBE Text Animator Properties").addProperty("ADBE Text Opacity")`<br>`property("ADBE Text Selectors").addProperty("ADBE Text Selector")`<br>`ADBE Text Percent Start`<br>`ADBE Text Percent End`<br>`ADBE Text Percent Offset` |
| 表达式控制 | **Expression Controls**<br>表达式控制效果：滑块、角度、颜色、复选框、点、3D 点、图层。 | `ae_expression_control` | `"ADBE Slider Control"`<br>`"ADBE Angle Control"`<br>`"ADBE Color Control"`<br>`"ADBE Checkbox Control"`<br>`"ADBE Point Control"`<br>`"ADBE Point3D Control"`<br>`"ADBE Layer Control"` |
| 项目设置 | **Project Settings / Preferences**<br>色彩深度、表达式引擎、线性混合等工程级设置；应用偏好可在 ae_run_script 中访问。 | `ae_project_settings` | `bitsPerChannel`<br>`expressionEngine`<br>`linearBlending`<br>`timeDisplayType` |

## 运行时发现

不同 AE 版本会新增/调整成员。用 `ae_api_inspect` 可以列出某个对象当前实际存在的成员：

```json
{
  "tool": "ae_api_inspect",
  "arguments": { "target": "app.project", "query": "render" }
}
```

`ae_api_catalog` 则返回本清单的结构化版本，支持按分类/关键字过滤。

## 验证记录

在真实 After Effects 2026 (26.2.1) 上执行了 35 项联调，全部通过：

连接、`ae_api_get`、`ae_api_call`（items.addComp）、`ae_api_set`、`ae_api_inspect`、合成设置、文字层、素材导入/信息/解释、图层混合/遮罩选项、矩形遮罩增删改查、摄像机新增/修改、灯光新增/修改、表达式控制、合成标记增删查、文字动画器新增/列出、关键帧、关键帧缓动、分割图层、项目设置读取/写入、渲染队列查看/清空、预览帧导出。

## 边界

- **Adobe 未暴露为脚本 API 的 UI 操作**（某些对话框、面板手势、交互式预览）任何 ExtendScript 都无法调用；这不属于插件缺口。
- 需要人工在模态对话框中确认的操作，脚本调用可能被阻塞；建议先在 AE 中完成一次性设置。
- 第三方插件（如 Element 3D、Trapcode）若没有提供脚本 API，也只能通过其公开参数访问；其私有接口不在 ExtendScript 范围内。

> AE 脚本成员是动态的；本清单按对象族给出可达入口。具体成员可用 ae_api_inspect 探测，或查阅 After Effects Scripting Guide。通用反射桥不限制成员名单，因此新版本新增的 API 也能直接调用。
