import type { Track, TrackPatch } from '../api'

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
}

const formatDb = (db: number) => (db <= -60 ? '-∞ dB' : `${db > 0 ? '+' : ''}${db.toFixed(1)} dB`)
const formatPan = (pan: number) =>
  Math.abs(pan) < 0.005 ? 'C' : `${pan < 0 ? 'L' : 'R'}${Math.round(Math.abs(pan) * 100)}`

function LockIcon() {
  return (
    <svg className="lock-icon" viewBox="0 0 12 12" aria-hidden="true">
      <path d="M3.5 5V3.75a2.5 2.5 0 0 1 5 0V5" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <rect x="2" y="5" width="8" height="6" rx="1.2" fill="currentColor" />
    </svg>
  )
}

/** 트랙 이름 + 켜짐 표시등 + 팬 + 볼륨. 슬라이더는 더블클릭하면 기본값으로 */
export function TrackHeader({ track, height, onToggle, onSolo, onToggleLock, onChange }: Props) {
  const on = !track.muted
  return (
    <div
      className={[
        'track-header',
        on ? '' : 'silent',
        height < 58 ? 'compact' : '', // 볼륨 줄 숨김
        height < 40 ? 'tiny' : '', // 이름만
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
        <span className="track-name" title={track.name}>
          {track.name}
        </span>
      </div>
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
