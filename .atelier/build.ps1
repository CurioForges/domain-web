$ErrorActionPreference = 'Stop'
# web 是 Node SEA：先装依赖并构建前端，再用 build-web.ps1 打包成单文件 exe
Push-Location repo\domains\web
try {
  npm install --no-package-lock --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { throw 'npm install failed' }
  npm run build
  if ($LASTEXITCODE -ne 0) { throw 'npm run build failed' }
} finally { Pop-Location }

powershell -NoProfile -ExecutionPolicy Bypass -File .\repo\domains\web\packaging\build-web.ps1 -OutDir stage -RepoRoot (Resolve-Path .\repo).Path -Python python
if ($LASTEXITCODE -ne 0) { throw 'node SEA build failed' }

New-Item -ItemType Directory -Force stage\payload | Out-Null
'web build ready'
