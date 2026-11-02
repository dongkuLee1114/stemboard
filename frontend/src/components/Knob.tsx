import { useEffect, useRef } from 'react'
import { formatParam, fromPosition, nudge, toPosition, type ParamSpec } from '../audio/effectSpecs'

interface Props {
  spec: ParamSpec
  value: number
  disabled?: boolean
  /** 상단바용: 작은 노브 + 오른쪽에 이름·값 */
  compact?: boolean
  onChange: (value: number) => void
}

/** 노브가 도는 범위: 7시(-135°) ~ 5시(+135°) */
const SWEEP = 270
const SIZE = 36
const R = 14

/** 위로 이만큼(px) 끌면 끝에서 끝까지. Shift를 누르면 4배 세밀하게 */
const DRAG_RANGE = 160

function polar(deg: number) {
  const rad = ((deg - 90) * Math.PI) / 180
  return [SIZE / 2 + R * Math.cos(rad), SIZE / 2 + R * Math.sin(rad)]
}

function arc(fromDeg: number, toDeg: number) {
  if (Math.abs(toDeg - fromDeg) < 0.01) return ''
  const [a, b] = [Math.min(fromDeg, toDeg), Math.max(fromDeg, toDeg)]
  const [x1, y1] = polar(a)
  const [x2, y2] = polar(b)
  return `M ${x1} ${y1} A ${R} ${R} 0 ${b - a > 180 ? 1 : 0} 1 ${x2} ${y2}`
}

/**
 * FL처럼 위아래로 끌어서 돌리는 노브.
 * 드래그(Shift: 세밀하게) · 휠 · 방향키 · 더블클릭(기본값)
 */
export function Knob({ spec, value, disabled = false, compact = false, onChange }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const drag = useRef<{ y: number; pos: number } | null>(null)
  const latest = useRef({ spec, value, disabled, onChange })
  useEffect(() => {
    latest.current = { spec, value, disabled, onChange }
  })

  const pos = toPosition(spec, value)
  const angle = -SWEEP / 2 + pos * SWEEP
  const origin = spec.bipolar ? 0 : -SWEEP / 2
  const [px, py] = polar(angle)

  function set(position: number) {
    const next = fromPosition(spec, position)
    if (next !== value) onChange(next)
  }

  // 휠로 돌리는 동안 패널이 스크롤되지 않게 (React의 onWheel로는 막을 수 없다)
  useEffect(() => {
    const el = ref.current!
    const onWheel = (e: WheelEvent) => {
      const { spec, value, disabled, onChange } = latest.current
      if (disabled) return
      e.preventDefault()
      const step = (e.shiftKey ? 0.005 : 0.02) * -Math.sign(e.deltaY || e.deltaX)
      const next = nudge(spec, value, step)
      if (next !== value) onChange(next)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  const text = formatParam(spec, value)
  return (
    <div
      ref={ref}
      className={`knob ${disabled ? 'disabled' : ''} ${compact ? 'compact' : ''}`}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={spec.label}
      aria-valuemin={spec.min}
      aria-valuemax={spec.max}
      aria-valuenow={value}
      aria-valuetext={text}
      aria-disabled={disabled}
      title={`${spec.label} ${text}\n위아래로 끌기 (Shift: 세밀하게) · 더블클릭: 기본값`}
      onPointerDown={(e) => {
        if (disabled || e.button !== 0) return
        e.preventDefault()
        e.currentTarget.setPointerCapture(e.pointerId)
        e.currentTarget.focus()
        drag.current = { y: e.clientY, pos }
      }}
      onPointerMove={(e) => {
        if (!drag.current) return
        const range = DRAG_RANGE * (e.shiftKey ? 4 : 1)
        // Shift를 중간에 눌러도 튀지 않게 기준점을 계속 옮긴다
        const next = drag.current.pos + (drag.current.y - e.clientY) / range
        drag.current = { y: e.clientY, pos: Math.min(1, Math.max(0, next)) }
        set(drag.current.pos)
      }}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
      onDoubleClick={() => !disabled && value !== spec.default && onChange(spec.default)}
      onKeyDown={(e) => {
        if (disabled) return
        const step = e.shiftKey ? 0.1 : 0.01
        const moves: Record<string, () => number> = {
          ArrowUp: () => nudge(spec, value, step),
          ArrowRight: () => nudge(spec, value, step),
          ArrowDown: () => nudge(spec, value, -step),
          ArrowLeft: () => nudge(spec, value, -step),
          Home: () => spec.min,
          End: () => spec.max,
        }
        if (!(e.key in moves)) return
        e.preventDefault()
        e.stopPropagation() // 플레이리스트 단축키로 가지 않게
        const next = moves[e.key]()
        if (next !== value) onChange(next)
      }}
    >
      <svg width={compact ? 28 : SIZE} height={compact ? 28 : SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true">
        <path className="knob-track" d={arc(-SWEEP / 2, SWEEP / 2)} />
        <path className="knob-value" d={arc(origin, angle)} />
        <circle className="knob-cap" cx={SIZE / 2} cy={SIZE / 2} r={R - 4} />
        <line className="knob-pointer" x1={SIZE / 2} y1={SIZE / 2} x2={px * 0.62 + (SIZE / 2) * 0.38} y2={py * 0.62 + (SIZE / 2) * 0.38} />
      </svg>
      <span className="knob-text">
        <span className="knob-label">{spec.label}</span>
        <span className="knob-value-text">{text}</span>
      </span>
    </div>
  )
}
