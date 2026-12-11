[CmdletBinding()]
param([switch]$ConcurrencyOnly)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
$pgBin='C:\Program Files\PostgreSQL\17\bin'
$psql=Join-Path $pgBin 'psql.exe'; $pgCtl=Join-Path $pgBin 'pg_ctl.exe'; $initDb=Join-Path $pgBin 'initdb.exe'
$root=Join-Path ([IO.Path]::GetTempPath()) ('contacts-google-import-' + [guid]::NewGuid().ToString('N'))
$data=Join-Path $root 'data'; $log=Join-Path $root 'postgres.log'; $port=56000+(Get-Random -Minimum 0 -Maximum 7000); $started=$false
New-Item -ItemType Directory -Path $root | Out-Null
function Invoke-LocalPsql([string[]]$Arguments) {
  & $psql -X -h 127.0.0.1 -p ([string]$port) -U postgres -d postgres -v ON_ERROR_STOP=1 @Arguments
  if($LASTEXITCODE -ne 0){throw "Local PostgreSQL 17 validation failed (exit $LASTEXITCODE)."}
}
try {
  foreach($tool in @($psql,$pgCtl,$initDb)){if(-not(Test-Path -LiteralPath $tool -PathType Leaf)){throw "Missing PostgreSQL tool: $tool"}}
  if(Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue){throw 'Selected local test port is already in use.'}
  & $initDb -D $data -U postgres -A trust --no-locale --encoding=UTF8
  if($LASTEXITCODE -ne 0){throw 'initdb failed.'}
  & $pgCtl -D $data -l $log -o "-p $port -h 127.0.0.1" -w start
  if($LASTEXITCODE -ne 0){throw 'pg_ctl start failed.'}
  $started=$true
  Invoke-LocalPsql @('-f',(Join-Path $PSScriptRoot 'contacts-google-import-postgres-bootstrap.sql'))
  Invoke-LocalPsql @('-f',(Join-Path $PSScriptRoot '..\supabase\migrations\20261211015259_contacts_google_import_jobs.sql'))
  if(-not $ConcurrencyOnly){
    Invoke-LocalPsql @('-f',(Join-Path $PSScriptRoot 'contacts-google-import-postgres-validation.sql'))
    Invoke-LocalPsql @('-f',(Join-Path $PSScriptRoot 'contacts-google-import-postgres-behavior.sql'))
  }
  Invoke-LocalPsql @('-f',(Join-Path $PSScriptRoot 'contacts-google-import-postgres-concurrency.sql'))
  $claimSql="select public.claim_google_contacts_import_session('80000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001',gen_random_uuid(),45);"
  $stdoutA=Join-Path $root 'claim-a.out'; $stderrA=Join-Path $root 'claim-a.err'
  $stdoutB=Join-Path $root 'claim-b.out'; $stderrB=Join-Path $root 'claim-b.err'
  $quotedClaimSql='"'+$claimSql+'"'
  $argsA=@('-X','-A','-t','-h','127.0.0.1','-p',[string]$port,'-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1','-c',$quotedClaimSql)
  $argsB=@('-X','-A','-t','-h','127.0.0.1','-p',[string]$port,'-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1','-c',$quotedClaimSql)
  $procA=Start-Process -FilePath $psql -ArgumentList $argsA -PassThru -WindowStyle Hidden -RedirectStandardOutput $stdoutA -RedirectStandardError $stderrA
  Start-Sleep -Milliseconds 150
  $procB=Start-Process -FilePath $psql -ArgumentList $argsB -PassThru -WindowStyle Hidden -RedirectStandardOutput $stdoutB -RedirectStandardError $stderrB
  $procA.WaitForExit(); $procB.WaitForExit()
  $errA=Get-Content -LiteralPath $stderrA -Raw; $errB=Get-Content -LiteralPath $stderrB -Raw
  if($errA -or $errB){
    $outA=Get-Content -LiteralPath $stdoutA -Raw; $outB=Get-Content -LiteralPath $stdoutB -Raw
    throw "Concurrent local claim query failed. A=$errA $outA B=$errB $outB"
  }
  $claimA=Get-Content -LiteralPath $stdoutA -Raw; $claimB=Get-Content -LiteralPath $stdoutB -Raw
  $claims=@($claimA,$claimB)
  if((@($claims | Where-Object {$_ -match '"claimed": true'}).Count -ne 1) -or
    (@($claims | Where-Object {$_ -match '"reason": "busy"'}).Count -ne 1)){
    throw 'Concurrent claim did not produce exactly one lease owner and one busy response.'
  }
  Invoke-LocalPsql @('-c',"select public.control_google_contacts_import_session('80000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','cancel'); drop trigger google_contacts_import_test_sleep_on_claim on public.google_contact_sync_states; drop function public.google_contacts_import_test_sleep_on_claim();")
  Write-Output 'IMPORT CONCURRENT CLAIM TEST PASS: one lease owner, one busy response'
  if(-not $ConcurrencyOnly){Invoke-LocalPsql @('-c','select volume,batch_size,processed,rpc_calls,duration_ms from public.google_contacts_import_test_metrics order by volume,batch_size')}
  Invoke-LocalPsql @('-c','truncate table public.google_contact_import_sessions cascade')
  if(-not $ConcurrencyOnly){
    Invoke-LocalPsql @('-f',(Join-Path $PSScriptRoot '..\preparacao-migrations\contacts-google-import\rollback_20261211015259_contacts_google_import_jobs.sql'))
    Invoke-LocalPsql @('-f',(Join-Path $PSScriptRoot '..\supabase\migrations\20261211015259_contacts_google_import_jobs.sql'))
  }
  Write-Output 'POSTGRESQL 17 IMPORT VALIDATION PASS (local disposable cluster; no Docker)'
} finally {
  if($started){& $pgCtl -D $data -m fast -w stop;if($LASTEXITCODE -ne 0){throw 'Could not cleanly stop isolated PostgreSQL.'}}
  $resolved=[IO.Path]::GetFullPath($root);$prefix=[IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')+'\contacts-google-import-'
  if(-not $resolved.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase)){throw 'Refusing cleanup outside the dedicated TEMP prefix.'}
  if(Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue){throw 'Refusing cleanup while the test port still listens.'}
  Remove-Item -LiteralPath $resolved -Recurse -Force
}
