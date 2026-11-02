/**
 * 오디오 스레드에서 도는 엔벨로프 팔로워 (AudioWorklet).
 * 입력: 정류한 SC 신호 (채널 여러 개면 큰 쪽) → 출력: Attack/Release로 다듬은 1채널 신호.
 */
import { ENVELOPE_PROCESSOR, envelopeCoef, followEnvelope, type EnvelopeState } from './envelope'

// AudioWorklet 전역에만 있는 것들 (TypeScript 기본 타입에 없음)
declare const sampleRate: number
declare function registerProcessor(name: string, ctor: unknown): void
declare class AudioWorkletProcessor {
  constructor()
}

class EnvelopeProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'attack', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'release', defaultValue: 0, minValue: 0, maxValue: 5, automationRate: 'k-rate' },
    ]
  }

  private state: EnvelopeState = { env: 0 }
  private mono = new Float32Array(128)

  process(inputs: Float32Array[][], outputs: Float32Array[][], params: Record<string, Float32Array>) {
    const out = outputs[0][0]
    const channels = inputs[0]
    if (this.mono.length !== out.length) this.mono = new Float32Array(out.length)
    this.mono.fill(0)
    for (const ch of channels) for (let i = 0; i < out.length; i++) this.mono[i] = Math.max(this.mono[i], ch[i])
    followEnvelope(
      this.mono,
      out,
      this.state,
      envelopeCoef(params.attack[0], sampleRate),
      envelopeCoef(params.release[0], sampleRate),
    )
    return true // 입력이 잠깐 끊겨도 계속 살아 있게
  }
}

registerProcessor(ENVELOPE_PROCESSOR, EnvelopeProcessor)
