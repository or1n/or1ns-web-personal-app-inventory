# App Inventory clean-up library: Drivers (Windows Update, Update Catalog, vendor tools, removal), services and startup items.
# Pasted into every generated script by server/script.mjs; plain PowerShell 5.1 (tested by tests/powershell.test.mjs).

# Installs driver updates from Windows Update: one (by its update ID) or every driver offered. A: online search;
# B: the Windows Update service is restarted and asked again (0x80072EFD: it cannot reach Microsoft, often a firewall
# such as simplewall blocking svchost); C: says where to do it by hand.
function Install-DriverUpdates([string]$UpdateId) {
  $session = New-Object -ComObject Microsoft.Update.Session
  $found = $null
  foreach ($try in 1, 2) {
    try {
      Set-TaskPhase 'asking Windows Update for drivers'
      $s = $session.CreateUpdateSearcher(); $s.Online = $true
      $found = $s.Search("IsInstalled=0 and Type='Driver' and IsHidden=0")
      break
    } catch {
      $code = '0x{0:X8}' -f $_.Exception.HResult
      if ($try -eq 1) { Write-Host "   Windows Update did not answer ($code). Plan B: restarting its service and asking again..." -ForegroundColor DarkYellow; Restart-Service wuauserv -Force -ErrorAction SilentlyContinue; Start-Sleep -Seconds 5; continue }
      throw "Windows Update cannot reach Microsoft ($code). If a firewall such as simplewall runs, allow 'Windows Update' (svchost.exe, service wuauserv) and 'Delivery Optimization', then run this again. By hand: Settings > Windows Update > Advanced options > Optional updates > Driver updates."
    }
  }
  $todo = New-Object -ComObject Microsoft.Update.UpdateColl
  foreach ($u in $found.Updates) { if (-not $UpdateId -or $u.Identity.UpdateID -eq $UpdateId) { if (-not $u.EulaAccepted) { $u.AcceptEula() }; [void]$todo.Add($u); Write-Host "   $($u.Title)" } }
  if ($todo.Count -eq 0) { Write-Host '   Windows Update has no newer driver for it any more (already installed).' -ForegroundColor Cyan; return }
  Set-TaskPhase ('downloading {0} driver(s)' -f $todo.Count)
  $d = $session.CreateUpdateDownloader(); $d.Updates = $todo; [void]$d.Download()
  Set-TaskPhase ('installing {0} driver(s)' -f $todo.Count)
  $i = $session.CreateUpdateInstaller(); $i.Updates = $todo; $r = $i.Install()
  for ($k = 0; $k -lt $todo.Count; $k++) { $res = $r.GetUpdateResult($k).ResultCode; Write-Host ('   {0}: {1}' -f $todo.Item($k).Title, @('not started', 'in progress', 'installed', 'installed with errors', 'failed', 'cancelled')[$res]) }
  if ($r.RebootRequired) { Write-Host '   Restart Windows to finish.' -ForegroundColor Cyan }
  if ($r.ResultCode -ge 4) { throw 'Windows Update could not install every driver (see above). Try Settings > Windows Update > Optional updates.' }
}

# Searches the Microsoft Update Catalog (its website, which also works through a VPN that blocks the Windows Update
# service) by hardware ID, most precise first; returns the newest driver newer than $Installed, or $null.
function Find-CatalogDriver([string]$HardwareId, [string]$Installed) {
  $ids = @($HardwareId)
  if ($HardwareId -match '^(.*?&(DEV|PID)_[0-9A-F]+)') { $ids += $Matches[1] }
  $have = $null; try { $have = [version]$Installed } catch { }
  foreach ($q in ($ids | Select-Object -Unique)) {
    Set-TaskPhase "searching the Update Catalog for $q"
    try { $h = (Invoke-WebRequest ('https://www.catalog.update.microsoft.com/Search.aspx?q=' + [uri]::EscapeDataString($q)) -UseBasicParsing -TimeoutSec 60).Content } catch { Write-Host "   the Update Catalog did not answer: $($_.Exception.Message)" -ForegroundColor DarkYellow; return $null }
    $items = foreach ($m in [regex]::Matches($h, "id='([0-9a-f-]{36})_link'[^>]*>\s*([^<]+?)\s*</a>")) {
      $v = [regex]::Match($m.Groups[2].Value, '\d+(\.\d+){1,3}\s*$').Value.Trim()
      if ($v) { [pscustomobject]@{ id = $m.Groups[1].Value; title = $m.Groups[2].Value.Trim(); version = [version]$v } }
    }
    $best = @($items | Sort-Object version -Descending)[0]
    if ($best) {
      if ($have -and $best.version -le $have) { Write-Host ("   newest in the Update Catalog: {0}; installed {1} is the same or newer." -f $best.title, $Installed) -ForegroundColor Cyan; return $null }
      return $best
    }
  }
  Write-Host '   the Update Catalog has no driver for this hardware.' -ForegroundColor Cyan
  return $null
}

# Downloads a catalog driver (.cab), unpacks it and installs it with pnputil.
function Install-CatalogDriver($Item) {
  $body = 'updateIDs=' + [uri]::EscapeDataString('[{"size":0,"languages":"","uidInfo":"' + $Item.id + '","updateID":"' + $Item.id + '"}]')
  $dl = (Invoke-WebRequest 'https://www.catalog.update.microsoft.com/DownloadDialog.aspx' -Method Post -Body $body -ContentType 'application/x-www-form-urlencoded' -UseBasicParsing).Content
  $url = [regex]::Match($dl, "https?://[^'\x22]+?\.cab").Value
  if (-not $url) { throw 'the Update Catalog gave no download link' }
  $dir = Join-Path $work ('driver-' + $Item.id.Substring(0, 8))
  New-Item -ItemType Directory -Path $dir -Force | Out-Null
  $cab = Join-Path $dir 'driver.cab'
  Set-TaskPhase "downloading $($Item.title)"
  Invoke-WebRequest $url -OutFile $cab -UseBasicParsing
  Set-TaskPhase 'unpacking'
  [void](Invoke-Quiet ('expand.exe -F:* "' + $cab + '" "' + $dir + '"'))
  Set-TaskPhase 'installing with pnputil'
  $out = & pnputil.exe /add-driver (Join-Path $dir '*.inf') /subdirs /install 2>&1
  $out | Select-Object -Last 4 | ForEach-Object { Write-Host "   $_" }
  if ($LASTEXITCODE -notin @(0, 3010, 259)) { throw "pnputil could not install it (exit code $LASTEXITCODE)" }
  if ($LASTEXITCODE -eq 3010) { Write-Host '   Restart Windows to finish.' -ForegroundColor Cyan }
}

# One driver, the best way that works: A Windows Update (its offer for this hardware), B the Update Catalog,
# C the vendor's tool through winget, D the vendor's page (named, for you to do).
function Update-OneDriver([string]$HardwareId, [string]$Installed, [string]$Device, [string]$WingetId, [string]$WingetName, [string]$Page) {
  try {
    $s = (New-Object -ComObject Microsoft.Update.Session).CreateUpdateSearcher(); $s.Online = $true
    $r = $s.Search("IsInstalled=0 and Type='Driver' and IsHidden=0")
    $hit = @($r.Updates | Where-Object { $_.DriverHardwareID -and $HardwareId.StartsWith($_.DriverHardwareID, 'OrdinalIgnoreCase') })
    if ($hit.Count) { Install-DriverUpdates $hit[0].Identity.UpdateID; return }
    Write-Host '   A: Windows Update has no newer driver for it.'
  } catch { Write-Host ('   A: Windows Update cannot be reached (0x{0:X8}, a VPN or firewall). Plan B: the Update Catalog website...' -f $_.Exception.HResult) -ForegroundColor DarkYellow }
  $item = Find-CatalogDriver $HardwareId $Installed
  if ($item) { Write-Host "   B: $($item.title)"; Install-CatalogDriver $item; return }
  if ($WingetId) { Write-Host "   C: $WingetName checks the vendor's newest driver..." -ForegroundColor DarkYellow; Install-DriverTool $WingetId $WingetName; return }
  if ($Page) { Write-Host "   D: nothing newer to install automatically. The vendor's page: $Page" -ForegroundColor Cyan; return }
  Write-Host '   No newer driver found by Windows Update or the Update Catalog: it is up to date as far as Microsoft knows.' -ForegroundColor Cyan
}

# Removes a third-party driver package (oemNN.inf) from its devices and the driver store, after exporting a backup.
function Remove-DriverPackage([string]$Inf) {
  $bak = Join-Path $work ('driver-backup-' + $Inf)
  New-Item -ItemType Directory -Path $bak -Force | Out-Null
  [void](Invoke-Quiet ('pnputil /export-driver ' + $Inf + ' "' + $bak + '"'))
  Write-Host "   backup: $bak (reinstall with: pnputil /add-driver ""$bak\*.inf"" /install)"
  $out = & pnputil.exe /delete-driver $Inf /uninstall /force 2>&1
  $out | Select-Object -Last 3 | ForEach-Object { Write-Host "   $_" }
  if ($LASTEXITCODE -notin @(0, 3010)) { throw "pnputil could not remove $Inf (exit code $LASTEXITCODE)" }
}

# Stops a service and sets it to Disabled; its start type before is written to the log so it can be set back.
function Disable-ServiceSafe([string]$Name) {
  $svc = Get-CimInstance Win32_Service -Filter "Name='$($Name -replace "'", "''")'" -ErrorAction SilentlyContinue
  if (-not $svc) { $svc = Get-CimInstance Win32_SystemDriver -Filter "Name='$($Name -replace "'", "''")'" -ErrorAction SilentlyContinue }
  if (-not $svc) { Write-Host '   already gone'; return }
  Write-Host "   was: $($svc.StartMode), $($svc.State) (set back with: sc.exe config $Name start= $(@{ Auto = 'auto'; Manual = 'demand'; Boot = 'boot'; System = 'system' }[[string]$svc.StartMode]))"
  [void](Invoke-Quiet ('sc.exe stop "' + $Name + '"'))
  $code = Invoke-Quiet ('sc.exe config "' + $Name + '" start= disabled')
  if ($code -ne 0) { throw "sc.exe could not disable it (exit code $code)" }
}

# Stops and deletes a service after a .reg backup of its settings.
function Remove-ServiceSafe([string]$Name) {
  $key = 'HKEY_LOCAL_MACHINE\SYSTEM\CurrentControlSet\Services\' + $Name
  if (-not (Test-Path -LiteralPath ('Registry::' + $key))) { Write-Host '   already gone'; return }
  $file = Join-Path $work ('backup-service-' + ($Name -replace '[\\/:*?"<>| ]', '_') + '.reg')
  & reg.exe export $key $file /y | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'could not back up the service, so it was not deleted' }
  Write-Host "   backup: $file"
  [void](Invoke-Quiet ('sc.exe stop "' + $Name + '"'))
  Start-Sleep -Seconds 2
  $code = Invoke-Quiet ('sc.exe delete "' + $Name + '"')
  if ($code -ne 0) { throw "sc.exe could not delete it (exit code $code)" }
  Write-Host '   deleted (fully gone after a restart if it was still running)'
}

# Installs (or updates) a vendor's driver tool with winget, then opens it so it can check this PC's drivers.
function Install-DriverTool([string]$Id, [string]$Name) {
  $common = @('--silent', '--accept-package-agreements', '--accept-source-agreements', '--disable-interactivity')
  Invoke-Winget (@('install', '--id', $Id, '--exact') + $common)
  $info = Get-WingetInfo $script:wingetCode
  if ($info[0] -notin @('ok', 'note')) {
    Write-Host "   $($info[1]) Plan B: updating the installed copy..." -ForegroundColor DarkYellow
    Invoke-Winget (@('upgrade', '--id', $Id, '--exact') + $common)
    $info = Get-WingetInfo $script:wingetCode
    if ($info[0] -notin @('ok', 'note')) { throw ($info[1] + ' Install ' + $Name + ' from the vendor''s page (App Inventory links it).') }
  }
  Write-Host "   $Name is installed: open it to install the drivers it finds (Intel's opens in the browser)." -ForegroundColor Cyan
}

# Turns a startup item off or on the way Task Manager does: its StartupApproved value (first byte 3 = off, 2 = on).
# The item itself stays, so turning it on again restores it exactly.
function Set-StartupItem([string]$Key, [string]$Name, [bool]$On) {
  $path = 'Registry::' + ($Key -replace '^HKLM\\', 'HKEY_LOCAL_MACHINE\' -replace '^HKCU\\', 'HKEY_CURRENT_USER\')
  if (-not (Test-Path -LiteralPath $path)) { New-Item -Path $path -Force | Out-Null }
  $bytes = New-Object byte[] 12
  $bytes[0] = $(if ($On) { 2 } else { 3 })
  if (-not $On) { [BitConverter]::GetBytes([DateTime]::Now.ToFileTimeUtc()).CopyTo($bytes, 4) }
  Set-ItemProperty -LiteralPath $path -Name $Name -Value $bytes -Type Binary
  Write-Host ('   {0} (Task Manager > Startup apps shows the same)' -f $(if ($On) { 'on' } else { 'off' }))
}
