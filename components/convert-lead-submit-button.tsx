'use client'

import { useFormStatus } from 'react-dom'
import { RelationshipActionIcon } from '@/components/relationship-action-icon'
import actionStyles from '@/components/relationship-actions.module.css'

export function ConvertLeadSubmitButton() {
  const { pending } = useFormStatus()

  return (
    <button type="submit" disabled={pending} aria-busy={pending} className={`${actionStyles.relationshipAction} ${actionStyles.addCustomerAction}`}>
      <RelationshipActionIcon name="userAdd" />
      <span>{pending ? 'Cadastrando…' : 'Cadastrar cliente'}</span>
    </button>
  )
}
