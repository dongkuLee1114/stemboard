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
  /** 마스터 볼륨 (dB, -60 ~ +6) */
  master_gain_db: number
  /** 링 모듈레이션 사이드체인 (Pro): 켜짐 */
  rm_on: boolean
  /** Dry/Wet (0 ~ 1) */
  rm_mix: number
  /** 모듈레이터 크기 (dB, 0 ~ 24) */
  rm_drive_db: number
  /** 모듈레이터 로우패스 (Hz, 20000이면 사실상 끔) */
  rm_lpf_hz: number
  /** 정류한 SC 엔벨로프 Attack (ms, 0이면 즉시) */
  rm_attack_ms: number
  /** 정류한 SC 엔벨로프 Release (ms, 0이면 즉시) */
  rm_release_ms: number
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

export type EffectType = 'eq' | 'compressor'

export type EqBandType = 'low_cut' | 'low_shelf' | 'peak' | 'notch' | 'high_shelf' | 'high_cut'

/** 백엔드 EqBand와 같은 모양 */
export interface EqBand {
  on: boolean
  type: EqBandType
  freq_hz: number
  /** Peak·Shelf에서만 쓰임 */
  gain_db: number
  /** Shelf에서는 안 쓰임 */
  q: number
}

/** 8밴드 파라메트릭 EQ (백엔드 EqParams) */
export interface EqParams {
  bands: EqBand[]
}

/** 백엔드 CompressorParams와 같은 모양 */
export interface CompressorParams {
  threshold_db: number
  ratio: number
  attack_ms: number
  release_ms: number
  knee_db: number
  makeup_db: number
}

interface EffectBase {
  id: number
  track_id: number
  /** 0부터. 작은 번호부터 차례로 소리가 통과한다 */
  position: number
  enabled: boolean
}

/** 백엔드 EffectOut과 같은 모양. 종류(type)에 따라 설정값(params) 모양이 다르다 */
export type Effect =
  | (EffectBase & { type: 'eq'; params: EqParams })
  | (EffectBase & { type: 'compressor'; params: CompressorParams })

export type EffectParams = EqParams | CompressorParams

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
  /** SC: 이 트랙의 소리를 링 모듈레이터 입력으로 보냄 (Pro) */
  sidechain: boolean
  /** RM: 이 트랙이 링 모듈레이션을 받음 (Pro, 기본 켜짐) */
  ring_mod: boolean
  clips: Clip[]
  effects: Effect[]
}

export type LangCode = 'ko' | 'en' | 'ja'

export interface MemoTranslation {
  lang: LangCode
  text: string
}

/** 백엔드 MemoOut과 같은 모양: 타임라인 위치에 남기는 메모 (할 일이면 완료 체크) */
export interface Memo {
  id: number
  project_id: number
  /** 특정 트랙에 대한 메모면 그 트랙, 아니면 null (프로젝트 전체) */
  track_id: number | null
  tick: number
  author: string
  text: string
  todo: boolean
  done: boolean
  created_at: string
  updated_at: string
  /** 지금 내용 기준으로 이미 해 둔 번역 */
  translations: MemoTranslation[]
}

export interface ProjectDetail extends Project {
  stems: Stem[]
  tracks: Track[]
  memos: Memo[]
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
  if (!res.ok) {
    if (res.status === 401) await checkInviteRequired(res.clone())
    throw new ApiError(res.status, await errorMessage(res))
  }
  if (res.status === 204) return undefined as T
  return res.json()
}

// ---------- 초대 코드 (배포 서버 접근 제한) ----------

/** 서버가 "초대 코드가 필요하다"고 답하면 inviteEvents에 이 이벤트를 보낸다 → 코드 입력 화면이 뜬다 */
export const INVITE_REQUIRED_EVENT = 'invite-required'
export const inviteEvents = new EventTarget()

async function checkInviteRequired(res: Response) {
  try {
    const body = await res.json()
    if (body.code === 'invite_required') inviteEvents.dispatchEvent(new Event(INVITE_REQUIRED_EVENT))
  } catch {
    // JSON이 아니면 초대 코드와 무관한 401
  }
}

export interface InviteStatus {
  /** 이 서버가 초대 코드를 요구하는지 */
  required: boolean
  /** 이 브라우저가 이미 코드를 입력했는지 */
  ok: boolean
}

export const getInviteStatus = () => request<InviteStatus>('/api/invite')

/** 맞으면 서버가 쿠키를 준다 (이후 요청은 자동으로 통과) */
export const enterInvite = (code: string) => request<void>('/api/invite', { method: 'POST', ...json({ code }) })

const json = (body: unknown): RequestInit => ({
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

export const createProject = (name: string, bpm = 120) =>
  request<Project>('/api/projects', { method: 'POST', ...json({ name, bpm }) })

export const getProject = (id: number) => request<ProjectDetail>(`/api/projects/${id}`)

export type ProjectPatch = Partial<
  Pick<
    Project,
    | 'name'
    | 'bpm'
    | 'time_sig_num'
    | 'time_sig_den'
    | 'master_gain_db'
    | 'rm_on'
    | 'rm_mix'
    | 'rm_drive_db'
    | 'rm_lpf_hz'
    | 'rm_attack_ms'
    | 'rm_release_ms'
  >
>

/** 링 모듈레이션 설정(rm_*)은 Pro 전용이라 플랜을 같이 보낸다 */
export const updateProject = (id: number, patch: ProjectPatch, plan: Plan = 'free') =>
  request<Project>(`/api/projects/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'X-Plan': plan },
    body: JSON.stringify(patch),
  })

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

/** 스템 삭제. 이 스템을 쓰는 클립도 함께 지워진다 */
export const deleteStem = (stemId: number) => request<void>(`/api/stems/${stemId}`, { method: 'DELETE' })

export interface StemsDeleted {
  stems: number
  clips: number
  tracks: number
}

/** 프로젝트의 스템 전체 삭제 (클립도 전부). withTracks면 트랙도 지운다 */
export const deleteAllStems = (projectId: number, withTracks: boolean) =>
  request<StemsDeleted>(`/api/projects/${projectId}/stems?with_tracks=${withTracks}`, { method: 'DELETE' })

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

export type TrackPatch = Partial<
  Pick<Track, 'name' | 'position' | 'gain_db' | 'pan' | 'muted' | 'locked' | 'sidechain' | 'ring_mod'>
>

/** sidechain·ring_mod는 Pro 전용이라 플랜을 같이 보낸다 */
export const updateTrack = (trackId: number, patch: TrackPatch, plan: Plan = 'free') =>
  request<Track>(`/api/tracks/${trackId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'X-Plan': plan },
    body: JSON.stringify(patch),
  })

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

// ---------- 이펙트 ----------

// 임시: 로그인 구현 전까지 플랜을 헤더로 전달
const planHeader = (plan: Plan) => ({ 'X-Plan': plan })

const jsonWithPlan = (body: unknown, plan: Plan): RequestInit => ({
  headers: { 'Content-Type': 'application/json', ...planHeader(plan) },
  body: JSON.stringify(body),
})

/** 트랙 맨 아래에 이펙트 추가 (Pro 전용). params를 안 주면 기본값 */
export const addEffect = (trackId: number, type: EffectType, plan: Plan, params?: Partial<EffectParams>) =>
  request<Effect>(`/api/tracks/${trackId}/effects`, {
    method: 'POST',
    ...jsonWithPlan(params ? { type, params } : { type }, plan),
  })

/** params는 보낸 키만 바뀐다 (EQ는 bands 8개를 통째로) */
export type EffectPatch = { enabled?: boolean; params?: Partial<EqParams> | Partial<CompressorParams> }

/** 켜기/끄기·설정값 바꾸기 (Pro 전용). params는 보낸 값만 바뀐다 */
export const updateEffect = (effectId: number, patch: EffectPatch, plan: Plan) =>
  request<Effect>(`/api/effects/${effectId}`, { method: 'PATCH', ...jsonWithPlan(patch, plan) })

/** 이펙트 빼기 (Free도 가능) */
export const deleteEffect = (effectId: number) => request<void>(`/api/effects/${effectId}`, { method: 'DELETE' })

/** 순서 바꾸기 (Free도 가능). 트랙의 이펙트 id 전부를 원하는 순서대로 */
export const reorderEffects = (trackId: number, ids: number[]) =>
  request<Effect[]>(`/api/tracks/${trackId}/effects/order`, { method: 'PUT', ...json({ ids }) })

// ---------- 메모 ----------

export type NewMemo = Pick<Memo, 'tick' | 'author' | 'text'> & Partial<Pick<Memo, 'track_id' | 'todo'>>

export const createMemo = (projectId: number, body: NewMemo) =>
  request<Memo>(`/api/projects/${projectId}/memos`, { method: 'POST', ...json(body) })

export type MemoPatch = Partial<Pick<Memo, 'tick' | 'track_id' | 'text' | 'todo' | 'done'>>

export const updateMemo = (memoId: number, patch: MemoPatch) =>
  request<Memo>(`/api/memos/${memoId}`, { method: 'PATCH', ...json(patch) })

export const deleteMemo = (memoId: number) => request<void>(`/api/memos/${memoId}`, { method: 'DELETE' })

export interface TranslationResult {
  memo_id: number
  lang: LangCode
  text: string
  /** true면 저장해 둔 번역 (Gemini를 다시 부르지 않음) */
  cached: boolean
}

/** 번역을 기다리는 최대 시간. 서버는 Gemini를 20초까지 기다리니 그보다 조금 길게 */
export const TRANSLATE_TIMEOUT_MS = 30_000

/**
 * 메모 번역 (서버가 Gemini를 부른다. 키는 서버에만 있음).
 * 응답이 끝내 안 오면 '번역 중…'에 멈춰 있지 않도록 시간 제한을 둔다.
 */
export async function translateMemo(memoId: number, target: LangCode, timeoutMs = TRANSLATE_TIMEOUT_MS) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await request<TranslationResult>(`/api/memos/${memoId}/translations`, {
      method: 'POST',
      ...json({ target }),
      signal: controller.signal,
    })
  } catch (err) {
    if (controller.signal.aborted) {
      throw new ApiError(
        0,
        `번역 응답이 없어요 (${timeoutMs / 1000}초). 백엔드 터미널에 오류가 있는지 확인하고 다시 시도해주세요`,
      )
    }
    throw err
  } finally {
    clearTimeout(timer)
  }
}
