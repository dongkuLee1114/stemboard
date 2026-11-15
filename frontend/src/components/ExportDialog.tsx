import { useEffect, useRef, useState } from 'react'
import type { RenderResult } from '../audio/exportMix'
import { formatDuration } from '../format'
import { encodeWav, type WavFormat } from '../wavEncode'

interface Props {
  fileName: string
  /** 처음 고를 샘플레이트 (프로젝트 스템에 맞춰) */
  defaultSampleRate: number
  /** Free 플랜이면 이펙트·링 모듈 없이 나간다 */
  proFeatures: boolean
  render: (sampleRate: number, onProgress: (fraction: number) => void) => Promise<RenderResult>
  onClose: () => void
}

const FORMATS: { value: WavFormat; label: string }[] = [
  { value: 'PCM_24', label: '24-bit (믹스·마스터링용)' },
  { value: 'PCM_16', label: '16-bit (CD · 디더 포함)' },
  { value: 'FLOAT', label: '32-bit float (클리핑 없음)' },
]

type State =
  | { kind: 'idle' }
  | { kind: 'rendering'; progress: number }
  | { kind: 'done'; url: string; seconds: number; peak: number; format: WavFormat; size: number }
  | { kind: 'error'; message: string }

const peakDb = (peak: number) => (peak > 0 ? 20 * Math.log10(peak) : -Infinity)

/** 곡 전체를 WAV로 내보내기 (지금 들리는 그대로: 볼륨·팬·뮤트·솔로·이펙트·마스터) */
export function ExportDialog({ fileName, defaultSampleRate, proFeatures, render, onClose }: Props) {
  const [sampleRate, setSampleRate] = useState(defaultSampleRate)
  const [format, setFormat] = useState<WavFormat>('PCM_24')
  const [state, setState] = useState<State>({ kind: 'idle' })
  const link = useRef<HTMLAnchorElement>(null)
  const busy = state.kind === 'rendering'

  // 다 쓴 파일 주소는 메모리에서 놓아준다
  const url = state.kind === 'done' ? state.url : null
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url])

  // 다 만들면 바로 내려받기
  useEffect(() => {
    if (state.kind === 'done') link.current?.click()
  }, [state.kind])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  async function start() {
    setState({ kind: 'rendering', progress: 0 })
    try {
      const result = await render(sampleRate, (progress) => setState({ kind: 'rendering', progress }))
      const wav = encodeWav(result.channels, result.sampleRate, format)
      const blob = new Blob([wav], { type: 'audio/wav' })
      setState({
        kind: 'done',
        url: URL.createObjectURL(blob),
        seconds: result.seconds,
        peak: result.peak,
        format,
        size: blob.size,
      })
    } catch (err) {
      setState({ kind: 'error', message: err instanceof Error ? err.message : '내보내지 못했어요' })
    }
  }

  return (
    <div className="picker overlay" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <section className="picker-card export-card" role="dialog" aria-label="내보내기">
        <header className="picker-head">
          <h1>내보내기</h1>
          <button className="fx-close" onClick={onClose} disabled={busy} aria-label="닫기" title="닫기 (Esc)">
            ✕
          </button>
        </header>

        <p className="export-file">{fileName}</p>
        <p className="export-note">
          곡 처음부터 마지막 클립 끝까지, 지금 들리는 그대로 (볼륨·팬·뮤트·솔로·이펙트·마스터). 딜레이·리버브의 울림도
          끝까지 담아요.
          {!proFeatures && <strong> Free 플랜은 이펙트·링 모듈 없이 내보내요.</strong>}
        </p>

        <div className="export-options">
          <label>
            샘플레이트
            <select value={sampleRate} disabled={busy} onChange={(e) => setSampleRate(Number(e.target.value))}>
              <option value={44100}>44.1 kHz</option>
              <option value={48000}>48 kHz</option>
            </select>
          </label>
          <label>
            형식
            <select value={format} disabled={busy} onChange={(e) => setFormat(e.target.value as WavFormat)}>
              {FORMATS.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        {state.kind === 'rendering' && (
          <div className="export-progress" role="status">
            <div className="upload-bar" aria-hidden>
              <div style={{ width: `${Math.round(state.progress * 100)}%` }} />
            </div>
            렌더링 중… {Math.round(state.progress * 100)}%
          </div>
        )}
        {state.kind === 'error' && (
          <p className="picker-error" role="alert">
            {state.message}
          </p>
        )}
        {state.kind === 'done' && (
          <div className="export-done" role="status">
            <p>
              완료 · {formatDuration(state.seconds)} · {(state.size / (1024 * 1024)).toFixed(1)} MB · 피크{' '}
              {Number.isFinite(peakDb(state.peak)) ? `${peakDb(state.peak).toFixed(1)} dBFS` : '무음'}
            </p>
            {state.peak > 1 && state.format !== 'FLOAT' && (
              <p className="export-warn">
                0 dBFS를 넘은 곳이 잘렸어요. 마스터 볼륨을 {Math.ceil(peakDb(state.peak) * 10) / 10} dB 이상 낮추거나 32-bit
                float로 내보내세요.
              </p>
            )}
            <a ref={link} href={state.url} download={fileName}>
              다시 받기
            </a>
          </div>
        )}

        <div className="export-actions">
          <button className="primary" onClick={() => void start()} disabled={busy}>
            {busy ? '만드는 중…' : state.kind === 'done' ? '다시 만들기' : 'WAV 만들기'}
          </button>
        </div>
      </section>
    </div>
  )
}
