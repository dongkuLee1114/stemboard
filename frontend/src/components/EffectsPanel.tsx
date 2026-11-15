import { useEffect, useRef, useState, type CSSProperties } from 'react'
import type { CompressorParams, DelayParams, DelayTime, Effect, EffectPatch, EffectType, EqBand, EqParams, Plan, Track } from '../api'
import { delaySeconds } from '../audio/dsp'
import {
  COMPRESSOR_PARAMS,
  DELAY_NOTES,
  DELAY_PARAMS,
  DELAY_TIME_MS,
  EFFECT_NAMES,
  REVERB_PARAMS,
  EFFECT_TYPES,
  EQ_BAND_COLORS,
  EQ_BAND_TYPES,
  EQ_FREQ,
  EQ_GAIN,
  EQ_Q,
  usesGain,
  usesQ,
} from '../audio/effectSpecs'
import { EqGraph, type SpectrumSource } from './EqGraph'
import { LockIcon } from './icons'
import { Knob } from './Knob'

/** 백엔드 MAX_EFFECTS_PER_TRACK과 같은 값 */
export const MAX_EFFECTS = 10

interface Props {
  track: Track
  plan: Plan
  /** 프로젝트 BPM (딜레이 시간을 ms로 보여줄 때) */
  bpm: number
  /** 컴프레서가 지금 줄이고 있는 양 (dB) */
  getReduction: (effectId: number) => number
  /** EQ 전·후 스펙트럼 (그래프 뒤에 실시간으로) */
  getSpectrum: (effectId: number, pre: Float32Array<ArrayBuffer>, post: Float32Array<ArrayBuffer>) => number | null
  onAdd: (type: EffectType) => void
  onChange: (effect: Effect, patch: EffectPatch) => void
  onDelete: (effect: Effect) => void
  /** delta: -1 앞으로(왼쪽), +1 뒤로(오른쪽) */
  onMove: (effect: Effect, delta: -1 | 1) => void
  onClose: () => void
}

/**
 * 아래쪽 이펙트 패널: 선택한 트랙의 이펙트 체인. 왼쪽에서 오른쪽 순서로 소리가 통과한다.
 * Free 플랜에서는 추가·조절을 막고 소리에도 적용하지 않는다 (빼기·순서 바꾸기는 가능).
 */
export function EffectsPanel({ track, plan, bpm, getReduction, getSpectrum, onAdd, onChange, onDelete, onMove, onClose }: Props) {
  const locked = plan !== 'pro'
  const effects = [...track.effects].sort((a, b) => a.position - b.position || a.id - b.id)
  const full = effects.length >= MAX_EFFECTS

  return (
    <section className={`fx-panel ${locked ? 'locked' : ''}`} aria-label={`${track.name} 이펙트`}>
      <header className="fx-head">
        <span className="fx-badge">FX</span>
        <span className="fx-track" title={track.name}>
          {track.name}
        </span>
        <span className="fx-count">
          {effects.length}/{MAX_EFFECTS}
        </span>
        <div className="fx-add">
          {EFFECT_TYPES.map((type) => (
            <button
              key={type}
              disabled={locked || full}
              onClick={() => onAdd(type)}
              title={
                locked
                  ? 'Pro 플랜 전용 (Pro 계정으로 로그인하면 쓸 수 있어요)'
                  : full
                    ? `트랙 하나에 ${MAX_EFFECTS}개까지`
                    : `${EFFECT_NAMES[type].name} 추가`
              }
            >
              {locked ? <LockIcon /> : '+'} {EFFECT_NAMES[type].short}
            </button>
          ))}
        </div>
        {locked && (
          <span className="fx-lock-note">
            <LockIcon /> 이펙트는 Pro 전용이에요{effects.length > 0 && ' · 지금은 소리에 적용되지 않아요 (빼기·순서 변경은 가능)'}
          </span>
        )}
        <button className="fx-close" onClick={onClose} aria-label="이펙트 패널 닫기" title="닫기">
          ✕
        </button>
      </header>

      <div className="fx-chain">
        {effects.length === 0 && (
          <p className="fx-empty">
            {locked ? 'Pro 플랜에서 EQ와 컴프레서를 넣을 수 있어요' : '+ EQ / + 컴프로 이펙트를 넣어보세요. 왼쪽부터 차례로 소리가 통과해요'}
          </p>
        )}
        {effects.map((effect, i) => (
          <div key={effect.id} className="fx-slot">
            {i > 0 && (
              <span className="fx-arrow" aria-hidden="true">
                →
              </span>
            )}
            <EffectCard
              effect={effect}
              index={i}
              count={effects.length}
              locked={locked}
              bpm={bpm}
              getReduction={getReduction}
              getSpectrum={getSpectrum}
              onChange={(patch) => onChange(effect, patch)}
              onDelete={() => onDelete(effect)}
              onMove={(delta) => onMove(effect, delta)}
            />
          </div>
        ))}
      </div>
    </section>
  )
}

interface CardProps {
  effect: Effect
  index: number
  count: number
  locked: boolean
  bpm: number
  getReduction: (effectId: number) => number
  getSpectrum: Props['getSpectrum']
  onChange: (patch: EffectPatch) => void
  onDelete: () => void
  onMove: (delta: -1 | 1) => void
}

function EffectCard({ effect, index, count, locked, bpm, getReduction, getSpectrum, onChange, onDelete, onMove }: CardProps) {
  const name = EFFECT_NAMES[effect.type].name
  const on = effect.enabled

  return (
    <article className={`fx-card ${on ? '' : 'off'} ${locked ? 'locked' : ''}`} aria-label={name}>
      <div className="fx-card-head">
        <button
          className={`fx-power ${on && !locked ? 'on' : ''}`}
          aria-pressed={on}
          aria-label={`${name} ${on ? '켜짐' : '꺼짐'}`}
          title={locked ? 'Pro 플랜 전용' : on ? '끄기 (건너뛰기)' : '켜기'}
          disabled={locked}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onChange({ enabled: !on })}
        />
        <span className="fx-num">{index + 1}</span>
        <span className="fx-name">{name}</span>
        <span className="fx-card-tools">
          <button disabled={index === 0} onClick={() => onMove(-1)} aria-label="앞으로" title="앞으로 (먼저 통과)">
            ◀
          </button>
          <button disabled={index === count - 1} onClick={() => onMove(1)} aria-label="뒤로" title="뒤로 (나중에 통과)">
            ▶
          </button>
          <button className="fx-delete" onClick={onDelete} aria-label={`${name} 빼기`} title="빼기">
            ✕
          </button>
        </span>
      </div>

      <div className="fx-card-body">
        {effect.type === 'eq' ? (
          <EqEditor
            params={effect.params}
            locked={locked}
            dim={locked || !on}
            spectrum={(pre, post) => getSpectrum(effect.id, pre, post)}
            onChange={onChange}
          />
        ) : effect.type === 'delay' ? (
          <DelayEditor params={effect.params} locked={locked} bpm={bpm} onChange={onChange} />
        ) : effect.type === 'reverb' ? (
          <div className="fx-knobs-row">
            <div className="fx-knobs fx-knobs-spacer">
              {REVERB_PARAMS.map((p) => (
                <Knob
                  key={p.key}
                  spec={p}
                  value={effect.params[p.key]}
                  disabled={locked}
                  onChange={(v) => onChange({ params: { [p.key]: v } })}
                />
              ))}
            </div>
          </div>
        ) : (
          <CompressorEditor
            params={effect.params}
            locked={locked}
            reduction={() => getReduction(effect.id)}
            onChange={onChange}
          />
        )}
      </div>
    </article>
  )
}

interface EqEditorProps {
  params: EqParams
  locked: boolean
  dim: boolean
  spectrum: SpectrumSource
  onChange: (patch: EffectPatch) => void
}

const ANALYZER_KEY = 'stemboard:eqAnalyzer'

/** 스펙트럼 표시 켜기/끄기 (이 브라우저에 기억) */
function useAnalyzerSetting(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => {
    try {
      return localStorage.getItem(ANALYZER_KEY) !== 'off'
    } catch {
      return true
    }
  })
  const change = (next: boolean) => {
    setOn(next)
    try {
      localStorage.setItem(ANALYZER_KEY, next ? 'on' : 'off')
    } catch {
      // 저장이 막힌 환경: 이번에만
    }
  }
  return [on, change]
}

/** 8밴드 파라메트릭 EQ: 왼쪽 그래프(뒤에 실시간 스펙트럼) + 오른쪽 고른 밴드의 세부 조절 */
function EqEditor({ params, locked, dim, spectrum, onChange }: EqEditorProps) {
  const [selected, setSelected] = useState(2)
  const [analyzer, setAnalyzer] = useAnalyzerSetting()
  if (!Array.isArray(params.bands)) {
    return <p className="fx-empty">예전 형식의 EQ예요. ✕로 빼고 다시 넣어주세요</p>
  }
  const band = params.bands[selected]

  // 밴드는 항상 8개를 통째로 저장한다
  const changeBand = (index: number, patch: Partial<EqBand>) =>
    onChange({ params: { bands: params.bands.map((b, i) => (i === index ? { ...b, ...patch } : b)) } })

  return (
    <div className="eq-editor">
      <EqGraph
        bands={params.bands}
        selected={selected}
        disabled={locked}
        dim={dim}
        onSelect={setSelected}
        onChange={changeBand}
        spectrum={analyzer ? spectrum : undefined}
      />
      <div className="eq-side">
        <button
          className={`fx-toggle eq-analyzer ${analyzer ? 'on' : ''}`}
          aria-pressed={analyzer}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setAnalyzer(!analyzer)}
          title="그래프 뒤에 실시간 스펙트럼 (파랑: EQ 뒤 · 흰 선: EQ 전)"
        >
          Analyzer
        </button>
        <div className="eq-band-picker" role="radiogroup" aria-label="Band">
          {params.bands.map((b, i) => (
            <button
              key={i}
              role="radio"
              aria-checked={i === selected}
              aria-label={`Band ${i + 1}`}
              className={`${i === selected ? 'selected' : ''} ${b.on ? '' : 'off'}`}
              style={{ '--band': EQ_BAND_COLORS[i] } as CSSProperties}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setSelected(i)}
            >
              {i + 1}
            </button>
          ))}
        </div>
        <div className="eq-band-row">
          <button
            className={`fx-power ${band.on && !locked ? 'on' : ''}`}
            aria-pressed={band.on}
            aria-label={`Band ${selected + 1} ${band.on ? '켜짐' : '꺼짐'}`}
            title={band.on ? '밴드 끄기' : '밴드 켜기'}
            disabled={locked}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => changeBand(selected, { on: !band.on })}
          />
          <select
            value={band.type}
            disabled={locked}
            aria-label="Band type"
            onChange={(e) => changeBand(selected, { type: e.target.value as EqBand['type'], on: true })}
          >
            {EQ_BAND_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </div>
        <div className="fx-knobs">
          <Knob spec={EQ_FREQ} value={band.freq_hz} disabled={locked} onChange={(v) => changeBand(selected, { freq_hz: v })} />
          <Knob
            spec={EQ_GAIN}
            value={band.gain_db}
            disabled={locked || !usesGain(band.type)}
            onChange={(v) => changeBand(selected, { gain_db: v })}
          />
          <Knob
            spec={EQ_Q}
            value={band.q}
            disabled={locked || !usesQ(band.type)}
            onChange={(v) => changeBand(selected, { q: v })}
          />
        </div>
      </div>
    </div>
  )
}

interface CompressorEditorProps {
  params: CompressorParams
  locked: boolean
  reduction: () => number
  onChange: (patch: EffectPatch) => void
}

function CompressorEditor({ params, locked, reduction, onChange }: CompressorEditorProps) {
  return (
    <div className="fx-knobs-row">
      <div className="fx-knobs">
        {COMPRESSOR_PARAMS.map((p) => (
          <Knob
            key={p.key}
            spec={p}
            value={params[p.key]}
            disabled={locked}
            onChange={(v) => onChange({ params: { [p.key]: v } })}
          />
        ))}
      </div>
      <ReductionMeter reduction={reduction} />
    </div>
  )
}

interface DelayEditorProps {
  params: DelayParams
  locked: boolean
  bpm: number
  onChange: (patch: EffectPatch) => void
}

/** 딜레이: 시간(박자 또는 ms) · Ping-Pong · Feedback · Low/High Cut · Mix */
function DelayEditor({ params, locked, bpm, onChange }: DelayEditorProps) {
  const free = params.time === 'free'
  const ms = Math.round(delaySeconds(params, bpm) * 1000)
  return (
    <div className="fx-knobs-row fx-delay">
      <div className="fx-delay-time">
        <label className="fx-field">
          <span>Time</span>
          <select
            value={params.time}
            disabled={locked}
            aria-label="딜레이 시간"
            onChange={(e) => onChange({ params: { time: e.target.value as DelayTime } })}
          >
            {DELAY_NOTES.map((n) => (
              <option key={n.value} value={n.value}>
                {n.label}
              </option>
            ))}
            <option value="free">Free (ms)</option>
          </select>
        </label>
        {free ? (
          <Knob spec={DELAY_TIME_MS} value={params.time_ms} disabled={locked} onChange={(v) => onChange({ params: { time_ms: v } })} />
        ) : (
          <span className="fx-delay-ms" title={`${bpm} BPM 기준`}>
            {ms} ms
          </span>
        )}
        <button
          className={`fx-toggle ${params.ping_pong ? 'on' : ''}`}
          aria-pressed={params.ping_pong}
          disabled={locked}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onChange({ params: { ping_pong: !params.ping_pong } })}
          title="메아리가 왼쪽·오른쪽을 번갈아 가며 튄다"
        >
          Ping-Pong
        </button>
      </div>
      <div className="fx-knobs">
        {DELAY_PARAMS.map((p) => (
          <Knob
            key={p.key}
            spec={p}
            value={params[p.key] as number}
            disabled={locked}
            onChange={(v) => onChange({ params: { [p.key]: v } })}
          />
        ))}
      </div>
    </div>
  )
}

/** 게인 리덕션 미터: 컴프가 지금 소리를 얼마나 줄이는지 (0 ~ -24 dB) */
function ReductionMeter({ reduction }: { reduction: () => number }) {
  const barRef = useRef<HTMLDivElement>(null)
  const textRef = useRef<HTMLSpanElement>(null)
  const latest = useRef(reduction)
  useEffect(() => {
    latest.current = reduction
  })

  useEffect(() => {
    let frame = 0
    let shown = NaN
    const tick = () => {
      const db = Math.min(0, latest.current())
      const rounded = Math.round(db * 10) / 10
      if (rounded !== shown) {
        shown = rounded
        barRef.current!.style.height = `${Math.min(1, -db / 24) * 100}%`
        textRef.current!.textContent = rounded === 0 ? '0.0' : rounded.toFixed(1)
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [])

  return (
    <div className="gr-meter" title="게인 리덕션: 컴프가 지금 줄이고 있는 양 (dB)">
      <div className="gr-track">
        <div ref={barRef} className="gr-bar" />
      </div>
      <span ref={textRef} className="gr-text">
        0.0
      </span>
      <span className="gr-label">GR</span>
    </div>
  )
}
