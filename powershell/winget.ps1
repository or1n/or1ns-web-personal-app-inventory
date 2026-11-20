# App Inventory clean-up library: winget and Microsoft Store: update, uninstall, exit codes.
# Pasted into every generated script by server/script.mjs; plain PowerShell 5.1 (tested by tests/powershell.test.mjs).

function Get-WingetInfo([int]$Code) {
  if ($script:wingetCodes.ContainsKey($Code)) { return $script:wingetCodes[$Code] }
  $hex = '0x{0:X8}' -f $Code
  return @('fail', "winget stopped with code $Code ($hex). Run 'winget error $hex' for details.")
}

# Runs winget with its output on screen and its download measured; the exit code is kept in $script:wingetCode.
function Invoke-Winget([string[]]$Arguments) {
  $exe = (Get-Command winget -ErrorAction SilentlyContinue).Source
  if (-not $exe) { throw 'winget is not installed on this PC (install "App Installer" from the Microsoft Store).' }
  $script:wingetCode = Invoke-Watched $exe $Arguments -Winget -Phase ('asking winget ({0})' -f $Arguments[0])
}

function Assert-Winget([int]$Code) {
  $info = Get-WingetInfo $Code
  if ($info[0] -eq 'note') { Write-Host "   $($info[1])" -ForegroundColor Cyan; return }
  if ($info[0] -ne 'ok') { throw $info[1] }
}

# One update, with what to do about each answer winget can give.
function Update-WingetPackage([string]$Id, [string]$ListedName) {
  $common = @('--silent', '--accept-package-agreements', '--accept-source-agreements', '--disable-interactivity')
  Invoke-Winget (@('upgrade', '--id', $Id, '--exact') + $common)
  $info = Get-WingetInfo $script:wingetCode
  if ($info[0] -eq 'byname' -and $ListedName) {
    Write-Host ("   {0} Trying the name winget lists it under: {1}" -f $info[1], $ListedName) -ForegroundColor DarkYellow
    Invoke-Winget (@('upgrade', '--name', $ListedName, '--exact') + $common)
    $info = Get-WingetInfo $script:wingetCode
  }
  if ($info[0] -eq 'retry') {
    Write-Host ("   {0} Trying once more in 20 seconds..." -f $info[1]) -ForegroundColor DarkYellow
    Start-Sleep -Seconds 20
    Invoke-Winget (@('upgrade', '--id', $Id, '--exact') + $common)
    $info = Get-WingetInfo $script:wingetCode
  }
  if ($info[0] -eq 'retry') {
    # Plan C: a fresh install over the old one (winget downloads again, sometimes from another address).
    Write-Host ("   {0} Plan C: installing the newest version over the old one..." -f $info[1]) -ForegroundColor DarkYellow
    Invoke-Winget (@('install', '--id', $Id, '--exact', '--force') + $common)
    $info = Get-WingetInfo $script:wingetCode
    if ($info[0] -eq 'retry') {
      $page = (& winget show --id $Id --exact --accept-source-agreements 2>$null | Select-String -Pattern '^\s*(Homepage|Publisher Url|Startseite):\s*(\S+)' | Select-Object -First 1)
      $url = if ($page) { $page.Matches[0].Groups[2].Value } else { '' }
      throw ($info[1] + ' Tried three ways. Download it from the vendor' + $(if ($url) { ': ' + $url } else { "'s website." }))
    }
  }
  if ($info[0] -eq 'reinstall') {
    if (-not $AllowReinstall) { throw ($info[1] + ' Tick "Reinstall when an update needs it" in App Inventory, or run: winget uninstall --name "' + $ListedName + '"; winget install --id ' + $Id) }
    Write-Host '   The new version installs another way: uninstalling the old one, then installing the new one...' -ForegroundColor DarkYellow
    $u = Remove-WingetPackage $Id $ListedName -Quiet
    if (-not $u) { throw 'The old version could not be uninstalled (by ID, all versions or name), so nothing was changed.' }
    Invoke-Winget (@('install', '--id', $Id, '--exact') + $common)
    $info = Get-WingetInfo $script:wingetCode
    if ($info[0] -ne 'ok' -and $info[0] -ne 'note') { throw ('The old version was removed, but the new one did not install: ' + $info[1] + ' Install it with: winget install --id ' + $Id) }
  }
  if ($info[0] -eq 'note') { Write-Host "   $($info[1])" -ForegroundColor Cyan; return }
  if ($info[0] -ne 'ok') { throw $info[1] }
}

# Uninstalls with winget: A by ID, B with all its versions (0x8A150016), C by the name winget lists it under.
# Returns $true when it is gone; throws (unless -Quiet) with every attempt's answer.
function Remove-WingetPackage([string]$Id, [string]$ListedName, [switch]$Quiet) {
  $base = @('--silent', '--accept-source-agreements', '--disable-interactivity')
  $tries = @(@('uninstall', '--id', $Id, '--exact'), @('uninstall', '--id', $Id, '--exact', '--all-versions'))
  if ($ListedName) { $tries += , @('uninstall', '--name', $ListedName, '--exact', '--all-versions') }
  $why = @()
  foreach ($t in $tries) {
    Invoke-Winget ($t + $base)
    $info = Get-WingetInfo $script:wingetCode
    if ($info[0] -in @('ok', 'note')) { return $true }
    $why += $info[1]
    if ($info[0] -notin @('allversions', 'byname', 'retry', 'fail')) { break }
    Write-Host ("   {0} Trying the next way..." -f $info[1]) -ForegroundColor DarkYellow
  }
  if ($Quiet) { return $false }
  throw ('winget could not uninstall it: ' + ($why -join ' / '))
}

# Removes a Store app: A for you, B for every user (0x80073CF1: installed for another account), C the copy Windows
# keeps to install it for new users.
function Remove-StoreApp([string]$FullName) {
  $family = ($FullName -split '_')[0]
  try { Remove-AppxPackage -Package $FullName -ErrorAction Stop; return } catch { Write-Host "   for you: $($_.Exception.Message.Split([char]10)[0]) Trying for every user..." -ForegroundColor DarkYellow }
  $found = @(Get-AppxPackage -AllUsers -Name $family -ErrorAction SilentlyContinue)
  foreach ($p in $found) { try { Remove-AppxPackage -Package $p.PackageFullName -AllUsers -ErrorAction Stop } catch { Write-Host "   every user: $($_.Exception.Message.Split([char]10)[0])" -ForegroundColor DarkYellow } }
  $prov = @(Get-AppxProvisionedPackage -Online -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -eq $family })
  foreach ($p in $prov) { Remove-AppxProvisionedPackage -Online -PackageName $p.PackageName -ErrorAction SilentlyContinue | Out-Null; Write-Host '   removed the copy kept for new users' }
  if (@(Get-AppxPackage -AllUsers -Name $family -ErrorAction SilentlyContinue).Count) { throw 'Windows still lists it for some user. Remove it in Settings > Apps while signed in as that user.' }
  if (-not $found.Count -and -not $prov.Count) { Write-Host '   already gone for every user' }
}
