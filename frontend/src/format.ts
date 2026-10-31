const BIT_DEPTH: Record<string, string> = {
  PCM_16: '16-bit',
  PCM_24: '24-bit',
  PCM_32: '32-bit',
  FLOAT: '32-bit float',
}

export const formatBitDepth = (subtype: string) => BIT_DEPTH[subtype] ?? subtype

/** 44100 → "44.1 kHz", 192000 → "192 kHz" */
export const formatSampleRate = (hz: number) => `${Number((hz / 1000).toFixed(1))} kHz`

/** 65.25 → "1:05.3" */
export function formatDuration(sec: number) {
  const t = Math.round(sec * 10) / 10 // 먼저 0.1초 단위로 반올림해야 59.96초가 "0:60.0"이 되지 않음
  const m = Math.floor(t / 60)
  const s = (t - m * 60).toFixed(1).padStart(4, '0')
  return `${m}:${s}`
}

export function formatSize(bytes: number) {
  const mb = bytes / (1024 * 1024)
  return mb < 1 ? `${Math.ceil(bytes / 1024)} KB` : `${mb.toFixed(1)} MB`
}

export const formatChannels = (n: number) => (n === 1 ? 'Mono' : n === 2 ? 'Stereo' : `${n}ch`)