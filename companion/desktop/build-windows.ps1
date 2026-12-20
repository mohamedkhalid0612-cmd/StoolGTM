[CmdletBinding()]
param(
    [string]$NodePath = (Get-Command node -CommandType Application | Select-Object -First 1 -ExpandProperty Source),
    [string]$OutputPath
)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
if (!$OutputPath) { $OutputPath = Join-Path $repo 'public/downloads/stoolgtm-companion-setup.exe' }
$OutputPath = [IO.Path]::GetFullPath($OutputPath)
$nodeArchitecture = & $NodePath -p 'process.arch'
$nodeVersion = & $NodePath -p 'Number(process.versions.node.split(".")[0])'
if ($nodeArchitecture -ne 'x64' -or [int]$nodeVersion -lt 22) { throw 'Use a Windows x64 Node.js 22 or newer executable.' }
$playwright = Join-Path $repo 'companion/node_modules/playwright-core'
if (!(Test-Path -LiteralPath (Join-Path $playwright 'package.json'))) {
    throw 'Install the companion package dependencies from its lockfile before building.'
}
$csc = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
if (!(Test-Path -LiteralPath $csc)) { throw 'The Windows .NET Framework compiler is required.' }

$cachePath = Join-Path $repo 'node_modules/.cache'
New-Item -ItemType Directory -Path $cachePath -Force | Out-Null
$cache = (Resolve-Path -LiteralPath $cachePath).Path
$stage = Join-Path $cache ('companion-setup-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $stage | Out-Null
$stage = (Resolve-Path -LiteralPath $stage).Path
if (![IO.Path]::GetDirectoryName($stage).Equals($cache, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'The installer build directory is outside the local cache.'
}
try {
    $payload = Join-Path $stage 'payload'
    New-Item -ItemType Directory -Path $payload | Out-Null
    New-Item -ItemType Directory -Path (Join-Path $payload 'desktop') | Out-Null
    New-Item -ItemType Directory -Path (Join-Path $payload 'node_modules') | Out-Null
    Copy-Item -LiteralPath $NodePath -Destination (Join-Path $payload 'node.exe')
    $nodeLicense = Join-Path (Split-Path -Parent $NodePath) 'LICENSE'
    if (!(Test-Path -LiteralPath $nodeLicense)) { throw 'The Node.js distribution must include its LICENSE file.' }
    Copy-Item -LiteralPath $nodeLicense -Destination (Join-Path $payload 'NODE-LICENSE.txt')
    Copy-Item -LiteralPath (Join-Path $repo 'companion/src') -Destination $payload -Recurse
    Copy-Item -LiteralPath $playwright -Destination (Join-Path $payload 'node_modules') -Recurse
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'bridge.mjs') -Destination (Join-Path $payload 'desktop/bridge.mjs')
    $companion = Join-Path $payload 'StoolGTM Companion.exe'
    & $csc /nologo /target:winexe /platform:x64 /optimize+ "/out:$companion" /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Web.dll /r:System.Web.Extensions.dll (Join-Path $PSScriptRoot 'Companion.cs')
    if ($LASTEXITCODE -ne 0) { throw 'The desktop companion build failed.' }

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = Join-Path $stage 'companion.zip'
    [IO.Compression.ZipFile]::CreateFromDirectory($payload, $archive, [IO.Compression.CompressionLevel]::Optimal, $false)
    $installer = Join-Path $stage 'setup.exe'
    & $csc /nologo /target:winexe /platform:x64 /optimize+ "/out:$installer" "/resource:$archive,CompanionPayload" /r:System.Windows.Forms.dll /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll /r:Microsoft.CSharp.dll (Join-Path $PSScriptRoot 'Setup.cs')
    if ($LASTEXITCODE -ne 0) { throw 'The installer build failed.' }
    New-Item -ItemType Directory -Path (Split-Path -Parent $OutputPath) -Force | Out-Null
    Copy-Item -LiteralPath $installer -Destination $OutputPath -Force
    Get-FileHash -LiteralPath $OutputPath -Algorithm SHA256
} finally {
    Remove-Item -LiteralPath $stage -Recurse -Force
}
