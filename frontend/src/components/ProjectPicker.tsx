import { useEffect, useState, type FormEvent } from 'react'
import { createProject, deleteProject, leaveProject, listProjects, type ProjectSummary } from '../api'
import { goToPicker, goToProject } from '../currentProject'
import { TrashIcon } from './icons'

interface Props {
  /** 작업 화면에서 열었을 때 지금 프로젝트 (목록에서 표시) */
  currentId?: number
  /** 위쪽 안내 (주소의 프로젝트를 열 수 없었을 때 등) */
  notice?: string
  /** 있으면 닫기 버튼을 보여준다 (작업 화면 위에 띄웠을 때) */
  onClose?: () => void
}

/** 프로젝트 고르기: 내 프로젝트 · 공유받은 프로젝트 · 새로 만들기 · 지우기(내 것) / 목록에서 빼기(공유받은 것) */
export function ProjectPicker({ currentId, notice, onClose }: Props) {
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
      await (p.role === 'owner' ? deleteProject(p.id) : leaveProject(p.id))
      if (p.id === currentId) return goToPicker()
      setProjects((list) => list?.filter((x) => x.id !== p.id) ?? null)
    } catch (err) {
      setError(err instanceof Error ? err.message : '지우지 못했어요')
    }
  }

  const rowProps = {
    currentId,
    confirmId,
    onOpen: (p: ProjectSummary) => (p.id === currentId ? onClose?.() : goToProject(p.id)),
    onRemove: (p: ProjectSummary) => void remove(p),
    onCancel: () => setConfirmId(null),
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

        {notice && (
          <p className="picker-notice" role="alert">
            {notice}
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

        <div className="picker-list">
          {projects === null && !error && <p className="picker-empty">불러오는 중…</p>}
          {projects !== null && (
            <>
              <ProjectGroup
                title="내 프로젝트"
                empty="아직 프로젝트가 없어요. 위에서 새로 만들어보세요"
                items={projects.filter((p) => p.role === 'owner')}
                {...rowProps}
              />
              {projects.some((p) => p.role === 'member') && (
                <ProjectGroup title="공유받은 프로젝트" items={projects.filter((p) => p.role === 'member')} {...rowProps} />
              )}
            </>
          )}
        </div>
      </section>
    </div>
  )
}

interface GroupProps {
  title: string
  empty?: string
  items: ProjectSummary[]
  currentId?: number
  confirmId: number | null
  onOpen: (p: ProjectSummary) => void
  onRemove: (p: ProjectSummary) => void
  onCancel: () => void
}

function ProjectGroup({ title, empty, items, currentId, confirmId, onOpen, onRemove, onCancel }: GroupProps) {
  return (
    <section className="picker-group" aria-label={title}>
      <h2>{title}</h2>
      <ul>
        {items.length === 0 && empty && <li className="picker-empty">{empty}</li>}
        {items.map((p) => {
          const mine = p.role === 'owner'
          return (
            <li key={p.id} className={`picker-item ${p.id === currentId ? 'current' : ''}`} data-project-id={p.id}>
              <button className="picker-open" onClick={() => onOpen(p)}>
                <span className="picker-name">{p.name}</span>
                <span className="picker-meta">
                  {!mine && p.owner_name && `${p.owner_name}님의 프로젝트 · `}
                  {summaryText(p)} · {formatDate(p.created_at)}
                  {p.id === currentId && ' · 지금 열린 프로젝트'}
                </span>
              </button>
              {confirmId === p.id ? (
                <span className="picker-confirm">
                  <button className="danger" onClick={() => onRemove(p)}>
                    {mine ? '삭제' : '빼기'}
                  </button>
                  <button onClick={onCancel}>취소</button>
                </span>
              ) : (
                <button
                  className="icon-button picker-delete"
                  onClick={() => onRemove(p)}
                  aria-label={mine ? `${p.name} 삭제` : `${p.name} 목록에서 빼기`}
                  title={mine ? '프로젝트 삭제 (스템·트랙·메모 모두)' : '내 목록에서 빼기 (프로젝트는 그대로, 링크로 다시 들어올 수 있어요)'}
                >
                  {mine ? <TrashIcon /> : <span aria-hidden>✕</span>}
                </button>
              )}
            </li>
          )
        })}
      </ul>
    </section>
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
