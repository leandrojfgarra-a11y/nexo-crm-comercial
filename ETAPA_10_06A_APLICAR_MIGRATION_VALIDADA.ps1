$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$ProjectRef = 'qyqzkqgmutoajoxdxzlw'
$ExpectedCompanyId = '64ce4c73-3a72-4ca7-857a-e5f7d6673835'
$PoolerHost = 'aws-0-us-east-1.pooler.supabase.com'
$Port = '5432'
$Database = 'postgres'
$DatabaseUser = 'postgres.qyqzkqgmutoajoxdxzlw'
$Psql = 'C:\Program Files\PostgreSQL\17\bin\psql.exe'
$PgDump = 'C:\Program Files\PostgreSQL\17\bin\pg_dump.exe'
$PgRestore = 'C:\Program Files\PostgreSQL\17\bin\pg_restore.exe'
$Certificate = 'D:\GESTÃO FACIL\prod-ca-2021.crt'
$BackupRoot = 'D:\BACKUP-NEXO-CRM\Etapa10.06A'
$MigrationRoot = Join-Path $PSScriptRoot 'supabase\migrations'
$SavedPg = @{}
$PgCaptured = $false
$ExitCode = 0

$Allowlist = @{
  '202611180002_closed_sale_items_product_snapshot_fk.sql' = @{ Hash='DC41F43B46CAABABB7C3AD8A265A0F1F0A892703B692993EEC62369B83892908'; Pre='SELECT (to_regclass(''public.closed_sale_items'') IS NOT NULL AND to_regclass(''public.products'') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid=''public.closed_sale_items''::regclass AND c.confrelid=''public.products''::regclass AND c.contype=''f'' AND c.confdeltype=''r'' AND array_length(c.conkey,1)=1 AND array_length(c.confkey,1)=1 AND (SELECT attname FROM pg_attribute WHERE attrelid=c.conrelid AND attnum=c.conkey[1])=''product_id_snapshot'' AND (SELECT attname FROM pg_attribute WHERE attrelid=c.confrelid AND attnum=c.confkey[1])=''id''))::text'; Post='SELECT (EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid=''public.closed_sale_items''::regclass AND c.confrelid=''public.products''::regclass AND c.contype=''f'' AND c.confdeltype=''r'' AND array_length(c.conkey,1)=1 AND array_length(c.confkey,1)=1 AND (SELECT attname FROM pg_attribute WHERE attrelid=c.conrelid AND attnum=c.conkey[1])=''product_id_snapshot'' AND (SELECT attname FROM pg_attribute WHERE attrelid=c.confrelid AND attnum=c.confkey[1])=''id''))::text' }
  '202611180003_concurrent_exclusion_locks.sql' = @{ Hash='B107A2F27CC2DA0E98BF2D2CA91412B7506712DB72F9875F7C89B8EF830E5941'; Pre='SELECT (to_regprocedure(''public.acquire_product_exclusion_lock(uuid)'') IS NULL AND to_regprocedure(''public.acquire_product_locks_on_opportunity()'') IS NULL AND to_regprocedure(''public.acquire_product_locks_on_opportunity_products()'') IS NULL AND NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname IN (''opportunity_product_lock_before'',''opportunity_products_product_lock_before'') AND NOT tgisinternal))::text'; Post='SELECT (to_regprocedure(''public.acquire_product_exclusion_lock(uuid)'') IS NOT NULL AND to_regprocedure(''public.acquire_product_locks_on_opportunity()'') IS NOT NULL AND to_regprocedure(''public.acquire_product_locks_on_opportunity_products()'') IS NOT NULL AND (SELECT count(*)=2 FROM pg_trigger WHERE tgname IN (''opportunity_product_lock_before'',''opportunity_products_product_lock_before'') AND NOT tgisinternal))::text' }
  '202611190001_product_exclusion_locks_extended.sql' = @{ Hash='DB7B177EE5A53F988E02D21CB10C32D1ECFCE66036BD41BE3814C1D9F6DD03B9'; Pre='SELECT (to_regprocedure(''public.acquire_product_exclusion_lock(uuid)'') IS NOT NULL AND to_regprocedure(''public.acquire_product_lock_if_referenced()'') IS NULL AND to_regprocedure(''public.require_inactive_product_for_delete()'') IS NULL AND NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname IN (''proposal_items_product_lock_before'',''leads_product_lock_before'',''closed_sales_product_lock_before'',''closed_sale_events_product_lock_before'',''opportunity_events_product_lock_before'') AND NOT tgisinternal))::text'; Post='SELECT (to_regprocedure(''public.acquire_product_lock_if_referenced()'') IS NOT NULL AND (SELECT count(*)=5 FROM pg_trigger WHERE tgname IN (''proposal_items_product_lock_before'',''leads_product_lock_before'',''closed_sales_product_lock_before'',''closed_sale_events_product_lock_before'',''opportunity_events_product_lock_before'') AND NOT tgisinternal))::text' }
  '202611180001_delete_product_if_unlinked.sql' = @{ Hash='B88111C37C93D794C900EEF2191643D1A6FC009FB439F60F060108456ED99BEC'; Pre='SELECT (to_regprocedure(''public.acquire_product_exclusion_lock(uuid)'') IS NOT NULL AND to_regprocedure(''public.acquire_product_locks_on_opportunity()'') IS NOT NULL AND to_regprocedure(''public.acquire_product_locks_on_opportunity_products()'') IS NOT NULL AND to_regprocedure(''public.acquire_product_lock_if_referenced()'') IS NOT NULL AND to_regprocedure(''public.delete_product_if_unlinked(uuid)'') IS NULL AND EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid=''public.closed_sale_items''::regclass AND c.confrelid=''public.products''::regclass AND c.contype=''f'' AND c.confdeltype=''r'' AND (SELECT a.attname FROM pg_attribute a WHERE a.attrelid=c.conrelid AND a.attnum=c.conkey[1])=''product_id_snapshot'') AND (SELECT count(*)=7 FROM pg_trigger WHERE tgname IN (''opportunity_product_lock_before'',''opportunity_products_product_lock_before'',''proposal_items_product_lock_before'',''leads_product_lock_before'',''closed_sales_product_lock_before'',''closed_sale_events_product_lock_before'',''opportunity_events_product_lock_before'') AND NOT tgisinternal))::text'; Post='SELECT (to_regprocedure(''public.delete_product_if_unlinked(uuid)'') IS NOT NULL AND NOT has_function_privilege(''anon'',''public.delete_product_if_unlinked(uuid)'',''EXECUTE'') AND has_function_privilege(''authenticated'',''public.delete_product_if_unlinked(uuid)'',''EXECUTE''))::text' }
  '202611280001_customer_current_financial_fields.sql' = @{
    Hash='016F0683B2E63F2A91B55456CFA89A71484B9232C0873623C1DF2C7747B3B5E6'
    Pre='SELECT (to_regclass(''public.customers'') IS NOT NULL AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=''public'' AND table_name=''customers'' AND column_name=''monthly_fee'') AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=''public'' AND table_name=''customers'' AND column_name=''billing_day'') AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=''public'' AND table_name=''customers'' AND column_name IN (''current_monthly_fee'',''current_billing_day'')) AND (SELECT count(*) FROM public.customers WHERE company_id=''64ce4c73-3a72-4ca7-857a-e5f7d6673835''::uuid)=851 AND (SELECT count(*) FROM public.customers WHERE company_id=''64ce4c73-3a72-4ca7-857a-e5f7d6673835''::uuid AND monthly_fee >= 0)=851 AND (SELECT count(*) FROM public.customers WHERE company_id=''64ce4c73-3a72-4ca7-857a-e5f7d6673835''::uuid AND billing_day BETWEEN 1 AND 31)=850)::text'
    Post='SELECT (EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=''public'' AND table_name=''customers'' AND column_name=''current_monthly_fee'' AND data_type=''numeric'' AND numeric_precision=14 AND numeric_scale=2) AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=''public'' AND table_name=''customers'' AND column_name=''current_billing_day'' AND data_type=''smallint'') AND EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid=''public.customers''::regclass AND conname=''customers_current_monthly_fee_nonnegative_check'') AND EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid=''public.customers''::regclass AND conname=''customers_current_billing_day_check'') AND NOT EXISTS (SELECT 1 FROM public.customers c WHERE c.current_monthly_fee IS DISTINCT FROM CASE WHEN c.monthly_fee >= 0 THEN c.monthly_fee ELSE NULL END OR c.current_billing_day IS DISTINCT FROM CASE WHEN c.billing_day BETWEEN 1 AND 31 THEN c.billing_day ELSE NULL END) AND (SELECT count(*) FROM public.customers WHERE company_id=''64ce4c73-3a72-4ca7-857a-e5f7d6673835''::uuid AND current_monthly_fee IS NOT NULL)=851 AND (SELECT count(*) FROM public.customers WHERE company_id=''64ce4c73-3a72-4ca7-857a-e5f7d6673835''::uuid AND current_billing_day IS NOT NULL)=850)::text'
  }
  '202611280002_products_delete_only_inactive.sql' = @{ Hash='C768FCA0F45F2CE1D710A388128E480DF240C61A58833992BA5250EBC4E0FC5D'; Pre='SELECT (to_regprocedure(''public.delete_product_if_unlinked(uuid)'') IS NOT NULL AND NOT (SELECT prosecdef FROM pg_proc WHERE oid=to_regprocedure(''public.delete_product_if_unlinked(uuid)'')) AND to_regprocedure(''public.require_inactive_product_for_delete()'') IS NULL AND NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid=''public.products''::regclass AND tgname=''products_delete_inactive_only'' AND NOT tgisinternal))::text'; Post='SELECT (to_regprocedure(''public.require_inactive_product_for_delete()'') IS NOT NULL AND EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid=''public.products''::regclass AND tgname=''products_delete_inactive_only'' AND NOT tgisinternal))::text' }
}

function Set-ConnectionEnvironment {
  foreach ($Name in @('PGHOST','PGHOSTADDR','PGPORT','PGDATABASE','PGUSER','PGPASSWORD','PGPASSFILE','PGSERVICE','PGSERVICEFILE','PGSSLMODE','PGSSLROOTCERT','PGCONNECT_TIMEOUT','PGOPTIONS')) {
    [Environment]::SetEnvironmentVariable($Name,$null,'Process')
  }
  $env:PGHOST=$PoolerHost; $env:PGPORT=$Port; $env:PGDATABASE=$Database; $env:PGUSER=$DatabaseUser
  $env:PGSSLMODE='verify-full'; $env:PGSSLROOTCERT=$Certificate; $env:PGCONNECT_TIMEOUT='10'
  $env:PGOPTIONS='-c lock_timeout=2s -c statement_timeout=60s'
}

try {
  foreach ($Path in @($Psql,$PgDump,$PgRestore,$Certificate)) { if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "Arquivo obrigatório ausente: $Path" } }
  foreach ($Variable in @(Get-ChildItem Env: | Where-Object { $_.Name -like 'PG*' })) { $SavedPg[$Variable.Name]=$Variable.Value }
  $PgCaptured=$true
  Set-ConnectionEnvironment

  $TypedProject=Read-Host 'Digite a referência EXATA do projeto autorizado'
  if ($TypedProject -cne $ProjectRef) { throw 'Projeto não corresponde; nenhuma conexão foi iniciada.' }
  $TypedCompanyId=(Read-Host 'Digite o UUID EXATO da empresa confirmada no diagnóstico').Trim()
  if ($TypedCompanyId -cne $ExpectedCompanyId) { throw 'Empresa não corresponde ao diagnóstico aprovado; nenhuma migration será executada.' }
  $MigrationName=(Read-Host 'Digite o nome EXATO de uma migration da allowlist').Trim()
  if (-not $Allowlist.ContainsKey($MigrationName)) { throw 'Migration fora da allowlist.' }
  $MigrationPath=Join-Path $MigrationRoot $MigrationName
  if (-not (Test-Path -LiteralPath $MigrationPath -PathType Leaf)) { throw 'Arquivo de migration ausente.' }
  $Expected=$Allowlist[$MigrationName].Hash
  $Actual=(Get-FileHash -LiteralPath $MigrationPath -Algorithm SHA256).Hash.ToUpperInvariant()
  if ($Actual -cne $Expected) { throw 'Hash diverge da revisão aprovada; nenhuma conexão de escrita foi iniciada.' }
  Write-Host "Projeto: $ProjectRef"
  Write-Host "Empresa confirmada: Empresa Teste ($ExpectedCompanyId); as migrations podem afetar todas as empresas."
  Write-Host "Migration: $MigrationName"
  Write-Host "SHA-256: $Actual"
  Write-Host 'TLS verify-full habilitado. pg_dump/psql solicitarão a senha interativamente.'
  Write-Host 'Confirme no diagnóstico recente que esta migration está ausente e que nenhuma definição mais recente será sobrescrita.'

  $CompanyCheck=& $Psql -X -W -A -t -v ON_ERROR_STOP=1 -c "SELECT EXISTS (SELECT 1 FROM public.crm_companies WHERE id='$ExpectedCompanyId');"
  if ($LASTEXITCODE -ne 0 -or $CompanyCheck.Trim() -ne 't') { throw 'A empresa confirmada não foi encontrada no projeto autorizado; aplicação abortada.' }
  Write-Host 'Empresa presente no banco confirmado.'

  if ($MigrationName -eq '202611180002_closed_sale_items_product_snapshot_fk.sql') {
    $OrphanSql="SELECT count(*) FROM public.closed_sale_items csi LEFT JOIN public.products p ON p.id=csi.product_id_snapshot WHERE csi.product_id_snapshot IS NULL OR p.id IS NULL;"
    $OrphanCount=& $Psql -X -W -A -t -v ON_ERROR_STOP=1 -c $OrphanSql
    if ($LASTEXITCODE -ne 0) { throw 'Não foi possível verificar órfãos de closed_sale_items em todas as empresas; aplicação abortada.' }
    if ($OrphanCount.Trim() -ne '0') { throw "Há $($OrphanCount.Trim()) referências nulas/órfãs em closed_sale_items no escopo global. Não aplique a FK nem corrija dados automaticamente." }
    Write-Host 'Integridade global de closed_sale_items.product_id_snapshot aprovada: zero órfãos.'
  }

  $PreSql="SELECT public.commercial_seller_access_enabled() IS FALSE AND ((($($Allowlist[$MigrationName].Pre)))::boolean) AS precheck_pass;"
  $PreResult=& $Psql -X -W -A -t -v ON_ERROR_STOP=1 -c $PreSql
  if ($LASTEXITCODE -ne 0 -or $PreResult.Trim() -ne 't') { throw 'PRECHECK falhou ou gate seller não está false; aplicação abortada.' }
  Write-Host 'PRECHECK PASS.'

  $BaselineSql="SELECT (SELECT count(*) FROM public.customers)::text||'|'||(SELECT count(*) FROM public.products)::text||'|'||(SELECT count(*) FROM public.customer_products)::text||'|'||(SELECT count(*) FROM public.crm_company_members)::text||'|'||(SELECT count(*) FROM auth.users)::text||'|'||public.commercial_seller_access_enabled()::text;"
  $Baseline=& $Psql -X -W -A -t -v ON_ERROR_STOP=1 -c $BaselineSql
  if ($LASTEXITCODE -ne 0 -or $Baseline.Trim() -notmatch '^\d+\|\d+\|\d+\|\d+\|\d+\|false$') { throw 'Não foi possível capturar baseline estrutural/contagens; aplicação abortada.' }
  Write-Host 'Baseline das contagens comerciais, memberships/Auth e gate capturado.'

  New-Item -ItemType Directory -Path $BackupRoot -Force | Out-Null
  $Stamp=(Get-Date).ToUniversalTime().ToString('yyyyMMdd_HHmmssZ')
  $DumpPath=Join-Path $BackupRoot ("before_$($MigrationName -replace '\.sql$','')_$Stamp.dump")
  & $PgDump -W -Fc --no-owner --blobs --schema=public --schema=auth --schema=storage --file=$DumpPath
  if ($LASTEXITCODE -ne 0) { throw "pg_dump falhou com código $LASTEXITCODE; migration não foi executada." }
  $DumpFile=Get-Item -LiteralPath $DumpPath
  if ($DumpFile.Length -le 0) { throw 'Backup está vazio; migration não foi executada.' }
  $TocPath=$DumpPath+'.toc.txt'
  & $PgRestore --list $DumpPath > $TocPath
  if ($LASTEXITCODE -ne 0) { throw 'pg_restore --list falhou; migration não foi executada.' }
  if ((Get-Item -LiteralPath $TocPath).Length -le 0) { throw 'Inventário do archive está vazio; migration não foi executada.' }
  $DumpHash=(Get-FileHash -LiteralPath $DumpPath -Algorithm SHA256).Hash.ToUpperInvariant()
  [IO.File]::WriteAllText(($DumpPath+'.sha256'),("$DumpHash  $([IO.Path]::GetFileName($DumpPath))"+[Environment]::NewLine),[System.Text.UTF8Encoding]::new($false))
  Write-Host "Backup verificado: $($DumpFile.Length) bytes; SHA-256 $DumpHash"
  Write-Host 'Cobertura inclui public/auth/storage metadata; binários do Storage permanecem em backup separado.'

  $Confirm=Read-Host "Para aplicar APENAS esta migration, digite exatamente: APLICAR $MigrationName NO PROJETO $ProjectRef"
  if ($Confirm -cne "APLICAR $MigrationName NO PROJETO $ProjectRef") { throw 'Confirmação não corresponde; migration não aplicada.' }
  & $Psql -X -W -v ON_ERROR_STOP=1 -f $MigrationPath
  if ($LASTEXITCODE -ne 0) { throw "psql encerrou com código $LASTEXITCODE. A migration transacional deve ter revertido; não execute rollback automático. Verifique o banco read-only." }
  Write-Host 'MIGRATION COMMAND EXIT CODE 0.'

  $PostSql="SELECT public.commercial_seller_access_enabled() IS FALSE AND ((($($Allowlist[$MigrationName].Post)))::boolean) AS postcheck_pass;"
  $PostResult=& $Psql -X -W -A -t -v ON_ERROR_STOP=1 -c $PostSql
  if ($LASTEXITCODE -ne 0 -or $PostResult.Trim() -ne 't') { throw 'POSTCHECK estrutural/gate falhou. Pare; preserve o backup e não aplique outra migration.' }
  $After=& $Psql -X -W -A -t -v ON_ERROR_STOP=1 -c $BaselineSql
  if ($LASTEXITCODE -ne 0 -or $After.Trim() -cne $Baseline.Trim()) { throw 'Contagens de clientes/produtos/vínculos/memberships/Auth divergiram; pare e preserve o backup.' }
  Write-Host 'POSTCHECK PASS; contagens preservadas e gate seller permanece false.'
  Write-Host "Guarde o archive e o SHA em $BackupRoot; esta sessão não baixa arquivos binários do Storage."
}
catch {
  Write-Error $_.Exception.Message
  $ExitCode=1
}
finally {
  if ($PgCaptured) {
    foreach ($Variable in @(Get-ChildItem Env: | Where-Object { $_.Name -like 'PG*' })) { [Environment]::SetEnvironmentVariable($Variable.Name,$null,'Process') }
    foreach ($Name in $SavedPg.Keys) { [Environment]::SetEnvironmentVariable($Name,$SavedPg[$Name],'Process') }
    $SavedPg.Clear()
  }
}
if ($ExitCode -ne 0) { exit $ExitCode }
