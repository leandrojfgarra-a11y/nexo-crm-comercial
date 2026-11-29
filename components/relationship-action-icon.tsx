import type { ReactNode } from 'react'
import styles from '@/components/relationship-actions.module.css'

export type RelationshipActionIconName = 'view' | 'edit' | 'message' | 'handshake' | 'userAdd'

const paths: Record<RelationshipActionIconName, ReactNode> = {
  view: <><path d="M2.5 12s3.2-6 9.5-6 9.5 6 9.5 6-3.2 6-9.5 6-9.5-6-9.5-6Z"/><circle cx="12" cy="12" r="2.5"/></>,
  edit: <><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L8 18l-4 1 1-4Z"/></>,
  message: <><path d="M21 11.5a8.4 8.4 0 0 1-12.4 7.4L4 20l1.1-3.4A8.5 8.5 0 1 1 21 11.5Z"/><path d="M8.5 11.5h.01M12 11.5h.01M15.5 11.5h.01"/></>,
  handshake: <><path d="m8 12 2.5 2.5a2 2 0 0 0 2.8 0l3.2-3.2"/><path d="m3 10 4-4 4 1 2-1 4 1 4 4-3 3-2-2"/><path d="m3 10 4 4M21 10l-3 3"/></>,
  userAdd: <><circle cx="9" cy="8" r="3.5"/><path d="M3 20a6 6 0 0 1 12 0"/><path d="M19 8v6M16 11h6"/></>,
}

export function RelationshipActionIcon({ name }: { name: RelationshipActionIconName }) {
  return <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={styles.icon}>{paths[name]}</svg>
}
