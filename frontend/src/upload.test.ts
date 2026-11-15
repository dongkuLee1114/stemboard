import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, fetchPeaks, uploadStem, type UploadProgress } from './api'
import { downloadStem } from './audio/engine'
import { forgetLocal, localFile, localPeaks } from './localStems'
import fixtures from './wav.fixtures.json'

const wavCase = fixtures.cases[0]
const wavFile = () => new File([Uint8Array.from(atob(wavCase.wav), (c) => c.charCodeAt(0))], 'kick.wav', { type: 'audio/wav' })
const STEM = { id: 7, original_filename: 'kick.wav' }

/** XMLHttpRequest 흉내: 보낸 요청을 기록하고 정해 둔 응답을 돌려준다 */
type XhrReply = { status: number; body?: unknown } | 'network-error'
const xhrLog: { method: string; url: string; headers: Record<string, string>; body: unknown }[] = []
let xhrReply: (method: string, url: string) => XhrReply

class FakeXHR {
  method = ''
  url = ''
  headers: Record<string, string> = {}
  status = 0
  responseText = ''
  upload: { onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = { onprogress: null }
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  onabort: (() => void) | null = null
  open(method: string, url: string) {
    this.method = method
    this.url = url
  }
  setRequestHeader(k: string, v: string) {
    this.headers[k] = v
  }
  getResponseHeader() {
    return 'application/json'
  }
  send(body: unknown) {
    xhrLog.push({ method: this.method, url: this.url, headers: this.headers, body })
    const reply = xhrReply(this.method, this.url)
    setTimeout(() => {
      if (reply === 'network-error') return this.onerror?.()
      this.upload.onprogress?.({ lengthComputable: true, loaded: 50, total: 100 })
      this.upload.onprogress?.({ lengthComputable: true, loaded: 100, total: 100 })
      this.status = reply.status
      this.responseText = JSON.stringify(reply.body ?? null)
      this.onload?.()
    }, 0)
  }
}

/** fetch 흉내: 주소별 응답 */
function stubFetch(routes: Record<string, (body: Record<string, unknown>) => { status: number; body: unknown }>) {
  const calls: { url: string; body: Record<string, unknown>; headers: Record<string, string> }[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      // 진짜 fetch처럼: GET에는 본문을 못 붙인다 (method를 빠뜨리면 여기서 실패)
      if ((init.method ?? 'GET') !== 'POST') throw new TypeError('Request with GET/HEAD method cannot have body.')
      const body = JSON.parse(String(init.body))
      calls.push({ url, body, headers: init.headers as Record<string, string> })
      const key = Object.keys(routes).find((k) => url.endsWith(k))
      if (!key) throw new Error('unexpected fetch ' + url)
      const r = routes[key](body)
      return new Response(JSON.stringify(r.body), { status: r.status })
    }),
  )
  return calls
}

beforeEach(() => {
  xhrLog.length = 0
  vi.stubGlobal('XMLHttpRequest', FakeXHR)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('uploadStem: R2 직접 업로드', () => {
  it('정보를 보내고 → R2에 PUT → 파형과 함께 완료', async () => {
    const calls = stubFetch({
      '/stems/direct': () => ({ status: 200, body: { mode: 'upload', url: 'https://r2.example/put?sig=1', headers: { 'Content-Type': 'audio/wav' } } }),
      '/stems/direct/complete': () => ({ status: 201, body: STEM }),
    })
    xhrReply = () => ({ status: 200 })
    const progress: UploadProgress[] = []

    await expect(uploadStem(3, wavFile(), (p) => progress.push(p))).resolves.toEqual(STEM)

    expect(calls[0].url).toBe('/api/projects/3/stems/direct')
    expect(calls[0].headers['X-Plan']).toBeUndefined() // 플랜은 서버가 로그인 계정에서 읽는다
    expect(calls[0].body).toMatchObject({
      filename: 'kick.wav',
      sha256: wavCase.sha256,
      sample_rate: wavCase.sampleRate,
      channels: wavCase.channels,
      frames: wavCase.frames,
      subtype: wavCase.subtype,
    })
    expect(xhrLog).toHaveLength(1)
    expect(xhrLog[0]).toMatchObject({ method: 'PUT', url: 'https://r2.example/put?sig=1', headers: { 'Content-Type': 'audio/wav' } })
    expect(calls[1].url).toBe('/api/projects/3/stems/direct/complete')
    expect(typeof calls[1].body.peaks).toBe('string')
    expect(progress.map((p) => p.phase)).toEqual(['reading', 'uploading', 'uploading', 'uploading', 'saving'])
    expect(progress.filter((p) => p.phase === 'uploading').map((p) => p.fraction)).toEqual([0, 0.5, 1])
  })

  it('같은 내용이 이미 있으면 올리지 않고 바로 완료', async () => {
    const calls = stubFetch({
      '/stems/direct': () => ({ status: 200, body: { mode: 'exists', url: null, headers: {} } }),
      '/stems/direct/complete': () => ({ status: 201, body: STEM }),
    })
    await uploadStem(3, wavFile())
    expect(xhrLog).toHaveLength(0)
    expect(calls.map((c) => c.url)).toEqual(['/api/projects/3/stems/direct', '/api/projects/3/stems/direct/complete'])
  })

  it('R2에 못 올리면(CORS 미설정 등) 서버를 거쳐 올린다', async () => {
    stubFetch({
      '/stems/direct': () => ({ status: 200, body: { mode: 'upload', url: 'https://r2.example/put', headers: { 'Content-Type': 'audio/wav' } } }),
    })
    xhrReply = (method) => (method === 'PUT' ? 'network-error' : { status: 201, body: STEM })
    await expect(uploadStem(3, wavFile())).resolves.toEqual(STEM)
    expect(xhrLog.map((x) => `${x.method} ${x.url}`)).toEqual(['PUT https://r2.example/put', 'POST /api/projects/3/stems'])
    expect(xhrLog[1].headers['X-Plan']).toBeUndefined()
    expect(xhrLog[1].body).toBeInstanceOf(FormData)
  })

  it('R2가 오류 상태로 답해도 서버를 거쳐 올린다', async () => {
    stubFetch({
      '/stems/direct': () => ({ status: 200, body: { mode: 'upload', url: 'https://r2.example/put', headers: {} } }),
    })
    xhrReply = (method) => (method === 'PUT' ? { status: 403 } : { status: 201, body: STEM })
    await expect(uploadStem(3, wavFile())).resolves.toEqual(STEM)
  })
})

describe('uploadStem: 서버로 올리는 경우', () => {
  it('로컬 저장소 서버면(mode=server) 예전처럼 서버로', async () => {
    stubFetch({ '/stems/direct': () => ({ status: 200, body: { mode: 'server', url: null, headers: {} } }) })
    xhrReply = () => ({ status: 201, body: STEM })
    await expect(uploadStem(3, wavFile())).resolves.toEqual(STEM)
    expect(xhrLog.map((x) => `${x.method} ${x.url}`)).toEqual(['POST /api/projects/3/stems'])
  })

  it('플랜 규칙에 걸리면 서버의 안내 문장을 그대로 보여준다 (올리기 전에)', async () => {
    const detail = '무료 플랜은 44.1kHz WAV만 업로드할 수 있습니다 (현재 48000 Hz)'
    stubFetch({ '/stems/direct': () => ({ status: 403, body: { detail } }) })
    await expect(uploadStem(3, wavFile())).rejects.toThrow(detail)
    expect(xhrLog).toHaveLength(0)
  })

  it('브라우저가 못 읽는 파일(WAV 아님)은 서버에 보내서 이유를 받는다', async () => {
    const detail = '오디오 파일을 읽을 수 없습니다'
    vi.stubGlobal('fetch', vi.fn())
    xhrReply = () => ({ status: 400, body: { detail } })
    const mp3 = new File([new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0, 0, 0])], 'song.mp3')
    const err = await uploadStem(3, mp3).catch((e) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.message).toBe(detail)
    expect(err.status).toBe(400)
  })

  it('서버 연결이 끊기면 안내 문장', async () => {
    stubFetch({ '/stems/direct': () => ({ status: 200, body: { mode: 'server', url: null, headers: {} } }) })
    xhrReply = () => 'network-error'
    await expect(uploadStem(3, wavFile())).rejects.toThrow('서버에 연결하지 못해 업로드되지 않았습니다')
  })
})

describe('방금 올린 스템은 다시 받지 않는다', () => {
  it('올린 파일과 파형을 이 브라우저에 기억 → 파형 요청이 서버로 가지 않음', async () => {
    stubFetch({
      '/stems/direct': () => ({ status: 200, body: { mode: 'exists', url: null, headers: {} } }),
      '/stems/direct/complete': () => ({ status: 201, body: { ...STEM, id: 501, created_at: 'x' } }),
    })
    const file = wavFile()
    await uploadStem(3, file)
    expect(localFile(501)).toBe(file)

    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const peaks = await fetchPeaks({ id: 501, created_at: 'x' })
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(peaks.samplesPerPeak).toBe(256)
    expect(Array.from(peaks.data)).toEqual(wavCase.peaks.map((p) => expect.closeTo(p, 1)) as unknown as number[])
    forgetLocal([501])
    expect(localFile(501)).toBeUndefined()
  })

  it('서버로 올린 경우(로컬 개발)도 기억한다', async () => {
    stubFetch({ '/stems/direct': () => ({ status: 200, body: { mode: 'server', url: null, headers: {} } }) })
    xhrReply = () => ({ status: 201, body: { ...STEM, id: 502 } })
    const file = wavFile()
    await uploadStem(3, file)
    expect(localFile(502)).toBe(file)
    expect(localPeaks(502)?.data.length).toBe(2 * Math.ceil(wavCase.frames / 256))
    forgetLocal([502])
  })
})

describe('downloadStem: R2에서 바로, 안 되면 서버로', () => {
  const ok = (body: string) => new Response(body, { status: 200 })
  const text = async (b: ArrayBuffer) => new TextDecoder().decode(b)

  it('R2에서 바로 받기 (주소는 /audio → 서버가 R2로 넘김)', async () => {
    const f = vi.fn(async () => ok('direct'))
    expect(await text(await downloadStem(9, f as unknown as typeof fetch))).toBe('direct')
    expect(f.mock.calls.map((c) => (c as unknown[])[0])).toEqual(['/api/stems/9/audio'])
  })

  it('R2 CORS가 막히면(연결 실패) 서버를 거쳐 다시 받는다', async () => {
    const f = vi.fn(async (url: string) => {
      if (url.endsWith('?via=server')) return ok('server')
      throw new TypeError('Failed to fetch')
    })
    expect(await text(await downloadStem(9, f as unknown as typeof fetch))).toBe('server')
    expect(f.mock.calls.map((c) => c[0])).toEqual(['/api/stems/9/audio', '/api/stems/9/audio?via=server'])
  })

  it('R2가 오류로 답해도(403 등) 서버를 거쳐 받는다', async () => {
    const f = vi.fn(async (url: string) => (url.endsWith('?via=server') ? ok('server') : new Response('', { status: 403 })))
    expect(await text(await downloadStem(9, f as unknown as typeof fetch))).toBe('server')
  })

  it('로그인이 끊겼거나(401) 스템이 없으면(404) 다시 시도하지 않는다', async () => {
    for (const status of [401, 404]) {
      const f = vi.fn(async () => new Response('', { status }))
      await expect(downloadStem(9, f as unknown as typeof fetch)).rejects.toThrow(`(${status})`)
      expect(f).toHaveBeenCalledTimes(1)
    }
  })
})
