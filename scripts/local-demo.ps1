param([ValidateSet('Start','Status','Backup','Stop')][string]$Action='Start')
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
Push-Location $root
try {
  if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    $env:Path="$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin;$env:ProgramFiles\Docker\Docker\resources\bin;$env:Path"
  }
  $env:RESOLVEOS_PORT='4312'
  $project=@('compose','-p','resolveos-demo','-f','docker-compose.yml','-f','infrastructure/demo.yml')
  function Invoke-ResolveCompose {
    & docker @project @args
    if ($LASTEXITCODE -ne 0) { throw 'Docker Compose failed. Inspect service status and logs.' }
  }
  New-Item -ItemType Directory -Force -Path data | Out-Null
  switch ($Action) {
    'Stop' { Invoke-ResolveCompose stop; return }
    'Start' { Invoke-ResolveCompose up --build --wait --wait-timeout 180 }
    'Backup' {
      $backup = Join-Path $root ('data\private-backup-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
      New-Item -ItemType Directory -Path $backup | Out-Null
      Invoke-ResolveCompose stop
      try {
        Invoke-ResolveCompose cp 'resolveos:/app/data/rehearsal/.' $backup
        if (!(Test-Path (Join-Path $backup 'data\resolveos.db'))) { throw 'Missing database in backup' }
        Write-Output "Private backup with credentials saved under $backup"
      } finally { Invoke-ResolveCompose up --wait --wait-timeout 180 }
    }
  }
  Invoke-ResolveCompose ps
  if (!(Invoke-RestMethod 'http://127.0.0.1:4312/healthz').ready) { throw 'Service is not ready' }
  $file=Join-Path $root 'data\docker-demo-tokens.json'
  Invoke-ResolveCompose cp 'resolveos:/app/data/rehearsal/data/demo-tokens.json' $file
  $credentials=Get-Content -Raw -LiteralPath $file | ConvertFrom-Json
  $headers=@{Authorization="Bearer $($credentials.requester)"}
  $cases=(Invoke-RestMethod 'http://127.0.0.1:4312/api/cases' -Headers $headers).data
  if ($cases.Count -lt 5) { throw 'Rehearsal cases missing' }
  Write-Output "Verified $($cases.Count) cases. Open http://127.0.0.1:4312 and choose Explore five scenarios. For editable access choose Sign in to make changes, then Open demo credentials and select $file. Keep this file private."
} finally { Pop-Location }
