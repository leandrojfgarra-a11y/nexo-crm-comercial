'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { startLeadNegotiation } from '@/app/oportunidades/actions'
import { RelationshipActionIcon } from '@/components/relationship-action-icon'
import actionStyles from '@/components/relationship-actions.module.css'

export function LeadNegotiationButton({ leadId }: { leadId: string }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState('')

  function start() {
    setError('')
    startTransition(async () => {
      const result = await startLeadNegotiation(leadId)
      if (!result.ok) {
        setError(result.message)
        return
      }
      router.push('/funil?notice=lead-negotiation-started')
    })
  }

  return <span className="inline-flex flex-col items-start gap-1">
    <button type="button" disabled={pending} aria-busy={pending} onClick={start} title="Cria o cliente com os dados atuais do lead e abre a oportunidade em 1º contato" className={`${actionStyles.relationshipAction} ${actionStyles.negotiateAction}`}>
      <RelationshipActionIcon name="handshake" />
      {pending ? 'Iniciando…' : 'Iniciar negociação'}
    </button>
    {error && <span role="alert" className="max-w-56 whitespace-normal text-xs font-normal text-red-700">{error}</span>}
  </span>
}
