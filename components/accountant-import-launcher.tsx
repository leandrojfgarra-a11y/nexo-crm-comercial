'use client'

import dynamic from 'next/dynamic'
import { useState } from 'react'
import type { AccountantImportWorkspaceProps } from './accountant-import-workspace'

const AccountantImportWorkspace = dynamic(
  () => import('./accountant-import-workspace').then(module => module.AccountantImportWorkspace),
  { loading: () => <p className="msg-base mt-3 msg-info" role="status">Abrindo importador…</p> },
)

export function AccountantImportLauncher(props: AccountantImportWorkspaceProps) {
  const [open, setOpen] = useState(false)

  return <div className="mb-4">
    {!open ? (
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-base btn-primary btn-sm" onClick={() => setOpen(true)}>Importar planilha</button>
        <a href="/api/contadores/modelo" className="btn-base btn-secondary btn-sm">Baixar planilha modelo</a>
      </div>
    ) : (
      <>
        <button type="button" className="btn-base btn-secondary btn-sm mb-3" onClick={() => setOpen(false)}>Fechar importador</button>
        <AccountantImportWorkspace {...props} />
      </>
    )}
  </div>
}
