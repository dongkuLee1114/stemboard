export function LockIcon({ className = 'lock-icon' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 12 12" aria-hidden="true">
      <path d="M3.5 5V3.75a2.5 2.5 0 0 1 5 0V5" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <rect x="2" y="5" width="8" height="6" rx="1.2" fill="currentColor" />
    </svg>
  )
}

export function TrashIcon() {
  return (
    <svg className="trash-icon" viewBox="0 0 12 12" aria-hidden="true">
      <path d="M2 3h8M4.5 3V1.8h3V3M3 3l.5 7.2h5L9 3" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
    </svg>
  )
}

/** 되돌리기 화살표 (redo면 좌우 반전) */
export function UndoIcon({ redo = false }: { redo?: boolean }) {
  return (
    <svg className="undo-icon" viewBox="0 0 14 14" aria-hidden="true" style={redo ? { transform: 'scaleX(-1)' } : undefined}>
      <path d="M4.5 3 1.8 5.7l2.7 2.7" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M2.2 5.7h6.3a3.3 3.3 0 0 1 0 6.6H6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}
