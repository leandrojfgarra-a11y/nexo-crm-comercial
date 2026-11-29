import Link from 'next/link'
import { notFound } from 'next/navigation'
import { CustomerForm, type CustomerFormValues } from '@/components/customer-form'
import { PageHeader } from '@/components/ui'
import { hasBusinessActivitySchema, hasCompleteAccountantSchema, hasCompleteCustomerSchema, hasCustomerProductSchema, hasCurrentCustomerFinancialSchema } from '@/lib/customer-schema'
import { createAdminClient } from '@/lib/supabase/admin'
import { isUuid } from '@/lib/customer-files'
import { resolveAdministrativeCommercialActor } from '@/lib/tenant/commercial-authorization.server'
import { assertAdministrativeOperation } from '@/lib/tenant/commercial-authorization'
import { hasProductCatalogSchema } from '@/lib/product-catalog'

export default async function EditCustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!isUuid(id)) notFound()
  const supabase = await createAdminClient()
  const { tenant, actor } = await resolveAdministrativeCommercialActor(supabase)
  assertAdministrativeOperation(actor)
  const { companyId } = tenant
  const customerProductSchemaReady = await hasCustomerProductSchema(supabase)
  const [{ data: customer }, schemaReady, businessActivityReady, currentFinancialSchemaReady, { data: sellers }, catalogReady, productsResult, customerProductsResult] = await Promise.all([
    supabase.from('customers').select('*,people(*)').eq('id', id).eq('company_id', companyId).maybeSingle(),
    hasCompleteCustomerSchema(supabase),
    hasBusinessActivitySchema(supabase),
    hasCurrentCustomerFinancialSchema(supabase),
    supabase.from('sellers').select('id,name').eq('company_id', companyId).eq('active', true).order('name'),
    hasProductCatalogSchema(supabase),
    supabase.from('products').select('id,name,internal_code,kind,default_monthly_value,reference_price,active').eq('company_id', companyId).order('name'),
    customerProductSchemaReady
      ? supabase.from('customer_products').select('product_id').eq('company_id', companyId).eq('customer_id', id)
      : Promise.resolve({ data: [], error: null }),
  ])
  if (!customer) notFound()
  const person = (Array.isArray(customer.people) ? customer.people[0] : customer.people) as Record<string, string | boolean | null> | null
  if (!person) notFound()
  const str = (key: string) => typeof person[key] === 'string' ? person[key] as string : null
  const accountantDetailsReady = await hasCompleteAccountantSchema(supabase)
  const { data: accountantRows } = schemaReady ? await supabase.from('accountants').select(accountantDetailsReady ? 'id,kind,name,trade_name,tax_id,contact_name,email,phone,mobile_phone,whatsapp,postal_code,address_line,address_number,address_extra,district,city,state,active' : 'id,name,active,email,phone').eq('company_id', companyId).order('name') : { data: [] }
  const accountants = (accountantRows ?? []) as unknown as import('@/components/customer-form').AccountantOption[]
  const productLinks = (customerProductsResult.data ?? []).map((row: { product_id: string }) => ({ productId: row.product_id }))
  const initial: CustomerFormValues = {
    id: customer.id, status: customer.status, customer_notes: customer.notes, source: customer.source,
    current_monthly_fee: currentFinancialSchemaReady ? customer.current_monthly_fee : null,
    current_billing_day: currentFinancialSchemaReady ? customer.current_billing_day : null,
    seller_id: customer.seller_id, accountant_id: customer.accountant_id,
    kind: str('kind'), name: str('name'), trade_name: str('trade_name'), tax_id: str('tax_id'),
    email: str('email'), phone: str('phone'), mobile_phone: str('mobile_phone'), whatsapp: str('whatsapp'),
    postal_code: str('postal_code'), address_line: str('address_line'), address_number: str('address_number'),
    address_extra: str('address_extra'), district: str('district'), city: str('city'), state: str('state'),
    state_registration: str('state_registration'), municipal_registration: str('municipal_registration'),
    icms_contributor: typeof person.icms_contributor === 'boolean' ? person.icms_contributor : null,
    primary_cnae: str('primary_cnae'), tax_regime: str('tax_regime'), business_activity: str('business_activity'),
    registration_status: str('registration_status'), opened_at: str('opened_at'), person_notes: str('notes'),
  }
  return <>
    <Link href={`/clientes/${id}`} className="mb-5 inline-block text-sm font-semibold text-blue">← Voltar para ficha 360°</Link>
    <PageHeader eyebrow="Relacionamento · Clientes" title="Editar cadastro" subtitle={str('name') ?? 'Atualize os dados do cliente.'} />
    <CustomerForm mode="edit" initial={initial} schemaReady={schemaReady} accountantDetailsReady={accountantDetailsReady} businessActivityReady={businessActivityReady} currentFinancialSchemaReady={currentFinancialSchemaReady} sellers={sellers ?? []} accountants={accountants} products={catalogReady && !productsResult.error ? (productsResult.data ?? []) as {id:string;name:string;internal_code:string|null;kind:string;default_monthly_value:number|null;reference_price:number|null;active:boolean}[] : []} customerProducts={productLinks} productLinksReady={customerProductSchemaReady && catalogReady && !customerProductsResult.error && !productsResult.error} />
  </>
}
