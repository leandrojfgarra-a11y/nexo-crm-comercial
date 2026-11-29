'use client'

import { useCallback, useEffect, useMemo, useRef, useState, useTransition, type FormEvent } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import styles from '@/app/clientes/customers.module.css'
import { normalizeCustomerSearchInput } from '@/lib/customer-search'
import {
  CustomerFilterDebouncer,
  customerFilterStateKey,
  customerFiltersHref,
  normalizeCustomerFilterUrlTerm,
  type CustomerFilterState,
} from '@/lib/customer-filter-navigation'
import { parseCustomerPageSize } from '@/lib/customer-pagination'

type ProductOption = { code: string; label: string; available: boolean }
type Props = {
  initialSearchTerm: string
  status: CustomerFilterState['status']
  productCode: string
  selectedProductName: string
  productOptions: ProductOption[]
  pageSize: number
}

function readStatus(value: string | null): CustomerFilterState['status'] {
  return value === 'active' || value === 'inactive' ? value : 'all'
}

export function CustomerFilters({ initialSearchTerm, status: initialStatus, productCode: initialProductCode, selectedProductName, productOptions, pageSize: initialPageSize }: Props) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const [searchTerm, setSearchTerm] = useState(initialSearchTerm)
  const [status, setStatus] = useState(initialStatus)
  const [productCode, setProductCode] = useState(initialProductCode)
  const [isPending, startTransition] = useTransition()
  const currentUrlRef = useRef('')
  const initialStateKey = customerFilterStateKey({ searchTerm: initialSearchTerm, status: initialStatus, productCode: initialProductCode, pageSize: initialPageSize })
  const scheduledStateRef = useRef(initialStateKey)
  const observedUrlStateRef = useRef<string | null>(null)
  const navigateRef = useRef<(href: string) => void>(() => undefined)
  navigateRef.current = href => {
    if (href === currentUrlRef.current) return
    startTransition(() => router.replace(href, { scroll: false }))
  }
  const debouncer = useMemo(() => new CustomerFilterDebouncer(href => navigateRef.current(href)), [])
  const state: CustomerFilterState = { searchTerm, status, productCode, pageSize: initialPageSize }
  const stateKey = customerFilterStateKey(state)
  const currentQuery = searchParams.toString()
  currentUrlRef.current = currentQuery ? `/clientes?${currentQuery}` : '/clientes'

  useEffect(() => () => debouncer.cancel(), [debouncer])

  // Keep the controlled input in sync with browser history and filter links,
  // without replacing the input while an in-flight search updates the URL.
  useEffect(() => {
    const urlParams = new URLSearchParams(currentQuery)
    const urlState: CustomerFilterState = {
      searchTerm: normalizeCustomerFilterUrlTerm(urlParams.get('q') ?? ''),
      status: readStatus(urlParams.get('status')),
      productCode: urlParams.get('product') ?? '',
      pageSize: parseCustomerPageSize(urlParams.get('page_size') ?? undefined),
    }
    const urlStateKey = customerFilterStateKey(urlState)
    const href = customerFiltersHref(urlState)
    if (debouncer.acknowledge(href)) {
      if (urlStateKey !== customerFilterStateKey({ searchTerm, status, productCode, pageSize: initialPageSize })) {
        debouncer.schedule(customerFiltersHref({ searchTerm, status, productCode, pageSize: initialPageSize }))
      } else {
        scheduledStateRef.current = urlStateKey
      }
      observedUrlStateRef.current = urlStateKey
      return
    }
    if (observedUrlStateRef.current === null) {
      observedUrlStateRef.current = urlStateKey
      scheduledStateRef.current = urlStateKey
    } else if (urlStateKey !== observedUrlStateRef.current) {
      debouncer.reset()
      observedUrlStateRef.current = urlStateKey
      scheduledStateRef.current = urlStateKey
      setSearchTerm(urlState.searchTerm)
      setStatus(urlState.status)
      setProductCode(urlState.productCode)
    }
  }, [currentQuery, debouncer, initialPageSize, productCode, searchTerm, status])

  useEffect(() => {
    if (stateKey === scheduledStateRef.current) return
    scheduledStateRef.current = stateKey
    const href = customerFiltersHref(state)
    // Clearing the text restores the list immediately while retaining the
    // status/product filters. Other edits use the shared 350 ms debounce.
    if (!normalizeCustomerSearchInput(searchTerm)) debouncer.flush(href)
    else debouncer.schedule(href)
  }, [debouncer, initialPageSize, productCode, searchTerm, stateKey, status])

  const submitImmediately = useCallback((event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const currentState = { searchTerm, status, productCode, pageSize: initialPageSize }
    scheduledStateRef.current = customerFilterStateKey(currentState)
    debouncer.flush(customerFiltersHref(currentState))
  }, [debouncer, initialPageSize, productCode, searchTerm, status])

  const clearAll = useCallback(() => {
    const cleared: CustomerFilterState = { searchTerm: '', status: 'all', productCode: '', pageSize: initialPageSize }
    setSearchTerm('')
    setStatus('all')
    setProductCode('')
    scheduledStateRef.current = customerFilterStateKey(cleared)
    debouncer.flush(customerFiltersHref(cleared))
  }, [debouncer, initialPageSize])

  return (
    <form method="get" className={styles.customerFilters} onSubmit={submitImmediately}>
      <div className={styles.customerFilterGrid}>
        <label className={`${styles.customerFilterField} ${styles.customerSearchField}`}>
          Nome, CPF/CNPJ, telefone ou WhatsApp
          <input
            type="search"
            name="q"
            value={searchTerm}
            onChange={event => setSearchTerm(event.target.value)}
            placeholder="Pesquisar cliente..."
            className={styles.customerFilterControl}
            autoComplete="off"
          />
        </label>
        <label className={styles.customerFilterField}>
          Situação
          <select name="status" value={status} onChange={event => setStatus(readStatus(event.target.value))} className={styles.customerFilterControl}>
            <option value="all">Todos</option>
            <option value="active">Ativos</option>
            <option value="inactive">Inativos</option>
          </select>
        </label>
        <label className={`${styles.customerFilterField} ${styles.customerProductField}`}>
          Produto contratado
          <select name="product" value={productCode} onChange={event => setProductCode(event.target.value)} title={selectedProductName || 'Todos os produtos'} className={styles.customerFilterControl}>
            <option value="">Todos os produtos</option>
            {productOptions.map(option => <option key={option.code} value={option.code} disabled={!option.available}>{option.label}{option.available ? '' : ' (indisponível)'}</option>)}
            {productCode && !productOptions.some(option => option.code === productCode) && <option value={productCode} disabled>Produto indisponível</option>}
          </select>
          {selectedProductName && <span className={styles.customerProductSelection} title={selectedProductName}>Selecionado: {selectedProductName}</span>}
        </label>
        <div className={styles.customerFilterActions}>
          <button type="submit" className={`${styles.customerFilterButton} ${styles.customerSearchButton} btn-base btn-primary btn-sm`}>
            <svg aria-hidden="true" viewBox="0 0 20 20" fill="none"><circle cx="8.75" cy="8.75" r="5.75" stroke="currentColor" strokeWidth="1.7"/><path d="m13 13 4 4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"/></svg>
            Pesquisar
            <span aria-hidden="true" className={styles.customerSearchProgress} data-pending={isPending ? 'true' : 'false'} />
          </button>
          <button type="button" onClick={clearAll} className={`${styles.customerFilterButton} ${styles.customerClearButton} btn-base btn-secondary btn-sm`}>Limpar filtros</button>
        </div>
      </div>
      <span role="status" aria-live="polite" className={styles.customerFilterStatus}>{isPending ? 'Atualizando resultados' : ''}</span>
    </form>
  )
}
