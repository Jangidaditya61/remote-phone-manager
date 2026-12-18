# Stops only the server from this folder.
$app = Join-Path $PSScriptRoot "app\index.js"
$found = Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like "*$app*" }
$found | ForEach-Object { Stop-Process -Id $_.ProcessId }
