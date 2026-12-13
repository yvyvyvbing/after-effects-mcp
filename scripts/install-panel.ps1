param(
    [string]$AeRoot = ""
)

$ErrorActionPreference = "Stop"

$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$source = Join-Path $projectRoot "ae\AE_MCP_Bridge.jsx"

if (-not $AeRoot) {
    $roots = @("C:\Program Files\Adobe", "D:\AE", "D:\Program Files\Adobe")
    $candidates = @()
    foreach ($root in $roots) {
        if (Test-Path -LiteralPath $root) {
            Get-ChildItem -LiteralPath $root -Directory -ErrorAction SilentlyContinue |
                Where-Object { $_.Name -like "Adobe After Effects *" } |
                ForEach-Object { $candidates += $_.FullName }
        }
    }
    $AeRoot = $candidates | Select-Object -First 1
}

if (-not $AeRoot -or -not (Test-Path (Join-Path $AeRoot "Support Files"))) {
    throw "找不到 After Effects 安装目录，请用 -AeRoot 指定，例如：`n  powershell -File scripts\install-panel.ps1 -AeRoot `"C:\Program Files\Adobe\Adobe After Effects 2026`""
}
if (-not (Test-Path $source)) {
    throw "找不到面板源文件: $source"
}

$destDir = Join-Path $AeRoot "Support Files\Scripts\ScriptUI Panels"
$dest = Join-Path $destDir "AE_MCP_Bridge.jsx"
New-Item -ItemType Directory -Force -Path $destDir | Out-Null

# ExtendScript 在 Windows 上需要 UTF-8 BOM 才能正确读取中文
$text = [System.IO.File]::ReadAllText($source)
[System.IO.File]::WriteAllText($dest, $text, (New-Object System.Text.UTF8Encoding($true)))

Write-Host "已安装面板:"
Write-Host "  $dest"
Write-Host ""
Write-Host "接下来："
Write-Host "  1. 重启 After Effects"
Write-Host "  2. 编辑 > 首选项 > 脚本与表达式 > 勾选「允许脚本写入文件和访问网络」"
Write-Host "  3. 在「窗口」菜单底部打开 AE MCP Bridge"