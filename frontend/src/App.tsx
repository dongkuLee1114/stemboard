import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react'
import { ApiError, createProject, getProject, stemAudioUrl, uploadStem, type Plan, type Stem } from './api'
import { loadProjectId, saveProjectId } from './currentProject'
import { formatBitDepth, formatChannels, formatDuration, formatSampleRate, formatSize } from './format'
import './App.css'

type Entry =
  | { key: number; filename: string; status: 'uploading' }
  | { key: number; filename: string; status: 'done'; stem: Stem }
  | { key: number; filename: string; status: 'error'; message: string }

function App() {
  const [plan, setPlan] = useState<Plan>('free')
  const [entries, setEntries] = useState<Entry[]>([])
  const [dragging, setDragging] = useState(false)
  const nextKey = useRef(0)
  const projectId = useRef<number | null>(loadProjectId())

  // 이전에 쓰던 프로젝트가 있으면 그 스템 목록을 불러온다 (새로고침해도 목록 유지)
  useEffect(() => {
    const id = projectId.current
    if (id === null) return
    let cancelled = false // 개발 모드에서 effect가 두 번 실행돼도 목록이 중복되지 않게

    getProject(id)
      .then((project) => {
        if (cancelled) return
        const loaded: Entry[] = project.stems
          .toReversed() // 최신 업로드가 위로
          .map((stem) => ({ key: nextKey.current++, filename: stem.original_filename, status: 'done', stem }))
        // 불러오는 사이에 시작된 업로드가 있을 수 있으니, 덮어쓰지 않고 뒤에 붙인다
        setEntries((prev) => [...prev, ...loaded])
      })
      .catch((err) => {
        // 프로젝트가 지워졌으면 기억을 지우고, 다음 업로드 때 새로 만든다
        if (err instanceof ApiError && err.status === 404) {
          projectId.current = null
          saveProjectId(null)
        }
      })

    return () => {
      cancelled = true
    }
  }, [])

  /** 프로젝트가 없으면 첫 업로드 때 만든다 */
  async function ensureProject(): Promise<number> {
    if (projectId.current === null) {
      const project = await createProject('My Project')
      projectId.current = project.id
      saveProjectId(project.id)
    }
    return projectId.current
  }

  const replace = (next: Entry) =>
    setEntries((prev) => prev.map((e) => (e.key === next.key ? next : e)))

  async function handleFiles(files: FileList | null) {
    if (!files) return
    // 여러 파일을 고르면 하나씩 순서대로 올린다 (서버·브라우저 부담을 줄이기 위해)
    for (const file of Array.from(files)) {
      const key = nextKey.current++
      const filename = file.name
      setEntries((prev) => [{ key, filename, status: 'uploading' }, ...prev])
      try {
        const stem = await uploadStem(await ensureProject(), file, plan)
        replace({ key, filename, status: 'done', stem })
      } catch (err) {
        const message = err instanceof Error ? err.message : '알 수 없는 오류'
        replace({ key, filename, status: 'error', message })
      }
    }
  }
  function onDrop(e: DragEvent) {
    e.preventDefault()
    setDragging(false)
    void handleFiles(e.dataTransfer.files)
  }

  function onPick(e: ChangeEvent<HTMLInputElement>) {
    void handleFiles(e.target.files)
    e.target.value = '' // 같은 파일을 다시 골라도 동작하도록 초기화
  }

  return (
    <main className="app">
      <header className="app-header">
        <h1>web-daw</h1>
        <div className="plan-toggle" role="radiogroup" aria-label="플랜">
          {(['free', 'pro'] as const).map((p) => (
            <button
              key={p}
              role="radio"
              aria-checked={plan === p}
              className={plan === p ? 'active' : ''}
              onClick={() => setPlan(p)}
            >
              {p === 'free' ? 'Free' : 'Pro'}
            </button>
          ))}
        </div>
      </header>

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
        <strong>WAV 파일을 끌어다 놓거나 클릭해서 선택</strong>
        <span>
          {plan === 'free'
            ? 'Free: 44.1kHz · 16/24-bit WAV'
            : 'Pro: 최대 192kHz · 32-bit float까지'}
        </span>
      </label>

      <ul className="stem-list">
        {entries.map((entry) => (
          <li key={entry.key} className={`stem ${entry.status}`}>
            <div className="stem-name">{entry.filename}</div>

            {entry.status === 'uploading' && <div className="stem-meta">업로드 중…</div>}

            {entry.status === 'error' && <div className="stem-meta">{entry.message}</div>}

            {entry.status === 'done' && (
              <>
                <div className="stem-meta">
                  {formatSampleRate(entry.stem.sample_rate)} · {formatBitDepth(entry.stem.subtype)} ·{' '}
                  {formatChannels(entry.stem.channels)} · {formatDuration(entry.stem.duration_sec)} ·{' '}
                  {formatSize(entry.stem.size_bytes)}
                </div>
                <audio controls preload="none" src={stemAudioUrl(entry.stem.id)} />
              </>
            )}
          </li>
        ))}
      </ul>
    </main>
  )
}

export default App