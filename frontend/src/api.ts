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
  created_at: string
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

export async function uploadStem(file: File, plan: Plan): Promise<Stem> {
  const form = new FormData()
  form.append('file', file)

  const res = await fetch('/api/stems', {
    method: 'POST',
    body: form,
    headers: { 'X-Plan': plan }, // 임시: 로그인 구현 전까지 플랜을 헤더로 전달
  })
  if (!res.ok) throw new ApiError(res.status, await errorMessage(res))
  return res.json()
}

export const stemAudioUrl = (id: number) => `/api/stems/${id}/audio`