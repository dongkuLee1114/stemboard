import { useEffect, useState } from 'react'
import type { LangCode, Memo, MemoPatch } from '../api'
import { LANG_LABELS } from '../memos'
import { formatBarBeat, type Tempo } from '../timeline/time'
import { TrashIcon } from './icons'

export interface MemoCardProps {
  memo: Memo
  tempo: Tempo
  trackName: string | undefined
  target: LangCode
  translating: boolean
  onUpdate: (patch: MemoPatch) => void
  onDelete: () => void
  onTranslate: (lang: LangCode) => void
  onSeek: () => void
  /** 처음부터 번역을 펼쳐 둘지 */
  showTranslationInitially?: boolean
}

/** 메모 하나의 내용: 위치·작성자·도구, 본문(수정), 번역. 오른쪽 목록과 플레이리스트 포스트잇이 같이 쓴다 */
export function MemoCard({
  memo,
  tempo,
  trackName,
  target,
  translating,
  onUpdate,
  onDelete,
  onTranslate,
  onSeek,
  showTranslationInitially = false,
}: MemoCardProps) {
  const [editing, setEditing] = useState<string | null>(null)
  const [armed, setArmed] = useState(false)
  const [showTranslation, setShowTranslation] = useState(showTranslationInitially)
  const translation = memo.translations.find((t) => t.lang === target)

  useEffect(() => {
    if (!armed) return
    const timer = setTimeout(() => setArmed(false), 3000)
    return () => clearTimeout(timer)
  }, [armed])

  function save() {
    const body = editing?.trim()
    if (body && body !== memo.text) onUpdate({ text: body })
    setEditing(null)
  }

  function translate() {
    if (translation) {
      setShowTranslation((s) => !s)
    } else {
      setShowTranslation(true)
      onTranslate(target)
    }
  }

  return (
    <>
      <div className="memo-meta">
        <button className="memo-pos" onClick={onSeek} title="이 위치로 재생 시작 위치 옮기기">
          {formatBarBeat(memo.tick, tempo)}
        </button>
        <span className="memo-author-name">{memo.author}</span>
        {trackName && <span className="memo-track">· {trackName}</span>}
        <span className="memo-tools">
          <button
            onClick={(e) => {
              e.stopPropagation()
              translate()
            }}
            disabled={translating}
            title={translation ? (showTranslation ? '번역 숨기기' : '번역 보기') : `${LANG_LABELS[target]}로 번역`}
          >
            {translating ? '번역 중…' : translation && showTranslation ? '원문만' : '번역'}
          </button>
          <button onClick={() => setEditing(memo.text)} title="고치기">
            수정
          </button>
          {armed ? (
            <button className="danger-button" onClick={onDelete} title="한 번 더 누르면 지워져요">
              삭제
            </button>
          ) : (
            <button onClick={() => setArmed(true)} aria-label="메모 삭제" title="삭제">
              <TrashIcon />
            </button>
          )}
        </span>
      </div>

      {editing !== null ? (
        <div className="memo-edit">
          <textarea
            autoFocus
            value={editing}
            rows={3}
            maxLength={2000}
            onChange={(e) => setEditing(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault()
                save()
              } else if (e.key === 'Escape') {
                setEditing(null)
              }
            }}
          />
          <div className="memo-compose-row">
            <button className="memo-add" onClick={save}>
              저장
            </button>
            <button onClick={() => setEditing(null)}>취소</button>
          </div>
        </div>
      ) : (
        <div className="memo-body">
          {memo.todo && (
            <input
              type="checkbox"
              className="memo-done"
              checked={memo.done}
              aria-label={memo.done ? '완료 취소' : '완료'}
              onChange={(e) => onUpdate({ done: e.target.checked })}
              onClick={(e) => e.stopPropagation()}
            />
          )}
          <p className="memo-text">{memo.text}</p>
        </div>
      )}

      {showTranslation && translation && editing === null && (
        <div className="memo-translation" lang={translation.lang}>
          <span className="memo-translation-label">{LANG_LABELS[translation.lang]}</span>
          <p>{translation.text}</p>
        </div>
      )}
    </>
  )
}
