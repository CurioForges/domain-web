$ErrorActionPreference = 'Stop'
# web 是 Node SEA：SDK 依赖在构建时按当前版本注入，避免 lock 里写死版本
Push-Location repo
try {
  $pkgPath = 'package.json'
  $pkg = Get-Content $pkgPath -Raw | ConvertFrom-Json
  $dep = "file:./sdk/atelier-sdk-$env:SDK_VERSION.tgz"
  if ($pkg.dependencies.'atelier-sdk') { $pkg.dependencies.'atelier-sdk' = $dep }
  else { $pkg.dependencies | Add-Member -Force -NotePropertyName 'atelier-sdk' -NotePropertyValue $dep }
  [System.IO.File]::WriteAllText((Join-Path (Get-Location) $pkgPath), ($pkg | ConvertTo-Json -Depth 20), (New-Object System.Text.UTF8Encoding($false)))

  npm install --no-package-lock --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { throw 'npm install failed' }
  npm run build
  if ($LASTEXITCODE -ne 0) { throw 'npm run build failed' }
} finally { Pop-Location }

# build-web.ps1 需要 $OutDir/.web-build/node_modules/.bin/postject，先装好
New-Item -ItemType Directory -Force 'stage/.web-build' | Out-Null
Push-Location 'stage/.web-build'
try { npm install postject --no-audit --no-fund; if ($LASTEXITCODE -ne 0) { throw 'postject install failed' } }
finally { Pop-Location }

$shim = 'stage/.webroot'
New-Item -ItemType Directory -Force "$shim/domains" | Out-Null
if (Test-Path "$shim/domains/web") { Remove-Item "$shim/domains/web" -Recurse -Force -ErrorAction SilentlyContinue }
New-Item -ItemType Junction -Path "$shim/domains/web" -Target (Resolve-Path repo).Path | Out-Null
powershell -NoProfile -ExecutionPolicy Bypass -File .\repo\packaging\build-web.ps1 -OutDir stage -RepoRoot (Resolve-Path $shim).Path -Python python
if ($LASTEXITCODE -ne 0) { throw 'node SEA build failed' }
'web build ready'
# verify 175642
