# PostgreSQL 17 local descartavel: testa somente precheck/postcheck e detecao de aplicacao parcial.
[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$pgBin = 'C:\Program Files\PostgreSQL\17\bin'
$psql = Join-Path $pgBin 'psql.exe'
$pgCtl = Join-Path $pgBin 'pg_ctl.exe'
$initDb = Join-Path $pgBin 'initdb.exe'
$repoRoot = Split-Path -Parent $PSScriptRoot
$bootstrap = Join-Path $PSScriptRoot 'contacts-google-import-postgres-bootstrap.sql'
$precheck = Join-Path $repoRoot 'ETAPA_10_09S_5C_7D_PRECHECK.sql'
$postcheck = Join-Path $repoRoot 'ETAPA_10_09S_5C_7D_POSTCHECK.sql'
$migration = Join-Path $repoRoot 'supabase\migrations\20261211015259_contacts_google_import_jobs.sql'
$root = Join-Path ([IO.Path]::GetTempPath()) ('google-import-checks-' + [guid]::NewGuid().ToString('N'))
$data = Join-Path $root 'data'
$log = Join-Path $root 'postgres.log'
$port = 56000 + (Get-Random -Minimum 0 -Maximum 7000)
$started = $false

function Invoke-LocalPsql([string[]]$Arguments) {
  $output = & $psql -X -h 127.0.0.1 -p ([string]$port) -U postgres -d postgres -v ON_ERROR_STOP=1 @Arguments 2>&1
  $code = $LASTEXITCODE
  if ($code -ne 0) { throw 'Local PostgreSQL check command failed unexpectedly.' }
  return ,$output
}

function Invoke-ExpectPsqlFailure([string[]]$Arguments,[string]$ExpectedText) {
  $previousPreference = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $output = & $psql -X -h 127.0.0.1 -p ([string]$port) -U postgres -d postgres -v ON_ERROR_STOP=1 @Arguments 2>&1
    $code = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $previousPreference
  }
  $text = [string]::Join([Environment]::NewLine,[string[]]$output)
  if ($code -eq 0 -or $text -notmatch [regex]::Escape($ExpectedText)) {
    throw 'Expected local precheck rejection did not match its safe diagnostic.'
  }
  Write-Host "EXPECTED BLOCK PASS: $ExpectedText"
}

try {
  foreach ($tool in @($psql,$pgCtl,$initDb,$bootstrap,$precheck,$postcheck,$migration)) {
    if (-not (Test-Path -LiteralPath $tool -PathType Leaf)) { throw 'A required local PostgreSQL tool or fixture is missing.' }
  }
  if (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue) { throw 'Selected disposable PostgreSQL port is occupied.' }
  New-Item -ItemType Directory -Path $root | Out-Null
  & $initDb -D $data -U postgres -A trust --no-locale --encoding=UTF8
  if ($LASTEXITCODE -ne 0) { throw 'Disposable PostgreSQL initdb failed.' }
  & $pgCtl -D $data -l $log -o "-p $port -h 127.0.0.1" -w start
  if ($LASTEXITCODE -ne 0) { throw 'Disposable PostgreSQL server did not start.' }
  $started = $true

  $null = Invoke-LocalPsql @('-f',$bootstrap)
  $null = Invoke-LocalPsql @('-c','CREATE TABLE public.crm_companies(id uuid PRIMARY KEY); CREATE TABLE public.crm_company_members(company_id uuid,user_id uuid); CREATE TABLE public.gmail_connections(id uuid PRIMARY KEY); GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO service_role;')

  $result = Invoke-LocalPsql @('-f',$precheck)
  if ([string]::Join([Environment]::NewLine,[string[]]$result) -notmatch 'PASS: Google Contacts import migration read-only precheck') { throw 'Precheck failed when migration history table was absent.' }
  Write-Host 'CASE 1 PASS: history table absent; precheck allows continuation.'

  $null = Invoke-LocalPsql @('-c','CREATE SCHEMA supabase_migrations; CREATE TABLE supabase_migrations.schema_migrations(version text PRIMARY KEY);')
  $result = Invoke-LocalPsql @('-f',$precheck)
  if ([string]::Join([Environment]::NewLine,[string[]]$result) -notmatch 'PASS: Google Contacts import migration read-only precheck') { throw 'Precheck failed when history table existed without this migration.' }
  Write-Host 'CASE 2 PASS: history table exists without migration version; precheck allows continuation.'

  $null = Invoke-LocalPsql @('-c',"INSERT INTO supabase_migrations.schema_migrations(version) VALUES('20261211015259');")
  Invoke-ExpectPsqlFailure @('-f',$precheck) 'Migration already registered'
  $null = Invoke-LocalPsql @('-c',"DELETE FROM supabase_migrations.schema_migrations WHERE version='20261211015259';")
  Write-Host 'CASE 3 PASS: recorded migration version blocks reapplication.'

  $null = Invoke-LocalPsql @('-c','CREATE TABLE public.google_contact_import_sessions(id uuid);')
  Invoke-ExpectPsqlFailure @('-f',$precheck) 'target object already exists'
  $null = Invoke-LocalPsql @('-c','DROP TABLE public.google_contact_import_sessions;')

  $null = Invoke-LocalPsql @('-c','CREATE FUNCTION public.claim_google_contacts_import_session() RETURNS integer LANGUAGE sql AS $$ SELECT 1 $$;')
  Invoke-ExpectPsqlFailure @('-f',$precheck) 'target routine already exists'
  $null = Invoke-LocalPsql @('-c','DROP FUNCTION public.claim_google_contacts_import_session();')

  $null = Invoke-LocalPsql @('-c','CREATE TABLE public.google_import_partial_index_fixture(company_id uuid,google_account_id uuid,actor_id uuid,created_at timestamptz); CREATE INDEX google_contact_import_sessions_owner_idx ON public.google_import_partial_index_fixture(company_id,google_account_id,actor_id,created_at);')
  Invoke-ExpectPsqlFailure @('-f',$precheck) 'target import index already exists'
  $null = Invoke-LocalPsql @('-c','DROP TABLE public.google_import_partial_index_fixture;')
  Write-Host 'CASE 5 PASS: partial table, routine and index each block continuation.'

  $null = Invoke-LocalPsql @('-f',$migration)
  Invoke-ExpectPsqlFailure @('-f',$precheck) 'target object already exists'
  Write-Host 'CASE 4 PASS: migration objects without a history row block reapplication.'

  $result = Invoke-LocalPsql @('-f',$postcheck)
  if ([string]::Join([Environment]::NewLine,[string[]]$result) -notmatch 'PASS: Google Contacts import migration read-only postcheck') { throw 'Postcheck failed against the complete local migration fixture.' }
  Write-Host 'POSTCHECK PASS: complete synthetic migration fixture satisfies all postcheck assertions.'
  Write-Host 'GOOGLE CONTACTS PRECHECK/POSTCHECK CASES PASS (PostgreSQL 17 local disposable cluster; no Docker, no production connection).'
}
finally {
  if ($started) {
    & $pgCtl -D $data -m fast -w stop
    if ($LASTEXITCODE -ne 0) { throw 'Could not stop the disposable PostgreSQL cluster.' }
  }
  $resolved = [IO.Path]::GetFullPath($root)
  $tempPrefix = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\google-import-checks-'
  if (-not $resolved.StartsWith($tempPrefix,[StringComparison]::OrdinalIgnoreCase)) { throw 'Refusing cleanup outside the task-specific TEMP prefix.' }
  if (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue) { throw 'Refusing cleanup while the selected local port is still listening.' }
  Remove-Item -LiteralPath $resolved -Recurse -Force
}
