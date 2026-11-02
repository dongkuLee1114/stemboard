import { useEffect, useRef, useState } from 'react'
import type { MeterReading } from '../audio/engine'
import { MASTER_GAIN } from '../audio/effectSpecs'
import { Knob } from './Knob'

interface Props {
  valueDb: number
  onChange: (db: number) => void
  /** 매 프레임 마스터 피크를 읽는다 (오디오가 아직 없으면 null) */
  readMeter: () => MeterReading | null
}

/** 미터가 보여주는 범위 (dBFS) */
const METER_MIN_DB = -48
const METER_MAX_DB = 3
/** 피크가 내려오는 속도 (dB/초) */
const FALL_DB_PER_SEC = 24

const toDb = (x: number) => (x > 0 ? 20 * Math.log10(x) : -Infinity)
const position = (db: number) => Math.min(1, Math.max(0, (db - METER_MIN_DB) / (METER_MAX_DB - METER_MIN_DB)))

/** 상단바 오른쪽: 마스터 볼륨 노브 + 좌우 피크 미터 + 클립 표시 */
export function MasterControl({ valueDb, onChange, readMeter }: Props) {
  const meterRef = useRef<HTMLDivElement>(null)
  const [clipped, setClipped] = useState(false)
  const latest = useRef(readMeter)
  useEffect(() => {
    latest.current = readMeter
  })

  useEffect(() => {
    let frame = 0
    let last = performance.now()
    const shown = [-Infinity, -Infinity]
    const bars = meterRef.current!.querySelectorAll<HTMLDivElement>('.meter-bar')
    const tick = (now: number) => {
      const dt = (now - last) / 1000
      last = now
      const reading = latest.current()
      const peaks = reading?.peaks ?? [0, 0]
      peaks.forEach((peak, ch) => {
        if (peak >= 1) setClipped(true) // 0 dBFS 이상 = 소리가 깨짐 (클릭해서 끌 때까지 켜 둔다)
        // 올라갈 땐 바로, 내려올 땐 천천히 (눈으로 따라갈 수 있게)
        shown[ch] = Math.max(toDb(peak), shown[ch] - FALL_DB_PER_SEC * dt)
        const bar = bars[ch]
        if (bar) bar.style.transform = `scaleX(${position(shown[ch])})`
      })
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [])

  return (
    <div className="master">
      <Knob spec={MASTER_GAIN} value={valueDb} compact onChange={onChange} />
      <div ref={meterRef} className="master-meter" title="마스터 피크 미터 (-48 ~ +3 dBFS)" aria-hidden="true">
        {[0, 1].map((ch) => (
          <div key={ch} className="meter-track">
            <div className="meter-bar" />
          </div>
        ))}
        <span className="meter-zero" style={{ left: `${position(0) * 100}%` }} />
      </div>
      <button
        className={`clip-led ${clipped ? 'on' : ''}`}
        onClick={() => setClipped(false)}
        onMouseDown={(e) => e.preventDefault()}
        title={clipped ? '클리핑이 있었어요 (0 dBFS 넘음). 클릭해서 지우기' : '클리핑 없음'}
        aria-label={clipped ? '클리핑 있었음' : '클리핑 없음'}
      >
        CLIP
      </button>
    </div>
  )
}
