/**
 * 오디오 스레드에서 도는 virtualSpacer (AudioWorklet).
 * 입력 스테레오(모노면 양쪽 같게) → 출력 스테레오. 설정은 port 메시지로 받는다(원본 0~1 값).
 */
import { SPACER_PROCESSOR, VirtualSpacer, type SpacerNormalized } from './virtualSpacer'

// AudioWorklet 전역에만 있는 것들 (TypeScript 기본 타입에 없음)
declare const sampleRate: number
declare function registerProcessor(name: string, ctor: unknown): void
declare class AudioWorkletProcessor {
  readonly port: MessagePort
  constructor()
}

class SpacerProcessor extends AudioWorkletProcessor {
  private dsp = new VirtualSpacer(sampleRate)
  private zeros = new Float32Array(128)
  private spare = new Float32Array(128)

  constructor() {
    super()
    this.port.onmessage = (e: MessageEvent<Partial<SpacerNormalized>>) => this.dsp.setParams(e.data)
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]) {
    const out = outputs[0]
    const n = out[0].length
    if (this.zeros.length !== n) {
      this.zeros = new Float32Array(n)
      this.spare = new Float32Array(n)
    }
    // 입력이 없으면(앞의 클립이 끝남) 0을 넣어서 잔향 꼬리가 자연스럽게 사라지게
    const input = inputs[0] ?? []
    const L = input[0] ?? this.zeros
    const R = input[1] ?? L
    this.dsp.process(L, R, out[0], out[1] ?? this.spare)
    return true
  }
}

registerProcessor(SPACER_PROCESSOR, SpacerProcessor)
