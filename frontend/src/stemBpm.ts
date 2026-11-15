/**
 * 파일 이름에서 원래 BPM 짐작하기 (루프·스템은 보통 이름에 BPM을 붙인다).
 * - sure: "128bpm", "BPM 140", "Drums_92.5 BPM" 처럼 bpm이라고 적혀 있음 → 올리자마자 바로 입력
 * - 아니면: "drums_128.wav" 처럼 60~200 사이 숫자 하나 → 입력칸에 제안만 (테이크 번호일 수도 있어서)
 */
export interface BpmGuess {
  bpm: number
  sure: boolean
}

const MIN = 40
const MAX = 300

const inRange = (n: number) => Number.isFinite(n) && n >= MIN && n <= MAX

export function guessBpm(filename: string): BpmGuess | null {
  const name = filename.replace(/\.[^.]+$/, '') // 확장자 빼기
  const explicit = /(\d{2,3}(?:\.\d+)?)\s*[-_ ]?\s*bpm|bpm\s*[-_ :]?\s*(\d{2,3}(?:\.\d+)?)/i.exec(name)
  if (explicit) {
    const bpm = Number(explicit[1] ?? explicit[2])
    if (inRange(bpm)) return { bpm, sure: true }
  }
  // 구분자(_ - 공백 .)로 떨어진 숫자 중 60~200 사이가 딱 하나면 제안
  const numbers = name
    .split(/[\s_\-.()[\]]+/)
    .filter((part) => /^\d{2,3}$/.test(part))
    .map(Number)
    .filter((n) => n >= 60 && n <= 200)
  return numbers.length === 1 ? { bpm: numbers[0], sure: false } : null
}

/** 입력칸 글자 → BPM. 빈칸은 null(지우기), 범위 밖·숫자 아님은 undefined(무시) */
export function parseBpmInput(text: string): number | null | undefined {
  const t = text.trim()
  if (t === '') return null
  const n = Number(t)
  if (!Number.isFinite(n) || n <= 0 || n > 999) return undefined
  return Math.round(n * 1000) / 1000
}
