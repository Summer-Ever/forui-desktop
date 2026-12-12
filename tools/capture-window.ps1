param(
  [string]$ProcessName = "forui_tauri",
  [string]$OutFile = "E:\WORK\forui_tauri\.captures\window.png",
  [int]$Flags = 2,
  # Optional: resize the window to this client size, in DIPs (96 dpi units).
  [int]$DipWidth = 0,
  [int]$DipHeight = 0,
  [switch]$NoCapture
)

# Captures the app's OWN window only, via Win32 PrintWindow.
# Never uses CopyFromScreen, never moves the mouse, never takes a desktop shot.
Add-Type -AssemblyName System.Drawing

if (-not ("ForuiCapture" -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class ForuiCapture {
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool GetClientRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);

    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern uint GetDpiForWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool SetProcessDpiAwarenessContext(IntPtr value);

    [DllImport("user32.dll")]
    public static extern bool IsZoomed(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hAfter, int X, int Y, int cx, int cy, uint flags);

    [DllImport("user32.dll")]
    public static extern int GetWindowLong(IntPtr hWnd, int index);

    [DllImport("user32.dll")]
    public static extern bool AdjustWindowRectExForDpi(ref RECT lpRect, uint dwStyle, bool bMenu, uint dwExStyle, uint dpi);

    [DllImport("user32.dll")]
    public static extern int GetSystemMetrics(int index);
}
'@
}

# True physical pixels (per-monitor v2). Without this a DPI-unaware host gets
# virtualised coordinates that do not match what PrintWindow renders into.
[void][ForuiCapture]::SetProcessDpiAwarenessContext([IntPtr](-4))

$proc = Get-Process -Name $ProcessName -ErrorAction SilentlyContinue |
  Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1

if (-not $proc) {
  Write-Output "NO_WINDOW"
  exit 1
}

$hwnd = $proc.MainWindowHandle
$dpi = [ForuiCapture]::GetDpiForWindow($hwnd)
$scale = $dpi / 96.0

if ($DipWidth -gt 0 -and $DipHeight -gt 0) {
  if ([ForuiCapture]::IsZoomed($hwnd)) {
    # SW_SHOWNOACTIVATE: un-maximise without stealing focus from the user.
    [void][ForuiCapture]::ShowWindow($hwnd, 4)
    Start-Sleep -Milliseconds 300
  }

  $wantW = [int][math]::Round($DipWidth * $scale)
  $wantH = [int][math]::Round($DipHeight * $scale)

  $r = New-Object ForuiCapture+RECT
  $r.Right = $wantW
  $r.Bottom = $wantH
  $style = [uint32][ForuiCapture]::GetWindowLong($hwnd, -16)
  $exStyle = [uint32][ForuiCapture]::GetWindowLong($hwnd, -20)
  [void][ForuiCapture]::AdjustWindowRectExForDpi([ref]$r, $style, $false, $exStyle, [uint32]$dpi)
  $outerW = $r.Right - $r.Left
  $outerH = $r.Bottom - $r.Top

  $screenW = [ForuiCapture]::GetSystemMetrics(0)
  $screenH = [ForuiCapture]::GetSystemMetrics(1)
  $x = [int][math]::Max(0, ($screenW - $outerW) / 2)
  $y = [int][math]::Max(0, ($screenH - $outerH) / 2)

  # SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER
  [void][ForuiCapture]::SetWindowPos($hwnd, [IntPtr]::Zero, $x, $y, $outerW, $outerH, 0x0214)
  Start-Sleep -Milliseconds 500
}

$rect = New-Object ForuiCapture+RECT
[void][ForuiCapture]::GetWindowRect($hwnd, [ref]$rect)
$client = New-Object ForuiCapture+RECT
[void][ForuiCapture]::GetClientRect($hwnd, [ref]$client)

$width = $rect.Right - $rect.Left
$height = $rect.Bottom - $rect.Top
$cw = $client.Right - $client.Left
$ch = $client.Bottom - $client.Top

Write-Output ("PID={0} HWND={1} TITLE='{2}' DPI={3} SCALE={4:N3}" -f `
    $proc.Id, $hwnd, $proc.MainWindowTitle, $dpi, $scale)
Write-Output ("WINDOW={0}x{1}@({2},{3}) CLIENT={4}x{5}  LOGICAL={6:N1}x{7:N1}" -f `
    $width, $height, $rect.Left, $rect.Top, $cw, $ch, ($cw / $scale), ($ch / $scale))

if ($NoCapture) { exit 0 }

$dir = Split-Path -Parent $OutFile
if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }

$bmp = New-Object System.Drawing.Bitmap($width, $height)
$gfx = [System.Drawing.Graphics]::FromImage($bmp)
$hdc = $gfx.GetHdc()
$ok = [ForuiCapture]::PrintWindow($hwnd, $hdc, [uint32]$Flags)
$gfx.ReleaseHdc($hdc)
$gfx.Dispose()

$bmp.Save($OutFile, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()

Write-Output ("PrintWindow={0} OUT={1}" -f $ok, $OutFile)
