# 收集发布资产
# 用法：powershell -ExecutionPolicy Bypass -File installer\release.ps1
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$output = Join-Path $root 'output'
$release = Join-Path $root 'release\v0.1.1'
New-Item -ItemType Directory -Force -Path $release | Out-Null

$map = @(
    @{ src = (Join-Path $output 'mdLeaf_0.1.1_x64-components-setup.exe'); dst = 'mdLeaf-0.1.1-windows-x64-setup.exe' },
    @{ src = (Join-Path $output 'linux\mdLeaf_0.1.1_amd64.deb');            dst = 'mdLeaf-0.1.1-linux-amd64.deb' },
    @{ src = (Join-Path $output 'linux\mdLeaf_0.1.1_amd64.AppImage');       dst = 'mdLeaf-0.1.1-linux-x86_64.AppImage' },
    @{ src = (Join-Path $output 'macos\mdLeaf_0.1.1_macos_universal.dmg');  dst = 'mdLeaf-0.1.1-macos-universal.dmg' },
    @{ src = (Join-Path $output 'macos\mdLeaf_0.1.1_macos_arm64.dmg');      dst = 'mdLeaf-0.1.1-macos-arm64.dmg' },
    @{ src = (Join-Path $output 'macos\mdLeaf_0.1.1_macos_x64.dmg');        dst = 'mdLeaf-0.1.1-macos-x64.dmg' }
)

foreach ($item in $map) {
    if (Test-Path $item.src) {
        Copy-Item $item.src (Join-Path $release $item.dst) -Force
        Write-Host ('copied {0}' -f $item.dst)
    } else {
        Write-Warning ('missing {0}' -f $item.src)
    }
}

# 便携版（可选）
$portable = Join-Path $output 'mdleaf-portable.exe'
if (Test-Path $portable) {
    Copy-Item $portable (Join-Path $release 'mdLeaf-0.1.1-windows-x64-portable.exe') -Force
}

# 校验和
$lines = Get-ChildItem $release -File | Where-Object { $_.Name -ne 'SHA256SUMS' } | Sort-Object Name | ForEach-Object {
    $hash = (Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLower()
    '{0}  {1}' -f $hash, $_.Name
}
$lines | Set-Content (Join-Path $release 'SHA256SUMS') -Encoding ascii

Write-Host ''
Write-Host ('release dir: {0}' -f $release)
Get-ChildItem $release | Select-Object Name, @{n='MB';e={[math]::Round($_.Length/1MB,2)}} | Format-Table -AutoSize
