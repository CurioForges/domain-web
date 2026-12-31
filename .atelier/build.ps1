$ErrorActionPreference = 'Stop'
# Web SEA build; runtime loads the official generated Node binding next to the matching kernel client library.
Push-Location repo
try {
  npm ci --ignore-scripts --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { throw 'npm ci failed' }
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
