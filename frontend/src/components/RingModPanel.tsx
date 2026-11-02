import { useEffect, useRef, useState } from 'react'
import type { Plan, ProjectPatch, Track } from '../api'
import { RM_ATTACK, RM_DRIVE, RM_LPF, RM_MIX, RM_RELEASE } from '../audio/effectSpecs'
import { planRingMod, type RingModSettings } from '../audio/ringMod'
import { LockIcon } from './icons'
import { Knob } from './Knob'

interface Props {
  settings: RingModSettings
  tracks: Pick<Track, 'id' | 'sidechain' | 'ring_mod'>[]
  plan: Plan
  onChange: (patch: ProjectPatch) => void
}

/** 상단바의 RM 버튼 + 펼치는 설정창 (링 모듈레이션 사이드체인, 프로젝트 전체에 하나) */
export function RingModPanel({ settings, tracks, plan, onChange }: Props) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const locked = plan !== 'pro'
  const rm = planRingMod(tracks, settings, !locked)
  const scCount = tracks.filter((t) => t.sidechain).length
  const rmCount = tracks.filter((t) => t.ring_mod).length

  // 바깥을 누르거나 Esc를 누르면 닫힘
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  let status: string
  if (locked) status = 'Pro 플랜 전용이에요. 지금은 소리에 적용되지 않아요'
  else if (!settings.on) status = '꺼져 있어요'
  else if (scCount === 0) status = '트랙의 SC 버튼을 켜면, 그 트랙 소리만큼 RM이 켜진 트랙들을 깎아요'
  else if (settings.mix === 0) status = 'Mix가 0%라 깎지 않아요'
  else status = `SC 트랙 ${scCount}개의 소리만큼 RM 트랙 ${rmCount}개를 깎는 중`

  return (
    <div className="rm" ref={ref}>
      <button
        className={`rm-button ${rm.active ? 'active' : ''} ${open ? 'open' : ''}`}
        aria-expanded={open}
        aria-label="Ring Mod 설정"
        title="Ring Mod Sidechain 설정"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen((o) => !o)}
      >
        {locked && <LockIcon />} RM
      </button>
      {open && (
        <div className="rm-popover" role="dialog" aria-label="Ring Mod Sidechain">
          <div className="rm-head">
            <button
              className={`fx-power ${settings.on && !locked ? 'on' : ''}`}
              aria-pressed={settings.on}
              aria-label={`Ring Mod ${settings.on ? '켜짐' : '꺼짐'}`}
              disabled={locked}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onChange({ rm_on: !settings.on })}
            />
            <strong>Ring Mod Sidechain (RMSC)</strong>
          </div>
          <div className="fx-knobs">
            <Knob spec={RM_MIX} value={settings.mix} disabled={locked} onChange={(v) => onChange({ rm_mix: v })} />
            <Knob spec={RM_DRIVE} value={settings.driveDb} disabled={locked} onChange={(v) => onChange({ rm_drive_db: v })} />
            <Knob spec={RM_ATTACK} value={settings.attackMs} disabled={locked} onChange={(v) => onChange({ rm_attack_ms: v })} />
            <Knob
              spec={RM_RELEASE}
              value={settings.releaseMs}
              disabled={locked}
              onChange={(v) => onChange({ rm_release_ms: v })}
            />
            <Knob spec={RM_LPF} value={settings.lpfHz} disabled={locked} onChange={(v) => onChange({ rm_lpf_hz: v })} />
          </div>
          <p className={`rm-status ${rm.active ? 'active' : ''}`}>{status}</p>
          <p className="rm-help">
            출력 = 원음 × (1 − <b>Mix</b> × Env(|<b>SC</b> × <b>Drive</b>|)). <b>Attack</b>·<b>Release</b>가 0이면 킥 파형
            크기만큼 샘플 단위로 정확히 비우는 순수 RMSC, <b>Release</b>를 늘리면 킥 뒤로 펌핑이 길게 남아요.
            킥이 작게 녹음됐으면 <b>Drive</b>를 올려요.
          </p>
        </div>
      )}
    </div>
  )
}
