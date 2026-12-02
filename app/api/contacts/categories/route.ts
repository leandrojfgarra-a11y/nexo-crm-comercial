import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { requireTenantContext } from '@/lib/tenant/context'
export async function GET() {
  try {
    const tenant = await requireTenantContext()
    const supabase = await createClient()
    const { error: initializeError } = await supabase.rpc('ensure_crm_contact_categories')
    if (initializeError) throw initializeError
    const { data, error } = await supabase.from('crm_contact_categories').select('id,name').eq('company_id', tenant.companyId).eq('is_active', true).order('is_system', { ascending: false }).order('name')
    if (error) throw error
    return NextResponse.json({ categories: data ?? [] }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch { return NextResponse.json({ error: 'unauthorized' }, { status: 403, headers: { 'Cache-Control': 'private, no-store' } }) }
}
