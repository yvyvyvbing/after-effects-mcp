# Cherry Studio 接入

1. 打开 Cherry Studio → 设置 → MCP 服务器 → 添加服务器。
2. 类型选择 **stdio**。
3. 命令：`C:\Program Files\nodejs\node.exe`（用 `where node` 查到的完整路径）
4. 参数：

```
C:\path\to\after-effects-mcp\server.mjs
```

5. 保存并启用，然后回到对话，在工具/插件里应能看到 `ae_status` 等 50 个工具。

> 如果 Cherry Studio 支持直接粘贴 JSON，可使用 `cursor.mcp.example.json` 中的配置。
> 项目路径变化后要同步修改。