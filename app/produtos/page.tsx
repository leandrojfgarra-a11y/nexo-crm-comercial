import Link from 'next/link'
import { PageHeader, table, th, td } from '@/components/ui'
import { ProductCatalog, type ProductCatalogItem } from '@/components/product-catalog'
import { createClient } from '@/lib/supabase/server'
import { hasProductCatalogSchema } from '@/lib/product-catalog'
import { resolveCommercialModuleActor } from '@/lib/tenant/commercial-authorization.server'

export default async function ProductsPage() {
  const supabase = await createClient()
  const { tenant, actor } = await resolveCommercialModuleActor(supabase)
  const schemaReady = await hasProductCatalogSchema(supabase)
  const columns = schemaReady
    ? 'id,name,internal_code,kind,commercial_category,description,default_installation_value,default_monthly_value,reference_price,standard_cost,billing_mode,active,created_at'
    : 'id,name,kind,description,reference_price,active,created_at'
  const sellerCatalog = !actor.isAdministrator
  const result = sellerCatalog
    ? await (supabase as any).from('seller_active_products').select('id,name,kind,internal_code,commercial_category,description,reference_price,default_installation_value,default_monthly_value,billing_mode,active').order('name').limit(2000)
    : await supabase.from('products').select(columns).eq('company_id', tenant.companyId).order('name').limit(2000)
  const { data, error } = result
  const items = (data ?? []) as unknown as ProductCatalogItem[]
  if (sellerCatalog) return <div>
    <PageHeader eyebrow="Catálogo comercial" title="Produtos e serviços" subtitle="Consulte os itens ativos autorizados para sua empresa." />
    {error && <p role="alert" className="msg-base mt-4 msg-danger">Não foi possível carregar o catálogo autorizado.</p>}
    <section className="card-base mt-4 overflow-hidden"><div className="overflow-x-auto"><table className={table}>
      <thead><tr>{['Produto ou serviço','Tipo','Implantação','Mensalidade','Preço avulso'].map(label => <th className={th} key={label}>{label}</th>)}</tr></thead>
      <tbody>{items.map(item => <tr key={item.id} className="border-t [border-color:var(--border)]">
        <td className={td}><span className="font-semibold">{item.name}</span>{item.description && <p className="text-xs text-muted">{item.description}</p>}</td>
        <td className={td}>{item.kind}</td><td className={td}>{item.default_installation_value ?? '—'}</td><td className={td}>{item.default_monthly_value ?? '—'}</td><td className={td}>{item.reference_price ?? '—'}</td>
      </tr>)}{!items.length && <tr><td className={td} colSpan={5}>Nenhum produto ativo disponível.</td></tr>}</tbody>
    </table></div></section>
  </div>
  return (
    <div>
      <PageHeader eyebrow="Catálogo comercial" title="Produtos e serviços" subtitle="Cadastre itens reutilizáveis nas oportunidades, propostas e leads." action="Novo item" href="/produtos/novo" />
      {!schemaReady && <div role="alert" className="msg-base mt-4 msg-warning">O catálogo está em modo de leitura. Aplique manualmente a migration 202610310006 antes de gravar os novos campos comerciais.</div>}
      <ProductCatalog products={items} schemaReady={schemaReady} loadError={error ? `Falha ao consultar o catálogo: ${error.message}` : null} />
    </div>
  )
}
