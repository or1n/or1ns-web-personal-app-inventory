# App Inventory clean-up library: Uninstall entries and one program's uninstall with its fallbacks.
# Pasted into every generated script by server/script.mjs; plain PowerShell 5.1 (tested by tests/powershell.test.mjs).

function Remove-UninstallEntry([string]$Key) {
  $full = $Key -replace '^HKLM\\', 'HKEY_LOCAL_MACHINE\' -replace '^HKCU\\', 'HKEY_CURRENT_USER\'
  if (-not (Test-Path -LiteralPath ('Registry::' + $full))) { Write-Host '   already gone'; return }
  $file = Join-Path $work ('backup-' + ($Key -replace '[\\/:*?"<>| ]', '_') + '.reg')
  & reg.exe export $full $file /y | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'could not back up the entry, so it was not removed' }
  Remove-Item -LiteralPath ('Registry::' + $full) -Recurse
  Write-Host "   backup: $file"
}

# Cancelled by the user (1602, 1223) or another installation is running (1618): stop and touch nothing.
function Assert-NotCancelled([string]$Why) {
  if ($Why -match 'exit code (1602|1618|1223)\b') { throw "stopped ($Why): cancelled, or another installation is running. Nothing was removed." }
}

# Runs a program's own uninstaller. Its folder and uninstall entry are removed here only when that was chosen
# (-RemoveRemains) and the uninstaller failed or left the program behind; a cancelled uninstall never removes anything.
# The folder goes to the Recycle Bin, the entry after a .reg backup.
function Invoke-Uninstall([scriptblock]$Uninstall, [string]$Folder, [string]$Key) {
  $why = ''
  try { & $Uninstall } catch { $why = $_.Exception.Message }
  Assert-NotCancelled $why
  $full = if ($Key) { 'Registry::' + ($Key -replace '^HKLM\\', 'HKEY_LOCAL_MACHINE\' -replace '^HKCU\\', 'HKEY_CURRENT_USER\') } else { '' }
  $entryLeft = $full -and (Test-Path -LiteralPath $full)
  # Ended "fine" but its programs are still in the folder: not removed either.
  $exeLeft = $Folder -and (Test-Path -LiteralPath $Folder) -and (Get-ChildItem -LiteralPath $Folder -Recurse -Filter *.exe -Force -ErrorAction SilentlyContinue | Select-Object -First 1)
  # Gone: nothing left, and either it ended fine or there was an entry to prove it.
  if (-not $entryLeft -and -not $exeLeft -and (-not $why -or $full)) { return }
  # Plan B for Creative Cloud apps (entry FLPR_24_0_6 = Animate 24.0): Adobe's own uninstaller, by its product code.
  if ($Key -match '\\([A-Z]{3,5})_(\d+)_(\d+)[^\\]*$') {
    $hd = Join-Path ${env:ProgramFiles(x86)} 'Common Files\Adobe\Adobe Desktop Common\HDBox\Uninstaller.exe'
    if (Test-Path -LiteralPath $hd) {
      Write-Line ('       plan B: Adobe''s uninstaller for {0} {1}.{2}' -f $Matches[1], $Matches[2], $Matches[3]) 'DarkYellow'
      $code = Invoke-Watched $hd @() -RawArgs ('--uninstall=1 --sapCode={0} --baseVersion={1}.{2} --platform=win64 --deleteUserPreferences=false' -f $Matches[1], $Matches[2], $Matches[3]) -Phase 'Adobe''s uninstaller is removing it' -WaitChildren
      Assert-NotCancelled "exit code $code"
      $entryLeft = $full -and (Test-Path -LiteralPath $full)
      if ($code -eq 0 -and -not $entryLeft -and -not ($Folder -and (Test-Path -LiteralPath $Folder))) { Write-Host '   removed by Adobe''s uninstaller'; return }
    }
  }
  $what = if ($why) { "the uninstaller failed ($why)" } else { 'the uninstaller ended without removing it' }
  if (-not $RemoveRemains -or (-not $Folder -and -not $Key)) {
    throw "$what. Nothing else was removed. To remove its folder and uninstall entry, tick 'Remove leftovers if an uninstall fails' and run it again."
  }
  Write-Line "       ${what}: removing what is left, as you chose" 'DarkYellow'
  if ($Folder -and (Test-Path -LiteralPath $Folder)) { Move-ToRecycleBin $Folder }
  if ($entryLeft) { Remove-UninstallEntry $Key }
  if ($Folder -match 'Adobe') { Write-Host '   For Adobe apps, Adobe''s Creative Cloud Cleaner Tool also removes their licence and sign-in leftovers: https://helpx.adobe.com/creative-cloud/kb/cc-cleaner-tool-installation-problems.html' -ForegroundColor DarkGray }
}
