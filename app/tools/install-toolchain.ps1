# mdLeaf build toolchain installer (Windows)
# ASCII-only on purpose: Windows PowerShell 5.1 mis-parses UTF-8 without BOM.
# Usage (normal PowerShell is enough - the script self-elevates via UAC):
#   powershell -ExecutionPolicy Bypass -File tools\install-toolchain.ps1
$ErrorActionPreference = 'Stop'

$script:LogPath = Join-Path $env:TEMP 'mdleaf-toolchain.log'

function Write-Log {
    param([string]$Message)
    $line = '[{0}] {1}' -f (Get-Date -Format 'HH:mm:ss'), $Message
    Write-Host $line
    Add-Content -Path $script:LogPath -Value $line -Encoding UTF8
}

Set-Content -Path $script:LogPath -Value '' -Encoding UTF8
Write-Log 'mdLeaf toolchain installer started.'

$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object Security.Principal.WindowsPrincipal($identity)
$isAdmin = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

if (-not $isAdmin) {
    Write-Host ''
    Write-Host 'Administrator privileges are required (Visual Studio Build Tools).'
    Write-Host 'Trying to show a UAC prompt - please click Yes.' -ForegroundColor Yellow
    $argList = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $PSCommandPath)
    try {
        Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList $argList -ErrorAction Stop
        Write-Host ''
        Write-Host 'Elevated installer launched in a new window.'
        Write-Host ('Progress log: {0}' -f $script:LogPath)
        exit 0
    } catch {
        Write-Log ('Elevation failed: ' + $_.Exception.Message)
        Write-Host ''
        Write-Host 'UAC was canceled or could not be shown. Two reliable options:'
        Write-Host ''
        Write-Host '  Option 1 (recommended): right-click this file and choose "Run as administrator":'
        Write-Host ('    {0}' -f (Join-Path $PSScriptRoot 'install-toolchain.cmd'))
        Write-Host ''
        Write-Host '  Option 2: press Win+X, open "Terminal (Admin)", then run:'
        Write-Host ('    powershell -ExecutionPolicy Bypass -File "{0}"' -f $PSCommandPath)
        Write-Host ''
        exit 1
    }
}

Write-Log 'Elevated session confirmed.'

$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
if (Test-Path $vswhere) {
    $existing = & $vswhere -products * -latest -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
    if ($existing) {
        Write-Log ('MSVC toolchain already installed: ' + $existing)
        Write-Log 'Nothing to do for Visual Studio.'
        $skipVs = $true
    } else {
        $skipVs = $false
    }
} else {
    $skipVs = $false
}

if (-not $skipVs) {
    $winget = Get-Command winget -ErrorAction SilentlyContinue
    if (-not $winget) {
        Write-Log 'FAILED: winget not found. Install App Installer from Microsoft Store, or install VS Build Tools manually from https://aka.ms/vs/17/release/vs_BuildTools.exe'
        exit 1
    }

    Write-Log 'Installing Visual Studio 2022 Build Tools (VCTools workload, 3-5 GB, 10-20 min).'
    $override = '--quiet --wait --norestart --nocache --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended'
    $wingetArgs = @(
        'install',
        '--id', 'Microsoft.VisualStudio.2022.BuildTools',
        '--exact',
        '--accept-package-agreements',
        '--accept-source-agreements',
        '--disable-interactivity',
        '--override', $override
    )
    & winget @wingetArgs
    $exit = $LASTEXITCODE
    Write-Log ('winget exit code: ' + $exit)

    if ($exit -ne 0) {
        Write-Log 'FAILED: winget install returned a non-zero exit code.'
        Write-Log 'Manual fallback: download https://aka.ms/vs/17/release/vs_BuildTools.exe and select "Desktop development with C++".'
        exit 1
    }
}

if (Test-Path $vswhere) {
    $vcPath = & $vswhere -products * -latest -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
    if ($vcPath) {
        Write-Log ('VC tools verified: ' + $vcPath)
    } else {
        Write-Log 'WARNING: VC tools not found by vswhere after install.'
    }
}

$cargo = Join-Path $HOME '.cargo\bin\cargo.exe'
if (Test-Path $cargo) {
    $cargoVersion = & $cargo --version
    Write-Log ('Rust already installed: ' + $cargoVersion)
} else {
    Write-Log 'Rust not found - installing rustup (per-user, no admin needed).'
    $rustup = Join-Path $env:TEMP 'rustup-init.exe'
    try {
        Invoke-WebRequest -Uri 'https://static.rust-lang.org/rustup/dist/x86_64-pc-windows-msvc/rustup-init.exe' -OutFile $rustup -UseBasicParsing
        & $rustup -y --profile minimal --default-toolchain stable-x86_64-pc-windows-msvc --no-modify-path
        Write-Log ('rustup exit code: ' + $LASTEXITCODE)
    } catch {
        Write-Log ('FAILED to install Rust: ' + $_.Exception.Message)
        exit 1
    }
}

Write-Log 'DONE. Next: powershell -ExecutionPolicy Bypass -File tools\build-desktop.ps1'
exit 0
