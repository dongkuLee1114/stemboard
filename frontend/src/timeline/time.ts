import type { Clip, Stem } from '../api'

/** 1박(4분음표) = 960틱. 백엔드 PPQ와 같은 값이어야 한다 */
export const PPQ = 960

export interface Tempo {
  bpm: number
  timeSigNum: number // 박자표 분자 (4/4의 앞 4)
  timeSigDen: number // 박자표 분모 (4/4의 뒤 4)
}

// ---------- 단위 변환 ----------

export const ticksToSeconds = (ticks: number, bpm: number) => (ticks / PPQ) * (60 / bpm)

export const secondsToTicks = (seconds: number, bpm: number) => seconds * (bpm / 60) * PPQ

export const framesToSeconds = (frames: number, sampleRate: number) => frames / sampleRate

/** 박자표의 '한 박' 길이. 4/4는 4분음표(960), 6/8은 8분음표(480) */
export const ticksPerBeat = (t: Tempo) => (PPQ * 4) / t.timeSigDen

export const ticksPerBar = (t: Tempo) => ticksPerBeat(t) * t.timeSigNum

// ---------- 클립 길이 ----------

type ClipLike = Pick<Clip, 'length_frames' | 'stretch_mode'>
type StemLike = Pick<Stem, 'sample_rate' | 'bpm'>

/**
 * 프로젝트 BPM에서 원본 1초가 실제로 몇 초로 재생되는지.
 * - none: 그대로 (1)
 * - resample / stretch: 스템 BPM → 프로젝트 BPM에 맞춰 늘이거나 줄임
 */
export function timeScale(clip: Pick<Clip, 'stretch_mode'>, stem: StemLike, projectBpm: number) {
  if (clip.stretch_mode === 'none' || stem.bpm === null) return 1
  return stem.bpm / projectBpm
}

/** resample 모드의 재생 속도 (playbackRate). 다른 모드는 1 */
export function playbackRate(clip: Pick<Clip, 'stretch_mode'>, stem: StemLike, projectBpm: number) {
  if (clip.stretch_mode !== 'resample' || stem.bpm === null) return 1
  return projectBpm / stem.bpm
}

/** 클립이 타임라인에서 차지하는 실제 재생 시간(초) */
export function clipDurationSeconds(clip: ClipLike, stem: StemLike, projectBpm: number) {
  return framesToSeconds(clip.length_frames, stem.sample_rate) * timeScale(clip, stem, projectBpm)
}

/** 클립이 타임라인에서 차지하는 길이(틱). 그리기용이라 소수일 수 있다 */
export function clipLengthTicks(clip: ClipLike, stem: StemLike, projectBpm: number) {
  return secondsToTicks(clipDurationSeconds(clip, stem, projectBpm), projectBpm)
}

// ---------- 그리드 ----------

export type Grid = 'bar' | 'beat' | '1/2' | '1/4' | 'none'

/** 그리드 한 칸의 길이(틱). 'none'은 1틱 (사실상 스냅 없음) */
export function gridTicks(grid: Grid, t: Tempo): number {
  switch (grid) {
    case 'bar':
      return ticksPerBar(t)
    case 'beat':
      return ticksPerBeat(t)
    case '1/2':
      return ticksPerBeat(t) / 2
    case '1/4':
      return ticksPerBeat(t) / 4
    case 'none':
      return 1
  }
}

/** 가장 가까운 그리드 칸으로 맞춘다. 음수는 0으로 */
export function snap(ticks: number, grid: number): number {
  return Math.max(0, Math.round(ticks / grid) * grid)
}

/** 틱 위치를 "마디.박" (1부터 시작)으로. 메모 위치 표시 등에 쓴다 */
export function formatBarBeat(ticks: number, t: Tempo): string {
  const bar = Math.floor(ticks / ticksPerBar(t)) + 1
  const beat = Math.floor((ticks % ticksPerBar(t)) / ticksPerBeat(t)) + 1
  return `${bar}.${beat}`
}