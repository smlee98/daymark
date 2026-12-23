#requires -Version 7.0
# Exercise the venv shim + Windows multiprocessing chain without starting any server.
& {
    . "$PSScriptRoot/../dev.ps1" status
    $local = Join-Path ([IO.Path]::GetTempPath()) ("wm-stop-" + [guid]::NewGuid())
    [void](New-Item -ItemType Directory -Path $local)
    $worker = Join-Path $local 'probe.py'
    $ready = Join-Path $local 'ready'
    @"
import multiprocessing, os, sys, time
from pathlib import Path

def wait():
    Path(sys.argv[1]).write_text(str(os.getpid()))
    time.sleep(25)

if __name__ == '__main__':
    child = multiprocessing.Process(target=wait)
    child.start()
    child.join()
"@ | Set-Content -LiteralPath $worker -Encoding utf8
    $start = Start-Process -FilePath $python -ArgumentList ('"{0}" "{1}" "{2}\app"' -f $worker,$ready,$backend) -WindowStyle Hidden -PassThru
    try {
        for ($i=0; $i -lt 100 -and !(Test-Path $ready); $i++) { Start-Sleep -Milliseconds 100 }
        $leaf = Get-Process -Id ([int](Get-Content $ready -Raw))
        $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$($start.Id)"
        @{ id=$start.Id; root=$root; exe=$proc.ExecutablePath; created=$proc.CreationDate.ToUniversalTime().Ticks } |
            ConvertTo-Json | Set-Content -LiteralPath "$local/backend.pid.json"
        function Test-Port([int]$Port) { return $false }
        Stop-App backend
        if (!$leaf.WaitForExit(2500)) { throw "Python worker outlived launcher" }
        'Isolated process-tree stop passed'
    } finally {
        if (!$start.HasExited) { $start.Kill($true) }
        if ($leaf -and !$leaf.HasExited) { $leaf.Kill() }
        foreach ($name in 'probe.py','ready','backend.pid.json') {
            Remove-Item -LiteralPath (Join-Path $local $name) -ErrorAction SilentlyContinue
        }
        [IO.Directory]::Delete($local)
    }
}
