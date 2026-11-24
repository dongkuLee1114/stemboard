import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import {
  addEffect,
  ApiError,
  joinProject,
  shareProject,
  clipBatch,
  createMemo,
  createTrack,
  deleteAllStems,
  deleteEffect,
  deleteMemo,
  deleteStem,
  deleteTrack,
  getLive,
  getProject,
  leaveLive,
  reorderEffects,
  translateMemo,
  updateMemo,
  updateEffect,
  updateProject,
  updateTrack,
  updateStem,
  updateTrackStates,
  uploadStem,
  type Clip,
  type ClipBatchInput,
  type ClipBatchResult,
  type Effect,
  type EffectPatch,
  type EffectType,
  type LangCode,
  type Memo,
  type MemoPatch,
  type Plan,
  type ProjectDetail,
  type ProjectPatch,
  type Stem,
  type Track,
  type TrackPatch,
  type Viewer,
} from './api'
import { AudioEngine } from './audio/engine'
import { planRingMod, ringModSettings, toggleSidechain } from './audio/ringMod'
import { BpmInput } from './components/BpmInput'
import { EffectsPanel } from './components/EffectsPanel'
import { ExportDialog } from './components/ExportDialog'
import { exportFileName, renderMix } from './audio/exportMix'
import { MasterControl } from './components/MasterControl'
import { MemoPanel, type NewMemoInput } from './components/MemoPanel'
import { ProjectPicker } from './components/ProjectPicker'
import { RingModPanel } from './components/RingModPanel'
import { Playlist } from './components/Playlist'
import { StemBrowser } from './components/StemBrowser'
import { Transport } from './components/Transport'
import { useAuth } from './auth'
import { goToPicker, markOpened, shareUrl, startingProject } from './currentProject'
import { startLiveSync } from './live'
import { clipCountsByStem, withoutStems } from './stems'
import { guessBpm } from './stemBpm'
import { openTodoCount, type TargetSetting } from './memos'
import { clipEndTick, snapUp } from './timeline/edit'
import { ClipHistory } from './timeline/history'
import { findClip, removeClip, upsertClip, type ClipFields } from './timeline/preview'
import { applyStateChanges, type StateChange } from './timeline/trackState'
import { ticksPerBar, type Grid, type Tempo } from './timeline/time'
import './App.css'

type Start =
  | { kind: 'loading' }
  | { kind: 'ready'; project: ProjectDetail }
  | { kind: 'pick'; notice?: string }
  | { kind: 'error'; message: string }

/**
 * 어떤 프로젝트를 열지 정하고(주소 /p/12 또는 공유 링크 → 그 프로젝트, 아니면 목록), 불러온 뒤 작업 화면을 보여준다
 */
function App() {
  const [start, setStart] = useState<Start>(() =>
    startingProject(window.location.pathname, window.location.search).kind === 'pick' ? { kind: 'pick' } : { kind: 'loading' },
  )

  useEffect(() => {
    const choice = startingProject(window.location.pathname, window.location.search)
    if (choice.kind !== 'open') return
    let cancelled = false
    const toPicker = (notice: string) => {
      window.history.replaceState(null, '', '/')
      setStart({ kind: 'pick', notice })
    }
    ;(async () => {
      try {
        // 공유 링크: 먼저 공동 작업자로 등록 (이미 들어와 있거나 내 프로젝트면 그대로)
        if (choice.shareToken) {
          try {
            await joinProject(choice.shareToken)
          } catch (err) {
            if (err instanceof ApiError && err.status === 404) return toPicker('공유 링크가 맞지 않거나 더 이상 쓸 수 없어요.')
            throw err
          }
        }
        const project = await getProject(choice.id)
        if (cancelled) return
        markOpened(project.id)
        setStart({ kind: 'ready', project })
      } catch (err) {
        if (cancelled) return
        if (err instanceof ApiError && err.status === 404) {
          // 없는 프로젝트 또는 다른 계정의 프로젝트 (서버는 둘을 구분해서 알려주지 않는다)
          toPicker(`프로젝트 #${choice.id}를 열 수 없어요. 지워졌거나, 다른 계정의 프로젝트라면 공유 링크로 들어와야 해요.`)
        } else {
          setStart({ kind: 'error', message: err instanceof Error ? err.message : '프로젝트를 불러오지 못했습니다' })
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const setProject = useCallback((update: SetStateAction<ProjectDetail | null>) => {
    setStart((s) => {
      if (s.kind !== 'ready') return s
      const next = typeof update === 'function' ? update(s.project) : update
      return next ? { kind: 'ready', project: next } : s
    })
  }, [])

  switch (start.kind) {
    case 'loading':
      return <main className="center">불러오는 중…</main>
    case 'error':
      return <main className="center">서버에 연결할 수 없습니다: {start.message}</main>
    case 'pick':
      return <ProjectPicker notice={start.notice} />
    case 'ready':
      return <Workspace project={start.project} setProject={setProject} />
  }
}

/** 이 브라우저에만 기억하는 작은 설정 (이름, 번역 언어). 저장소를 못 쓰는 환경이면 그냥 넘어간다 */
function remembered(key: string, fallback: string): string {
  try {
    return localStorage.getItem(key) ?? fallback
  } catch {
    return fallback
  }
}
function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    // 저장 못 해도 지금 화면에서는 그대로 쓴다
  }
}

/** 글자를 입력하는 칸에 포커스가 있으면 단축키를 쓰지 않는다 */
const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && target.closest('input:not([type=range]), select, textarea') !== null

interface WorkspaceProps {
  project: ProjectDetail
  setProject: Dispatch<SetStateAction<ProjectDetail | null>>
}

function Workspace({ project, setProject }: WorkspaceProps) {
  const [toast, setToast] = useState<string | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)

  async function copyLink() {
    let url: string
    try {
      const { token } = await shareProject(project.id)
      url = shareUrl(window.location.origin, project.id, token)
    } catch (err) {
      setToast(err instanceof Error ? err.message : '공유 링크를 만들지 못했어요')
      return
    }
    try {
      await navigator.clipboard.writeText(url)
      setToast('공유 링크를 복사했어요. 이 링크로 들어온 계정은 이 프로젝트를 함께 작업할 수 있어요')
    } catch {
      setToast(`이 주소를 복사해서 보내주세요: ${url}`)
    }
  }
  /** 오류가 아닌 안내 (주황 테두리) */
  const [notice, setNotice] = useState<string | null>(null)
  const { user, logout } = useAuth()
  // 플랜은 로그인한 계정에서 (서버도 같은 기준으로 막는다)
  const plan: Plan = user.plan
  const [grid, setGrid] = useState<Grid>('beat')
  const [uploading, setUploading] = useState<{ done: number; total: number; percent?: number } | null>(null)
  const tempId = useRef(-2) // 저장 전 임시 클립 id (-1은 드래그 미리보기용)
  const [fxTrackId, setFxTrackId] = useState<number | null>(null)

  // ---- 메모 ----
  const [memoOpen, setMemoOpen] = useState(false)
  const [selectedMemoId, setSelectedMemoId] = useState<number | null>(null)
  const [memoTarget, setMemoTarget] = useState<TargetSetting>(
    () => remembered('web-daw:memo-target', 'auto') as TargetSetting,
  )
  const [translating, setTranslating] = useState<Set<number>>(new Set())
  const fxTrack = project.tracks.find((t) => t.id === fxTrackId) ?? null
  const effectsAllowed = plan === 'pro'

  // ---- 재생 ----
  const [engine] = useState(() => new AudioEngine())
  const [playing, setPlaying] = useState(false)
  const [loadingAudio, setLoadingAudio] = useState(false)
  const [startTick, setStartTick] = useState(0)
  const positionTick = useCallback(() => engine.positionTick(), [engine])

  const tempo: Tempo = useMemo(
    () => ({ bpm: project.bpm, timeSigNum: project.time_sig_num, timeSigDen: project.time_sig_den }),
    [project.bpm, project.time_sig_num, project.time_sig_den],
  )

  // 놓을 곳이 아닌 데에 파일을 떨어뜨리면 브라우저가 그 파일을 열어버린다. 그걸 막는다
  useEffect(() => {
    const stop = (e: DragEvent) => e.preventDefault()
    window.addEventListener('dragover', stop)
    window.addEventListener('drop', stop)
    return () => {
      window.removeEventListener('dragover', stop)
      window.removeEventListener('drop', stop)
    }
  }, [])

  // 알림은 4초 뒤 자동으로 사라진다
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), 4000)
    return () => clearTimeout(timer)
  }, [toast])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), 3000)
    return () => clearTimeout(timer)
  }, [notice])

  // ---------- 재생 ----------

  async function playFrom(tick: number) {
    setLoadingAudio(true)
    try {
      const started = await engine.play(project.tracks, project.stems, project.bpm, tick)
      if (started) setPlaying(true)
    } catch (err) {
      setToast(err instanceof Error ? err.message : '재생하지 못했습니다')
      engine.stop(tick)
      setPlaying(false)
    } finally {
      setLoadingAudio(false)
    }
  }

  /** 스페이스바 / 재생 버튼: 재생 ↔ 정지. 정지하면 시작 위치로 돌아간다 (FL과 같음) */
  function togglePlay() {
    if (playing || loadingAudio) {
      engine.stop(startTick)
      setPlaying(false)
      setLoadingAudio(false)
    } else {
      void playFrom(startTick)
    }
  }

  /** 눈금자 클릭: 시작 위치를 옮기고, 재생 중이면 그 자리부터 바로 이어서 */
  function seek(tick: number) {
    setStartTick(tick)
    if (playing) void playFrom(tick)
  }

  // 스페이스바. 버튼에 포커스가 있어도 '그 버튼 누르기'가 아니라 재생이 되도록 기본 동작을 막는다
  const onSpace = useEffectEvent(() => togglePlay())
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || isTyping(e.target)) return
      e.preventDefault()
      if (!e.repeat) onSpace()
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !isTyping(e.target)) e.preventDefault()
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [])

  // 브라우저는 사용자가 처음 클릭/키를 누를 때 오디오를 켤 수 있다. 그때 스템을 미리 받아둔다
  const unlockAudio = useEffectEvent(() => {
    engine.context()
    engine.preload(project.stems)
  })
  useEffect(() => {
    const unlock = () => unlockAudio()
    window.addEventListener('pointerdown', unlock, { once: true })
    window.addEventListener('keydown', unlock, { once: true })
    return () => {
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
    }
  }, [])

  // 새로 올라온 스템도 미리 받아둔다
  useEffect(() => {
    engine.preload(project.stems)
  }, [engine, project.stems])

  // 볼륨·팬·뮤트·솔로·이펙트·링 모듈·마스터는 재생을 멈추지 않고 바로 반영
  // (Free 플랜이면 이펙트와 링 모듈은 소리에서 뺀다)
  const rmSettings = useMemo(() => ringModSettings(project), [project])
  const ringModActive = planRingMod(project.tracks, rmSettings, effectsAllowed).active
  useEffect(() => {
    engine.setMix(project.tracks, {
      proFeatures: effectsAllowed,
      masterDb: project.master_gain_db,
      ringMod: rmSettings,
      bpm: project.bpm,
    })
  }, [engine, project.tracks, effectsAllowed, project.master_gain_db, rmSettings, project.bpm])
  const readMeter = useCallback(() => engine.readMeter(), [engine])
  const getReduction = useCallback((effectId: number) => engine.gainReduction(effectId), [engine])
  const getSpectrum = useCallback(
    (effectId: number, pre: Float32Array<ArrayBuffer>, post: Float32Array<ArrayBuffer>) => engine.spectrum(effectId, pre, post),
    [engine],
  )

  // 재생 중에 클립 배치나 BPM이 바뀌면, 지금 위치에서 다시 예약해서 바뀐 내용을 들려준다
  const arrangement = useMemo(
    () =>
      JSON.stringify([
        project.bpm,
        project.tracks.map((t) => [
          t.id,
          t.clips.map((c) => [c.id, c.stem_id, c.start_tick, c.offset_frames, c.length_frames, c.stretch_mode, c.pitch_semitones]),
        ]),
      ]),
    [project.bpm, project.tracks],
  )
  const rescheduleIfPlaying = useEffectEvent(() => {
    engine.reschedule(project.tracks, project.stems, project.bpm).catch((err) => {
      setToast(err instanceof Error ? err.message : '재생하지 못했습니다')
      engine.stop(startTick)
      setPlaying(false)
    })
  })
  useEffect(() => {
    rescheduleIfPlaying()
  }, [arrangement])

  // 화면을 떠나면 소리도 끈다
  useEffect(() => () => engine.stop(), [engine])

  // ---------- 트랙 믹서 ----------

  // 슬라이더는 드래그하는 동안 값이 계속 바뀌므로, 소리·화면은 바로 바꾸고 저장은 잠깐 모아서 한 번에
  const pendingTrackSaves = useRef(new Map<number, { patch: TrackPatch; timer: number }>())

  function changeTrack(track: Track, patch: TrackPatch) {
    setTracks((ts) => ts.map((t) => (t.id === track.id ? { ...t, ...patch } : t)))
    const pending = pendingTrackSaves.current
    const entry = pending.get(track.id) ?? { patch: {}, timer: 0 }
    clearTimeout(entry.timer)
    entry.patch = { ...entry.patch, ...patch }
    entry.timer = window.setTimeout(async () => {
      pending.delete(track.id)
      try {
        await updateTrack(track.id, entry.patch)
      } catch (err) {
        await resync(err)
      }
    }, 250)
    pending.set(track.id, entry)
  }

  /** 켜기/끄기·솔로·잠금: 바로 반영하고, 바뀐 트랙들을 한 번에 저장 (전부 되거나 전부 안 되거나) */
  async function changeTrackStates(changes: StateChange[]) {
    if (changes.length === 0) return
    setTracks((ts) => applyStateChanges(ts, changes))
    try {
      await updateTrackStates(project.id, changes)
    } catch (err) {
      await resync(err)
    }
  }

  // ---------- 프로젝트 설정 (마스터 볼륨, 링 모듈) ----------

  // 노브를 돌리는 동안은 소리·화면만 바꾸고 저장은 잠깐 모아서 한 번에
  const pendingProjectSave = useRef<{ patch: ProjectPatch; timer: number }>({ patch: {}, timer: 0 })

  function changeProject(patch: ProjectPatch) {
    update((p) => ({ ...p, ...patch }))
    const pending = pendingProjectSave.current
    clearTimeout(pending.timer)
    pending.patch = { ...pending.patch, ...patch }
    pending.timer = window.setTimeout(async () => {
      const body = pending.patch
      pending.patch = {}
      try {
        await updateProject(project.id, body)
      } catch (err) {
        await resync(err)
      }
    }, 250)
  }

  // ---------- 이펙트 ----------

  const setEffects = (trackId: number, fn: (effects: Effect[]) => Effect[]) =>
    setTracks((ts) => ts.map((t) => (t.id === trackId ? { ...t, effects: fn(t.effects) } : t)))

  const ordered = (effects: Effect[]) => [...effects].sort((a, b) => a.position - b.position || a.id - b.id)
  const renumbered = (effects: Effect[]) => effects.map((e, position) => ({ ...e, position }))

  async function addEffectAction(track: Track, type: EffectType) {
    try {
      const effect = await addEffect(track.id, type)
      setEffects(track.id, (es) => [...es, effect])
    } catch (err) {
      await resync(err)
    }
  }

  // 노브는 돌리는 동안 값이 계속 바뀌므로, 소리·화면은 바로 바꾸고 저장은 잠깐 모아서 한 번에
  const pendingEffectSaves = useRef(new Map<number, { patch: EffectPatch; timer: number }>())

  function changeEffect(effect: Effect, patch: EffectPatch) {
    setEffects(effect.track_id, (es) =>
      es.map((e) =>
        e.id === effect.id
          ? ({ ...e, enabled: patch.enabled ?? e.enabled, params: { ...e.params, ...patch.params } } as Effect)
          : e,
      ),
    )
    const pending = pendingEffectSaves.current
    const entry = pending.get(effect.id) ?? { patch: {}, timer: 0 }
    clearTimeout(entry.timer)
    if (patch.enabled !== undefined) entry.patch.enabled = patch.enabled
    if (patch.params) entry.patch.params = { ...entry.patch.params, ...patch.params }
    entry.timer = window.setTimeout(async () => {
      pending.delete(effect.id)
      try {
        await updateEffect(effect.id, entry.patch)
      } catch (err) {
        await resync(err)
      }
    }, 250)
    pending.set(effect.id, entry)
  }

  async function removeEffect(effect: Effect) {
    clearTimeout(pendingEffectSaves.current.get(effect.id)?.timer)
    pendingEffectSaves.current.delete(effect.id)
    setEffects(effect.track_id, (es) => renumbered(ordered(es).filter((e) => e.id !== effect.id)))
    try {
      await deleteEffect(effect.id)
    } catch (err) {
      await resync(err)
    }
  }

  async function moveEffect(track: Track, effect: Effect, delta: -1 | 1) {
    const list = ordered(track.effects)
    const from = list.findIndex((e) => e.id === effect.id)
    const to = from + delta
    if (from < 0 || to < 0 || to >= list.length) return
    const [moved] = list.splice(from, 1)
    list.splice(to, 0, moved)
    setEffects(track.id, () => renumbered(list))
    try {
      await reorderEffects(track.id, list.map((e) => e.id))
    } catch (err) {
      await resync(err)
    }
  }

  // ---------- 스템 삭제 ----------

  const clipCounts = useMemo(() => clipCountsByStem(project), [project])

  /** 스템 하나 삭제: 그 스템을 쓰는 클립도 함께 (화면은 바로, 서버는 뒤에서) */
  async function deleteStemAction(stem: Stem) {
    engine.forget([stem.id])
    forgetClipsOf(new Set([stem.id]))
    update((p) => withoutStems(p, new Set([stem.id])))
    try {
      await deleteStem(stem.id)
    } catch (err) {
      await resync(err)
    }
  }

  /** 전체 삭제. withTracks면 트랙(믹서·이펙트 설정 포함)도 */
  async function deleteAllStemsAction(withTracks: boolean) {
    const ids = new Set(project.stems.map((s) => s.id))
    engine.forget(ids)
    forgetClipsOf(ids)
    if (withTracks) {
      // 곧 사라질 트랙·이펙트의 저장 대기를 취소 (없는 트랙에 저장하려다 오류가 나지 않게)
      for (const pending of [pendingTrackSaves.current, pendingEffectSaves.current]) {
        for (const { timer } of pending.values()) clearTimeout(timer)
        pending.clear()
      }
      setFxTrackId(null)
    }
    update((p) => withoutStems(p, ids, withTracks))
    try {
      const done = await deleteAllStems(project.id, withTracks)
      setNotice(
        `스템 ${done.stems}개, 클립 ${done.clips}개${done.tracks ? `, 트랙 ${done.tracks}개` : ''}를 지웠어요`,
      )
    } catch (err) {
      await resync(err)
    }
  }

  // ---------- 스템 BPM (템포 맞춤의 기준) ----------

  async function changeStemBpm(stem: Stem, bpm: number | null) {
    update((p) => ({ ...p, stems: p.stems.map((s) => (s.id === stem.id ? { ...s, bpm } : s)) }))
    try {
      await updateStem(stem.id, { bpm })
    } catch (err) {
      await resync(err)
    }
  }

  /** 방금 올린 스템: 목록에 넣고, 미리 풀어 두고, 파일 이름에 'bpm'이 적혀 있으면 BPM도 바로 입력 */
  function addUploadedStem(stem: Stem) {
    update((p) => ({ ...p, stems: [...p.stems, stem] }))
    engine.preload([stem]) // 방금 올린 파일을 미리 풀어 둔다 (다운로드 없음)
    const guess = stem.bpm === null ? guessBpm(stem.original_filename) : null
    if (guess?.sure) void changeStemBpm(stem, guess.bpm)
  }

  // ---------- 메모 ----------

  const setMemos = (fn: (memos: Memo[]) => Memo[]) => update((p) => ({ ...p, memos: fn(p.memos) }))
  const replaceMemo = (memo: Memo) => setMemos((ms) => ms.map((m) => (m.id === memo.id ? memo : m)))

  /** 새 메모. tick이 없으면 재생 시작 위치에 (오른쪽 패널에서 쓸 때) */
  async function addMemoAction(input: NewMemoInput & { tick?: number }) {
    try {
      const memo = await createMemo(project.id, {
        ...input,
        tick: input.tick ?? startTick,
        author: user.display_name, // 서버도 로그인한 계정 이름으로 기록한다
      })
      setMemos((ms) => [...ms, memo])
    } catch (err) {
      await resync(err)
    }
  }

  async function updateMemoAction(memo: Memo, patch: MemoPatch) {
    // 내용을 고치면 예전 번역은 서버에서도 숨겨진다
    replaceMemo({ ...memo, ...patch, translations: patch.text !== undefined ? [] : memo.translations })
    try {
      replaceMemo(await updateMemo(memo.id, patch))
    } catch (err) {
      await resync(err)
    }
  }

  async function deleteMemoAction(memo: Memo) {
    setMemos((ms) => ms.filter((m) => m.id !== memo.id))
    if (selectedMemoId === memo.id) setSelectedMemoId(null)
    try {
      await deleteMemo(memo.id)
    } catch (err) {
      await resync(err)
    }
  }

  async function translateMemoAction(memo: Memo, target: LangCode) {
    setTranslating((s) => new Set(s).add(memo.id))
    try {
      const result = await translateMemo(memo.id, target)
      setMemos((ms) =>
        ms.map((m) =>
          m.id === memo.id && m.text === memo.text
            ? { ...m, translations: [...m.translations.filter((t) => t.lang !== target), { lang: target, text: result.text }] }
            : m,
        ),
      )
    } catch (err) {
      setToast(err instanceof Error ? err.message : '번역하지 못했습니다')
    } finally {
      setTranslating((s) => {
        const next = new Set(s)
        next.delete(memo.id)
        return next
      })
    }
  }

  // ---------- 편집 ----------

  /** 내가 화면을 바꾼 마지막 시각 (실시간 동기화가 방금 한 내 편집을 덮어쓰지 않게) */
  const localEditAt = useRef(0)
  const update = (fn: (p: ProjectDetail) => ProjectDetail) => {
    localEditAt.current = Date.now()
    setProject((prev) => (prev ? fn(prev) : prev))
  }
  const setTracks = (fn: (tracks: Track[]) => Track[]) => update((p) => ({ ...p, tracks: fn(p.tracks) }))

  /**
   * 화면은 바로 바꾸고(낙관적 업데이트) 서버 저장은 뒤에서 한다.
   * 저장이 실패하면 알림을 띄우고 서버의 실제 상태로 화면을 되돌린다.
   */
  async function resync(err: unknown) {
    setToast(err instanceof Error ? err.message : '저장하지 못했습니다')
    try {
      const fresh = await getProject(project.id)
      resetServerClips(fresh.tracks)
      setProject(fresh)
    } catch {
      // 서버가 아예 안 되면 다음 조작 때 다시 시도
    }
  }

  async function addTrack(name?: string): Promise<Track> {
    const track = await createTrack(project.id, name?.slice(0, 100))
    setTracks((t) => [...t, track])
    return track
  }

  /** 트랙 삭제 (클립·이펙트 포함). 클립 편집과 같은 줄에 세워 순서가 어긋나지 않게 */
  function deleteTrackAction(track: Track) {
    // 곧 사라질 트랙·이펙트의 저장 대기를 취소 (없는 트랙에 저장하려다 오류가 나지 않게)
    clearTimeout(pendingTrackSaves.current.get(track.id)?.timer)
    pendingTrackSaves.current.delete(track.id)
    for (const effect of track.effects) {
      clearTimeout(pendingEffectSaves.current.get(effect.id)?.timer)
      pendingEffectSaves.current.delete(effect.id)
    }
    if (fxTrackId === track.id) setFxTrackId(null)
    for (const clip of track.clips) serverClips.delete(clip.id)
    history.clear() // 지운 트랙의 클립은 되살릴 수 없다
    syncHistory()
    setTracks((ts) => ts.filter((t) => t.id !== track.id))
    void enqueueClips(() => deleteTrack(track.id))
  }


  async function changeBpm(bpm: number) {
    update((p) => ({ ...p, bpm }))
    try {
      await updateProject(project.id, { bpm })
    } catch (err) {
      await resync(err)
    }
  }

  const wholeClip = (stem: Stem, start_tick: number): ClipFields => ({
    stem_id: stem.id,
    start_tick,
    offset_frames: 0,
    length_frames: stem.frames,
    stretch_mode: 'none',
    pitch_semitones: 0,
  })

  /**
   * 플레이리스트에 파일 여러 개를 놓으면: 이름순으로 하나씩 올리고,
   * 파일마다 트랙을 새로 만들어 같은 위치에 나란히 놓는다 (멀티트랙 스템 정렬)
   */
  async function dropFiles(files: File[], tick: number) {
    const sorted = [...files].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
    setUploading({ done: 0, total: sorted.length })
    for (const [i, file] of sorted.entries()) {
      try {
        const stem = await uploadStem(project.id, file, (p) =>
          setUploading({ done: i, total: sorted.length, percent: p.phase === 'uploading' ? Math.round((p.fraction ?? 0) * 100) : undefined }),
        )
        addUploadedStem(stem)
        const track = await addTrack(file.name.replace(/\.[^.]+$/, '')) // 확장자 뺀 파일명을 트랙 이름으로
        await createClipAction(track.id, wholeClip(stem, tick))
      } catch (err) {
        setToast(`${file.name}: ${err instanceof Error ? err.message : '업로드 실패'}`)
      }
      setUploading({ done: i + 1, total: sorted.length })
    }
    setUploading(null)
  }

  /** 왼쪽 목록의 스템을 놓으면: 트랙 위면 그 트랙에, 빈 곳이면 새 트랙에 */
  async function dropStem(stemId: number, trackIndex: number | null, tick: number) {
    const stem = project.stems.find((s) => s.id === stemId)
    if (!stem) return
    try {
      const track =
        trackIndex !== null ? project.tracks[trackIndex] : await addTrack(stem.original_filename.replace(/\.[^.]+$/, ''))
      await createClipAction(track.id, wholeClip(stem, tick))
    } catch (err) {
      await resync(err)
    }
  }

  /** 스템을 첫 번째 트랙의 맨 끝(다음 마디)에 놓는다. 트랙이 없으면 만든다 */
  async function placeStem(stem: Stem) {
    const track = project.tracks[0] ?? (await addTrack())
    const stems = new Map(project.stems.map((s) => [s.id, s]))
    let end = 0
    for (const c of track.clips) {
      const s = stems.get(c.stem_id)
      if (s) end = Math.max(end, clipEndTick(c, s, tempo.bpm))
    }
    await createClipAction(track.id, wholeClip(stem, snapUp(end, ticksPerBar(tempo))))
  }

  async function createClipAction(trackId: number, fields: ClipFields) {
    await clipBatchAction({ create: [{ ...fields, track_id: trackId }] })
  }

  // ---------- 클립 편집 · 되돌리기 ----------
  //
  // 클립 편집은 전부 '배치' 하나로 서버에 보낸다. 화면은 바로 바꾸고(낙관적 업데이트),
  // 서버 저장은 줄을 세워 하나씩 한다 (되돌리기 기록이 서버 순서와 어긋나지 않게).

  const [history] = useState(() => new ClipHistory())
  const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false })
  const syncHistory = () => setHistoryState({ canUndo: history.canUndo, canRedo: history.canRedo })
  /** 서버에 저장된 것으로 확인된 클립 (되돌리기의 '바뀌기 전' 모습) */
  const [serverClips] = useState(() => new Map(project.tracks.flatMap((t) => t.clips.map((c) => [c.id, c]))))
  const clipQueue = useRef<Promise<void>>(Promise.resolve())
  /** 줄 서 있거나 저장 중인 클립 배치 수 */
  const clipsPending = useRef(0)

  function resetServerClips(tracks: Track[]) {
    serverClips.clear()
    for (const t of tracks) for (const c of t.clips) serverClips.set(c.id, c)
  }

  /** 스템을 지우면 그 스템의 클립도 서버에서 사라진다. 되돌리기 기록도 비운다 (지운 스템은 되살릴 수 없음) */
  function forgetClipsOf(stemIds: Set<number>) {
    for (const [id, c] of serverClips) if (stemIds.has(c.stem_id)) serverClips.delete(id)
    history.clear()
    syncHistory()
  }

  function enqueueClips(task: () => Promise<void>) {
    clipsPending.current++
    clipQueue.current = clipQueue.current.then(async () => {
      try {
        await task()
      } catch (err) {
        history.clear() // 서버와 어긋났을 수 있으니 기록은 버린다
        syncHistory()
        await resync(err)
      } finally {
        clipsPending.current--
      }
    })
    return clipQueue.current
  }

  /** 배치를 화면에 바로 반영. 새 클립은 임시 id로 넣고, 그 임시 클립들을 돌려준다 */
  function applyBatchLocally(batch: ClipBatchInput): Clip[] {
    const temps: Clip[] = batch.create.map((c) => ({
      offset_frames: 0,
      stretch_mode: 'none',
      pitch_semitones: 0,
      ...c,
      length_frames: c.length_frames ?? 0,
      id: tempId.current--,
    }))
    setTracks((tracks) => {
      let next = tracks
      for (const id of batch.delete) next = removeClip(next, id)
      for (const { id, ...patch } of batch.update) {
        const clip = findClip(next, id)
        if (clip) next = upsertClip(next, { ...clip, ...patch })
      }
      for (const temp of temps) next = upsertClip(next, temp)
      return next
    })
    return temps
  }

  /** 서버가 저장한 결과로 임시 클립을 바꿔 끼운다 */
  function applyBatchResult(result: ClipBatchResult, temps: Clip[]) {
    for (const id of result.deleted) serverClips.delete(id)
    for (const clip of [...result.created, ...result.updated]) serverClips.set(clip.id, clip)
    setTracks((tracks) => {
      let next = tracks
      for (const temp of temps) next = removeClip(next, temp.id)
      for (const clip of [...result.created, ...result.updated]) next = upsertClip(next, clip)
      return next
    })
  }

  /**
   * 여러 클립을 한 번에 만들기·바꾸기·지우기 (선택 편집, 자르기, 붙여넣기 …).
   * 화면은 바로 바꾸고, 서버에는 한 번에 보낸다. 실패하면 서버 상태로 되돌린다.
   */
  function clipBatchAction(input: Partial<ClipBatchInput>) {
    const batch: ClipBatchInput = { create: input.create ?? [], update: input.update ?? [], delete: input.delete ?? [] }
    if (batch.create.length + batch.update.length + batch.delete.length === 0) return Promise.resolve()

    const temps = applyBatchLocally(batch)
    return enqueueClips(async () => {
      const before = [...batch.update.map((u) => u.id), ...batch.delete].flatMap((id) => serverClips.get(id) ?? [])
      const result = await clipBatch(project.id, batch)
      applyBatchResult(result, temps)
      history.record(before, [...result.created, ...result.updated])
      syncHistory()
    })
  }

  /** Ctrl+Z / Ctrl+Shift+Z: 클립 편집 되돌리기 · 다시 하기 */
  function undoRedo(direction: 'undo' | 'redo') {
    void enqueueClips(async () => {
      const plan = direction === 'undo' ? history.planUndo() : history.planRedo()
      if (!plan) return
      const temps = applyBatchLocally(plan.batch)
      const result = await clipBatch(project.id, plan.batch)
      applyBatchResult(result, temps)
      history.finish(plan, result)
      syncHistory()
    })
  }

  const onUndoKey = useEffectEvent((direction: 'undo' | 'redo') => undoRedo(direction))
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || isTyping(e.target)) return
      const key = e.key.toLowerCase()
      if (key === 'z') {
        e.preventDefault()
        onUndoKey(e.shiftKey ? 'redo' : 'undo')
      } else if (key === 'y' && !e.shiftKey) {
        e.preventDefault()
        onUndoKey('redo')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  // ---------- 실시간 동기화 · 함께 보는 사람 ----------

  const [viewers, setViewers] = useState<Viewer[]>([])
  const pointerDown = useRef(false)
  useEffect(() => {
    const down = () => (pointerDown.current = true)
    const up = () => (pointerDown.current = false)
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', up, true)
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', up, true)
    }
  }, [])

  /** 다른 사람이 바꾼 내용을 지금 덮어써도 되는지: 내가 편집 중(저장 대기·드래그·입력·방금 바꿈)이면 다음 번에 */
  const canApplyRemote = useEffectEvent(
    () =>
      clipsPending.current === 0 &&
      pendingTrackSaves.current.size === 0 &&
      pendingEffectSaves.current.size === 0 &&
      Object.keys(pendingProjectSave.current.patch).length === 0 &&
      !pointerDown.current &&
      !isTyping(document.activeElement) &&
      Date.now() - localEditAt.current > 1500,
  )
  const applyRemote = useEffectEvent((fresh: ProjectDetail) => {
    if (JSON.stringify(fresh) === JSON.stringify(project)) return // 내 편집이 돌아온 것 (이미 같음)
    resetServerClips(fresh.tracks)
    setProject(fresh)
  })
  useEffect(() => {
    const sync = startLiveSync({
      projectId: project.id,
      fetchLive: getLive,
      canApply: () => canApplyRemote(),
      onRemote: (fresh) => applyRemote(fresh),
      onViewers: setViewers,
      onGone: () => goToPicker(), // 지워졌거나 더 이상 볼 수 없는 프로젝트
      hidden: () => document.hidden,
    })
    const onVisible = () => !document.hidden && sync.pollNow()
    const onLeave = () => leaveLive(project.id)
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('pagehide', onLeave)
    return () => {
      sync.stop()
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('pagehide', onLeave)
      leaveLive(project.id)
    }
  }, [project.id])
  const others = viewers.filter((v) => v.user_id !== user.id)

  return (
    <div className="daw">
      <header className="topbar">
        <h1>Stemboard</h1>
        <button
          className="project-name"
          onClick={() => setPickerOpen(true)}
          title="다른 프로젝트 열기 · 새로 만들기"
          aria-haspopup="dialog"
        >
          {project.name}
          <span className="caret" aria-hidden>
            ▾
          </span>
        </button>
        <button className="share-link" onClick={() => void copyLink()} title="공유 링크 복사 (이 링크로 들어온 계정은 함께 작업할 수 있어요)">
          링크 복사
        </button>
        {others.length > 0 && (
          <div className="viewers" title={`함께 보는 중: ${others.map((v) => v.display_name).join(', ')}`}>
            {others.slice(0, 4).map((v) => (
              <span key={v.user_id} className="viewer" style={{ background: `hsl(${(v.user_id * 137) % 360} 55% 45%)` }}>
                {[...v.display_name][0]?.toUpperCase()}
              </span>
            ))}
            <span className="viewers-label">{others.length === 1 ? `${others[0].display_name} 함께 보는 중` : `${others.length}명 함께`}</span>
          </div>
        )}
        {/* key: 서버 값이 바뀌면(되돌리기 등) 입력칸도 새 값으로 다시 시작 */}
        <Transport
          playing={playing}
          loading={loadingAudio}
          tempo={tempo}
          startTick={startTick}
          positionTick={positionTick}
          onToggle={togglePlay}
        />
        <BpmInput key={project.bpm} value={project.bpm} onCommit={(bpm) => void changeBpm(bpm)} />
        <span className="tempo">
          {project.time_sig_num}/{project.time_sig_den}
        </span>
        {uploading && (
          <span className="uploading">
            업로드 중 {uploading.done}/{uploading.total}
            {uploading.percent !== undefined && ` · ${uploading.percent}%`}
          </span>
        )}
        <div className="topbar-right">
          <button className="export-button" onClick={() => setExportOpen(true)} title="곡 전체를 WAV 파일로 내보내기">
            내보내기
          </button>
          <button
            className={`memo-button ${memoOpen ? 'open' : ''}`}
            aria-pressed={memoOpen}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setMemoOpen((o) => !o)}
            title="메모 · 할 일"
          >
            메모
            {openTodoCount(project.memos) > 0 && <span className="memo-badge">{openTodoCount(project.memos)}</span>}
          </button>
          <RingModPanel
            settings={rmSettings}
            tracks={project.tracks}
            plan={plan}
            onChange={changeProject}
          />
          <MasterControl
            valueDb={project.master_gain_db}
            onChange={(db) => changeProject({ master_gain_db: db })}
            readMeter={readMeter}
          />
        </div>
        <div className="account" aria-label="계정">
          <span className={`plan-badge ${plan}`} title={plan === 'pro' ? 'Pro 플랜: 모든 기능' : 'Free 플랜: 이펙트·링 모듈 잠김'}>
            {plan === 'pro' ? 'PRO' : 'FREE'}
          </span>
          <span className="account-name" title={`@${user.username}`}>
            {user.display_name}
          </span>
          <button className="logout" onClick={() => void logout()}>
            로그아웃
          </button>
        </div>
      </header>

      <div className={`workspace ${memoOpen ? 'with-memos' : ''}`}>
        <StemBrowser
          projectId={project.id}
          stems={project.stems}
          plan={plan}
          onUploaded={addUploadedStem}
          onBpmChange={(stem, bpm) => void changeStemBpm(stem, bpm)}
          onPlace={(stem) => void placeStem(stem)}
          clipCounts={clipCounts}
          onDelete={(stem) => void deleteStemAction(stem)}
          onDeleteAll={(withTracks) => void deleteAllStemsAction(withTracks)}
        />
        <Playlist
          tracks={project.tracks}
          stems={project.stems}
          tempo={tempo}
          grid={grid}
          onGridChange={setGrid}
          onAddTrack={() => void addTrack()}
          onClipBatch={(batch) => void clipBatchAction(batch)}
          canUndo={historyState.canUndo}
          canRedo={historyState.canRedo}
          onUndo={() => undoRedo('undo')}
          onRedo={() => undoRedo('redo')}
          onDropFiles={(files, tick) => void dropFiles(files, tick)}
          onDropStem={(stemId, trackIndex, tick) => void dropStem(stemId, trackIndex, tick)}
          onTrackChange={changeTrack}
          onDeleteTrack={(track) => deleteTrackAction(track)}
          onTrackStates={(changes) => void changeTrackStates(changes)}
          fxTrackId={fxTrack?.id ?? null}
          effectsAllowed={effectsAllowed}
          onToggleEffects={(track) => setFxTrackId((id) => (id === track.id ? null : track.id))}
          ringModActive={ringModActive}
          memos={project.memos}
          selectedMemoId={selectedMemoId}
          onMemoSelect={setSelectedMemoId}
          onMemoCreate={(memo) => void addMemoAction(memo)}
          onMemoUpdate={(memo, patch) => void updateMemoAction(memo, patch)}
          onMemoDelete={(memo) => void deleteMemoAction(memo)}
          onMemoTranslate={(memo, lang) => void translateMemoAction(memo, lang)}
          memoTarget={memoTarget}
          translating={translating}
          onToggleSidechain={(track) => changeTrack(track, toggleSidechain(track))}
          onToggleRingMod={(track) => changeTrack(track, { ring_mod: !track.ring_mod })}
          playing={playing}
          startTick={startTick}
          positionTick={positionTick}
          onSeek={seek}
        />
        {memoOpen && (
          <MemoPanel
            memos={project.memos}
            tracks={project.tracks}
            tempo={tempo}
            draftTick={startTick}
            selectedId={selectedMemoId}
            author={user.display_name}
            target={memoTarget}
            onTargetChange={(t) => {
              setMemoTarget(t)
              remember('web-daw:memo-target', t)
            }}
            translating={translating}
            onAdd={(memo) => void addMemoAction(memo)}
            onUpdate={(memo, patch) => void updateMemoAction(memo, patch)}
            onDelete={(memo) => void deleteMemoAction(memo)}
            onTranslate={(memo, target) => void translateMemoAction(memo, target)}
            onSelect={setSelectedMemoId}
            onSeek={seek}
            onClose={() => setMemoOpen(false)}
          />
        )}
      </div>

      {fxTrack && (
        <EffectsPanel
          track={fxTrack}
          plan={plan}
          bpm={project.bpm}
          getReduction={getReduction}
          getSpectrum={getSpectrum}
          onAdd={(type) => void addEffectAction(fxTrack, type)}
          onChange={changeEffect}
          onDelete={(effect) => void removeEffect(effect)}
          onMove={(effect, delta) => void moveEffect(fxTrack, effect, delta)}
          onClose={() => setFxTrackId(null)}
        />
      )}

      {exportOpen && (
        <ExportDialog
          fileName={exportFileName(project.name, project.bpm)}
          defaultSampleRate={project.stems.length > 0 && project.stems.every((s) => s.sample_rate === 44100) ? 44100 : 48000}
          proFeatures={effectsAllowed}
          render={(sampleRate, onProgress) =>
            renderMix(
              engine,
              project,
              { proFeatures: effectsAllowed, masterDb: project.master_gain_db, ringMod: rmSettings, bpm: project.bpm },
              sampleRate,
              onProgress,
            )
          }
          onClose={() => setExportOpen(false)}
        />
      )}
      {pickerOpen && <ProjectPicker currentId={project.id} onClose={() => setPickerOpen(false)} />}
      {toast && (
        <div className="toast" role="alert" onClick={() => setToast(null)}>
          {toast}
        </div>
      )}
      {notice && !toast && (
        <div className="toast ok" role="status" onClick={() => setNotice(null)}>
          {notice}
        </div>
      )}
    </div>
  )
}

export default App
