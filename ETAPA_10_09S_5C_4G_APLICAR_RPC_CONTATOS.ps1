# Aplicação controlada e exclusivamente confirmada da migration S.5C.4F.
# Windows PowerShell 5.1. Este script nunca salva a senha PostgreSQL.
[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$ProjectRef = 'qyqzkqgmutoajoxdxzlw'
$MigrationName = '202612080001_contacts_transactional_local_edit.sql'
$MigrationPath = Join-Path $PSScriptRoot ('supabase\migrations\' + $MigrationName)
$Package = Join-Path $PSScriptRoot 'preparacao-migrations\contacts-s5c4f'
$ManifestPath = Join-Path $Package 'manifest-sha256.txt'
$RollbackPath = Join-Path $Package 'rollback_202612080001_contacts_transactional_local_edit.sql'
$PrecheckPath = Join-Path $Package 'precheck_readonly.sql'
$PostcheckPath = Join-Path $Package 'postcheck.sql'
$RollbackPostcheckPath = Join-Path $Package 'rollback_postcheck.sql'
$PsqlPath = 'C:\Program Files\PostgreSQL\17\bin\psql.exe'
$PgDumpPath = 'C:\Program Files\PostgreSQL\17\bin\pg_dump.exe'
$PgRestorePath = 'C:\Program Files\PostgreSQL\17\bin\pg_restore.exe'
$CertificatePath = 'D:\GEST' + [char]0x00C3 + 'O FACIL\prod-ca-2021.crt'
$BackupRoot = 'D:\BACKUP-NEXO-CRM\Etapa10.09S.5C.4G'
$ExpectedHashes = @{
  'supabase/migrations/202612080001_contacts_transactional_local_edit.sql' = '863C55AF82A595FA8225DEC10728C7DF998888744722A4671D355251EDD637D2'
  'preparacao-migrations/contacts-s5c4f/rollback_202612080001_contacts_transactional_local_edit.sql' = 'D7C1851F5D2DB1961B47B117EFF55EDFDC084A6879F9BB7F1C29B766DF51478E'
  'preparacao-migrations/contacts-s5c4f/precheck_readonly.sql' = '9C70DBF3E615DD581B5E98D0B5987AEC5A873A27A5736F182ABBBD79CF45511C'
  'preparacao-migrations/contacts-s5c4f/postcheck.sql' = 'BB74814725A8680300970E225E9CF54E780FA23296462426D54CE003537A1355'
  'preparacao-migrations/contacts-s5c4f/rollback_postcheck.sql' = 'C5E073F7832F200409C36ACB9055D58B259BFA3AAB25FFFA96E967FC565FCC2B'
}
$SavedPg = @{}
$EnvironmentCaptured = $false
$RunDirectory = $null
$RunLog = $null
$RunFailed = $false

function Write-RunLog([string]$Message) {
  $line = '[{0}] {1}' -f (Get-Date).ToUniversalTime().ToString('yyyy-MM-dd HH:mm:ssZ'), $Message
  Write-Host $line
  if ($RunLog) { Add-Content -LiteralPath $RunLog -Value $line -Encoding UTF8 }
}

function Invoke-PsqlText([string]$Sql, [switch]$TuplesOnly) {
  $psqlArgs = @('-X','-W','-v','ON_ERROR_STOP=1')
  if ($TuplesOnly) { $psqlArgs += @('-A','-t') }
  $psqlArgs += @('-c',$Sql)
  $output = & $PsqlPath @psqlArgs 2>&1
  $code = $LASTEXITCODE
  if ($code -ne 0) { throw "psql read/check failed with exit code $code. No migration was authorized by this failure." }
  return ,$output
}

function Invoke-PsqlFile([string]$Path, [switch]$IsMigration) {
  $output = & $PsqlPath -X -W -v ON_ERROR_STOP=1 -f $Path 2>&1
  $code = $LASTEXITCODE
  if ($code -ne 0) {
    if ($IsMigration) { throw "Migration psql returned exit code $code. The SQL file is transactional; do not retry or rollback blindly. Inspect the read-only state first." }
    throw "psql file failed with exit code ${code}: $([IO.Path]::GetFileName($Path))"
  }
  return ,$output
}

function Get-Baseline([string]$Sql) {
  $lines = Invoke-PsqlText $Sql -TuplesOnly
  return ([string]::Join('',[string[]]$lines)).Trim()
}

try {
  foreach ($path in @($MigrationPath,$ManifestPath,$RollbackPath,$PrecheckPath,$PostcheckPath,$RollbackPostcheckPath,$PsqlPath,$PgDumpPath,$PgRestorePath,$CertificatePath)) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Required local artifact/tool is missing: $path" }
  }

  # Enforce the sealed hashes both against the checked-in manifest and fixed values in this executor.
  $manifestLines = Get-Content -LiteralPath $ManifestPath
  $manifest = @{}
  foreach ($line in $manifestLines) {
    if ($line -match '^([A-Fa-f0-9]{64})\s{2}(.+)$') { $manifest[$Matches[2].Replace('\','/')] = $Matches[1].ToUpperInvariant() }
  }
  foreach ($relative in $manifest.Keys) {
    $manifestFile = Join-Path $PSScriptRoot ($relative.Replace('/','\'))
    $resolvedManifestFile = [IO.Path]::GetFullPath($manifestFile)
    $repoPrefix = [IO.Path]::GetFullPath($PSScriptRoot).TrimEnd('\') + '\'
    if (-not $resolvedManifestFile.StartsWith($repoPrefix,[StringComparison]::OrdinalIgnoreCase) -or -not (Test-Path -LiteralPath $resolvedManifestFile -PathType Leaf)) {
      throw "Manifest path is missing or outside the repository: $relative"
    }
    $manifestActual = (Get-FileHash -LiteralPath $resolvedManifestFile -Algorithm SHA256).Hash.ToUpperInvariant()
    if ($manifestActual -cne $manifest[$relative]) { throw "Manifest SHA-256 mismatch: $relative. No connection was started." }
  }
  foreach ($relative in $ExpectedHashes.Keys) {
    $expected = $ExpectedHashes[$relative]
    if ($expected -notmatch '^[A-F0-9]{64}$' -or -not $manifest.ContainsKey($relative) -or $manifest[$relative] -cne $expected) {
      throw "Artifact manifest is not sealed for $relative; no connection was started."
    }
    $path = Join-Path $PSScriptRoot ($relative.Replace('/','\'))
    $actual = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToUpperInvariant()
    if ($actual -cne $expected) { throw "SHA-256 mismatch: $relative. No connection was started." }
  }
  $migrationSql = [IO.File]::ReadAllText($MigrationPath)
  if ($migrationSql -notmatch '(?im)^\s*begin\s*;' -or $migrationSql -notmatch '(?im)^\s*commit\s*;\s*$') { throw 'Migration transaction markers are missing.' }
  if ([regex]::Matches($migrationSql,'(?im)^\s*create\s+or\s+replace\s+function\s+').Count -ne 1 -or
      $migrationSql -match '(?im)^\s*(create|alter|drop)\s+(table|policy|trigger|schema|sequence|view|index)\b') {
    throw 'Migration contains changes outside the single authorized RPC replacement.'
  }

  $typedProject = Read-Host 'Digite a referência EXATA do projeto Supabase autorizado'
  if ($typedProject -cne $ProjectRef) { throw 'Projeto divergente; nenhuma conexão foi iniciada.' }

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
  [Environment]::SetEnvironmentVariable('PGAPPNAME','nexo-contacts-rpc-202612080001','Process')

  $identityLines = Invoke-PsqlText "select current_database()||'|'||current_setting('server_version_num')||'|'||current_user;" -TuplesOnly
  $identity = ([string]::Join('',[string[]]$identityLines)).Trim()
  if ($identity -notmatch '^postgres\|17\d+\|[A-Za-z0-9_.-]+$') { throw 'Database identity/version mismatch; no backup or migration was run.' }
  Write-Host "Destino confirmado por conexão TLS verify-full: projeto $ProjectRef, $identity."

  New-Item -ItemType Directory -Path $BackupRoot -Force | Out-Null
  $stamp = (Get-Date).ToUniversalTime().ToString('yyyyMMdd_HHmmss_fffZ')
  $RunDirectory = Join-Path $BackupRoot ('run_' + $stamp)
  if (Test-Path -LiteralPath $RunDirectory) { throw 'Diretório de backup da execução já existe; recusando sobrescrita.' }
  New-Item -ItemType Directory -Path $RunDirectory | Out-Null
  $RunLog = Join-Path $RunDirectory 'application-record.txt'
  Write-RunLog "Início. Projeto=$ProjectRef; identidade=$identity; migration=$MigrationName. Nenhuma credencial é registrada."
  Write-RunLog "Manifesto SHA-256 validado; migration hash=$($ExpectedHashes['supabase/migrations/202612080001_contacts_transactional_local_edit.sql'])."

  $precheck = Invoke-PsqlFile $PrecheckPath
  $precheckText = [string]::Join([Environment]::NewLine,[string[]]$precheck)
  Write-RunLog 'PRECHECK somente leitura passou; versão, assinatura, proprietário/SECURITY DEFINER/search_path/grants, privilégios de histórico, visibilidade sem RLS oculta e policies foram verificados.'
  Add-Content -LiteralPath $RunLog -Value $precheckText -Encoding UTF8

  $rpcDefinition = Invoke-PsqlText "select pg_get_functiondef('public.save_crm_contact_bundle(uuid,text,text,text,text,text,text,uuid,boolean,text,text,jsonb,text[],text,uuid)'::regprocedure);" -TuplesOnly
  $rpcDefinitionText = [string]::Join([Environment]::NewLine,[string[]]$rpcDefinition)
  if ($rpcDefinitionText -notmatch 'save_crm_contact_bundle' -or $rpcDefinitionText -match '(?i)(access[_ -]?token|refresh[_ -]?token|client[_ -]?secret)') { throw 'RPC definition snapshot failed a safety check.' }
  Add-Content -LiteralPath $RunLog -Value "`r`n--- CURRENT RPC DEFINITION ---`r`n$rpcDefinitionText" -Encoding UTF8
  $rpcPermissions = Invoke-PsqlText "select json_build_object('signature',p.oid::regprocedure::text,'owner',pg_get_userbyid(p.proowner),'security_definer',p.prosecdef,'settings',p.proconfig,'acl',coalesce(p.proacl::text,''),'authenticated_execute',has_function_privilege('authenticated',p.oid,'EXECUTE'),'anon_execute',has_function_privilege('anon',p.oid,'EXECUTE'),'service_role_execute',has_function_privilege('service_role',p.oid,'EXECUTE'),'owner_superuser_or_bypass',r.rolsuper or r.rolbypassrls,'history_select',json_build_object('mappings',has_table_privilege(p.proowner,'public.google_contact_mappings','SELECT'),'queue',has_table_privilege(p.proowner,'public.google_contact_sync_queue','SELECT'),'methods',has_table_privilege(p.proowner,'public.crm_contact_methods','SELECT')))::text from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid='public.save_crm_contact_bundle(uuid,text,text,text,text,text,text,uuid,boolean,text,text,jsonb,text[],text,uuid)'::regprocedure;" -TuplesOnly
  $permissionText = [string]::Join('',[string[]]$rpcPermissions).Trim()
  Add-Content -LiteralPath $RunLog -Value "`r`n--- RPC OWNER / EFFECTIVE PRIVILEGES ---`r`n$permissionText" -Encoding UTF8
  Write-RunLog 'Definição atual, proprietário e permissões efetivas da RPC registrados sem dados pessoais.'

  $baselineSql = @"
select json_build_object(
 'companies',(select count(*) from public.crm_companies),
 'customers',(select count(*) from public.customers),
 'leads',(select count(*) from public.leads),
 'products',(select count(*) from public.products),
 'opportunities',(select count(*) from public.opportunities),
 'proposals',(select count(*) from public.proposals),
 'contacts',(select count(*) from public.crm_contacts),
 'contact_categories',(select count(*) from public.crm_contact_categories),
 'contact_phones',(select count(*) from public.crm_contact_methods where kind='phone'),
 'contact_emails',(select count(*) from public.crm_contact_methods where kind='email'),
 'contact_links',(select count(*) from public.crm_contact_links),
 'contact_favorites',(select count(*) from public.crm_contacts where is_favorite),
 'google_accounts',(select count(*) from public.google_contacts_accounts),
 'google_accounts_connected',(select count(*) from public.google_contacts_accounts where is_active and status in ('connected','partial')),
 'google_account_status_counts',(select coalesce(string_agg(status||'|active='||is_active::text||'|'||n::text,',' order by status,is_active),'') from (select status,is_active,count(*) n from public.google_contacts_accounts group by status,is_active) s),
 'google_mappings',(select count(*) from public.google_contact_mappings),
 'google_queue',(select count(*) from public.google_contact_sync_queue),
 'google_sync_states',(select count(*) from public.google_contact_sync_states),
 'google_conflicts',(select count(*) from public.google_contact_conflicts),
 'google_sync_runs',(select count(*) from public.google_contact_sync_runs),
 'seller_access_gate',public.commercial_seller_access_enabled(),
 'commercial_policy_manifest',(select coalesce(string_agg(schemaname||'.'||tablename||':'||policyname||':'||cmd||':'||array_to_string(roles,','),E'\n' order by schemaname,tablename,policyname,cmd),'') from pg_policies where schemaname='public' and tablename=any(array['crm_companies','crm_company_members','customers','leads','products','opportunities','proposals','sellers','closed_sales','crm_contacts','crm_contact_categories','crm_contact_methods','crm_contact_links'])),
 'commercial_grants_manifest',(select coalesce(string_agg(grantee||':'||table_name||':'||privilege_type,E'\n' order by grantee,table_name,privilege_type),'') from information_schema.table_privileges where table_schema='public' and grantee in ('authenticated','anon','service_role') and table_name=any(array['crm_companies','crm_company_members','customers','leads','products','opportunities','proposals','sellers','closed_sales','crm_contacts','crm_contact_categories','crm_contact_methods','crm_contact_links'])),
 'google_policy_manifest',(select coalesce(string_agg(schemaname||'.'||tablename||':'||policyname||':'||cmd||':'||array_to_string(roles,','),E'\n' order by schemaname,tablename,policyname,cmd),'') from pg_policies where schemaname='public' and tablename=any(array['google_contacts_accounts','google_contact_mappings','google_contact_sync_states','google_contact_sync_queue','google_contact_conflicts','google_contact_sync_runs','google_contacts_rate_limits'])),
 'google_column_grants_manifest',(select coalesce(string_agg(grantee||':'||table_name||':'||column_name||':'||privilege_type,E'\n' order by grantee,table_name,column_name,privilege_type),'') from information_schema.column_privileges where table_schema='public' and grantee in ('authenticated','anon','service_role') and table_name=any(array['google_contacts_accounts','google_contact_mappings','google_contact_sync_states','google_contact_sync_queue','google_contact_conflicts','google_contact_sync_runs','google_contacts_rate_limits']))
)::text;
"@
  $baseline = Get-Baseline $baselineSql
  if (-not $baseline.StartsWith('{') -or $baseline -notmatch '"seller_access_gate"\s*:\s*false') { throw 'Baseline failed or seller permission gate is unexpectedly enabled; stop before backup/application.' }
  $baselinePath = Join-Path $RunDirectory 'readonly-baseline.json'
  [IO.File]::WriteAllText($baselinePath,$baseline + [Environment]::NewLine,(New-Object System.Text.UTF8Encoding($false)))
  Write-RunLog 'Baseline somente leitura registrado: quantitativos comerciais/Contatos/Google, gate comercial e manifestos de policies (sem conteúdo pessoal). A flag de ambiente da aplicação não foi lida nem alterada.'

  $dumpPath = Join-Path $RunDirectory ('nexo_crm_pre_contacts_rpc_' + $stamp + '.dump')
  $tocPath = $dumpPath + '.toc.txt'
  $hashPath = $dumpPath + '.sha256'
  $dumpOutput = & $PgDumpPath -W -Fc --no-owner --blobs --schema=public --schema=auth --schema=storage --file=$dumpPath 2>&1
  $dumpCode = $LASTEXITCODE
  if ($dumpCode -ne 0 -or -not (Test-Path -LiteralPath $dumpPath -PathType Leaf) -or (Get-Item -LiteralPath $dumpPath).Length -le 0) { throw 'pg_dump falhou ou criou arquivo vazio; migration não foi aplicada.' }
  $toc = & $PgRestorePath --list $dumpPath 2>&1
  if ($LASTEXITCODE -ne 0 -or -not $toc) { throw 'pg_restore --list falhou; migration não foi aplicada.' }
  $tocText = [string]::Join([Environment]::NewLine,[string[]]$toc)
  foreach ($required in @('TABLE public crm_contacts','TABLE public crm_contact_categories','TABLE public crm_contact_methods','TABLE public crm_contact_links','TABLE public google_contacts_accounts','TABLE public google_contact_mappings','TABLE public google_contact_sync_queue','TABLE public google_contact_sync_runs','TABLE auth users','TABLE storage objects')) {
    if ($tocText -notmatch [regex]::Escape($required)) { throw "Backup incompleto: item obrigatório ausente ($required); migration não foi aplicada." }
  }
  [IO.File]::WriteAllText($tocPath,$tocText + [Environment]::NewLine,(New-Object System.Text.UTF8Encoding($false)))
  $null = & $PgRestorePath --exit-on-error --file 'NUL' $dumpPath 2>&1
  if ($LASTEXITCODE -ne 0) { throw 'Leitura integral com pg_restore falhou; migration não foi aplicada.' }
  $dumpInfo = Get-Item -LiteralPath $dumpPath
  $dumpHash = (Get-FileHash -LiteralPath $dumpPath -Algorithm SHA256).Hash.ToUpperInvariant()
  [IO.File]::WriteAllText($hashPath,"$dumpHash  $([IO.Path]::GetFileName($dumpPath))$([Environment]::NewLine)",(New-Object System.Text.UTF8Encoding($false)))
  Write-RunLog "BACKUP VÁLIDO: caminho=$dumpPath; tamanho=$($dumpInfo.Length) bytes; SHA-256=$dumpHash; pg_restore --list e leitura integral aprovados."

  $approval = Read-Host "Após revisar precheck e backup, digite exatamente: APLICAR $MigrationName NO PROJETO $ProjectRef"
  if ($approval -cne "APLICAR $MigrationName NO PROJETO $ProjectRef") {
    Write-RunLog 'Aplicação cancelada: confirmação literal ausente ou divergente. Nenhum SQL de alteração foi executado.'
    throw 'Confirmação final não corresponde; migration não aplicada.'
  }

  Write-RunLog "Aplicação iniciada: $MigrationName. Apenas esta migration será executada."
  $migrationOutput = Invoke-PsqlFile $MigrationPath -IsMigration
  Add-Content -LiteralPath $RunLog -Value ([string]::Join([Environment]::NewLine,[string[]]$migrationOutput)) -Encoding UTF8
  Write-RunLog 'A migration retornou exit code 0; COMMIT informado pelo psql.'

  $postcheck = Invoke-PsqlFile $PostcheckPath
  Add-Content -LiteralPath $RunLog -Value ([string]::Join([Environment]::NewLine,[string[]]$postcheck)) -Encoding UTF8
  Write-RunLog 'POSTCHECK da RPC aplicado passou.'
  $after = Get-Baseline $baselineSql
  $afterPath = Join-Path $RunDirectory 'readonly-baseline-after.json'
  [IO.File]::WriteAllText($afterPath,$after + [Environment]::NewLine,(New-Object System.Text.UTF8Encoding($false)))
  if ($after -cne $baseline) { Write-RunLog 'ERRO: quantitativos, permissões comerciais ou policies diferem do baseline; interromper e preservar backup.'; throw 'Baseline pós-aplicação divergiu.' }
  Write-RunLog 'Baseline pós-aplicação idêntico: nenhuma alteração em registros, policies ou gate comercial foi detectada.'
  Write-RunLog 'Integração Google e variáveis externas não foram modificadas; a flag de runtime não foi consultada.'
  Write-RunLog "RESULTADO: migration aplicada e postchecks aprovados. Backup=$dumpPath; bytes=$($dumpInfo.Length); SHA-256=$dumpHash."
  Write-Host "APLICAÇÃO CONCLUÍDA. Registro seguro: $RunLog"
}
catch {
  $message = $_.Exception.Message
  if ($RunLog) { Write-RunLog ("PARADA/ERRO: " + $message) }
  Write-Host $message -ForegroundColor Red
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
