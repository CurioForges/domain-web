$ErrorActionPreference = 'Stop'
# web 是 Node SEA：SDK 依赖在构建时按当前版本注入，避免 lock 里写死版本
Push-Location repo\domains\web
try {
  $pkgPath = 'package.json'
  $pkg = Get-Content $pkgPath -Raw | ConvertFrom-Json
  $dep = "file:../../sdk/atelier-sdk-$env:SDK_VERSION.tgz"
  if ($pkg.dependencies.'atelier-sdk') { $pkg.dependencies.'atelier-sdk' = $dep }
  else { $pkg.dependencies | Add-Member -Force -NotePropertyName 'atelier-sdk' -NotePropertyValue $dep }
  [System.IO.File]::WriteAllText((Join-Path (Get-Location) $pkgPath), ($pkg | ConvertTo-Json -Depth 20), (New-Object System.Text.UTF8Encoding($false)))

  npm install --no-package-lock --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { throw 'npm install failed' }
  npm run build
  if ($LASTEXITCODE -ne 0) { throw 'npm run build failed' }
} finally { Pop-Location }

powershell -NoProfile -ExecutionPolicy Bypass -File .\repo\domains\web\packaging\build-web.ps1 -OutDir stage -RepoRoot (Resolve-Path .\repo).Path -Python python
if ($LASTEXITCODE -ne 0) { throw 'node SEA build failed' }
'web build ready'
