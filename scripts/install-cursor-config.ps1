param(
    [string]$NodePath = "",
    [string]$ServerPath = ""
)

$ErrorActionPreference = "Stop"

$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
if (-not $ServerPath) {
    $ServerPath = Join-Path $projectRoot "server.mjs"
}

if (-not $NodePath) {
    $cmd = Get-Command node -ErrorAction SilentlyContinue
    if ($cmd) { $NodePath = $cmd.Source }
}
if (-not $NodePath -or -not (Test-Path $NodePath)) { throw "找不到 node.exe，请用 -NodePath 指定" }
if (-not (Test-Path $ServerPath)) { throw "找不到 server.mjs: $ServerPath" }

$configDir = Join-Path $env:USERPROFILE ".cursor"
$configPath = Join-Path $configDir "mcp.json"
New-Item -ItemType Directory -Force -Path $configDir | Out-Null

if (Test-Path $configPath) {
    $backup = "$configPath.bak-$(Get-Date -Format yyyyMMdd-HHmmss)"
    Copy-Item -LiteralPath $configPath -Destination $backup -Force
    Write-Host "已备份原配置: $backup"
    $json = Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
} else {
    $json = [pscustomobject]@{ mcpServers = [pscustomobject]@{} }
}

if (-not $json.mcpServers) {
    $json | Add-Member -NotePropertyName mcpServers -NotePropertyValue ([pscustomobject]@{})
}

$entry = [pscustomobject]@{
    command = $NodePath
    args    = @($ServerPath)
}

if ($json.mcpServers.PSObject.Properties.Name -contains "after-effects") {
    $json.mcpServers."after-effects" = $entry
} else {
    $json.mcpServers | Add-Member -NotePropertyName "after-effects" -NotePropertyValue $entry
}

$out = $json | ConvertTo-Json -Depth 20
[System.IO.File]::WriteAllText($configPath, $out, (New-Object System.Text.UTF8Encoding($false)))

Write-Host "已写入 Cursor MCP 配置: $configPath"
Write-Host "重启 Cursor 后在 MCP 工具列表里应看到 ae_status 等 50 个工具。"