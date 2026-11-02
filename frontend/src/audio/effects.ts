import type { CompressorParams, Effect, EffectParams, EqParams } from '../api'
import { EQ_BAND_COUNT } from './effectSpecs'
import { COMPRESSOR_LATENCY, compressorOutputGain, eqBands } from './dsp'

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
  update(params: EffectParams, smooth: boolean): void
  /** 그래프에서 떼어내기 */
  dispose(): void
  /** 컴프레서가 지금 줄이고 있는 양 (dB, 0 또는 음수) */
  reduction(): number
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
function createEq(ctx: BaseAudioContext): EffectUnit {
  const filters = Array.from({ length: EQ_BAND_COUNT }, () => ctx.createBiquadFilter())
  for (let i = 0; i < filters.length - 1; i++) filters[i].connect(filters[i + 1])

  return {
    type: 'eq',
    input: filters[0],
    output: filters[filters.length - 1],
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
      for (const f of filters) f.disconnect()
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

export function createEffectUnit(ctx: BaseAudioContext, effect: Pick<Effect, 'type' | 'params'>): EffectUnit {
  const unit = effect.type === 'eq' ? createEq(ctx) : createCompressor(ctx)
  unit.update(effect.params, false) // 처음엔 바로 정확한 값으로
  return unit
}
