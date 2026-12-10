# Executor de aplicacao futura. Nunca executado nesta etapa.
# Windows PowerShell 5.1; conexao TLS verify-full pelo procedimento S.5C.4G.
[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProjectRef = 'qyqzkqgmutoajoxdxzlw'
$MigrationName = '202612090001_contacts_google_service_role_grants.sql'
$MigrationPath = Join-Path $PSScriptRoot ('supabase\migrations\' + $MigrationName)
$Package = Join-Path $PSScriptRoot 'preparacao-migrations\contacts-s5c5f'
$ManifestPath = Join-Path $Package 'manifest-sha256.txt'
$RollbackPath = Join-Path $Package 'rollback_202612090001_contacts_google_service_role_grants.sql'
$PrecheckPath = Join-Path $Package 'precheck_readonly.sql'
$PostcheckPath = Join-Path $Package 'postcheck.sql'
$RollbackPostcheckPath = Join-Path $Package 'rollback_postcheck.sql'
$PsqlPath = 'C:\Program Files\PostgreSQL\17\bin\psql.exe'
$PgDumpPath = 'C:\Program Files\PostgreSQL\17\bin\pg_dump.exe'
$PgRestorePath = 'C:\Program Files\PostgreSQL\17\bin\pg_restore.exe'
$CertificatePath = 'D:\GEST' + [char]0x00C3 + 'O FACIL\prod-ca-2021.crt'
$BackupRoot = 'D:\BACKUP-NEXO-CRM\Etapa10.09S.5C.5F'
$ExpectedMigrationHash = '93519FE196D3DF5B55A470237275B393EA308F471E3773ADB7A649ED50B67F6F'
$SavedPg = @{}
$EnvironmentCaptured = $false
$RunFailed = $false
$RunDirectory = $null
$RunLog = $null

function Write-RunLog([string]$Message) {
  $line = '[{0}] {1}' -f (Get-Date).ToUniversalTime().ToString('yyyy-MM-dd HH:mm:ssZ'), $Message
  Write-Host $line
  if ($RunLog) { Add-Content -LiteralPath $RunLog -Value $line -Encoding UTF8 }
}

function Invoke-PsqlFile([string]$Path) {
  $output = & $PsqlPath -X -W -v ON_ERROR_STOP=1 -f $Path 2>&1
  if ($LASTEXITCODE -ne 0) { throw "psql failed with exit code $LASTEXITCODE for $([IO.Path]::GetFileName($Path)). No automatic rollback is performed." }
  return ,$output
}

try {
  foreach ($path in @($MigrationPath,$ManifestPath,$RollbackPath,$PrecheckPath,$PostcheckPath,$RollbackPostcheckPath,$PsqlPath,$PgDumpPath,$PgRestorePath,$CertificatePath)) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Required artifact/tool missing: $path" }
  }
  if ($ExpectedMigrationHash -notmatch '^[A-F0-9]{64}$') { throw 'Executor migration hash is not sealed.' }
  $actualMigrationHash = (Get-FileHash -LiteralPath $MigrationPath -Algorithm SHA256).Hash.ToUpperInvariant()
  if ($actualMigrationHash -cne $ExpectedMigrationHash) { throw 'Migration hash mismatch; no connection was started.' }
  $manifest = @{}
  foreach ($line in Get-Content -LiteralPath $ManifestPath) {
    if ($line -match '^([A-Fa-f0-9]{64})\s{2}(.+)$') { $manifest[$Matches[2].Replace('\','/')] = $Matches[1].ToUpperInvariant() }
  }
  foreach ($relative in $manifest.Keys) {
    $artifact = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot ($relative.Replace('/','\'))))
    $repoRoot = [IO.Path]::GetFullPath($PSScriptRoot).TrimEnd('\') + '\'
    if (-not $artifact.StartsWith($repoRoot,[StringComparison]::OrdinalIgnoreCase) -or -not (Test-Path -LiteralPath $artifact -PathType Leaf)) { throw "Manifest path invalid or missing: $relative" }
    if ((Get-FileHash -LiteralPath $artifact -Algorithm SHA256).Hash.ToUpperInvariant() -cne $manifest[$relative]) { throw "Manifest SHA-256 mismatch: $relative" }
  }
  $migrationSql = [IO.File]::ReadAllText($MigrationPath)
  if ($migrationSql -notmatch '(?im)^\s*BEGIN\s*;' -or $migrationSql -notmatch '(?im)^\s*COMMIT\s*;\s*$' -or
      $migrationSql -match '(?im)^\s*(CREATE|ALTER|DROP)\s+(TABLE|POLICY|FUNCTION|SCHEMA|SEQUENCE|VIEW|INDEX)\b' -or
      $migrationSql -notmatch '(?im)^\s*GRANT\s+(?!ALL\b).+\s+TO\s+service_role\s*;') {
    throw 'Migration is outside the sealed transaction/grant-only scope.'
  }
  $typedProject = Read-Host 'Digite a referencia EXATA do projeto Supabase autorizado'
  if ($typedProject -cne $ProjectRef) { throw 'Project mismatch; no connection started.' }

  foreach ($variable in @(Get-ChildItem Env: | Where-Object { $_.Name -like 'PG*' })) { $SavedPg[$variable.Name] = $variable.Value }
  $EnvironmentCaptured = $true
  foreach ($variable in @(Get-ChildItem Env: | Where-Object { $_.Name -like 'PG*' })) { [Environment]::SetEnvironmentVariable($variable.Name,$null,'Process') }
  [Environment]::SetEnvironmentVariable('PGHOST','aws-0-us-east-1.pooler.supabase.com','Process')
  [Environment]::SetEnvironmentVariable('PGPORT','5432','Process')
  [Environment]::SetEnvironmentVariable('PGDATABASE','postgres','Process')
  [Environment]::SetEnvironmentVariable('PGUSER',"postgres.$ProjectRef",'Process')
  [Environment]::SetEnvironmentVariable('PGSSLMODE','verify-full','Process')
  [Environment]::SetEnvironmentVariable('PGSSLROOTCERT',$CertificatePath,'Process')
  [Environment]::SetEnvironmentVariable('PGCONNECT_TIMEOUT','10','Process')
  [Environment]::SetEnvironmentVariable('PGOPTIONS','-c lock_timeout=5s -c statement_timeout=120s','Process')
  [Environment]::SetEnvironmentVariable('PGAPPNAME','nexo-contacts-google-grants-202612090001','Process')

  $identity = & $PsqlPath -X -W -A -t -v ON_ERROR_STOP=1 -c "select current_database()||'|'||current_setting('server_version_num')||'|'||current_user;" 2>&1
  if ($LASTEXITCODE -ne 0 -or ([string]::Join('',[string[]]$identity)).Trim() -notmatch '^postgres\|17\d+\|[A-Za-z0-9_.-]+$') { throw 'Database target/version identity mismatch; no backup or migration performed.' }
  Write-Host "TLS verify-full destination confirmed: project $ProjectRef; $(([string]::Join('',[string[]]$identity)).Trim())"

  $precheck = Invoke-PsqlFile $PrecheckPath
  $precheckText = [string]::Join([Environment]::NewLine,[string[]]$precheck)
  if ($precheckText -notmatch 'PRECHECK PASS') { throw 'Precheck did not return PASS.' }
  New-Item -ItemType Directory -Path $BackupRoot -Force | Out-Null
  $stamp = (Get-Date).ToUniversalTime().ToString('yyyyMMdd_HHmmss_fffZ')
  $RunDirectory = Join-Path $BackupRoot ('run_' + $stamp)
  if (Test-Path -LiteralPath $RunDirectory) { throw 'Unique backup directory already exists; refusing overwrite.' }
  New-Item -ItemType Directory -Path $RunDirectory | Out-Null
  $RunLog = Join-Path $RunDirectory 'application-record.txt'
  Write-RunLog "Precheck PASS. Project=$ProjectRef; migration=$MigrationName; SHA-256=$actualMigrationHash. Passwords are not recorded."
  Add-Content -LiteralPath $RunLog -Value $precheckText -Encoding UTF8

  $dumpPath = Join-Path $RunDirectory ('nexo_contacts_google_privileges_' + $stamp + '.dump')
  $dumpOutput = & $PgDumpPath -W -Fc --no-owner --blobs --schema=public --schema=auth --schema=storage --file=$dumpPath 2>&1
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $dumpPath -PathType Leaf) -or (Get-Item -LiteralPath $dumpPath).Length -le 0) { throw 'Production backup failed or is empty; migration not applied.' }
  $toc = & $PgRestorePath --list $dumpPath 2>&1
  if ($LASTEXITCODE -ne 0 -or -not $toc) { throw 'pg_restore --list validation failed; migration not applied.' }
  $tocText = [string]::Join([Environment]::NewLine,[string[]]$toc)
  foreach ($required in @('TABLE public google_contacts_accounts','TABLE public google_contact_mappings','TABLE public google_contact_sync_queue','TABLE public google_contact_sync_states','TABLE public google_contact_sync_runs','TABLE public google_contact_conflicts','TABLE public google_contacts_rate_limits','TABLE public crm_contacts','TABLE public crm_contact_methods','TABLE public crm_contact_categories')) {
    if ($tocText -notmatch [regex]::Escape($required)) { throw "Backup incomplete; required item absent: $required" }
  }
  $null = & $PgRestorePath --exit-on-error --file 'NUL' $dumpPath 2>&1
  if ($LASTEXITCODE -ne 0) { throw 'pg_restore archive read validation failed; migration not applied.' }
  $dumpBytes = (Get-Item -LiteralPath $dumpPath).Length
  $dumpHash = (Get-FileHash -LiteralPath $dumpPath -Algorithm SHA256).Hash.ToUpperInvariant()
  Add-Content -LiteralPath (Join-Path $RunDirectory 'backup-sha256.txt') -Value "$dumpHash  $([IO.Path]::GetFileName($dumpPath))" -Encoding ASCII
  Write-RunLog "Backup PASS: path=$dumpPath; bytes=$dumpBytes; SHA-256=$dumpHash; pg_restore list/read valid."

  $confirmation = Read-Host "Digite exatamente: APLICAR $MigrationName NO PROJETO $ProjectRef"
  if ($confirmation -cne "APLICAR $MigrationName NO PROJETO $ProjectRef") { throw 'Literal confirmation missing or mismatched; migration not applied.' }

  Write-RunLog "Applying only $MigrationName atomically."
  $apply = Invoke-PsqlFile $MigrationPath
  Add-Content -LiteralPath $RunLog -Value ([string]::Join([Environment]::NewLine,[string[]]$apply)) -Encoding UTF8
  Write-RunLog 'Migration psql exit code 0; COMMIT confirmed.'
  $postcheck = Invoke-PsqlFile $PostcheckPath
  $postcheckText = [string]::Join([Environment]::NewLine,[string[]]$postcheck)
  if ($postcheckText -notmatch 'POSTCHECK PASS') { throw 'Postcheck did not return PASS. Do not auto-rollback; inspect effective state.' }
  Add-Content -LiteralPath $RunLog -Value $postcheckText -Encoding UTF8
  Write-RunLog 'POSTCHECK PASS. No OAuth, API sync, credential, RLS, policy, owner, or RPC grant changes were performed.'
  Write-Host "APPLICATION READY RECORD: $RunLog" -ForegroundColor Green
}
catch {
  Write-Host $_.Exception.Message -ForegroundColor Red
  if ($RunLog) { Write-RunLog ('STOP/ERROR: ' + $_.Exception.Message) }
  $RunFailed = $true
}
finally {
  if ($EnvironmentCaptured) {
    foreach ($variable in @(Get-ChildItem Env: | Where-Object { $_.Name -like 'PG*' })) { [Environment]::SetEnvironmentVariable($variable.Name,$null,'Process') }
    foreach ($name in $SavedPg.Keys) { [Environment]::SetEnvironmentVariable($name,$SavedPg[$name],'Process') }
    $SavedPg.Clear()
  }
}
if ($RunFailed) { exit 1 }
