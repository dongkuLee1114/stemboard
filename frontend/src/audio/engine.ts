import { stemAudioUrl, type Stem, type Track } from '../api'
import { secondsToTicks } from '../timeline/time'
import { hasSolo, planPlayback, trackGain, type ScheduledClip } from './schedule'

interface TrackNodes {
  gain: GainNode
  pan: StereoPannerNode
}

/** 볼륨·팬을 바꿀 때 '틱' 소리가 나지 않도록 아주 짧게 부드럽게 바꾼다 (초) */
const SMOOTHING = 0.015
/** 재생 버튼을 누른 뒤 실제 소리가 시작되기까지 여유 (모든 클립을 같은 시각에 맞추기 위해) */
const START_DELAY = 0.06

/**
 * 오디오 그래프:
 *   클립(AudioBufferSourceNode) → 트랙 볼륨(Gain) → 트랙 팬(StereoPanner) → 마스터(Gain) → 스피커
 *
 * 재생은 '예약' 방식이다. 재생을 누르는 순간 모든 클립의 시작 시각을 오디오 시계 기준으로
 * 한꺼번에 예약해서, 클립끼리 샘플 단위로 정확히 맞물린다 (자바스크립트 타이머 오차와 무관).
 */
export class AudioEngine {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private buffers = new Map<number, Promise<AudioBuffer>>()
  private trackNodes = new Map<number, TrackNodes>()
  private sources: AudioBufferSourceNode[] = []

  private playing = false
  private playToken = 0 // 재생 요청 순서. 불러오는 사이 정지/재요청이 오면 이전 요청은 버린다
  private startCtxTime = 0
  private startTick = 0
  private bpm = 120

  /** 오디오 시계. 브라우저 정책상 사용자 조작(클릭·키) 안에서 처음 만들어야 소리가 난다 */
  context(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' })
      this.master = this.ctx.createGain()
      this.master.connect(this.ctx.destination)
    }
    return this.ctx
  }

  get ready() {
    return this.ctx !== null
  }

  get isPlaying() {
    return this.playing
  }

  /** 스템 오디오를 받아서 디코딩 (스템마다 한 번만) */
  load(stemId: number): Promise<AudioBuffer> {
    let p = this.buffers.get(stemId)
    if (!p) {
      const ctx = this.context()
      p = fetch(stemAudioUrl(stemId))
        .then((res) => {
          if (!res.ok) throw new Error(`스템 ${stemId} 오디오를 받지 못했습니다 (${res.status})`)
          return res.arrayBuffer()
        })
        .then((data) => ctx.decodeAudioData(data))
      p.catch(() => this.buffers.delete(stemId)) // 실패하면 다음에 다시 시도
      this.buffers.set(stemId, p)
    }
    return p
  }

  /** 미리 받아두기 (재생 버튼을 눌렀을 때 기다리지 않도록). 오디오 시계가 생긴 뒤에만 */
  preload(stems: Pick<Stem, 'id'>[]) {
    if (!this.ctx) return
    for (const s of stems) void this.load(s.id).catch(() => {})
  }

  /** 지금 재생 위치 (틱) */
  positionTick(): number {
    if (!this.playing || !this.ctx) return this.startTick
    const elapsed = Math.max(0, this.ctx.currentTime - this.startCtxTime)
    return this.startTick + secondsToTicks(elapsed, this.bpm)
  }

  /**
   * fromTick 위치부터 재생. 이미 재생 중이면 그 자리에서 다시 예약한다 (편집 반영, 위치 이동).
   * 필요한 스템을 다 받을 때까지 기다렸다가 한꺼번에 시작한다.
   * @returns 실제로 재생이 시작됐으면 true (그 사이 정지됐으면 false)
   */
  async play(tracks: Track[], stems: Stem[], bpm: number, fromTick: number): Promise<boolean> {
    const ctx = this.context()
    const token = ++this.playToken
    await ctx.resume()

    const buffers = await this.loadAll(tracks)
    if (token !== this.playToken) return false // 기다리는 동안 정지/다른 재생 요청이 왔음

    this.start(tracks, stems, bpm, fromTick, buffers)
    return true
  }

  /**
   * 재생 중에 편집(클립 이동·BPM 변경 등)이 생기면, 끊김 없이 지금 위치부터 다시 예약한다.
   * 기존 소리는 새 소리가 시작되는 바로 그 순간에 멈춘다.
   */
  async reschedule(tracks: Track[], stems: Stem[], bpm: number) {
    if (!this.playing) return
    const token = ++this.playToken
    const buffers = await this.loadAll(tracks)
    if (token !== this.playToken || !this.playing) return
    this.start(tracks, stems, bpm, null, buffers)
  }

  /** 정지. 재생 위치는 호출한 쪽이 정한다 (FL처럼 시작 위치로 돌아감) */
  stop(atTick?: number) {
    this.playToken++
    this.stopSources()
    this.playing = false
    if (atTick !== undefined) this.startTick = atTick
  }

  /** 트랙 볼륨·팬·뮤트·솔로를 바로 반영 (재생을 멈추지 않음) */
  setMix(tracks: Track[]) {
    if (!this.ctx) return
    this.syncTracks(tracks)
  }

  // ---------- 내부 ----------

  /** 클립에 쓰인 스템을 전부 받아서 디코딩 */
  private async loadAll(tracks: Track[]) {
    const ids = new Set(tracks.flatMap((t) => t.clips.map((c) => c.stem_id)))
    const buffers = new Map<number, AudioBuffer>()
    await Promise.all([...ids].map(async (id) => buffers.set(id, await this.load(id))))
    return buffers
  }

  /**
   * 예약 실행. fromTick이 null이면 '지금 재생 중인 위치'에서 이어간다.
   * 새 소리는 t0에 시작하고, 이전 소리는 정확히 t0에 멈춰서 틈이나 겹침이 없다.
   */
  private start(
    tracks: Track[],
    stems: Stem[],
    bpm: number,
    fromTick: number | null,
    buffers: Map<number, AudioBuffer>,
  ) {
    const ctx = this.ctx!
    const t0 = ctx.currentTime + START_DELAY
    const from = fromTick ?? this.startTick + secondsToTicks(t0 - this.startCtxTime, this.bpm)

    this.stopSources(t0)
    this.syncTracks(tracks)
    const plan = planPlayback(tracks, new Map(stems.map((s) => [s.id, s])), bpm, from)
    this.sources = plan.flatMap((p) => {
      const buffer = buffers.get(p.stemId)
      return buffer ? [this.schedule(ctx, p, buffer, t0)] : []
    })

    this.playing = true
    this.startCtxTime = t0
    this.startTick = from
    this.bpm = bpm
  }

  private schedule(ctx: AudioContext, p: ScheduledClip, buffer: AudioBuffer, t0: number) {
    const src = ctx.createBufferSource()
    src.buffer = buffer
    src.playbackRate.value = p.rate
    src.connect(this.trackNodes.get(p.trackId)!.gain)
    src.onended = () => src.disconnect() // 다 재생됐거나 멈춘 소스는 그래프에서 뗀다
    // start(언제, 원본 몇 초부터, 원본 몇 초 분량)
    src.start(t0 + p.when, p.offset, p.duration)
    return src
  }

  /** 예약된 소리를 멈춘다. when을 주면 그 시각에, 없으면 지금 바로 */
  private stopSources(when?: number) {
    for (const src of this.sources) {
      try {
        src.stop(when ?? 0)
      } catch {
        // 이미 멈춘 소스
      }
      if (when === undefined) src.disconnect()
    }
    this.sources = []
  }

  /** 트랙 노드를 트랙 목록에 맞춘다: 새 트랙은 만들고, 지워진 트랙은 정리하고, 값은 갱신 */
  private syncTracks(tracks: Track[]) {
    const ctx = this.ctx!
    const anySolo = hasSolo(tracks)
    const alive = new Set<number>()

    for (const track of tracks) {
      alive.add(track.id)
      const volume = trackGain(track, anySolo)
      const nodes = this.trackNodes.get(track.id)
      if (!nodes) {
        // 새 트랙은 처음부터 정확한 값으로 (부드럽게 바꾸면 첫 소리가 잠깐 새어 나온다)
        const gain = ctx.createGain()
        const pan = ctx.createStereoPanner()
        gain.gain.value = volume
        pan.pan.value = track.pan
        gain.connect(pan).connect(this.master!)
        this.trackNodes.set(track.id, { gain, pan })
        continue
      }
      nodes.gain.gain.setTargetAtTime(volume, ctx.currentTime, SMOOTHING)
      nodes.pan.pan.setTargetAtTime(track.pan, ctx.currentTime, SMOOTHING)
    }

    for (const [id, nodes] of this.trackNodes) {
      if (alive.has(id)) continue
      nodes.gain.disconnect()
      nodes.pan.disconnect()
      this.trackNodes.delete(id)
    }
  }
}
