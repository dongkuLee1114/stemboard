import { stemAudioUrl, stemAudioViaServerUrl, type Stem, type Track } from '../api'
import { forgetLocal, localFile } from '../localStems'
import { secondsToTicks } from '../timeline/time'
import { BUTTERWORTH_Q_DB, activeEffects, compensationDelays } from './dsp'
import { createEffectUnit, type EffectUnit } from './effects'
import { ENVELOPE_PROCESSOR } from './envelope'
// 오디오 스레드에서 도는 엔벨로프 처리기. Vite가 따로 묶어서 주소(URL)만 준다
import envelopeWorkletUrl from './envelope.worklet.ts?worker&url'
import spacerWorkletUrl from './virtualSpacer.worklet.ts?worker&url'
import { planRingMod, rectifierCurve, type RingModSettings } from './ringMod'
import { clipStretch, dbToGain, planPlayback, trackGain, type ScheduledClip } from './schedule'
import { stretchBuffer } from './stretchClient'

interface TrackNodes {
  /** 클립 소리가 들어오는 입구 */
  input: GainNode
  /** 지금 소리에 걸려 있는 이펙트 (이펙트 id → 노드 묶음) */
  units: Map<number, EffectUnit>
  /** 지금 연결된 이펙트 순서. 바뀌었을 때만 다시 연결한다 */
  chainKey: string
  /** 지연 보정용 (다른 트랙의 컴프 때문에 늦어지는 만큼 이 트랙도 늦춘다) */
  delay: DelayNode
  latency: number
  /** 링 모듈 사이드체인(RMSC): 기본 볼륨 1에 '−Mix × |SC|'가 더해진다 */
  rmGain: GainNode
  /** SC 신호가 rmGain에 꽂혀 있는지 */
  rmConnected: boolean
  /** SC: 모듈레이터로 보내는 양 (0 또는 1, 페이더 앞) */
  scSend: GainNode
  gain: GainNode
  pan: StereoPannerNode
}

/** 마스터 미터용 */
interface Meter {
  analysers: [AnalyserNode, AnalyserNode]
  data: Float32Array<ArrayBuffer>
}

export interface MixOptions {
  /** Pro 기능(이펙트, 링 모듈레이션)을 소리에 적용할지. Free면 false */
  proFeatures: boolean
  masterDb: number
  ringMod: RingModSettings
  /** 프로젝트 BPM (딜레이를 박자에 맞추는 데 씀) */
  bpm: number
}

export interface MeterReading {
  /** 채널별 최근 피크 (배율, 1 = 0 dBFS) */
  peaks: [number, number]
}

/** 볼륨·팬을 바꿀 때 '틱' 소리가 나지 않도록 아주 짧게 부드럽게 바꾼다 (초) */
const SMOOTHING = 0.015
/** 재생 버튼을 누른 뒤 실제 소리가 시작되기까지 여유 (모든 클립을 같은 시각에 맞추기 위해) */
const START_DELAY = 0.06

/** 지연 보정으로 늦출 수 있는 최대 시간 (초). 컴프 10개여도 0.06초 */
const MAX_COMPENSATION = 1

/**
 * 오디오 그래프:
 *   클립(AudioBufferSourceNode) → 트랙 입구 → 이펙트 체인(EQ, 컴프 …) → 지연 보정(Delay)
 *     ├→ RMSC 볼륨 → 트랙 볼륨(Gain) → 트랙 팬(StereoPanner) → 마스터(Gain) → 스피커
 *     └→ SC 보내기 → SC 버스 → × Drive → |x| → Attack/Release → LPF → × (−Mix) ─(RM 트랙의 RMSC 볼륨 자리로)
 *
 * SC는 지연 보정 뒤에서 보내서, 컴프가 걸린 트랙끼리도 모듈레이터와 소리가 정확히 맞물린다.
 *
 * 재생은 '예약' 방식이다. 재생을 누르는 순간 모든 클립의 시작 시각을 오디오 시계 기준으로
 * 한꺼번에 예약해서, 클립끼리 샘플 단위로 정확히 맞물린다 (자바스크립트 타이머 오차와 무관).
 */
export class AudioEngine {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private buffers = new Map<number, Promise<AudioBuffer>>()
  /** 타임 스트레치한 버퍼 (스템 id와 배율마다). 지금 배치에 필요한 것만 남긴다 */
  private stretched = new Map<string, Promise<AudioBuffer>>()
  private trackNodes = new Map<number, TrackNodes>()
  private sources: AudioBufferSourceNode[] = []

  private playing = false
  private playToken = 0 // 재생 요청 순서. 불러오는 사이 정지/재요청이 오면 이전 요청은 버린다
  private startCtxTime = 0
  private startTick = 0
  private bpm = 120
  private options: MixOptions = {
    proFeatures: false,
    masterDb: 0,
    ringMod: { on: true, mix: 1, driveDb: 0, lpfHz: 20000, attackMs: 0, releaseMs: 0 },
    bpm: 120,
  }
  /** Attack/Release 엔벨로프 처리기 (불러오기 전이나 실패하면 null → 엔벨로프 없이 순수 RMSC) */
  private envelope: AudioWorkletNode | null = null
  private envelopeReady: Promise<void> = Promise.resolve()
  private spacerReady: Promise<void> = Promise.resolve()
  private modBus: GainNode | null = null
  private modDrive: GainNode | null = null
  private modLpf: BiquadFilterNode | null = null
  private modOut: GainNode | null = null
  private meter: Meter | null = null
  /** 이펙트 때문에 전체 소리가 늦어지는 시간 (초). 재생 위치 표시를 그만큼 늦춘다 */
  private latency = 0

  /** 값을 바꿀 때 부드럽게 넘어가는 시간 (초). 내보내기(오프라인)는 처음부터 정확한 값이어야 해서 0 */
  private smoothing = SMOOTHING

  /** createContext: 테스트에서 소리 없는 오프라인 오디오 시계로 바꿔 끼울 때 */
  private createContext: () => AudioContext
  /** 내보내기용 엔진이면 재생 엔진. 샘플레이트가 같으면 이미 풀어 둔 스템을 빌려 쓴다 */
  private donor: AudioEngine | null

  constructor(createContext = () => new AudioContext({ latencyHint: 'interactive' }), donor: AudioEngine | null = null) {
    this.createContext = createContext
    this.donor = donor
  }

  /** 재생 엔진의 버퍼를 그대로 쓸 수 있는지 (샘플레이트가 같아야 다시 변환하지 않는다) */
  private sameRateDonor(): AudioEngine | null {
    const d = this.donor
    return d?.ctx && d.ctx.sampleRate === this.context().sampleRate ? d : null
  }

  /** 오디오 시계. 브라우저 정책상 사용자 조작(클릭·키) 안에서 처음 만들어야 소리가 난다 */
  context(): AudioContext {
    if (!this.ctx) {
      const ctx = this.createContext()
      this.ctx = ctx
      this.master = ctx.createGain()
      this.master.gain.value = dbToGain(this.options.masterDb)
      this.master.connect(ctx.destination)

      // 마스터 미터: 왼쪽·오른쪽을 나눠서 각각 파형을 읽는다 (소리 경로에는 영향 없음)
      const splitter = ctx.createChannelSplitter(2)
      const analysers: [AnalyserNode, AnalyserNode] = [ctx.createAnalyser(), ctx.createAnalyser()]
      this.master.connect(splitter)
      analysers.forEach((a, i) => {
        a.fftSize = 2048
        splitter.connect(a, i)
      })
      this.meter = { analysers, data: new Float32Array(2048) }

      // SC 버스: SC 트랙들의 소리가 모여서 '깎을 양'이 된다 (× Drive → 정류 → LPF → × −Mix)
      this.modBus = ctx.createGain()
      this.modDrive = ctx.createGain()
      const rectifier = ctx.createWaveShaper()
      rectifier.curve = rectifierCurve() // 입력이 1을 넘으면 1에 붙는다 → 0 아래로 깎이지 않음
      this.modLpf = ctx.createBiquadFilter()
      this.modLpf.type = 'lowpass'
      this.modLpf.Q.value = BUTTERWORTH_Q_DB
      this.modOut = ctx.createGain()
      this.modOut.gain.value = 0
      this.modBus.connect(this.modDrive).connect(rectifier).connect(this.modLpf).connect(this.modOut)

      // 엔벨로프 처리기를 불러오면 정류기와 LPF 사이에 끼운다
      // 리버브(virtualSpacer) 처리기도 같이 불러 둔다 (이펙트를 만들 때 준비될 때까지 기다림)
      this.spacerReady = ctx.audioWorklet
        .addModule(spacerWorkletUrl)
        .catch((err) => console.warn('virtualSpacer 처리기를 불러오지 못했습니다 (리버브 없이 원음만)', err))
      this.envelopeReady = ctx.audioWorklet
        .addModule(envelopeWorkletUrl)
        .then(() => {
          const envelope = new AudioWorkletNode(ctx, ENVELOPE_PROCESSOR, { outputChannelCount: [1] })
          rectifier.disconnect()
          rectifier.connect(envelope).connect(this.modLpf!)
          this.envelope = envelope
          this.applyEnvelope()
        })
        .catch((err) => console.warn('Attack/Release 처리기를 불러오지 못해 순수 RMSC로 동작합니다', err))
    }
    return this.ctx
  }

  get ready() {
    return this.ctx !== null
  }

  /** 오디오 처리기(Attack/Release, 리버브)까지 준비될 때까지 기다린다 */
  async whenReady() {
    this.context()
    await Promise.all([this.envelopeReady, this.spacerReady])
  }

  private unitEnv() {
    return { bpm: this.options.bpm, worklets: this.spacerReady }
  }

  get isPlaying() {
    return this.playing
  }

  /** 스템 오디오를 받아서 디코딩 (스템마다 한 번만) */
  load(stemId: number): Promise<AudioBuffer> {
    const donor = this.sameRateDonor()
    if (donor) return donor.load(stemId)
    let p = this.buffers.get(stemId)
    if (!p) {
      const ctx = this.context()
      // 이 브라우저에서 방금 올린 파일이면 다시 받지 않고 그대로 쓴다
      const local = localFile(stemId)
      p = (local ? local.arrayBuffer() : downloadStem(stemId)).then((data) => ctx.decodeAudioData(data))
      p.catch(() => this.buffers.delete(stemId)) // 실패하면 다음에 다시 시도
      this.buffers.set(stemId, p)
    }
    return p
  }

  /** 지운 스템의 오디오를 메모리에서 뺀다 */
  forget(stemIds: Iterable<number>) {
    const ids = [...stemIds]
    for (const id of ids) this.buffers.delete(id)
    for (const key of this.stretched.keys()) if (ids.includes(stemOfKey(key))) this.stretched.delete(key)
    forgetLocal(ids)
  }

  /** 미리 받아두기 (재생 버튼을 눌렀을 때 기다리지 않도록). 오디오 시계가 생긴 뒤에만 */
  preload(stems: Pick<Stem, 'id'>[]) {
    if (!this.ctx) return
    for (const s of stems) void this.load(s.id).catch(() => {})
  }

  /** 지금 재생 위치 (틱) */
  positionTick(): number {
    if (!this.playing || !this.ctx) return this.startTick
    const elapsed = Math.max(0, this.ctx.currentTime - this.startCtxTime - this.latency)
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
    await this.envelopeReady

    const buffers = await this.loadAll(tracks, stems, bpm)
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
    const buffers = await this.loadAll(tracks, stems, bpm)
    if (token !== this.playToken || !this.playing) return
    this.start(tracks, stems, bpm, null, buffers)
  }

  /**
   * 내보내기(오프라인 렌더)용: 믹스 설정을 정확한 값으로 맞추고, 곡 처음(0초)부터 모든 클립을 예약한다.
   * 이펙트 때문에 소리가 늦어지는 시간(초)을 돌려준다 (렌더 결과 앞에서 그만큼 잘라낸다)
   */
  async scheduleAll(tracks: Track[], stems: Stem[], bpm: number, mix: MixOptions): Promise<number> {
    this.smoothing = 0
    this.options = mix
    await this.whenReady()
    this.syncTracks(tracks)
    const buffers = await this.loadAll(tracks, stems, bpm)
    this.start(tracks, stems, bpm, 0, buffers, 0)
    return this.latency
  }

  /** 정지. 재생 위치는 호출한 쪽이 정한다 (FL처럼 시작 위치로 돌아감) */
  stop(atTick?: number) {
    this.playToken++
    this.stopSources()
    this.playing = false
    if (atTick !== undefined) this.startTick = atTick
  }

  /**
   * 트랙 볼륨·팬·뮤트·솔로·이펙트를 바로 반영 (재생을 멈추지 않음).
   * effectsAllowed가 false(Free 플랜)면 이펙트는 그대로 두고 소리에서만 뺀다.
   */
  setMix(tracks: Track[], options: MixOptions) {
    this.options = options
    if (!this.ctx) return
    this.master!.gain.setTargetAtTime(dbToGain(options.masterDb), this.ctx.currentTime, this.smoothing)
    this.syncTracks(tracks)
  }

  /** 마스터 미터 값 (최근 약 0.04초 동안의 채널별 피크). 오디오 시계가 없으면 null */
  readMeter(): MeterReading | null {
    if (!this.meter) return null
    const { analysers, data } = this.meter
    const peaks = analysers.map((a) => {
      a.getFloatTimeDomainData(data)
      let peak = 0
      for (let i = 0; i < data.length; i++) {
        const v = Math.abs(data[i])
        if (v > peak) peak = v
      }
      return peak
    }) as [number, number]
    return { peaks }
  }

  /** 컴프레서가 지금 줄이고 있는 양 (dB, 0 또는 음수). 재생 중이 아니거나 소리에 안 걸려 있으면 0 */
  gainReduction(effectId: number): number {
    if (!this.playing) return 0 // 멈춘 뒤에도 컴프는 마지막 값을 들고 있다
    for (const nodes of this.trackNodes.values()) {
      const unit = nodes.units.get(effectId)
      if (unit) return unit.reduction()
    }
    return 0
  }

  /**
   * EQ 전·후 스펙트럼 (dB, bin마다). pre·post 배열을 채우고 샘플레이트를 돌려준다.
   * 그 EQ가 지금 소리에 걸려 있지 않으면(Free 플랜·꺼짐·아직 재생 전) null
   */
  spectrum(effectId: number, pre: Float32Array<ArrayBuffer>, post: Float32Array<ArrayBuffer>): number | null {
    if (!this.ctx) return null
    for (const nodes of this.trackNodes.values()) {
      const a = nodes.units.get(effectId)?.analysers
      if (!a) continue
      a.pre.getFloatFrequencyData(pre)
      a.post.getFloatFrequencyData(post)
      return this.ctx.sampleRate
    }
    return null
  }

  // ---------- 내부 ----------

  /**
   * 클립에 쓰인 스템을 전부 받아서 디코딩. stretch 모드 클립은 늘인 버퍼까지 만든다.
   * 결과 키는 bufferKey(스템 id, 배율)
   */
  async loadAll(tracks: Track[], stems: Pick<Stem, 'id' | 'bpm'>[], bpm: number) {
    const stemById = new Map(stems.map((s) => [s.id, s]))
    const needed = new Map<string, { stemId: number; scale: number }>()
    for (const t of tracks)
      for (const c of t.clips) {
        const stem = stemById.get(c.stem_id)
        const scale = stem ? clipStretch(c, stem, bpm) : 1
        needed.set(bufferKey(c.stem_id, scale), { stemId: c.stem_id, scale })
      }
    // 지금 배치에 안 쓰는 늘인 버퍼는 버린다 (5분 스테레오 하나가 100MB 넘게 차지)
    for (const key of this.stretched.keys()) if (!needed.has(key)) this.stretched.delete(key)

    const buffers = new Map<string, AudioBuffer>()
    await Promise.all(
      [...needed].map(async ([key, { stemId, scale }]) => buffers.set(key, await this.stretchedBuffer(stemId, scale))),
    )
    return buffers
  }

  /** 스템 버퍼를 scale배 길이로 (피치 유지). 1이면 원본 그대로 */
  stretchedBuffer(stemId: number, scale: number): Promise<AudioBuffer> {
    if (scale === 1) return this.load(stemId)
    const donor = this.sameRateDonor()
    if (donor) return donor.stretchedBuffer(stemId, scale)
    const key = bufferKey(stemId, scale)
    let p = this.stretched.get(key)
    if (!p) {
      const ctx = this.context()
      p = this.load(stemId).then((buffer) => stretchBuffer(ctx, buffer, scale))
      p.catch(() => this.stretched.delete(key))
      this.stretched.set(key, p)
    }
    return p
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
    buffers: Map<string, AudioBuffer>,
    startAt?: number,
  ) {
    const ctx = this.ctx!
    const t0 = startAt ?? ctx.currentTime + START_DELAY
    const from = fromTick ?? this.startTick + secondsToTicks(t0 - this.startCtxTime, this.bpm)

    this.stopSources(t0)
    this.syncTracks(tracks)
    const plan = planPlayback(tracks, new Map(stems.map((s) => [s.id, s])), bpm, from)
    this.sources = plan.flatMap((p) => {
      const buffer = buffers.get(bufferKey(p.stemId, p.scale))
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
    src.connect(this.trackNodes.get(p.trackId)!.input)
    src.onended = () => src.disconnect() // 다 재생됐거나 멈춘 소스는 그래프에서 뗀다
    // start(언제, 버퍼 몇 초부터, 버퍼 몇 초 분량). 늘인 버퍼는 원본 시간 × 배율 위치
    src.start(t0 + p.when, p.offset * p.scale, p.duration * p.scale)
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
    const alive = new Set<number>()

    for (const track of tracks) {
      alive.add(track.id)
      const volume = trackGain(track)
      let nodes = this.trackNodes.get(track.id)
      if (!nodes) {
        // 새 트랙은 처음부터 정확한 값으로 (부드럽게 바꾸면 첫 소리가 잠깐 새어 나온다)
        const input = ctx.createGain()
        const delay = ctx.createDelay(MAX_COMPENSATION)
        const rmGain = ctx.createGain()
        const scSend = ctx.createGain()
        const gain = ctx.createGain()
        const pan = ctx.createStereoPanner()
        scSend.gain.value = 0
        gain.gain.value = volume
        pan.pan.value = track.pan
        input.connect(delay)
        delay.connect(rmGain).connect(gain)
        delay.connect(scSend).connect(this.modBus!)
        gain.connect(pan).connect(this.master!)
        nodes = {
          input,
          units: new Map(),
          chainKey: '',
          delay,
          latency: 0,
          rmGain,
          rmConnected: false,
          scSend,
          gain,
          pan,
        }
        this.trackNodes.set(track.id, nodes)
      } else {
        nodes.gain.gain.setTargetAtTime(volume, ctx.currentTime, this.smoothing)
        nodes.pan.pan.setTargetAtTime(track.pan, ctx.currentTime, this.smoothing)
      }
      this.syncEffects(nodes, track)
    }

    for (const [id, nodes] of this.trackNodes) {
      if (alive.has(id)) continue
      nodes.input.disconnect()
      for (const unit of nodes.units.values()) unit.dispose()
      if (nodes.rmConnected) this.modOut!.disconnect(nodes.rmGain.gain)
      for (const n of [nodes.delay, nodes.rmGain, nodes.scSend, nodes.gain, nodes.pan]) n.disconnect()
      this.trackNodes.delete(id)
    }

    this.syncRingMod(tracks)

    // 지연 보정: 가장 늦는 트랙에 다른 트랙들을 맞춘다
    const { total, delays } = compensationDelays(new Map([...this.trackNodes].map(([id, n]) => [id, n.latency])))
    for (const [id, nodes] of this.trackNodes) nodes.delay.delayTime.value = delays.get(id) ?? 0
    this.latency = total
  }

  /**
   * 트랙의 이펙트 체인을 맞춘다. 설정값만 바뀌면 노드는 그대로 두고 값만 부드럽게 바꾸고,
   * 이펙트가 추가·삭제·켜짐/꺼짐·순서 변경되면 그때만 다시 연결한다.
   */
  private syncEffects(nodes: TrackNodes, track: Track) {
    const ctx = this.ctx!
    const effects = activeEffects(track, this.options.proFeatures)

    const keep = new Set(effects.map((e) => e.id))
    for (const [id, unit] of nodes.units) {
      if (keep.has(id)) continue
      unit.dispose()
      nodes.units.delete(id)
    }
    for (const effect of effects) {
      const unit = nodes.units.get(effect.id)
      if (unit && unit.type === effect.type) {
        unit.update(effect.params, true, this.unitEnv())
      } else {
        unit?.dispose()
        nodes.units.set(effect.id, createEffectUnit(ctx, effect, this.unitEnv()))
      }
    }

    const key = effects.map((e) => `${e.id}:${e.type}`).join(',')
    if (key === nodes.chainKey) return
    // 입구 → 이펙트1 → 이펙트2 … → 지연 보정 (같은 순간에 끊고 이어서 소리가 비지 않는다)
    nodes.input.disconnect()
    let tail: AudioNode = nodes.input
    for (const effect of effects) {
      const unit = nodes.units.get(effect.id)!
      unit.output.disconnect()
      tail.connect(unit.input)
      tail = unit.output
    }
    tail.connect(nodes.delay)
    nodes.chainKey = key
    nodes.latency = effects.reduce((sum, e) => sum + nodes.units.get(e.id)!.latency, 0)
  }

  /** 링 모듈레이션 사이드체인 연결을 트랙 상태·설정에 맞춘다 */
  private syncRingMod(tracks: Track[]) {
    const ctx = this.ctx!
    const now = ctx.currentTime
    const plan = planRingMod(tracks, this.options.ringMod, this.options.proFeatures)

    this.modDrive!.gain.setTargetAtTime(plan.drive, now, this.smoothing)
    this.modOut!.gain.setTargetAtTime(-plan.depth, now, this.smoothing)
    this.modLpf!.frequency.setTargetAtTime(Math.min(plan.lpfHz, ctx.sampleRate * 0.49), now, this.smoothing)
    this.applyEnvelope()

    for (const [id, nodes] of this.trackNodes) {
      const rm = plan.tracks.get(id)
      if (!rm) continue
      nodes.scSend.gain.setTargetAtTime(rm.send ? 1 : 0, now, this.smoothing)
      if (rm.affected && !nodes.rmConnected) {
        this.modOut!.connect(nodes.rmGain.gain)
        nodes.rmConnected = true
      } else if (!rm.affected && nodes.rmConnected) {
        this.modOut!.disconnect(nodes.rmGain.gain)
        nodes.rmConnected = false
      }
    }
  }

  private applyEnvelope() {
    if (!this.envelope || !this.ctx) return
    const { attackMs, releaseMs } = this.options.ringMod
    this.envelope.parameters.get('attack')!.setValueAtTime(attackMs / 1000, this.ctx.currentTime)
    this.envelope.parameters.get('release')!.setValueAtTime(releaseMs / 1000, this.ctx.currentTime)
  }
}

/** 버퍼 묶음의 키: 스템 id + 늘인 배율 (1이면 원본) */
export const bufferKey = (stemId: number, scale: number) => `${stemId}@${scale}`
const stemOfKey = (key: string) => Number(key.split('@')[0])

/**
 * 스템 오디오 받기: 배포 서버에선 R2에서 바로(빠르고 브라우저 캐시됨).
 * R2에서 못 받으면(R2 CORS에 GET이 없는 등) 서버가 직접 보내는 주소로 다시 받는다.
 */
export async function downloadStem(stemId: number, fetchImpl: typeof fetch = fetch): Promise<ArrayBuffer> {
  let direct: Response | null = null
  try {
    direct = await fetchImpl(stemAudioUrl(stemId))
  } catch (err) {
    console.warn(`스템 ${stemId}: R2에서 바로 받지 못해 서버를 거쳐 받습니다`, err)
  }
  if (direct?.ok) return direct.arrayBuffer()
  // 로그인이 끊겼거나 스템이 지워진 경우는 다시 시도해도 같다
  if (direct && (direct.status === 401 || direct.status === 404)) {
    throw new Error(`스템 ${stemId} 오디오를 받지 못했습니다 (${direct.status})`)
  }
  if (direct) console.warn(`스템 ${stemId}: R2 응답 ${direct.status} → 서버를 거쳐 받습니다`)
  const res = await fetchImpl(stemAudioViaServerUrl(stemId))
  if (!res.ok) throw new Error(`스템 ${stemId} 오디오를 받지 못했습니다 (${res.status})`)
  return res.arrayBuffer()
}
