import type { Project, Track } from '../api'
import { dbToGain } from './schedule'

/**
 * 링 모듈레이션 사이드체인 (RMSC, Virtual Riot 등이 소개한 방식).
 *
 *   출력 = 원래 소리 × (1 − Mix × Env(|SC 소리 × Drive|))   (|…|는 1을 넘지 않게)
 *
 * Env는 Attack/Release 엔벨로프 (KHS Compactor처럼). 둘 다 0이면 Env(x) = x 그대로 = 순수 RMSC.
 *
 * SC 트랙(킥 등)의 파형을 정류(절댓값)해서, 그 크기만큼 RM 트랙의 볼륨을 샘플 단위로 깎는다.
 * 컴프레서처럼 소리 크기를 '감지'하느라 늦어지는 게 없어서, 킥이 큰 순간에 정확히 그만큼 비워 준다.
 * (링 모듈 = 곱하기. '원래 소리 + 원래 소리 × (−|킥|)'을 한 번에 계산한 것과 같다)
 *
 *   SC 트랙들 (페이더 앞) ─▶ 합침 ─▶ × Drive ─▶ |x| (최대 1) ─▶ Attack/Release ─▶ LPF ─▶ × (−Mix) ─┐
 *                                                                          ▼ (볼륨 자리에 더함)
 *   RM 트랙 ───────────────────────────────────────────────────▶ 볼륨 [기본 1] ─▶ 트랙 페이더
 */

export interface RingModSettings {
  on: boolean
  /** 깎는 깊이 0 ~ 1 (1이면 SC가 최대일 때 완전히 비움) */
  mix: number
  /** SC 소리를 키우는 양 (dB). 킥이 작게 녹음돼 있어도 충분히 깎이게 */
  driveDb: number
  /** 정류한 SC를 부드럽게 (Hz). 20000이면 거의 그대로 */
  lpfHz: number
  /** SC가 커질 때 따라가는 시간 (ms). 0이면 즉시 */
  attackMs: number
  /** SC가 작아질 때 따라가는 시간 (ms). 0이면 즉시. 길수록 '펌핑'이 길게 남는다 */
  releaseMs: number
}

export const ringModSettings = (
  p: Pick<Project, 'rm_on' | 'rm_mix' | 'rm_drive_db' | 'rm_lpf_hz' | 'rm_attack_ms' | 'rm_release_ms'>,
): RingModSettings => ({
  on: p.rm_on,
  mix: p.rm_mix,
  driveDb: p.rm_drive_db,
  lpfHz: p.rm_lpf_hz,
  attackMs: p.rm_attack_ms,
  releaseMs: p.rm_release_ms,
})

export interface TrackRingMod {
  /** 이 트랙의 소리를 SC 신호로 보냄 */
  send: boolean
  /** 이 트랙이 깎임 */
  affected: boolean
}

export interface RingModPlan {
  /** 실제로 소리를 바꾸는지 (Pro + 켜짐 + SC 트랙이 하나 이상 + Mix > 0) */
  active: boolean
  /** 정류하기 전에 SC에 곱하는 배율 */
  drive: number
  /** 깎는 깊이 (0이면 영향 없음) */
  depth: number
  lpfHz: number
  /** 초 단위 */
  attack: number
  release: number
  tracks: Map<number, TrackRingMod>
}

const OFF: TrackRingMod = { send: false, affected: false }

export function planRingMod(
  tracks: Pick<Track, 'id' | 'sidechain' | 'ring_mod'>[],
  settings: RingModSettings,
  allowed: boolean,
): RingModPlan {
  const active = allowed && settings.on && settings.mix > 0 && tracks.some((t) => t.sidechain)
  return {
    active,
    drive: dbToGain(settings.driveDb),
    depth: active ? settings.mix : 0,
    lpfHz: settings.lpfHz,
    attack: settings.attackMs / 1000,
    release: settings.releaseMs / 1000,
    tracks: new Map(tracks.map((t) => [t.id, active ? { send: t.sidechain, affected: t.ring_mod } : OFF])),
  }
}

/** 한 샘플에서의 볼륨 배율 (화면 설명·테스트용. 실제 소리는 Web Audio 노드가 같은 계산을 한다) */
export function rmscGain(sc: number, settings: Pick<RingModSettings, 'mix' | 'driveDb'>): number {
  return 1 - settings.mix * Math.min(1, Math.abs(sc) * dbToGain(settings.driveDb))
}

/** 정류(절댓값) 곡선. 범위를 넘는 입력은 끝값(1)에 붙는다 = 최대 1 */
export function rectifierCurve(points = 4097): Float32Array<ArrayBuffer> {
  return Float32Array.from({ length: points }, (_, i) => Math.abs((i / (points - 1)) * 2 - 1))
}

/** 트랙의 SC를 켜면 그 트랙의 RM은 자동으로 끈다 (자기 소리로 자기를 깎지 않게). 끌 때는 RM을 건드리지 않는다 */
export function toggleSidechain(track: Pick<Track, 'sidechain' | 'ring_mod'>): { sidechain: boolean; ring_mod?: boolean } {
  return track.sidechain ? { sidechain: false } : { sidechain: true, ring_mod: false }
}
