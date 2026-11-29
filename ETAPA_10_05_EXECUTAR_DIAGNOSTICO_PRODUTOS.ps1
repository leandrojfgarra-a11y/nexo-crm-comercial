$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$ProjectRef = 'qyqzkqgmutoajoxdxzlw'
$SqlPath = Join-Path $PSScriptRoot 'ETAPA_10_05_DIAGNOSTICO_PRODUTOS_INATIVOS.sql'
$PsqlPath = 'C:\Program Files\PostgreSQL\17\bin\psql.exe'
$CertificatePath = 'D:\GESTÃO FACIL\prod-ca-2021.crt'
$ExpectedSqlSha256 = '19BB6E8554C72672D9F9F2F2DBD60E2B50BC047AD2CE37738E2303EAA9F5D8C9'
$PoolerHost = 'aws-0-us-east-1.pooler.supabase.com'
$DatabaseName = 'postgres'
$DatabaseUser = 'postgres.qyqzkqgmutoajoxdxzlw'
$Port = '5432'
$SavedPg = @{}
$EnvironmentCaptured = $false
$ExitCode = 0

try {
  foreach ($Path in @($SqlPath, $PsqlPath, $CertificatePath)) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "Arquivo obrigatório ausente: $Path" }
  }
  $ActualHash = (Get-FileHash -LiteralPath $SqlPath -Algorithm SHA256).Hash.ToUpperInvariant()
  if ($ActualHash -cne $ExpectedSqlSha256) { throw 'SHA-256 do SQL diverge do valor revisado; nenhuma conexão foi iniciada.' }

  $TypedProject = Read-Host 'Digite a referência EXATA do projeto autorizado'
  if ($TypedProject -cne $ProjectRef) { throw 'A referência do projeto não corresponde; nenhuma conexão foi iniciada.' }
  $CompanyId = (Read-Host 'Informe o UUID da empresa ativa exibida no CRM administrativo').Trim()
  if ($CompanyId -notmatch '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$') { throw 'UUID da empresa inválido.' }
  $TypedApproval = Read-Host "Confirme o diagnóstico somente leitura digitando: DIAGNOSTICO SOMENTE LEITURA $ProjectRef"
  if ($TypedApproval -cne "DIAGNOSTICO SOMENTE LEITURA $ProjectRef") { throw 'Confirmação não corresponde.' }

  foreach ($Variable in @(Get-ChildItem Env: | Where-Object { $_.Name -like 'PG*' })) { $SavedPg[$Variable.Name] = $Variable.Value }
  $EnvironmentCaptured = $true
  foreach ($Variable in @(Get-ChildItem Env: | Where-Object { $_.Name -like 'PG*' })) { [Environment]::SetEnvironmentVariable($Variable.Name, $null, 'Process') }
  [Environment]::SetEnvironmentVariable('PGHOST', $PoolerHost, 'Process')
  [Environment]::SetEnvironmentVariable('PGPORT', $Port, 'Process')
  [Environment]::SetEnvironmentVariable('PGDATABASE', $DatabaseName, 'Process')
  [Environment]::SetEnvironmentVariable('PGUSER', $DatabaseUser, 'Process')
  [Environment]::SetEnvironmentVariable('PGSSLMODE', 'verify-full', 'Process')
  [Environment]::SetEnvironmentVariable('PGSSLROOTCERT', $CertificatePath, 'Process')
  [Environment]::SetEnvironmentVariable('PGCONNECT_TIMEOUT', '10', 'Process')
  [Environment]::SetEnvironmentVariable('PGOPTIONS', '-c default_transaction_read_only=on -c statement_timeout=5s -c lock_timeout=1s', 'Process')

  Write-Host "Projeto confirmado: $ProjectRef"
  Write-Host "SHA-256 do SQL confirmado: $ActualHash"
  Write-Host 'TLS verify-full habilitado; psql solicitará a senha de forma interativa.'
  Write-Host 'O diagnóstico é somente leitura. O UUID apenas delimita o escopo; esta sessão PostgreSQL privilegiada não comprova autorização RLS de uma sessão Auth.'
  & $PsqlPath -X -W -v ON_ERROR_STOP=1 -v "target_company_id=$CompanyId" -f $SqlPath
  $ExitCode = $LASTEXITCODE
  if ($ExitCode -ne 0) { throw "psql encerrou com código $ExitCode." }
  Write-Host 'Diagnóstico concluído; transação finalizada com ROLLBACK.'
}
catch {
  Write-Error $_.Exception.Message
  if ($ExitCode -eq 0) { $ExitCode = 1 }
}
finally {
  if ($EnvironmentCaptured) {
    foreach ($Variable in @(Get-ChildItem Env: | Where-Object { $_.Name -like 'PG*' })) { [Environment]::SetEnvironmentVariable($Variable.Name, $null, 'Process') }
    foreach ($Name in $SavedPg.Keys) { [Environment]::SetEnvironmentVariable($Name, $SavedPg[$Name], 'Process') }
    $SavedPg.Clear()
  }
}
if ($ExitCode -ne 0) { exit $ExitCode }
