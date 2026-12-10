# PostgreSQL 17 descartavel e isolado, somente localhost; nao usa Supabase.
[CmdletBinding()]
param()
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$pgBin = 'C:\Program Files\PostgreSQL\17\bin'
$psql = Join-Path $pgBin 'psql.exe'
$initdb = Join-Path $pgBin 'initdb.exe'
$pgCtl = Join-Path $pgBin 'pg_ctl.exe'
$root = Join-Path $env:TEMP ('contacts-s5c5f-lab-' + [Guid]::NewGuid().ToString('N'))
$data = Join-Path $root 'data'
$log = Join-Path $root 'postgres.log'
$port = 55000 + (Get-Random -Minimum 0 -Maximum 9000)
$started = $false
$failed = $false
New-Item -ItemType Directory -Path $root | Out-Null
try {
  foreach ($tool in @($psql,$initdb,$pgCtl)) { if (-not (Test-Path -LiteralPath $tool -PathType Leaf)) { throw "Missing PostgreSQL 17 tool: $tool" } }
  if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) { throw 'Selected local PostgreSQL port is occupied.' }
  & $initdb -D $data -U postgres -A trust --no-locale --encoding=UTF8
  if ($LASTEXITCODE -ne 0) { throw 'initdb failed' }
  & $pgCtl -D $data -l $log -o "-p $port -h 127.0.0.1" -w start
  if ($LASTEXITCODE -ne 0) { throw 'pg_ctl start failed' }
  $started = $true
  $psqlArgs = @('-X','-h','127.0.0.1','-p',[string]$port,'-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1')
  function Invoke-FixtureSql([string]$path) {
    & $psql @psqlArgs -f $path
    if ($LASTEXITCODE -ne 0) { throw "PostgreSQL fixture step failed: $path" }
  }
  Invoke-FixtureSql '.\tests\contacts-google-privileges-bootstrap.sql'
  Invoke-FixtureSql '.\preparacao-migrations\contacts-s5c5f\precheck_readonly.sql'
  Invoke-FixtureSql '.\tests\contacts-google-privileges-before.sql'
  Invoke-FixtureSql '.\supabase\migrations\202612090001_contacts_google_service_role_grants.sql'
  Invoke-FixtureSql '.\preparacao-migrations\contacts-s5c5f\postcheck.sql'
  Invoke-FixtureSql '.\tests\contacts-google-privileges-validation.sql'
  Invoke-FixtureSql '.\preparacao-migrations\contacts-s5c5f\rollback_202612090001_contacts_google_service_role_grants.sql'
  Invoke-FixtureSql '.\preparacao-migrations\contacts-s5c5f\rollback_postcheck.sql'
  Invoke-FixtureSql '.\supabase\migrations\202612090001_contacts_google_service_role_grants.sql'
  Invoke-FixtureSql '.\preparacao-migrations\contacts-s5c5f\postcheck.sql'
  Invoke-FixtureSql '.\tests\contacts-google-privileges-validation.sql'
  Write-Host 'POSTGRESQL 17 FIXTURE PASS: expected 42501, migration, privileged DML, session RPCs, token denial, rollback, reapply.' -ForegroundColor Green
}
catch {
  Write-Host $_.Exception.Message -ForegroundColor Red
  $failed = $true
}
finally {
  if ($started) {
    & $pgCtl -D $data -m fast -w stop
    if ($LASTEXITCODE -ne 0) { Write-Warning 'Could not stop the disposable PostgreSQL cluster.'; $failed = $true }
  }
  $resolvedRoot = [IO.Path]::GetFullPath($root)
  $tempPrefix = [IO.Path]::GetFullPath($env:TEMP).TrimEnd('\') + '\contacts-s5c5f-lab-'
  if ($resolvedRoot.StartsWith($tempPrefix,[StringComparison]::OrdinalIgnoreCase) -and -not (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)) {
    Remove-Item -LiteralPath $resolvedRoot -Recurse -Force
  } else {
    Write-Warning "Preserved task-specific cluster directory for inspection: $resolvedRoot"
    $failed = $true
  }
}
if ($failed) { exit 1 }
