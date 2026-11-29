'use client'

import { useMemo, useState, useTransition, type FormEvent } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { deleteInactiveProducts, deleteProduct, saveProduct, setProductActive } from '@/app/produtos/actions'
import { table, th, td } from '@/components/ui'
import styles from '@/components/product-catalog.module.css'

function ProductActionIcon({ name }: { name: 'edit' | 'power' | 'delete' }) {
  const paths = {
    edit: <><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L8 18l-4 1 1-4Z"/></>,
    power: <><path d="M12 2v10"/><path d="M18.4 6.6a8 8 0 1 1-12.8 0"/></>,
    delete: <><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="m19 6-1 14H6L5 6"/><path d="M10 11v5M14 11v5"/></>,
  }
  return <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={styles.actionIcon}>{paths[name]}</svg>
}

export type ProductCatalogItem = {
  id: string; name: string; internal_code?: string | null; kind: 'product'|'service'|'certificate'
  commercial_category?: string | null; description: string | null; default_installation_value?: number | string | null
  default_monthly_value?: number | string | null; reference_price: number | string | null
  standard_cost?: number | string | null; billing_mode?: 'single'|'monthly'|'custom'; active: boolean
}

const kindLabels = { product: 'Produto', service: 'Serviço', certificate: 'Certificado digital' }
const money = (value: number | string | null | undefined) => value == null || value === ''
  ? '—'
  : Number(value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

// ============================================================
// Listagem de produtos
// ============================================================
export function ProductCatalog({ products, schemaReady, loadError, readOnly = false }: { products: ProductCatalogItem[]; schemaReady: boolean; loadError: string | null; readOnly?: boolean }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [message, setMessage] = useState('')
  const [messageOk, setMessageOk] = useState<boolean | null>(null)
  const [pendingAction, setPendingAction] = useState<{ id: string; action: 'toggle' | 'delete' } | null>(null)
  const [search, setSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [selectedInactiveIds, setSelectedInactiveIds] = useState<Set<string>>(() => new Set())
  const [bulkResults, setBulkResults] = useState<Array<{ id: string; ok: boolean; message: string }>>([])
  const inactiveView = statusFilter === 'false'
  const visible = useMemo(() => products.filter(product => {
    const text = [product.name,product.internal_code,product.commercial_category,product.description].filter(Boolean).join(' ').toLocaleLowerCase('pt-BR')
    return (!search || text.includes(search.toLocaleLowerCase('pt-BR'))) &&
      (typeFilter === 'all' || product.kind === typeFilter) &&
      (statusFilter === 'all' || String(product.active) === statusFilter)
  }), [products, search, typeFilter, statusFilter])

  function toggle(item: ProductCatalogItem) {
    setMessage(''); setMessageOk(null)
    startTransition(async () => {
      setPendingAction({ id: item.id, action: 'toggle' })
      try {
        const result = await setProductActive(item.id, item.active)
        setMessage(result.message); setMessageOk(result.ok)
        if (result.ok) router.refresh()
      } finally {
        setPendingAction(null)
      }
    })
  }

  function remove(item: ProductCatalogItem) {
    setMessage(''); setMessageOk(null)
    const confirmed = window.confirm(`Confirmar exclusão definitiva de "${item.name}"?\n\nEsta ação não pode ser desfeita. A exclusão só será concluída se o item não possuir vínculos.`)
    if (!confirmed) return
    startTransition(async () => {
      setPendingAction({ id: item.id, action: 'delete' })
      try {
        const result = await deleteProduct(item.id)
        setMessage(result.message); setMessageOk(result.ok)
        if (result.ok) router.refresh()
      } finally {
        setPendingAction(null)
      }
    })
  }

  function removeSelectedInactive() {
    const ids = visible.filter(item => !item.active && selectedInactiveIds.has(item.id)).map(item => item.id)
    if (!ids.length) return
    if (!window.confirm(`Solicitar a exclusão segura de ${ids.length} produto(s) inativo(s)? Itens com vínculos comerciais ou históricos serão preservados pelo banco.`)) return
    setMessage(''); setMessageOk(null)
    startTransition(async () => {
      const result = await deleteInactiveProducts(ids)
      const deleted = result.results.filter(item => item.ok).length
      const blocked = result.results.length - deleted
      setBulkResults(result.results)
      setMessage(`${deleted} excluído(s), ${blocked} preservado(s)/rejeitado(s). ${result.results.filter(item => !item.ok).map(item => item.message).filter(Boolean).join(' ')}`)
      setMessageOk(result.ok)
      setSelectedInactiveIds(new Set())
      if (deleted) router.refresh()
    })
  }

  const field = 'flex flex-col gap-1'
  const labelText = 'compact-label'
  const inputBase = 'w-full rounded-md px-2.5 py-2 text-[13px]'

  return (
    <div className="ui-compact space-y-3">
      {loadError && <p role="alert" className="msg-base msg-danger">{loadError}</p>}
      {message && <p role={messageOk ? 'status' : 'alert'} aria-live="polite" className={`msg-base ${messageOk ? 'msg-success' : 'msg-danger'}`}>{message}</p>}

      {/* Listagem */}
      <section className="card-base overflow-hidden">
        <div className="border-b p-3 sm:p-4 [border-color:var(--border)]">
          <div className="flex flex-col gap-0.5 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-sm font-semibold text-ink">Catálogo</h2>
              <p className="mt-0.5 text-xs text-muted">Pesquise, filtre e gerencie produtos e serviços.</p>
            </div>
            <p className="text-xs text-muted">
              <span className="font-semibold text-ink">{visible.length}</span> de {products.length} {products.length === 1 ? 'item' : 'itens'}
            </p>
          </div>
          <div className="mt-2.5 grid gap-2 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-12">
            <label className={`${field} sm:col-span-2 lg:col-span-2 xl:col-span-5`}>
              <span className={labelText}>Pesquisar</span>
              <input value={search} onChange={event => { setSearch(event.target.value); setSelectedInactiveIds(new Set()); setBulkResults([]) }} placeholder="Nome, código, categoria ou descrição" className={inputBase} aria-label="Pesquisar produtos e serviços" />
            </label>
            <label className={`${field} sm:col-span-1 lg:col-span-1 xl:col-span-2`}>
              <span className={labelText}>Tipo</span>
              <select value={typeFilter} onChange={event => { setTypeFilter(event.target.value); setSelectedInactiveIds(new Set()); setBulkResults([]) }} className={inputBase} aria-label="Filtrar por tipo">
                <option value="all">Todos</option>
                <option value="product">Produto</option>
                <option value="service">Serviço</option>
                <option value="certificate">Certificado digital</option>
              </select>
            </label>
            <label className={`${field} sm:col-span-1 lg:col-span-1 xl:col-span-2`}>
              <span className={labelText}>Status</span>
              <select value={statusFilter} onChange={event => { setStatusFilter(event.target.value); setSelectedInactiveIds(new Set()); setBulkResults([]) }} className={inputBase} aria-label="Filtrar por status">
                <option value="all">Todos</option>
                <option value="true">Ativos</option>
                <option value="false">Inativos</option>
              </select>
            </label>
            <div className="flex items-end sm:col-span-2 lg:col-span-4 xl:col-span-3">
              <button type="button" onClick={() => { setSearch(''); setTypeFilter('all'); setStatusFilter('all'); setSelectedInactiveIds(new Set()); setBulkResults([]) }} className="btn-base btn-secondary btn-sm w-full sm:w-auto">Limpar</button>
            </div>
          </div>
          {inactiveView && <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-xs text-muted">
              <input type="checkbox" aria-label="Selecionar produtos inativos visíveis" checked={visible.length > 0 && visible.every(item => selectedInactiveIds.has(item.id))} onChange={event => { const ids = visible.filter(item => !item.active).map(item => item.id); const limited = ids.slice(0, 200); setSelectedInactiveIds(new Set(event.target.checked ? limited : [])); setBulkResults([]); if (event.target.checked && ids.length > 200) { setMessage('Seleção limitada a 200 itens por operação segura. Repita para o próximo lote.'); setMessageOk(false) } }} className="h-4 w-4 accent-blue" />
              Selecionar inativos visíveis
            </label>
            <button type="button" onClick={removeSelectedInactive} disabled={pending || selectedInactiveIds.size === 0} className="btn-base btn-danger btn-sm disabled:opacity-50">Excluir selecionados ({selectedInactiveIds.size})</button>
          </div>}
          {bulkResults.length > 0 && <ul aria-label="Resultado individual da exclusão segura" className="mt-3 grid gap-1 text-xs">
            {bulkResults.map(result => <li key={result.id} className={result.ok ? 'text-emerald-700' : 'text-amber-700'}><strong>{products.find(item => item.id === result.id)?.name ?? 'Item selecionado'}:</strong> {result.message}</li>)}
          </ul>}
        </div>
        <div className="overflow-x-auto">
          <table className={`${table} min-w-[900px]`}>
            <thead>
              <tr>{[...(inactiveView ? ['Selecionar'] : []), ...['Nome / código','Tipo / categoria','Instalação','Mensalidade','Preço avulso','Custo padrão','Status','Ações']].map(column => <th key={column} className={th}>{column}</th>)}</tr>
            </thead>
            <tbody>
              {visible.length ? visible.map(item => (
                <tr key={item.id} className={`${styles.productRow} border-t transition-colors [border-color:var(--border)] hover:[background-color:var(--surface-hover)]`}>
                  {inactiveView && <td className={td}><input type="checkbox" aria-label={`Selecionar produto inativo ${item.name}`} checked={selectedInactiveIds.has(item.id)} disabled={item.active} onChange={event => { if (event.target.checked && selectedInactiveIds.size >= 200) { setMessage('Selecione até 200 itens por operação segura.'); setMessageOk(false); return } setSelectedInactiveIds(current => { const next = new Set(current); if (event.target.checked) next.add(item.id); else next.delete(item.id); return next }); setBulkResults([]) }} className="h-4 w-4 accent-blue" /></td>}
                  <td className={td}>
                    <p className="font-semibold text-ink line-clamp-1 text-[13px]">{item.name}</p>
                    <p className="mt-0 text-[11px] text-muted line-clamp-1">{item.internal_code || 'Sem código'}</p>
                  </td>
                  <td className={td}>
                    <p className="text-xs font-medium text-ink">{kindLabels[item.kind]}</p>
                    <p className="mt-0 text-[11px] text-muted line-clamp-1">{item.commercial_category || 'Sem categoria'}</p>
                  </td>
                  <td className={`${td} whitespace-nowrap text-right tabular-nums`}>{money(item.default_installation_value)}</td>
                  <td className={`${td} whitespace-nowrap text-right tabular-nums`}>{money(item.default_monthly_value)}</td>
                  <td className={`${td} whitespace-nowrap text-right tabular-nums`}>{money(item.reference_price)}</td>
                  <td className={`${td} whitespace-nowrap text-right tabular-nums`}>{money(item.standard_cost)}</td>
                  <td className={td}>
                    <span className={`badge ${item.active ? 'badge-success' : 'badge-neutral'}`}>{item.active ? 'Ativo' : 'Inativo'}</span>
                  </td>
                  <td className={`${td} ${styles.actionsCell}`}>
                    <div className={styles.actions}>
                      <Link href={`/produtos/${item.id}/editar`} title={`Editar ${item.name}`} aria-label={`Editar ${item.name}`} className={`${styles.actionButton} ${styles.editAction}`}>
                        <ProductActionIcon name="edit" /><span>Editar</span>
                      </Link>
                      <button type="button" disabled={pending || !schemaReady} onClick={() => toggle(item)} title={item.active ? 'Inativar' : 'Ativar'} aria-label={`${item.active ? 'Inativar' : 'Ativar'} ${item.name}`} aria-busy={pendingAction?.id === item.id && pendingAction.action === 'toggle'} className={`${styles.actionButton} ${item.active ? styles.deactivateAction : styles.activateAction}`}>
                        <ProductActionIcon name="power" /><span>{pendingAction?.id === item.id && pendingAction.action === 'toggle' ? 'Atualizando…' : item.active ? 'Inativar' : 'Ativar'}</span>
                      </button>
                      {!item.active && <button type="button" disabled={pending || !schemaReady} onClick={() => remove(item)} title={`Excluir ${item.name}`} aria-label={`Excluir ${item.name}`} aria-busy={pendingAction?.id === item.id && pendingAction.action === 'delete'} className={`${styles.actionButton} ${styles.deleteAction}`}>
                        <ProductActionIcon name="delete" /><span>{pendingAction?.id === item.id && pendingAction.action === 'delete' ? 'Excluindo…' : 'Excluir'}</span>
                      </button>}
                    </div>
                  </td>
                </tr>
              )) : (
                <tr>
                  <td colSpan={inactiveView ? 9 : 8} className="px-4 py-8 text-center">
                    <p className="text-xs font-medium text-ink">{products.length ? 'Nenhum item corresponde aos filtros.' : 'Nenhum produto ou serviço cadastrado.'}</p>
                    <p className="mt-0.5 text-[11px] text-muted">{products.length ? 'Ajuste a pesquisa ou os filtros para ampliar os resultados.' : 'Cadastre o primeiro item para exibi-lo no catálogo.'}</p>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}

// ============================================================
// Formulário de cadastro/edição
// ============================================================
export function ProductForm({ initial = {}, schemaReady }: { initial?: Partial<ProductCatalogItem>; schemaReady: boolean }) {
  const data = initial ?? {}
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [message, setMessage] = useState('')
  const [messageOk, setMessageOk] = useState<boolean | null>(null)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const item = {
      id: String(form.get('id') ?? '') || undefined,
      name: String(form.get('name') ?? ''), internalCode: String(form.get('internalCode') ?? ''),
      kind: String(form.get('kind') ?? 'product') as ProductCatalogItem['kind'],
      commercialCategory: String(form.get('commercialCategory') ?? ''), description: String(form.get('description') ?? ''),
      installationValue: String(form.get('installationValue') ?? ''), monthlyValue: String(form.get('monthlyValue') ?? ''),
      salePrice: String(form.get('salePrice') ?? ''), standardCost: String(form.get('standardCost') ?? ''),
      billingMode: String(form.get('billingMode') ?? 'custom') as 'single'|'monthly'|'custom', active: form.has('active'),
    }
    setMessage(''); setMessageOk(null)
    startTransition(async () => {
      const result = await saveProduct(item)
      setMessage(result.message); setMessageOk(result.ok)
      if (result.ok) router.push('/produtos')
    })
  }

  const field = 'flex flex-col gap-0.5 sm:gap-1'
  const labelText = 'compact-label'
  const inputBase = 'w-full rounded-md px-2 py-1.5 text-xs sm:text-[13px]'
  const hint = 'compact-hint'
  const section = 'card-base p-3 sm:p-4'
  const sectionHead = 'mb-2.5 border-b pb-2 [border-color:var(--border)]'
  const sectionTitle = 'text-sm font-semibold text-ink'
  const sectionDesc = 'mt-0.5 text-xs text-muted'
  const requiredMark = <span className="ml-0.5 text-blue" aria-hidden="true">*</span>

  return (
    <form key={data.id ?? 'new'} onSubmit={submit} className="ui-compact space-y-3">
      {data.id && <input type="hidden" name="id" value={data.id} />}
      {message && <p role={messageOk ? 'status' : 'alert'} aria-live="polite" className={`msg-base mb-0 ${messageOk ? 'msg-success' : 'msg-danger'}`}>{message}</p>}

      <section className={section} aria-labelledby="product-identificacao-title">
        <div className={sectionHead}>
          <h2 id="product-identificacao-title" className={sectionTitle}>Identificação</h2>
          <p className={sectionDesc}>Dados principais e classificação comercial do item.</p>
        </div>
        <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
          <label className={`${field} sm:col-span-2 xl:col-span-1`}>
            <span className={labelText}>Nome do produto ou serviço{requiredMark}</span>
            <input name="name" required minLength={2} maxLength={180} defaultValue={data.name ?? ''} className={inputBase} aria-label="Nome do produto ou serviço" />
          </label>
          <label className={field}>
            <span className={labelText}>Código interno</span>
            <input name="internalCode" maxLength={60} defaultValue={data.internal_code ?? ''} className={inputBase} aria-label="Código interno" />
            <span className={hint}>Código interno de identificação (opcional).</span>
          </label>
          <label className={field}>
            <span className={labelText}>Tipo</span>
            <select name="kind" defaultValue={data.kind ?? 'product'} className={inputBase} aria-label="Tipo de item">
              <option value="product">Produto</option>
              <option value="service">Serviço</option>
              <option value="certificate">Certificado digital</option>
            </select>
          </label>
          <label className={field}>
            <span className={labelText}>Categoria comercial</span>
            <input name="commercialCategory" maxLength={100} defaultValue={data.commercial_category ?? ''} className={inputBase} aria-label="Categoria comercial" />
            <span className={hint}>Categoria para agrupamento comercial (opcional).</span>
          </label>
          <label className={field}>
            <span className={labelText}>Modalidade de cobrança</span>
            <select name="billingMode" defaultValue={data.billing_mode ?? 'custom'} className={inputBase} aria-label="Modalidade de cobrança">
              <option value="single">Única</option>
              <option value="monthly">Mensal</option>
              <option value="custom">Personalizada</option>
            </select>
          </label>
        </div>
      </section>

      <section className={section} aria-labelledby="product-valores-title">
        <div className={sectionHead}>
          <h2 id="product-valores-title" className={sectionTitle}>Valores</h2>
          <p className={sectionDesc}>Valores padrão para instalação, mensalidade, venda avulsa e custo. Informe em reais (ex.: 0,00).</p>
        </div>
        <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
          <label className={field}>
            <span className={labelText}>Instalação (R$)</span>
            <input name="installationValue" inputMode="decimal" placeholder="0,00" defaultValue={data.default_installation_value ?? ''} className={inputBase} aria-label="Valor de instalação" />
            <span className={hint}>Valor único de instalação/implementação (opcional).</span>
          </label>
          <label className={field}>
            <span className={labelText}>Mensalidade (R$)</span>
            <input name="monthlyValue" inputMode="decimal" placeholder="0,00" defaultValue={data.default_monthly_value ?? ''} className={inputBase} aria-label="Valor da mensalidade" />
            <span className={hint}>Valor recorrente mensal (opcional).</span>
          </label>
          <label className={field}>
            <span className={labelText}>Venda avulsa (R$)</span>
            <input name="salePrice" inputMode="decimal" placeholder="0,00" defaultValue={data.reference_price ?? ''} className={inputBase} aria-label="Preço de venda avulsa" />
            <span className={hint}>Preço de referência para venda avulsa (opcional).</span>
          </label>
          <label className={field}>
            <span className={labelText}>Custo padrão (R$)</span>
            <input name="standardCost" inputMode="decimal" placeholder="0,00" defaultValue={data.standard_cost ?? ''} className={inputBase} aria-label="Custo padrão" />
            <span className={hint}>Custo padrão do item (opcional).</span>
          </label>
        </div>
      </section>

      <section className={section} aria-labelledby="product-detalhes-title">
        <div className={sectionHead}>
          <h2 id="product-detalhes-title" className={sectionTitle}>Detalhes e disponibilidade</h2>
          <p className={sectionDesc}>Descrição complementar e situação do item no catálogo.</p>
        </div>
        <div className="grid gap-2.5">
          <label className={field}>
            <span className={labelText}>Descrição</span>
            <textarea name="description" maxLength={5000} rows={3} defaultValue={data.description ?? ''} className={inputBase} aria-label="Descrição" />
            <span className={hint}>Descrição detalhada do produto ou serviço (opcional).</span>
          </label>
          <label className="group flex cursor-pointer items-start gap-2 rounded-md px-1 py-0.5 text-xs font-medium text-ink transition-colors hover:[background-color:var(--surface-hover)] sm:items-center">
            <input type="checkbox" name="active" value="true" defaultChecked={data.active ?? true} className="mt-0.5 h-4 w-4 shrink-0 rounded border accent-[var(--color-blue)] [border-color:var(--border-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface)] sm:mt-0" aria-label="Item ativo" />
            <span className="leading-5">Item ativo e disponível para novas negociações</span>
          </label>
        </div>
        {!schemaReady && <p className="msg-base mt-2.5 mb-0 msg-warning">Gravação bloqueada até aplicar a migration 202610310006.</p>}
      </section>

      <div className="flex flex-col-reverse gap-2 border-t pt-3 [border-color:var(--border)] sm:flex-row sm:items-center sm:justify-end">
        <Link href="/produtos" className="btn-base btn-secondary btn-md w-full sm:w-auto">Cancelar</Link>
        <button disabled={pending || !schemaReady} className="btn-base btn-primary btn-md w-full sm:w-auto">{pending ? 'Salvando...' : data.id ? 'Salvar alterações' : 'Cadastrar item'}</button>
      </div>
    </form>
  )
}
