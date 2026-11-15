<#
.SYNOPSIS
Build the web domain as a Node SEA native executable.

The domain repository is expected to be checked out at:
  <RepoRoot>/domains/web
with the Node SDK at:
  <RepoRoot>/sdk/atelier-sdk-<version>.tgz

Static dist/ is shipped next to the executable.
#>
param(
    [Parameter(Mandatory = $true)]
    [string]$OutDir,

    [string]$RepoRoot = '',
    [string]$Node = 'node',
    [string]$Python = 'python',
    [string]$Esbuild = '',
    [switch]$KeepBuild
)

$ErrorActionPreference = 'Stop'
$OutDir = [System.IO.Path]::GetFullPath($OutDir)
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $RepoRoot) {
    $RepoRoot = (Resolve-Path (Join-Path $scriptDir '..\..')).Path
}
$webSrc = Join-Path $RepoRoot 'domains\web'
if (-not (Test-Path $webSrc)) { throw "web source not found: $webSrc" }
if (-not $Esbuild) {
    $Esbuild = Join-Path $webSrc 'node_modules\@esbuild\win32-x64\esbuild.exe'
}
if (-not (Test-Path $Esbuild)) { throw "esbuild not found: $Esbuild" }
New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
$build = Join-Path $OutDir '.web-build'
$src = Join-Path $build 'src'
Remove-Item $build -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Path $src -Force | Out-Null

Copy-Item (Join-Path $webSrc '*') $src -Recurse -Force
Remove-Item (Join-Path $src 'node_modules') -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path $src 'dist') -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path $src 'tests') -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path $src 'packaging') -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Junction -Path (Join-Path $src 'node_modules') -Target (Join-Path $webSrc 'node_modules') | Out-Null

# SDK is loaded through a dynamic require in server.mjs. Replace it with a
# static import in the build copy so esbuild can bundle it into the SEA.
$server = Join-Path $src 'server.mjs'
$text = [System.IO.File]::ReadAllText($server)
$needle = "const { AtelierDomain } = require('atelier-sdk');"
if (-not $text.Contains($needle)) { throw 'atelier-sdk require line not found' }
$text = $text.Replace($needle, "import { AtelierDomain } from 'atelier-sdk';")
[System.IO.File]::WriteAllText($server, $text, (New-Object System.Text.UTF8Encoding($false)))

$bundle = Join-Path $build 'server.cjs'
Push-Location $src
try {
    & $Esbuild server.mjs --bundle --platform=node --format=cjs --outfile=$bundle --log-level=warning
    if ($LASTEXITCODE -ne 0) { throw 'esbuild failed' }
}
finally { Pop-Location }

& $Python (Join-Path $scriptDir 'patch_web_bundle.py') $bundle
if ($LASTEXITCODE -ne 0) { throw 'bundle path patch failed' }

$seaConfig = Join-Path $build 'sea-config.json'
$seaJson = @{
    main = $bundle
    output = (Join-Path $build 'sea-prep.blob')
    disableExperimentalSEAWarning = $true
    useSnapshot = $false
    useCodeCache = $true
    assets = @{}
} | ConvertTo-Json -Depth 5
[System.IO.File]::WriteAllText($seaConfig, $seaJson, (New-Object System.Text.UTF8Encoding($false)))
& $Node --experimental-sea-config $seaConfig
if ($LASTEXITCODE -ne 0) { throw 'Node SEA blob generation failed' }

$nodeExe = (Get-Command $Node).Source
$target = Join-Path $OutDir 'atelier-web.exe'
Copy-Item $nodeExe $target -Force

$postject = Join-Path $build 'node_modules\.bin\postject.cmd'
if (-not (Test-Path $postject)) {
    Push-Location $build
    try {
        npm install --prefix $build postject --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) { throw "npm install postject failed (exit $LASTEXITCODE)" }
    }
    finally { Pop-Location }
    if (-not (Test-Path $postject)) {
        $cands = Get-ChildItem (Join-Path $build 'node_modules\.bin') -Filter 'postject*' -ErrorAction SilentlyContinue | ForEach-Object { $_.Name }
        throw "postject still missing; bin contents: $($cands -join ',')"
    }
}
& $postject $target NODE_SEA_BLOB (Join-Path $build 'sea-prep.blob') --sentinel-fuse NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2
if ($LASTEXITCODE -ne 0) { throw 'postject injection failed' }

Remove-Item (Join-Path $OutDir 'dist') -Recurse -Force -ErrorAction SilentlyContinue
Copy-Item (Join-Path $webSrc 'dist') (Join-Path $OutDir 'dist') -Recurse -Force

# 产物守卫：没有宿主 exe 的 web 包没有意义（0.0.1 就是这么发出去的纯静态包），
# 缺任何一个都让构建失败，而不是打出一个装不起来的包。
if (-not (Test-Path $target)) { throw "atelier-web.exe was not produced: $target" }
if (-not (Test-Path (Join-Path $OutDir 'dist'))) { throw "dist was not produced in $OutDir" }
if (-not $KeepBuild) {
    Remove-Item $build -Recurse -Force -ErrorAction SilentlyContinue
}
Get-Item $target, (Join-Path $OutDir 'dist') | Select-Object FullName, Length, LastWriteTime
