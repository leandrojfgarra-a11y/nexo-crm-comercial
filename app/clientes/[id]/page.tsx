import Link from 'next/link'
import { notFound } from 'next/navigation'
import { addCustomerActivity, saveCustomerAccountant } from '../actions'
import { ConfirmSubmit } from '@/components/confirm-submit'
import { ClicksignControls } from '@/components/clicksign-controls'
import { Card, PageHeader, Panel } from '@/components/ui'
import { DOCUMENT_CATEGORIES, DOCUMENT_CATEGORY_LABELS, isUuid } from '@/lib/customer-files'
import { createClient } from '@/lib/supabase/server'
import { formatAccountantDocument } from '@/lib/accountant-documents'
import { uniqueDisplayPhoneNumbers } from '@/lib/customer-overview'
import { getCustomerOverviewSchema, hasBusinessActivitySchema, hasClicksignContractSchema, hasCompleteAccountantSchema, hasCompleteCustomerSchema, hasCurrentCustomerFinancialSchema } from '@/lib/customer-schema'
import { resolveCustomerPageActor } from '@/lib/customer-page-authorization.server'
import { createCustomerPerformanceTrace } from '@/lib/customer-performance.server'
import styles from '../customer-detail.module.css'

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string; notice?: string; file?: string; category?: string }> }
type CustomerProductDisplayRow = { products: { name: string } | { name: string }[] | null }
const input = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-ink outline-none focus:border-blue focus:ring-2 focus:ring-blue/15'
const statuses: Record<string, string> = { draft: 'Rascunho', sent: 'Enviado', awaiting_signature: 'Aguardando assinatura', signed: 'Assinado', active: 'Vigente', closed: 'Encerrado', cancelled: 'Cancelado' }
const activityKinds: Record<string, string> = { call: 'Ligação', message: 'WhatsApp / mensagem', meeting: 'Reunião', task: 'Tarefa', note: 'Outra atividade' }
const kinds: Record<string, string> = { personal: 'Documento pessoal', business: 'Documento empresarial', state_registration: 'Inscrição estadual/municipal', address: 'Comprovante de endereço', certificates: 'Certificado/documento fiscal', other: 'Outro' }
const fileMessages: Record<string, string> = {
  'document-uploaded': 'Documento enviado com segurança.', 'document-replaced': 'Arquivo substituído.', 'document-deleted': 'Documento excluído.',
  'contract-created': 'Contrato cadastrado e enviado.', 'contract-status-updated': 'Situação do contrato atualizada.',
    'customer-not-found': 'Cliente não encontrado ou sem acesso.', 'file-required': 'Selecione um arquivo.', 'invalid-file': 'Arquivo rejeitado. Confira formato, conteúdo e limite de 10 MB.',
  'storage-unavailable': 'Storage indisponível. Confirme a criação manual do bucket privado e as policies.', 'document-not-found': 'Documento não encontrado para este cliente.',
  'replacement-cleanup-pending': 'Documento atualizado, mas a versão anterior não pôde ser removida do Storage; solicite limpeza administrativa.',
  'replace-failed': 'Não foi possível salvar a substituição do arquivo.', 'metadata-invalid': 'Revise os campos obrigatórios e os valores informados.',
  'metadata-save-failed': 'O arquivo não foi associado ao cliente. Tente novamente.', 'delete-failed': 'Não foi possível excluir o documento.',
  'storage-delete-failed': 'O arquivo não pôde ser removido do Storage; a exclusão foi desfeita.', 'contract-number-exists': 'Já existe um contrato com esse número para este cliente.',
  'contract-save-failed': 'Não foi possível cadastrar o contrato.', 'contract-status-failed': 'Não foi possível atualizar a situação.',
}
const successFiles = new Set(['document-uploaded','document-replaced','document-deleted','contract-created','contract-status-updated'])
const tabs = [
  ['overview','Visão geral'], ['data','Dados cadastrais'], ['fiscal','Dados fiscais'], ['accountant','Contador'],
  ['activities','Atividades e histórico'], ['opportunities','Oportunidades'], ['proposals','Propostas'], ['documents','Documentos'], ['contracts','Contratos'],
] as const

export default async function CustomerDetail({ params, searchParams }: Props) {
  const trace = createCustomerPerformanceTrace('detail')
  const totalStarted = performance.now()
  const { id } = await params
  if (!isUuid(id)) notFound()
  const query = await searchParams
  const category = DOCUMENT_CATEGORIES.includes(query.category as typeof DOCUMENT_CATEGORIES[number]) ? query.category : 'all'
  const supabase = await createClient()
  const { tenant, actor } = await trace.measure('commercial_authorization', () => resolveCustomerPageActor(supabase, trace.enabled ? trace.record : undefined))
  const visibleTabs = actor.isAdministrator ? tabs : tabs.filter(([key]) => !['accountant', 'documents', 'contracts'].includes(key))
  const tab = visibleTabs.some(([key]) => key === query.tab) ? query.tab! : 'overview'
  const { companyId } = tenant
  const db = supabase as any
  const needsCustomerSchema = ['data', 'fiscal', 'accountant', 'activities'].includes(tab)
  const needsOverview = tab === 'overview'
  const needsAccountant = tab === 'accountant' && actor.isAdministrator
  const needsContracts = tab === 'contracts' && actor.isAdministrator
  const [{ data: customer, error }, schemaReady, accountantDetailsReady, businessActivityReady, overviewSchema, currentFinancialSchemaReady, clicksignReady] = await Promise.all([
    trace.measure('customer_row_and_person', () => supabase.from('customers').select('*,people(*)').eq('company_id', companyId).eq('id', id).maybeSingle()),
    needsCustomerSchema ? trace.measure('schema.customer', () => hasCompleteCustomerSchema(supabase)) : Promise.resolve(false),
    needsAccountant ? trace.measure('schema.accountant', () => hasCompleteAccountantSchema(supabase)) : Promise.resolve(false),
    tab === 'fiscal' ? trace.measure('schema.business_activity', () => hasBusinessActivitySchema(supabase)) : Promise.resolve(false),
    needsOverview
      ? trace.measure('schema.customer_overview', () => getCustomerOverviewSchema(supabase))
      : Promise.resolve({ historicalImportReady: false, customerProductSchemaReady: false }),
    needsOverview ? trace.measure('schema.customer_current_financial', () => hasCurrentCustomerFinancialSchema(supabase)) : Promise.resolve(false),
    needsContracts ? trace.measure('schema.clicksign', () => hasClicksignContractSchema(supabase)) : Promise.resolve(false),
  ])
  const { historicalImportReady, customerProductSchemaReady } = overviewSchema
  if (error || !customer) notFound()
  const person = (Array.isArray(customer.people) ? customer.people[0] : customer.people) as {
    kind: string; name: string; trade_name: string | null; tax_id: string | null; email: string | null; phone: string | null; whatsapp?: string | null; mobile_phone?: string | null;
    postal_code: string | null; address_line: string | null; address_number: string | null; address_extra: string | null;
    district: string | null; city: string | null; state: string | null; notes: string | null;
    state_registration?: string | null; municipal_registration?: string | null; icms_contributor?: boolean | null; primary_cnae?: string | null;
    tax_regime?: string | null; registration_status?: string | null; opened_at?: string | null;
    business_activity?: string | null;
  }

  const customerProductsPromise = customerProductSchemaReady && actor.isAdministrator
    ? trace.measure('customer_products', () => supabase.from('customer_products').select('product_id,products(name)').eq('company_id', companyId).eq('customer_id', id), result => result.data?.length)
    : Promise.resolve({ data: [] })
  const needsHistory = needsOverview || tab === 'activities'
  const needsOpportunities = needsHistory || tab === 'opportunities'
  const activityColumns = needsOverview ? 'id,kind,title,created_at' : 'id,kind,title,details,due_at,completed_at,created_at'
  const opportunityColumns = tab === 'opportunities' ? 'id,title,status,estimated_value,expected_close_date,stage_id' : 'id'
  const proposalColumns = needsOverview ? 'id' : 'id,proposal_number,status,current_version,valid_until'
  const [customerProductResult, activityResult, opportunityResult, proposalResult, documentResult, contractResult, sellerResult, accountantResult, accountantListResult, customerSellerResult] = await Promise.all([
    customerProductsPromise,
    needsHistory
      ? trace.measure('activities', () => supabase.from('activities').select(activityColumns).eq('company_id', companyId).eq('person_id', customer.person_id).order('created_at', { ascending: false }).limit(100), result => result.data?.length)
      : Promise.resolve({ data: [] }),
    needsOpportunities
      ? trace.measure<any>('opportunities', () => db.from('opportunities').select(opportunityColumns).eq('company_id', companyId).eq('person_id', customer.person_id).order('created_at', { ascending: false }).limit(100), result => result.data?.length)
      : Promise.resolve({ data: [] }),
    needsOverview || tab === 'proposals'
      ? trace.measure<any>('proposals', () => db.from('proposals').select(proposalColumns).eq('company_id', companyId).eq('customer_id', id).order('created_at', { ascending: false }).limit(100), result => result.data?.length)
      : Promise.resolve({ data: [] }),
    tab === 'documents' && actor.isAdministrator
      ? trace.measure('customer_documents', () => supabase.from('customer_documents').select('id,name,category,description,original_file_name,mime_type,file_size,uploaded_by_email,created_at,updated_at').eq('company_id', companyId).eq('customer_id', id).is('deleted_at', null).order('created_at', { ascending: false }).limit(200), result => result.data?.length)
      : Promise.resolve({ data: [] }),
    needsContracts
      ? trace.measure<any>('customer_contracts', () => db.from('customer_contracts').select(clicksignReady ? 'id,contract_number,title,contract_type,description,signed_at,effective_from,effective_until,contract_value,status,seller_id,original_file_name,mime_type,file_size,created_by_email,created_at,proposal_id,clicksign_envelope_id,clicksign_status' : 'id,contract_number,title,contract_type,description,signed_at,effective_from,effective_until,contract_value,status,seller_id,original_file_name,mime_type,file_size,created_by_email,created_at,proposal_id').eq('company_id', companyId).eq('customer_id', id).order('created_at', { ascending: false }).limit(200), result => result.data?.length)
      : Promise.resolve({ data: [] }),
    needsContracts
      ? trace.measure('sellers', () => supabase.from('sellers').select('id,name').eq('company_id', companyId).eq('active', true).order('name'), result => result.data?.length)
      : Promise.resolve({ data: [] }),
    needsAccountant && schemaReady && customer.accountant_id
      ? trace.measure('accountant', () => supabase.from('accountants').select(accountantDetailsReady ? 'id,kind,name,trade_name,tax_id,contact_name,email,phone,mobile_phone,whatsapp,postal_code,address_line,address_number,address_extra,district,city,state,active' : 'id,name,email,phone,active').eq('id', customer.accountant_id).eq('company_id', companyId).maybeSingle())
      : Promise.resolve({ data: null }),
    needsAccountant && schemaReady
      ? trace.measure('accountant_list', () => supabase.from('accountants').select(accountantDetailsReady ? 'id,kind,name,trade_name,tax_id,contact_name,email,phone,mobile_phone,whatsapp,postal_code,address_line,address_number,address_extra,district,city,state,active' : 'id,name,email,phone,active').eq('company_id', companyId).order('name'), result => result.data?.length)
      : Promise.resolve({ data: [] }),
    needsAccountant && schemaReady && customer.seller_id
      ? trace.measure('customer_seller', () => supabase.from('sellers').select('name').eq('id', customer.seller_id).eq('company_id', companyId).maybeSingle())
      : Promise.resolve({ data: null }),
  ])
  const customerProductRows = customerProductResult.data
  const activities = (activityResult.data ?? []) as unknown as Array<{ id: string; kind: string; title: string; details?: string | null; due_at?: string | null; completed_at?: string | null; created_at: string }>
  const opportunities = (opportunityResult.data ?? []) as Array<{ id: string; title?: string; status?: string; estimated_value?: number | null; expected_close_date?: string | null; stage_id?: string | null }>
  const proposals = (proposalResult.data ?? []) as Array<{ id: string; proposal_number?: string; status?: string; current_version?: number; valid_until?: string | null }>
  const documents = (documentResult.data ?? []) as Array<Record<string, any>>
  const contracts = (contractResult.data ?? []) as Array<Record<string, any>>
  const sellers = (sellerResult.data ?? []) as Array<{ id: string; name: string }>
  const accountantRow = accountantResult.data
  const accountantRows = accountantListResult.data
  const customerSeller = customerSellerResult.data
  const contractedProducts = ((customerProductRows ?? []) as unknown as CustomerProductDisplayRow[]).map(row => ({ name: Array.isArray(row.products) ? row.products[0]?.name : row.products?.name }))
  const opportunityIds = (opportunities ?? []).map(item => item.id)
  const stageIds = [...new Set((opportunities ?? []).map(item => item.stage_id))]
  const contractIds = (contracts ?? []).map(item => item.id)
  const [{ data: events }, { data: stages }, { data: contractHistory }] = await Promise.all([
    needsHistory && opportunityIds.length
      ? trace.measure('opportunity_events', () => supabase.from('opportunity_events').select('id,opportunity_id,event_type,note,created_at').eq('company_id', companyId).in('opportunity_id', opportunityIds).order('created_at', { ascending: false }).limit(100), result => result.data?.length)
      : Promise.resolve({ data: [] }),
    tab === 'opportunities' && stageIds.length
      ? trace.measure('pipeline_stages', () => supabase.from('pipeline_stages').select('id,name').in('id', stageIds), result => result.data?.length)
      : Promise.resolve({ data: [] }),
    needsContracts && contractIds.length
      ? trace.measure('contract_status_history', () => supabase.from('customer_contract_status_history').select('id,contract_id,previous_status,new_status,note,changed_by_email,changed_at').eq('company_id', companyId).in('contract_id', contractIds).order('changed_at', { ascending: false }).limit(300), result => result.data?.length)
      : Promise.resolve({ data: [] }),
  ])
  const stageNames = new Map((stages ?? []).map(stage => [stage.id, stage.name]))
  const sellerNames = new Map((sellers ?? []).map(seller => [seller.id, seller.name]))
  const accountantId = schemaReady ? customer.accountant_id as string | null : null
  const accountant = accountantRow as unknown as Record<string, any> | null
  const accountants = (accountantRows ?? []) as unknown as Record<string, any>[]
  const history = [
    ...(activities ?? []).map(item => ({ ...item, source: 'activity' as const })),
    ...(events ?? []).map(item => ({ ...item, source: 'event' as const, title: item.event_type, details: item.note })),
  ].sort((a,b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
  const shownDocuments = category === 'all' ? documents ?? [] : (documents ?? []).filter(item => item.category === category)
  const fileNotice = query.file ? fileMessages[query.file] : undefined
  trace.record('server_render_preparation', performance.now() - totalStarted)
  trace.finish()
  const generalNotice = query.notice === 'activity-created' ? 'Atividade registrada com sucesso.' : undefined
  const address = [person.address_line, person.address_number, person.address_extra, person.district, person.city, person.state, person.postal_code].filter(Boolean).join(', ')
  const overviewTaxId = formatAccountantDocument(person.tax_id, person.kind === 'individual' ? 'individual' : 'office')
  const overviewContact = [person.email, ...uniqueDisplayPhoneNumbers([person.phone, person.mobile_phone, person.whatsapp])].filter(Boolean).join(' · ')

  return <div className={styles.customerDetail}>
    <Link href="/clientes" prefetch={false} className="mb-5 inline-block text-sm font-semibold text-blue">← Voltar para clientes</Link>
    <PageHeader eyebrow="Relacionamento · Ficha 360°" title={person.name} subtitle={person.trade_name ? `${person.trade_name} · ${person.kind === 'individual' ? 'Pessoa física' : 'Pessoa jurídica'}` : person.kind === 'individual' ? 'Pessoa física' : 'Pessoa jurídica'} {...(actor.isAdministrator ? { action: 'Editar cadastro', href: `/clientes/${id}/editar` } : {})} />
    {query.notice?.startsWith('customer-') && <Notice success={query.notice !== 'customer-products-error'}>{query.notice === 'customer-products-error' ? 'Cliente salvo, mas não foi possível salvar os produtos contratados. Revise o catálogo e tente novamente.' : query.notice.includes('schema-pending') ? 'Cadastro salvo com os campos disponíveis. A migration complementar ainda é necessária para gravar todos os campos fiscais e vínculos.' : query.notice === 'customer-created' ? 'Cliente cadastrado com sucesso.' : 'Cadastro atualizado com sucesso.'}</Notice>}
    {generalNotice && <Notice success>{generalNotice}</Notice>}
    {fileNotice && <Notice success={successFiles.has(query.file ?? '')}>{fileNotice}</Notice>}
    <nav aria-label="Abas da ficha do cliente" className="customer-detail-tabs mb-5 flex gap-1.5 overflow-x-auto border-b border-slate-200 pb-2">
    {visibleTabs.map(([key, title]) => <Link key={key} href={`/clientes/${id}?tab=${key}#${key}`} prefetch={false} aria-current={tab === key ? 'page' : undefined} className={`crm-tab shrink-0 rounded-lg px-3 py-2 text-sm font-semibold ${tab === key ? 'crm-tab-active' : 'crm-tab-inactive'}`}>{title}</Link>)}
    </nav>

    {tab === 'overview' && <>
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><Card compact label="Oportunidades" value={String(opportunities?.length ?? 0)} detail="Abertas e encerradas" /><Card compact label="Propostas" value={String(proposals?.length ?? 0)} detail="Relacionadas ao cliente" accent="bg-cyan" /><Card compact label="Interações" value={String(history.length)} detail="Atividades e movimentações" accent="bg-violet-500" /><Card compact label="Cliente desde" value={customer.since ? new Date(customer.since).toLocaleDateString('pt-BR') : '—'} detail={customer.status === 'active' ? 'Ativo' : 'Inativo'} accent="bg-emerald-500" /></section>
      <div className="mt-6 grid gap-5 lg:grid-cols-2"><Panel title="Resumo cadastral"><div className="grid gap-4 p-5 sm:grid-cols-2"><Info label="Tipo" value={person.kind === 'individual' ? 'Pessoa física' : 'Pessoa jurídica'} /><Info label="CPF/CNPJ" value={overviewTaxId} /><Info label="Contato" value={overviewContact} /><Info label="Endereço" value={address} /></div></Panel><Panel title="Últimas atividades" aside="Mais recentes"><div className="divide-y divide-slate-100">{history.slice(0,5).map(item => <div key={`${item.source}-${item.id}`} className="p-4"><p className="text-xs text-muted">{new Date(item.created_at).toLocaleString('pt-BR')}</p><p className="mt-1 font-semibold">{item.title}</p></div>)}{history.length === 0 && <p className="p-5 text-sm text-muted">Nenhuma atividade registrada.</p>}</div></Panel></div>
      {(historicalImportReady || customerProductSchemaReady || (currentFinancialSchemaReady && actor.isAdministrator)) && <div className="mt-5"><Panel title="Relacionamento comercial e financeiro"><div className="grid gap-5 p-5 sm:grid-cols-2 lg:grid-cols-4"><div className="sm:col-span-2"><p className="text-xs text-muted">Produtos contratados</p>{contractedProducts.length ? <ul className="mt-1 space-y-1 text-sm font-semibold">{contractedProducts.map((product, index) => <li key={index}>{product.name ?? 'Produto'}</li>)}</ul> : <p className="mt-1 text-sm font-semibold">Nenhum produto vinculado.</p>}</div>{currentFinancialSchemaReady && actor.isAdministrator && <><Info label="Mensalidade total atual" value={customer.current_monthly_fee == null ? null : Number(customer.current_monthly_fee).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})} /><Info label="Dia de vencimento atual" value={customer.current_billing_day == null ? null : `Dia ${customer.current_billing_day}`} /></>}{historicalImportReady && <><Info label="Mensalidade de referência histórica" value={customer.monthly_fee == null ? null : Number(customer.monthly_fee).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})} /><Info label="Vencimento histórico importado" value={customer.billing_day ? 'Dia ' + customer.billing_day : null} /><Info label="Status de contrato legado" value={customer.legacy_contract_status} /></>}</div><p className="px-5 pb-4 text-xs text-muted">Os valores atuais são informativos. Referências históricas são mantidas separadamente. Nenhum valor gera cobrança ou altera mensalidades individuais dos produtos.</p></Panel></div>}
    </>}

    {tab === 'data' && <Panel title="Dados cadastrais"><div className="grid gap-5 p-5 sm:grid-cols-2 lg:grid-cols-3"><Info label="Nome / razão social" value={person.name} /><Info label="Nome fantasia" value={person.trade_name} /><Info label="Situação do cliente" value={customer.status === 'active' ? 'Ativo' : 'Inativo'} /><Info label="E-mail" value={person.email} /><Info label="Telefone" value={person.phone} /><Info label="Celular" value={person.mobile_phone} /><Info label="WhatsApp" value={person.whatsapp} /><Info label="CEP" value={person.postal_code} /><Info label="Endereço" value={person.address_line} /><Info label="Número" value={person.address_number} /><Info label="Complemento" value={person.address_extra} /><Info label="Bairro" value={person.district} /><Info label="Cidade/UF" value={[person.city, person.state].filter(Boolean).join(' / ')} /><Info label="Observações da pessoa" value={person.notes} /><Info label="Observações do cliente" value={customer.notes} /></div></Panel>}

    {tab === 'fiscal' && <Panel title="Dados fiscais"><div className="grid gap-5 p-5 sm:grid-cols-2 lg:grid-cols-3"><Info label={person.kind === 'individual' ? 'CPF' : 'CNPJ'} value={person.tax_id} /><Info label="Inscrição Estadual" value={person.state_registration} /><Info label="Inscrição Municipal" value={person.municipal_registration} /><Info label="Contribuinte de ICMS" value={person.icms_contributor == null ? null : person.icms_contributor ? 'Sim' : 'Não'} /><Info label="CNAE principal" value={person.primary_cnae} /><Info label="Ramo de atividade" value={person.business_activity} /><Info label="Regime tributário" value={person.tax_regime} /><Info label="Situação cadastral" value={person.registration_status} /><Info label="Data de abertura" value={person.opened_at} /><Info label="Endereço fiscal cadastrado" value={address} />{!schemaReady && <p className="text-sm text-muted sm:col-span-2">Inscrições, CNAE, regime e situação cadastral aguardam a migration complementar.</p>}{!businessActivityReady && <p className="text-sm text-amber-800 sm:col-span-2">O campo Ramo de atividade estará disponível após a migration incremental ser aplicada.</p>}</div></Panel>}

    {tab === 'accountant' && <div id="accountant" className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(280px,0.7fr)]"><Panel title="Contador / escritório"><div className="grid gap-4 p-5 sm:grid-cols-2"><Info label="Nome / razão social" value={accountant?.name} /><Info label="Nome fantasia" value={accountant?.trade_name} /><Info label="Contato responsável" value={accountant?.contact_name} /><Info label="Telefone" value={accountant?.phone} /><Info label="Celular" value={accountant?.mobile_phone} /><Info label="WhatsApp" value={accountant?.whatsapp} /><Info label="E-mail" value={accountant?.email} /><Info label="CPF/CNPJ" value={accountant?.tax_id} /><Info label="Endereço" value={accountant ? [accountant.address_line,accountant.address_number,accountant.address_extra,accountant.district,accountant.city,accountant.state,accountant.postal_code].filter(Boolean).join(', ') : null} /><Info label="Situação" value={accountant ? (accountant.active ? 'Ativo' : 'Inativo') : null} /><Info label="Vendedor responsável" value={customerSeller?.name} /><Info label="Origem do cliente" value={schemaReady ? customer.source : null} />{accountant && <Link href={`/contadores?edit=${accountant.id}#cadastro`} className="font-semibold text-blue hover:underline sm:col-span-2">Abrir cadastro central da contabilidade</Link>}{!accountantDetailsReady && schemaReady && <p className="text-sm text-amber-800 sm:col-span-2">Contato e endereço completos dependem da migration complementar de contabilidades.</p>}{!schemaReady && <p className="text-sm text-muted sm:col-span-2">Cadastro e vínculo dependem da migration complementar de clientes.</p>}{schemaReady && !accountant && <p className="text-sm text-muted sm:col-span-2">Nenhuma contabilidade vinculada.</p>}</div></Panel><Panel title="Vincular contabilidade"><form action={saveCustomerAccountant} className="grid gap-3 p-5"><input type="hidden" name="customer_id" value={id}/><label className="grid gap-1 text-sm font-medium">Contabilidade<select name="accountant_id" defaultValue={accountantId ?? ''} disabled={!schemaReady} className={input}><option value="">Sem vínculo</option>{(accountants ?? []).map(item=><option key={item.id} value={item.id}>{item.name}{item.trade_name ? ` · ${item.trade_name}` : ''}{!item.active ? ' (inativa)' : ''}</option>)}</select></label><button disabled={!schemaReady} className="w-fit rounded-lg bg-blue px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">Salvar vínculo</button>{query.notice === 'accountant-link-updated' && <p role="status" className="text-sm text-emerald-800">Vínculo atualizado.</p>}{query.notice === 'accountant-link-error' && <p role="alert" className="text-sm text-red-700">Não foi possível atualizar o vínculo.</p>}</form></Panel></div>}

    {tab === 'activities' && <div className={`${styles.customerActivities} grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(280px,0.8fr)_minmax(0,1.2fr)]`}>{(actor.isAdministrator || customer.seller_id === actor.sellerId) && <Panel title="Registrar contato ou atividade"><div className="p-4"><form action={addCustomerActivity} className="grid gap-2.5"><input type="hidden" name="customer_id" value={id} /><label className="grid gap-1 text-sm font-medium">Tipo<select name="kind" className={input}><option value="call">Ligação</option><option value="message">WhatsApp / mensagem</option><option value="meeting">Reunião</option><option value="task">Tarefa</option><option value="note">Observação</option></select></label><label className="grid gap-1 text-sm font-medium">Título<input name="title" required minLength={2} className={input} /></label><label className="grid gap-1 text-sm font-medium">Detalhes<textarea name="details" rows={2} className={input} /></label><button className="w-fit rounded-lg bg-blue px-3 py-2 text-xs font-semibold text-white">Registrar atividade</button></form></div></Panel>}<Panel title="Histórico comercial" aside="Mais recente primeiro"><ol className="divide-y divide-slate-100">{history.map(item => <li key={`${item.source}-${item.id}`} className={styles.activityEntry}><p className="text-xs text-muted">{new Date(item.created_at).toLocaleString('pt-BR')} · {item.source === 'activity' ? activityKinds[item.kind] ?? item.kind : 'Movimentação comercial'}</p><p className="mt-1 font-semibold">{item.title}</p>{item.details && <p className="mt-1 whitespace-pre-wrap text-sm text-muted">{item.details}</p>}</li>)}{history.length === 0 && <li className={styles.activityEmpty}>Sem atividades ou movimentações registradas.</li>}</ol></Panel></div>}

    {tab === 'opportunities' && <Panel title="Oportunidades relacionadas">{!opportunities?.length ? <p className="p-5 text-sm text-muted">Nenhuma oportunidade vinculada.</p> : <div className="divide-y divide-slate-100">{opportunities.map(item => <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 p-5"><div><p className="font-semibold">{item.title}</p><p className="text-sm text-muted">{stageNames.get(item.stage_id) ?? item.status} · {item.expected_close_date ?? 'Sem previsão'}</p></div><p className="text-sm font-semibold">{item.estimated_value == null ? '—' : Number(item.estimated_value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</p></div>)}</div>}</Panel>}

    {tab === 'proposals' && <Panel title="Propostas comerciais">{!proposals?.length ? <p className="p-5 text-sm text-muted">Nenhuma proposta vinculada. O aceite continua separado da confirmação interna.</p> : <div className="divide-y divide-slate-100">{proposals.map(item => <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 p-5"><div><Link href={`/propostas/${item.id}`} prefetch={false} className="font-semibold text-blue hover:underline">{item.proposal_number}</Link><p className="text-sm text-muted">Versão {item.current_version ?? '—'} · validade {item.valid_until ?? 'não definida'}</p></div><span className="text-sm">{item.status}</span></div>)}</div>}</Panel>}

    {tab === 'documents' && <div id="documents" className={`${styles.customerDocuments} grid gap-4 xl:grid-cols-[minmax(300px,0.8fr)_minmax(0,1.2fr)]`}><Panel title="Adicionar documento"><div className="p-4"><p className="mb-3 text-sm text-muted">PDF, JPG, PNG ou DOCX · máximo 10 MB · arquivos privados.</p><form action="/api/customer-files" method="post" encType="multipart/form-data" className="grid gap-2.5"><input type="hidden" name="intent" value="upload_document" /><input type="hidden" name="customer_id" value={id} /><label className="grid gap-1 text-sm font-medium">Nome do documento<input name="name" required minLength={2} className={input} /></label><label className="grid gap-1 text-sm font-medium">Categoria<select name="category" required className={input}>{DOCUMENT_CATEGORIES.map(value => <option key={value} value={value}>{DOCUMENT_CATEGORY_LABELS[value]}</option>)}</select></label><label className="grid gap-1 text-sm font-medium">Descrição<textarea name="description" rows={2} className={input} /></label><label className="grid gap-1 text-sm font-medium">Arquivo<input name="file" type="file" required accept=".pdf,.jpg,.jpeg,.png,.docx,application/pdf,image/jpeg,image/png,application/vnd.openxmlformats-officedocument.wordprocessingml.document" className={input} /></label><button className="w-fit rounded-lg bg-blue px-4 py-2 text-xs font-semibold text-white">Enviar documento</button></form></div></Panel>
      <Panel title="Documentos do cliente" aside={`${shownDocuments.length} arquivos`}><form method="get" className="flex flex-wrap items-end gap-3 border-b border-slate-100 p-4"><input type="hidden" name="tab" value="documents" /><label className="grid gap-1 text-sm font-medium">Categoria<select name="category" defaultValue={category} className={input}><option value="all">Todas</option>{DOCUMENT_CATEGORIES.map(value => <option key={value} value={value}>{DOCUMENT_CATEGORY_LABELS[value]}</option>)}</select></label><button className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold">Filtrar</button></form>
        {documents == null ? <p role="alert" className="p-5 text-sm text-amber-900">Tabela de documentos indisponível. Aplique manualmente a migration complementar.</p> : shownDocuments.length === 0 ? <p className="p-5 text-sm text-muted">Nenhum documento nesta categoria.</p> : <div className="divide-y divide-slate-100">{shownDocuments.map(doc => <article key={doc.id} className="grid gap-3 p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-semibold">{doc.name}</p><p className="text-sm text-muted">{kinds[doc.category] ?? doc.category} · {doc.original_file_name}</p><p className="text-xs text-muted">Incluído {new Date(doc.created_at).toLocaleString('pt-BR')} por {doc.uploaded_by_email ?? 'administrador identificado no Auth'} · {(doc.file_size / 1024 / 1024).toFixed(2)} MB</p>{doc.description && <p className="mt-2 text-sm">{doc.description}</p>}</div><div className="flex gap-3">{(doc.mime_type === 'application/pdf' || doc.mime_type.startsWith('image/')) && <a className="font-semibold text-blue hover:underline" href={`/api/customer-files/${doc.id}`} target="_blank" rel="noreferrer">Visualizar</a>}<a className="font-semibold text-blue hover:underline" href={`/api/customer-files/${doc.id}?download=1`}>Baixar</a></div></div><div className="flex flex-wrap items-end gap-3 border-t border-slate-100 pt-3"><form action="/api/customer-files" method="post" encType="multipart/form-data" className="flex flex-wrap items-end gap-2"><input type="hidden" name="intent" value="replace_document" /><input type="hidden" name="customer_id" value={id} /><input type="hidden" name="document_id" value={doc.id} /><label className="grid gap-1 text-xs font-medium">Substituir arquivo<input name="file" type="file" required accept=".pdf,.jpg,.jpeg,.png,.docx" className="max-w-xs rounded-lg border border-slate-200 p-2" /></label><ConfirmSubmit className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold" message="Substituir o arquivo atual deste documento? A versão anterior será removida do Storage.">Substituir</ConfirmSubmit></form><form action="/api/customer-files" method="post"><input type="hidden" name="intent" value="delete_document" /><input type="hidden" name="customer_id" value={id} /><input type="hidden" name="document_id" value={doc.id} /><ConfirmSubmit className="rounded-lg border border-red-200 px-3 py-2 text-xs font-semibold text-red-700" message="Excluir este documento do cliente? O arquivo privado será removido do Storage.">Excluir</ConfirmSubmit></form></div></article>)}</div>}
      </Panel></div>}

    {tab === 'contracts' && <div id="contracts" className={`${styles.customerContracts} grid gap-4 xl:grid-cols-[minmax(320px,0.85fr)_minmax(0,1.15fr)]`}><Panel title="Cadastrar contrato"><div className="p-4"><p className="mb-3 text-sm text-muted">PDF ou DOCX · máximo 10 MB. A integração Clicksign fica preparada para etapa futura.</p><form action="/api/customer-files" method="post" encType="multipart/form-data" className="grid gap-2.5 sm:grid-cols-2"><input type="hidden" name="intent" value="upload_contract" /><input type="hidden" name="customer_id" value={id} />
        <label className="grid gap-1 text-sm font-medium">Número<input name="contract_number" required className={input} /></label><label className="grid gap-1 text-sm font-medium">Título<input name="title" required minLength={2} className={input} /></label><label className="grid gap-1 text-sm font-medium">Tipo<input name="contract_type" required className={input} placeholder="Prestação de serviços…" /></label><label className="grid gap-1 text-sm font-medium">Vendedor responsável<select name="seller_id" className={input}><option value="">Não informado</option>{(sellers ?? []).map(seller => <option key={seller.id} value={seller.id}>{seller.name}</option>)}</select></label>
        <label className="grid gap-1 text-sm font-medium">Assinatura<input name="signed_at" type="date" className={input} /></label><label className="grid gap-1 text-sm font-medium">Início da vigência<input name="effective_from" type="date" className={input} /></label><label className="grid gap-1 text-sm font-medium">Fim da vigência<input name="effective_until" type="date" className={input} /></label><label className="grid gap-1 text-sm font-medium">Valor contratado<input name="contract_value" type="number" min="0" step="0.01" className={input} /></label>
        <label className="grid gap-1 text-sm font-medium">Situação inicial<select name="status" className={input}>{Object.entries(statuses).map(([value,name]) => <option key={value} value={value}>{name}</option>)}</select></label><label className="grid gap-1 text-sm font-medium">Arquivo<input name="file" type="file" required accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" className={input} /></label><label className="grid gap-1 text-sm font-medium sm:col-span-2">Descrição<textarea name="description" rows={2} className={input} /></label><button className="w-fit rounded-lg bg-blue px-4 py-2.5 text-sm font-semibold text-white">Salvar contrato</button>
      </form></div></Panel>
      <Panel title="Contratos do cliente" aside={`${contracts?.length ?? 0} contratos`}>{contracts == null ? <p role="alert" className="p-5 text-sm text-amber-900">Tabela de contratos indisponível. Aplique manualmente a migration complementar.</p> : contracts.length === 0 ? <p className="p-5 text-sm text-muted">Nenhum contrato cadastrado.</p> : <div className="divide-y divide-slate-100">{contracts.map((contract: any) => <article key={contract.id} className="grid gap-3 p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-semibold">{contract.contract_number} · {contract.title}</p><p className="text-sm text-muted">{contract.contract_type} · {statuses[contract.status] ?? contract.status}</p><p className="text-xs text-muted">Vigência: {contract.effective_from ?? '—'} a {contract.effective_until ?? '—'} · Assinado: {contract.signed_at ?? '—'}</p><p className="text-xs text-muted">Vendedor: {contract.seller_id ? sellerNames.get(contract.seller_id) ?? 'Vendedor indisponível' : 'Não informado'}</p><p className="text-xs text-muted">Responsável pelo cadastro: {contract.created_by_email ?? 'administrador'}</p></div><div className="text-right"><p className="font-semibold">{contract.contract_value == null ? 'Valor não informado' : Number(contract.contract_value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</p>{contract.mime_type === 'application/pdf' && <><a href={`/api/customer-files/${contract.id}?type=contract`} target="_blank" rel="noreferrer" className="text-sm font-semibold text-blue hover:underline">Visualizar contrato</a><span className="mx-2 text-slate-300">·</span></>}<a href={`/api/customer-files/${contract.id}?type=contract&download=1`} className="text-sm font-semibold text-blue hover:underline">Baixar</a></div></div>
        <ClicksignControls contractId={contract.id} envelopeId={clicksignReady ? ((contract as typeof contract & { clicksign_envelope_id?: string | null }).clicksign_envelope_id ?? null) : null} status={clicksignReady ? ((contract as typeof contract & { clicksign_status?: string | null }).clicksign_status ?? '') : ''} contractStatus={contract.status} signerName={person.name} signerEmail={person.email ?? ''} enabled={clicksignReady} />
        <form action="/api/customer-files" method="post" className="flex flex-wrap items-end gap-3 border-t border-slate-100 pt-3"><input type="hidden" name="intent" value="change_contract_status" /><input type="hidden" name="customer_id" value={id} /><input type="hidden" name="contract_id" value={contract.id} /><label className="grid gap-1 text-xs font-medium">Atualizar situação<select name="status" defaultValue={contract.status} className="rounded-lg border border-slate-200 bg-white px-3 py-2"><option value="draft">Rascunho</option><option value="sent">Enviado</option><option value="awaiting_signature">Aguardando assinatura</option><option value="signed">Assinado</option><option value="active">Vigente</option><option value="closed">Encerrado</option><option value="cancelled">Cancelado</option></select></label><button className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold">Salvar situação</button><span className="text-xs text-muted">Alterações ficam no histórico. Contratos não são excluídos automaticamente.</span></form>
        <details className="rounded-lg bg-slate-50 p-3"><summary className="cursor-pointer text-sm font-semibold">Histórico de situação</summary><ol className="mt-3 space-y-2">{(contractHistory ?? []).filter(entry => entry.contract_id === contract.id).map(entry => <li key={entry.id} className="text-xs text-muted">{new Date(entry.changed_at).toLocaleString('pt-BR')} · {entry.previous_status ? `${statuses[entry.previous_status]} → ` : ''}{statuses[entry.new_status] ?? entry.new_status} · {entry.changed_by_email ?? 'administrador'}</li>)}</ol></details>
      </article>)}</div>}</Panel></div>}
  </div>
}

function Info({ label, value }: { label: string; value: string | null | undefined }) {
  return <div><p className="text-xs text-muted">{label}</p><p className="mt-1 break-words text-sm font-semibold">{value || 'Não informado'}</p></div>
}

function Notice({ children, success }: { children: React.ReactNode; success: boolean }) {
  return <p role={success ? 'status' : 'alert'} className={`mb-5 rounded-lg border px-4 py-3 text-sm ${success ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>{children}</p>
}
