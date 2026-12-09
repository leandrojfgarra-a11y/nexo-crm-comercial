$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest

$PgBin='C:\Program Files\PostgreSQL\17\bin'
$Psql=Join-Path $PgBin 'psql.exe'
$PgCtl=Join-Path $PgBin 'pg_ctl.exe'
$InitDb=Join-Path $PgBin 'initdb.exe'
$Postgres=Join-Path $PgBin 'postgres.exe'
$Port=55447
$Database='contacts_s5c4f_lab'
$LabUser='contacts_s5c4f_admin'
$TempRoot=[IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
$Scratch=Join-Path $TempRoot ('contacts-s5c4f-' + [guid]::NewGuid().ToString('N'))
$Data=Join-Path $Scratch 'data'
$Log=Join-Path $Scratch 'postgres.log'
$Started=$false
$ServerProcess=$null
$Stdout=Join-Path $Scratch 'holder.out'
$Stderr=Join-Path $Scratch 'holder.err'
$Paths=@(
 (Join-Path $PSScriptRoot 'contacts-s5c4f-postgres-bootstrap.sql'),
 (Join-Path $PSScriptRoot 'contacts-s5c4f-postgres-validation.sql'),
 (Join-Path $PSScriptRoot 'contacts-s5c4f-concurrency-setup.sql'),
 (Join-Path $PSScriptRoot 'contacts-s5c4f-concurrency-holder.sql'),
 (Join-Path $PSScriptRoot 'contacts-s5c4f-concurrency-claim.sql'),
 (Join-Path $PSScriptRoot '..\supabase\migrations\202612080001_contacts_transactional_local_edit.sql'),
 (Join-Path $PSScriptRoot '..\preparacao-migrations\contacts-s5c4f\rollback_202612080001_contacts_transactional_local_edit.sql'),
 (Join-Path $PSScriptRoot '..\preparacao-migrations\contacts-s5c4f\precheck_readonly.sql'),
 (Join-Path $PSScriptRoot '..\preparacao-migrations\contacts-s5c4f\postcheck.sql'),
 (Join-Path $PSScriptRoot '..\preparacao-migrations\contacts-s5c4f\rollback_postcheck.sql')
)
function Invoke-Psql([string]$Db,[string[]]$Arguments) {
  & $Psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -p "$Port" -U $LabUser -d $Db @Arguments
  if ($LASTEXITCODE -ne 0) { throw "Isolated PostgreSQL validation failed (exit $LASTEXITCODE)." }
}
function Invoke-PsqlFile([string]$Db,[string]$Path) { Invoke-Psql $Db @('-f',$Path) }
function Invoke-Scalar([string]$Db,[string]$Sql) {
  $value=& $Psql -X -qAt -v ON_ERROR_STOP=1 -h 127.0.0.1 -p "$Port" -U $LabUser -d $Db -c $Sql
  if ($LASTEXITCODE -ne 0) { throw "Isolated PostgreSQL scalar check failed (exit $LASTEXITCODE)." }
  return ($value | Select-Object -Last 1).Trim()
}
function Invoke-FileScalar([string]$Db,[string]$Path) {
  $value=& $Psql -X -qAt -v ON_ERROR_STOP=1 -h 127.0.0.1 -p "$Port" -U $LabUser -d $Db -f $Path
  if ($LASTEXITCODE -ne 0) { throw "Isolated PostgreSQL file scalar check failed (exit $LASTEXITCODE)." }
  return ($value | Select-Object -Last 1).Trim()
}
try {
  if ($Port -eq 5432) { throw 'Refusing to use the existing PostgreSQL port.' }
  foreach($path in $Paths) { if(-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Local test input missing: $path" } }
 if (-not (Test-Path -LiteralPath $Psql) -or -not (Test-Path -LiteralPath $PgCtl) -or -not (Test-Path -LiteralPath $InitDb) -or -not (Test-Path -LiteralPath $Postgres)) { throw 'PostgreSQL 17 tools are not installed at the expected local path.' }
  if (Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue) { throw "Port $Port is occupied; no existing process will be stopped." }
  New-Item -ItemType Directory -Path $Scratch | Out-Null
  & $InitDb -D $Data -U $LabUser -A trust --no-locale -E UTF8 | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'initdb failed for the disposable cluster.' }
  $postgresArgs="-D `"$Data`" -h 127.0.0.1 -p $Port -c listen_addresses=127.0.0.1"
  $ServerProcess=Start-Process -FilePath $Postgres -ArgumentList $postgresArgs -PassThru -WindowStyle Hidden -RedirectStandardError $Log
  $Started=$true
  $ready=$false
  for($i=0;$i -lt 80;$i++) {
    $ServerProcess.Refresh()
    if($ServerProcess.HasExited) { throw "Isolated postgres exited during startup: $(Get-Content -LiteralPath $Log -Raw -ErrorAction SilentlyContinue)" }
    try { if((Invoke-Scalar 'postgres' 'select 1') -eq '1') { $ready=$true; break } } catch { Start-Sleep -Milliseconds 150 }
  }
  if(-not $ready) { throw "Isolated PostgreSQL did not become ready: $(Get-Content -LiteralPath $Log -Raw -ErrorAction SilentlyContinue)" }

  $Bootstrap=Join-Path $Scratch 'bootstrap.sql'
  [IO.File]::WriteAllText($Bootstrap,"create database $Database;`n",[Text.UTF8Encoding]::new($false))
  Invoke-Psql 'postgres' @('-f',$Bootstrap)
  Invoke-PsqlFile $Database (Join-Path $PSScriptRoot 'contacts-s5c4f-postgres-bootstrap.sql')

  # Install only the exact pre-migration RPC body, then check baseline prerequisites.
  Invoke-PsqlFile $Database (Join-Path $PSScriptRoot '..\preparacao-migrations\contacts-s5c4f\rollback_202612080001_contacts_transactional_local_edit.sql')
  Invoke-PsqlFile $Database (Join-Path $PSScriptRoot '..\preparacao-migrations\contacts-s5c4f\precheck_readonly.sql')
  Invoke-PsqlFile $Database (Join-Path $PSScriptRoot '..\supabase\migrations\202612080001_contacts_transactional_local_edit.sql')
  Invoke-PsqlFile $Database (Join-Path $PSScriptRoot '..\preparacao-migrations\contacts-s5c4f\postcheck.sql')
  Invoke-PsqlFile $Database (Join-Path $PSScriptRoot 'contacts-s5c4f-postgres-validation.sql')

  # Concurrently hold a transactional edit's queue row while the real claim RPC uses SKIP LOCKED.
  Invoke-PsqlFile $Database (Join-Path $PSScriptRoot 'contacts-s5c4f-concurrency-setup.sql')
  $holderArgs=@('-X','-q','-v','ON_ERROR_STOP=1','-h','127.0.0.1','-p',"$Port",'-U',$LabUser,'-d',$Database,'-f',(Join-Path $PSScriptRoot 'contacts-s5c4f-concurrency-holder.sql')) -join ' '
  $holder=Start-Process -FilePath $Psql -ArgumentList $holderArgs -PassThru -WindowStyle Hidden -RedirectStandardOutput $Stdout -RedirectStandardError $Stderr
  $ready=$false
  for($i=0;$i -lt 60;$i++) {
    $holder.Refresh()
    if($holder.HasExited) { throw "Concurrency holder exited early: $(Get-Content -LiteralPath $Stderr -Raw -ErrorAction SilentlyContinue)" }
    $n=Invoke-Scalar $Database "select count(*) from pg_stat_activity where application_name='contacts_s5c4f_lock_holder' and state='active' and query like '%pg_sleep%'"
    if($n -eq '1') { $ready=$true; break }
    Start-Sleep -Milliseconds 150
  }
  if(-not $ready) { throw 'Could not observe the concurrent edit holding its transaction locks.' }
  $claimPath=Join-Path $PSScriptRoot 'contacts-s5c4f-concurrency-claim.sql'
  $during=Invoke-FileScalar $Database $claimPath
  if($during -ne '0') { throw "Sync claim unexpectedly acquired the locked queue item during edit (rows=$during)." }
  $holder.WaitForExit()
  $holder.Refresh()
  $holderError=Get-Content -LiteralPath $Stderr -Raw -ErrorAction SilentlyContinue
  if(-not $holder.HasExited -or $holderError -match '(?im)^\s*(ERROR|FATAL):') { throw "Concurrent edit holder failed: $holderError $(Get-Content -LiteralPath $Stdout -Raw -ErrorAction SilentlyContinue)" }
  $editCommitted=Invoke-Scalar $Database "select count(*) from public.crm_contacts where id='70000000-0000-4000-8000-000000000001' and notes='Lock held'"
  if($editCommitted -ne '1') { throw 'Concurrent edit transaction did not commit its expected contact update.' }
  $after=Invoke-FileScalar $Database $claimPath
  if($after -ne '1') { throw "Sync claim did not proceed after edit commit (rows=$after)." }

  # Exercise non-destructive rollback and reapplication; no contact data is touched by either DDL file.
  Invoke-PsqlFile $Database (Join-Path $PSScriptRoot '..\preparacao-migrations\contacts-s5c4f\rollback_202612080001_contacts_transactional_local_edit.sql')
  Invoke-PsqlFile $Database (Join-Path $PSScriptRoot '..\preparacao-migrations\contacts-s5c4f\rollback_postcheck.sql')
  Invoke-PsqlFile $Database (Join-Path $PSScriptRoot '..\supabase\migrations\202612080001_contacts_transactional_local_edit.sql')
  Invoke-PsqlFile $Database (Join-Path $PSScriptRoot '..\preparacao-migrations\contacts-s5c4f\postcheck.sql')
  Write-Output 'PostgreSQL 17 isolated Contacts RPC tests passed, including tenant/RLS/history/favorite/concurrency and rollback/reapply.'
}
finally {
  if($Started) {
    & $PgCtl -D $Data -m fast stop | Out-Null
    if($LASTEXITCODE -ne 0) { Write-Warning 'pg_ctl did not confirm a clean stop; the isolated postgres process will be checked before cleanup.' }
    for($i=0;$i -lt 40;$i++) { if(-not (Test-NetConnection 127.0.0.1 -Port $Port -InformationLevel Quiet -WarningAction SilentlyContinue)) { break }; Start-Sleep -Milliseconds 150 }
    if(Test-NetConnection 127.0.0.1 -Port $Port -InformationLevel Quiet -WarningAction SilentlyContinue) {
      if($ServerProcess -and -not $ServerProcess.HasExited) { Stop-Process -Id $ServerProcess.Id -Force }
      throw 'Disposable PostgreSQL listener remained open after shutdown; temporary files were retained for inspection.'
    }
  }
  if(Test-Path -LiteralPath $Scratch) {
    $resolved=[IO.Path]::GetFullPath($Scratch)
    if(-not $resolved.StartsWith($TempRoot + '\',[StringComparison]::OrdinalIgnoreCase) -or -not (Split-Path $resolved -Leaf).StartsWith('contacts-s5c4f-',[StringComparison]::OrdinalIgnoreCase)) { throw 'Temporary cleanup target failed its path safety check.' }
    Remove-Item -LiteralPath $resolved -Recurse -Force
  }
}
