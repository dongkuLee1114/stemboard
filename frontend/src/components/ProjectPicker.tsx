import { useEffect, useState, type FormEvent } from 'react'
import { createProject, deleteProject, listProjects, type ProjectSummary } from '../api'
import { goToPicker, goToProject } from '../currentProject'
import { TrashIcon } from './icons'

interface Props {
  /** 작업 화면에서 열었을 때 지금 프로젝트 (목록에서 표시) */
  currentId?: number
  /** 주소의 프로젝트가 없었을 때 그 번호 (안내 문구) */
  notFoundId?: number
  /** 있으면 닫기 버튼을 보여준다 (작업 화면 위에 띄웠을 때) */
  onClose?: () => void
}

/** 프로젝트 고르기: 목록 · 새로 만들기 · 지우기 */
export function ProjectPicker({ currentId, notFoundId, onClose }: Props) {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmId, setConfirmId] = useState<number | null>(null)

  useEffect(() => {
    let alive = true
    listProjects()
      .then((list) => alive && setProjects(list))
      .catch((err) => alive && setError(err instanceof Error ? err.message : '목록을 불러오지 못했어요'))
    return () => {
      alive = false
    }
  }, [])

  // 바깥(작업 화면 위에 띄운 경우)에서 Esc로 닫기
  useEffect(() => {
    if (!onClose) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  async function create(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    try {
      const created = await createProject(name.trim() || '새 프로젝트')
      goToProject(created.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : '만들지 못했어요')
      setBusy(false)
    }
  }

  async function remove(p: ProjectSummary) {
    if (confirmId !== p.id) {
      setConfirmId(p.id) // 첫 번째 누름: 확인 단계
      return
    }
    setConfirmId(null)
    try {
      await deleteProject(p.id)
      if (p.id === currentId) return goToPicker()
      setProjects((list) => list?.filter((x) => x.id !== p.id) ?? null)
    } catch (err) {
      setError(err instanceof Error ? err.message : '지우지 못했어요')
    }
  }

  return (
    <div className={`picker ${onClose ? 'overlay' : ''}`} onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <section className="picker-card" role="dialog" aria-label="프로젝트">
        <header className="picker-head">
          <h1>{onClose ? '프로젝트' : 'Stemboard'}</h1>
          {onClose && (
            <button className="fx-close" onClick={onClose} aria-label="닫기" title="닫기 (Esc)">
              ✕
            </button>
          )}
        </header>

        {notFoundId !== undefined && (
          <p className="picker-notice" role="alert">
            프로젝트 #{notFoundId}를 찾을 수 없어요. 지워졌거나 주소가 틀렸을 수 있어요.
          </p>
        )}

        <form className="picker-new" onSubmit={create}>
          <input
            value={name}
            maxLength={100}
            placeholder="새 프로젝트 이름"
            aria-label="새 프로젝트 이름"
            onChange={(e) => setName(e.target.value)}
          />
          <button type="submit" disabled={busy}>
            {busy ? '만드는 중…' : '새로 만들기'}
          </button>
        </form>

        {error && (
          <p className="picker-error" role="alert">
            {error}
          </p>
        )}

        <ul className="picker-list" aria-label="프로젝트 목록">
          {projects === null && !error && <li className="picker-empty">불러오는 중…</li>}
          {projects?.length === 0 && <li className="picker-empty">아직 프로젝트가 없어요. 위에서 새로 만들어보세요</li>}
          {projects?.map((p) => (
            <li key={p.id} className={`picker-item ${p.id === currentId ? 'current' : ''}`} data-project-id={p.id}>
              <button className="picker-open" onClick={() => (p.id === currentId ? onClose?.() : goToProject(p.id))}>
                <span className="picker-name">{p.name}</span>
                <span className="picker-meta">
                  {summaryText(p)} · {formatDate(p.created_at)}
                  {p.id === currentId && ' · 지금 열린 프로젝트'}
                </span>
              </button>
              {confirmId === p.id ? (
                <span className="picker-confirm">
                  <button className="danger" onClick={() => void remove(p)}>
                    삭제
                  </button>
                  <button onClick={() => setConfirmId(null)}>취소</button>
                </span>
              ) : (
                <button
                  className="icon-button picker-delete"
                  onClick={() => void remove(p)}
                  aria-label={`${p.name} 삭제`}
                  title="프로젝트 삭제 (스템·트랙·메모 모두)"
                >
                  <TrashIcon />
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}

function summaryText(p: ProjectSummary): string {
  if (p.stem_count + p.track_count + p.memo_count === 0) return '비어 있음'
  const parts = [`스템 ${p.stem_count}`, `트랙 ${p.track_count}`]
  if (p.memo_count > 0) parts.push(`메모 ${p.memo_count}`)
  return parts.join(' · ')
}

function formatDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
