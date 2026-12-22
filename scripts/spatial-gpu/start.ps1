param([switch]$Restart)

$ErrorActionPreference = 'Stop'
$spatialRepoRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$spatialWorkDir = Join-Path $spatialRepoRoot '.artifacts/spatial-worker'
New-Item -ItemType Directory -Force -Path $spatialWorkDir | Out-Null
$spatialWorkerLock = Join-Path $spatialWorkDir 'worker.lock'
$spatialWorkerScript = Join-Path $PSScriptRoot 'worker.mjs'
if (Test-Path -LiteralPath $spatialWorkerLock) {
    $spatialExistingPid = [int](Get-Content -LiteralPath $spatialWorkerLock -Raw)
    $spatialExistingProcess = Get-CimInstance Win32_Process -Filter "ProcessId=$spatialExistingPid" -ErrorAction SilentlyContinue
    if (([string]$spatialExistingProcess.CommandLine).Replace('/', '\') -like '*scripts\spatial-gpu\worker.mjs*') {
        if (-not $Restart) {
            Write-Output "Spatial worker already running: $spatialExistingPid"
            exit 0
        }
        if ($spatialExistingProcess.Name -ne 'node.exe' -or
            ([string]$spatialExistingProcess.CommandLine).IndexOf($spatialWorkerScript, [StringComparison]::OrdinalIgnoreCase) -lt 0) {
            throw 'Cannot confirm that the running worker belongs to this checkout.'
        }
        $spatialModelWait = (Get-Date).AddSeconds(75)
        while (Get-CimInstance Win32_Process -Filter "ParentProcessId=$spatialExistingPid" | Where-Object { $_.Name -match '^python(w)?\.exe$' }) {
            if ((Get-Date) -ge $spatialModelWait) { throw 'The spatial worker is still using the GPU.' }
            Start-Sleep -Seconds 3
        }
        $spatialCurrentProcess = Get-CimInstance Win32_Process -Filter "ProcessId=$spatialExistingPid"
        if ($spatialCurrentProcess.CreationDate -ne $spatialExistingProcess.CreationDate) {
            throw 'The spatial worker changed while waiting for it to become idle.'
        }
        $spatialProcessToStop = Get-Process -Id $spatialExistingPid
        Stop-Process -InputObject $spatialProcessToStop
        if (-not $spatialProcessToStop.WaitForExit(15000)) { throw 'The previous spatial worker did not stop.' }
    }
    Remove-Item -LiteralPath $spatialWorkerLock
}
$spatialNodeExecutable = (Get-Command node -ErrorAction Stop).Source
$spatialProcess = Start-Process -FilePath $spatialNodeExecutable -ArgumentList "`"$spatialWorkerScript`"" -WorkingDirectory $spatialRepoRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $spatialWorkDir 'worker.log') -RedirectStandardError (Join-Path $spatialWorkDir 'worker-errors.log')
Write-Output "Spatial worker started: $($spatialProcess.Id). Logs: $spatialWorkDir"
