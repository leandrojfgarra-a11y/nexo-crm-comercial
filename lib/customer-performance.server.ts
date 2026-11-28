import 'server-only'

import { randomUUID } from 'node:crypto'

type Measurement = { name: string; durationMs: number; rowCount?: number }

/** Opt-in, PII-free timing for local diagnosis of Customers routes only. */
export function createCustomerPerformanceTrace(route: 'list' | 'detail') {
  const startedAt = performance.now()
  const measurements: Measurement[] = []
  const enabled = process.env.CRM_CUSTOMER_PERF === '1'
  const requestId = enabled ? randomUUID() : undefined

  const record = (name: string, durationMs: number, rowCount?: number) => {
    if (!enabled) return
    measurements.push({ name, durationMs: Math.round(durationMs * 100) / 100, ...(rowCount === undefined ? {} : { rowCount }) })
  }

  const measure = async <T>(name: string, operation: () => PromiseLike<T>, rowCount?: (result: T) => number | undefined) => {
    const started = performance.now()
    try {
      const result = await operation()
      record(name, performance.now() - started, rowCount?.(result))
      return result
    } catch (error) {
      record(name, performance.now() - started)
      throw error
    }
  }

  const finish = (rowCount?: number) => {
    if (!enabled) return
    console.info('[customer-performance]', JSON.stringify({
      requestId,
      route,
      durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
      ...(rowCount === undefined ? {} : { rowCount }),
      measurements,
    }))
  }

  return { enabled, record, measure, finish }
}
