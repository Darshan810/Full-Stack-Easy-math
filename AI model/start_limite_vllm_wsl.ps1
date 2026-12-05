param(
    [string]$Distro = "Ubuntu-24.04",
    [int]$Port = 8000,
    [int]$MaxModelLen = 8192,
    [double]$GpuMemoryUtilization = 0.75
)

$ErrorActionPreference = "Stop"

Write-Host "Starting Limite 1B Violetto (vLLM + limite plugin) in WSL2 ($Distro)..." -ForegroundColor Cyan

wsl -d $Distro -- bash "/mnt/c/Users/slcre/Desktop/Main project/AI model/serve_limite_wsl.sh" $Port $MaxModelLen $GpuMemoryUtilization
