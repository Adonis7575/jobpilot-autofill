# Puts a "JobPilot" shortcut on the desktop that opens the dashboard in Chrome.
$here = Split-Path -Parent $PSScriptRoot
$page = Join-Path $here 'Open JobPilot.html'
$url = 'file:///' + ($page -replace '\\', '/')
$chrome = @(
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "$env:LocalAppData\Google\Chrome\Application\chrome.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
$desk = [Environment]::GetFolderPath('Desktop')
$ws = New-Object -ComObject WScript.Shell
$lnk = $ws.CreateShortcut((Join-Path $desk 'JobPilot.lnk'))
if ($chrome) { $lnk.TargetPath = $chrome; $lnk.Arguments = '"' + $url + '"' } else { $lnk.TargetPath = $page }
$lnk.WorkingDirectory = $here
$lnk.IconLocation = (Join-Path $here 'JobPilot.ico')
$lnk.Description = 'Open the JobPilot dashboard'
$lnk.Save()
if ($chrome) { Write-Host 'Done. JobPilot is on your desktop.' }
else { Write-Host 'Done, but Chrome was not found, so the shortcut opens in your default browser. Open it in Chrome instead.' }
