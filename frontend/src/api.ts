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
  /** 잠금: 다른 트랙을 솔로해도 자동으로 꺼지지 않음 */
  locked: boolean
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

/** 응답이 실패면 ApiError를 던지고, 성공이면 JSON을 돌려준다 (204 No Content면 undefined) */
async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const method = init?.method ?? 'GET'
  let res: Response
  try {
    res = await fetch(url, init)
  } catch {
    // 연결 자체가 안 됨 (백엔드 재시작 중이거나 꺼져 있음)
    if (method === 'GET') {
      // 조회는 몇 번 해도 결과가 같으니 잠깐 기다렸다 한 번 더 시도
      await new Promise((r) => setTimeout(r, 800))
      try {
        res = await fetch(url, init)
      } catch {
        throw new ApiError(0, '서버에 연결하지 못했습니다. 백엔드 서버가 켜져 있는지 확인해주세요')
      }
    } else {
      throw new ApiError(0, '서버에 연결하지 못해 저장되지 않았습니다. 잠시 후 다시 시도해주세요')
    }
  }
  if (!res.ok) throw new ApiError(res.status, await errorMessage(res))
  if (res.status === 204) return undefined as T
  return res.json()
}

const json = (body: unknown): RequestInit => ({
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

export const createProject = (name: string, bpm = 120) =>
  request<Project>('/api/projects', { method: 'POST', ...json({ name, bpm }) })

export const getProject = (id: number) => request<ProjectDetail>(`/api/projects/${id}`)

export type ProjectPatch = Partial<Pick<Project, 'name' | 'bpm' | 'time_sig_num' | 'time_sig_den'>>

export const updateProject = (id: number, patch: ProjectPatch) =>
  request<Project>(`/api/projects/${id}`, { method: 'PATCH', ...json(patch) })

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

export interface Peaks {
  samplesPerPeak: number
  /** [min0, max0, min1, max1, ...] (-127 ~ 127) */
  data: Int8Array
}

/**
 * 파형 그리기용 피크 데이터 (서버가 미리 계산해 둔 작은 바이너리).
 * 주소에 스템 생성 시각을 붙여서, DB 초기화로 같은 번호가 다른 스템에 다시 쓰여도
 * 브라우저에 남은 예전 스템의 데이터가 섞이지 않게 한다.
 */
export async function fetchPeaks(stem: Pick<Stem, 'id' | 'created_at'>): Promise<Peaks> {
  const version = encodeURIComponent(stem.created_at)
  const res = await fetch(`/api/stems/${stem.id}/peaks?v=${version}`)
  if (!res.ok) throw new ApiError(res.status, await errorMessage(res))
  return {
    samplesPerPeak: Number(res.headers.get('X-Samples-Per-Peak')),
    data: new Int8Array(await res.arrayBuffer()),
  }
}

// ---------- 트랙 · 클립 ----------

export const createTrack = (projectId: number, name?: string) =>
  request<Track>(`/api/projects/${projectId}/tracks`, { method: 'POST', ...json(name ? { name } : {}) })

export type TrackPatch = Partial<Pick<Track, 'name' | 'position' | 'gain_db' | 'pan' | 'muted' | 'locked'>>

export const updateTrack = (trackId: number, patch: TrackPatch) =>
  request<Track>(`/api/tracks/${trackId}`, { method: 'PATCH', ...json(patch) })

/** 여러 트랙의 켜짐/꺼짐·잠금을 한 번에 (솔로). 전부 저장되거나 전부 실패한다 */
export const updateTrackStates = (
  projectId: number,
  changes: { id: number; muted?: boolean; locked?: boolean }[],
) => request<Track[]>(`/api/projects/${projectId}/tracks`, { method: 'PATCH', ...json(changes) })

export type NewClip = Pick<Clip, 'stem_id' | 'start_tick'> &
  Partial<Pick<Clip, 'offset_frames' | 'length_frames' | 'stretch_mode'>>

export const createClip = (trackId: number, body: NewClip) =>
  request<Clip>(`/api/tracks/${trackId}/clips`, { method: 'POST', ...json(body) })

export type ClipPatch = Partial<
  Pick<Clip, 'track_id' | 'start_tick' | 'offset_frames' | 'length_frames' | 'stretch_mode'>
>

export const updateClip = (clipId: number, patch: ClipPatch) =>
  request<Clip>(`/api/clips/${clipId}`, { method: 'PATCH', ...json(patch) })

export type BatchCreate = NewClip & { track_id: number }
export type BatchUpdate = ClipPatch & { id: number }

export interface ClipBatchInput {
  create: BatchCreate[]
  update: BatchUpdate[]
  delete: number[]
}

export interface ClipBatchResult {
  created: Clip[] // 보낸 create 순서 그대로
  updated: Clip[]
  deleted: number[]
}

/** 여러 클립을 한 번에 만들기·바꾸기·지우기. 전부 저장되거나 전부 실패한다 */
export const clipBatch = (projectId: number, body: ClipBatchInput) =>
  request<ClipBatchResult>(`/api/projects/${projectId}/clips/batch`, { method: 'POST', ...json(body) })

export const deleteClip = (clipId: number) =>
  request<void>(`/api/clips/${clipId}`, { method: 'DELETE' })
