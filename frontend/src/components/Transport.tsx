import { useEffect, useRef } from 'react'
import { formatBarBeat, ticksToSeconds, type Tempo } from '../timeline/time'

interface Props {
  playing: boolean
  loading: boolean
  tempo: Tempo
  startTick: number
  /** 재생 중 현재 위치 (매 프레임 호출) */
  positionTick: () => number
  onToggle: () => void
}

function formatTime(sec: number) {
  const m = Math.floor(sec / 60)
  const s = (sec - m * 60).toFixed(1).padStart(4, '0')
  return `${m}:${s}`
}

/** 재생/정지 버튼과 현재 위치 (마디.박 · 분:초) */
export function Transport({ playing, loading, tempo, startTick, positionTick, onToggle }: Props) {
  const posRef = useRef<HTMLSpanElement>(null)

  // 위치 표시는 매 프레임 바뀌므로 React 렌더 없이 글자만 직접 바꾼다
  useEffect(() => {
    const show = (tick: number) => {
      if (posRef.current)
        posRef.current.textContent = `${formatBarBeat(tick, tempo)} · ${formatTime(ticksToSeconds(tick, tempo.bpm))}`
    }
    if (!playing) {
      show(startTick)
      return
    }
    let frame = 0
    const loop = () => {
      show(positionTick())
      frame = requestAnimationFrame(loop)
    }
    loop()
    return () => cancelAnimationFrame(frame)
  }, [playing, startTick, tempo, positionTick])

  return (
    <div className="transport">
      <button
        className={`play ${playing ? 'playing' : ''}`}
        onClick={onToggle}
        title="재생 / 정지 (Space)"
        aria-label={playing ? '정지' : '재생'}
        // 스페이스바가 '마지막으로 누른 버튼 다시 누르기'로 동작하지 않도록 포커스를 받지 않는다
        onMouseDown={(e) => e.preventDefault()}
      >
        {loading ? '…' : playing ? '■' : '▶'}
      </button>
      <span ref={posRef} className="position" />
    </div>
  )
}
