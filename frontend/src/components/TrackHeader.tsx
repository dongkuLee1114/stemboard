import { useEffect, useRef, useState } from 'react'
import type { Track, TrackPatch } from '../api'
import { LockIcon } from './icons'

interface Props {
  track: Track
  height: number
  /** 클릭: 켜기 ↔ 끄기 */
  onToggle: () => void
  /** 우클릭: 솔로 */
  onSolo: () => void
  /** Shift+클릭: 잠금 ↔ 해제 */
  onToggleLock: () => void
  /** 팬·볼륨 */
  onChange: (patch: TrackPatch) => void
  /** 이 트랙의 이펙트 패널이 열려 있음 */
  fxOpen: boolean
  /** Free 플랜이라 이펙트가 소리에 적용되지 않음 */
  effectsAllowed: boolean
  /** FX 버튼: 이펙트 패널 열기/닫기 */
  onToggleEffects: () => void
  /** 링 모듈레이션이 지금 소리를 바꾸는 중 (SC 트랙이 있고 켜져 있음) */
  ringModActive: boolean
  /** SC 버튼: 이 트랙을 링 모듈레이터 입력으로 */
  onToggleSidechain: () => void
  /** RM 버튼: 이 트랙이 링 모듈레이션을 받을지 */
  onToggleRingMod: () => void
  /** 트랙 삭제 (클립·이펙트 포함) */
  onDelete: () => void
}

const formatDb = (db: number) => (db <= -60 ? '-∞ dB' : `${db > 0 ? '+' : ''}${db.toFixed(1)} dB`)
const formatPan = (pan: number) =>
  Math.abs(pan) < 0.005 ? 'C' : `${pan < 0 ? 'L' : 'R'}${Math.round(Math.abs(pan) * 100)}`

/** 트랙 이름 + 켜짐 표시등 + 팬 + 볼륨. 슬라이더는 더블클릭하면 기본값으로 */
export function TrackHeader({
  track,
  height,
  onToggle,
  onSolo,
  onToggleLock,
  onChange,
  fxOpen,
  effectsAllowed,
  onToggleEffects,
  ringModActive,
  onToggleSidechain,
  onToggleRingMod,
  onDelete,
}: Props) {
  // 트랙 이름을 누르면: 이름 바꾸기 · 삭제 (볼륨·팬 줄 자리에 잠깐 보인다)
  const [menu, setMenu] = useState<'closed' | 'open' | 'rename' | 'confirm'>('closed')
  const [name, setName] = useState(track.name)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (menu === 'closed') return
    const close = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setMenu('closed')
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenu('closed')
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [menu])
  const rename = () => {
    const next = name.trim().slice(0, 100)
    if (next && next !== track.name) onChange({ name: next })
    setMenu('closed')
  }

  const proLock = effectsAllowed ? '' : ' (Pro 플랜 전용)'
  const on = !track.muted
  const fxCount = track.effects.length
  const fxActive = effectsAllowed && track.effects.some((e) => e.enabled)
  return (
    <div
      ref={root}
      className={[
        'track-header',
        menu !== 'closed' ? 'menu-open' : '',
        on ? '' : 'silent',
        height < 58 ? 'compact' : '', // 볼륨 줄 숨김
        height < 40 ? 'tiny' : '', // 이름만
        fxOpen ? 'fx-open' : '',
      ].join(' ')}
      style={{ height }}
    >
      <div className="track-title">
        <button
          className={`track-led ${on ? 'on' : ''}`}
          aria-pressed={on}
          aria-label={`${track.name} ${on ? '켜짐' : '꺼짐'}${track.locked ? ', 잠김' : ''}`}
          title="클릭: 켜기/끄기 · 우클릭: 솔로 · Shift+클릭: 잠금"
          onMouseDown={(e) => e.preventDefault()} // 포커스를 받지 않게 (스페이스바는 재생 전용)
          onClick={(e) => (e.shiftKey ? onToggleLock() : onToggle())}
          onContextMenu={(e) => {
            e.preventDefault()
            onSolo()
          }}
        />
        {track.locked && (
          <span className="track-lock" title="잠김: 솔로해도 꺼지지 않음 (Shift+클릭으로 해제)">
            <LockIcon />
          </span>
        )}
        {menu === 'rename' ? (
          <input
            className="track-name-input"
            autoFocus
            value={name}
            maxLength={100}
            aria-label="트랙 이름"
            onChange={(e) => setName(e.target.value)}
            onFocus={(e) => e.target.select()}
            onBlur={rename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') rename()
            }}
          />
        ) : (
          <button
            className="track-name"
            title={`${track.name} (눌러서 이름 바꾸기·삭제)`}
            aria-expanded={menu !== 'closed'}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setMenu((m) => (m === 'closed' ? 'open' : 'closed'))}
          >
            {track.name}
          </button>
        )}
        <button
          className={`track-sc ${track.sidechain ? 'on' : ''}`}
          aria-pressed={track.sidechain}
          aria-label={`${track.name} SC`}
          disabled={!effectsAllowed}
          title={`SC: 이 트랙 소리로 다른 트랙을 링 모듈레이션${proLock}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={onToggleSidechain}
        >
          SC
        </button>
        <button
          className={`track-rm ${track.ring_mod ? 'on' : ''} ${ringModActive ? '' : 'idle'}`}
          aria-pressed={track.ring_mod}
          aria-label={`${track.name} RM`}
          disabled={!effectsAllowed}
          title={`RM: 링 모듈레이션 받기${ringModActive ? '' : ' (지금은 SC 트랙이 없거나 꺼져 있어서 영향 없음)'}${proLock}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={onToggleRingMod}
        >
          RM
        </button>
        <button
          className={['track-fx', fxOpen ? 'open' : '', fxActive ? 'active' : '', fxCount && !effectsAllowed ? 'bypassed' : '']
            .filter(Boolean)
            .join(' ')}
          aria-pressed={fxOpen}
          aria-label={`${track.name} 이펙트${fxCount ? ` ${fxCount}개` : ''}`}
          title={
            fxCount && !effectsAllowed
              ? `이펙트 ${fxCount}개 (Free 플랜이라 적용 안 됨)`
              : fxCount
                ? `이펙트 ${fxCount}개`
                : '이펙트'
          }
          onMouseDown={(e) => e.preventDefault()}
          onClick={onToggleEffects}
        >
          FX{fxCount > 0 && <sup>{fxCount}</sup>}
        </button>
      </div>
      {(menu === 'open' || menu === 'confirm') && (
        <div className="track-menu" role="menu" aria-label={`${track.name} 메뉴`}>
          {menu === 'open' ? (
            <>
              <button
                role="menuitem"
                onClick={() => {
                  setName(track.name)
                  setMenu('rename')
                }}
              >
                이름 바꾸기
              </button>
              <button role="menuitem" className="danger" onClick={() => setMenu('confirm')}>
                트랙 삭제
              </button>
            </>
          ) : (
            <>
              <button
                role="menuitem"
                className="danger-button"
                onClick={() => {
                  setMenu('closed')
                  onDelete()
                }}
              >
                {track.clips.length > 0 ? `클립 ${track.clips.length}개와 삭제` : '삭제'}
              </button>
              <button role="menuitem" onClick={() => setMenu('closed')}>
                취소
              </button>
            </>
          )}
        </div>
      )}
      <div className="track-controls">
        <input
          className="pan"
          type="range"
          min={-1}
          max={1}
          step={0.01}
          value={track.pan}
          onChange={(e) => onChange({ pan: Number(e.target.value) })}
          onDoubleClick={() => onChange({ pan: 0 })}
          title={`팬 ${formatPan(track.pan)} (더블클릭: 가운데)`}
          aria-label="팬"
        />
        <span className="pan-value">{formatPan(track.pan)}</span>
      </div>
      <div className="track-volume">
        <input
          type="range"
          min={-60}
          max={6}
          step={0.5}
          value={track.gain_db}
          onChange={(e) => onChange({ gain_db: Number(e.target.value) })}
          onDoubleClick={() => onChange({ gain_db: 0 })}
          title={`볼륨 ${formatDb(track.gain_db)} (더블클릭: 0 dB)`}
          aria-label="볼륨"
        />
        <span className="vol-value">{formatDb(track.gain_db)}</span>
      </div>
    </div>
  )
}
