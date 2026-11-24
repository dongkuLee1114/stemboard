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
import {
  fetchPeaks,
  type BatchUpdate,
  type ClipBatchInput,
  type LangCode,
  type Memo,
  type MemoPatch,
  type Peaks,
  type Stem,
  type StretchMode,
  type Track,
  type TrackPatch,
} from '../api'
import { trackGain } from '../audio/schedule'
import { soloTrack, toggleLock, toggleTrack, type StateChange } from '../timeline/trackState'
import { drawPlaylist, formatPitch, readTheme } from '../timeline/draw'
import { TrackHeader } from './TrackHeader'
import { UndoIcon } from './icons'
import { memoAt, type TargetSetting } from '../memos'
import { StickyLayer, type StickyDraft } from './StickyLayer'
import { clipEndTick, splitClip } from '../timeline/edit'
import { applyPreview, type Preview } from '../timeline/preview'
import {
  clipsInRect,
  copySelection,
  groupCopy,
  groupDuplicate,
  groupMove,
  groupTrim,
  locate,
  paste,
  type Clipboard,
  type Located,
} from '../timeline/selection'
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
} from '../timeline/view'

interface Props {
  tracks: Track[]
  stems: Stem[]
  tempo: Tempo
  grid: Grid
  onGridChange: (grid: Grid) => void
  onAddTrack: () => void
  /** 클립 편집은 전부 이걸로: 여러 개를 한 번에 만들기·바꾸기·지우기 (전부 되거나 전부 안 되거나) */
  onClipBatch: (batch: Partial<ClipBatchInput>) => void
  /** 클립 편집 되돌리기 · 다시 하기 (Ctrl+Z / Ctrl+Shift+Z) */
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
  /** 컴퓨터의 오디오 파일들을 끌어다 놓음 → 파일마다 새 트랙 */
  onDropFiles: (files: File[], tick: number) => void
  /** 왼쪽 목록의 스템을 끌어다 놓음. trackIndex가 null이면 새 트랙 */
  onDropStem: (stemId: number, trackIndex: number | null, tick: number) => void
  onTrackChange: (track: Track, patch: TrackPatch) => void
  /** 트랙 삭제 (클립·이펙트 포함) */
  onDeleteTrack: (track: Track) => void
  /** 켜기/끄기·솔로·잠금: 여러 트랙이 한 번에 바뀔 수 있다 */
  onTrackStates: (changes: StateChange[]) => void
  /** 이펙트 패널이 열린 트랙 */
  fxTrackId: number | null
  /** Free 플랜이면 false (이펙트가 소리에 적용되지 않음) */
  effectsAllowed: boolean
  onToggleEffects: (track: Track) => void
  ringModActive: boolean
  onToggleSidechain: (track: Track) => void
  onToggleRingMod: (track: Track) => void

  // ---- 메모 (눈금자 깃발 + 플레이리스트 위 포스트잇) ----
  memos: Memo[]
  /** 펼친 포스트잇 */
  selectedMemoId: number | null
  /** 깃발·포스트잇을 눌러 펼침 (null이면 접음) */
  onMemoSelect: (memoId: number | null) => void
  /** 빈 곳(눈금자면 프로젝트 메모)을 더블클릭해서 새로 붙인 포스트잇 */
  onMemoCreate: (memo: { tick: number; track_id: number | null; text: string; todo: boolean }) => void
  onMemoUpdate: (memo: Memo, patch: MemoPatch) => void
  onMemoDelete: (memo: Memo) => void
  onMemoTranslate: (memo: Memo, lang: LangCode) => void
  memoTarget: TargetSetting
  translating: Set<number>

  // ---- 재생 ----
  playing: boolean
  /** 재생 시작 위치 (정지하면 여기로 돌아온다) */
  startTick: number
  /** 재생 중 현재 위치 (매 프레임 호출) */
  positionTick: () => number
  /** 눈금자 클릭: 재생 위치 이동 */
  onSeek: (tick: number) => void
}

const HINT =
  '빈 곳 더블클릭: 메모 붙이기 · Ctrl+드래그 범위 선택 · Ctrl+Z 되돌리기 · Ctrl+C/X/V · Delete 선택 삭제 · 우클릭 하나 삭제 · Shift+드래그 복제 · Alt+휠 세로 줌'

/** 왼쪽 스템 목록에서 끌어올 때 쓰는 데이터 형식 */
export const STEM_DRAG_TYPE = 'application/x-webdaw-stem'

type DropGuide = { tick: number; trackIndex: number | null; label: string }

type Tool = 'select' | 'slice'

type Drag =
  | {
      kind: 'move' | 'copy' | 'trim-left' | 'trim-right'
      /** 같이 움직이는 클립들 (선택 묶음, 또는 잡은 클립 하나) */
      items: Located[]
      /** 마우스로 잡은 클립. 이 클립을 그리드에 맞추고 나머지는 같은 양만큼 */
      anchor: Located
      startX: number
    }
  | { kind: 'marquee'; x0: number; y0: number; clickedId: number | null }

interface Marquee {
  x0: number
  y0: number
  x1: number
  y1: number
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
  // 메모 포스트잇: 보이기/숨기기, 새로 붙이는 중인 것
  const [showMemos, setShowMemos] = useState(true)
  const [draft, setDraft] = useState<StickyDraft | null>(null)
  const [tool, setTool] = useState<Tool>('select')
  const [selected, setSelected] = useState<Set<number>>(() => new Set())
  const [marquee, setMarquee] = useState<Marquee | null>(null)
  const clipboard = useRef<Clipboard | null>(null)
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
  const silentTrackIds = useMemo(
    () => new Set(tracks.filter((t) => trackGain(t) === 0).map((t) => t.id)),
    [tracks],
  )
  const snapTicks = gridTicks(grid, tempo)
  const selectedClips = useMemo(
    () => locate(tracks, selected).flatMap((i) => (i.clip.id > 0 ? [i.clip] : [])),
    [tracks, selected],
  )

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
      fetchPeaks(stem)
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
      selectedIds: selected,
      marquee,
      sliceGuide: tool === 'slice' ? sliceGuide : null,
      peaks,
      dropGuide,
      startTick: props.startTick,
      silentTrackIds,
      memos: showMemos ? props.memos : [],
      selectedMemoId: props.selectedMemoId,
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
    selected,
    marquee,
    tool,
    sliceGuide,
    peaks,
    dropGuide,
    props.startTick,
    silentTrackIds,
    props.memos,
    props.selectedMemoId,
    showMemos,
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

  // ---------- 키보드 ----------
  // C 자르기 도구 · Esc 해제 · Delete 선택 삭제 · Ctrl+A 전체 선택
  // Ctrl+C 복사 · Ctrl+X 잘라내기 · Ctrl+V 붙여넣기(재생 시작 위치에) · Ctrl+B 바로 뒤에 복제

  const { onClipBatch } = props
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (target.closest('input:not([type=range]), select, textarea')) return // 글자 입력 중에는 무시

      const key = e.key.toLowerCase()
      const ctrl = e.ctrlKey || e.metaKey
      const items = locate(tracks, selected).filter((i) => i.clip.id > 0) // 저장 중인 임시 클립 제외

      if (!ctrl && key === 'c') {
        setTool((t) => (t === 'slice' ? 'select' : 'slice'))
      } else if (key === 'escape') {
        setTool('select')
        setSelected(new Set())
      } else if ((key === 'delete' || key === 'backspace') && items.length > 0) {
        e.preventDefault()
        onClipBatch({ delete: items.map((i) => i.clip.id) })
        setSelected(new Set())
      } else if (ctrl && key === 'a') {
        e.preventDefault()
        setSelected(new Set(tracks.flatMap((t) => t.clips.map((c) => c.id)).filter((id) => id > 0)))
      } else if (ctrl && (key === 'c' || key === 'x') && items.length > 0) {
        e.preventDefault()
        clipboard.current = copySelection(items)
        if (key === 'x') {
          onClipBatch({ delete: items.map((i) => i.clip.id) })
          setSelected(new Set())
        }
      } else if (ctrl && key === 'v' && clipboard.current) {
        e.preventDefault()
        onClipBatch({ create: paste(clipboard.current, startTick, new Set(tracks.map((t) => t.id))) })
      } else if (ctrl && key === 'b' && items.length > 0) {
        e.preventDefault()
        const copies = groupDuplicate(items, stemsById, tempo.bpm, snapTicks)
        onClipBatch({ create: copies.map((c) => ({ track_id: tracks[c.trackIndex].id, ...c.fields })) })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [tracks, selected, stemsById, tempo.bpm, snapTicks, startTick, onClipBatch])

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

  /** y 위치의 트랙 순서 (위아래 끝 트랙을 넘어가면 끝 트랙) */
  const trackIndexAt = (y: number) => Math.min(Math.max(trackIndexAtY(y, trackHeight), 0), tracks.length - 1)

  /** 범위 선택 사각형 → 선택된 클립 id */
  function idsInMarquee(m: Marquee) {
    return clipsInRect(tracks, stemsById, tempo.bpm, {
      tick0: xToTick(m.x0, pxPerTick, scrollLeft),
      tick1: xToTick(m.x1, pxPerTick, scrollLeft),
      track0: trackIndexAt(m.y0),
      track1: trackIndexAt(m.y1),
    }).filter((id) => id > 0)
  }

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

    // 눈금자 클릭: 메모 깃발이면 그 포스트잇 펼치기, 아니면 재생 위치 이동 (스냅 적용)
    if (y < RULER_HEIGHT) {
      const memoId = memoAt(showMemos ? props.memos : [], x, y, pxPerTick, scrollLeft)
      if (memoId !== null) {
        props.onMemoSelect(memoId)
      } else {
        props.onMemoSelect(null)
        props.onSeek(snap(xToTick(x, pxPerTick, scrollLeft), snapTicks))
      }
      return
    }
    if (props.selectedMemoId !== null) props.onMemoSelect(null) // 플레이리스트를 만지면 펼친 포스트잇은 접는다

    const hit = hitAt(x, y)

    // Ctrl + 드래그: 범위 선택 / Ctrl + 클릭: 클립 하나 선택에 넣기·빼기
    if (e.ctrlKey || e.metaKey) {
      drag.current = { kind: 'marquee', x0: x, y0: y, clickedId: hit?.clip.id ?? null }
      e.currentTarget.setPointerCapture(e.pointerId)
      return
    }

    if (tool === 'slice') {
      if (!hit) return
      const stem = stemsById.get(hit.clip.stem_id)!
      const result = splitClip(hit.clip, stem, snap(xToTick(x, pxPerTick, scrollLeft), snapTicks), tempo.bpm)
      if (result) {
        props.onClipBatch({
          update: [{ id: hit.clip.id, ...result.left }],
          create: [{ track_id: hit.clip.track_id, ...result.right }],
        })
      }
      return
    }

    if (!hit) {
      setSelected(new Set())
      return
    }

    // 선택된 클립을 잡으면 선택 묶음 전체를, 아니면 그 클립 하나를
    const group = selected.has(hit.clip.id) ? selected : new Set([hit.clip.id])
    if (group !== selected) setSelected(group)
    const items = locate(tracks, group).filter((i) => i.clip.id > 0)
    const anchor = items.find((i) => i.clip.id === hit.clip.id)!
    const kind =
      hit.zone === 'left' ? 'trim-left' : hit.zone === 'right' ? 'trim-right' : e.shiftKey ? 'copy' : 'move'
    drag.current = { kind, items, anchor, startX: x }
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
      } else if (e.ctrlKey || e.metaKey) {
        canvas.style.cursor = 'crosshair'
      } else {
        canvas.style.cursor = !hit ? 'default' : hit.zone === 'body' ? (e.shiftKey ? 'copy' : 'grab') : 'ew-resize'
      }
      return
    }

    if (d.kind === 'marquee') {
      if (Math.abs(x - d.x0) < DRAG_THRESHOLD_PX && Math.abs(y - d.y0) < DRAG_THRESHOLD_PX) return
      const m = { x0: d.x0, y0: Math.max(d.y0, RULER_HEIGHT), x1: x, y1: Math.max(y, RULER_HEIGHT) }
      setMarquee(m)
      setSelected(new Set(idsInMarquee(m))) // 끄는 동안에도 선택되는 클립이 바로 보이게
      return
    }

    const deltaTracks = trackIndexAt(y) - d.anchor.trackIndex
    if (Math.abs(x - d.startX) < DRAG_THRESHOLD_PX && deltaTracks === 0) {
      setPreview(null)
      return
    }
    const delta = (x - d.startX) / pxPerTick
    const trackIdAt = (index: number) => tracks[index].id

    switch (d.kind) {
      case 'move': {
        canvas.style.cursor = 'grabbing'
        const placements = groupMove(d.items, d.anchor, delta, deltaTracks, snapTicks, tracks.length)
        setPreview({
          kind: 'move',
          placements: placements.map((p) => ({ clipId: p.clipId, trackId: trackIdAt(p.trackIndex), start_tick: p.start_tick })),
        })
        break
      }
      case 'copy': {
        canvas.style.cursor = 'copy'
        const copies = groupCopy(d.items, d.anchor, delta, deltaTracks, snapTicks, tracks.length)
        setPreview(
          copies ? { kind: 'copy', copies: copies.map((c) => ({ trackId: trackIdAt(c.trackIndex), clip: c.fields })) } : null,
        )
        break
      }
      case 'trim-left':
      case 'trim-right': {
        const edge = d.kind === 'trim-left' ? 'left' : 'right'
        setPreview({
          kind: 'trim',
          patches: groupTrim(d.items, d.anchor, edge, delta, snapTicks, stemsById, tempo.bpm),
        })
        break
      }
    }
  }

  /** 마우스를 놓으면 미리보기대로 한 번에 저장한다 */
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
    if (!d) return

    if (d.kind === 'marquee') {
      if (!marquee && d.clickedId !== null) {
        // Ctrl + 클릭: 그 클립만 선택에 넣거나 빼기
        const next = new Set(selected)
        if (next.has(d.clickedId)) next.delete(d.clickedId)
        else next.add(d.clickedId)
        setSelected(next)
      }
      setMarquee(null)
      return
    }

    if (!p) {
      // 움직이지 않고 클릭만 했으면 그 클립 하나만 선택
      setSelected(new Set([d.anchor.clip.id]))
      return
    }

    const before = new Map(d.items.map((i) => [i.clip.id, i.clip]))
    if (p.kind === 'move') {
      const update: BatchUpdate[] = []
      for (const m of p.placements) {
        const clip = before.get(m.clipId)!
        const change: BatchUpdate = { id: m.clipId }
        if (m.trackId !== clip.track_id) change.track_id = m.trackId
        if (m.start_tick !== clip.start_tick) change.start_tick = m.start_tick
        if (Object.keys(change).length > 1) update.push(change)
      }
      if (update.length > 0) props.onClipBatch({ update })
    } else if (p.kind === 'copy') {
      props.onClipBatch({ create: p.copies.map((c) => ({ track_id: c.trackId, ...c.clip })) })
    } else {
      props.onClipBatch({ update: p.patches.map((t) => ({ id: t.clipId, ...t.patch })) })
    }
  }

  function onPointerCancel() {
    pan.current = null
    drag.current = null
    setPreview(null)
    setMarquee(null)
  }

  /** 오른쪽 클릭: 누른 클립 하나만 삭제 (선택 전체 삭제는 Delete / Ctrl+X) */
  function onContextMenu(e: MouseEvent<HTMLCanvasElement>) {
    e.preventDefault()
    const { x, y } = localPoint(e)
    const hit = hitAt(x, y)
    if (!hit) return
    props.onClipBatch({ delete: [hit.clip.id] })
    if (selected.has(hit.clip.id)) {
      const next = new Set(selected)
      next.delete(hit.clip.id)
      setSelected(next)
    }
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
        <div className="history-buttons">
          <button onClick={props.onUndo} disabled={!props.canUndo} aria-label="되돌리기" title="되돌리기 (Ctrl+Z)">
            <UndoIcon />
          </button>
          <button onClick={props.onRedo} disabled={!props.canRedo} aria-label="다시 하기" title="다시 하기 (Ctrl+Shift+Z)">
            <UndoIcon redo />
          </button>
        </div>
        <div className="tools" role="radiogroup" aria-label="도구">
          <button role="radio" aria-checked={tool === 'select'} className={tool === 'select' ? 'active' : ''} onClick={() => setTool('select')}>
            선택
          </button>
          <button role="radio" aria-checked={tool === 'slice'} className={tool === 'slice' ? 'active' : ''} onClick={() => setTool('slice')}>
            자르기 (C)
          </button>
        </div>
        {selectedClips.length > 0 && (
          <StretchModeSelect
            modes={selectedClips.map((c) => c.stretch_mode)}
            missingBpm={selectedClips.some((c) => stemsById.get(c.stem_id)?.bpm == null)}
            onChange={(mode) =>
              props.onClipBatch({
                update: selectedClips.filter((c) => c.stretch_mode !== mode).map((c) => ({ id: c.id, stretch_mode: mode })),
              })
            }
          />
        )}
        {selectedClips.length > 0 && (
          <PitchControl
            values={selectedClips.map((c) => c.pitch_semitones ?? 0)}
            onChange={(pitch) =>
              props.onClipBatch({
                update: selectedClips
                  .filter((c) => c.pitch_semitones !== pitch(c.pitch_semitones ?? 0))
                  .map((c) => ({ id: c.id, pitch_semitones: pitch(c.pitch_semitones ?? 0) })),
              })
            }
          />
        )}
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
        <button
          className={`memo-toggle ${showMemos ? 'active' : ''}`}
          aria-pressed={showMemos}
          onClick={() => {
            setShowMemos((s) => !s)
            setDraft(null)
          }}
          title={showMemos ? '메모 포스트잇 숨기기 (클립 편집할 때)' : '메모 포스트잇 보이기'}
        >
          메모 {showMemos ? '숨기기' : '보기'}
          {!showMemos && props.memos.length > 0 && <span className="memo-count">{props.memos.length}</span>}
        </button>
        <span className="hint" title={HINT}>
          {HINT}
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
                  onToggle={() => props.onTrackStates(toggleTrack(track))}
                  onSolo={() => props.onTrackStates(soloTrack(tracks, track.id))}
                  onToggleLock={() => props.onTrackStates(toggleLock(track))}
                  onChange={(patch) => props.onTrackChange(track, patch)}
                  onDelete={() => props.onDeleteTrack(track)}
                  fxOpen={props.fxTrackId === track.id}
                  effectsAllowed={props.effectsAllowed}
                  onToggleEffects={() => props.onToggleEffects(track)}
                  ringModActive={props.ringModActive}
                  onToggleSidechain={() => props.onToggleSidechain(track)}
                  onToggleRingMod={() => props.onToggleRingMod(track)}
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
            onDoubleClick={(e) => {
              // 빈 곳 더블클릭: 그 자리에 포스트잇 붙이기 (눈금자면 프로젝트 전체 메모, 트랙 줄이면 그 트랙)
              const { x, y } = localPoint(e)
              if (memoAt(props.memos, x, y, pxPerTick, scrollLeft) !== null || hitAt(x, y)) return
              const index = trackIndexAtY(y, trackHeight)
              setShowMemos(true)
              setDraft({
                tick: snap(xToTick(x, pxPerTick, scrollLeft), snapTicks),
                track_id: y < RULER_HEIGHT ? null : (tracks[index]?.id ?? null),
              })
            }}
          />
          {showMemos && view.height > RULER_HEIGHT && (
            <StickyLayer
              memos={props.memos}
              tracks={tracks}
              tempo={tempo}
              view={{ pxPerTick, scrollLeft, scrollTop, trackHeight, width: view.width, height: view.height - RULER_HEIGHT }}
              snapTicks={snapTicks}
              selectedId={props.selectedMemoId}
              draft={draft}
              target={props.memoTarget}
              translating={props.translating}
              onDraftDone={(memo) => {
                if (memo && draft) props.onMemoCreate({ ...draft, ...memo })
                setDraft(null)
              }}
              onMove={(memo, to) => props.onMemoUpdate(memo, to)}
              onUpdate={props.onMemoUpdate}
              onDelete={props.onMemoDelete}
              onTranslate={props.onMemoTranslate}
              onSelect={props.onMemoSelect}
              onSeek={props.onSeek}
            />
          )}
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

const STRETCH_LABELS: Record<StretchMode, string> = {
  none: '끔',
  resample: '리샘플',
  stretch: '스트레치',
}

/** 선택한 클립들의 템포 맞춤 방식. 스템 BPM이 없는 클립이 섞여 있으면 '끔'만 고를 수 있다 */
function StretchModeSelect({
  modes,
  missingBpm,
  onChange,
}: {
  modes: StretchMode[]
  missingBpm: boolean
  onChange: (mode: StretchMode) => void
}) {
  const common = modes.every((m) => m === modes[0]) ? modes[0] : null
  return (
    <label
      className="stretch-mode"
      title={
        missingBpm
          ? '선택한 클립 중 원래 BPM이 없는 스템이 있어요. 왼쪽 스템 목록에서 BPM을 먼저 입력하세요'
          : '선택한 클립을 프로젝트 BPM에 맞추는 방식 (스템의 원래 BPM 기준) · 리샘플: 피치도 같이 바뀜 · 스트레치: 피치 유지'
      }
    >
      템포 맞춤
      <select value={common ?? ''} onChange={(e) => onChange(e.target.value as StretchMode)}>
        {common === null && (
          <option value="" disabled>
            여러 가지
          </option>
        )}
        {(Object.keys(STRETCH_LABELS) as StretchMode[]).map((mode) => (
          <option key={mode} value={mode} disabled={mode !== 'none' && missingBpm}>
            {STRETCH_LABELS[mode]}
            {mode !== 'none' && missingBpm ? ' (BPM 필요)' : ''}
          </option>
        ))}
      </select>
    </label>
  )
}

/** 피치 범위 (반음). 서버와 같은 값 */
const PITCH_LIMIT = 24

/**
 * 선택한 클립들의 피치 (반음). − / + 는 모두 같이 반음씩, 가운데를 누르면 0으로.
 * 여러 클립의 값이 다르면 각자 반음씩 움직인다
 */
function PitchControl({ values, onChange }: { values: number[]; onChange: (next: (current: number) => number) => void }) {
  const common = values.every((v) => v === values[0]) ? values[0] : null
  const clamp = (v: number) => Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, v))
  const step = (delta: number) => (e: MouseEvent) => onChange((v) => clamp(Math.round(v) + delta * (e.shiftKey ? 12 : 1)))
  return (
    <div className="pitch-control" role="group" aria-label="피치 (반음)" title="피치 (반음). 길이는 그대로. Shift+누르기: 한 옥타브">
      <span className="pitch-label">피치</span>
      <button onClick={step(-1)} aria-label="반음 내리기" disabled={values.every((v) => v <= -PITCH_LIMIT)}>
        −
      </button>
      <button className="pitch-value" onClick={() => onChange(() => 0)} title="눌러서 0으로">
        {common === null ? '여러 값' : formatPitch(common)}
      </button>
      <button onClick={step(1)} aria-label="반음 올리기" disabled={values.every((v) => v >= PITCH_LIMIT)}>
        +
      </button>
    </div>
  )
}
