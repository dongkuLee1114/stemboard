export type Plan = 'free' | 'pro'

/** 백엔드 StemOut과 같은 모양 */
export interface Stem {
  id: number
  original_filename: string
  sample_rate: number
  channels: number
  frames: number
  subtype: string
  size_bytes: number
  duration_sec: number
  bpm: number | null
  project_id: number
  created_at: string
}

export interface Project {
  id: number
  name: string
  bpm: number
  time_sig_num: number
  time_sig_den: number
  created_at: string
  updated_at: string
}

export type StretchMode = 'none' | 'resample' | 'stretch'

/** 백엔드 ClipOut과 같은 모양 */
export interface Clip {
  id: number
  track_id: number
  stem_id: number
  start_tick: number
  offset_frames: number
  length_frames: number
  stretch_mode: StretchMode
}

export interface Track {
  id: number
  project_id: number
  name: string
  position: number
  gain_db: number
  pan: number
  muted: boolean
  solo: boolean
  clips: Clip[]
}

export interface ProjectDetail extends Project {
  stems: Stem[]
  tracks: Track[]
}

export class ApiError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/** FastAPI 오류 응답({ detail: "..." })에서 사람이 읽을 메시지를 꺼낸다 */
async function errorMessage(res: Response): Promise<string> {
  try {
    const body = await res.json()
    if (typeof body.detail === 'string') return body.detail
  } catch {
    // JSON이 아닌 응답 (서버 다운 등)
  }
  return `요청 실패 (${res.status})`
}

/** 응답이 실패면 ApiError를 던지고, 성공이면 JSON을 돌려준다 */
async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init)
  if (!res.ok) throw new ApiError(res.status, await errorMessage(res))
  return res.json()
}

const json = (body: unknown): RequestInit => ({
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

export const createProject = (name: string, bpm = 120) =>
  request<Project>('/api/projects', { method: 'POST', ...json({ name, bpm }) })

export const getProject = (id: number) => request<ProjectDetail>(`/api/projects/${id}`)

export function uploadStem(projectId: number, file: File, plan: Plan): Promise<Stem> {
  const form = new FormData()
  form.append('file', file)
  return request<Stem>(`/api/projects/${projectId}/stems`, {
    method: 'POST',
    body: form,
    headers: { 'X-Plan': plan }, // 임시: 로그인 구현 전까지 플랜을 헤더로 전달
  })
}

export const stemAudioUrl = (id: number) => `/api/stems/${id}/audio`