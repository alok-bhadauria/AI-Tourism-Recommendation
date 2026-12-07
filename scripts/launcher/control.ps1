param(
    [ValidateSet('menu', 'status', 'start', 'stop', 'restart', 'logs')]
    [string]$Action = 'menu',
    [string]$Target = 'all',
    [int]$TailLines = 30
)

$ErrorActionPreference = 'Stop'

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot = (Resolve-Path (Join-Path $ScriptDir '..\..')).Path
$RegistryPath = Join-Path $ScriptDir 'services.json'

if (-not (Test-Path $RegistryPath)) {
    Write-Host "[FATAL] Missing service registry: $RegistryPath" -ForegroundColor Red
    exit 1
}

$Registry = Get-Content -Raw -Path $RegistryPath | ConvertFrom-Json
$LogDir = Join-Path $RepoRoot $Registry.logDir
$PidFile = Join-Path $RepoRoot $Registry.pidFile
$null = New-Item -ItemType Directory -Force -Path $LogDir

function Resolve-RepoPath([string]$RelOrAbs) {
    if ([System.IO.Path]::IsPathRooted($RelOrAbs)) { return $RelOrAbs }
    return Join-Path $RepoRoot $RelOrAbs
}

function Resolve-ExecutablePath([string]$ExecSpec) {
    if ($ExecSpec -match '[\\/]' -or [System.IO.Path]::IsPathRooted($ExecSpec)) {
        return Resolve-RepoPath $ExecSpec
    }
    $cmd = Get-Command $ExecSpec -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd) { return $cmd.Source }
    return $ExecSpec
}

function Load-PidState {
    if (-not (Test-Path $PidFile)) { return @{} }
    try {
        $raw = Get-Content -Raw -Path $PidFile
        if ([string]::IsNullOrWhiteSpace($raw)) { return @{} }
        $obj = $raw | ConvertFrom-Json
        $map = @{}
        foreach ($prop in $obj.PSObject.Properties) {
            $map[$prop.Name] = $prop.Value
        }
        return $map
    } catch {
        return @{}
    }
}

function Save-PidState([hashtable]$State) {
    $State | ConvertTo-Json -Depth 5 | Set-Content -Path $PidFile -Encoding UTF8
}

function Get-ProcessRecord([int]$ProcessId) {
    try {
        return Get-CimInstance Win32_Process -Filter "ProcessId = $ProcessId" -ErrorAction SilentlyContinue
    } catch {
        return $null
    }
}

function Test-ProcessBelongsToService($ProcRecord, $Service) {
    if (-not $ProcRecord) { return $false }
    $cmd = [string]$ProcRecord.CommandLine
    $sig = [string]$Service.cmdSignature
    $svcCwd = (Resolve-RepoPath $Service.cwd).ToLowerInvariant()
    if ([string]::IsNullOrWhiteSpace($cmd)) { return $false }
    $lowerCmd = $cmd.ToLowerInvariant()
    if ($lowerCmd.Contains($svcCwd)) { return $true }
    if ($lowerCmd.Contains($sig.ToLowerInvariant()) -and $lowerCmd.Contains('intelliwander')) { return $true }
    if ($Service.id -eq 'backend' -and $lowerCmd.Contains('app.main:app') -and $lowerCmd.Contains('8000')) { return $true }
    if ($Service.id -eq 'frontend' -and $lowerCmd.Contains('vite') -and $lowerCmd.Contains('5173')) { return $true }
    return $false
}

function Get-ListeningPidOnPort([int]$Port) {
    try {
        $conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($conn -and $conn.OwningProcess -gt 0) {
            return [int]$conn.OwningProcess
        }
    } catch {
        # Fallback to netstat parsing if NetTCPIP module unavailable
        $lines = netstat -ano -p TCP | Select-String ":\b$Port\b\s+.*LISTENING\s+(\d+)"
        foreach ($m in $lines) {
            if ($m.Matches.Count -gt 0) {
                return [int]$m.Matches[0].Groups[1].Value
            }
        }
    }
    return $null
}

function Probe-ServiceHttp([string]$Url) {
    if ([string]::IsNullOrWhiteSpace($Url)) { return $null }
    try {
        $resp = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 2
        return [int]$resp.StatusCode
    } catch [System.Net.WebException] {
        if ($_.Exception.Response) {
            return [int]$_.Exception.Response.StatusCode
        }
        return $null
    } catch {
        return $null
    }
}

function Get-ServiceStatus($Service, [hashtable]$PidState) {
    $tracked = $PidState[$Service.id]
    $trackedPid = if ($tracked -and $tracked.pid) { [int]$tracked.pid } else { $null }
    $trackedProc = if ($trackedPid) { Get-ProcessRecord $trackedPid } else { $null }
    $listenPid = Get-ListeningPidOnPort ([int]$Service.port)
    $listenProc = if ($listenPid) { Get-ProcessRecord $listenPid } else { $null }
    $httpCode = Probe-ServiceHttp $Service.healthUrl

    $stateLabel = 'STOPPED'
    $color = 'DarkGray'
    $effectivePid = $null
    $detail = 'Ready'

    if ($listenPid) {
        if (Test-ProcessBelongsToService $listenProc $Service) {
            $effectivePid = $listenPid
            if ($httpCode -ge 200 -and $httpCode -lt 400) {
                $isManagedDescendant = $false
                if ($trackedPid -and $listenProc) {
                    $cur = $listenProc
                    for ($hop = 0; $hop -lt 5 -and $cur; $hop++) {
                        if ([int]$cur.ProcessId -eq $trackedPid) { $isManagedDescendant = $true; break }
                        $parentId = [int]$cur.ParentProcessId
                        if ($parentId -le 0 -or $parentId -eq [int]$cur.ProcessId) { break }
                        $cur = Get-ProcessRecord $parentId
                    }
                }
                $stateLabel = if ($isManagedDescendant) { 'ONLINE' } else { 'ONLINE (EXT)' }
                $color = 'Green'
                $detail = "HTTP $httpCode OK"
            } elseif ($httpCode -eq 503) {
                $stateLabel = 'DEGRADED'
                $color = 'Yellow'
                $detail = 'HTTP 503 Readiness Degraded'
            } else {
                $stateLabel = 'STARTING'
                $color = 'Yellow'
                $detail = 'Port listening; awaiting HTTP health'
            }
        } else {
            $effectivePid = $listenPid
            $stateLabel = 'PORT CONFLICT'
            $color = 'Red'
            $procName = if ($listenProc) { $listenProc.Name } else { 'unknown' }
            $detail = "Unrelated process '$procName' (PID $listenPid) owns port $($Service.port)"
        }
    } elseif ($trackedProc) {
        $effectivePid = $trackedPid
        $stateLabel = 'STARTING'
        $color = 'Yellow'
        $detail = 'Process running; binding socket...'
    } elseif ($trackedPid) {
        $stateLabel = 'CRASHED'
        $color = 'Red'
        $detail = "Tracked PID $trackedPid exited unexpectedly. Check logs."
    }

    return [pscustomobject]@{
        Id          = $Service.id
        Name        = $Service.name
        State       = $stateLabel
        Color       = $color
        Pid         = $effectivePid
        TrackedPid  = $trackedPid
        Port        = [int]$Service.port
        Url         = $Service.url
        HealthUrl   = $Service.healthUrl
        HttpStatus  = $httpCode
        Detail      = $detail
    }
}

function Invoke-GracefulTreeStop([int]$TargetPid) {
    $prevPref = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $proc = Get-Process -Id $TargetPid -ErrorAction SilentlyContinue
        if (-not $proc) { return }
        if ($proc.MainWindowHandle -ne [IntPtr]::Zero) {
            $null = $proc.CloseMainWindow()
            Start-Sleep -Milliseconds 800
        }
        if (Get-Process -Id $TargetPid -ErrorAction SilentlyContinue) {
            $null = & taskkill.exe /PID $TargetPid /T /F 2>$null
        }
    } finally {
        $ErrorActionPreference = $prevPref
    }
}

function Start-ServiceEntry($Service, [hashtable]$PidState) {
    $status = Get-ServiceStatus $Service $PidState
    if ($status.State -eq 'ONLINE' -or $status.State -eq 'ONLINE (EXT)' -or $status.State -eq 'STARTING') {
        Write-Host "[SKIP] '$($Service.id)' is already running (PID $($status.Pid), Port $($Service.port))." -ForegroundColor Yellow
        return $true
    }
    if ($status.State -eq 'PORT CONFLICT') {
        Write-Host "[BLOCKED] $($status.Detail). Refusing to start or terminate unrelated process." -ForegroundColor Red
        return $false
    }

    $exePath = Resolve-ExecutablePath $Service.executable
    if (($Service.executable -match '[\\/]') -and -not (Test-Path $exePath)) {
        Write-Host "[ERROR] Executable not found: $exePath" -ForegroundColor Red
        return $false
    }

    $cwdPath = Resolve-RepoPath $Service.cwd
    $outLog = Join-Path $LogDir "$($Service.id).out.log"
    $errLog = Join-Path $LogDir "$($Service.id).err.log"
    if (Test-Path $outLog) { Remove-Item $outLog -Force -ErrorAction SilentlyContinue }
    if (Test-Path $errLog) { Remove-Item $errLog -Force -ErrorAction SilentlyContinue }

    Write-Host "[BOOT] Starting $($Service.name) on port $($Service.port)..." -ForegroundColor Cyan
    $proc = Start-Process `
        -FilePath $exePath `
        -ArgumentList $Service.args `
        -WorkingDirectory $cwdPath `
        -RedirectStandardOutput $outLog `
        -RedirectStandardError $errLog `
        -WindowStyle Hidden `
        -PassThru

    $PidState[$Service.id] = @{
        pid       = $proc.Id
        port      = [int]$Service.port
        startedAt = (Get-Date).ToString('o')
    }
    Save-PidState $PidState

    $deadline = (Get-Date).AddSeconds([int]$Service.startupTimeoutSec)
    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 600
        if ($proc.HasExited) {
            Write-Host "[FAIL] $($Service.name) exited unexpectedly (exit code $($proc.ExitCode)). Tail of err.log:" -ForegroundColor Red
            if (Test-Path $errLog) { Get-Content -Path $errLog -Tail 12 | ForEach-Object { Write-Host "  | $_" -ForegroundColor DarkRed } }
            return $false
        }
        $probe = Probe-ServiceHttp $Service.healthUrl
        if ($probe -ge 200 -and $probe -lt 400) {
            Write-Host "[OK] $($Service.name) is ONLINE -> $($Service.url) (HTTP $probe)" -ForegroundColor Green
            return $true
        }
    }

    $post = Get-ServiceStatus $Service $PidState
    if ($post.Pid) {
        Write-Host "[WARN] $($Service.name) is listening/running (PID $($post.Pid)) but health endpoint did not return 200 within $($Service.startupTimeoutSec)s." -ForegroundColor Yellow
        return $true
    }
    Write-Host "[FAIL] $($Service.name) did not start in time." -ForegroundColor Red
    return $false
}

function Stop-ServiceEntry($Service, [hashtable]$PidState) {
    $status = Get-ServiceStatus $Service $PidState
    if ($status.State -eq 'PORT CONFLICT') {
        Write-Host "[BLOCKED] $($status.Detail). Refusing to terminate unrelated process." -ForegroundColor Red
        return $false
    }
    if ($status.State -eq 'STOPPED') {
        if ($PidState.ContainsKey($Service.id)) {
            $PidState.Remove($Service.id)
            Save-PidState $PidState
        }
        Write-Host "[INFO] $($Service.name) is already stopped." -ForegroundColor DarkGray
        return $true
    }
    if ($status.State -eq 'CRASHED' -and -not $listenPid) {
        if ($PidState.ContainsKey($Service.id)) {
            $PidState.Remove($Service.id)
            Save-PidState $PidState
        }
        Write-Host "[INFO] $($Service.name) is not running (cleared stale PID $($status.TrackedPid))." -ForegroundColor DarkGray
        return $true
    }

    $pidsToStop = @()
    if ($status.TrackedPid) {
        $tp = Get-ProcessRecord $status.TrackedPid
        if (Test-ProcessBelongsToService $tp $Service) { $pidsToStop += $status.TrackedPid }
    }
    $listenPid = Get-ListeningPidOnPort ([int]$Service.port)
    if ($listenPid -and ($pidsToStop -notcontains $listenPid)) {
        $lp = Get-ProcessRecord $listenPid
        if (Test-ProcessBelongsToService $lp $Service) { $pidsToStop += $listenPid }
    }

    if ($pidsToStop.Count -eq 0) {
        Write-Host "[WARN] No IntelliWander-owned process matched cleanly for '$($Service.id)'." -ForegroundColor Yellow
        if ($PidState.ContainsKey($Service.id)) {
            $PidState.Remove($Service.id)
            Save-PidState $PidState
        }
        return $false
    }

    Write-Host "[STOP] Shutting down $($Service.name) (PID: $($pidsToStop -join ', '))..." -ForegroundColor Cyan
    foreach ($p in $pidsToStop) {
        Invoke-GracefulTreeStop $p
    }
    Start-Sleep -Milliseconds 400
    if ($PidState.ContainsKey($Service.id)) {
        $PidState.Remove($Service.id)
        Save-PidState $PidState
    }

    $after = Get-ListeningPidOnPort ([int]$Service.port)
    if (-not $after) {
        Write-Host "[OK] $($Service.name) stopped cleanly." -ForegroundColor Green
        return $true
    }
    Write-Host "[WARN] Port $($Service.port) still reports listener PID $after." -ForegroundColor Yellow
    return $false
}

function Resolve-TargetServices([string]$TargetArg) {
    if ([string]::IsNullOrWhiteSpace($TargetArg) -or $TargetArg -eq 'all') {
        return @($Registry.services)
    }
    $clean = $TargetArg.Trim().ToLowerInvariant()
    if ($clean -match '^\d+$') {
        $idx = [int]$clean - 1
        if ($idx -ge 0 -and $idx -lt $Registry.services.Count) {
            return @($Registry.services[$idx])
        }
    }
    $matched = @($Registry.services | Where-Object { $_.id.ToLowerInvariant() -eq $clean })
    return $matched
}

function Show-Dashboard {
    $PidState = Load-PidState
    try { Clear-Host } catch {}

    Write-Host "================================================================================" -ForegroundColor Cyan
    Write-Host "   ___ _  _ _____ ___ _    _    _____      ___   _  _ ___  ___ ___ " -ForegroundColor Cyan
    Write-Host "  |_ _| \| |_   _| __| |  | |  |_ _\ \    / /_\ | \| |   \| __| _ \" -ForegroundColor Cyan
    Write-Host "   | || .  | | | | _|| |__| |__ | | \ \/\/ / _ \| .  | |) | _||   /" -ForegroundColor Cyan
    Write-Host "  |___|_|\_| |_| |___|____|____|___| \_/\_/_/ \_\_|\_|___/|___|_|_\" -ForegroundColor Cyan
    Write-Host "   MISSION CONTROL LAUNCHER  //  REPO: AI-Tourism-Recommendation" -ForegroundColor DarkCyan
    Write-Host "================================================================================" -ForegroundColor Cyan
    Write-Host ("  Time: {0}   Services Registered: {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Registry.services.Count) -ForegroundColor Gray
    Write-Host "--------------------------------------------------------------------------------" -ForegroundColor DarkGray
    Write-Host ("  {0,-3} {1,-11} {2,-24} {3,-14} {4,-7} {5,-7} {6}" -f "#", "ID", "SERVICE NAME", "STATUS", "PORT", "PID", "ENDPOINT") -ForegroundColor White
    Write-Host "--------------------------------------------------------------------------------" -ForegroundColor DarkGray

    $i = 1
    foreach ($svc in $Registry.services) {
        $st = Get-ServiceStatus $svc $PidState
        $pidStr = if ($st.Pid) { [string]$st.Pid } else { "-" }
        $line = "  {0,-3} {1,-11} {2,-24} {3,-14} {4,-7} {5,-7} {6}" -f $i, $svc.id, $svc.name, $st.State, $st.Port, $pidStr, $svc.url
        Write-Host $line -ForegroundColor $st.Color
        if ($st.State -eq 'CRASHED' -or $st.State -eq 'PORT CONFLICT' -or $st.State -eq 'DEGRADED') {
            Write-Host ("      -> {0}" -f $st.Detail) -ForegroundColor $st.Color
        }
        $i++
    }

    Write-Host "--------------------------------------------------------------------------------" -ForegroundColor DarkGray
    Write-Host "  COMMANDS:" -ForegroundColor White
    Write-Host "    [A] Start ALL services        [X] Stop ALL services       [T] Restart ALL" -ForegroundColor Gray
    Write-Host "    [S] Start one service...      [K] Stop one service...     [E] Restart one..." -ForegroundColor Gray
    Write-Host "    [L] Tail service logs...      [R] Refresh status          [Q] Quit console" -ForegroundColor Gray
    Write-Host "    (Shortcut: type e.g. 's1', 'k1', 'e1', 's backend', 'l2')" -ForegroundColor DarkGray
    Write-Host "================================================================================" -ForegroundColor Cyan
}

function Show-LogsInteractive($Service) {
    $outLog = Join-Path $LogDir "$($Service.id).out.log"
    $errLog = Join-Path $LogDir "$($Service.id).err.log"
    Write-Host ""
    Write-Host "--- $($Service.id) STDOUT ($outLog) ---" -ForegroundColor Cyan
    if (Test-Path $outLog) { Get-Content -Path $outLog -Tail $TailLines } else { Write-Host "(no stdout log yet)" -ForegroundColor DarkGray }
    Write-Host "--- $($Service.id) STDERR ($errLog) ---" -ForegroundColor Yellow
    if (Test-Path $errLog) { Get-Content -Path $errLog -Tail $TailLines } else { Write-Host "(no stderr log yet)" -ForegroundColor DarkGray }
}

if ($Action -ne 'menu') {
    $PidState = Load-PidState
    $targets = Resolve-TargetServices $Target
    if ($targets.Count -eq 0) {
        Write-Host "[ERROR] Unknown target service '$Target'." -ForegroundColor Red
        exit 2
    }
    switch ($Action) {
        'status' {
            foreach ($svc in $targets) {
                $st = Get-ServiceStatus $svc $PidState
                $pidCol = if ($st.Pid) { [string]$st.Pid } else { '-' }
                Write-Host ("{0,-10} | {1,-14} | Port {2,-5} | PID {3,-7} | {4} | {5}" -f $st.Id, $st.State, $st.Port, $pidCol, $st.Url, $st.Detail) -ForegroundColor $st.Color
            }
        }
        'start' {
            $allOk = $true
            foreach ($svc in $targets) {
                if (-not (Start-ServiceEntry $svc $PidState)) { $allOk = $false }
            }
            if (-not $allOk) { exit 1 }
        }
        'stop' {
            $allOk = $true
            # Stop frontend before backend by reversing order when stopping all
            $ordered = if ($Target -eq 'all') { [array]$targets[($targets.Count - 1)..0] } else { $targets }
            foreach ($svc in $ordered) {
                if (-not (Stop-ServiceEntry $svc $PidState)) { $allOk = $false }
            }
            if (-not $allOk) { exit 1 }
        }
        'restart' {
            $allOk = $true
            foreach ($svc in $targets) {
                $null = Stop-ServiceEntry $svc $PidState
                if (-not (Start-ServiceEntry $svc $PidState)) { $allOk = $false }
            }
            if (-not $allOk) { exit 1 }
        }
        'logs' {
            foreach ($svc in $targets) { Show-LogsInteractive $svc }
        }
    }
    exit 0
}

# Interactive Mission Control Loop
while ($true) {
    Show-Dashboard
    $rawInput = Read-Host "COMMAND"
    if ($null -eq $rawInput) { break }
    $cmd = $rawInput.Trim()
    if ([string]::IsNullOrWhiteSpace($cmd) -or $cmd -match '^(r|refresh)$') { continue }

    $PidState = Load-PidState

    if ($cmd -match '^(q|quit|exit)$') {
        $running = @()
        foreach ($svc in $Registry.services) {
            $st = Get-ServiceStatus $svc $PidState
            if ($st.State -eq 'ONLINE' -or $st.State -eq 'STARTING') { $running += $svc }
        }
        if ($running.Count -gt 0) {
            $ans = (Read-Host "Stop running IntelliWander services before exiting? [Y/N] (Default: N)").Trim().ToUpperInvariant()
            if ($ans -eq 'Y') {
                foreach ($svc in $running) { $null = Stop-ServiceEntry $svc $PidState }
            }
        }
        Write-Host "Exiting Mission Control." -ForegroundColor Cyan
        break
    }

    if ($cmd -match '^(a|start\s+all)$') {
        foreach ($svc in $Registry.services) { $null = Start-ServiceEntry $svc $PidState }
        $null = Read-Host "Press ENTER to refresh console"
        continue
    }
    if ($cmd -match '^(x|stop\s+all)$') {
        $ordered = [array]$Registry.services[($Registry.services.Count - 1)..0]
        foreach ($svc in $ordered) { $null = Stop-ServiceEntry $svc $PidState }
        $null = Read-Host "Press ENTER to refresh console"
        continue
    }
    if ($cmd -match '^(t|restart\s+all)$') {
        $ordered = [array]$Registry.services[($Registry.services.Count - 1)..0]
        foreach ($svc in $ordered) { $null = Stop-ServiceEntry $svc $PidState }
        foreach ($svc in $Registry.services) { $null = Start-ServiceEntry $svc $PidState }
        $null = Read-Host "Press ENTER to refresh console"
        continue
    }

    # Parse single-letter prompt or shorthand (e.g. "s1", "k 2", "start backend", "l1")
    $verb = $null
    $arg = $null
    if ($cmd -match '^([skel])\s*(.+)$') {
        $short = $Matches[1].ToLowerInvariant()
        $arg = $Matches[2].Trim()
        $verb = switch ($short) { 's' { 'start' } 'k' { 'stop' } 'e' { 'restart' } 'l' { 'logs' } }
    } elseif ($cmd -match '^(start|stop|restart|logs)\s+(.+)$') {
        $verb = $Matches[1].ToLowerInvariant()
        $arg = $Matches[2].Trim()
    } elseif ($cmd -match '^[skel]$') {
        $short = $cmd.ToLowerInvariant()
        $verb = switch ($short) { 's' { 'start' } 'k' { 'stop' } 'e' { 'restart' } 'l' { 'logs' } }
        $arg = (Read-Host "Enter service # or id (e.g. 1, 2, backend, frontend, or all)").Trim()
    }

    if ($verb -and $arg) {
        $targets = Resolve-TargetServices $arg
        if ($targets.Count -eq 0) {
            Write-Host "[WARN] No matching service found for '$arg'." -ForegroundColor Yellow
        } else {
            foreach ($svc in $targets) {
                switch ($verb) {
                    'start'   { $null = Start-ServiceEntry $svc $PidState }
                    'stop'    { $null = Stop-ServiceEntry $svc $PidState }
                    'restart' { $null = Stop-ServiceEntry $svc $PidState; $null = Start-ServiceEntry $svc $PidState }
                    'logs'    { Show-LogsInteractive $svc }
                }
            }
        }
        $null = Read-Host "Press ENTER to refresh console"
    } else {
        Write-Host "[WARN] Unknown command '$cmd'." -ForegroundColor Yellow
        Start-Sleep -Milliseconds 900
    }
}
