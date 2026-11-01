import { useRef, useState, type ChangeEvent, type DragEvent } from 'react'
import { stemAudioUrl, uploadStem, type Plan, type Stem } from '../api'
import { stemHue } from '../timeline/draw'
import { STEM_DRAG_TYPE } from './Playlist'
import { formatBitDepth, formatDuration, formatSampleRate } from '../format'

interface Props {
  projectId: number
  stems: Stem[]
  plan: Plan
  onUploaded: (stem: Stem) => void
  onPlace: (stem: Stem) => void
}

type Pending =
  | { key: number; file: File; status: 'uploading' }
  | { key: number; file: File; status: 'error'; message: string }

export function StemBrowser({ projectId, stems, plan, onUploaded, onPlace }: Props) {
  const [pending, setPending] = useState<Pending[]>([])
  const [dragging, setDragging] = useState(false)
  const nextKey = useRef(0)

  /** 파일 하나 올리기. 실패하면 목록에 남겨서 '다시 시도'할 수 있게 한다 */
  async function uploadOne(file: File, key: number) {
    setPending((prev) => [...prev.filter((p) => p.key !== key), { key, file, status: 'uploading' }])
    try {
      const stem = await uploadStem(projectId, file, plan)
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

      {pending.map((p) => (
        <div key={p.key} className={`pending ${p.status}`}>
          <div className="stem-name">{p.file.name}</div>
          <div className="stem-meta">{p.status === 'uploading' ? '업로드 중…' : p.message}</div>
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
            </div>
            <div className="stem-meta">
              {formatSampleRate(stem.sample_rate)} · {formatBitDepth(stem.subtype)} ·{' '}
              {formatDuration(stem.duration_sec)}
              {stem.bpm !== null && ` · ${stem.bpm} BPM`}
            </div>
            <audio controls preload="none" src={stemAudioUrl(stem.id)} />
          </li>
        ))}
      </ul>
      {stems.length === 0 && pending.length === 0 && <p className="empty">아직 스템이 없어요</p>}
    </aside>
  )
}
