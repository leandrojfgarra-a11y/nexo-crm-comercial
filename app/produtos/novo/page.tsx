import Link from 'next/link'
import { createAdminClient } from '@/lib/supabase/admin'
import { ProductForm } from '@/components/product-catalog'
import { PageHeader } from '@/components/ui'
import { hasProductCatalogSchema } from '@/lib/product-catalog'
import { resolveAdministrativeCommercialActor } from '@/lib/tenant/commercial-authorization.server'
import { assertAdministrativeOperation } from '@/lib/tenant/commercial-authorization'
import { TenantContextError } from '@/lib/tenant/context'

export default async function NewProductPage() {
  const supabase = await createAdminClient()
  try {
    const { actor } = await resolveAdministrativeCommercialActor(supabase)
    assertAdministrativeOperation(actor)
  } catch (error) {
    if (!(error instanceof TenantContextError)) throw error
    return <p role="alert" className="msg-base msg-danger">{error.message} O cadastro de produtos não foi aberto.</p>
  }
  const schemaReady = await hasProductCatalogSchema(supabase)
  return (
    <div className="ui-compact mx-auto w-full form-container-desktop">
      <div className="mb-2">
        <Link href="/produtos" className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue hover:underline">
          ← Voltar para produtos
        </Link>
      </div>
      <PageHeader
        compact
        eyebrow="Catálogo comercial"
        title="Novo produto ou serviço"
        subtitle="Cadastre um item para utilizar em negociações, propostas e vínculos comerciais."
      />
      {!schemaReady && <p role="alert" className="msg-base mb-3 msg-warning">O catálogo está em modo de leitura. Aplique manualmente a migration 202610310006 antes de gravar os novos campos comerciais.</p>}
      <ProductForm initial={{}} schemaReady={schemaReady} />
    </div>
  )
}
