import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent,
  type PointerEvent,
} from 'react'
import { fetchPeaks, type Clip, type ClipPatch, type Peaks, type Stem, type Track, type TrackPatch } from '../api'
import { hasSolo, trackGain } from '../audio/schedule'
import { drawPlaylist, readTheme } from '../timeline/draw'
import { TrackHeader } from './TrackHeader'
import {
  clipEndTick,
  dragCopy,
  duplicateClip,
  moveClip,
  splitClip,
  trimEnd,
  trimStart,
  type SplitResult,
} from '../timeline/edit'
import { applyPreview, type ClipFields, type Preview } from '../timeline/preview'
import { gridTicks, snap, ticksPerBar, type Grid, type Tempo } from '../timeline/time'
import {
  DEFAULT_PX_PER_TICK,
  RULER_HEIGHT,
  TRACK_HEIGHT,
  contentHeight,
  zoomTracksAt,
  hitTest,
  toContentY,
  trackIndexAtY,
  wheelToScroll,
  xToTick,
  zoomAt,
  type Hit,
} from '../timeline/view'

interface Props {
  tracks: Track[]
  stems: Stem[]
  tempo: Tempo
  grid: Grid
  onGridChange: (grid: Grid) => void
  onAddTrack: () => void
  onUpdateClip: (clip: Clip, patch: ClipPatch) => void
  onCreateClip: (trackId: number, fields: ClipFields) => void
  onDeleteClip: (clip: Clip) => void
  onSplitClip: (clip: Clip, result: SplitResult) => void
  /** 컴퓨터의 오디오 파일들을 끌어다 놓음 → 파일마다 새 트랙 */
  onDropFiles: (files: File[], tick: number) => void
  /** 왼쪽 목록의 스템을 끌어다 놓음. trackIndex가 null이면 새 트랙 */
  onDropStem: (stemId: number, trackIndex: number | null, tick: number) => void
  onTrackChange: (track: Track, patch: TrackPatch) => void

  // ---- 재생 ----
  playing: boolean
  /** 재생 시작 위치 (정지하면 여기로 돌아온다) */
  startTick: number
  /** 재생 중 현재 위치 (매 프레임 호출) */
  positionTick: () => number
  /** 눈금자 클릭: 재생 위치 이동 */
  onSeek: (tick: number) => void
}

/** 왼쪽 스템 목록에서 끌어올 때 쓰는 데이터 형식 */
export const STEM_DRAG_TYPE = 'application/x-webdaw-stem'

type DropGuide = { tick: number; trackIndex: number | null; label: string }

type Tool = 'select' | 'slice'

interface Drag {
  kind: 'move' | 'copy' | 'trim-left' | 'trim-right'
  hit: Hit
  startX: number
}

/** 이만큼(px) 움직이기 전에는 드래그로 보지 않는다 (클릭만 해서 선택할 때 클립이 튀지 않게) */
const DRAG_THRESHOLD_PX = 3

const GRID_LABELS: Record<Grid, string> = {
  bar: '마디',
  beat: '박',
  '1/2': '1/2 박',
  '1/4': '1/4 박',
  none: '없음',
}

export function Playlist(props: Props) {
  const { tracks, stems, tempo, grid } = props
  const headersRef = useRef<HTMLDivElement>(null)
  const viewportRef = useRef<HTMLDivElement>(null)
  const scrollerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const playheadRef = useRef<HTMLDivElement>(null)

  const [pxPerTick, setPxPerTick] = useState(DEFAULT_PX_PER_TICK)
  const [scrollLeft, setScrollLeft] = useState(0)
  const [scrollTop, setScrollTop] = useState(0)
  const [trackHeight, setTrackHeight] = useState(TRACK_HEIGHT) // 세로 확대/축소
  // 화면에 실제로 보이는 플레이리스트 영역 크기 (스크롤바 제외)
  const [view, setView] = useState({ width: 0, height: 0 })
  const [tool, setTool] = useState<Tool>('select')
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [sliceGuide, setSliceGuide] = useState<{ tick: number; trackIndex: number } | null>(null)

  const [peaks, setPeaks] = useState<Map<number, Peaks>>(() => new Map())
  const [dropGuide, setDropGuide] = useState<DropGuide | null>(null)
  const requestedPeaks = useRef(new Set<number>())

  const pxRef = useRef(DEFAULT_PX_PER_TICK) // 휠 핸들러가 최신 줌 값을 보도록
  const trackHeightRef = useRef(TRACK_HEIGHT)
  const pendingScroll = useRef<{ left?: number; top?: number } | null>(null) // 줌 후 맞출 스크롤 위치
  const drag = useRef<Drag | null>(null)
  // 휠 클릭(가운데 버튼) 드래그로 화면 끌기
  const pan = useRef<{ x: number; y: number; left: number; top: number } | null>(null)

  const stemsById = useMemo(() => new Map(stems.map((s) => [s.id, s])), [stems])
  const anySolo = hasSolo(tracks)
  const silentTrackIds = useMemo(
    () => new Set(tracks.filter((t) => trackGain(t, anySolo) === 0).map((t) => t.id)),
    [tracks, anySolo],
  )
  const snapTicks = gridTicks(grid, tempo)

  // 드래그 중이면 미리보기를 반영한 모습을 그린다
  const displayTracks = useMemo(() => applyPreview(tracks, preview), [tracks, preview])

  const contentTicks = useMemo(() => {
    let end = 0
    for (const track of displayTracks)
      for (const clip of track.clips) {
        const stem = stemsById.get(clip.stem_id)
        if (stem) end = Math.max(end, clipEndTick(clip, stem, tempo.bpm))
      }
    // 곡 끝 + 16마디, 최소 64마디까지 스크롤할 수 있게
    return Math.max(end + ticksPerBar(tempo) * 16, ticksPerBar(tempo) * 64)
  }, [displayTracks, stemsById, tempo])
  // 스크롤 영역 크기는 '내용'으로만 정한다. 화면 크기에 맞춰 늘리면
  // 스크롤바가 생기며 화면이 줄고 → 내용이 줄고 → 스크롤바가 사라지는 일이 반복되어 깜빡인다
  const contentWidth = contentTicks * pxPerTick
  const fullHeight = contentHeight(tracks.length, trackHeight)

  const applyZoom = useCallback((next: { pxPerTick: number; scrollLeft: number }) => {
    pxRef.current = next.pxPerTick
    pendingScroll.current = { ...pendingScroll.current, left: next.scrollLeft }
    setPxPerTick(next.pxPerTick)
  }, [])

  const applyTrackZoom = useCallback((next: { trackHeight: number; scrollTop: number }) => {
    trackHeightRef.current = next.trackHeight
    pendingScroll.current = { ...pendingScroll.current, top: next.scrollTop }
    setTrackHeight(next.trackHeight)
  }, [])

  // ---------- 파형: 아직 안 받은 스템의 피크를 받아온다 ----------

  useEffect(() => {
    for (const stem of stems) {
      if (requestedPeaks.current.has(stem.id)) continue
      requestedPeaks.current.add(stem.id)
      fetchPeaks(stem.id)
        .then((p) => setPeaks((prev) => new Map(prev).set(stem.id, p)))
        .catch(() => requestedPeaks.current.delete(stem.id)) // 실패하면 다음에 다시 시도
    }
  }, [stems])

  // ---------- 크기 · 줌 · 그리기 ----------

  useEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller) return
    const observer = new ResizeObserver(() =>
      setView({ width: scroller.clientWidth, height: scroller.clientHeight }),
    )
    observer.observe(scroller)
    return () => observer.disconnect()
  }, [])

  // 휠: React의 onWheel은 브라우저 기본 동작(페이지 확대·세로 스크롤)을 막지 못해서 직접 등록한다
  useEffect(() => {
    const scroller = scrollerRef.current
    const viewport = viewportRef.current
    const headers = headersRef.current
    if (!scroller || !viewport || !headers) return

    // 플레이리스트 위: Ctrl+휠 좌우 줌, Alt+휠 위아래 줌, 그냥 휠 위아래, Shift+휠 좌우
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const rect = scroller.getBoundingClientRect()
      // 휠을 빠르게 굴리면 화면에 반영되기 전에 다음 휠이 온다. 아직 반영 전인 스크롤 값을 이어서 쓴다
      const left = pendingScroll.current?.left ?? scroller.scrollLeft
      const top = pendingScroll.current?.top ?? scroller.scrollTop
      if (e.ctrlKey) {
        applyZoom(zoomAt(pxRef.current, e.deltaY < 0 ? 1.25 : 0.8, e.clientX - rect.left, left))
        return
      }
      if (e.altKey) {
        // 브라우저에 따라 Alt+휠이 deltaX로 오기도 해서 큰 쪽 값을 본다
        const d = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX
        applyTrackZoom(
          zoomTracksAt(trackHeightRef.current, d < 0 ? 1.2 : 1 / 1.2, e.clientY - rect.top, top),
        )
        return
      }
      const { dx, dy } = wheelToScroll(e)
      scroller.scrollLeft += dx
      scroller.scrollTop += dy
    }
    // 트랙 이름 위: 같은 규칙으로 플레이리스트를 움직인다
    const onHeaderWheel = (e: WheelEvent) => {
      e.preventDefault()
      const { dx, dy } = wheelToScroll(e)
      scroller.scrollLeft += dx
      scroller.scrollTop += dy
    }
    // Alt를 눌렀다 떼면 브라우저가 메뉴로 포커스를 옮겨서 스페이스바가 안 먹게 된다. 그걸 막는다
    const onAltKey = (e: KeyboardEvent) => {
      if (e.key === 'Alt') e.preventDefault()
    }
    viewport.addEventListener('wheel', onWheel, { passive: false })
    headers.addEventListener('wheel', onHeaderWheel, { passive: false })
    window.addEventListener('keydown', onAltKey)
    window.addEventListener('keyup', onAltKey)
    return () => {
      viewport.removeEventListener('wheel', onWheel)
      headers.removeEventListener('wheel', onHeaderWheel)
      window.removeEventListener('keydown', onAltKey)
      window.removeEventListener('keyup', onAltKey)
    }
  }, [applyZoom, applyTrackZoom])

  useLayoutEffect(() => {
    const scroller = scrollerRef.current
    const pending = pendingScroll.current
    if (!scroller || !pending) return
    if (pending.left !== undefined) scroller.scrollLeft = pending.left
    if (pending.top !== undefined) scroller.scrollTop = pending.top
    pendingScroll.current = null
    setScrollLeft(scroller.scrollLeft)
    setScrollTop(scroller.scrollTop)
  }, [pxPerTick, trackHeight])

  useLayoutEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || view.width === 0) return
    const dpr = window.devicePixelRatio || 1
    canvas.width = Math.round(view.width * dpr)
    canvas.height = Math.round(view.height * dpr)
    canvas.style.width = `${view.width}px`
    canvas.style.height = `${view.height}px`
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    drawPlaylist(ctx, {
      tracks: displayTracks,
      stems: stemsById,
      tempo,
      width: view.width,
      height: view.height,
      pxPerTick,
      scrollLeft,
      scrollTop,
      trackHeight,
      theme: readTheme(canvas),
      selectedClipId: selectedId,
      sliceGuide: tool === 'slice' ? sliceGuide : null,
      peaks,
      dropGuide,
      startTick: props.startTick,
      silentTrackIds,
    })
  }, [
    displayTracks,
    stemsById,
    tempo,
    view.width,
    view.height,
    pxPerTick,
    scrollLeft,
    scrollTop,
    trackHeight,
    selectedId,
    tool,
    sliceGuide,
    peaks,
    dropGuide,
    props.startTick,
    silentTrackIds,
  ])

  // ---------- 재생 위치 선 ----------
  // 매 프레임 움직이므로 캔버스를 다시 그리지 않고, 위에 얹은 선(div)의 위치만 바꾼다.
  // 재생 중 선이 화면 오른쪽 끝에 닿으면 화면을 넘겨서 따라간다.
  const { playing, startTick, positionTick } = props
  useEffect(() => {
    const line = playheadRef.current
    const scroller = scrollerRef.current
    if (!line || !scroller) return
    // 선은 화면(보이는 영역) 위에 얹혀 있어서, 스크롤만큼 빼서 놓는다
    const place = (tick: number) => {
      const x = tick * pxPerTick
      const viewX = x - scroller.scrollLeft
      line.style.transform = `translateX(${viewX}px)`
      line.style.visibility = viewX < 0 || viewX > scroller.clientWidth ? 'hidden' : 'visible'
      return x
    }
    if (!playing) {
      place(startTick)
      return
    }
    let frame = 0
    const loop = () => {
      const x = place(positionTick())
      const margin = 40
      if (x > scroller.scrollLeft + scroller.clientWidth - margin || x < scroller.scrollLeft) {
        scroller.scrollLeft = Math.max(0, x - margin)
      }
      frame = requestAnimationFrame(loop)
    }
    loop()
    return () => cancelAnimationFrame(frame)
  }, [playing, startTick, positionTick, pxPerTick, scrollLeft])

  function zoomButton(factor: number) {
    const scroller = scrollerRef.current
    if (!scroller) return
    applyZoom(zoomAt(pxRef.current, factor, scroller.clientWidth / 2, pendingScroll.current?.left ?? scroller.scrollLeft))
  }

  // ---------- 키보드: C 자르기, Esc 선택, Delete 삭제, Ctrl+B 복제 ----------

  const { onDeleteClip, onCreateClip } = props
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (target.closest('input, select, textarea')) return // 글자 입력 중에는 무시

      const selected = tracks.flatMap((t) => t.clips).find((c) => c.id === selectedId)
      if (e.key === 'c' || e.key === 'C') {
        if (e.ctrlKey || e.metaKey) return // Ctrl+C는 브라우저 복사에 양보
        setTool((t) => (t === 'slice' ? 'select' : 'slice'))
      } else if (e.key === 'Escape') {
        setTool('select')
        setSelectedId(null)
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selected) {
        e.preventDefault()
        onDeleteClip(selected)
        setSelectedId(null)
      } else if ((e.key === 'b' || e.key === 'B') && (e.ctrlKey || e.metaKey) && selected) {
        e.preventDefault()
        const stem = stemsById.get(selected.stem_id)
        if (stem) onCreateClip(selected.track_id, duplicateClip(selected, stem, tempo.bpm, snapTicks))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [tracks, selectedId, stemsById, tempo.bpm, snapTicks, onDeleteClip, onCreateClip])

  // ---------- 마우스 ----------

  /** 마우스 위치 → 캔버스 좌표. y는 세로 스크롤을 반영한 '내용 좌표'로 바꾼다 (눈금자는 고정) */
  function localPoint(e: { clientX: number; clientY: number }) {
    const rect = canvasRef.current!.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: toContentY(e.clientY - rect.top, scrollTop) }
  }

  function hitAt(x: number, y: number) {
    const hit = hitTest(x, y, tracks, stemsById, tempo.bpm, pxPerTick, scrollLeft, trackHeight)
    return hit && hit.clip.id > 0 ? hit : null // 저장 중인 임시 클립은 아직 잡을 수 없다
  }

  const trackAt = (y: number) =>
    tracks[Math.min(Math.max(trackIndexAtY(y, trackHeight), 0), tracks.length - 1)]

  function onPointerDown(e: PointerEvent<HTMLCanvasElement>) {
    // 휠 클릭 드래그: 화면 끌어서 이동 (FL Studio와 같음)
    if (e.button === 1) {
      const scroller = scrollerRef.current!
      pan.current = { x: e.clientX, y: e.clientY, left: scroller.scrollLeft, top: scroller.scrollTop }
      e.currentTarget.setPointerCapture(e.pointerId)
      e.currentTarget.style.cursor = 'grabbing'
      return
    }
    if (e.button !== 0) return // 왼쪽 버튼만 (오른쪽은 삭제)
    const { x, y } = localPoint(e)

    // 눈금자 클릭: 재생 위치 이동 (스냅 적용)
    if (y < RULER_HEIGHT) {
      props.onSeek(snap(xToTick(x, pxPerTick, scrollLeft), snapTicks))
      return
    }

    const hit = hitAt(x, y)

    if (tool === 'slice') {
      if (!hit) return
      const stem = stemsById.get(hit.clip.stem_id)!
      const result = splitClip(hit.clip, stem, snap(xToTick(x, pxPerTick, scrollLeft), snapTicks), tempo.bpm)
      if (result) props.onSplitClip(hit.clip, result)
      return
    }

    setSelectedId(hit?.clip.id ?? null)
    if (!hit) return
    const kind =
      hit.zone === 'left' ? 'trim-left' : hit.zone === 'right' ? 'trim-right' : e.shiftKey ? 'copy' : 'move'
    drag.current = { kind, hit, startX: x }
    e.currentTarget.setPointerCapture(e.pointerId) // 캔버스 밖으로 나가도 드래그가 이어지게
  }

  function onPointerMove(e: PointerEvent<HTMLCanvasElement>) {
    if (pan.current) {
      const scroller = scrollerRef.current!
      scroller.scrollLeft = pan.current.left - (e.clientX - pan.current.x)
      scroller.scrollTop = pan.current.top - (e.clientY - pan.current.y)
      return
    }
    const { x, y } = localPoint(e)
    const canvas = e.currentTarget
    const d = drag.current

    // 드래그 중이 아니면: 커서 모양과 자르기 안내선만
    if (!d) {
      const hit = hitAt(x, y)
      if (tool === 'slice') {
        canvas.style.cursor = hit ? 'crosshair' : 'default'
        setSliceGuide(
          hit ? { tick: snap(xToTick(x, pxPerTick, scrollLeft), snapTicks), trackIndex: hit.trackIndex } : null,
        )
      } else {
        canvas.style.cursor = !hit ? 'default' : hit.zone === 'body' ? (e.shiftKey ? 'copy' : 'grab') : 'ew-resize'
      }
      return
    }

    const clip = d.hit.clip
    const stem = stemsById.get(clip.stem_id)!
    const target = trackAt(y)
    if (Math.abs(x - d.startX) < DRAG_THRESHOLD_PX && target.id === clip.track_id) {
      setPreview(null)
      return
    }
    const delta = (x - d.startX) / pxPerTick

    switch (d.kind) {
      case 'move':
        canvas.style.cursor = 'grabbing'
        setPreview({ kind: 'move', clipId: clip.id, trackId: target.id, ...moveClip(clip, delta, snapTicks) })
        break
      case 'copy': {
        canvas.style.cursor = 'copy'
        const copy = dragCopy(clip, delta, snapTicks, target.id !== clip.track_id)
        setPreview(copy ? { kind: 'copy', trackId: target.id, clip: copy } : null)
        break
      }
      case 'trim-left':
        setPreview({
          kind: 'trim',
          clipId: clip.id,
          patch: trimStart(clip, stem, snap(clip.start_tick + delta, snapTicks), tempo.bpm),
        })
        break
      case 'trim-right': {
        const end = clipEndTick(clip, stem, tempo.bpm)
        setPreview({
          kind: 'trim',
          clipId: clip.id,
          patch: trimEnd(clip, stem, snap(end + delta, snapTicks), tempo.bpm),
        })
        break
      }
    }
  }

  /** 마우스를 놓으면 미리보기대로 저장한다 */
  function onPointerUp(e: PointerEvent<HTMLCanvasElement>) {
    if (pan.current) {
      pan.current = null
      e.currentTarget.style.cursor = 'default'
      return
    }
    const d = drag.current
    drag.current = null
    const p = preview
    setPreview(null)
    if (!d || !p) return
    const clip = d.hit.clip

    if (p.kind === 'move') {
      const patch: ClipPatch = {}
      if (p.trackId !== clip.track_id) patch.track_id = p.trackId
      if (p.start_tick !== clip.start_tick) patch.start_tick = p.start_tick
      if (Object.keys(patch).length > 0) props.onUpdateClip(clip, patch)
    } else if (p.kind === 'copy') {
      props.onCreateClip(p.trackId, p.clip)
    } else {
      props.onUpdateClip(clip, p.patch)
    }
  }

  function onPointerCancel() {
    pan.current = null
    drag.current = null
    setPreview(null)
  }

  /** 오른쪽 클릭: 클립 삭제 (FL Studio와 같음) */
  function onContextMenu(e: MouseEvent<HTMLCanvasElement>) {
    e.preventDefault()
    const { x, y } = localPoint(e)
    const hit = hitAt(x, y)
    if (!hit) return
    props.onDeleteClip(hit.clip)
    if (selectedId === hit.clip.id) setSelectedId(null)
  }

  // ---------- 끌어다 놓기 ----------

  /** 지금 끌고 있는 것을 놓으면 어디에 어떻게 들어가는지. 받을 수 없는 것이면 null */
  function dropTarget(e: DragEvent): (DropGuide & { kind: 'files' | 'stem' }) | null {
    const types = e.dataTransfer.types
    const isFiles = types.includes('Files')
    const isStem = types.includes(STEM_DRAG_TYPE)
    if (!isFiles && !isStem) return null

    const { x, y } = localPoint(e)
    const tick = snap(xToTick(x, pxPerTick, scrollLeft), snapTicks)
    if (isFiles) {
      const n = e.dataTransfer.items.length
      return { kind: 'files', tick, trackIndex: null, label: n > 1 ? `새 트랙 ${n}개` : '새 트랙' }
    }
    const index = trackIndexAtY(y, trackHeight)
    const onTrack = index >= 0 && index < tracks.length
    return {
      kind: 'stem',
      tick,
      trackIndex: onTrack ? index : null,
      label: onTrack ? tracks[index].name : '새 트랙',
    }
  }

  function onDragOver(e: DragEvent<HTMLDivElement>) {
    const target = dropTarget(e)
    if (!target) return
    e.preventDefault() // 이걸 해야 놓기(drop)가 허용된다
    e.dataTransfer.dropEffect = 'copy'
    const { tick, trackIndex, label } = target
    setDropGuide((prev) =>
      prev && prev.tick === tick && prev.trackIndex === trackIndex && prev.label === label
        ? prev // 같으면 다시 그리지 않음 (dragover는 아주 자주 발생)
        : { tick, trackIndex, label },
    )
  }

  function onDragLeave(e: DragEvent<HTMLDivElement>) {
    // 안쪽 요소로 옮겨가는 것은 '떠남'이 아니다
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropGuide(null)
  }

  function onDrop(e: DragEvent<HTMLDivElement>) {
    const target = dropTarget(e)
    setDropGuide(null)
    if (!target) return
    e.preventDefault()
    if (target.kind === 'files') {
      props.onDropFiles(Array.from(e.dataTransfer.files), target.tick)
    } else {
      props.onDropStem(Number(e.dataTransfer.getData(STEM_DRAG_TYPE)), target.trackIndex, target.tick)
    }
  }

  return (
    <section className="playlist">
      <div className="playlist-toolbar">
        <button onClick={props.onAddTrack}>+ 트랙</button>
        <div className="tools" role="radiogroup" aria-label="도구">
          <button role="radio" aria-checked={tool === 'select'} className={tool === 'select' ? 'active' : ''} onClick={() => setTool('select')}>
            선택
          </button>
          <button role="radio" aria-checked={tool === 'slice'} className={tool === 'slice' ? 'active' : ''} onClick={() => setTool('slice')}>
            자르기 (C)
          </button>
        </div>
        <label>
          스냅
          <select value={grid} onChange={(e) => props.onGridChange(e.target.value as Grid)}>
            {(Object.keys(GRID_LABELS) as Grid[]).map((g) => (
              <option key={g} value={g}>
                {GRID_LABELS[g]}
              </option>
            ))}
          </select>
        </label>
        <div className="zoom">
          <button onClick={() => zoomButton(0.8)} aria-label="축소">
            −
          </button>
          <button onClick={() => zoomButton(1.25)} aria-label="확대">
            +
          </button>
        </div>
        <span className="hint">
          휠 위아래 · Shift+휠 좌우 · Ctrl+휠 가로 줌 · Alt+휠 세로 줌 · 휠 클릭 드래그 이동 · 우클릭 삭제
        </span>
      </div>

      <div className="playlist-body">
        <div ref={headersRef} className="track-headers">
          <div className="ruler-spacer" style={{ height: RULER_HEIGHT }} />
          {/* 트랙 이름은 플레이리스트의 세로 스크롤을 그대로 따라간다 */}
          <div className="track-header-viewport">
            <div style={{ transform: `translateY(${-scrollTop}px)` }}>
              {tracks.map((track) => (
                <TrackHeader
                  key={track.id}
                  track={track}
                  height={trackHeight}
                  silencedBySolo={anySolo && !track.solo}
                  onChange={(patch) => props.onTrackChange(track, patch)}
                />
              ))}
            </div>
          </div>
        </div>

        {/* 스크롤바만 담당하는 층(아래)과, 보이는 영역만 그리는 캔버스(위)를 겹쳐 둔다.
            캔버스는 스크롤바를 가리지 않도록 스크롤바를 뺀 크기로 그린다 */}
        <div
          ref={viewportRef}
          className={`playlist-viewport ${dropGuide ? 'drop-active' : ''}`}
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
        >
          <div
            ref={scrollerRef}
            className="playlist-scroller"
            onScroll={(e) => {
              setScrollLeft(e.currentTarget.scrollLeft)
              setScrollTop(e.currentTarget.scrollTop)
            }}
          >
            <div style={{ width: contentWidth, height: fullHeight }} />
          </div>
          <canvas
            ref={canvasRef}
            className="playlist-canvas"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerCancel}
            onPointerLeave={() => setSliceGuide(null)}
            onMouseDown={(e) => {
              if (e.button === 1) e.preventDefault() // 윈도우의 휠 클릭 자동 스크롤 아이콘 막기
            }}
            onContextMenu={onContextMenu}
          />
          <div
            ref={playheadRef}
            className={`playhead ${playing ? 'playing' : ''}`}
            style={{ height: view.height }}
          />
        </div>
      </div>
    </section>
  )
}
