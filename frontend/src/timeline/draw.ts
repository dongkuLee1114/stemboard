import type { Memo, Peaks, Stem, Track } from '../api'
import { FLAG } from '../memos'
import { clipLengthTicks, ticksPerBar, type Tempo } from './time'
import { isGhost } from './preview'
import { RULER_HEIGHT, TRACK_HEIGHT, tickToX, visibleGridTicks } from './view'
import { columnFrames, rangeMinMax } from './waveform'

export interface Theme {
  bg: string
  laneA: string
  laneB: string
  ruler: string
  gridBar: string
  gridBeat: string
  gridFine: string
  text: string
  textDim: string
}

/** CSS 변수에서 캔버스용 색을 읽는다 (캔버스는 CSS 변수를 직접 못 씀) */
export function readTheme(el: Element): Theme {
  const css = getComputedStyle(el)
  const v = (name: string) => css.getPropertyValue(name).trim()
  return {
    bg: v('--pl-bg'),
    laneA: v('--pl-lane-a'),
    laneB: v('--pl-lane-b'),
    ruler: v('--pl-ruler'),
    gridBar: v('--pl-grid-bar'),
    gridBeat: v('--pl-grid-beat'),
    gridFine: v('--pl-grid-fine'),
    text: v('--text-h'),
    textDim: v('--text'),
  }
}

/** 스템마다 고정된 색 (id로 색상환을 고르게 돌린다) */
export function stemHue(stemId: number) {
  return (stemId * 137.508) % 360 // 황금각: 이웃한 id끼리 색이 확실히 달라짐
}

export interface DrawArgs {
  tracks: Track[]
  stems: Map<number, Stem>
  tempo: Tempo
  width: number
  height: number
  pxPerTick: number
  scrollLeft: number
  /** 트랙 영역 세로 스크롤 (눈금자는 고정) */
  scrollTop?: number
  /** 트랙 높이 (세로 확대/축소) */
  trackHeight?: number
  theme: Theme
  selectedIds?: Set<number>
  /** Ctrl+드래그 범위 선택 사각형 (x는 화면, y는 내용 좌표) */
  marquee?: { x0: number; y0: number; x1: number; y1: number } | null
  /** 자르기 도구일 때 마우스가 가리키는 자를 위치 (틱) */
  sliceGuide?: { tick: number; trackIndex: number } | null
  /** 스템별 파형 피크 (아직 안 받은 스템은 없음) */
  peaks?: Map<number, Peaks>
  /** 파일/스템을 끌어다 놓을 위치. trackIndex가 null이면 새 트랙(들) */
  dropGuide?: { tick: number; trackIndex: number | null; label: string } | null
  /** 재생 시작 위치 (눈금자에 삼각형으로 표시) */
  startTick?: number
  /** 지금 소리가 안 나는 트랙 (뮤트, 또는 다른 트랙 솔로) → 클립을 흐리게 */
  silentTrackIds?: Set<number>
  /** 메모 (눈금자에 깃발, 트랙 위에 옅은 세로선) */
  memos?: Pick<Memo, 'id' | 'tick' | 'todo' | 'done' | 'track_id'>[]
  /** 메모 패널에서 고른 메모 (깃발을 강조) */
  selectedMemoId?: number | null
}

/** 메모 깃발 색: 메모 노랑, 안 끝난 할 일 청록, 끝난 할 일 회색 */
export function memoColor(m: Pick<Memo, 'todo' | 'done'>): string {
  if (!m.todo) return '#e6d34a'
  return m.done ? '#6b6e7c' : '#3ecfcf'
}

export function drawPlaylist(ctx: CanvasRenderingContext2D, a: DrawArgs) {
  const { width, height, pxPerTick, scrollLeft, theme } = a
  const scrollTop = a.scrollTop ?? 0
  const TH = a.trackHeight ?? TRACK_HEIGHT

  ctx.fillStyle = theme.bg
  ctx.fillRect(0, 0, width, height)

  // 트랙 영역: 눈금자 아래로만 그리고, 세로 스크롤만큼 위로 밀어서 그린다.
  // 아래 코드는 전부 '내용 좌표'(스크롤 전 위치)로 그리면 된다
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, RULER_HEIGHT, width, height - RULER_HEIGHT)
  ctx.clip()
  ctx.translate(0, -scrollTop)
  const visibleTop = scrollTop
  const visibleBottom = scrollTop + height

  // ---- 트랙 레인 (번갈아 색) ----
  a.tracks.forEach((_, i) => {
    ctx.fillStyle = i % 2 === 0 ? theme.laneA : theme.laneB
    ctx.fillRect(0, RULER_HEIGHT + i * TH, width, TH)
  })

  const lanesBottom = RULER_HEIGHT + a.tracks.length * TH

  if (a.tracks.length === 0 && !a.dropGuide) {
    ctx.fillStyle = theme.textDim
    ctx.font = '13px system-ui, sans-serif'
    ctx.textBaseline = 'top'
    ctx.fillText('WAV 파일들을 여기에 끌어다 놓으면 파일마다 트랙이 만들어져요', 16, RULER_HEIGHT + 16)
  }

  // ---- 그리드 선 (트랙이 있는 영역에만) ----
  const bar = ticksPerBar(a.tempo)
  const step = visibleGridTicks(a.tempo, pxPerTick)
  const firstTick = Math.floor(scrollLeft / pxPerTick / step) * step
  const lastTick = (scrollLeft + width) / pxPerTick

  for (let t = firstTick; t <= lastTick; t += step) {
    const x = Math.round(tickToX(t, pxPerTick, scrollLeft)) + 0.5 // 0.5: 1px 선이 번지지 않게
    const isBar = t % bar === 0
    const isBeat = t % (bar / a.tempo.timeSigNum) === 0
    ctx.strokeStyle = isBar ? theme.gridBar : isBeat ? theme.gridBeat : theme.gridFine
    ctx.beginPath()
    ctx.moveTo(x, RULER_HEIGHT)
    ctx.lineTo(x, lanesBottom)
    ctx.stroke()
  }

  // ---- 클립 ----
  ctx.font = '12px system-ui, sans-serif'
  ctx.textBaseline = 'top'
  a.tracks.forEach((track, i) => {
    const top = RULER_HEIGHT + i * TH + 3
    const h = TH - 6
    if (top > visibleBottom || top + h < visibleTop) return // 화면 위아래 밖 트랙은 건너뜀
    ctx.globalAlpha = a.silentTrackIds?.has(track.id) ? 0.35 : 1
    for (const clip of track.clips) {
      const stem = a.stems.get(clip.stem_id)
      if (!stem) continue
      const x = tickToX(clip.start_tick, pxPerTick, scrollLeft)
      const w = clipLengthTicks(clip, stem, a.tempo.bpm) * pxPerTick
      if (x > width || x + w < 0) continue // 화면 밖은 건너뜀

      const hue = stemHue(stem.id)
      const ghost = isGhost(clip.id) // Shift+드래그 중인 복사본 미리보기
      const selected = a.selectedIds?.has(clip.id) ?? false
      ctx.fillStyle = `hsl(${hue} 55% 42% / ${ghost ? 0.45 : 0.85})`
      roundRect(ctx, x, top, w, h, 4)
      ctx.fill()
      ctx.setLineDash(ghost ? [4, 3] : [])
      ctx.strokeStyle = selected ? '#fff' : `hsl(${hue} 70% 70%)`
      ctx.lineWidth = selected ? 2 : 1
      ctx.stroke()
      ctx.setLineDash([])
      ctx.lineWidth = 1

      // 이름 표시줄과 파형 (클립 안쪽으로만 보이게 자른다)
      ctx.save()
      ctx.beginPath()
      ctx.rect(x, top, w, h)
      ctx.clip()

      const peaks = a.peaks?.get(stem.id)
      if (peaks && h - 16 >= 6) drawWaveform(ctx, peaks, clip.offset_frames, clip.length_frames, x, w, top + 16, h - 16, width)

      ctx.fillStyle = `hsl(${hue} 60% 28% / 0.9)`
      ctx.fillRect(x, top, w, 16)
      ctx.fillStyle = '#fff'
      const badge =
        (clip.stretch_mode === 'resample' ? ' [R]' : clip.stretch_mode === 'stretch' ? ' [S]' : '') +
        (clip.pitch_semitones ? ` ${formatPitch(clip.pitch_semitones)}` : '')
      ctx.fillText(stem.original_filename + badge, Math.max(x, 0) + 5, top + 2)
      ctx.restore()
    }
  })

  ctx.globalAlpha = 1

  // ---- 자르기 위치 안내선 ----
  if (a.sliceGuide) {
    const x = Math.round(tickToX(a.sliceGuide.tick, pxPerTick, scrollLeft)) + 0.5
    const top = RULER_HEIGHT + a.sliceGuide.trackIndex * TH
    ctx.strokeStyle = '#fff'
    ctx.setLineDash([3, 3])
    ctx.beginPath()
    ctx.moveTo(x, top)
    ctx.lineTo(x, top + TH)
    ctx.stroke()
    ctx.setLineDash([])
  }

  // ---- 끌어다 놓을 위치 ----
  if (a.dropGuide) {
    const g = a.dropGuide
    const x = Math.round(tickToX(g.tick, pxPerTick, scrollLeft)) + 0.5
    const top = RULER_HEIGHT + (g.trackIndex ?? a.tracks.length) * TH
    if (g.trackIndex === null) {
      ctx.fillStyle = 'rgba(240, 166, 60, 0.10)' // 새 트랙이 생길 자리
      ctx.fillRect(0, top, width, TH)
    }
    ctx.strokeStyle = '#f0a63c'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(x, top)
    ctx.lineTo(x, top + TH)
    ctx.stroke()
    ctx.lineWidth = 1
    ctx.fillStyle = '#f0a63c'
    ctx.font = '12px system-ui, sans-serif'
    ctx.textBaseline = 'top'
    ctx.fillText(g.label, x + 6, top + 6)
  }

  // ---- 범위 선택 사각형 ----
  if (a.marquee) {
    const m = a.marquee
    const x = Math.min(m.x0, m.x1)
    const y = Math.min(m.y0, m.y1)
    ctx.fillStyle = 'rgba(240, 166, 60, 0.12)'
    ctx.fillRect(x, y, Math.abs(m.x1 - m.x0), Math.abs(m.y1 - m.y0))
    ctx.strokeStyle = '#f0a63c'
    ctx.setLineDash([4, 3])
    ctx.strokeRect(x + 0.5, y + 0.5, Math.abs(m.x1 - m.x0), Math.abs(m.y1 - m.y0))
    ctx.setLineDash([])
  }

  // ---- 메모 위치: 옅은 점선 (트랙 메모면 그 트랙 줄에만) ----
  if (a.memos?.length) {
    ctx.setLineDash([3, 4])
    for (const m of a.memos) {
      const x = Math.round(tickToX(m.tick, pxPerTick, scrollLeft)) + 0.5
      if (x < -1 || x > width + 1) continue
      const row = m.track_id === null ? -1 : a.tracks.findIndex((t) => t.id === m.track_id)
      const y0 = row >= 0 ? RULER_HEIGHT + row * TH : RULER_HEIGHT
      const y1 = row >= 0 ? y0 + TH : Math.max(lanesBottom, visibleBottom)
      ctx.strokeStyle = memoColor(m) + (m.id === a.selectedMemoId ? 'cc' : '55')
      ctx.beginPath()
      ctx.moveTo(x, y0)
      ctx.lineTo(x, y1)
      ctx.stroke()
    }
    ctx.setLineDash([])
  }

  ctx.restore() // 트랙 영역 끝

  // ---- 눈금자 (맨 위 고정, 가장 나중에 그려서 위에 덮이게) ----
  ctx.fillStyle = theme.ruler
  ctx.fillRect(0, 0, width, RULER_HEIGHT)
  ctx.strokeStyle = theme.gridBar
  ctx.beginPath()
  ctx.moveTo(0, RULER_HEIGHT - 0.5)
  ctx.lineTo(width, RULER_HEIGHT - 0.5)
  ctx.stroke()

  // 마디 번호: 너무 촘촘하면 몇 마디씩 건너뛰며 표시
  let labelEvery = 1
  while (bar * labelEvery * pxPerTick < 36) labelEvery *= 2
  ctx.fillStyle = theme.textDim
  ctx.font = '11px ui-monospace, Consolas, monospace'
  ctx.textBaseline = 'middle'
  const firstBar = Math.floor(scrollLeft / pxPerTick / bar)
  for (let b = firstBar; b * bar <= lastTick; b++) {
    if (b % labelEvery !== 0) continue
    const x = tickToX(b * bar, pxPerTick, scrollLeft)
    ctx.fillText(String(b + 1), x + 4, RULER_HEIGHT / 2)
    ctx.fillRect(Math.round(x), RULER_HEIGHT - 8, 1, 8)
  }

  // 메모 깃발: 눈금자 위쪽 (선택한 것을 맨 위에)
  if (a.memos?.length) {
    const ordered = [...a.memos].sort((p, q) => Number(p.id === a.selectedMemoId) - Number(q.id === a.selectedMemoId))
    for (const m of ordered) {
      const x = Math.round(tickToX(m.tick, pxPerTick, scrollLeft))
      if (x < -FLAG.width || x > width) continue
      const color = memoColor(m)
      ctx.fillStyle = color
      ctx.fillRect(x, FLAG.top, 1.5, RULER_HEIGHT - FLAG.top) // 깃대
      ctx.beginPath()
      ctx.moveTo(x + 1, FLAG.top)
      ctx.lineTo(x + 1 + FLAG.width, FLAG.top + FLAG.height / 2 - 1)
      ctx.lineTo(x + 1, FLAG.top + FLAG.height)
      ctx.closePath()
      ctx.fill()
      if (m.id === a.selectedMemoId) {
        ctx.strokeStyle = '#eceef4'
        ctx.lineWidth = 1.2
        ctx.stroke()
        ctx.lineWidth = 1
      }
    }
  }

  // 재생 시작 위치: 눈금자 아래쪽 주황 삼각형
  if (a.startTick !== undefined) {
    const x = Math.round(tickToX(a.startTick, pxPerTick, scrollLeft))
    ctx.fillStyle = '#f0a63c'
    ctx.beginPath()
    ctx.moveTo(x - 6, RULER_HEIGHT - 10)
    ctx.lineTo(x + 6, RULER_HEIGHT - 10)
    ctx.lineTo(x, RULER_HEIGHT - 1)
    ctx.closePath()
    ctx.fill()
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.roundRect(x, y, Math.max(w, 1), h, Math.min(r, w / 2))
}

/** 클립 안에 파형을 그린다. 화면에 보이는 세로줄만 계산한다 */
function drawWaveform(
  ctx: CanvasRenderingContext2D,
  peaks: Peaks,
  offsetFrames: number,
  lengthFrames: number,
  clipX: number,
  clipW: number,
  top: number,
  h: number,
  viewWidth: number,
) {
  const mid = top + h / 2
  const half = h / 2 - 2
  const from = Math.max(0, Math.floor(-clipX)) // 화면 왼쪽 밖은 건너뜀
  const to = Math.min(Math.ceil(clipW), Math.ceil(viewWidth - clipX))

  ctx.fillStyle = 'rgba(255, 255, 255, 0.6)'
  for (let col = from; col < to; col++) {
    const [start, end] = columnFrames(offsetFrames, lengthFrames, clipW, col)
    const mm = rangeMinMax(peaks, start, end)
    if (!mm) continue
    const y1 = mid - mm[1] * half
    const y2 = mid - mm[0] * half
    ctx.fillRect(clipX + col, y1, 1, Math.max(1, y2 - y1)) // 무음도 1px 선으로 보이게
  }
}

/** 피치 표시: +3, −12, +0.5 (반음) */
export function formatPitch(semitones: number): string {
  const v = Math.round(semitones * 100) / 100
  return v > 0 ? `+${v}` : v < 0 ? `−${Math.abs(v)}` : '0'
}
