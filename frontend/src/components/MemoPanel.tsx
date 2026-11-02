import { useEffect, useRef, useState } from 'react'
import type { LangCode, Memo, MemoPatch, Track } from '../api'
import { LANG_LABELS, sortMemos, targetFor, type TargetSetting } from '../memos'
import { memoColor } from '../timeline/draw'
import { formatBarBeat, type Tempo } from '../timeline/time'
import { MemoCard, type MemoCardProps } from './MemoCard'

export interface NewMemoInput {
  text: string
  todo: boolean
  track_id: number | null
}

interface Props {
  memos: Memo[]
  tracks: Pick<Track, 'id' | 'name'>[]
  tempo: Tempo
  /** 새 메모가 들어갈 위치 (재생 시작 위치) */
  draftTick: number
  selectedId: number | null
  author: string
  onAuthorChange: (name: string) => void
  target: TargetSetting
  onTargetChange: (target: TargetSetting) => void
  /** 번역 중인 메모 */
  translating: Set<number>
  onAdd: (memo: NewMemoInput) => void
  onUpdate: (memo: Memo, patch: MemoPatch) => void
  onDelete: (memo: Memo) => void
  onTranslate: (memo: Memo, target: LangCode) => void
  onSelect: (memoId: number) => void
  onSeek: (tick: number) => void
  onClose: () => void
}

/** 오른쪽 메모 패널: 타임라인 위치별 메모·할 일, 번역 */
export function MemoPanel(props: Props) {
  const { memos, tempo, selectedId } = props
  const [text, setText] = useState('')
  const [todo, setTodo] = useState(false)
  const [trackId, setTrackId] = useState<number | null>(null)
  const [filter, setFilter] = useState<'all' | 'open'>('all')
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const listRef = useRef<HTMLUListElement>(null)

  // 눈금자에서 깃발을 누르면 그 메모가 보이게
  useEffect(() => {
    if (selectedId === null) return
    listRef.current?.querySelector(`[data-memo-id="${selectedId}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [selectedId])

  function submit() {
    const body = text.trim()
    if (!body) return
    props.onAdd({ text: body, todo, track_id: trackId })
    setText('')
  }

  const shown = sortMemos(memos).filter((m) => filter === 'all' || (m.todo && !m.done))
  const trackName = (id: number | null) => props.tracks.find((t) => t.id === id)?.name

  return (
    <aside className="memo-panel" aria-label="메모">
      <header className="memo-head">
        <strong>메모</strong>
        <div className="memo-filter" role="radiogroup" aria-label="보기">
          {(['all', 'open'] as const).map((f) => (
            <button key={f} role="radio" aria-checked={filter === f} className={filter === f ? 'active' : ''} onClick={() => setFilter(f)}>
              {f === 'all' ? `전체 ${memos.length}` : `할 일 ${memos.filter((m) => m.todo && !m.done).length}`}
            </button>
          ))}
        </div>
        <button className="fx-close" onClick={props.onClose} aria-label="메모 패널 닫기" title="닫기">
          ✕
        </button>
      </header>

      <div className="memo-compose">
        <textarea
          ref={inputRef}
          value={text}
          rows={3}
          maxLength={2000}
          placeholder={`${formatBarBeat(props.draftTick, tempo)} 위치에 메모 남기기… (Ctrl+Enter)`}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault()
              submit()
            }
          }}
        />
        <div className="memo-compose-row">
          <input
            className="memo-author"
            value={props.author}
            maxLength={40}
            placeholder="이름"
            aria-label="작성자 이름"
            onChange={(e) => props.onAuthorChange(e.target.value)}
          />
          <select value={trackId ?? ''} aria-label="트랙" onChange={(e) => setTrackId(e.target.value ? Number(e.target.value) : null)}>
            <option value="">전체</option>
            {props.tracks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <label className="memo-todo-toggle">
            <input type="checkbox" checked={todo} onChange={(e) => setTodo(e.target.checked)} />할 일
          </label>
          <button className="memo-add" disabled={!text.trim()} onClick={submit}>
            추가
          </button>
        </div>
        <div className="memo-compose-row memo-translate-setting">
          <span>번역</span>
          <select value={props.target} aria-label="번역할 언어" onChange={(e) => props.onTargetChange(e.target.value as TargetSetting)}>
            <option value="auto">자동 (한국어 ↔ English)</option>
            {(Object.keys(LANG_LABELS) as LangCode[]).map((l) => (
              <option key={l} value={l}>
                {LANG_LABELS[l]}로
              </option>
            ))}
          </select>
          <span className="memo-powered">Gemini</span>
        </div>
      </div>

      <ul ref={listRef} className="memo-list">
        {shown.length === 0 && (
          <li className="memo-empty">
            {filter === 'open' ? '남은 할 일이 없어요' : '눈금자를 더블클릭하거나 위 칸에 써서 메모를 남겨보세요'}
          </li>
        )}
        {shown.map((m) => (
          <MemoItem
            key={m.id}
            memo={m}
            tempo={tempo}
            selected={m.id === selectedId}
            trackName={trackName(m.track_id)}
            target={targetFor(m.text, props.target)}
            translating={props.translating.has(m.id)}
            onUpdate={(patch) => props.onUpdate(m, patch)}
            onDelete={() => props.onDelete(m)}
            onTranslate={(lang) => props.onTranslate(m, lang)}
            onSelect={() => props.onSelect(m.id)}
            onSeek={() => props.onSeek(m.tick)}
          />
        ))}
      </ul>
    </aside>
  )
}

interface ItemProps extends MemoCardProps {
  selected: boolean
  onSelect: () => void
}

function MemoItem({ selected, onSelect, ...card }: ItemProps) {
  return (
    <li
      data-memo-id={card.memo.id}
      className={`memo ${selected ? 'selected' : ''} ${card.memo.todo && card.memo.done ? 'done' : ''}`}
      style={{ borderLeftColor: memoColor(card.memo) }}
      onClick={onSelect}
    >
      <MemoCard {...card} />
    </li>
  )
}
