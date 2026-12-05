$pythonExe = if ($env:LIMITE_PYTHON) { $env:LIMITE_PYTHON } else { "python" }
& $pythonExe "$PSScriptRoot\limite_server.py"
