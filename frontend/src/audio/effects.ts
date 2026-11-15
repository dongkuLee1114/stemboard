import type { CompressorParams, DelayParams, Effect, EffectParams, EqParams, ReverbParams } from '../api'
import { SPECTRUM_FFT_SIZE, SPECTRUM_SMOOTHING } from './spectrum'
import { SPACER_PROCESSOR, spacerNormalized } from './virtualSpacer'
import { EQ_BAND_COUNT } from './effectSpecs'
import {
  COMPRESSOR_LATENCY,
  MAX_DELAY_SECONDS,
  compressorOutputGain,
  delayFilters,
  delayMix,
  delaySeconds,
  eqBands,
  type BiquadSpec,
} from './dsp'

/** 이펙트가 알아야 하는 프로젝트 정보 (딜레이의 BPM 동기화 등) */
export interface UnitEnv {
  bpm: number
  /** 리버브 처리기(AudioWorklet)를 불러오면 끝나는 약속. 없으면 이미 불러온 것으로 본다 */
  worklets?: Promise<void>
}

/**
 * 이펙트 하나 = Web Audio 노드 묶음. 소리는 input으로 들어와서 output으로 나간다.
 * 트랙의 이펙트 체인은 이걸 순서대로 이어 붙인 것.
 */
export interface EffectUnit {
  readonly type: Effect['type']
  readonly input: AudioNode
  readonly output: AudioNode
  /** 이 이펙트 때문에 소리가 늦어지는 시간 (초) */
  readonly latency: number
  /** 설정값 반영. smooth면 '틱' 소리가 나지 않게 아주 짧게 부드럽게 바꾼다 */
  update(params: EffectParams, smooth: boolean, env: UnitEnv): void
  /** 그래프에서 떼어내기 */
  dispose(): void
  /** 컴프레서가 지금 줄이고 있는 양 (dB, 0 또는 음수) */
  reduction(): number
  /** EQ 전·후 소리의 주파수 분석기 (EQ만. 그래프 뒤에 스펙트럼을 그릴 때) */
  readonly analysers?: { pre: AnalyserNode; post: AnalyserNode }
}

const SMOOTHING = 0.015

function setParam(ctx: BaseAudioContext, param: AudioParam, value: number, smooth: boolean) {
  if (smooth) {
    param.setTargetAtTime(value, ctx.currentTime, SMOOTHING)
  } else {
    param.cancelScheduledValues(0)
    param.value = value
  }
}

/** 파라메트릭 EQ: 밴드마다 필터 하나, 8개를 직렬로 */
function analyser(ctx: BaseAudioContext): AnalyserNode {
  const a = ctx.createAnalyser()
  a.fftSize = SPECTRUM_FFT_SIZE
  a.smoothingTimeConstant = SPECTRUM_SMOOTHING
  return a
}

function createEq(ctx: BaseAudioContext): EffectUnit {
  const input = ctx.createGain() // 소리는 그대로 (EQ 전 소리를 분석기로도 보내려고 둔 연결점)
  const filters = Array.from({ length: EQ_BAND_COUNT }, () => ctx.createBiquadFilter())
  input.connect(filters[0])
  for (let i = 0; i < filters.length - 1; i++) filters[i].connect(filters[i + 1])
  const last = filters[filters.length - 1]
  // 출구도 따로 둔다: 엔진이 이펙트 순서를 바꿀 때 output.disconnect()를 하는데,
  // 마지막 필터를 그대로 출구로 쓰면 EQ 뒤 분석기 연결까지 같이 끊긴다
  const output = ctx.createGain()
  last.connect(output)
  // 분석기는 소리를 내보내지 않는다 (가지만 쳐서 들어 본다)
  const pre = analyser(ctx)
  const post = analyser(ctx)
  input.connect(pre)
  last.connect(post)

  return {
    type: 'eq',
    input,
    output,
    analysers: { pre, post },
    latency: 0,
    update(params, smooth) {
      eqBands(params as EqParams, ctx.sampleRate).forEach((band, i) => {
        const f = filters[i]
        if (f.type !== band.type) f.type = band.type
        setParam(ctx, f.frequency, band.frequency, smooth)
        setParam(ctx, f.Q, band.Q, smooth)
        setParam(ctx, f.gain, band.gain, smooth)
      })
    },
    dispose() {
      input.disconnect()
      for (const f of filters) f.disconnect()
      output.disconnect()
      pre.disconnect()
      post.disconnect()
    },
    reduction: () => 0,
  }
}

/** 컴프레서 + 출력 볼륨 (브라우저 자동 메이크업을 빼고 메이크업 노브 값을 더함) */
function createCompressor(ctx: BaseAudioContext): EffectUnit {
  const comp = ctx.createDynamicsCompressor()
  const makeup = ctx.createGain()
  comp.connect(makeup)

  return {
    type: 'compressor',
    input: comp,
    output: makeup,
    latency: COMPRESSOR_LATENCY,
    update(params, smooth) {
      const p = params as CompressorParams
      setParam(ctx, comp.threshold, p.threshold_db, smooth)
      setParam(ctx, comp.ratio, p.ratio, smooth)
      setParam(ctx, comp.knee, p.knee_db, smooth)
      setParam(ctx, comp.attack, p.attack_ms / 1000, smooth)
      setParam(ctx, comp.release, p.release_ms / 1000, smooth)
      setParam(ctx, makeup.gain, compressorOutputGain(p), smooth)
    },
    dispose() {
      comp.disconnect()
      makeup.disconnect()
    },
    reduction: () => comp.reduction,
  }
}

/** 재생 중에 딜레이 시간을 바꾸면 이 정도 시간에 걸쳐 미끄러진다 (테이프 딜레이처럼 음이 살짝 휜다) */
const DELAY_GLIDE = 0.06

/**
 * 브라우저는 피드백 루프(되먹임)를 한 바퀴 돌 때마다 처리 단위 하나(128샘플)만큼 늦게 돌려준다 (Chrome에서 측정).
 * 그대로 두면 반복될수록 메아리가 2.7ms씩 밀려 박자에서 벗어난다.
 * → 루프 안의 딜레이는 그만큼 짧게, 대신 입력 쪽에 같은 길이를 고정으로 더해서 첫 메아리와 반복 모두 박자에 정확히 맞춘다.
 */
export const LOOP_LAG_FRAMES = 128

function setFilter(ctx: BaseAudioContext, f: BiquadFilterNode, spec: BiquadSpec, smooth: boolean) {
  if (f.type !== spec.type) f.type = spec.type
  setParam(ctx, f.frequency, spec.frequency, smooth)
  setParam(ctx, f.Q, spec.Q, smooth)
  setParam(ctx, f.gain, spec.gain, smooth)
}

/**
 * 딜레이. 두 가지 회로를 같이 만들어 두고 Ping-Pong 스위치로 입력만 바꾼다
 * (바꾸는 순간에도 이미 울리던 메아리는 자연스럽게 사라진다).
 *
 *   보통:   입력 → [딜레이 → Low Cut → High Cut] → 출력,  High Cut → ×Feedback → 딜레이 (반복)
 *   핑퐁:   입력(모노, 왼쪽에만) → [딜레이 → 필터] → 출력,  → ×Feedback → 왼·오 바꾸기 → 딜레이 (반복)
 *           (메아리가 왼쪽 → 오른쪽 → 왼쪽 … 번갈아 간다)
 *   원음은 그대로 dry로, 메아리는 wet으로 섞는다.
 */
function createDelay(ctx: BaseAudioContext): EffectUnit {
  const input = ctx.createGain()
  const output = ctx.createGain()
  const dry = ctx.createGain()
  const wet = ctx.createGain()
  input.connect(dry).connect(output)
  wet.connect(output)

  const line = () => {
    const delay = ctx.createDelay(MAX_DELAY_SECONDS)
    const lowCut = ctx.createBiquadFilter()
    const highCut = ctx.createBiquadFilter()
    const feedback = ctx.createGain()
    delay.connect(lowCut).connect(highCut).connect(feedback)
    return { delay, lowCut, highCut, feedback }
  }

  // 루프 지연 보정분 (입력 쪽에 고정으로)
  const lag = LOOP_LAG_FRAMES / ctx.sampleRate
  const lagDelay = ctx.createDelay(1)
  lagDelay.delayTime.value = lag
  input.connect(lagDelay)

  // 보통 (스테레오 그대로)
  const normalIn = ctx.createGain()
  const normal = line()
  lagDelay.connect(normalIn).connect(normal.delay)
  normal.feedback.connect(normal.delay)
  normal.highCut.connect(wet)

  // 핑퐁: 모노로 합쳐 왼쪽에만 넣고, 루프를 한 바퀴 돌 때마다 왼쪽·오른쪽을 바꾼다 (왼 → 오 → 왼 …).
  // 딜레이 하나짜리 루프라서 보통 모드와 똑같이 박자 보정이 정확하다
  const pingIn = ctx.createGain()
  pingIn.channelCount = 1
  pingIn.channelCountMode = 'explicit'
  const pingStart = ctx.createChannelMerger(2) // 입력은 왼쪽(0)에만
  const ping = line()
  const splitter = ctx.createChannelSplitter(2)
  const swap = ctx.createChannelMerger(2)
  lagDelay.connect(pingIn).connect(pingStart, 0, 0)
  pingStart.connect(ping.delay)
  ping.feedback.connect(splitter)
  splitter.connect(swap, 0, 1) // 왼 → 오
  splitter.connect(swap, 1, 0) // 오 → 왼
  swap.connect(ping.delay)
  ping.highCut.connect(wet)

  const lines = [normal, ping]
  return {
    type: 'delay',
    input,
    output,
    latency: 0,
    update(params, smooth, env) {
      const p = params as DelayParams
      const seconds = delaySeconds(p, env.bpm) - lag
      const fb = p.feedback_pct / 100
      const { dry: d, wet: w } = delayMix(p.mix_pct)
      const [low, high] = delayFilters(p)
      for (const l of lines) {
        if (smooth) l.delay.delayTime.setTargetAtTime(seconds, ctx.currentTime, DELAY_GLIDE / 3)
        else setParam(ctx, l.delay.delayTime, seconds, false)
        setParam(ctx, l.feedback.gain, fb, smooth)
        setFilter(ctx, l.lowCut, low, smooth)
        setFilter(ctx, l.highCut, high, smooth)
      }
      setParam(ctx, normalIn.gain, p.ping_pong ? 0 : 1, smooth)
      setParam(ctx, pingIn.gain, p.ping_pong ? 1 : 0, smooth)
      setParam(ctx, dry.gain, d, smooth)
      setParam(ctx, wet.gain, w, smooth)
    },
    dispose() {
      for (const node of [input, output, dry, wet, lagDelay, normalIn, pingIn, pingStart, splitter, swap]) node.disconnect()
      for (const l of lines) for (const node of Object.values(l)) node.disconnect()
    },
    reduction: () => 0,
  }
}

/**
 * virtualSpacer 리버브: 원본 C++을 옮긴 계산을 오디오 스레드(AudioWorklet)에서 그대로 돌린다.
 * 처리기를 아직 불러오는 중이면 그동안은 원음을 그대로 보내고, 준비되면 끼워 넣는다.
 */
function createReverb(ctx: BaseAudioContext, ready: Promise<void>): EffectUnit {
  const input = ctx.createGain()
  const output = ctx.createGain()
  input.connect(output) // 준비될 때까지 통과
  let node: AudioWorkletNode | null = null
  let latest: ReverbParams | null = null
  let disposed = false

  void ready.then(() => {
    if (disposed) return
    try {
      node = new AudioWorkletNode(ctx, SPACER_PROCESSOR, {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        channelCount: 2,
        channelCountMode: 'explicit', // 모노 입력도 양쪽 같게 펼쳐서
      })
    } catch (err) {
      console.warn('virtualSpacer를 만들지 못해 원음만 보냅니다', err)
      return
    }
    if (latest) node.port.postMessage(spacerNormalized(latest))
    input.disconnect()
    input.connect(node).connect(output)
  })

  return {
    type: 'reverb',
    input,
    output,
    latency: 0,
    update(params) {
      latest = params as ReverbParams
      node?.port.postMessage(spacerNormalized(latest))
    },
    dispose() {
      disposed = true
      input.disconnect()
      node?.disconnect()
      node?.port.close()
      output.disconnect()
    },
    reduction: () => 0,
  }
}

export function createEffectUnit(ctx: BaseAudioContext, effect: Pick<Effect, 'type' | 'params'>, env: UnitEnv): EffectUnit {
  const unit =
    effect.type === 'eq'
      ? createEq(ctx)
      : effect.type === 'delay'
        ? createDelay(ctx)
        : effect.type === 'reverb'
          ? createReverb(ctx, env.worklets ?? Promise.resolve())
          : createCompressor(ctx)
  unit.update(effect.params, false, env) // 처음엔 바로 정확한 값으로
  return unit
}
