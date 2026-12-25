# Collect-Inventory.ps1
# Read-only scan of this Windows PC. Prints one JSON document to stdout (schema 2).
#
# Sources (each one is listed in the output's "sources" array with what it read):
#   registry      Uninstall keys: Control Panel "Programs and Features" (64-bit, 32-bit, per user)
#   store         Microsoft Store / Appx packages for the current user, with names and publishers from each package manifest
#   winget        winget list (IDs and versions) and winget upgrade (update available)
#   startMenu     Start menu shortcuts (all users and current user), resolved to the program they start
#   folders       Folder names in Program Files, Program Files (x86), ProgramData, AppData (Local, LocalLow, Roaming)
#   services      Windows services and drivers, with the program file each one runs
#   startup       Programs that start with Windows (Run keys and Startup folders)
#   hardware      Computer, processor, memory, graphics, disks, BIOS, Windows edition and build
#
# Nothing is installed, changed or deleted. Errors in one source never stop the others.

param(
    [string]$Machine = $env:COMPUTERNAME,
    [string]$ProfileName = '',
    [string]$OutFile = '',
    [string]$LogFile = ''
)

$ErrorActionPreference = 'SilentlyContinue'
if (-not $ProfileName) { $ProfileName = $Machine }

# ---- Visible progress: a progress bar, and one line per step with the time and the overall percentage ----
# Every line also goes to the log file (when -LogFile is given), so the app can show what happened.
$script:scanWatch = [Diagnostics.Stopwatch]::StartNew()
$script:stages = @('Programs and Features (registry)', 'Steam libraries', 'Microsoft Store packages', 'winget list and upgrades',
    'Start menu shortcuts', 'Program folders', 'Services and drivers', 'Start with Windows', 'Hardware and Windows', 'Driver updates (Windows Update)', 'Folder sizes', 'Writing the scan')
$script:stageIndex = 0
if ($LogFile) { try { Start-Transcript -Path $LogFile -Append | Out-Null } catch { } }

function Write-Line([string]$Text, [string]$Color = 'Gray') {
    Write-Host ('[{0}] {1}' -f (Get-Date -Format 'HH:mm:ss'), $Text) -ForegroundColor $Color
}
function Start-Stage {
    $script:stageIndex++
    $name = $script:stages[$script:stageIndex - 1]
    $pct = [int](100 * ($script:stageIndex - 1) / $script:stages.Count)
    Write-Progress -Id 0 -Activity 'App Inventory scan (read-only)' -Status ("Step {0} of {1}: {2}" -f $script:stageIndex, $script:stages.Count, $name) -PercentComplete $pct
    Write-Line ("[step {0}/{1}] {2,3}%  {3}..." -f $script:stageIndex, $script:stages.Count, $pct, $name) 'Cyan'
}
function Stop-Stage([string]$Result) {
    Write-Line ("            done: {0}  ({1:N0} s so far)" -f $Result, $script:scanWatch.Elapsed.TotalSeconds) 'Green'
}

Write-Host ''
Write-Host '  App Inventory scan' -ForegroundColor White
Write-Host ("  Profile: {0}   Computer: {1}   Read-only: nothing is installed, changed or deleted." -f $ProfileName, $Machine) -ForegroundColor DarkGray
if ($LogFile) { Write-Host ("  Log: {0}" -f $LogFile) -ForegroundColor DarkGray }
Write-Host ''

# Folder size: walks the tree without following links, counts bytes and files.
# Stops after $maxFiles files (marked partial) so one huge folder cannot stall the scan.
# $known holds folders measured already (lower-case path -> result): a subfolder found there is added, not walked again,
# so measuring Program Files\Adobe after Program Files\Adobe\Photoshop reads every file once.
function Measure-Tree([string]$path, [hashtable]$known = @{}, [int]$maxFiles = 150000) {
    $r = [ordered]@{ bytes = [int64]0; files = 0; partial = $false; unreadable = $false; reused = 0 }
    if (-not $path -or -not [System.IO.Directory]::Exists($path)) { return [pscustomobject]@{ bytes = $null; files = $null; partial = $false; missing = $true } }
    $stack = New-Object 'System.Collections.Generic.Stack[string]'
    $stack.Push($path)
    while ($stack.Count -gt 0) {
        $dir = $stack.Pop()
        try {
            if ($dir -eq $path) { [void][System.IO.Directory]::GetFiles($path, '*', [System.IO.SearchOption]::TopDirectoryOnly) }
            foreach ($f in [System.IO.Directory]::EnumerateFiles($dir)) {
                try { $r.bytes += ([System.IO.FileInfo]::new($f)).Length } catch { }
                $r.files++
                if ($r.files -ge $maxFiles) { $r.partial = $true; return [pscustomobject]$r }
            }
            foreach ($sub in [System.IO.Directory]::EnumerateDirectories($dir)) {
                $attr = [System.IO.File]::GetAttributes($sub)
                if ($attr -band [System.IO.FileAttributes]::ReparsePoint) { continue }
                $done = $known[$sub.ToLowerInvariant()]
                if ($done -and $null -ne $done.bytes -and -not $done.partial -and -not $done.unreadable) {
                    $r.bytes += [int64]$done.bytes; $r.files += [int]$done.files; $r.reused++
                    continue
                }
                $stack.Push($sub)
            }
        } catch { if ($dir -eq $path) { $r.unreadable = $true } }
    }
    return [pscustomobject]$r
}

# Folders that hold many unrelated things (a drive, Program Files, the profile, Downloads, Desktop, an AppData root).
# An installer that records one of them did not record its own folder, so the folder is not measured as a program.
$script:generalFolder = '^[a-z]:(\\(program files( \(x86\))?|programdata|windows|users(\\[^\\]+(\\(desktop|documents|downloads|music|pictures|videos|saved games|onedrive[^\\]*|appdata(\\(local|locallow|roaming)(\\programs)?)?))?)?))?$'

function Get-ExePath([string]$text) {
    # Pulls the first program path out of a command line, icon string or shortcut target.
    if (-not $text) { return '' }
    $t = $text.Trim()
    if ($t -match '^"([^"]+\.(exe|dll|msi|bat|cmd|com))') { return $matches[1] }
    if ($t -match '^([A-Za-z]:\\[^,"]+?\.(exe|dll|msi|bat|cmd|com))') { return $matches[1] }
    return ''
}

function Get-RegistryApps {
    $roots = @(
        @{ Path = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall'; Scope = 'machine-64' },
        @{ Path = 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall'; Scope = 'machine-32' },
        @{ Path = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall'; Scope = 'user' }
    )
    $skipReleaseTypes = @('Hotfix', 'Security Update', 'Update Rollup', 'Service Pack', 'Update')
    foreach ($root in $roots) {
        if (-not (Test-Path $root.Path)) { continue }
        Get-ChildItem $root.Path | ForEach-Object {
            $p = Get-ItemProperty $_.PSPath
            $keyPath = $_.Name -replace '^HKEY_LOCAL_MACHINE', 'HKLM' -replace '^HKEY_CURRENT_USER', 'HKCU'
            # A Steam uninstall entry with no name is left over from a game that is gone: record it as an orphan.
            if (-not $p.DisplayName -and $_.PSChildName -match '^Steam App (\d+)$') {
                $script:orphans += [pscustomobject]@{ kind = 'steam'; appid = $matches[1]; uninstallKey = $_.PSChildName; registryPath = $keyPath; reason = 'Steam uninstall entry without a name' }
                return
            }
            if (-not $p.DisplayName) { return }
            if ($p.SystemComponent -eq 1) { return }
            if ($p.ParentKeyName) { return }
            if ($skipReleaseTypes -contains $p.ReleaseType) { return }
            $loc = ([string]$p.InstallLocation).Trim('"').TrimEnd('\')
            $from = if ($loc) { 'InstallLocation' } else { '' }
            if (-not $loc) {
                $icon = Get-ExePath ([string]$p.DisplayIcon)
                if ($icon) { $loc = Split-Path $icon -Parent; $from = 'DisplayIcon' }
            }
            if (-not $loc) {
                $un = Get-ExePath ([string]$p.UninstallString)
                if ($un) { $loc = Split-Path $un -Parent; $from = 'UninstallString' }
            }
            [pscustomobject]@{
                name                 = [string]$p.DisplayName
                version              = [string]$p.DisplayVersion
                publisher            = [string]$p.Publisher
                installLocation      = $loc
                locationFrom         = $from
                uninstallKey         = $_.PSChildName
                registryPath         = $keyPath
                uninstallString      = [string]$p.UninstallString
                quietUninstallString = [string]$p.QuietUninstallString
                windowsInstaller     = ($p.WindowsInstaller -eq 1)
                estimatedSizeKB      = if ($p.EstimatedSize) { [int64]$p.EstimatedSize } else { $null }
                installDate          = [string]$p.InstallDate
                steamAppId           = if ($_.PSChildName -match '^Steam App (\d+)$') { $matches[1] } else { $null }
                scope                = $root.Scope
                source               = 'registry'
            }
        }
    }
}

# Steam: the libraries listed in config\libraryfolders.vdf and every game manifest (steamapps\appmanifest_<id>.acf).
# A manifest gives the game's folder (steamapps\common\<installdir>) and its size on disk. The Steam account id is not read.
function Read-SteamValues([string]$file) {
    $values = @{}
    foreach ($line in [System.IO.File]::ReadAllLines($file)) {
        if ($line -match '^\s*"([^"]+)"\s+"([^"]*)"\s*$') { if (-not $values.ContainsKey($matches[1])) { $values[$matches[1]] = $matches[2] -replace '\\\\', '\' } }
    }
    return $values
}

function Get-Steam {
    $root = ''
    foreach ($k in 'HKCU:\Software\Valve\Steam', 'HKLM:\SOFTWARE\WOW6432Node\Valve\Steam', 'HKLM:\SOFTWARE\Valve\Steam') {
        $p = Get-ItemProperty $k -ErrorAction SilentlyContinue
        $candidate = if ($p.SteamPath) { $p.SteamPath } elseif ($p.InstallPath) { $p.InstallPath } else { '' }
        if ($candidate -and (Test-Path $candidate)) { $root = (Resolve-Path $candidate).Path; break }
    }
    if (-not $root) { return [pscustomobject]@{ root = ''; libraries = @(); games = @() } }
    $libraries = @($root)
    foreach ($vdf in @((Join-Path $root 'config\libraryfolders.vdf'), (Join-Path $root 'steamapps\libraryfolders.vdf'))) {
        if (-not (Test-Path $vdf)) { continue }
        foreach ($line in [System.IO.File]::ReadAllLines($vdf)) {
            if ($line -match '^\s*"path"\s+"([^"]+)"') { $libraries += ($matches[1] -replace '\\\\', '\') }
        }
    }
    $libraries = @($libraries | Where-Object { $_ } | ForEach-Object { $_.TrimEnd('\') } | Sort-Object -Unique)
    $games = foreach ($lib in $libraries) {
        $apps = Join-Path $lib 'steamapps'
        if (-not (Test-Path $apps)) { continue }
        Get-ChildItem -LiteralPath $apps -Filter 'appmanifest_*.acf' -File | ForEach-Object {
            $v = Read-SteamValues $_.FullName
            if (-not $v['appid']) { return }
            $dir = Join-Path (Join-Path $apps 'common') ([string]$v['installdir'])
            [pscustomobject]@{
                appid       = [string]$v['appid']
                name        = [string]$v['name']
                installdir  = [string]$v['installdir']
                path        = $dir
                exists      = (Test-Path -LiteralPath $dir)
                sizeOnDisk  = if ($v['SizeOnDisk']) { [int64]$v['SizeOnDisk'] } else { $null }
                buildId     = [string]$v['buildid']
                lastUpdated = if ($v['LastUpdated']) { [DateTimeOffset]::FromUnixTimeSeconds([int64]$v['LastUpdated']).ToString('yyyy-MM-dd') } else { '' }
                stateFlags  = [string]$v['StateFlags']
                library     = $lib
            }
        }
    }
    [pscustomobject]@{ root = $root; libraries = $libraries; games = @($games) }
}

# Names as Windows shows them, read once for every package of this user through the Windows Runtime package manager.
# It resolves "ms-resource:" names (c5e2524a-... is "File Explorer") and is much faster than reading each manifest.
function Get-PackageNames {
    $map = @{}
    try {
        $null = [Windows.Management.Deployment.PackageManager, Windows.Management.Deployment, ContentType = WindowsRuntime]
        $pm = New-Object Windows.Management.Deployment.PackageManager
        foreach ($p in $pm.FindPackagesForUser('')) {
            $info = @{ displayName = ''; publisherDisplayName = ''; description = '' }
            try { $info.displayName = [string]$p.DisplayName } catch { }
            try { $info.publisherDisplayName = [string]$p.PublisherDisplayName } catch { }
            try { $info.description = [string]$p.Description } catch { }
            $map[$p.Id.FullName] = $info
        }
    } catch { Write-Line ('            Windows package names could not be read ({0}); reading each manifest instead.' -f $_.Exception.Message) 'DarkYellow' }
    return $map
}

# Every package for this user, frameworks and system packages included (flagged), so nothing winget lists is unknown.
# Resource packages (languages and scales of another package) are left out: they are parts of their main package.
function Get-StoreApps {
    $names = Get-PackageNames
    Get-AppxPackage | Where-Object { -not $_.IsResourcePackage } | ForEach-Object {
        $displayName = ''
        $publisherName = ''
        $description = ''
        $resolved = $false
        $known = $names[$_.PackageFullName]
        if ($known -and $known.displayName -and $known.displayName -notmatch '^ms-resource:') {
            $displayName = $known.displayName; $publisherName = $known.publisherDisplayName; $description = $known.description; $resolved = $true
        } else {
            try {
                $m = Get-AppxPackageManifest -Package $_.PackageFullName
                $displayName = [string]$m.Package.Properties.DisplayName
                $publisherName = [string]$m.Package.Properties.PublisherDisplayName
            } catch { }
        }
        [pscustomobject]@{
            name                 = [string]$_.Name
            displayName          = $displayName
            displayNameResolved  = $resolved
            description          = $description
            version              = [string]$_.Version
            publisher            = [string]$_.Publisher
            publisherDisplayName = $publisherName
            installLocation      = [string]$_.InstallLocation
            locationFrom         = 'Appx InstallLocation'
            uninstallKey         = [string]$_.PackageFullName
            registryPath         = ''
            framework            = [bool]$_.IsFramework
            nonRemovable         = [bool]$_.NonRemovable
            signatureKind        = [string]$_.SignatureKind
            architecture         = [string]$_.Architecture
            scope                = 'user'
            source               = 'store'
        }
    }
}

# winget prints fixed-width columns. Find each column's start in the header, then slice rows.
function Parse-WingetTable {
    param([string[]]$Lines)
    $header = $Lines | Where-Object { $_ -match '^\s*Name\s+Id\s+' } | Select-Object -First 1
    if (-not $header) { return @() }
    $headerIndex = [array]::IndexOf($Lines, $header)
    $cols = @{}
    foreach ($c in 'Name', 'Id', 'Version', 'Available', 'Source') {
        $i = $header.IndexOf($c)
        if ($i -ge 0) { $cols[$c] = $i }
    }
    $ordered = @($cols.GetEnumerator() | Sort-Object Value)
    $rows = New-Object System.Collections.Generic.List[object]
    for ($n = $headerIndex + 1; $n -lt $Lines.Count; $n++) {
        $line = $Lines[$n]
        if ([string]::IsNullOrWhiteSpace($line) -or $line -match '^[-\s]+$') { continue }
        if ($line -match 'upgrades available|No installed package|No applicable') { continue }
        $row = @{}
        for ($k = 0; $k -lt $ordered.Count; $k++) {
            $start = $ordered[$k].Value
            $end = if ($k + 1 -lt $ordered.Count) { $ordered[$k + 1].Value } else { $line.Length }
            if ($start -ge $line.Length) { $row[$ordered[$k].Key] = ''; continue }
            $len = [Math]::Min($end, $line.Length) - $start
            $row[$ordered[$k].Key] = $line.Substring($start, $len).Trim()
        }
        if ($row['Id']) { $rows.Add([pscustomobject]$row) }
    }
    return , $rows.ToArray()
}

function Get-Winget {
    $list = @()
    $upgrades = @()
    $version = ''
    if (Get-Command winget -ErrorAction SilentlyContinue) {
        $version = (winget --version 2>$null | Out-String).Trim()
        $listLines = (winget list --accept-source-agreements --disable-interactivity 2>$null) -split "`r?`n"
        $upgradeLines = (winget upgrade --include-unknown --accept-source-agreements --disable-interactivity 2>$null) -split "`r?`n"
        $list = Parse-WingetTable -Lines $listLines
        $upgrades = Parse-WingetTable -Lines $upgradeLines
    }
    [pscustomobject]@{ list = $list; upgrades = $upgrades; version = $version }
}

function Get-StartMenu {
    $shell = New-Object -ComObject WScript.Shell
    $roots = @(
        @{ Path = (Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs'); Scope = 'all-users' },
        @{ Path = (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'); Scope = 'user' }
    )
    foreach ($r in $roots) {
        if (-not (Test-Path $r.Path)) { continue }
        Get-ChildItem -LiteralPath $r.Path -Recurse -Filter *.lnk -File | ForEach-Object {
            $target = ''
            try { $target = [string]$shell.CreateShortcut($_.FullName).TargetPath } catch { }
            if ($target -match '\.(exe|msi)$') {
                [pscustomobject]@{ name = $_.BaseName; target = $target; scope = $r.Scope }
            }
        }
    }
}

function Get-FolderCandidates {
    $roots = @(
        @{ Path = $env:ProgramFiles; Area = 'Program Files' },
        @{ Path = ${env:ProgramFiles(x86)}; Area = 'Program Files (x86)' },
        @{ Path = $env:ProgramData; Area = 'ProgramData' },
        @{ Path = $env:LOCALAPPDATA; Area = 'AppData\Local' },
        @{ Path = (Join-Path $env:LOCALAPPDATA 'Programs'); Area = 'AppData\Local\Programs' },
        @{ Path = (Join-Path (Split-Path $env:LOCALAPPDATA -Parent) 'LocalLow'); Area = 'AppData\LocalLow' },
        @{ Path = $env:APPDATA; Area = 'AppData\Roaming' }
    )
    foreach ($r in $roots) {
        if (-not $r.Path -or -not (Test-Path $r.Path)) { continue }
        Get-ChildItem -LiteralPath $r.Path -Directory | ForEach-Object {
            [pscustomobject]@{ name = $_.Name; path = $_.FullName; area = $r.Area }
            # Program Files is organised as Vendor\App (Adobe\Adobe Photoshop), so look one level down as well.
            if ($r.Area -like 'Program Files*') {
                Get-ChildItem -LiteralPath $_.FullName -Directory | ForEach-Object {
                    [pscustomobject]@{ name = $_.Name; path = $_.FullName; area = "$($r.Area)\vendor" }
                }
            }
        }
    }
}

# A program file's version, company and dates (when it was put on the PC, when it was built), for services and drivers.
$script:fileInfo = @{}
function Get-FileFacts([string]$Path) {
    if (-not $Path) { return $null }
    if ($script:fileInfo.ContainsKey($Path)) { return $script:fileInfo[$Path] }
    $r = $null
    try {
        $f = Get-Item -LiteralPath $Path -Force -ErrorAction Stop
        $v = $f.VersionInfo
        $signer = ''
        if ($Path -notmatch '^[A-Za-z]:\\Windows\\') {
            try { $sig = Get-AuthenticodeSignature -LiteralPath $Path -ErrorAction Stop; if ($sig.SignerCertificate) { $signer = ([regex]::Match($sig.SignerCertificate.Subject, 'CN="?([^,"]+)').Groups[1].Value) + $(if ($sig.Status -ne 'Valid') { " ($($sig.Status))" } else { '' }) } } catch { }
        }
        $r = [pscustomobject]@{ version = [string]$v.ProductVersion; fileVersion = [string]$v.FileVersion; company = [string]$v.CompanyName; description = ([string]$v.FileDescription).Trim(); product = ([string]$v.ProductName).Trim(); copyright = ([string]$v.LegalCopyright).Trim(); signer = $signer; fileBytes = $f.Length; installed = $f.CreationTime.ToString('yyyy-MM-dd'); modified = $f.LastWriteTime.ToString('yyyy-MM-dd') }
    } catch { }
    $script:fileInfo[$Path] = $r
    return $r
}

# The size of a folder and how many files it holds (stops counting after 50,000 files; cached).
$script:dirSize = @{}
function Get-DirFacts([string]$Dir) {
    if (-not $Dir -or -not (Test-Path -LiteralPath $Dir)) { return $null }
    if ($script:dirSize.ContainsKey($Dir)) { return $script:dirSize[$Dir] }
    $bytes = 0; $n = 0; $big = @()
    foreach ($f in [System.IO.Directory]::EnumerateFiles($Dir, '*', 'AllDirectories')) {
        try { $len = ([System.IO.FileInfo]$f).Length } catch { continue }
        $bytes += $len; $n++
        if ($len -gt 0) { $big += [pscustomobject]@{ name = $f.Substring($Dir.Length).TrimStart('\'); bytes = $len }; if ($big.Count -gt 40) { $big = @($big | Sort-Object bytes -Descending | Select-Object -First 5) } }
        if ($n -ge 50000) { break }
    }
    $r = [pscustomobject]@{ dir = $Dir; bytes = $bytes; files = $n; largest = @($big | Sort-Object bytes -Descending | Select-Object -First 5) }
    $script:dirSize[$Dir] = $r
    return $r
}

# Third-party driver packages in the driver store (pnputil, no admin needed): published name (oemNN.inf), original
# name, signer, and the package's folder with its size and largest files. Read positionally, so any Windows language works.
function Get-DriverPackages {
    $out = @{}
    $text = (& pnputil.exe /enum-drivers 2>$null) -join "`n"
    foreach ($block in ($text -split "`n\s*`n")) {
        $vals = @($block -split "`n" | Where-Object { $_ -match ':\s+\S' } | ForEach-Object { ($_ -split ':\s+', 2)[1].Trim() })
        $pub = $vals | Where-Object { $_ -match '^oem\d+\.inf$' } | Select-Object -First 1
        if (-not $pub) { continue }
        $orig = $vals | Where-Object { $_ -match '\.inf$' -and $_ -ne $pub } | Select-Object -First 1
        $store = $null
        if ($orig) {
            $cands = @(Get-ChildItem (Join-Path $env:windir 'System32\DriverStore\FileRepository') -Directory -Filter ([IO.Path]::GetFileNameWithoutExtension($orig) + '.inf_*') -ErrorAction SilentlyContinue)
            if ($cands.Count -gt 1) {
                $h = (Get-FileHash (Join-Path $env:windir "INF\$pub") -ErrorAction SilentlyContinue).Hash
                $store = $cands | Where-Object { (Get-FileHash (Join-Path $_.FullName $orig) -ErrorAction SilentlyContinue).Hash -eq $h } | Select-Object -First 1
            }
            if (-not $store) { $store = $cands | Sort-Object LastWriteTime -Descending | Select-Object -First 1 }
        }
        $df = if ($store) { Get-DirFacts $store.FullName } else { $null }
        $out[$pub.ToLower()] = [pscustomobject]@{ published = $pub; original = $orig; signer = $(if ($vals.Count -gt 6) { $vals[6] } else { '' }); store = $(if ($store) { $store.FullName } else { '' }); storeBytes = $(if ($df) { $df.bytes } else { $null }); files = $(if ($df) { $df.files } else { $null }); largest = $(if ($df) { $df.largest } else { @() }) }
    }
    $out
}

function Get-ServicesAndDrivers {
    Get-CimInstance Win32_Service | ForEach-Object {
        $path = Get-ExePath ([string]$_.PathName)
        if (-not $path) { $path = ([string]$_.PathName).Trim('"') }
        $third = $path -notmatch '^[A-Za-z]:\\Windows\\'
        $ff = if ($third) { Get-FileFacts $path } else { $null }
        $o = [pscustomobject]@{ kind = 'service'; name = $_.Name; displayName = $_.DisplayName; path = $path; startMode = $_.StartMode; state = $_.State; company = $(if ($ff -and $ff.company) { $ff.company } else { '' }); version = $(if ($ff) { $ff.version } else { '' }); installed = $(if ($ff) { $ff.installed } else { '' }); modified = $(if ($ff) { $ff.modified } else { '' }) }
        if ($third -and $path) {
            # More about services from outside Windows: what Windows says it does, what the file says it is, who signed
            # it, how big it and its folder are, the account it runs as, and how much memory it uses now.
            $dir = Split-Path $path -Parent
            $df = Get-DirFacts $dir
            $mem = $null; if ($_.ProcessId) { try { $mem = (Get-Process -Id $_.ProcessId -ErrorAction Stop).WorkingSet64 } catch { } }
            $deps = @(); try { $deps = @((Get-Service -Name $_.Name -ErrorAction Stop).DependentServices | ForEach-Object { $_.DisplayName }) } catch { }
            $o | Add-Member -NotePropertyMembers ([ordered]@{ about = [string]$_.Description; account = [string]$_.StartName; fileDescription = $(if ($ff) { $ff.description } else { '' }); product = $(if ($ff) { $ff.product } else { '' }); signer = $(if ($ff) { $ff.signer } else { '' }); fileBytes = $(if ($ff) { $ff.fileBytes } else { $null }); folder = $dir; folderBytes = $(if ($df) { $df.bytes } else { $null }); folderFiles = $(if ($df) { $df.files } else { $null }); memoryBytes = $mem; dependents = $deps })
        }
        $o
    }
    # Drivers: only the ones that are not part of Windows itself, to keep the file a sensible size.
    Get-CimInstance Win32_SystemDriver | Where-Object { $_.PathName -and $_.PathName -notmatch '\\Windows\\System32\\drivers\\' } | ForEach-Object {
        $path = Get-ExePath ([string]$_.PathName)
        $ff = Get-FileFacts $path
        [pscustomobject]@{ kind = 'driver'; name = $_.Name; displayName = $_.DisplayName; path = $path; startMode = $_.StartMode; state = $_.State; company = $(if ($ff) { $ff.company } else { '' }); version = $(if ($ff) { $ff.version } else { '' }); installed = $(if ($ff) { $ff.installed } else { '' }); modified = $(if ($ff) { $ff.modified } else { '' }) }
    }
}

# Newer drivers Windows Update offers for this PC (read-only search; nothing is downloaded). Online first, then the
# copy Windows has cached; the error is kept (0x80072EFD: no connection to Windows Update, often a firewall).
function Get-DriverOffers {
    $result = [ordered]@{ checkedAt = (Get-Date).ToString('s'); offers = @(); error = ''; source = '' }
    foreach ($online in $true, $false) {
        try {
            $searcher = (New-Object -ComObject Microsoft.Update.Session).CreateUpdateSearcher()
            $searcher.Online = $online
            $r = $searcher.Search("IsInstalled=0 and Type='Driver' and IsHidden=0")
            $result.offers = @(foreach ($u in $r.Updates) {
                [pscustomobject]@{ title = $u.Title; id = $u.Identity.UpdateID; maker = $u.DriverManufacturer; model = $u.DriverModel; class = $u.DriverClass; hardwareId = $u.DriverHardwareID; date = $(if ($u.DriverVerDate) { ([datetime]$u.DriverVerDate).ToString('yyyy-MM-dd') } else { '' }); sizeMB = [math]::Round($u.MaxDownloadSize / 1MB, 1) }
            })
            $result.source = $(if ($online) { 'online' } else { 'cached' })
            break
        } catch {
            $msg = ('0x{0:X8} {1}' -f $_.Exception.HResult, ($_.Exception.Message -split "`n")[0]).Trim()
            if ($online) { $result.onlineError = $msg } else { $result.error = $msg }
        }
    }
    $result
}

# The newest driver the Microsoft Update Catalog website has for each device (by hardware ID, then vendor and device
# ID). Works through a VPN that blocks the Windows Update service. Read-only: nothing is downloaded.
function Get-CatalogLatest($Drivers) {
    $out = @()
    foreach ($d in $Drivers) {
        if (-not $d.hardwareId -or $d.hardwareId -notmatch '\\(VEN|VID)_') { continue }
        $ids = @($d.hardwareId); if ($d.hardwareId -match '^(.*?&(DEV|PID)_[0-9A-F]+)') { $ids += $Matches[1] }
        foreach ($q in ($ids | Select-Object -Unique)) {
            try { $h = (Invoke-WebRequest ('https://www.catalog.update.microsoft.com/Search.aspx?q=' + [uri]::EscapeDataString($q)) -UseBasicParsing -TimeoutSec 30).Content } catch { break }
            $found = @(foreach ($m in [regex]::Matches($h, "id='([0-9a-f-]{36})_link'[^>]*>\s*([^<]+?)\s*</a>")) {
                $v = [regex]::Match($m.Groups[2].Value, '\d+(\.\d+){1,3}\s*$').Value.Trim()
                if ($v) { [pscustomobject]@{ id = $m.Groups[1].Value; title = $m.Groups[2].Value.Trim(); version = $v; sortKey = [version]$v } }
            })
            $best = @($found | Sort-Object sortKey -Descending)[0]
            if ($best) { $out += [pscustomobject]@{ hardwareId = $d.hardwareId; query = $q; id = $best.id; title = $best.title; version = $best.version }; break }
        }
    }
    $out
}

# Device drivers that matter for speed and stability: graphics, network, chipset and storage, audio, with version,
# date and maker (Win32_PnPSignedDriver).
function Get-DeviceDrivers {
    $classes = 'DISPLAY', 'NET', 'SYSTEM', 'HDC', 'SCSIADAPTER', 'MEDIA', 'BLUETOOTH', 'USB'
    $pkgs = Get-DriverPackages
    $ents = @{}; Get-CimInstance Win32_PnPEntity -ErrorAction SilentlyContinue | ForEach-Object { if ($_.DeviceID) { $ents[$_.DeviceID] = $_ } }
    $sys = @{}; Get-CimInstance Win32_SystemDriver -ErrorAction SilentlyContinue | ForEach-Object { $sys[$_.Name] = $_ }
    @(Get-CimInstance Win32_PnPSignedDriver -ErrorAction SilentlyContinue | Where-Object {
        $_.DeviceName -and $classes -contains ([string]$_.DeviceClass).ToUpper() -and $_.DriverProviderName -notmatch '^(Microsoft|\(Standard)'
    } | ForEach-Object {
        # The device (is it connected, is it working), the driver service it runs (its .sys file, what that file says
        # it is), and the driver package in the driver store (original name, signer, size, largest files).
        $e = $ents[[string]$_.DeviceID]; $svc = if ($e -and $e.Service) { $sys[[string]$e.Service] } else { $null }
        $sysPath = if ($svc) { Get-ExePath ([string]$svc.PathName) } else { '' }
        $ff = if ($sysPath) { Get-FileFacts $sysPath } else { $null }
        $pk = $pkgs[([string]$_.InfName).ToLower()]
        [pscustomobject]@{ device = $_.DeviceName; class = ([string]$_.DeviceClass).ToUpper(); provider = $_.DriverProviderName; maker = $_.Manufacturer; version = $_.DriverVersion; date = $(if ($_.DriverDate) { ([datetime]$_.DriverDate).ToString('yyyy-MM-dd') } else { '' }); inf = $_.InfName; hardwareId = [string]$_.HardWareID; deviceId = [string]$_.DeviceID
            description = [string]$_.Description; present = $(if ($e) { [bool]$e.Present } else { $null }); deviceStatus = $(if ($e) { [string]$e.Status } else { '' }); errorCode = $(if ($e) { $e.ConfigManagerErrorCode } else { $null })
            service = $(if ($e) { [string]$e.Service } else { '' }); serviceState = $(if ($svc) { [string]$svc.State } else { '' }); serviceStart = $(if ($svc) { [string]$svc.StartMode } else { '' }); sysFile = $sysPath
            fileDescription = $(if ($ff) { $ff.description } else { '' }); product = $(if ($ff) { $ff.product } else { '' }); fileBytes = $(if ($ff) { $ff.fileBytes } else { $null }); signer = $(if ($pk -and $pk.signer) { $pk.signer } elseif ($ff) { $ff.signer } else { '' })
            originalInf = $(if ($pk) { $pk.original } else { '' }); store = $(if ($pk) { $pk.store } else { '' }); storeBytes = $(if ($pk) { $pk.storeBytes } else { $null }); storeFiles = $(if ($pk) { $pk.files } else { $null }); largest = $(if ($pk) { $pk.largest } else { @() }) }
    } | Sort-Object class, device -Unique)
}

# Disks: SSD or HDD and how they connect; volumes: file system, health, when Windows last optimised each (the Defrag
# event log), and when the weekly optimisation task last ran.
function Get-DiskHealth {
    $phys = @(Get-PhysicalDisk -ErrorAction SilentlyContinue | ForEach-Object { [pscustomobject]@{ name = $_.FriendlyName; media = [string]$_.MediaType; bus = [string]$_.BusType; health = [string]$_.HealthStatus; sizeGB = [math]::Round($_.Size / 1GB, 0) } })
    $last = @{}
    try {
        Get-WinEvent -FilterHashtable @{ LogName = 'Application'; ProviderName = 'Microsoft-Windows-Defrag' } -MaxEvents 300 -ErrorAction Stop | ForEach-Object {
            if ($_.Message -match '\(([A-Z]:)\)') { $d = $Matches[1]; if (-not $last.ContainsKey($d)) { $last[$d] = [pscustomobject]@{ at = $_.TimeCreated.ToString('s'); what = ($_.Message -split "`n")[0].Trim() } } }
        }
    } catch { }
    $vols = @(Get-Volume -ErrorAction SilentlyContinue | Where-Object { $_.DriveLetter } | ForEach-Object {
        $d = "$($_.DriveLetter):"
        $media = ''
        try { $media = [string](Get-Partition -DriveLetter $_.DriveLetter -ErrorAction Stop | Get-Disk | Get-PhysicalDisk -ErrorAction Stop).MediaType } catch { }
        [pscustomobject]@{ drive = $d; fs = $_.FileSystem; health = [string]$_.HealthStatus; type = [string]$_.DriveType; media = $media; lastOptimized = $(if ($last[$d]) { $last[$d].at } else { '' }); lastOptimizedWhat = $(if ($last[$d]) { $last[$d].what } else { '' }) }
    })
    $task = $null
    try { $i = Get-ScheduledTaskInfo -TaskPath '\Microsoft\Windows\Defrag\' -TaskName 'ScheduledDefrag' -ErrorAction Stop; $t = Get-ScheduledTask -TaskPath '\Microsoft\Windows\Defrag\' -TaskName 'ScheduledDefrag'; $task = [pscustomobject]@{ lastRun = $(if ($i.LastRunTime -and $i.LastRunTime.Year -gt 2000) { $i.LastRunTime.ToString('s') } else { '' }); state = [string]$t.State } } catch { }
    [ordered]@{ physical = $phys; volumes = $vols; optimizeTask = $task }
}

function Get-Startup {
    $items = @()
    $runKeys = @(
        @{ Path = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Run'; Where = 'Run key (all users)'; Approved = 'HKLM|Run' },
        @{ Path = 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Run'; Where = 'Run key (all users, 32-bit)'; Approved = 'HKLM|Run32' },
        @{ Path = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'; Where = 'Run key (this user)'; Approved = 'HKCU|Run' }
    )
    # Task Manager's on/off switch: StartupApproved, first byte 2 or 6 = on, 3 or 7 = off.
    $approved = @{}
    foreach ($a in 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run', 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run32', 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run', 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\StartupFolder', 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\StartupFolder') {
        if (-not (Test-Path $a)) { continue }
        $pp = Get-ItemProperty $a
        $id = $a.Substring(0, 4) + '|' + ($a -replace '^.*\\', '')
        foreach ($p in $pp.PSObject.Properties) { if ($p.Value -is [byte[]] -and $p.Value.Length) { $approved["$id|$($p.Name)"] = ($p.Value[0] -band 1) -eq 1 } }
    }
    foreach ($k in $runKeys) {
        if (-not (Test-Path $k.Path)) { continue }
        $props = Get-ItemProperty $k.Path
        foreach ($p in $props.PSObject.Properties) {
            if ($p.Name -in 'PSPath', 'PSParentPath', 'PSChildName', 'PSDrive', 'PSProvider') { continue }
            $items += [pscustomobject]@{ name = $p.Name; command = [string]$p.Value; path = (Get-ExePath ([string]$p.Value)); where = $k.Where; key = ($k.Path -replace ':', ''); value = $p.Name; disabled = [bool]$approved["$($k.Approved)|$($p.Name)"] }
        }
    }
    foreach ($f in @(@{ Dir = (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup'); Hive = 'HKCU' }, @{ Dir = (Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs\StartUp'); Hive = 'HKLM' })) {
        $dir = $f.Dir
        if (-not (Test-Path $dir)) { continue }
        Get-ChildItem -LiteralPath $dir -File | Where-Object { $_.Name -ne 'desktop.ini' } | ForEach-Object {
            $items += [pscustomobject]@{ name = $_.BaseName; command = $_.FullName; path = $_.FullName; where = 'Startup folder'; key = ''; value = $_.Name; disabled = [bool]$approved["$($f.Hive)|StartupFolder|$($_.Name)"] }
        }
    }
    return $items
}

function Get-Hardware {
    $cs = Get-CimInstance Win32_ComputerSystem
    $os = Get-CimInstance Win32_OperatingSystem
    $cpu = @(Get-CimInstance Win32_Processor)
    $mem = @(Get-CimInstance Win32_PhysicalMemory)
    $bios = Get-CimInstance Win32_BIOS
    $board = Get-CimInstance Win32_BaseBoard
    $ntKey = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion'
    $gpus = @(Get-CimInstance Win32_VideoController | ForEach-Object {
        [pscustomobject]@{ name = $_.Name; driverVersion = $_.DriverVersion; driverDate = if ($_.DriverDate) { $_.DriverDate.ToString('yyyy-MM-dd') } else { '' }; vramGB = if ($_.AdapterRAM) { [math]::Round($_.AdapterRAM / 1GB, 1) } else { $null } }
    })
    $disks = @(Get-CimInstance Win32_DiskDrive | ForEach-Object {
        [pscustomobject]@{ model = $_.Model; sizeGB = [math]::Round($_.Size / 1GB, 0); interface = $_.InterfaceType; media = $_.MediaType }
    })
    $volumes = @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object {
        [pscustomobject]@{ drive = $_.DeviceID; label = $_.VolumeName; totalGB = [math]::Round($_.Size / 1GB, 0); freeGB = [math]::Round($_.FreeSpace / 1GB, 0); fs = $_.FileSystem }
    })
    $net = @(Get-CimInstance Win32_NetworkAdapterConfiguration -Filter 'IPEnabled=TRUE' | ForEach-Object {
        [pscustomobject]@{ description = $_.Description }
    })
    [ordered]@{
        computer = [ordered]@{
            manufacturer = $cs.Manufacturer; model = $cs.Model; partOfDomain = $cs.PartOfDomain
            memoryGB = [math]::Round($cs.TotalPhysicalMemory / 1GB, 1)
        }
        board    = [ordered]@{ manufacturer = $board.Manufacturer; product = $board.Product }
        bios     = [ordered]@{ version = ($bios.SMBIOSBIOSVersion); releaseDate = if ($bios.ReleaseDate) { $bios.ReleaseDate.ToString('yyyy-MM-dd') } else { '' }; vendor = $bios.Manufacturer }
        cpu      = [ordered]@{ name = (($cpu | ForEach-Object { $_.Name.Trim() }) | Select-Object -First 1); cores = (($cpu | Measure-Object NumberOfCores -Sum).Sum); threads = (($cpu | Measure-Object NumberOfLogicalProcessors -Sum).Sum); maxMHz = ($cpu | Select-Object -First 1).MaxClockSpeed }
        memory   = [ordered]@{ totalGB = [math]::Round((($mem | Measure-Object Capacity -Sum).Sum) / 1GB, 1); sticks = $mem.Count; speedMHz = ($mem | Select-Object -First 1).Speed; configuredMHz = ($mem | Select-Object -First 1).ConfiguredClockSpeed; parts = @($mem | ForEach-Object { [pscustomobject]@{ slot = $_.DeviceLocator; maker = ([string]$_.Manufacturer).Trim(); part = ([string]$_.PartNumber).Trim(); gb = [math]::Round($_.Capacity / 1GB, 0); speed = $_.Speed; configured = $_.ConfiguredClockSpeed; type = $_.SMBIOSMemoryType } }) }
        drivers  = @(Get-DeviceDrivers)
        storage  = (Get-DiskHealth)
        gpus     = $gpus
        disks    = $disks
        volumes  = $volumes
        network  = $net
        windows  = [ordered]@{
            caption = $os.Caption; edition = $ntKey.EditionID; displayVersion = $ntKey.DisplayVersion; build = $os.BuildNumber; version = $os.Version
            installDate = if ($os.InstallDate) { $os.InstallDate.ToString('yyyy-MM-dd') } else { '' }
            lastBoot = if ($os.LastBootUpTime) { $os.LastBootUpTime.ToString('yyyy-MM-dd HH:mm') } else { '' }
            architecture = $os.OSArchitecture
        }
        powershell = $PSVersionTable.PSVersion.ToString()
        timeZone   = (Get-TimeZone).DisplayName
    }
}

$script:orphans = @()
Start-Stage; $registry = @(Get-RegistryApps); Stop-Stage ("{0} programs, {1} orphan entries" -f $registry.Count, $script:orphans.Count)
Start-Stage; $steam = Get-Steam; Stop-Stage ("{0} games in {1} libraries" -f $steam.games.Count, $steam.libraries.Count)
Start-Stage; $store = @(Get-StoreApps); Stop-Stage ("{0} packages" -f $store.Count)
Start-Stage; $winget = Get-Winget; Stop-Stage ("{0} listed, {1} with an update" -f $winget.list.Count, $winget.upgrades.Count)
Start-Stage; $startMenu = @(Get-StartMenu); Stop-Stage ("{0} shortcuts" -f $startMenu.Count)
Start-Stage; $folders = @(Get-FolderCandidates); Stop-Stage ("{0} folders" -f $folders.Count)
Start-Stage; $services = @(Get-ServicesAndDrivers); Stop-Stage ("{0} services and third-party drivers" -f $services.Count)
Start-Stage; $startup = @(Get-Startup); Stop-Stage ("{0} items" -f $startup.Count)
Start-Stage; $hardware = Get-Hardware; Stop-Stage ("{0}, {1} GB memory" -f $hardware.cpu.name, $hardware.memory.totalGB)
Start-Stage; $driverUpdates = Get-DriverOffers; $driverUpdates.catalog = @(Get-CatalogLatest $hardware.drivers); Stop-Stage $(if ($driverUpdates.error) { "Windows Update could not be asked: $($driverUpdates.error)" } else { "{0} newer driver(s) offered" -f $driverUpdates.offers.Count })

# Sizes: every install folder the scan found, plus program folders. Windows system folders are skipped.
# Time-boxed: after 10 minutes the rest are marked as not measured, so the scan always finishes.
Start-Stage
$sizeWatch = [Diagnostics.Stopwatch]::StartNew()
$targets = [ordered]@{}
foreach ($r in @($registry) + @($store)) { if ($r.installLocation) { $targets[$r.installLocation.ToLower()] = $r.installLocation } }
foreach ($f in $folders) { if ($f.path) { $targets[$f.path.ToLower()] = $f.path } }
$sysRoot = ([string]$env:SystemRoot).ToLower()
$sizes = [ordered]@{}
$known = @{}
$n = 0
$total = $targets.Count
$walkedBytes = [int64]0
$reusedCount = 0
# Deepest folders first: a parent measured later reuses its children's results instead of reading their files again.
$order = @($targets.Keys | Sort-Object -Property @{ Expression = { ($_ -split '\\').Count }; Descending = $true }, @{ Expression = { $_ } })
foreach ($k in $order) {
    $n++
    $p = $targets[$k]
    $pct = [int](100 * $n / [Math]::Max(1, $total))
    if ($sysRoot -and $k.StartsWith($sysRoot)) { $sizes[$k] = [ordered]@{ bytes = $null; files = $null; partial = $false; skipped = 'Windows folder' }; continue }
    if ($k.TrimEnd('\') -match $script:generalFolder) {
        $sizes[$k] = [ordered]@{ bytes = $null; files = $null; partial = $false; skipped = 'general folder' }
        Write-Line ("            [{0}/{1}] {2,3}%  {3}  ->  not measured: a general folder, not one program's" -f $n, $total, $pct, $p) 'DarkYellow'
        continue
    }
    if ($sizeWatch.Elapsed.TotalMinutes -gt 10) { $sizes[$k] = [ordered]@{ bytes = $null; files = $null; partial = $true; skipped = 'time limit' }; continue }
    # The inner bar shows the folder count and the time left at the current speed.
    $left = if ($n -gt 1) { [int]($sizeWatch.Elapsed.TotalSeconds / ($n - 1) * ($total - $n + 1)) } else { 0 }
    Write-Progress -Id 1 -ParentId 0 -Activity 'Measuring folder sizes' -Status ("{0} of {1} ({2}%), about {3} s left: {4}" -f $n, $total, $pct, $left, $p) -PercentComplete $pct
    $m = Measure-Tree $p $known
    $sizes[$k] = $m
    $known[$k] = $m
    if ($m.reused) { $reusedCount += $m.reused }
    $note = if ($m.missing) { 'folder is gone' } elseif ($m.unreadable) { 'protected by Windows' } elseif ($m.partial) { ('{0:N1} MB+ (file limit)' -f ($m.bytes / 1MB)) } else { ('{0:N1} MB, {1} files' -f ($m.bytes / 1MB), $m.files) }
    if ($m.reused) { $note += (' ({0} subfolder(s) already measured, not read again)' -f $m.reused) }
    Write-Line ("            [{0}/{1}] {2,3}%  {3}  ->  {4}" -f $n, $total, $pct, $p, $note)
}
# The JSON keeps the scan's order of folders (registry, Store, then folders), whatever order they were measured in.
$sorted = [ordered]@{}
foreach ($k in $targets.Keys) { if ($sizes.Contains($k)) { $sorted[$k] = $sizes[$k] } }
$sizes = $sorted
Write-Progress -Id 1 -Activity 'Measuring folder sizes' -Completed
$measured = @($sizes.Values | Where-Object { $null -ne $_.bytes }).Count
Stop-Stage ("{0} folders measured ({1} subfolder results reused), in {2:N0} s" -f $measured, $reusedCount, $sizeWatch.Elapsed.TotalSeconds)

$sources = @(
    [ordered]@{ id = 'registry'; label = 'Programs and Features (registry Uninstall keys)'; where = 'HKLM and HKCU ...\CurrentVersion\Uninstall (64-bit, 32-bit and per user)'; count = $registry.Count }
    [ordered]@{ id = 'store'; label = 'Microsoft Store and Windows apps (Appx)'; where = 'Get-AppxPackage for this user (frameworks and system packages flagged), names and descriptions as Windows shows them (Windows Runtime PackageManager, else the package manifest)'; count = $store.Count }
    [ordered]@{ id = 'winget'; label = 'winget package manager'; where = 'winget list and winget upgrade'; count = $winget.list.Count }
    [ordered]@{ id = 'startMenu'; label = 'Start menu shortcuts'; where = 'ProgramData and AppData \Microsoft\Windows\Start Menu\Programs'; count = $startMenu.Count }
    [ordered]@{ id = 'folders'; label = 'Program folders'; where = 'Program Files, Program Files (x86), ProgramData, AppData Local, Local\Programs, LocalLow, Roaming'; count = $folders.Count }
    [ordered]@{ id = 'services'; label = 'Windows services and third-party drivers'; where = 'Win32_Service and Win32_SystemDriver'; count = $services.Count }
    [ordered]@{ id = 'startup'; label = 'Start with Windows'; where = 'Run keys (HKLM, HKLM 32-bit, HKCU) and Startup folders'; count = $startup.Count }
    [ordered]@{ id = 'steam'; label = 'Steam libraries'; where = 'config\libraryfolders.vdf and steamapps\appmanifest_*.acf in each library'; count = $steam.games.Count }
    [ordered]@{ id = 'orphans'; label = 'Orphan uninstall entries'; where = 'Steam uninstall keys with no name'; count = $script:orphans.Count }
    [ordered]@{ id = 'hardware'; label = 'Computer, processor, memory, graphics, disks, BIOS, Windows'; where = 'Win32_ComputerSystem, Win32_Processor, Win32_PhysicalMemory, Win32_VideoController, Win32_DiskDrive, Win32_LogicalDisk, Win32_BIOS, Win32_BaseBoard, Win32_OperatingSystem'; count = 1 }
)

$doc = [ordered]@{
    schema       = 2
    machine      = $ProfileName
    computerName = $Machine
    scannedAt    = (Get-Date).ToString('yyyy-MM-ddTHH:mm:sszzz')
    os           = $hardware.windows.caption
    wingetOk     = [bool](Get-Command winget -ErrorAction SilentlyContinue)
    wingetVersion = $winget.version
    hardware     = $hardware
    driverUpdates = $driverUpdates
    sources      = $sources
    registry     = $registry
    store        = $store
    winget       = [ordered]@{ installed = $winget.list; upgrades = $winget.upgrades }
    startMenu    = $startMenu
    folders      = $folders
    services     = $services
    steam        = $steam
    orphans      = @($script:orphans)
    startup      = $startup
    sizes        = $sizes
}

Start-Stage
$json = $doc | ConvertTo-Json -Depth 8 -Compress
Write-Progress -Id 0 -Activity 'App Inventory scan (read-only)' -Completed
if ($OutFile) {
    [System.IO.File]::WriteAllText($OutFile, $json, (New-Object System.Text.UTF8Encoding($false)))
    Stop-Stage ("{0:N0} KB written" -f ($json.Length / 1KB))
    Write-Host ''
    Write-Line ("100%  Scan finished in {0:N0} s: {1} registry programs, {2} Store packages, {3} Steam games, {4} folders measured." -f $script:scanWatch.Elapsed.TotalSeconds, $registry.Count, $store.Count, $steam.games.Count, $measured) 'Green'
    Write-Line 'The app reads the scan now. This window closes in 10 seconds.' 'Green'
    Start-Sleep -Seconds 10
    if ($LogFile) { try { Stop-Transcript | Out-Null } catch { } }
} else {
    if ($LogFile) { try { Stop-Transcript | Out-Null } catch { } }
    $json
}
