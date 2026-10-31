import { describe, expect, it } from 'vitest'
import { clipEndTick, dragCopy, duplicateClip, moveClip, snapUp, splitClip, trimEnd, trimStart } from './edit'
import { PPQ } from './time'


const BAR = 4 * PPQ // 4/4 한 마디 = 3840틱

// 128 BPM으로 만든 4마디 루프, 48kHz (4마디 = 7.5초 = 360000샘플).
// 48kHz를 고른 이유: 1마디가 정확히 90000샘플로 나눠떨어져서 기대값을 정수로 쓸 수 있다
const stem = { sample_rate: 48000, bpm: 128, frames: 7.5 * 48000 }

function makeClip(overrides: Partial<Parameters<typeof splitClip>[0]> = {}) {
  return {
    stem_id: 1,
    start_tick: BAR * 2,
    offset_frames: 0,
    length_frames: stem.frames,
    stretch_mode: 'none' as const,
    ...overrides,
  }
}

/** 재현 가능한 의사 난수 (테스트가 매번 같은 값으로 돌도록) */
function seeded(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 2 ** 32
    return seed / 2 ** 32
  }
}

describe('자르기', () => {
  it('앞 조각 + 뒤 조각 = 원래 클립 (샘플 하나도 잃지 않음)', () => {
    const rand = seeded(42)
    // 44.1kHz는 1마디가 소수 샘플(82687.5)이라 반올림이 일어나는 경우까지 확인
    const stems = [stem, { sample_rate: 44100, bpm: 128, frames: 330750 }]
    const modes = ['none', 'resample', 'stretch'] as const

    for (const s of stems) {
      for (const mode of modes) {
        for (const bpm of [90, 128, 140.5, 174]) {
          const clip = makeClip({ stretch_mode: mode, offset_frames: 1234, length_frames: s.frames - 1234 })
          const end = clipEndTick(clip, s, bpm)

          for (let i = 0; i < 200; i++) {
            const at = clip.start_tick + rand() * (end - clip.start_tick)
            const result = splitClip(clip, s, at, bpm)
            if (!result) continue
            expect(result.left.length_frames + result.right.length_frames).toBe(clip.length_frames)
            expect(result.right.offset_frames).toBe(clip.offset_frames + result.left.length_frames)
            expect(result.right.start_tick).toBe(Math.round(at))
            expect(Number.isInteger(result.left.length_frames)).toBe(true)
          }
        }
      }
    }
  })

  it('128 BPM 그대로면 2마디 지점에서 자를 때 정확히 절반', () => {
    const clip = makeClip()
    const result = splitClip(clip, stem, clip.start_tick + BAR * 2, 128)!
    expect(result.left.length_frames).toBe(stem.frames / 2)
  })

  it('stretch 모드는 프로젝트 BPM이 달라도 마디 기준으로 잘린다', () => {
    const clip = makeClip({ stretch_mode: 'stretch' })
    const result = splitClip(clip, stem, clip.start_tick + BAR, 140)! // 4마디 중 1마디
    expect(result.left.length_frames).toBe(stem.frames / 4)
  })

  it('클립 밖이나 양 끝에서는 자르지 않는다', () => {
    const clip = makeClip()
    const end = clipEndTick(clip, stem, 128)
    expect(splitClip(clip, stem, clip.start_tick, 128)).toBeNull()
    expect(splitClip(clip, stem, end, 128)).toBeNull()
    expect(splitClip(clip, stem, 0, 128)).toBeNull()
    expect(splitClip(clip, stem, end + 100, 128)).toBeNull()
  })
})

describe('복제', () => {
  it('클립 바로 뒤에 같은 구간을 하나 더 만든다', () => {
    const clip = makeClip()
    const copy = duplicateClip(clip, stem, 128, BAR)
    expect(copy.start_tick).toBe(clip.start_tick + BAR * 4)
    expect(copy.offset_frames).toBe(clip.offset_frames)
    expect(copy.length_frames).toBe(clip.length_frames)
  })

  it('resample 루프는 BPM이 바뀌어도 정확히 4마디 뒤 (오차로 한 칸 밀리지 않음)', () => {
    const clip = makeClip({ stretch_mode: 'resample' })
    for (const bpm of [90, 140, 174]) {
      expect(duplicateClip(clip, stem, bpm, BAR).start_tick).toBe(clip.start_tick + BAR * 4)
    }
  })

  it('길이가 그리드에 안 맞으면 다음 칸 경계로 올린다', () => {
    const clip = makeClip({ length_frames: 48000 }) // 1초 = 128 BPM에서 2.13박
    expect(duplicateClip(clip, stem, 128, PPQ).start_tick).toBe(clip.start_tick + PPQ * 3)
  })

  it('snapUp: 경계 위면 그대로, 아니면 올림', () => {
    expect(snapUp(3840, 3840)).toBe(3840)
    expect(snapUp(3840.0000001, 3840)).toBe(3840)
    expect(snapUp(3841, 3840)).toBe(7680)
  })
})

describe('이동', () => {
  it('그리드에 맞춰 옮기고 0보다 앞으로는 못 간다', () => {
    expect(moveClip({ start_tick: 3840 }, 1000, PPQ).start_tick).toBe(4800)
    expect(moveClip({ start_tick: 960 }, -5000, PPQ).start_tick).toBe(0)
  })
})

describe('Shift+드래그 복제', () => {
  it('드래그한 위치(그리드 스냅)에 같은 구간의 복사본을 만든다', () => {
    const clip = makeClip({ offset_frames: 500, length_frames: 9000, stretch_mode: 'resample' })
    const copy = dragCopy(clip, BAR * 3 + 100, BAR, false)!
    expect(copy.start_tick).toBe(clip.start_tick + BAR * 3)
    expect(copy).toMatchObject({
      stem_id: clip.stem_id,
      offset_frames: 500,
      length_frames: 9000,
      stretch_mode: 'resample',
    })
  })

  it('원본은 바뀌지 않는다', () => {
    const clip = makeClip()
    const before = { ...clip }
    dragCopy(clip, BAR, BAR, false)
    expect(clip).toEqual(before)
  })

  it('같은 트랙 제자리에 놓으면 복사하지 않는다 (완전히 겹치는 클립 방지)', () => {
    const clip = makeClip()
    expect(dragCopy(clip, 100, BAR, false)).toBeNull() // 스냅하면 이동량 0
  })

  it('다른 트랙으로 옮기면 같은 시간 위치라도 복사한다', () => {
    const clip = makeClip()
    expect(dragCopy(clip, 0, BAR, true)?.start_tick).toBe(clip.start_tick)
  })
})

describe('길이 조절', () => {
  it('왼쪽 끝을 오른쪽으로: 앞부분이 잘리고 끝 위치는 그대로', () => {
    const clip = makeClip()
    const endBefore = clipEndTick(clip, stem, 128)
    const trimmed = trimStart(clip, stem, clip.start_tick + BAR, 128)
    expect(trimmed.offset_frames).toBe(stem.frames / 4)
    expect(trimmed.length_frames).toBe((stem.frames * 3) / 4)
    expect(clipEndTick({ ...clip, ...trimmed }, stem, 128)).toBeCloseTo(endBefore, 3)
  })

  it('왼쪽 끝을 원본 시작보다 앞으로 끌어도 원본 맨 앞에서 멈춘다', () => {
    const clip = makeClip({ start_tick: BAR * 4, offset_frames: 48000, length_frames: stem.frames - 48000 })
    const trimmed = trimStart(clip, stem, 0, 128)
    expect(trimmed.offset_frames).toBe(0)
    expect(trimmed.length_frames).toBe(stem.frames)
  })

  it('왼쪽 끝을 오른쪽 끝 너머로 끌어도 최소 1샘플은 남는다', () => {
    const clip = makeClip()
    expect(trimStart(clip, stem, clip.start_tick + BAR * 100, 128).length_frames).toBe(1)
  })

  it('오른쪽 끝: 줄이기, 원본 끝까지만 늘리기', () => {
    const clip = makeClip({ length_frames: stem.frames / 2 })
    expect(trimEnd(clip, stem, clip.start_tick + BAR, 128).length_frames).toBe(stem.frames / 4)
    expect(trimEnd(clip, stem, clip.start_tick + BAR * 100, 128).length_frames).toBe(stem.frames)
    expect(trimEnd(clip, stem, clip.start_tick - 100, 128).length_frames).toBe(1)
  })
})