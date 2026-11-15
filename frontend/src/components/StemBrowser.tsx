import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react'
import { stemAudioUrl, uploadStem, type Plan, type Stem, type UploadProgress } from '../api'
import { stemHue } from '../timeline/draw'
import { STEM_DRAG_TYPE } from './Playlist'
import { formatBitDepth, formatDuration, formatSampleRate } from '../format'
import { TrashIcon } from './icons'
import { guessBpm, parseBpmInput } from '../stemBpm'

interface Props {
  projectId: number
  stems: Stem[]
  plan: Plan
  onUploaded: (stem: Stem) => void
  onPlace: (stem: Stem) => void
  /** 스템마다 몇 개의 클립이 쓰고 있는지 (삭제 안내용) */
  clipCounts: Map<number, number>
  /** 스템 하나 삭제 (그 스템의 클립도 함께) */
  onDelete: (stem: Stem) => void
  /** 전체 삭제. withTracks면 트랙도 지운다 */
  onDeleteAll: (withTracks: boolean) => void
  /** 스템의 원래 BPM (null이면 지우기) */
  onBpmChange: (stem: Stem, bpm: number | null) => void
}

/** 휴지통을 한 번 누르면 '삭제' 확인 상태가 되고, 이 시간 안에 한 번 더 눌러야 지워진다 */
const CONFIRM_MS = 3000

type Pending =
  | { key: number; file: File; status: 'uploading'; progress?: UploadProgress }
  | { key: number; file: File; status: 'error'; message: string }

export function StemBrowser({
  projectId,
  stems,
  plan,
  onUploaded,
  onPlace,
  clipCounts,
  onDelete,
  onDeleteAll,
  onBpmChange,
}: Props) {
  const [pending, setPending] = useState<Pending[]>([])
  const [dragging, setDragging] = useState(false)
  const nextKey = useRef(0)
  /** 한 번 눌러서 '삭제' 확인을 기다리는 스템 */
  const [armed, setArmed] = useState<number | null>(null)
  const [confirmAll, setConfirmAll] = useState(false)
  const [withTracks, setWithTracks] = useState(false)

  useEffect(() => {
    if (armed === null) return
    const timer = setTimeout(() => setArmed(null), CONFIRM_MS)
    return () => clearTimeout(timer)
  }, [armed])

  const totalClips = [...clipCounts.values()].reduce((a, b) => a + b, 0)

  /** 파일 하나 올리기. 실패하면 목록에 남겨서 '다시 시도'할 수 있게 한다 */
  async function uploadOne(file: File, key: number) {
    setPending((prev) => [...prev.filter((p) => p.key !== key), { key, file, status: 'uploading' }])
    try {
      const stem = await uploadStem(projectId, file, (progress) =>
        setPending((prev) => prev.map((p) => (p.key === key && p.status === 'uploading' ? { ...p, progress } : p))),
      )
      setPending((prev) => prev.filter((p) => p.key !== key)) // 성공하면 목록에서 빼고 스템 목록으로
      onUploaded(stem)
    } catch (err) {
      const message = err instanceof Error ? err.message : '알 수 없는 오류'
      setPending((prev) => prev.map((p) => (p.key === key ? { key, file, status: 'error', message } : p)))
    }
  }

  async function handleFiles(files: FileList | null) {
    if (!files) return
    for (const file of Array.from(files)) {
      await uploadOne(file, nextKey.current++)
    }
  }

  function onDrop(e: DragEvent) {
    e.preventDefault()
    setDragging(false)
    void handleFiles(e.dataTransfer.files)
  }

  function onPick(e: ChangeEvent<HTMLInputElement>) {
    void handleFiles(e.target.files)
    e.target.value = ''
  }

  return (
    <aside className="browser">
      <label
        className={`dropzone ${dragging ? 'dragging' : ''}`}
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <input type="file" accept=".wav,audio/wav" multiple onChange={onPick} hidden />
        <strong>WAV 업로드</strong>
        <span>{plan === 'free' ? '44.1kHz · 16/24-bit' : '최대 192kHz · 32-bit float'}</span>
      </label>

      {stems.length > 0 && (
        <div className="stem-tools">
          <span>스템 {stems.length}개</span>
          <button className="link danger" onClick={() => setConfirmAll(true)} disabled={confirmAll}>
            전체 삭제
          </button>
        </div>
      )}
      {confirmAll && stems.length > 0 && (
        <div className="confirm-box" role="alertdialog" aria-label="스템 전체 삭제">
          <p>
            스템 <strong>{stems.length}개</strong>와 클립 <strong>{totalClips}개</strong>를 모두 지워요. 되돌릴 수 없어요.
          </p>
          <label>
            <input type="checkbox" checked={withTracks} onChange={(e) => setWithTracks(e.target.checked)} />
            트랙도 지우기 (볼륨·팬·이펙트 설정 포함)
          </label>
          <div className="confirm-actions">
            <button
              className="danger-button"
              onClick={() => {
                onDeleteAll(withTracks)
                setConfirmAll(false)
                setWithTracks(false)
              }}
            >
              모두 삭제
            </button>
            <button onClick={() => setConfirmAll(false)}>취소</button>
          </div>
        </div>
      )}

      {pending.map((p) => (
        <div key={p.key} className={`pending ${p.status}`}>
          <div className="stem-name">{p.file.name}</div>
          <div className="stem-meta">{p.status === 'uploading' ? progressText(p.progress) : p.message}</div>
          {p.status === 'uploading' && (
            <div className="upload-bar" aria-hidden>
              <div
                className={p.progress?.phase === 'uploading' ? '' : 'indeterminate'}
                style={{ width: `${Math.round((p.progress?.phase === 'uploading' ? (p.progress.fraction ?? 0) : 1) * 100)}%` }}
              />
            </div>
          )}
          {p.status === 'error' && (
            <div className="pending-actions">
              <button className="link" onClick={() => void uploadOne(p.file, p.key)}>
                다시 시도
              </button>
              <button className="link" onClick={() => setPending((prev) => prev.filter((x) => x.key !== p.key))}>
                닫기
              </button>
            </div>
          )}
        </div>
      ))}

      <ul className="stem-list">
        {stems.map((stem) => (
          <li
            key={stem.id}
            className="stem"
            style={{ borderLeftColor: `hsl(${stemHue(stem.id)} 55% 50%)` }}
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData(STEM_DRAG_TYPE, String(stem.id))
              e.dataTransfer.effectAllowed = 'copy'
            }}
            title="플레이리스트로 끌어다 놓으세요"
          >
            <div className="stem-row">
              <div className="stem-name" title={stem.original_filename}>
                {stem.original_filename}
              </div>
              <button onClick={() => onPlace(stem)} title="선택한 트랙 끝에 배치">
                배치
              </button>
              {armed === stem.id ? (
                <button
                  className="danger-button stem-delete armed"
                  onClick={() => {
                    setArmed(null)
                    onDelete(stem)
                  }}
                  title="한 번 더 누르면 지워져요"
                >
                  삭제
                </button>
              ) : (
                <button
                  className="stem-delete"
                  onClick={() => setArmed(stem.id)}
                  aria-label={`${stem.original_filename} 삭제`}
                  title={
                    clipCounts.get(stem.id)
                      ? `삭제 (이 스템을 쓰는 클립 ${clipCounts.get(stem.id)}개도 함께 지워져요)`
                      : '삭제'
                  }
                >
                  <TrashIcon />
                </button>
              )}
            </div>
            <div className="stem-meta">
              {formatSampleRate(stem.sample_rate)} · {formatBitDepth(stem.subtype)} ·{' '}
              {formatDuration(stem.duration_sec)} · <StemBpmField stem={stem} onChange={(bpm) => onBpmChange(stem, bpm)} />
            </div>
            <audio controls preload="none" src={stemAudioUrl(stem.id)} />
          </li>
        ))}
      </ul>
      {stems.length === 0 && pending.length === 0 && <p className="empty">아직 스템이 없어요</p>}
    </aside>
  )
}

/**
 * 스템의 원래 BPM. 누르면 입력칸이 된다 (Enter/바깥 클릭 저장, Esc 취소, 비우면 지우기).
 * 템포 맞춤(리샘플·스트레치)은 이 값을 기준으로 프로젝트 BPM에 맞춘다
 */
function StemBpmField({ stem, onChange }: { stem: Stem; onChange: (bpm: number | null) => void }) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState('')
  const guess = stem.bpm === null ? guessBpm(stem.original_filename) : null

  if (!editing) {
    return (
      <button
        className={`stem-bpm ${stem.bpm === null ? 'unset' : ''}`}
        onClick={() => {
          setText(stem.bpm === null ? '' : String(stem.bpm))
          setEditing(true)
        }}
        title="이 스템의 원래 BPM (템포 맞춤의 기준). 눌러서 입력"
      >
        {stem.bpm === null ? 'BPM?' : `${stem.bpm} BPM`}
      </button>
    )
  }

  // Enter·바깥 클릭·Esc가 겹쳐 두 번 처리되지 않게
  const finish = (value: string | null) => {
    if (!editing) return
    setEditing(false)
    if (value === null) return // 취소
    const bpm = parseBpmInput(value)
    if (bpm !== undefined && bpm !== stem.bpm) onChange(bpm)
  }
  return (
    <input
      className="stem-bpm-input"
      autoFocus
      inputMode="decimal"
      value={text}
      placeholder={guess ? String(guess.bpm) : 'BPM'}
      aria-label={`${stem.original_filename} 원래 BPM`}
      onChange={(e) => setText(e.target.value)}
      onFocus={(e) => e.target.select()}
      onBlur={() => finish(text)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') finish(text.trim() === '' && guess ? String(guess.bpm) : text) // 비워 두면 제안값
        else if (e.key === 'Escape') finish(null)
      }}
    />
  )
}

function progressText(p: UploadProgress | undefined): string {
  if (!p || p.phase === 'reading') return '파일 읽는 중…'
  if (p.phase === 'saving') return '저장 중…'
  return `업로드 중… ${Math.round((p.fraction ?? 0) * 100)}%`
}
