param(
    [string]$Distro = "Ubuntu-24.04",
    [int]$Port = 8000,
    [int]$MaxModelLen = 8192,
    [double]$GpuMemoryUtilization = 0.75
)

$ErrorActionPreference = "Stop"

Write-Host "Starting Limite 1B Violetto (vLLM + limite plugin) in WSL2 ($Distro)..." -ForegroundColor Cyan

$winServeSh = Join-Path $PSScriptRoot "serve_limite_wsl.sh"
$wslServeSh = "/mnt/" + $winServeSh.Substring(0, 1).ToLower() + ($winServeSh.Substring(2) -replace '\\', '/')
wsl -d $Distro -- bash "$wslServeSh" $Port $MaxModelLen $GpuMemoryUtilization
