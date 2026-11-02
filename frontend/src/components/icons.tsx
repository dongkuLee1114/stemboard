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
