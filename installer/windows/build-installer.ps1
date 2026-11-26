# Build the mdLeaf Windows installer with component selection.
# Usage: powershell -ExecutionPolicy Bypass -File installer\windows\build-installer.ps1
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$app = Join-Path $root 'app'
$stage = Join-Path $root 'temp\nsis-stage'
$outputDir = Join-Path $root 'output'

$desktopExe = Join-Path $app 'src-tauri\target\release\mdleaf.exe'
$serveExe = Join-Path $root 'server\target\release\mdleaf-server.exe'
$icon = Join-Path $app 'src-tauri\icons\icon.ico'
$nsiSource = Join-Path $PSScriptRoot 'mdleaf.nsi'

foreach ($file in @($desktopExe, $serveExe, $icon, $nsiSource)) {
    if (-not (Test-Path $file)) { throw "missing input: $file (build app/server first)" }
}

$makensis = $env:MAKENSIS
if (-not $makensis) {
    $candidates = @(
        (Join-Path $env:LOCALAPPDATA 'tauri\NSIS\makensis.exe'),
        (Join-Path $env:ProgramFiles 'NSIS\makensis.exe'),
        (Join-Path ${env:ProgramFiles(x86)} 'NSIS\makensis.exe')
    )
    $makensis = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
}
if (-not $makensis) { throw 'makensis not found; install NSIS or set $env:MAKENSIS' }

if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Force -Path $stage | Out-Null
New-Item -ItemType Directory -Force -Path $outputDir | Out-Null

Copy-Item $desktopExe (Join-Path $stage 'mdleaf.exe')
Copy-Item $serveExe (Join-Path $stage 'mdleaf-serve.exe')
Copy-Item $icon (Join-Path $stage 'icon.ico')

# NSIS needs UTF-8 with BOM for the Chinese strings.
$nsiText = Get-Content $nsiSource -Raw -Encoding UTF8
[System.IO.File]::WriteAllText((Join-Path $stage 'mdleaf.nsi'), $nsiText, (New-Object System.Text.UTF8Encoding($true)))

$env:NSISDIR = Split-Path -Parent $makensis
Push-Location $stage
try {
    & $makensis '/V2' 'mdleaf.nsi'
    if ($LASTEXITCODE -ne 0) { throw "makensis failed: $LASTEXITCODE" }
} finally {
    Pop-Location
}

$installer = Join-Path $stage 'mdLeaf_0.1.1_x64-setup.exe'
if (-not (Test-Path $installer)) { throw 'installer not produced' }
$target = Join-Path $outputDir 'mdLeaf_0.1.1_x64-components-setup.exe'
Copy-Item $installer $target -Force
$size = (Get-Item $target).Length / 1MB
$hash = (Get-FileHash $target -Algorithm SHA256).Hash
Write-Host ('installer: {0} ({1:N2} MB)' -f $target, $size)
Write-Host ('sha256: {0}' -f $hash)
