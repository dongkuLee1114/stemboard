import { useEffect, useRef, useState } from 'react'
import type { EqBand } from '../api'
import { bandToBiquad } from '../audio/dsp'
import { isSilent, SPECTRUM_FFT_SIZE, spectrumColumns, spectrumY } from '../audio/spectrum'
import {
  EQ_BAND_COLORS as BAND_COLORS,
  EQ_FREQ,
  EQ_GAIN,
  EQ_Q,
  nudge,
  quantize,
  usesGain,
  usesQ,
} from '../audio/effectSpecs'

const WIDTH = 420
const HEIGHT = 140
const MIN_HZ = EQ_FREQ.min
const MAX_HZ = EQ_FREQ.max
/** 화면 위아래 끝의 dB (밴드 게인 한계 ±18보다 조금 넉넉하게) */
const RANGE_DB = 20
const SAMPLE_RATE = 48000
const POINTS = 240
const NODE_R = 7
const HIT_R = 11

const FREQS = Float32Array.from({ length: POINTS }, (_, i) => MIN_HZ * (MAX_HZ / MIN_HZ) ** (i / (POINTS - 1)))

const xOf = (hz: number) => (Math.log(hz / MIN_HZ) / Math.log(MAX_HZ / MIN_HZ)) * WIDTH
const hzOf = (x: number) => MIN_HZ * (MAX_HZ / MIN_HZ) ** (x / WIDTH)
const yOf = (db: number) => HEIGHT / 2 - (Math.max(-RANGE_DB, Math.min(RANGE_DB, db)) / RANGE_DB) * (HEIGHT / 2)
const dbOf = (y: number) => ((HEIGHT / 2 - y) / (HEIGHT / 2)) * RANGE_DB

/**
 * 곡선 계산용 필터. 실제 재생과 같은 브라우저 필터로 계산해서 화면과 소리가 정확히 같다.
 * 소리를 내지 않는 오프라인 오디오 시계라서 사용자 조작 전에도 만들 수 있다.
 */
let filter: BiquadFilterNode | null = null
function bandResponseDb(band: EqBand): Float32Array {
  filter ??= new OfflineAudioContext(1, 128, SAMPLE_RATE).createBiquadFilter()
  const spec = bandToBiquad(band, SAMPLE_RATE)
  filter.type = spec.type
  filter.frequency.value = spec.frequency
  filter.Q.value = spec.Q
  filter.gain.value = spec.gain
  const mag = new Float32Array(POINTS)
  const phase = new Float32Array(POINTS)
  filter.getFrequencyResponse(FREQS, mag, phase)
  return mag.map((m) => 20 * Math.log10(Math.max(m, 1e-6)))
}

/** 밴드 점의 위치: 가로는 주파수, 세로는 게인 (게인이 없는 컷·노치는 0 dB 줄 위) */
function nodePos(band: EqBand) {
  return { x: xOf(band.freq_hz), y: yOf(usesGain(band.type) ? band.gain_db : 0) }
}

/** 스펙트럼 칸 (2px마다 하나) */
const COLUMNS = WIDTH / 2
const COLUMN_EDGES = Float64Array.from({ length: COLUMNS + 1 }, (_, i) => hzOf((i / COLUMNS) * WIDTH))

/** EQ 전·후 스펙트럼을 채워 주는 함수 (샘플레이트, 지금 소리에 안 걸려 있으면 null) */
export type SpectrumSource = (pre: Float32Array<ArrayBuffer>, post: Float32Array<ArrayBuffer>) => number | null

interface Props {
  bands: EqBand[]
  selected: number
  disabled: boolean
  /** 꺼진 이펙트·Free 플랜: 회색으로 */
  dim: boolean
  onSelect: (index: number) => void
  onChange: (index: number, patch: Partial<EqBand>) => void
  /** 있으면 그래프 뒤에 실시간 스펙트럼을 그린다 */
  spectrum?: SpectrumSource
}

/**
 * EQ 그래프 (가로: 20 Hz ~ 20 kHz 로그, 세로: ±20 dB).
 * 점 끌기: 주파수·게인 · 휠: Q · 더블클릭: 게인 0 · 우클릭: 밴드 켜기/끄기
 */
export function EqGraph({ bands, selected, disabled, dim, onSelect, onChange, spectrum }: Props) {
  const ref = useRef<HTMLCanvasElement>(null)
  const specRef = useRef<HTMLCanvasElement>(null)
  const [hover, setHover] = useState<number | null>(null)
  const drag = useRef<{ index: number; dx: number; dy: number } | null>(null)
  const latest = useRef({ bands, selected, hover, disabled, onChange })
  useEffect(() => {
    latest.current = { bands, selected, hover, disabled, onChange }
  })

  // ---------- 실시간 스펙트럼 (뒤쪽 캔버스, 매 프레임) ----------
  // 함수는 매번 새로 오므로 ref로 들고, 켜고 끌 때만 루프를 다시 시작한다
  const spectrumRef = useRef(spectrum)
  useEffect(() => {
    spectrumRef.current = spectrum
  })
  const spectrumOn = spectrum !== undefined
  useEffect(() => {
    const canvas = specRef.current
    if (!canvas) return
    const dpr = window.devicePixelRatio || 1
    canvas.width = WIDTH * dpr
    canvas.height = HEIGHT * dpr
    const g = canvas.getContext('2d')!
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.clearRect(0, 0, WIDTH, HEIGHT)
    if (!spectrumOn) return

    const pre = new Float32Array(SPECTRUM_FFT_SIZE / 2)
    const post = new Float32Array(SPECTRUM_FFT_SIZE / 2)
    const preCols = new Float32Array(COLUMNS)
    const postCols = new Float32Array(COLUMNS)
    let frame = 0
    let blank = true

    const path = (cols: Float32Array) => {
      g.beginPath()
      for (let c = 0; c < COLUMNS; c++) {
        const x = ((c + 0.5) / COLUMNS) * WIDTH
        const y = spectrumY(cols[c]) * HEIGHT
        if (c === 0) g.moveTo(0, y)
        g.lineTo(x, y)
      }
      g.lineTo(WIDTH, spectrumY(cols[COLUMNS - 1]) * HEIGHT)
    }

    const draw = () => {
      frame = requestAnimationFrame(draw)
      const sr = spectrumRef.current?.(pre, post) ?? null
      if (sr !== null) {
        spectrumColumns(pre, sr, COLUMN_EDGES, preCols)
        spectrumColumns(post, sr, COLUMN_EDGES, postCols)
      }
      if (sr === null || (isSilent(preCols) && isSilent(postCols))) {
        if (!blank) g.clearRect(0, 0, WIDTH, HEIGHT)
        blank = true
        return
      }
      blank = false
      g.clearRect(0, 0, WIDTH, HEIGHT)
      // EQ 뒤 소리: 채운 모양
      path(postCols)
      g.lineTo(WIDTH, HEIGHT)
      g.lineTo(0, HEIGHT)
      g.closePath()
      g.fillStyle = 'rgba(110, 160, 255, 0.16)'
      g.fill()
      path(postCols)
      g.strokeStyle = 'rgba(140, 180, 255, 0.55)'
      g.lineWidth = 1
      g.stroke()
      // EQ 전 소리: 옅은 선 (EQ로 무엇이 바뀌었는지 비교)
      path(preCols)
      g.strokeStyle = 'rgba(230, 232, 240, 0.22)'
      g.lineWidth = 1
      g.stroke()
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [spectrumOn])

  // ---------- 그리기 ----------
  useEffect(() => {
    const canvas = ref.current!
    const dpr = window.devicePixelRatio || 1
    canvas.width = WIDTH * dpr
    canvas.height = HEIGHT * dpr
    const g = canvas.getContext('2d')!
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.clearRect(0, 0, WIDTH, HEIGHT)

    // 눈금
    g.font = '9px ui-monospace, Consolas, monospace'
    g.textBaseline = 'bottom'
    g.lineWidth = 1
    for (const [hz, label] of [
      [50, '50'],
      [100, '100'],
      [200, '200'],
      [500, '500'],
      [1000, '1k'],
      [2000, '2k'],
      [5000, '5k'],
      [10000, '10k'],
    ] as const) {
      const x = Math.round(xOf(hz)) + 0.5
      g.strokeStyle = hz === 100 || hz === 1000 || hz === 10000 ? '#30323d' : '#24262e'
      g.beginPath()
      g.moveTo(x, 0)
      g.lineTo(x, HEIGHT)
      g.stroke()
      g.fillStyle = '#555a68'
      g.fillText(label, x + 2, HEIGHT - 1)
    }
    g.textBaseline = 'middle'
    for (const db of [-12, -6, 6, 12]) {
      const y = Math.round(yOf(db)) + 0.5
      g.strokeStyle = '#24262e'
      g.beginPath()
      g.moveTo(0, y)
      g.lineTo(WIDTH, y)
      g.stroke()
      if (Math.abs(db) === 12) {
        g.fillStyle = '#555a68'
        g.fillText(`${db > 0 ? '+' : ''}${db}`, 3, y)
      }
    }
    g.strokeStyle = '#3d404d'
    g.beginPath()
    g.moveTo(0, Math.round(yOf(0)) + 0.5)
    g.lineTo(WIDTH, Math.round(yOf(0)) + 0.5)
    g.stroke()

    let responses: Float32Array[]
    try {
      responses = bands.map(bandResponseDb)
    } catch {
      return // Web Audio가 없는 환경
    }

    const curve = (db: Float32Array) => {
      g.beginPath()
      for (let i = 0; i < POINTS; i++) {
        const x = (i / (POINTS - 1)) * WIDTH
        if (i === 0) g.moveTo(x, yOf(db[i]))
        else g.lineTo(x, yOf(db[i]))
      }
    }

    // 고른 밴드 하나의 모양 (옅게)
    const sel = bands[selected]
    if (sel?.on && !dim) {
      curve(responses[selected])
      g.strokeStyle = BAND_COLORS[selected] + '99'
      g.lineWidth = 1
      g.stroke()
    }

    // 전체 모양
    const total = new Float32Array(POINTS)
    for (const r of responses) for (let i = 0; i < POINTS; i++) total[i] += r[i]
    curve(total)
    g.strokeStyle = dim ? '#6b6e7c' : '#f0a63c'
    g.lineWidth = 1.8
    g.stroke()
    g.lineTo(WIDTH, yOf(0))
    g.lineTo(0, yOf(0))
    g.closePath()
    g.fillStyle = dim ? 'rgba(107, 110, 124, 0.1)' : 'rgba(240, 166, 60, 0.12)'
    g.fill()

    // 밴드 점 (고른 것을 맨 위에)
    const order = bands.map((_, i) => i).sort((a, b) => Number(a === selected) - Number(b === selected))
    g.textAlign = 'center'
    g.font = '600 9px system-ui, sans-serif'
    for (const i of order) {
      const band = bands[i]
      const { x, y } = nodePos(band)
      const color = dim ? '#6b6e7c' : BAND_COLORS[i]
      g.beginPath()
      g.arc(x, y, NODE_R, 0, Math.PI * 2)
      if (band.on) {
        g.fillStyle = color
        g.fill()
      } else {
        g.fillStyle = '#1a1b21'
        g.fill()
        g.strokeStyle = color
        g.lineWidth = 1.2
        g.stroke()
      }
      if (i === selected || i === hover) {
        g.beginPath()
        g.arc(x, y, NODE_R + 2.5, 0, Math.PI * 2)
        g.strokeStyle = i === selected ? '#eceef4' : '#9a9caa'
        g.lineWidth = 1.2
        g.stroke()
      }
      g.fillStyle = band.on ? '#15161b' : color
      g.fillText(String(i + 1), x, y + 0.5)
    }
  }, [bands, selected, hover, dim])

  // ---------- 조작 ----------

  function pointerAt(e: { clientX: number; clientY: number }) {
    const rect = ref.current!.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }

  /** 가장 가까운 밴드 점 (고른 밴드를 우선) */
  function nodeAt(x: number, y: number): number | null {
    let best: number | null = null
    let bestDist = HIT_R
    bands.forEach((band, i) => {
      const p = nodePos(band)
      const dist = Math.hypot(p.x - x, p.y - y) - (i === selected ? 2 : 0)
      if (dist <= bestDist) {
        best = i
        bestDist = dist
      }
    })
    return best
  }

  // 휠: Q (React의 onWheel로는 페이지 스크롤을 막을 수 없다)
  useEffect(() => {
    const canvas = ref.current!
    const onWheel = (e: WheelEvent) => {
      const { bands, selected, hover, disabled, onChange } = latest.current
      const index = hover ?? selected
      const band = bands[index]
      if (disabled || !band || !usesQ(band.type)) return
      e.preventDefault()
      const step = (e.shiftKey ? 0.01 : 0.04) * -Math.sign(e.deltaY || e.deltaX)
      const q = nudge(EQ_Q, band.q, step)
      if (q !== band.q) onChange(index, { q })
    }
    canvas.addEventListener('wheel', onWheel, { passive: false })
    return () => canvas.removeEventListener('wheel', onWheel)
  }, [])

  return (
    <div className="eq-graph-wrap" style={{ width: WIDTH, height: HEIGHT }}>
      <canvas ref={specRef} className="eq-spectrum" style={{ width: WIDTH, height: HEIGHT }} aria-hidden />
      <canvas
        ref={ref}
        className={`eq-graph ${disabled ? 'disabled' : ''}`}
        style={{ width: WIDTH, height: HEIGHT, cursor: disabled ? 'not-allowed' : hover !== null ? 'grab' : 'default' }}
        title={disabled ? undefined : '점 끌기: 주파수·게인 · 휠: Q · 더블클릭: 게인 0 · 우클릭: 밴드 켜기/끄기'}
        onPointerDown={(e) => {
          if (disabled || e.button !== 0) return
          const { x, y } = pointerAt(e)
          const index = nodeAt(x, y)
          if (index === null) return
          e.preventDefault()
          e.currentTarget.setPointerCapture(e.pointerId)
          onSelect(index)
          const p = nodePos(bands[index])
          drag.current = { index, dx: p.x - x, dy: p.y - y }
          if (!bands[index].on) onChange(index, { on: true }) // 꺼진 밴드를 끌면 켠다
        }}
        onPointerMove={(e) => {
          const { x, y } = pointerAt(e)
          const d = drag.current
          if (!d) {
            if (!disabled) setHover(nodeAt(x, y))
            return
          }
          const band = bands[d.index]
          const patch: Partial<EqBand> = {
            freq_hz: quantize(EQ_FREQ, hzOf(Math.min(WIDTH, Math.max(0, x + d.dx)))),
          }
          if (usesGain(band.type)) patch.gain_db = quantize(EQ_GAIN, dbOf(y + d.dy))
          if (patch.freq_hz !== band.freq_hz || (patch.gain_db ?? band.gain_db) !== band.gain_db)
            onChange(d.index, patch)
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        onPointerLeave={() => !drag.current && setHover(null)}
        onDoubleClick={(e) => {
          if (disabled) return
          const { x, y } = pointerAt(e)
          const index = nodeAt(x, y)
          if (index !== null && usesGain(bands[index].type) && bands[index].gain_db !== 0)
            onChange(index, { gain_db: 0 })
        }}
        onContextMenu={(e) => {
          e.preventDefault()
          if (disabled) return
          const { x, y } = pointerAt(e)
          const index = nodeAt(x, y)
          if (index === null) return
          onSelect(index)
          onChange(index, { on: !bands[index].on })
        }}
      />
    </div>
  )
}
