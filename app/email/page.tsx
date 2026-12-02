import { createHash } from 'node:crypto'
import { GmailWorkspace } from '@/components/gmail-workspace'
import { getGmailContext, getGmailOAuthConfig } from '@/lib/gmail/server'
import { TenantContextError } from '@/lib/tenant/context'

export default async function EmailPage({ searchParams }: { searchParams: Promise<{ gmail?: string; people?: string; to?: string; compose?: string }> }) {
  const query = await searchParams
  const configured = getGmailOAuthConfig().configured
  let email: string | null = null
  let cacheIdentity = ''
  let lookupState: 'ready' | 'schema-unavailable' | 'lookup-failed' | 'unauthorized' = 'ready'

  try {
    const context = await getGmailContext()
    const result = await context.supabase.from('gmail_connections')
      .select('id,email')
      .eq('company_id', context.companyId)
      .maybeSingle()

    if (result.error) {
      lookupState = ['42P01', 'PGRST204', 'PGRST205'].includes(result.error.code ?? '')
        ? 'schema-unavailable'
        : 'lookup-failed'
    } else {
      email = result.data?.email ?? null
      if (result.data?.id && email) cacheIdentity = createHash('sha256').update(`${context.user.id}:${context.companyId}:${result.data.id}:${email}`).digest('hex')
    }
  } catch (error) {
    const deniedCodes = ['unauthenticated', 'unauthorized', 'membership_missing', 'company_unavailable']
    lookupState = error instanceof TenantContextError && deniedCodes.includes(error.code)
      ? 'unauthorized'
      : 'lookup-failed'
  }

  const initialRecipient = query.compose === '1' && typeof query.to === 'string' && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(query.to) ? query.to.slice(0, 254) : ''
  return <GmailWorkspace email={email} cacheIdentity={cacheIdentity} configured={configured} lookupState={lookupState} initialRecipient={initialRecipient} notice={query.people ? `people:${query.people}` : query.gmail ?? ''} />
}
