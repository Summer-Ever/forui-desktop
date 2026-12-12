# 静默视觉校验：在用户屏幕上一个窗口都不弹，真实 WebView2 里渲染并取 CDP 截图。
# 用法: pwsh -File tools/verify-hidden.ps1 [-Hash "#/settings"] [-Out "E:\WORK\forui_tauri\.captures\hidden.png"] [-Keep]
param(
  [string]$Hash = "",
  [string]$Out = "E:\WORK\forui_tauri\.captures\hidden.png",
  [switch]$Keep
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $root 'src-tauri\target\debug\forui_tauri.exe'
if (-not (Test-Path $exe)) { throw "找不到 $exe，先 cargo build" }

# 端口 9222 已被占用时直接复用（说明已有一个带调试端口的实例在跑）
$reuse = $false
try { Invoke-WebRequest 'http://127.0.0.1:9222/json/version' -UseBasicParsing -TimeoutSec 2 | Out-Null; $reuse = $true } catch { }

$proc = $null
if (-not $reuse) {
  $env:FORUI_HIDDEN = '1'
  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=9222 --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows'
  $proc = Start-Process -FilePath $exe -WorkingDirectory $root -PassThru -WindowStyle Hidden
  "launched hidden pid=$($proc.Id)"
  $deadline = (Get-Date).AddSeconds(40)
  while ((Get-Date) -lt $deadline) {
    if ($proc.HasExited) { throw "进程退出了, code=$($proc.ExitCode)" }
    try { Invoke-WebRequest 'http://127.0.0.1:9222/json/version' -UseBasicParsing -TimeoutSec 1 | Out-Null; break } catch { Start-Sleep -Milliseconds 400 }
  }
} else {
  "reuse existing CDP on 9222"
}

Push-Location $root
try {
  $args2 = @('tools/cdp-verify.mjs', $Out)
  if ($Hash) { $args2 += $Hash }
  & node @args2
  if ($LASTEXITCODE -ne 0) { throw "cdp-verify 失败 exit=$LASTEXITCODE" }
} finally {
  Pop-Location
  if ($proc -and -not $Keep) {
    try { $proc.CloseMainWindow() | Out-Null } catch { }
    Start-Sleep -Milliseconds 300
    if (-not $proc.HasExited) { Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue }
    "cleaned pid=$($proc.Id)"
  }
  if ($reuse) { "reused instance left running (not owned by this script)" }
}
