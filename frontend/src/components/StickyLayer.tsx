import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import type { LangCode, Memo, MemoPatch, Track } from '../api'
import { STICKY, dropTarget, placeStickies, targetFor, type StickyView, type TargetSetting } from '../memos'
import { memoColor } from '../timeline/draw'
import type { Tempo } from '../timeline/time'
import { MemoCard } from './MemoCard'

/** 새로 붙일 포스트잇 (빈 곳 더블클릭) */
export interface StickyDraft {
  tick: number
  track_id: number | null
}

interface Props {
  memos: Memo[]
  tracks: Pick<Track, 'id' | 'name'>[]
  tempo: Tempo
  view: StickyView
  snapTicks: number
  selectedId: number | null
  draft: StickyDraft | null
  target: TargetSetting
  translating: Set<number>
  onDraftDone: (memo: { text: string; todo: boolean } | null) => void
  onMove: (memo: Memo, to: { tick: number; track_id: number | null }) => void
  onUpdate: (memo: Memo, patch: MemoPatch) => void
  onDelete: (memo: Memo) => void
  onTranslate: (memo: Memo, lang: LangCode) => void
  /** 포스트잇을 펼침 (null이면 모두 접음) */
  onSelect: (memoId: number | null) => void
  onSeek: (tick: number) => void
}

/** 펼친 포스트잇에 필요한 대략의 높이. 아래 공간이 이보다 적으면 위로 펼친다 */
const EXPANDED_ROOM = 200

/** 끄는 중으로 보기 시작하는 거리 (px). 이보다 적게 움직이면 '클릭'(펼치기/접기) */
const DRAG_THRESHOLD = 4

type Drag = { memo: Memo; startX: number; startY: number; x0: number; y0: number; dx: number; dy: number; moved: boolean }

/**
 * 플레이리스트 위에 붙는 포스트잇 층 (눈금자 바로 아래부터).
 * 접힌 포스트잇: 끌어서 옮기기 · 클릭해서 펼치기. 펼친 포스트잇: 머리줄을 끌어서 옮기기.
 */
export function StickyLayer(props: Props) {
  const { view, selectedId } = props
  const trackIds = props.tracks.map((t) => t.id)
  const [drag, setDrag] = useState<Drag | null>(null)
  const layerRef = useRef<HTMLDivElement>(null)

  // 펼친 포스트잇 밖을 누르면 접는다 (플레이리스트를 다시 만질 때)
  const { onSelect } = props
  useEffect(() => {
    if (selectedId === null) return
    const onDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement
      // 플레이리스트 캔버스는 직접 처리한다 (깃발 클릭으로 다른 메모를 펼치는 경우 등)
      if (target.closest('.sticky, .memo-panel, .playlist-canvas')) return
      onSelect(null)
    }
    window.addEventListener('pointerdown', onDown)
    return () => window.removeEventListener('pointerdown', onDown)
  }, [selectedId, onSelect])

  const placed = placeStickies(props.memos, trackIds, view)
  const trackName = (id: number | null) => props.tracks.find((t) => t.id === id)?.name

  function startDrag(e: ReactPointerEvent<HTMLElement>, memo: Memo, x: number, y: number) {
    if (e.button !== 0) return
    if ((e.target as HTMLElement).closest('button, input, textarea, select')) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    setDrag({ memo, startX: e.clientX, startY: e.clientY, x0: x, y0: y, dx: 0, dy: 0, moved: false })
  }

  function moveDrag(e: ReactPointerEvent<HTMLElement>) {
    if (!drag) return
    const dx = e.clientX - drag.startX
    const dy = e.clientY - drag.startY
    setDrag({ ...drag, dx, dy, moved: drag.moved || Math.hypot(dx, dy) > DRAG_THRESHOLD })
  }

  function endDrag(e: ReactPointerEvent<HTMLElement>) {
    if (!drag) return
    setDrag(null)
    if (!drag.moved) {
      // 클릭: 펼치기 ↔ 접기
      onSelect(selectedId === drag.memo.id ? null : drag.memo.id)
      return
    }
    // 놓은 곳: 포스트잇 왼쪽 위 모서리(=메모 위치) 기준, 줄은 마우스가 있는 곳
    const rect = layerRef.current!.getBoundingClientRect()
    const to = dropTarget(drag.x0 + drag.dx, e.clientY - rect.top, trackIds, view, props.snapTicks)
    if (to.tick !== drag.memo.tick || to.track_id !== drag.memo.track_id) props.onMove(drag.memo, to)
  }

  return (
    <div ref={layerRef} className="sticky-layer" style={{ width: view.width, height: view.height }}>
      {placed.map(({ memo, x, y, pinned }) => {
        const expanded = memo.id === selectedId
        const dragging = drag?.memo.id === memo.id && drag.moved
        const left = dragging ? drag.x0 + drag.dx : x
        const top = dragging ? drag.y0 + drag.dy : y
        // 펼쳤을 때 아래 공간이 모자라면 위로 펼친다 (아래쪽 트랙 메모)
        const flipUp = expanded && top + EXPANDED_ROOM > view.height && top > view.height / 2
        const firstLine = memo.text.split('\n')[0]
        return (
          <div
            key={memo.id}
            data-memo-id={memo.id}
            className={[
              'sticky',
              expanded ? 'expanded' : '',
              memo.todo ? (memo.done ? 'done' : 'todo') : 'note',
              pinned ? 'pinned' : '',
              dragging ? 'dragging' : '',
            ].join(' ')}
            style={
              {
                left: Math.min(left, Math.max(0, view.width - (expanded ? 280 : 60))),
                ...(flipUp ? { bottom: view.height - top - STICKY.height } : { top }),
                '--sticky': memoColor(memo),
              } as unknown as CSSProperties
            }
            onPointerDown={expanded ? undefined : (e) => startDrag(e, memo, x, y)}
            onPointerMove={expanded ? undefined : moveDrag}
            onPointerUp={expanded ? undefined : endDrag}
            onPointerCancel={() => setDrag(null)}
            title={expanded ? undefined : `${memo.author}: ${memo.text}\n클릭: 펼치기 · 끌기: 옮기기`}
          >
            {expanded ? (
              <>
                <div
                  className="sticky-grip"
                  onPointerDown={(e) => startDrag(e, memo, x, y)}
                  onPointerMove={moveDrag}
                  onPointerUp={endDrag}
                  title="끌어서 옮기기 · 클릭해서 접기"
                />
                <MemoCard
                  memo={memo}
                  tempo={props.tempo}
                  trackName={trackName(memo.track_id)}
                  target={targetFor(memo.text, props.target)}
                  translating={props.translating.has(memo.id)}
                  onUpdate={(patch) => props.onUpdate(memo, patch)}
                  onDelete={() => props.onDelete(memo)}
                  onTranslate={(lang) => props.onTranslate(memo, lang)}
                  onSeek={() => props.onSeek(memo.tick)}
                />
              </>
            ) : (
              <>
                {memo.todo && (
                  <input
                    type="checkbox"
                    className="memo-done"
                    checked={memo.done}
                    aria-label={memo.done ? '완료 취소' : '완료'}
                    onChange={(e) => props.onUpdate(memo, { done: e.target.checked })}
                  />
                )}
                <span className="sticky-text">{firstLine}</span>
              </>
            )}
          </div>
        )
      })}
      {props.draft && (
        <DraftSticky
          key={`${props.draft.tick}:${props.draft.track_id}`}
          draft={props.draft}
          trackIds={trackIds}
          view={view}
          onDone={props.onDraftDone}
        />
      )}
    </div>
  )
}

/** 빈 곳을 더블클릭하면 생기는 새 포스트잇: 바로 입력하고 Ctrl+Enter(또는 바깥 클릭)로 붙인다 */
function DraftSticky({
  draft,
  trackIds,
  view,
  onDone,
}: {
  draft: StickyDraft
  trackIds: number[]
  view: StickyView
  onDone: (memo: { text: string; todo: boolean } | null) => void
}) {
  const [text, setText] = useState('')
  const [todo, setTodo] = useState(false)
  const finished = useRef(false)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  // 더블클릭이 끝난 다음 프레임에 커서를 둔다 (포스트잇 층이 막 나타난 경우에도 확실히)
  useEffect(() => {
    const frame = requestAnimationFrame(() => inputRef.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [])
  const row = draft.track_id === null ? -1 : trackIds.indexOf(draft.track_id)
  const left = draft.tick * view.pxPerTick - view.scrollLeft
  // 쓰는 동안은 그 줄 맨 위에 크게 (붙이고 나면 줄 아래쪽으로 간다)
  const top = row < 0 ? STICKY.pinnedTop : Math.max(0, row * view.trackHeight - view.scrollTop + 4)
  // 한 번만 (Ctrl+Enter 뒤에 사라지면서 생기는 blur로 두 번 붙지 않게)
  const finish = (cancel = false) => {
    if (finished.current) return
    finished.current = true
    onDone(!cancel && text.trim() ? { text: text.trim(), todo } : null)
  }

  return (
    <div
      className={`sticky expanded draft ${todo ? 'todo' : 'note'}`}
      style={{ left, top, '--sticky': todo ? '#3ecfcf' : '#e6d34a' } as CSSProperties}
      onBlur={(e) => {
        // 포스트잇 안의 다른 칸으로 옮긴 거면 그대로, 바깥으로 나가면 붙이기(비어 있으면 취소)
        if (!e.currentTarget.contains(e.relatedTarget as Node)) finish()
      }}
    >
      <textarea
        ref={inputRef}
        value={text}
        rows={3}
        maxLength={2000}
        placeholder="메모… (Ctrl+Enter 붙이기 · Esc 취소)"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault()
            finish()
          } else if (e.key === 'Escape') {
            finish(true)
          }
        }}
      />
      <label className="memo-todo-toggle">
        <input type="checkbox" checked={todo} onChange={(e) => setTodo(e.target.checked)} />할 일
      </label>
    </div>
  )
}
