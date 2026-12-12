param([string]$Out = 'E:\WORK\forui_tauri\.captures\real-window-now.png')
Add-Type -AssemblyName System.Drawing
$src = @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public class WinShot {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint f);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
}
'@
Add-Type -TypeDefinition $src -ReferencedAssemblies System.Drawing

$script:hit = [IntPtr]::Zero
$cb = [WinShot+EnumProc]{
  param($h, $l)
  $sb = New-Object System.Text.StringBuilder 256
  [void][WinShot]::GetClassName($h, $sb, 256)
  if ($sb.ToString() -eq 'Tauri Window' -and [WinShot]::IsWindowVisible($h)) { $script:hit = $h; return $false }
  return $true
}
[void][WinShot]::EnumWindows($cb, [IntPtr]::Zero)
if ($script:hit -eq [IntPtr]::Zero) { Write-Output "NO_WINDOW"; exit 1 }

$r = New-Object WinShot+RECT
[void][WinShot]::GetWindowRect($script:hit, [ref]$r)
$w = $r.R - $r.L; $h = $r.B - $r.T
$bmp = New-Object System.Drawing.Bitmap($w, $h)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$hdc = $g.GetHdc()
$ok = [WinShot]::PrintWindow($script:hit, $hdc, 2)
$g.ReleaseHdc($hdc)
$g.Dispose()
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
Write-Output ("hwnd={0} size={1}x{2} saved={3} ok={4}" -f $script:hit, $w, $h, $Out, $ok)
