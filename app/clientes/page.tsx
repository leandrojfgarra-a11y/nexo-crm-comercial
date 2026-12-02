import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { Card, Panel, table, th, td } from '@/components/ui'
import { resolveCustomerPageActor } from '@/lib/customer-page-authorization.server'
import { applyCustomerListFilters, customerPageHref, getCustomerPageNumbers, getCustomerPagination, getCustomerProductScope, parseCustomerPage, parseCustomerPageSize } from '@/lib/customer-pagination'
import { resolveCustomerProductOptions, type CustomerProductCatalogItem } from '@/lib/customer-products'
import { createCustomerPerformanceTrace } from '@/lib/customer-performance.server'
import { CustomerExportToolbar, CustomerSelectionProvider, SelectAllCustomersOnPage, SelectCustomerRow } from '@/components/customer-selection'
import { CustomerFilters } from '@/components/customer-filters'
import { RelationshipActionIcon } from '@/components/relationship-action-icon'
import { SaveToContactsButton } from '@/components/save-to-contacts-button'
import actionStyles from '@/components/relationship-actions.module.css'
import { buildCustomerSearchFilter, normalizeCustomerSearchInput } from '@/lib/customer-search'
import styles from './customers.module.css'

type SearchParamValue = string | string[] | undefined
type SearchParams = Promise<{ q?: SearchParamValue; status?: SearchParamValue; product?: SearchParamValue; page?: SearchParamValue; page_size?: SearchParamValue; notice?: SearchParamValue; customer?: SearchParamValue }>
type Person = { id: string; kind: string; name: string; trade_name: string | null; tax_id: string | null; email: string | null; phone: string | null; mobile_phone: string | null; whatsapp: string | null }
type CustomerRow = { id: string; person_id: string; status: string; since: string; people: Person | Person[] | null }
const firstSearchParam = (value: SearchParamValue) => Array.isArray(value) ? value[0] ?? '' : value ?? ''
const phoneForWhatsApp = (value: string) => {
  let digits = value.replace(/\D/g, '')
  if (digits.length === 10 || digits.length === 11) digits = `55${digits}`
  return digits.length >= 12 && digits.length <= 15 ? digits : ''
}
const statusLabels: Record<string, string> = { active: 'Ativo', inactive: 'Inativo' }
const statusColors: Record<string, string> = { active: 'bg-emerald-50 text-emerald-800', inactive: 'bg-slate-100 text-slate-700' }

export default async function CustomersPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams
  const queryText = firstSearchParam(params.q)
  const statusParam = firstSearchParam(params.status)
  const requestedProductCode = firstSearchParam(params.product)
  const noticeParam = firstSearchParam(params.notice)
  const customerParam = firstSearchParam(params.customer)
  const term = normalizeCustomerSearchInput(queryText)
  const status = ['active', 'inactive'].includes(statusParam) ? statusParam : 'all'
  const requestedPage = parseCustomerPage(params.page)
  const pageSize = parseCustomerPageSize(params.page_size)
  const trace = createCustomerPerformanceTrace('list')
  const totalStarted = performance.now()
  const supabase = await createClient()
  const { tenant, actor } = await trace.measure('commercial_authorization', () => resolveCustomerPageActor(supabase, trace.enabled ? trace.record : undefined))
  const { companyId } = tenant
  const metricEnd = new Date()
  const metricStart = new Date(metricEnd.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString()
  const metricEndIso = metricEnd.toISOString()
  const reuseDefaultTotal = status === 'all' && !term && !requestedProductCode
  // The customer RLS predicate also grants a current open opportunity owner;
  // filtering only customers.seller_id here would incorrectly drop that path.
  const customerMetricQuery = () => supabase.from('customers').select('id', { count: 'exact', head: true }).eq('company_id', companyId)
  const customerMetricsPromise = trace.measure('customer_metrics', () => Promise.all([
    reuseDefaultTotal ? Promise.resolve(null) : customerMetricQuery(),
    customerMetricQuery().eq('status', 'active'),
    customerMetricQuery().eq('status', 'inactive'),
    customerMetricQuery().gte('created_at', metricStart).lte('created_at', metricEndIso),
  ]))
  const loadProductCatalog = async () => {
    const products: CustomerProductCatalogItem[] = []
    let productError: { message: string } | null = null
    for (let from = 0; ; from += 1000) {
      const result = actor.isAdministrator
        ? await supabase.from('products').select('id,name,internal_code,active').eq('company_id', companyId).eq('active', true).order('name').order('id').range(from, from + 999)
        : await (supabase as any).from('seller_active_products').select('id,name,internal_code,active').order('name').order('id').range(from, from + 999)
      if (result.error) {
        productError = result.error
        break
      }
      const rows = (result.data ?? []) as CustomerProductCatalogItem[]
      products.push(...rows)
      if (rows.length < 1000) break
    }
    return { products, productError }
  }
  const productCatalogPromise = trace.measure('product_catalog', loadProductCatalog, result => result.products.length)

  const searchFilter = buildCustomerSearchFilter(term)
  const createCustomerReads = (productScope: ReturnType<typeof getCustomerProductScope>, suppress: boolean) => {
    const listFilters = { companyId, status, searchFilter, productScope }
    const productRelation = productScope ? ',customer_products!inner(product_id,company_id)' : ''
    const countRelations = `${searchFilter ? ',people!inner(id)' : ''}${productRelation}`
    let countQuery = supabase.from('customers').select(`id${countRelations}`, { count: 'exact', head: true })
    countQuery = applyCustomerListFilters(countQuery, listFilters)
    const countPromise = suppress ? Promise.resolve({ count: 0, error: null }) : trace.measure('customer_count', () => countQuery)
    const buildCustomerQuery = () => {
      let customerQuery = supabase.from('customers')
        .select(`id,person_id,status,since,people!inner(id,kind,name,trade_name,tax_id,email,phone,mobile_phone,whatsapp)${productRelation}`)
        .order('created_at', { ascending: false })
      customerQuery = applyCustomerListFilters(customerQuery, listFilters)
      return customerQuery
    }
    // Page 1 is independent from count; keeping both reads parallel avoids a serial round trip.
    const initialPagePromise = requestedPage === 1 && !suppress
      ? trace.measure('customer_first_page', () => buildCustomerQuery().range(0, pageSize - 1), result => result.data?.length)
      : Promise.resolve(null)
    return { countPromise, initialPagePromise, buildCustomerQuery }
  }
  // Product filtering requires resolving the selected product first. Without that filter,
  // the catalog and customer reads are independent and can start together.
  const unfilteredReads = requestedProductCode ? null : createCustomerReads(null, false)
  const unfilteredReadPromise = unfilteredReads
    ? Promise.all([unfilteredReads.countPromise, unfilteredReads.initialPagePromise])
    : Promise.resolve(null)
  const [catalogResult, customerMetrics, unfilteredReadResults] = await Promise.all([
    productCatalogPromise,
    customerMetricsPromise,
    unfilteredReadPromise,
  ])
  const { products, productError } = catalogResult
  const productOptions = resolveCustomerProductOptions(products)
  const selectedOption = productOptions.find(option => option.code === requestedProductCode)
  const selectedProduct = selectedOption?.product
  const productId = selectedProduct?.id ?? ''
  const productCode = selectedProduct?.id ? selectedProduct.id : ''
  const invalidProduct = Boolean(requestedProductCode && !selectedProduct)
  const productScope = getCustomerProductScope(companyId, productId)

  const reads = unfilteredReads ?? createCustomerReads(productScope, Boolean(productError || invalidProduct))
  const [resolvedCountResult, initialPageResult] = unfilteredReadResults ?? await Promise.all([reads.countPromise, reads.initialPagePromise])
  const countResult = productError ? { count: 0, error: productError } : resolvedCountResult
  const { count, error: countError } = countResult

  const totalCount = countError ? 0 : count ?? 0
  const [separateTotalMetric, activeCustomersMetric, inactiveCustomersMetric, newCustomersMetric] = customerMetrics
  const allCustomersMetric = reuseDefaultTotal ? countResult : separateTotalMetric ?? countResult
  const metricValue = (result: { count: number | null; error: unknown }) => result.error ? '—' : (result.count ?? 0).toLocaleString('pt-BR')
  const pagination = getCustomerPagination(requestedPage, totalCount, pageSize)
  const customerResult = countError
    ? { data: null, error: countError }
    : productError || invalidProduct
      ? { data: [], error: productError }
      : initialPageResult && pagination.page === 1
        ? initialPageResult
        : await trace.measure('customer_requested_page', () => reads.buildCustomerQuery().range(pagination.from, pagination.to), result => result.data?.length)
  const { data: customerData, error: queryError } = customerResult
  const customerError = Boolean(productError || countError || queryError)
  const customers = (customerData ?? []) as unknown as CustomerRow[]
  const noticeText: Record<string, string> = {
    'customer-created': 'Cliente cadastrado. Confira a ficha 360°.',
    'customer-updated': 'Cadastro atualizado.',
    'customer-created-schema-pending': 'Cliente salvo com os campos atuais. Os dados fiscais e vínculos estão pendentes da migration complementar.',
    'customer-updated-schema-pending': 'Cadastro atualizado com os campos disponíveis. Dados fiscais e vínculos seguem pendentes da migration complementar.',
    'lead-converted': 'Lead convertido em cliente.',
  }
  const notice = noticeParam ? noticeText[noticeParam] ?? noticeParam : null
  const noticeIsSuccess = ['customer-created', 'customer-updated', 'customer-created-schema-pending', 'customer-updated-schema-pending', 'lead-converted'].includes(noticeParam)
  const exportFilters = { searchTerm: term, status: status as 'all' | 'active' | 'inactive', productCode: requestedProductCode || null }
  const visibleCustomerIds = customers.map(customer => customer.id)
  trace.record('server_render_preparation', performance.now() - totalStarted, customers.length)
  trace.finish(customers.length)

  return (
    <CustomerSelectionProvider companyId={companyId} filters={exportFilters}>
    <div className={styles.customerList}>
      <header className="page-header flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="page-header-eyebrow">Relacionamento</p>
          <h1 className="page-title">Clientes</h1>
          <p className="page-subtitle">Pesquise e acompanhe os cadastros comerciais de pessoas físicas e jurídicas.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/clientes/importar" prefetch={false} className="btn-base btn-secondary btn-sm">Importar clientes históricos</Link>
          <Link href="/clientes/novo" prefetch={false} className="btn-base btn-primary btn-sm">Novo cliente</Link>
        </div>
      </header>
      <section aria-label="Indicadores de clientes da empresa ativa" className="mb-4 grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4">
        <Card compact label="Total de clientes" value={metricValue(allCustomersMetric)} detail="Na empresa ativa" />
        <Card compact label="Clientes ativos" value={metricValue(activeCustomersMetric)} detail="Status ativo" accent="bg-emerald-500" />
        <Card compact label="Clientes inativos" value={metricValue(inactiveCustomersMetric)} detail="Status inativo" accent="bg-slate-400" />
        <Card compact label="Novos nos últimos 7 dias" value={metricValue(newCustomersMetric)} detail="Data de cadastro" accent="bg-cyan" />
      </section>
      {notice && <p role={noticeIsSuccess ? 'status' : 'alert'} className={`msg-base mt-4 ${noticeIsSuccess ? 'msg-success' : 'msg-danger'}`}>{notice}{customerParam && <Link className="ml-2 font-semibold underline" href={`/clientes/${customerParam}`} prefetch={false}>Abrir ficha 360°</Link>}</p>}
      <Panel title="Clientes cadastrados" aside={countError ? 'Total indisponível' : `${totalCount} registros`}>
        <div className="customer-export-compact"><CustomerExportToolbar filters={exportFilters} totalCount={totalCount} /></div>
        <CustomerFilters
          initialSearchTerm={term}
          status={status as 'all' | 'active' | 'inactive'}
          productCode={requestedProductCode}
          pageSize={pageSize}
          selectedProductName={selectedProduct?.name ?? ''}
          productOptions={productOptions.map(option => ({ code: option.code, label: option.label, available: Boolean(option.product) }))}
        />
        {customerError ? (
          <p role="alert" className="msg-base mt-4 msg-danger">Não foi possível carregar os clientes. Verifique a sessão administrativa e o schema.</p>
        ) : !customers.length ? (
          <p className="p-6 text-center text-sm text-muted">Nenhum cliente encontrado. Ajuste os filtros ou cadastre um novo cliente.</p>
        ) : (
          <>
          <div className={styles.mobileCustomerCards} aria-label="Clientes">
            {customers.map(customer => {
              const person = Array.isArray(customer.people) ? customer.people[0] : customer.people
              if (!person) return null
              const phone = phoneForWhatsApp(person.whatsapp || person.mobile_phone || person.phone || '')
              const displayPhone = person.phone || person.mobile_phone || person.whatsapp
              const whatsappHref = phone ? `https://web.whatsapp.com/send?phone=${phone}&text=${encodeURIComponent(`Olá, ${person.trade_name || person.name}! Aqui é da Garra Automação. Podemos conversar?`)}` : null
              return (
                <article key={customer.id} className={styles.mobileCustomerCard}>
                  <div className={styles.mobileCustomerHeading}>
                    <SelectCustomerRow customerId={customer.id} customerName={person.trade_name || person.name} />
                    <div className={styles.mobileCustomerIdentity}>
                      <Link href={`/clientes/${customer.id}`} prefetch={false} className={styles.mobileCustomerName}>{person.name}</Link>
                      {person.trade_name && <p className={styles.mobileCustomerTradeName}>{person.trade_name}</p>}
                    </div>
                    <span className={`${styles.mobileCustomerStatus} ${statusColors[customer.status] ?? statusColors.active}`}>{statusLabels[customer.status] ?? customer.status}</span>
                  </div>
                  <dl className={styles.mobileCustomerDetails}>
                    <div><dt>CPF/CNPJ</dt><dd>{formatTaxId(person.tax_id) || '—'}</dd></div>
                    <div><dt>Tipo</dt><dd>{person.kind === 'individual' ? 'Pessoa física' : 'Pessoa jurídica'}</dd></div>
                    {displayPhone && <div><dt>Telefone</dt><dd><a href={`tel:${displayPhone.replace(/[^\d+]/g, '')}`}>{displayPhone}</a></dd></div>}
                    {person.email && <div><dt>E-mail</dt><dd><a href={`mailto:${person.email}`}>{person.email}</a></dd></div>}
                  </dl>
                  <div className={`${actionStyles.actions} ${actionStyles.mobileActions}`}>
                    <Link href={`/clientes/${customer.id}`} prefetch={false} aria-label={`Visualizar ficha de ${person.name}`} className={`${actionStyles.relationshipAction} ${actionStyles.viewAction}`}><RelationshipActionIcon name="view" /><span>Visualizar</span></Link>
                    <Link href={`/clientes/${customer.id}/editar`} prefetch={false} aria-label={`Editar ${person.name}`} className={`${actionStyles.relationshipAction} ${actionStyles.editAction}`}><RelationshipActionIcon name="edit" /><span>Editar</span></Link>
                    {whatsappHref && <a href={whatsappHref} target="_blank" rel="noopener noreferrer" data-nexo-whatsapp-link="true" aria-label={`Abrir WhatsApp para ${person.name}`} className={`${actionStyles.relationshipAction} ${actionStyles.whatsAppAction}`}><RelationshipActionIcon name="message" /><span>WhatsApp</span></a>}
                  </div>
                </article>
              )
            })}
          </div>
          <div className={styles.desktopCustomerTable}>
          <div className="overflow-x-auto">
            <table className={`${table} w-full min-w-[780px]`}>
              <thead>
                <tr>
                  <th className={th}>
                    <div className="flex items-center gap-2">
                      <SelectAllCustomersOnPage customerIds={visibleCustomerIds} />
                      <span>Cliente</span>
                    </div>
                  </th>
                  {['Tipo', 'CPF/CNPJ', 'Contato', 'Situação', 'Ações'].map(col => <th key={col} className={th}>{col}</th>)}
                </tr>
              </thead>
              <tbody>
                {customers.map(customer => {
                  const person = Array.isArray(customer.people) ? customer.people[0] : customer.people
                  if (!person) return null
                  const phone = phoneForWhatsApp(person.whatsapp || person.mobile_phone || person.phone || '')
                  const whatsappHref = phone ? `https://web.whatsapp.com/send?phone=${phone}&text=${encodeURIComponent(`Olá, ${person.trade_name || person.name}! Aqui é da Garra Automação. Podemos conversar?`)}` : null
                  return (
                    <tr key={customer.id} className="border-t border-slate-100 hover:bg-slate-50/50 transition-colors">
                      <td className={`${td} font-semibold`}>
                        <SelectCustomerRow customerId={customer.id} customerName={person.trade_name || person.name} />
                        <Link href={`/clientes/${customer.id}`} prefetch={false} className="font-semibold text-blue hover:underline">{person.name}</Link>
                        {person.trade_name && <span className="block text-xs font-normal text-muted">{person.trade_name}</span>}
                      </td>
                      <td className={td}>{person.kind === 'individual' ? 'Pessoa física' : 'Pessoa jurídica'}</td>
                      <td className={`${td} font-mono text-xs`}>{formatTaxId(person.tax_id) || '—'}</td>
                      <td className={`${td} max-w-[260px]`}><span className="block truncate" title={[person.phone, person.whatsapp, person.email].filter(Boolean).join(' · ')}>{[person.phone, person.whatsapp, person.email].filter(Boolean).join(' · ') || '—'}</span></td>
                      <td className={td}>
                        <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${statusColors[customer.status] ?? statusColors.active}`}>{customer.status === 'active' ? 'Ativo' : 'Inativo'}</span>
                      </td>
                      <td className={`${td} ${actionStyles.actionsCell}`}>
                        <div className={actionStyles.actions}>
                        <Link href={`/clientes/${customer.id}`} prefetch={false} aria-label={`Visualizar ficha de ${person.name}`} className={`${actionStyles.relationshipAction} ${actionStyles.customerTableViewAction}`}><RelationshipActionIcon name="view" /><span>Visualizar</span></Link>
                        <Link href={`/clientes/${customer.id}/editar`} prefetch={false} aria-label={`Editar ${person.name}`} className={`${actionStyles.relationshipAction} ${actionStyles.editAction}`}><RelationshipActionIcon name="edit" /><span>Editar</span></Link>
                        {actor.isAdministrator && <SaveToContactsButton type="customer" recordId={customer.id} seed={{ name: person.name, organization: person.trade_name ?? '', responsible: '', phone: person.phone ?? person.mobile_phone ?? '', whatsapp: person.whatsapp ?? '', email: person.email ?? '' }} />}
                        {whatsappHref ? (
                          <a href={whatsappHref} target="_blank" rel="noopener noreferrer" data-nexo-whatsapp-link="true" aria-label={`Abrir WhatsApp para ${person.name}`} className={`${actionStyles.relationshipAction} ${actionStyles.whatsAppAction}`}><RelationshipActionIcon name="message" /><span>WhatsApp</span></a>
                        ) : (
                          <span className="text-xs text-muted" title="Cadastre um telefone com DDD">Sem telefone válido</span>
                        )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          </div>
          </>
        )}
        {!customerError && (
          <nav aria-label="Paginação de clientes" className={styles.pagination}>
          <div className={styles.paginationSummary}>
            <form action="/clientes" method="get" className={styles.pageSizeForm}>
              {term && <input type="hidden" name="q" value={term} />}
              {status !== 'all' && <input type="hidden" name="status" value={status} />}
              {productCode && <input type="hidden" name="product" value={productCode} />}
              <input type="hidden" name="page" value="1" />
              <label htmlFor="customer-page-size">Registros por página</label>
              <select id="customer-page-size" name="page_size" defaultValue={String(pageSize)} className={styles.pageSizeSelect}>
                {[10, 25, 50, 100].map(size => <option key={size} value={size}>{size}</option>)}
              </select>
              <button type="submit" className="btn-base btn-secondary btn-sm">Aplicar</button>
            </form>
            <span>Exibindo {pagination.firstRecord}–{pagination.lastRecord} de {totalCount} registros</span>
          </div>
          <div className={styles.paginationControls}>
            {pagination.page > 1
              ? <Link aria-label="Página anterior" href={customerPageHref(pagination.page - 1, { term, status, productCode, pageSize })} prefetch={false} className="btn-base btn-secondary btn-sm">Anterior</Link>
              : <span aria-disabled="true" className="btn-base btn-secondary btn-sm opacity-50">Anterior</span>}
            {getCustomerPageNumbers(pagination.page, pagination.totalPages).map((pageNumber, index) => pageNumber === 'ellipsis'
              ? <span key={`ellipsis-${index}`} aria-hidden="true" className={styles.pageEllipsis}>…</span>
              : <Link key={pageNumber} aria-current={pageNumber === pagination.page ? 'page' : undefined} aria-label={`Página ${pageNumber}`} href={customerPageHref(pageNumber, { term, status, productCode, pageSize })} prefetch={false} className={`${styles.pageNumber} ${pageNumber === pagination.page ? styles.currentPage : ''}`}>{pageNumber}</Link>)}
            {pagination.page < pagination.totalPages
              ? <Link aria-label="Próxima página" href={customerPageHref(pagination.page + 1, { term, status, productCode, pageSize })} prefetch={false} className="btn-base btn-secondary btn-sm">Próxima</Link>
              : <span aria-disabled="true" className="btn-base btn-secondary btn-sm opacity-50">Próxima</span>}
          </div>
        </nav>
        )}
      </Panel>
    </div>
    </CustomerSelectionProvider>
  )
}

function formatTaxId(value: string | null | undefined) {
  const digits = (value ?? '').replace(/\D/g, '')
  if (digits.length === 11) return digits.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4')
  if (digits.length === 14) return digits.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5')
  return value ?? ''
}
