# Creates the "WorkerPayroll" shortcut on the Desktop and in the Start Menu.
# The shortcut runs desktop\WorkerPayroll.vbs with the app icon (desktop\WorkerPayroll.ico).
# Usage:  powershell -ExecutionPolicy Bypass -File scripts\install_desktop_shortcut.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$vbs = Join-Path $root 'desktop\WorkerPayroll.vbs'
$ico = Join-Path $root 'desktop\WorkerPayroll.ico'
if (-not (Test-Path $vbs)) { throw "Missing $vbs" }
if (-not (Test-Path $ico)) { throw "Missing $ico" }

$wscript = Join-Path $env:SystemRoot 'System32\wscript.exe'
# Window style 1 = normal, 0 = hidden. wscript.exe shows no console window either way.
$targets = @(
  (Join-Path ([Environment]::GetFolderPath('Desktop')) 'WorkerPayroll.lnk'),
  (Join-Path ([Environment]::GetFolderPath('Programs')) 'WorkerPayroll.lnk')
)
$shortcutShell = New-Object -ComObject WScript.Shell
foreach ($lnk in $targets) {
  $dir = Split-Path -Parent $lnk
  if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
  $sc = $shortcutShell.CreateShortcut($lnk)
  $sc.TargetPath = $wscript
  $sc.Arguments = '"' + $vbs + '"'
  $sc.WorkingDirectory = $root
  $sc.IconLocation = $ico + ',0'
  $sc.Description = 'WorkerPayroll - Worker Attendance & Weekly Payroll'
  $sc.WindowStyle = 1
  $sc.Save()
  Write-Host "Shortcut created: $lnk"
}
