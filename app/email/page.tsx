import { PageHeader } from '@/components/ui'
import { GmailWorkspace } from '@/components/gmail-workspace'
import { getGmailContext, getGmailOAuthConfig } from '@/lib/gmail/server'
import { TenantContextError } from '@/lib/tenant/context'

export default async function EmailPage({ searchParams }: { searchParams: Promise<{ gmail?: string }> }) {
  const query = await searchParams
  const configured = getGmailOAuthConfig().configured
  let email: string | null = null
  let lookupState: 'ready' | 'schema-unavailable' | 'lookup-failed' | 'unauthorized' = 'ready'

  try {
    const context = await getGmailContext()
    const result = await context.supabase.from('gmail_connections')
      .select('email')
      .eq('company_id', context.companyId)
      .maybeSingle()

    if (result.error) {
      lookupState = ['42P01', 'PGRST204', 'PGRST205'].includes(result.error.code ?? '')
        ? 'schema-unavailable'
        : 'lookup-failed'
    } else {
      email = result.data?.email ?? null
    }
  } catch (error) {
    const deniedCodes = ['unauthenticated', 'unauthorized', 'membership_missing', 'company_unavailable']
    lookupState = error instanceof TenantContextError && deniedCodes.includes(error.code)
      ? 'unauthorized'
      : 'lookup-failed'
  }

  return <div>
    <PageHeader eyebrow="Relacionamento · E-mail" title="Central de E-mails" subtitle="Gerencie a caixa de entrada e envie mensagens pela conta Google conectada." />
    <GmailWorkspace email={email} configured={configured} lookupState={lookupState} notice={query.gmail ?? ''} />
  </div>
}
