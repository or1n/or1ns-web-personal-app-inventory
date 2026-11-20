# App Inventory clean-up library: Command lines, MSI, folder rights, the Recycle Bin, locked folders and deletion at restart.
# Pasted into every generated script by server/script.mjs; plain PowerShell 5.1 (tested by tests/powershell.test.mjs).

# Runs an uninstall command line exactly as the program recorded it (through cmd, like Windows does), with its
# output in this window and its activity measured every second.
function Invoke-CommandLine([string]$CommandLine, [int[]]$Ok = @(0, 1641, 3010)) {
  $code = Invoke-Watched $env:ComSpec @() -RawArgs ('/d /s /c "' + $CommandLine + '"') -Phase 'running the uninstaller'
  Assert-ExitCode $code $Ok
}

# Windows Installer removes a program silently; its activity is measured every second.
function Invoke-MsiUninstall([string]$Guid) {
  $code = Invoke-Watched 'msiexec.exe' @('/x', $Guid, '/qn', '/norestart') -Phase 'Windows Installer is removing it'
  # 1605: the product is not installed any more, which is the goal.
  Assert-ExitCode $code @(0, 1605, 1641, 3010)
}

# Folders that installers made for SYSTEM or TrustedInstaller (ProgramData, Program Files) refuse even an
# administrator ("You require permission from Administrators"): the Administrators group takes ownership and full
# control first (icacls; works in any Windows language), then the folder goes to the Recycle Bin.
function Grant-AdminAccess([string]$Path) {
  Set-TaskPhase 'giving Administrators the rights to move it'
  # Through cmd, so a file icacls cannot change is reported there and does not stop this script (Windows PowerShell
  # turns a native program's error output into a terminating error when $ErrorActionPreference is Stop).
  Invoke-Quiet ('icacls "' + $Path + '" /setowner *S-1-5-32-544 /T /C /Q')
  Invoke-Quiet ('icacls "' + $Path + '" /grant *S-1-5-32-544:(OI)(CI)F /T /C /Q')
}

# Runs a command line through cmd with all its output discarded; never throws. Returns the exit code.
function Invoke-Quiet([string]$CommandLine) {
  $p = Start-Process -FilePath $env:ComSpec -ArgumentList ('/d /c "' + $CommandLine + ' >nul 2>&1"') -NoNewWindow -Wait -PassThru
  return $p.ExitCode
}

function Move-ToRecycleBin([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) { Write-Host '   already gone'; return }
  Add-Type -AssemblyName Microsoft.VisualBasic
  if ($Path -notmatch '\\AppData\\') { Grant-AdminAccess $Path }
  Set-TaskPhase 'moving it to the Recycle Bin'
  try {
    # Windows shows its own progress; a folder too big for the Recycle Bin is asked about first.
    [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($Path, 'AllDialogs', 'SendToRecycleBin', 'ThrowException')
  } catch {
    # B: something holds files open (its service or program). Stop what runs from the folder, take ownership with
    # takeown as well, clear read-only flags, and try again.
    Write-Host "   refused ($($_.Exception.Message)). Plan B: stopping what runs from it and taking ownership..." -ForegroundColor DarkYellow
    Stop-FolderUsers $Path
    [void](Invoke-Quiet ('takeown /F "' + $Path + '" /R /A /D Y'))
    Grant-AdminAccess $Path
    Get-ChildItem -LiteralPath $Path -Recurse -Force -ErrorAction SilentlyContinue | ForEach-Object { try { $_.Attributes = 'Normal' } catch { } }
    try {
      try { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($Path, 'OnlyErrorDialogs', 'SendToRecycleBin', 'ThrowException') }
      finally { Restore-Explorer }
    } catch {
      # C: move what can be moved, and have Windows delete the rest at the next restart.
      Write-Host "   still refused ($($_.Exception.Message)). Plan C: deleting what can be deleted; the rest when Windows restarts." -ForegroundColor DarkYellow
      $left = Remove-AtRestart $Path
      if ($left) { throw "$left file(s) are deleted when you restart Windows (they were in use)." }
    }
  }
  # Never report done while the folder is still there.
  if (Test-Path -LiteralPath $Path) {
    $locked = @(Get-ChildItem -LiteralPath $Path -Recurse -File -Force -ErrorAction SilentlyContinue | Select-Object -First 3 | ForEach-Object { $_.Name }) -join ', '
    throw "The folder is still there (locked: $locked). Restart Windows and run this step again."
  }
}

# Frees a folder before it is deleted: stops services and scheduled tasks that start a program from it, ends programs
# that run from it or loaded one of its DLLs (any user, also elevated ones), and unregisters shell extensions that
# Explorer loaded (then restarts Explorer once).
function Stop-FolderUsers([string]$Path) {
  $p = $Path.TrimEnd('\') + '\'
  $exeOf = { param($cmd) $c = [string]$cmd; if ($c -match '^\s*"([^"]+)"') { $Matches[1] } else { ($c -split '\s+(?=[-/])')[0].Trim() } }
  Get-CimInstance Win32_Service -ErrorAction SilentlyContinue | Where-Object { $_.PathName -and (& $exeOf $_.PathName).StartsWith($p, 'OrdinalIgnoreCase') } | ForEach-Object {
    Write-Host "   stopping service $($_.Name)"
    Stop-Service -Name $_.Name -Force -ErrorAction SilentlyContinue
    [void](Invoke-Quiet ('sc.exe config "' + $_.Name + '" start= disabled'))
    if ($_.ProcessId) { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  }
  Get-ScheduledTask -ErrorAction SilentlyContinue | Where-Object { @($_.Actions | Where-Object { $_.Execute -and (& $exeOf $_.Execute).StartsWith($p, 'OrdinalIgnoreCase') }).Count } | ForEach-Object {
    Write-Host "   turning off task $($_.TaskName)"
    Disable-ScheduledTask -TaskName $_.TaskName -TaskPath $_.TaskPath -ErrorAction SilentlyContinue | Out-Null
  }
  Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($p, 'OrdinalIgnoreCase') } | ForEach-Object {
    Write-Host "   closing $($_.Name) (runs from the folder)"
    Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
  }
  $shell = $false
  foreach ($proc in Get-Process -ErrorAction SilentlyContinue) {
    $mods = $null
    try { $mods = @($proc.Modules | Where-Object { $_.FileName -and $_.FileName.StartsWith($p, 'OrdinalIgnoreCase') }) } catch { continue }
    if (-not $mods.Count) { continue }
    if ($proc.ProcessName -eq 'explorer') { $shell = $true; continue }
    Write-Host ('   closing {0} (it loaded {1})' -f $proc.ProcessName, (Split-Path $mods[0].FileName -Leaf))
    Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
  }
  if ($shell) {
    Get-ChildItem -LiteralPath $Path -Recurse -Filter *.dll -Force -ErrorAction SilentlyContinue | ForEach-Object { [void](Invoke-Quiet ('regsvr32 /u /s "' + $_.FullName + '"')) }
    Write-Host '   restarting Explorer (it had a shell extension from this folder loaded; the taskbar comes back in a moment)'
    Get-Process explorer -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    $script:restartExplorer = $true
  }
  Start-Sleep -Seconds 2
}

# Starts Explorer again when Stop-FolderUsers closed it.
function Restore-Explorer {
  if ($script:restartExplorer) { Start-Sleep -Seconds 1; if (-not (Get-Process explorer -ErrorAction SilentlyContinue)) { Start-Process explorer.exe } }
  $script:restartExplorer = $false
}

# Deletes every file it can and marks the others (in use) for deletion at the next restart. Returns how many wait.
function Remove-AtRestart([string]$Path) {
  if (-not ('AppInv.Native' -as [type])) {
    Add-Type -Namespace AppInv -Name Native -MemberDefinition '[DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern bool MoveFileEx(string a, string b, int f);'
  }
  $left = 0
  $items = @(Get-ChildItem -LiteralPath $Path -Recurse -Force -ErrorAction SilentlyContinue | Sort-Object { $_.FullName.Length } -Descending) + @(Get-Item -LiteralPath $Path -Force)
  foreach ($i in $items) {
    try { Remove-Item -LiteralPath $i.FullName -Force -Recurse -ErrorAction Stop }
    catch { if ([AppInv.Native]::MoveFileEx($i.FullName, $null, 4)) { $left++ } }
  }
  return $left
}
