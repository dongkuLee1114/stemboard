/**
 * 엔벨로프 팔로워 (Attack / Release). 정류한 SC 신호를 따라가되,
 * 올라갈 때는 Attack 시간, 내려올 때는 Release 시간만큼 천천히 따라간다.
 * 둘 다 0이면 입력 그대로 (= 순수 RMSC).
 *
 * 오디오 처리기(envelope.worklet.ts)와 테스트가 이 함수를 같이 쓴다.
 */

/** 오디오 처리기 등록 이름 (envelope.worklet.ts) */
export const ENVELOPE_PROCESSOR = 'rmsc-envelope'

/** 한 샘플마다 남은 차이의 몇 배를 남길지. 시간(초)이 0이면 0 (즉시 따라감) */
export function envelopeCoef(seconds: number, sampleRate: number): number {
  return seconds > 0 ? Math.exp(-1 / (seconds * sampleRate)) : 0
}

export interface EnvelopeState {
  env: number
}

/**
 * input(0 이상)을 따라가는 엔벨로프를 output에 쓴다. state는 다음 블록으로 이어진다.
 * attackCoef·releaseCoef는 envelopeCoef로 만든다.
 */
export function followEnvelope(
  input: ArrayLike<number>,
  output: Float32Array,
  state: EnvelopeState,
  attackCoef: number,
  releaseCoef: number,
): void {
  let env = state.env
  for (let i = 0; i < output.length; i++) {
    const x = input[i] ?? 0
    const coef = x > env ? attackCoef : releaseCoef
    env = x + coef * (env - x)
    output[i] = env
  }
  state.env = env
}
