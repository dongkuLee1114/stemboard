import type { Track, TrackPatch } from '../api'

interface Props {
  track: Track
  height: number
  /** 다른 트랙이 솔로라서 지금 소리가 안 나는 상태 */
  silencedBySolo: boolean
  onChange: (patch: TrackPatch) => void
}

const formatDb = (db: number) => (db <= -60 ? '-∞ dB' : `${db > 0 ? '+' : ''}${db.toFixed(1)} dB`)
const formatPan = (pan: number) =>
  Math.abs(pan) < 0.005 ? 'C' : `${pan < 0 ? 'L' : 'R'}${Math.round(Math.abs(pan) * 100)}`

/** 트랙 이름 + 뮤트·솔로 + 팬 + 볼륨. 슬라이더는 더블클릭하면 기본값으로 */
export function TrackHeader({ track, height, silencedBySolo, onChange }: Props) {
  return (
    <div
      className={[
        'track-header',
        track.muted || silencedBySolo ? 'silent' : '',
        height < 58 ? 'compact' : '', // 볼륨 줄 숨김
        height < 40 ? 'tiny' : '', // 이름만
      ].join(' ')}
      style={{ height }}
    >
      <div className="track-name" title={track.name}>
        {track.name}
      </div>
      <div className="track-controls">
        <button
          className={`ms mute ${track.muted ? 'on' : ''}`}
          aria-pressed={track.muted}
          title="뮤트"
          onClick={() => onChange({ muted: !track.muted })}
        >
          M
        </button>
        <button
          className={`ms solo ${track.solo ? 'on' : ''}`}
          aria-pressed={track.solo}
          title="솔로"
          onClick={() => onChange({ solo: !track.solo })}
        >
          S
        </button>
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
