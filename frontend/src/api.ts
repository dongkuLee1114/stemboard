import { localPeaks, rememberUpload } from './localStems'
import { analyzeWav, SAMPLES_PER_PEAK, type WavAnalysis } from './wav'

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
  /** 피치 (반음, −24~24). 길이는 그대로 두고 높이만 바꾼다 */
  pitch_semitones: number
}

export type EffectType = 'eq' | 'compressor' | 'delay' | 'reverb'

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

/** 딜레이 시간: 박자(D = 점음표, T = 셋잇단) 또는 free(ms) */
export type DelayTime =
  | '1/1'
  | '1/2'
  | '1/2D'
  | '1/2T'
  | '1/4'
  | '1/4D'
  | '1/4T'
  | '1/8'
  | '1/8D'
  | '1/8T'
  | '1/16'
  | '1/16D'
  | '1/16T'
  | '1/32'
  | 'free'

/** 백엔드 DelayParams와 같은 모양 */
export interface DelayParams {
  time: DelayTime
  /** time이 free일 때만 쓰임 */
  time_ms: number
  feedback_pct: number
  ping_pong: boolean
  low_cut_hz: number
  high_cut_hz: number
  mix_pct: number
}

/** virtualSpacer 리버브 (백엔드 ReverbParams와 같은 모양) */
export interface ReverbParams {
  room_size_pct: number
  decay_s: number
  pre_delay_ms: number
  low_cut_hz: number
  high_cut_hz: number
  width_pct: number
  /** 0 = 초기 반사만, 100 = 잔향 꼬리만 */
  early_late_pct: number
  mix_pct: number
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
  | (EffectBase & { type: 'delay'; params: DelayParams })
  | (EffectBase & { type: 'reverb'; params: ReverbParams })

export type EffectParams = EqParams | CompressorParams | DelayParams | ReverbParams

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
  return parseResponse<T>(res)
}

async function parseResponse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    if (res.status === 401) await checkLoginRequired(res.clone())
    throw new ApiError(res.status, await errorMessage(res))
  }
  if (res.status === 204) return undefined as T
  return res.json()
}

// ---------- 계정 (로그인) ----------

/** 서버가 "로그인이 필요하다"고 답하면(로그인이 만료됨 등) authEvents에 이 이벤트를 보낸다 → 로그인 화면 */
export const LOGIN_REQUIRED_EVENT = 'login-required'
export const authEvents = new EventTarget()

async function checkLoginRequired(res: Response) {
  try {
    const body = await res.json()
    if (body.code === 'login_required') authEvents.dispatchEvent(new Event(LOGIN_REQUIRED_EVENT))
  } catch {
    // JSON이 아니면 로그인과 무관한 401
  }
}

/** 로그인한 계정 (백엔드 UserOut) */
export interface AuthUser {
  id: number
  username: string
  /** 화면·메모 작성자에 보이는 이름 */
  display_name: string
  plan: Plan
  language: LangCode
}

/** 지금 로그인한 계정 (안 했으면 user: null) */
export const getMe = () => request<{ user: AuthUser | null }>('/api/auth/me')

/** 맞으면 서버가 로그인 쿠키를 준다 (이후 요청은 자동으로 이 계정) */
export const login = (username: string, password: string) =>
  request<AuthUser>('/api/auth/login', { method: 'POST', ...json({ username, password }) })

/** 서버의 로그인 기록을 지운다 (이 브라우저의 쿠키도 무효) */
export const logout = () => request<void>('/api/auth/logout', { method: 'POST' })

const json = (body: unknown): RequestInit => ({
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

export const createProject = (name: string, bpm = 120) =>
  request<Project>('/api/projects', { method: 'POST', ...json({ name, bpm }) })

export const getProject = (id: number) => request<ProjectDetail>(`/api/projects/${id}`)

/** 프로젝트 목록의 한 줄 */
export interface ProjectSummary {
  id: number
  name: string
  /** owner: 내가 만든 프로젝트 / member: 공유 링크로 들어온 프로젝트 */
  role: 'owner' | 'member'
  owner_name: string | null
  bpm: number
  stem_count: number
  track_count: number
  memo_count: number
  created_at: string
  updated_at: string
}

export const listProjects = () => request<ProjectSummary[]>('/api/projects')

/** 프로젝트 지우기 (만든 사람만) */
export const deleteProject = (id: number) => request<void>(`/api/projects/${id}`, { method: 'DELETE' })

/** 공유 링크의 키 (없으면 서버가 만든다) */
export const shareProject = (id: number) =>
  request<{ project_id: number; token: string }>(`/api/projects/${id}/share`, { method: 'POST' })

/** 공유 링크로 들어오기 → 이 계정이 공동 작업자가 된다 */
export const joinProject = (token: string) =>
  request<Project>('/api/projects/join', { method: 'POST', ...json({ token }) })

/** 공유받은 프로젝트를 내 목록에서 빼기 */
export const leaveProject = (id: number) => request<void>(`/api/projects/${id}/membership`, { method: 'DELETE' })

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

/** 링 모듈레이션 설정(rm_*)은 Pro 전용 (서버가 로그인한 계정의 플랜으로 확인) */
// ---------- 실시간 동기화 ----------

export interface Viewer {
  user_id: number
  display_name: string
}

/** 프로젝트 지문 + 지금 보는 사람들. since와 지문이 다르면 바뀐 프로젝트 전체도 온다 */
export interface LiveState {
  version: string
  viewers: Viewer[]
  project: ProjectDetail | null
}

export const getLive = (projectId: number, since: string | null) =>
  request<LiveState>(`/api/projects/${projectId}/live${since ? `?since=${encodeURIComponent(since)}` : ''}`)

/** 프로젝트 화면을 떠남 (페이지를 닫는 중에도 보내지도록 keepalive) */
export function leaveLive(projectId: number) {
  void fetch(`/api/projects/${projectId}/live`, { method: 'DELETE', keepalive: true }).catch(() => {})
}

export const updateProject = (id: number, patch: ProjectPatch) =>
  request<Project>(`/api/projects/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  })

// ---------- 스템 업로드 ----------
// 배포 서버(R2): 브라우저가 파일을 읽어 정보·파형을 구하고, R2에 바로 올린 뒤 서버에는 기록만 부탁한다.
// 로컬 개발(폴더 저장소)이나 직접 업로드가 안 될 때: 예전처럼 서버로 올린다.

export type UploadPhase = 'reading' | 'uploading' | 'saving'

export interface UploadProgress {
  phase: UploadPhase
  /** 올리는 중일 때 0~1 */
  fraction?: number
}

interface DirectUploadTicket {
  mode: 'upload' | 'exists' | 'server'
  url: string | null
  headers: Record<string, string>
}

export async function uploadStem(
  projectId: number,
  file: File,
  onProgress?: (p: UploadProgress) => void,
): Promise<Stem> {
  onProgress?.({ phase: 'reading' })
  let analysis: WavAnalysis
  try {
    analysis = await analyzeWav(file)
  } catch {
    // 브라우저가 못 읽는 파일 → 서버가 정확한 이유(WAV 아님 등)를 알려주게 예전 방식으로
    return uploadViaServer(projectId, file, onProgress)
  }
  const localPeakData: Peaks = { samplesPerPeak: SAMPLES_PER_PEAK, data: analysis.peakData }
  const { info } = analysis
  const body = {
    filename: file.name,
    size_bytes: file.size,
    sha256: analysis.sha256,
    sample_rate: info.sampleRate,
    channels: info.channels,
    frames: info.frames,
    subtype: info.subtype,
  }
  const base = `/api/projects/${projectId}/stems/direct`
  const ticket = await request<DirectUploadTicket>(base, { method: 'POST', ...json(body) })
  if (ticket.mode === 'server') return uploadViaServer(projectId, file, onProgress, localPeakData)

  if (ticket.mode === 'upload' && ticket.url) {
    onProgress?.({ phase: 'uploading', fraction: 0 })
    try {
      await sendWithProgress('PUT', ticket.url, file, ticket.headers, (f) => onProgress?.({ phase: 'uploading', fraction: f }))
    } catch (err) {
      // 저장소 설정(CORS 등) 문제로 직접 못 올리면, 느리더라도 서버를 거쳐 올린다
      console.warn('R2 직접 업로드 실패 → 서버를 거쳐 올립니다:', err)
      return uploadViaServer(projectId, file, onProgress, localPeakData)
    }
  }
  onProgress?.({ phase: 'saving' })
  const stem = await request<Stem>(`${base}/complete`, { method: 'POST', ...json({ ...body, peaks: analysis.peaks }) })
  rememberUpload(stem.id, file, localPeakData) // 배치·재생할 때 다시 받지 않게
  return stem
}

/** 예전 방식: 파일을 서버로 보낸다 (서버가 확인·파형 계산·저장) */
async function uploadViaServer(
  projectId: number,
  file: File,
  onProgress?: (p: UploadProgress) => void,
  localPeakData?: Peaks,
): Promise<Stem> {
  const form = new FormData()
  form.append('file', file)
  onProgress?.({ phase: 'uploading', fraction: 0 })
  let res: Response
  try {
    res = await sendWithProgress(
      'POST',
      `/api/projects/${projectId}/stems`,
      form,
      {},
      (f) => onProgress?.({ phase: f < 1 ? 'uploading' : 'saving', fraction: f }),
      true,
    )
  } catch {
    throw new ApiError(0, '서버에 연결하지 못해 업로드되지 않았습니다. 잠시 후 다시 시도해주세요')
  }
  const stem = await parseResponse<Stem>(res)
  rememberUpload(stem.id, file, localPeakData)
  return stem
}

/**
 * 진행률을 알 수 있는 전송 (fetch는 올리는 진행률을 알려주지 않아서 XMLHttpRequest 사용).
 * allowHttpErrors가 false면 2xx가 아닐 때 실패로 본다 (R2 직접 업로드)
 */
function sendWithProgress(
  method: string,
  url: string,
  body: Blob | FormData,
  headers: Record<string, string>,
  onProgress: (fraction: number) => void,
  allowHttpErrors = false,
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open(method, url)
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v)
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress(e.loaded / e.total)
    }
    xhr.onload = () => {
      if (!allowHttpErrors && (xhr.status < 200 || xhr.status >= 300)) {
        reject(new Error(`저장소 응답 ${xhr.status}`))
        return
      }
      const type = xhr.getResponseHeader('Content-Type') ?? 'application/json'
      resolve(new Response(xhr.status === 204 ? null : xhr.responseText, { status: xhr.status, headers: { 'Content-Type': type } }))
    }
    xhr.onerror = () => reject(new Error('연결 실패'))
    xhr.onabort = () => reject(new Error('취소됨'))
    xhr.send(body)
  })
}

/** 스템 오디오. 배포 서버에선 R2에서 바로 받는 주소로 넘어간다(브라우저 캐시됨) */
export const stemAudioUrl = (id: number) => `/api/stems/${id}/audio`

/** R2에서 바로 못 받을 때(R2 CORS 미설정 등) 서버가 직접 보내는 주소 */
export const stemAudioViaServerUrl = (id: number) => `/api/stems/${id}/audio?via=server`

/** 스템 삭제. 이 스템을 쓰는 클립도 함께 지워진다 */
/** 스템의 원래 BPM 입력·수정 (null이면 지우기). resample/stretch 클립이 템포를 맞추는 기준 */
export const updateStem = (stemId: number, patch: { bpm: number | null }) =>
  request<Stem>(`/api/stems/${stemId}`, { method: 'PATCH', ...json(patch) })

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
  const local = localPeaks(stem.id) // 이 브라우저에서 방금 올린 스템이면 이미 계산해 둔 것
  if (local) return local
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

/** sidechain·ring_mod는 Pro 전용 (서버가 로그인한 계정의 플랜으로 확인) */
export const updateTrack = (trackId: number, patch: TrackPatch) =>
  request<Track>(`/api/tracks/${trackId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  })

/** 여러 트랙의 켜짐/꺼짐·잠금을 한 번에 (솔로). 전부 저장되거나 전부 실패한다 */
/** 트랙 삭제 (그 트랙의 클립·이펙트도 함께) */
export const deleteTrack = (trackId: number) => request<void>(`/api/tracks/${trackId}`, { method: 'DELETE' })

export const updateTrackStates = (
  projectId: number,
  changes: { id: number; muted?: boolean; locked?: boolean }[],
) => request<Track[]>(`/api/projects/${projectId}/tracks`, { method: 'PATCH', ...json(changes) })

export type NewClip = Pick<Clip, 'stem_id' | 'start_tick'> &
  Partial<Pick<Clip, 'offset_frames' | 'length_frames' | 'stretch_mode' | 'pitch_semitones'>>

export const createClip = (trackId: number, body: NewClip) =>
  request<Clip>(`/api/tracks/${trackId}/clips`, { method: 'POST', ...json(body) })

export type ClipPatch = Partial<
  Pick<Clip, 'track_id' | 'start_tick' | 'offset_frames' | 'length_frames' | 'stretch_mode' | 'pitch_semitones'>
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


/** 트랙 맨 아래에 이펙트 추가 (Pro 전용). params를 안 주면 기본값 */
export const addEffect = (trackId: number, type: EffectType, params?: Partial<EffectParams>) =>
  request<Effect>(`/api/tracks/${trackId}/effects`, {
    method: 'POST',
    ...json(params ? { type, params } : { type }),
  })

/** params는 보낸 키만 바뀐다 (EQ는 bands 8개를 통째로) */
export type EffectPatch = {
  enabled?: boolean
  params?: Partial<EqParams> | Partial<CompressorParams> | Partial<DelayParams> | Partial<ReverbParams>
}

/** 켜기/끄기·설정값 바꾸기 (Pro 전용). params는 보낸 값만 바뀐다 */
export const updateEffect = (effectId: number, patch: EffectPatch) =>
  request<Effect>(`/api/effects/${effectId}`, { method: 'PATCH', ...json(patch) })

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
