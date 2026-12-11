# PREPARACAO PARA ETAPA POSTERIOR. NAO EXECUTAR SEM AUTORIZACAO EXPLICITA DE APLICACAO EM PRODUCAO.
[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$ProjectRef = 'qyqzkqgmutoajoxdxzlw'
$DatabaseUser = "postgres.$ProjectRef"
$ExpectedMigrationSha256 = '4E8C3CEF9B943C84260D98EF218BA17931AB2963B206181DDF995DCD68E1A985'
$MigrationPath = Join-Path $PSScriptRoot 'supabase\migrations\20261211015259_contacts_google_import_jobs.sql'
$PrecheckPath = Join-Path $PSScriptRoot 'ETAPA_10_09S_5C_7D_PRECHECK.sql'
$PostcheckPath = Join-Path $PSScriptRoot 'ETAPA_10_09S_5C_7D_POSTCHECK.sql'
$PsqlPath = 'C:\Program Files\PostgreSQL\17\bin\psql.exe'
$PgDumpPath = 'C:\Program Files\PostgreSQL\17\bin\pg_dump.exe'
$PgRestorePath = 'C:\Program Files\PostgreSQL\17\bin\pg_restore.exe'
$CertificatePath = 'D:\GEST' + [char]0x00C3 + 'O FACIL\prod-ca-2021.crt'
$BackupRoot = 'D:\BACKUP-NEXO-CRM'
$BackupDirectory = Join-Path $BackupRoot 'Etapa10.09S.5C.7D'
$SavedPg = @{}
$EnvironmentCaptured = $false
$EvidencePath = $null

function Write-Evidence([string]$Stage,[string]$Result,[string]$Code,[long]$DurationMs) {
  $entry = [ordered]@{
    timestamp_utc = [DateTime]::UtcNow.ToString('o')
    stage = $Stage
    result = $Result
    error_code = $Code
    duration_ms = $DurationMs
    project_ref = $ProjectRef
  }
  [IO.File]::AppendAllText($EvidencePath,((ConvertTo-Json -InputObject $entry -Compress) + [Environment]::NewLine),[Text.UTF8Encoding]::new($false))
}

function Invoke-PsqlFile([string]$Path,[string]$Stage) {
  $timer = [Diagnostics.Stopwatch]::StartNew()
  & $PsqlPath -X -W -U $DatabaseUser -v ON_ERROR_STOP=1 -f $Path | Out-Host
  $exitCode = $LASTEXITCODE
  $timer.Stop()
  if ($exitCode -ne 0) {
    Write-Evidence $Stage 'failed' 'psql_nonzero_exit' $timer.ElapsedMilliseconds
    throw "$Stage failed; see sanitized evidence and stop."
  }
  Write-Evidence $Stage 'ok' '' $timer.ElapsedMilliseconds
}

try {
  foreach ($path in @($PsqlPath,$PgDumpPath,$PgRestorePath,$CertificatePath,$MigrationPath,$PrecheckPath,$PostcheckPath)) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw 'A required executable, certificate, migration, or check file is missing.' }
  }
  $actualMigrationHash = (Get-FileHash -LiteralPath $MigrationPath -Algorithm SHA256).Hash.ToUpperInvariant()
  if ($actualMigrationHash -cne $ExpectedMigrationSha256) { throw 'Migration SHA-256 does not match the reviewed version.' }
  $migrationSql = [IO.File]::ReadAllText($MigrationPath)
  if ($migrationSql -notmatch '(?im)^\s*begin\s*;' -or $migrationSql -notmatch '(?im)^\s*commit\s*;\s*$') {
    throw 'Migration transaction markers are missing; no database connection was opened.'
  }

  $typedProject = Read-Host 'Digite a referencia EXATA do projeto Supabase autorizado'
  if ($typedProject -cne $ProjectRef) { throw 'Project reference did not match; no database connection was opened.' }
  $preparationApproval = Read-Host "Digite exatamente: AUTORIZO PRECHECK E BACKUP SOMENTE NO PROJETO $ProjectRef"
  if ($preparationApproval -cne "AUTORIZO PRECHECK E BACKUP SOMENTE NO PROJETO $ProjectRef") { throw 'Precheck/backup confirmation did not match; no database connection was opened.' }
  if (-not (Test-Path -LiteralPath $BackupRoot -PathType Container)) { throw 'Required backup root D:\BACKUP-NEXO-CRM is unavailable; no database connection was opened.' }
  New-Item -ItemType Directory -Path $BackupDirectory -Force | Out-Null
  $runStamp = [DateTime]::UtcNow.ToString('yyyyMMdd_HHmmssZ')
  $EvidencePath = Join-Path $BackupDirectory "google_contacts_import_$runStamp.evidence.jsonl"
  [IO.File]::WriteAllText($EvidencePath,'',[Text.UTF8Encoding]::new($false))

  foreach ($variable in @(Get-ChildItem Env: | Where-Object { $_.Name -like 'PG*' })) { $SavedPg[$variable.Name] = $variable.Value }
  $EnvironmentCaptured = $true
  foreach ($variable in @(Get-ChildItem Env: | Where-Object { $_.Name -like 'PG*' })) { [Environment]::SetEnvironmentVariable($variable.Name,$null,'Process') }
  [Environment]::SetEnvironmentVariable('PGHOST','aws-0-us-east-1.pooler.supabase.com','Process')
  [Environment]::SetEnvironmentVariable('PGPORT','5432','Process')
  [Environment]::SetEnvironmentVariable('PGDATABASE','postgres','Process')
  [Environment]::SetEnvironmentVariable('PGUSER',$DatabaseUser,'Process')
  [Environment]::SetEnvironmentVariable('PGSSLMODE','verify-full','Process')
  [Environment]::SetEnvironmentVariable('PGSSLROOTCERT',$CertificatePath,'Process')
  [Environment]::SetEnvironmentVariable('PGCONNECT_TIMEOUT','10','Process')
  [Environment]::SetEnvironmentVariable('PGOPTIONS','-c lock_timeout=2s -c statement_timeout=60s','Process')
  [Environment]::SetEnvironmentVariable('PGAPPNAME','nexo-google-contacts-import-20261211015259','Process')

  if ($DatabaseUser -cne 'postgres.qyqzkqgmutoajoxdxzlw' -or [Environment]::GetEnvironmentVariable('PGUSER','Process') -cne $DatabaseUser) {
    throw 'Qualified pooler login identity check failed; no database operation was executed.'
  }
  Write-Host "Destino fixado: projeto $ProjectRef; login enviado por -U e PGUSER: $DatabaseUser; endpoint aws-0-us-east-1.pooler.supabase.com:5432/postgres."
  Write-Host 'TLS sslmode=verify-full e certificado CA fixado. A senha será solicitada pelo prompt protegido do PostgreSQL; não será persistida.'
  Write-Host "Migration SHA-256 validado: $actualMigrationHash"
  $timer = [Diagnostics.Stopwatch]::StartNew()
  $identity = & $PsqlPath -X -W -U $DatabaseUser -A -t -v ON_ERROR_STOP=1 -c "SELECT current_database()||'|'||current_setting('server_version_num')||'|'||current_user;"
  $exitCode = $LASTEXITCODE
  $timer.Stop()
  if ($exitCode -ne 0 -or $identity -notmatch '^postgres\|17\d+\|[A-Za-z0-9_.-]+$') { throw 'TLS connection identity/version check failed; no migration was executed.' }
  Write-Evidence 'target_validation' 'ok' '' $timer.ElapsedMilliseconds
  $internalUser = ($identity -split '\|')[-1]
  Write-Host "Identidade validada: database postgres, PostgreSQL 17; current_user=$internalUser (role interno, distinto do login Pooler $DatabaseUser)."

  Invoke-PsqlFile $PrecheckPath 'read_only_precheck'

  $stamp = [DateTime]::UtcNow.ToString('yyyyMMdd_HHmmssZ')
  $dumpPath = Join-Path $BackupDirectory "google_contacts_import_before_$stamp.dump"
  if (Test-Path -LiteralPath $dumpPath) { throw 'Timestamped backup already exists; refusing to overwrite it.' }
  $tocPath = "$dumpPath.toc.txt"
  $hashPath = "$dumpPath.sha256"
  $timer = [Diagnostics.Stopwatch]::StartNew()
  & $PgDumpPath -W -U $DatabaseUser -Fc --no-owner --blobs --schema=public --schema=auth --schema=storage --file=$dumpPath
  $exitCode = $LASTEXITCODE
  $timer.Stop()
  if ($exitCode -ne 0 -or -not (Test-Path -LiteralPath $dumpPath -PathType Leaf) -or (Get-Item -LiteralPath $dumpPath).Length -le 0) {
    Write-Evidence 'backup' 'failed' 'pg_dump_nonzero_or_empty' $timer.ElapsedMilliseconds
    throw 'Backup creation failed; migration was not executed.'
  }
  Write-Evidence 'backup' 'ok' '' $timer.ElapsedMilliseconds

  $tocLines = & $PgRestorePath --list $dumpPath
  if ($LASTEXITCODE -ne 0 -or -not $tocLines) { throw 'pg_restore inventory validation failed; migration was not executed.' }
  $tocText = [string]::Join("`n",[string[]]$tocLines)
  foreach ($required in @('TABLE public crm_companies','TABLE public crm_contacts','TABLE public google_contacts_accounts','TABLE public gmail_connections','TABLE auth users')) {
    if ($tocText -notmatch [regex]::Escape($required)) { throw 'Backup archive coverage validation failed; migration was not executed.' }
  }
  $tocLines | Set-Content -LiteralPath $tocPath -Encoding UTF8
  & $PgRestorePath --exit-on-error --file 'NUL' $dumpPath
  if ($LASTEXITCODE -ne 0) { throw 'Full archive read validation failed; migration was not executed.' }
  $dumpHash = (Get-FileHash -LiteralPath $dumpPath -Algorithm SHA256).Hash.ToUpperInvariant()
  [IO.File]::WriteAllText($hashPath,"$dumpHash  $([IO.Path]::GetFileName($dumpPath))$([Environment]::NewLine)",[Text.UTF8Encoding]::new($false))
  $dumpInfo = Get-Item -LiteralPath $dumpPath
  Write-Evidence 'backup_validation' 'ok' '' 0
  $backupEvidence = [ordered]@{ timestamp_utc=[DateTime]::UtcNow.ToString('o'); stage='backup_artifact'; result='ok'; error_code=''; duration_ms=0; project_ref=$ProjectRef; migration_sha256=$ExpectedMigrationSha256; backup_file=[IO.Path]::GetFileName($dumpPath); backup_bytes=$dumpInfo.Length; backup_sha256=$dumpHash }
  [IO.File]::AppendAllText($EvidencePath,((ConvertTo-Json -InputObject $backupEvidence -Compress) + [Environment]::NewLine),[Text.UTF8Encoding]::new($false))
  Write-Host "Backup validado: $($dumpInfo.Length) bytes; SHA-256 $dumpHash; inventário e leitura integral por pg_restore aprovados."

  $confirmation = Read-Host "Confirme a execução transacional digitando exatamente: APLICAR 20261211015259_contacts_google_import_jobs.sql NO PROJETO $ProjectRef"
  if ($confirmation -cne "APLICAR 20261211015259_contacts_google_import_jobs.sql NO PROJETO $ProjectRef") {
    Write-Evidence 'migration_confirmation' 'declined' 'confirmation_mismatch' 0
    throw 'Confirmation did not match; migration was not executed.'
  }
  Write-Evidence 'migration_confirmation' 'approved' '' 0
  Invoke-PsqlFile $MigrationPath 'transactional_migration'
  Invoke-PsqlFile $PostcheckPath 'read_only_postcheck'
  Write-Evidence 'completion' 'ok' '' 0
  Write-Host 'POSTCHECK PASS. Migration aplicada; backup, checksum e evidências sanitizadas preservados.'
  Write-Host "Backup: $dumpPath"
  Write-Host "Evidência sanitizada: $EvidencePath"
}
catch {
  if ($EvidencePath -and (Test-Path -LiteralPath $EvidencePath -PathType Leaf)) {
    Write-Evidence 'executor' 'stopped' 'precheck_backup_or_migration_stage_failed' 0
  }
  Write-Error 'Executor interrompido. Nenhum detalhe bruto de exceção foi registrado; confira a última etapa da evidência sanitizada.'
  exit 1
}
finally {
  if ($EnvironmentCaptured) {
    foreach ($variable in @(Get-ChildItem Env: | Where-Object { $_.Name -like 'PG*' })) { [Environment]::SetEnvironmentVariable($variable.Name,$null,'Process') }
    foreach ($name in $SavedPg.Keys) { [Environment]::SetEnvironmentVariable($name,$SavedPg[$name],'Process') }
    $SavedPg.Clear()
  }
}
