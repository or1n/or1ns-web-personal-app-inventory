# App Inventory clean-up library: Command lines, MSI, folder rights, the Recycle Bin, locked folders and deletion at restart.
# Pasted into every generated script by server/script.mjs; plain PowerShell 5.1 (tested by tests/powershell.test.mjs).

# Runs an uninstall command line exactly as the program recorded it (through cmd, like Windows does), with its
# output in this window and its activity measured every second.
function Invoke-CommandLine([string]$CommandLine, [int[]]$Ok = @(0, 1641, 3010)) {
  $code = Invoke-Watched $env:ComSpec @() -RawArgs ('/d /s /c "' + $CommandLine + '"') -Phase 'running the uninstaller' -WaitChildren
  Assert-ExitCode $code $Ok
}

# Windows Installer removes a program silently; its activity is measured every second.
function Invoke-MsiUninstall([string]$Guid) {
  $code = Invoke-Watched 'msiexec.exe' @('/x', $Guid, '/qn', '/norestart') -Phase 'Windows Installer is removing it' -WaitChildren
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
  # /L: a link inside the folder is changed itself, never what it points to.
  Invoke-Quiet ('icacls "' + $Path + '" /setowner *S-1-5-32-544 /T /C /L /Q')
  Invoke-Quiet ('icacls "' + $Path + '" /grant *S-1-5-32-544:(OI)(CI)F /T /C /L /Q')
}

# True for a junction or symbolic link.
function Test-Link($Item) { return [bool]($Item.Attributes -band [IO.FileAttributes]::ReparsePoint) }

# Everything under a folder, without going into junctions or symbolic links (a link itself is listed).
function Get-TreeItems([string]$Path) {
  foreach ($i in @(Get-ChildItem -LiteralPath $Path -Force -ErrorAction SilentlyContinue)) {
    $i
    if ($i.PSIsContainer -and -not (Test-Link $i)) { Get-TreeItems $i.FullName }
  }
}

$script:restartExplorer = $false

# Runs a command line through cmd with all its output discarded; never throws. Returns the exit code.
function Invoke-Quiet([string]$CommandLine) {
  $p = Start-Process -FilePath $env:ComSpec -ArgumentList ('/d /c "' + $CommandLine + ' >nul 2>&1"') -NoNewWindow -Wait -PassThru
  return $p.ExitCode
}

function Move-ToRecycleBin([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) { Write-Host '   already gone'; return }
  if (Test-Link (Get-Item -LiteralPath $Path -Force)) { throw 'The folder is a link to another folder, so it was left alone. Remove it yourself.' }
  Add-Type -AssemblyName Microsoft.VisualBasic
  # Owners and rights are changed only after Windows refuses (plan B).
  Set-TaskPhase 'moving it to the Recycle Bin'
  try {
    # Windows shows its own progress; a folder too big for the Recycle Bin is asked about first.
    [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($Path, 'AllDialogs', 'SendToRecycleBin', 'ThrowException')
  } catch {
    # B: something holds files open (its service or program). Stop what runs from the folder, take ownership with
    # takeown as well, clear read-only flags, and try again.
    Write-Host "   refused ($($_.Exception.Message)). Plan B: stopping what runs from it and taking ownership..." -ForegroundColor DarkYellow
    Stop-FolderUsers $Path
    [void](Invoke-Quiet ('takeown /F "' + $Path + '" /R /SKIPSL /A /D Y'))
    Grant-AdminAccess $Path
    Get-TreeItems $Path | Where-Object { -not (Test-Link $_) } | ForEach-Object { try { $_.Attributes = 'Normal' } catch { } }
    try {
      try { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($Path, 'OnlyErrorDialogs', 'SendToRecycleBin', 'ThrowException') }
      finally { Restore-Explorer }
    } catch {
      # C: a permanent delete (no Recycle Bin), so only when you type it; files in use go at the next restart.
      Write-Host "   still refused ($($_.Exception.Message))." -ForegroundColor DarkYellow
      $answer = ''
      try { $answer = Read-Host "   Type DELETE to delete $Path permanently (not to the Recycle Bin), or press Enter to keep it" } catch { }
      if ($answer -cne 'DELETE') { throw 'The folder is still there: it was kept, not deleted permanently.' }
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
    Get-TreeItems $Path | Where-Object { -not $_.PSIsContainer -and $_.Name -like '*.dll' } | ForEach-Object { [void](Invoke-Quiet ('regsvr32 /u /s "' + $_.FullName + '"')) }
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
  $items = @(Get-TreeItems $Path | Sort-Object { $_.FullName.Length } -Descending) + @(Get-Item -LiteralPath $Path -Force)
  foreach ($i in $items) {
    # Deepest first and never recursive: a link is removed itself, its target stays.
    try {
      if (-not (Test-Link $i)) { $i.Attributes = 'Normal' }
      if ($i.PSIsContainer) { [IO.Directory]::Delete($i.FullName, $false) } else { [IO.File]::Delete($i.FullName) }
    }
    catch { if ([AppInv.Native]::MoveFileEx($i.FullName, $null, 4)) { $left++ } }
  }
  return $left
}
