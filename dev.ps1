#requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Position = 0)]
    [ValidateSet('on','off','restart','status','menu')]
    [string]$Action = 'status',
    [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$local = Join-Path $env:LOCALAPPDATA 'WorkManager\local'
$pgDir = Join-Path $env:LOCALAPPDATA 'WorkManager\postgresql16'
$pgData = Join-Path $pgDir 'data'
$pgBin = $env:WORK_MANAGER_PG_BIN
if (!$pgBin) {
    $pgBin = Join-Path $env:LOCALAPPDATA 'Programs\PostgreSQL\16\bin'
    if (!(Test-Path -LiteralPath "$pgBin\pg_ctl.exe")) {
        $pgBin = Join-Path $env:ProgramFiles 'PostgreSQL\16\bin'
    }
}
$pgBin = [IO.Path]::GetFullPath($pgBin).TrimEnd('\')
$pgCtl = Join-Path $pgBin 'pg_ctl.exe'
$backend = Join-Path $PSScriptRoot 'backend'
$frontend = Join-Path $PSScriptRoot 'frontend'
$python = Join-Path $backend '.venv\Scripts\python.exe'
$next = Join-Path $frontend 'node_modules\next\dist\bin\next'
$ports = @{ frontend = 3000; backend = 14800; postgres = 5432 }

function Get-NodePath {
    $default = Join-Path $env:APPDATA 'fnm\aliases\default\node.exe'
    if (Test-Path -LiteralPath $default) { return $default }
    return (Get-Command node.exe -ErrorAction Stop).Source
}

function Test-Port([int]$Port) {
    $network = [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties()
    return $Port -in $network.GetActiveTcpListeners().Port
}

function Get-ManagedProcess([string]$Name) {
    if ($Name -eq 'postgres') {
        $file = Join-Path $pgData 'postmaster.pid'
        if (!(Test-Path -LiteralPath $file)) { return }
        $info = Get-Content -LiteralPath $file -TotalCount 4
        if ($info.Count -lt 4 -or $info[1].Replace('/','\') -ne $pgData -or $info[3] -ne '5432') { return }
        $proc = Get-CimInstance Win32_Process -Filter ("ProcessId={0}" -f [int]$info[0])
        if ($proc -and $proc.ExecutablePath -eq "$pgBin\postgres.exe" -and
            $proc.CommandLine.Replace('/','\').Contains($pgData, [StringComparison]::OrdinalIgnoreCase)) { return $proc }
        return
    }
    $file = Join-Path $local "$Name.pid.json"
    if (!(Test-Path -LiteralPath $file)) { return }
    $saved = Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
    if ($saved.root -ne $root) { throw "$Name 상태 파일이 다른 프로젝트 경로에 속합니다: $file" }
    $proc = Get-CimInstance Win32_Process -Filter ("ProcessId={0}" -f [int]$saved.id)
    if (!$proc -or $proc.CreationDate.ToUniversalTime().Ticks -ne $saved.created) { return }
    $marker = if ($Name -eq 'frontend') { $next } else { "$backend\app" }
    if (!$proc.CommandLine -or !$proc.CommandLine.Contains($marker, [StringComparison]::OrdinalIgnoreCase) -or
        $proc.ExecutablePath -ne $saved.exe) { throw "$Name 프로세스 소유권을 확인하지 못했습니다." }
    return $proc
}

function Show-Status {
    foreach ($name in 'postgres','backend','frontend') {
        $proc = Get-ManagedProcess $name
        $listening = Test-Port $ports[$name]
        $state = if ($proc -and $listening) { "ON (PID $($proc.ProcessId))" }
                 elseif ($proc) { "프로세스 있음, 포트 대기 중 (PID $($proc.ProcessId))" }
                 elseif ($listening) { '다른 프로세스가 사용 중 (제어하지 않음)' }
                 else { 'OFF' }
        Write-Host ('{0,-10} 127.0.0.1:{1,-5}  {2}' -f $name,$ports[$name],$state)
    }
    Write-Host "로그: $local  /  $pgDir\server.log"
}

function Test-Environment {
    foreach ($file in $pgCtl,"$pgBin\pg_dump.exe","$pgBin\pg_restore.exe","$pgData\PG_VERSION",$python,"$backend\.env",$next,(Get-NodePath)) {
        if (!(Test-Path -LiteralPath $file -PathType Leaf)) { throw "필요한 파일이 없습니다: $file" }
    }
    if ((Get-Content -LiteralPath "$pgData\PG_VERSION" -Raw).Trim() -ne '16') {
        throw '전용 클러스터는 PostgreSQL 16이어야 합니다.'
    }
    Push-Location -LiteralPath $backend
    try {
        & $python -X utf8 dev_database.py
        if ($LASTEXITCODE) { throw '로컬 DB 설정 확인에 실패했습니다.' }
    } finally { Pop-Location }
}

function Assert-Ports {
    foreach ($name in 'postgres','backend','frontend') {
        if ((Test-Port $ports[$name]) -and !(Get-ManagedProcess $name)) {
            throw "$name 포트 $($ports[$name])를 외부 프로세스가 사용합니다. 임의 종료하지 않습니다."
        }
    }
}

function Start-Database {
    if (!(Get-ManagedProcess 'postgres')) {
        & $pgCtl start -D $pgData -l "$pgDir\server.log" -w -t 30
        if ($LASTEXITCODE) { throw "PostgreSQL 시작 실패: $pgDir\server.log" }
    }
    $pg = Get-ManagedProcess 'postgres'
    if (!$pg -or !(Get-NetTCPConnection -State Listen -LocalPort 5432 -OwningProcess $pg.ProcessId -ErrorAction SilentlyContinue)) {
        throw '이 프로젝트의 PostgreSQL 리스너를 확인하지 못했습니다.'
    }
}

function Start-App([string]$Name) {
    if (Get-ManagedProcess $Name) { return }
    if ($Name -eq 'backend') {
        $exe = $python
        $dir = $backend
        $arguments = '-X utf8 -m uvicorn app.main:app --host 127.0.0.1 --port 14800 --reload --reload-dir "{0}\app"' -f $backend
    } else {
        $exe = Get-NodePath
        $dir = $frontend
        $arguments = '"{0}" dev --hostname 127.0.0.1 --port 3000' -f $next
    }
    Write-Host "$Name 시작 중..."
    $process = Start-Process -FilePath $exe -ArgumentList $arguments -WorkingDirectory $dir -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput "$local\$Name.log" -RedirectStandardError "$local\$Name.err.log"
    try {
        $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$($process.Id)"
        if (!$proc) { throw "$Name 시작 실패: $local\$Name.err.log" }
        @{ id = $process.Id; created = $proc.CreationDate.ToUniversalTime().Ticks
           root = $root; exe = $proc.ExecutablePath } | ConvertTo-Json |
            Set-Content -LiteralPath "$local\$Name.pid.json" -Encoding utf8
    } catch {
        if (!$process.HasExited) { $process.Kill($true) }
        throw
    }
}

function Wait-App([string]$Name) {
    $until = [DateTime]::UtcNow.AddSeconds(90)
    $url = if ($Name -eq 'backend') { 'http://127.0.0.1:14800/health' } else { 'http://127.0.0.1:3000/login' }
    $proc = Get-ManagedProcess $Name
    while ($proc -and [DateTime]::UtcNow -lt $until) {
        if (!(Get-Process -Id $proc.ProcessId -ErrorAction SilentlyContinue)) { break }
        if (Test-Port $ports[$Name]) {
            try {
                $result = Invoke-WebRequest -Uri $url -NoProxy -TimeoutSec 8
                if ($result.StatusCode -eq 200 -and ($Name -eq 'frontend' -or ($result.Content | ConvertFrom-Json).db)) { return }
            } catch { } # The reloader can open a socket before the app is ready.
        }
        Start-Sleep -Milliseconds 500
    }
    throw "$Name 준비 실패: $local\$Name.err.log"
}

function Get-PythonChildren($Parent) {
    # Pin live handles before the venv launcher exits. On Windows Kill(true)
    # can lose the multiprocessing worker when its intermediate shim exits.
    $children = Get-CimInstance Win32_Process -Filter ("ParentProcessId={0} AND Name='python.exe'" -f $Parent.Id)
    foreach ($child in $children) {
        if ($child.CreationDate -lt $Parent.StartTime -or $Parent.HasExited) { continue }
        $handle = Get-Process -Id $child.ProcessId -ErrorAction SilentlyContinue
        if (!$handle -or $handle.HasExited) { continue }
        $null = $handle.SafeHandle
        if ([Math]::Abs($handle.StartTime.ToUniversalTime().Ticks - $child.CreationDate.ToUniversalTime().Ticks) -gt 10) { continue }
        $handle
        Get-PythonChildren $handle
    }
}

function Stop-App([string]$Name) {
    $proc = Get-ManagedProcess $Name
    if (!$proc) { return }
    Write-Host "$Name 종료 중..."
    $process = Get-Process -Id $proc.ProcessId -ErrorAction Stop
    if ([Math]::Abs($process.StartTime.ToUniversalTime().Ticks - $proc.CreationDate.ToUniversalTime().Ticks) -gt 10) {
        throw "$Name 프로세스가 바뀌었습니다. 종료하지 않습니다."
    }
    $workers = if ($Name -eq 'backend') { Get-PythonChildren $process }
    if (!$process.HasExited) { $process.Kill($true) }
    if (!$process.WaitForExit(10000)) { throw "$Name 종료 시간 초과" }
    foreach ($worker in $workers) {
        if (!$worker.HasExited) { $worker.Kill() }
        if (!$worker.WaitForExit(5000)) { throw '백엔드 작업 프로세스 종료 시간 초과' }
    }
    for ($n = 0; $n -lt 40 -and (Test-Port $ports[$Name]); $n++) { Start-Sleep -Milliseconds 250 }
    if (Test-Port $ports[$Name]) { throw "$Name 포트가 아직 사용 중입니다. DB는 종료하지 않습니다." }
    Remove-Item -LiteralPath "$local\$Name.pid.json" -ErrorAction SilentlyContinue
}

function Stop-Database {
    if ((Test-Port 14800) -or (Test-Port 3000)) { throw '웹 서비스가 남아 있어 DB를 중지하지 않습니다.' }
    if (Get-ManagedProcess 'postgres') {
        & $pgCtl stop -D $pgData -m fast -w -t 30
        if ($LASTEXITCODE) { throw "PostgreSQL 종료 실패: $pgDir\server.log" }
    }
}

function Start-Stack {
    $existing = @{}
    foreach ($name in $ports.Keys) { $existing[$name] = [bool](Get-ManagedProcess $name) }
    $oldUrl = $env:BACKEND_INTERNAL_URL
    $oldTelemetry = $env:NEXT_TELEMETRY_DISABLED
    try {
        New-Item -ItemType Directory -Force -Path $local | Out-Null
        Start-Database
        if (!$existing.backend) {
            Push-Location -LiteralPath $backend
            try {
                & $python -X utf8 dev_database.py --prepare "$pgBin\pg_dump.exe" "$local\backups"
                if ($LASTEXITCODE) { throw 'DB 준비 실패. 백엔드를 시작하지 않습니다.' }
            } finally { Pop-Location }
        }
        $env:BACKEND_INTERNAL_URL = 'http://127.0.0.1:14800'
        $env:NEXT_TELEMETRY_DISABLED = '1'
        foreach ($name in 'backend','frontend') { Start-App $name; Wait-App $name }
        Write-Host '준비 완료: http://127.0.0.1:3000/login'
    } catch {
        foreach ($name in 'frontend','backend') { if (!$existing[$name]) { Stop-App $name } }
        if (!$existing.postgres) { Stop-Database }
        throw
    } finally {
        $env:BACKEND_INTERNAL_URL = $oldUrl
        $env:NEXT_TELEMETRY_DISABLED = $oldTelemetry
    }
}

if ($Action -eq 'menu') {
    Show-Status
    $choice = Read-Host '1 켜기 / 2 끄기 / 3 재시작 / Enter 취소'
    $selected = @{ '1' = 'on'; '2' = 'off'; '3' = 'restart' }[$choice]
    if (!$selected) { return }
    $Action = $selected
}
if ($Action -eq 'status') { Show-Status; return }

$mutex = [Threading.Mutex]::new($false, 'Local\WorkManager-Dev-Stack')
$held = $false
try {
    try { $held = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $held = $true }
    if (!$held) { throw '이미 다른 실행/종료 작업이 진행 중입니다.' }
    if ($Action -ne 'off') { Test-Environment }
    Assert-Ports
    if ($DryRun) {
        Write-Host "[점검 전용] $Action - 실제 실행, 종료, DB 변경 없음"
    } else {
        if ($Action -in 'off','restart') { Stop-App 'frontend'; Stop-App 'backend'; Stop-Database }
        if ($Action -in 'on','restart') { Start-Stack }
    }
    Show-Status
} finally {
    if ($held) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
