import { useRef, useState } from 'react'

interface Props {
  value: number
  onCommit: (bpm: number) => void
}

export const MIN_BPM = 20
export const MAX_BPM = 999

/**
 * BPM 입력칸. 타이핑하는 동안은 저장하지 않고, Enter나 칸을 벗어날 때 한 번 저장한다.
 * Esc는 입력 취소. 범위를 벗어난 값은 원래 값으로 되돌린다.
 */
export function BpmInput({ value, onCommit }: Props) {
  const [draft, setDraft] = useState(String(value))
  const cancelled = useRef(false)

  function commit() {
    if (cancelled.current) {
      cancelled.current = false
      setDraft(String(value))
      return
    }
    const n = Number(draft)
    if (draft.trim() === '' || !Number.isFinite(n) || n < MIN_BPM || n > MAX_BPM) {
      setDraft(String(value))
      return
    }
    const rounded = Math.round(n * 100) / 100 // 소수 둘째 자리까지 (128.25 같은 값)
    setDraft(String(rounded))
    if (rounded !== value) onCommit(rounded)
  }

  return (
    <label className="bpm">
      <input
        type="number"
        min={MIN_BPM}
        max={MAX_BPM}
        step={0.01}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') {
            cancelled.current = true
            e.currentTarget.blur()
          }
        }}
        aria-label="BPM"
      />
      BPM
    </label>
  )
}
