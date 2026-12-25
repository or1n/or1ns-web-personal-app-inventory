# App Inventory clean-up library: Log lines, the progress bar, watched processes and one step with its result.
# Pasted into every generated script by server/script.mjs; plain PowerShell 5.1 (tested by tests/powershell.test.mjs).

function Write-Line([string]$Text, [string]$Color = 'Gray') {
  $line = '[{0}] {1}' -f (Get-Date -Format 'HH:mm:ss'), $Text
  Write-Host $line -ForegroundColor $Color
  Send-Report @{ lines = @($line) }
}

# ---- Live status: every second, two progress bars at the top of this window (the whole run, and the task now
# running) and status.json next to the log, which App Inventory's page reads. Nothing runs hidden: every program's
# own output is shown here line by line, and its download, speed and time left are measured while it runs.
$script:statusFile = Join-Path $work $(if ($AdminPart) { 'status-admin.json' } else { 'status.json' })
$script:taskTimes = New-Object System.Collections.Generic.List[double]
$script:task = $null
$script:lastReport = [DateTime]::MinValue

function Format-Bytes([double]$Bytes) {
  if ($Bytes -ge 1GB) { return '{0:N2} GB' -f ($Bytes / 1GB) }
  if ($Bytes -ge 1MB) { return '{0:N1} MB' -f ($Bytes / 1MB) }
  if ($Bytes -ge 1KB) { return '{0:N0} KB' -f ($Bytes / 1KB) }
  return '{0:N0} B' -f $Bytes
}

function Format-Time([double]$Seconds) {
  if ([double]::IsNaN($Seconds) -or [double]::IsInfinity($Seconds) -or $Seconds -lt 0) { return '?' }
  $t = [TimeSpan]::FromSeconds([Math]::Round($Seconds))
  if ($t.TotalHours -ge 1) { return '{0}:{1:00}:{2:00}' -f [int][Math]::Floor($t.TotalHours), $t.Minutes, $t.Seconds }
  return '{0}:{1:00}' -f [int][Math]::Floor($t.TotalMinutes), $t.Seconds
}

# The task now running: its name, phase ("downloading", "installing"), percentage ($null = not known), details and speed.
function Start-Task([string]$Name) {
  $script:task = @{ Name = $Name; Phase = 'starting'; Pct = $null; Detail = ''; Speed = ''; EtaS = $null; Started = [DateTime]::Now; PhaseStarted = [DateTime]::Now }
  Show-Status
}

function Set-TaskPhase([string]$Phase) {
  if (-not $script:task -or $script:task.Phase -eq $Phase) { return }
  $script:task.Phase = $Phase
  $script:task.PhaseStarted = [DateTime]::Now
  Write-Line ('       now: {0}' -f $Phase) 'DarkCyan'
}

function Show-Status {
  $t = $script:task
  if (-not $t) { return }
  $now = [DateTime]::Now
  $taskElapsed = ($now - $t.Started).TotalSeconds
  # Time left: measured when the task knows it (a download), otherwise the average of the tasks done so far.
  $avg = if ($script:taskTimes.Count) { ($script:taskTimes | Measure-Object -Average).Average } else { 40 }
  $taskLeft = if ($null -ne $t.EtaS) { [double]$t.EtaS } else { [Math]::Max(3, $avg - $taskElapsed) }
  $known = $null -ne $t.Pct
  $taskPct = if ($known) { [double]$t.Pct } else { [Math]::Min(95, 100 * $taskElapsed / [Math]::Max(1, $taskElapsed + $taskLeft)) }
  $after = $script:stepTotal - $script:stepNo
  $overallLeft = $taskLeft + $avg * $after
  $overall = [int][Math]::Min(100, 100 * (($script:stepNo - 1) + $taskPct / 100) / [Math]::Max(1, $script:stepTotal))
  $elapsed = $script:watch.Elapsed.TotalSeconds
  $parts = @($t.Phase, $t.Detail, $t.Speed) | Where-Object { $_ }
  Write-Progress -Id 0 -Activity ('App Inventory: {0} task(s)' -f $script:stepTotal) -PercentComplete $overall -Status ('Task {0} of {1}, {2} more after this · overall {3}% · {4} so far · about {5} left' -f $script:stepNo, $script:stepTotal, $after, $overall, (Format-Time $elapsed), (Format-Time $overallLeft))
  Write-Progress -Id 1 -ParentId 0 -Activity $t.Name -PercentComplete ([int]$taskPct) -Status ('{0}%{1} · {2} · {3} in this task · about {4} left' -f [int]$taskPct, $(if ($known) { '' } else { ' (estimate)' }), ($parts -join ' · '), (Format-Time $taskElapsed), (Format-Time $taskLeft))
  $st = [ordered]@{
    task = $script:stepNo; tasks = $script:stepTotal; tasksLeft = $after; name = $t.Name; phase = $t.Phase; detail = $t.Detail; speed = $t.Speed
    taskPct = [Math]::Round($taskPct, 1); taskPctKnown = $known; taskLeftS = [int]$taskLeft; overallPct = $overall; overallLeftS = [int]$overallLeft
    elapsedS = [int]$elapsed; at = (Get-Date).ToString('o')
  }
  try { $st | ConvertTo-Json -Compress | Set-Content -LiteralPath $script:statusFile -Encoding UTF8 } catch { }
  if ($script:reportUrl -and ($now - $script:lastReport).TotalSeconds -ge 2) { $script:lastReport = $now; Send-Report @{ status = $st } }
}

# Arguments for a program as one command line, quoted where needed (names with spaces).
function Join-Args([string[]]$Arguments) {
  return ($Arguments | ForEach-Object { if ($_ -match '[\s"]') { '"' + ($_ -replace '"', '\"') + '"' } else { $_ } }) -join ' '
}

function ConvertTo-Bytes([string]$Value, [string]$Unit) {
  $n = [double]::Parse(($Value -replace ',', '.'), [Globalization.CultureInfo]::InvariantCulture)
  switch ($Unit.ToUpperInvariant()) { 'GB' { return $n * 1GB } 'MB' { return $n * 1MB } 'KB' { return $n * 1KB } default { return $n } }
}

# A line that is a progress bar ("████▒▒  45.0 MB / 257 MB", "  37%", a spinner): read it, do not print it.
function Read-ProgressLine([string]$Line, $S) {
  $m = [regex]::Match($Line, '([\d.,]+)\s*(B|KB|MB|GB)\s*/\s*([\d.,]+)\s*(B|KB|MB|GB)')
  if ($m.Success) {
    try { $S.Done = ConvertTo-Bytes $m.Groups[1].Value $m.Groups[2].Value; $S.Total = ConvertTo-Bytes $m.Groups[3].Value $m.Groups[4].Value } catch { }
    return $true
  }
  $p = [regex]::Match($Line, '^[^0-9]{0,60}?(\d{1,3}(?:[.,]\d+)?)\s*%\s*$')
  if ($p.Success) { $S.PctOnly = [double]($p.Groups[1].Value -replace ',', '.'); return $true }
  return ($Line -match '^[-\\|/]$' -or $Line -match '^[\s\u2580-\u259F\u25A0]+$')
}

# The new output of a running program: each line printed as it comes, progress bars read, phases noticed.
function Read-Output([string]$Path, $S, [string]$Key, [bool]$Winget) {
  if (-not (Test-Path -LiteralPath $Path)) { return }
  $n = 0
  try {
    $fs = [IO.File]::Open($Path, 'Open', 'Read', 'ReadWrite')
    try {
      if ($fs.Length -le $S[$Key]) { return }
      $fs.Position = $S[$Key]
      $buf = New-Object byte[] ([int]($fs.Length - $S[$Key]))
      $n = $fs.Read($buf, 0, $buf.Length)
      $S[$Key] += $n
    } finally { $fs.Dispose() }
  } catch { return }
  if ($n -le 0) { return }
  $text = $S[$Key + 'Rest'] + ([Text.Encoding]::UTF8.GetString($buf, 0, $n) -replace (([char]27) + '\[[0-9;?]*[A-Za-z]'), '')
  $parts = @($text -split '[\r\n]')
  $S[$Key + 'Rest'] = $parts[-1]
  if ($parts.Count -gt 1) {
    foreach ($raw in $parts[0..($parts.Count - 2)]) {
      $line = $raw.Trim()
      if (-not $line -or (Read-ProgressLine $line $S)) { continue }
      Write-Host "   $line"
      if ($Winget) {
        if ($line -match '^Found ') { Set-TaskPhase 'found the package' }
        elseif ($line -match '^Downloading ') { Set-TaskPhase 'downloading' }
        elseif ($line -match 'verified installer hash') { Set-TaskPhase 'download verified' }
        elseif ($line -match 'Starting package install') { Set-TaskPhase 'installing' }
        elseif ($line -match 'Starting package uninstall') { Set-TaskPhase 'uninstalling' }
        elseif ($line -match '^Successfully (installed|uninstalled)') { Set-TaskPhase 'finishing' }
      }
    }
  }
  # The bar being drawn now has no line end yet: read it too, so the numbers are live.
  if ($S[$Key + 'Rest'].Trim()) { [void](Read-ProgressLine $S[$Key + 'Rest'].Trim() $S) }
}

# How much the program and the programs it started read and write per second (installers, uninstallers).
function Update-Io([int]$RootId, $S) {
  try { $all = @(Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name, ReadTransferCount, WriteTransferCount -ErrorAction Stop) } catch { return }
  $ids = New-Object 'System.Collections.Generic.HashSet[int]'
  [void]$ids.Add($RootId)
  do { $added = $false; foreach ($x in $all) { if ($ids.Contains([int]$x.ParentProcessId) -and $ids.Add([int]$x.ProcessId)) { $added = $true } } } while ($added)
  $tree = @($all | Where-Object { $ids.Contains([int]$_.ProcessId) })
  # Summed by hand: Measure-Object -Sum fails ("property 'Sum' cannot be found") when a process has no counters.
  $io = 0.0
  foreach ($x in $tree) { try { $io += [double]$x.WriteTransferCount + [double]$x.ReadTransferCount } catch { } }
  $now = [DateTime]::Now
  if ($S.IoAt) { $dt = ($now - $S.IoAt).TotalSeconds; if ($dt -gt 0) { $S.IoSpeed = [Math]::Max(0, ($io - $S.IoBytes) / $dt) } }
  $S.IoAt = $now
  $S.IoBytes = $io
  $S.Children = (@($tree | Where-Object { $_.ProcessId -ne $RootId } | ForEach-Object { $_.Name }) | Select-Object -Unique) -join ', '
}

# What the task shows now, from what was measured: a download's size, speed and time left; then the installer at work.
function Update-TaskFromRun($S, [bool]$Winget) {
  $t = $script:task
  $now = [DateTime]::Now
  $phaseElapsed = ($now - $t.PhaseStarted).TotalSeconds
  if ($Winget -and $S.Total -and $t.Phase -in @('downloading', 'found the package', 'starting')) {
    if ($null -ne $S.LastBytes) {
      $dt = ($now - $S.LastAt).TotalSeconds
      if ($dt -gt 0) { $inst = ($S.Done - $S.LastBytes) / $dt; $S.Speed = if ($null -eq $S.Speed) { $inst } else { 0.6 * $S.Speed + 0.4 * $inst } }
    }
    $S.LastBytes = $S.Done
    $S.LastAt = $now
    $t.Detail = '{0} of {1}' -f (Format-Bytes $S.Done), (Format-Bytes $S.Total)
    $t.Speed = if ($S.Speed -gt 0) { 'download {0}/s' -f (Format-Bytes $S.Speed) } else { '' }
    $t.Pct = [Math]::Min(60, 60 * $S.Done / [Math]::Max(1, $S.Total))
    $t.EtaS = if ($S.Speed -gt 0) { ($S.Total - $S.Done) / $S.Speed + 30 } else { $null }
    return
  }
  # Installing, uninstalling or a program's own uninstaller: the time is estimated, the disk activity is measured.
  $busy = if ($S.Children) { "running $($S.Children)" } else { '' }
  $t.Detail = $busy
  $t.Speed = if ($S.IoSpeed -ge 64KB) { 'disk {0}/s' -f (Format-Bytes $S.IoSpeed) } else { '' }
  if ($Winget -and $t.Phase -in @('installing', 'download verified', 'finishing')) {
    $t.Pct = 60 + 40 * [Math]::Min(0.95, $phaseElapsed / 40)
    $t.EtaS = [Math]::Max(3, 40 - $phaseElapsed)
  } elseif ($null -ne $S.PctOnly) {
    $t.Pct = [Math]::Min(99, $S.PctOnly)
    $t.EtaS = $null
  } else {
    $t.Pct = $null
    $t.EtaS = $null
  }
}

# The programs still running that a process started, directly or through others. Pure: $All is a process list
# (ProcessId, ParentProcessId, Name, CreationDate), $Seen keeps the ids found so far, also of parents that have ended.
# Browsers and Explorer (an uninstaller's "goodbye" page) are not waited for.
function Get-Descendants($All, [int]$RootId, [datetime]$Since, [System.Collections.Generic.HashSet[int]]$Seen) {
  [void]$Seen.Add($RootId)
  $new = @($All | Where-Object { $_.CreationDate -ge $Since -and $_.Name -notmatch '^(explorer|msedge|chrome|firefox|opera|brave|iexplore|conhost)\.exe$' })
  do { $added = $false; foreach ($x in $new) { if ($Seen.Contains([int]$x.ParentProcessId) -and $Seen.Add([int]$x.ProcessId)) { $added = $true } } } while ($added)
  return @($new | Where-Object { [int]$_.ProcessId -ne $RootId -and $Seen.Contains([int]$_.ProcessId) })
}

# Many uninstallers start a copy of themselves and end at once: wait until what they started has ended too.
function Wait-Descendants([int]$RootId, [datetime]$Since, [System.Collections.Generic.HashSet[int]]$Seen, [int]$TimeoutSeconds = 1800) {
  $clock = [Diagnostics.Stopwatch]::StartNew()
  while ($true) {
    $all = @(Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name, CreationDate -ErrorAction Stop)
    $live = @(Get-Descendants $all $RootId $Since $Seen)
    if (-not $live.Count) { return }
    if ($clock.Elapsed.TotalSeconds -ge $TimeoutSeconds) { throw "$($live[0].Name) is still running. Nothing else was removed; run this step again when it has finished." }
    Set-TaskPhase "waiting for $($live[0].Name)"
    Show-Status
    Start-Sleep -Seconds 1
  }
}

# Runs a program with its output in this window and its progress measured every second. Returns its exit code.
function Invoke-Watched([string]$File, [string[]]$Arguments, [switch]$Winget, [string]$Phase = '', [string]$RawArgs = '', [switch]$WaitChildren) {
  $id = [guid]::NewGuid().ToString('N').Substring(0, 8)
  $out = Join-Path $work "out-$id.txt"
  $err = Join-Path $work "err-$id.txt"
  if ($Phase) { Set-TaskPhase $Phase }
  $argLine = if ($RawArgs) { $RawArgs } else { Join-Args $Arguments }
  $p = Start-Process -FilePath $File -ArgumentList $argLine -NoNewWindow -PassThru -RedirectStandardOutput $out -RedirectStandardError $err
  $null = $p.Handle
  $S = @{ Out = 0; OutRest = ''; Err = 0; ErrRest = ''; Done = $null; Total = $null; PctOnly = $null; LastBytes = $null; LastAt = $null; Speed = $null; IoAt = $null; IoBytes = 0; IoSpeed = 0; Children = '' }
  $seen = New-Object 'System.Collections.Generic.HashSet[int]'
  $since = (Get-Date).AddSeconds(-5)
  while (-not $p.WaitForExit(1000)) {
    if ($WaitChildren) { [void](Get-Descendants @(Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name, CreationDate -ErrorAction SilentlyContinue) $p.Id $since $seen) }
    Read-Output $out $S 'Out' $Winget
    Read-Output $err $S 'Err' $Winget
    Update-Io $p.Id $S
    Update-TaskFromRun $S $Winget
    Show-Status
  }
  $p.WaitForExit()
  Read-Output $out $S 'Out' $Winget
  Read-Output $err $S 'Err' $Winget
  foreach ($k in 'OutRest', 'ErrRest') { if ($S[$k].Trim() -and -not (Read-ProgressLine $S[$k].Trim() $S)) { Write-Host "   $($S[$k].Trim())" } }
  if ($WaitChildren) { Wait-Descendants $p.Id $since $seen }
  Remove-Item -LiteralPath $out, $err -ErrorAction SilentlyContinue
  return $p.ExitCode
}

# The kind of failure, as a short code the page gives advice for ($script:outcomeCodes comes from js/core/outcomes.mjs).
function Get-OutcomeCode([string]$Message) {
  foreach ($o in $script:outcomeCodes) { if ($Message -match $o[1]) { return $o[0] } }
  return 'other'
}

# Every step shows its number, the overall percentage and its result in colour; while it runs, the live status.
function Invoke-Step([string]$Name, [scriptblock]$Action, [switch]$Asked) {
  $script:stepNo++
  $pct = [int](100 * ($script:stepNo - 1) / [Math]::Max(1, $script:stepTotal))
  $label = '[{0}/{1}] {2,3}%  {3}' -f $script:stepNo, $script:stepTotal, $pct, $Name
  if ($DryRun) {
    Write-Line "$label  (dry run: nothing changed)" 'Cyan'
    $script:results.Add([pscustomobject]@{ Step = $Name; Result = 'dry run: nothing changed'; Code = 'dry' })
    return
  }
  Write-Line $label 'Yellow'
  Start-Task $Name
  $taskWatch = [Diagnostics.Stopwatch]::StartNew()
  try {
    & $Action
    # -Asked: the action only opened another program's own question; the answer is not known here.
    $result = $(if ($Asked) { 'asked: confirm in the window that opened' } else { 'done' })
    $script:results.Add([pscustomobject]@{ Step = $Name; Result = $result; Code = $(if ($Asked) { 'asked' } else { 'done' }) })
    Write-Line ('       done in {0} ({1} so far)' -f (Format-Time $taskWatch.Elapsed.TotalSeconds), (Format-Time $script:watch.Elapsed.TotalSeconds)) 'Green'
  } catch {
    $code = Get-OutcomeCode $_.Exception.Message
    $script:results.Add([pscustomobject]@{ Step = $Name; Result = "failed: $($_.Exception.Message)"; Code = $code })
    Write-Line "       failed ($code): $($_.Exception.Message)" 'Red'
  }
  $script:taskTimes.Add($taskWatch.Elapsed.TotalSeconds)
  $script:task.Pct = 100
  $script:task.EtaS = 0
  Show-Status
}

function Assert-ExitCode([int]$Code, [int[]]$Ok) {
  if ($Ok -notcontains $Code) { throw "exit code $Code" }
}
