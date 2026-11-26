import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { resolveCommercialModuleActor } from '@/lib/tenant/commercial-authorization.server'
import type { AgendaActor } from '@/lib/agenda-security'

/** Agenda uses the commercial identity resolver; seller access still obeys the DB gate. */
export async function resolveAgendaContext() {
  const supabase = await createClient()
  try {
    const { actor: commercialActor } = await resolveCommercialModuleActor(supabase)
    const actor: AgendaActor = {
      userId: commercialActor.userId,
      companyId: commercialActor.companyId,
      companyRole: commercialActor.role,
    }
    return { supabase, actor }
  } catch {
    redirect('/login?reason=denied')
  }
}
