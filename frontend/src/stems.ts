import type { ProjectDetail } from './api'

/** 스템마다 몇 개의 클립이 쓰고 있는지 */
export function clipCountsByStem(project: Pick<ProjectDetail, 'tracks'>): Map<number, number> {
  const counts = new Map<number, number>()
  for (const track of project.tracks) {
    for (const clip of track.clips) counts.set(clip.stem_id, (counts.get(clip.stem_id) ?? 0) + 1)
  }
  return counts
}

/**
 * 스템을 지운 뒤의 프로젝트: 그 스템과, 그 스템을 쓰는 클립을 뺀다 (서버와 같은 규칙).
 * dropTracks면 트랙도 전부 뺀다 (전체 삭제 + 트랙도 지우기).
 */
export function withoutStems<P extends Pick<ProjectDetail, 'stems' | 'tracks'>>(
  project: P,
  stemIds: Set<number>,
  dropTracks = false,
): P {
  return {
    ...project,
    stems: project.stems.filter((s) => !stemIds.has(s.id)),
    tracks: dropTracks
      ? []
      : project.tracks.map((t) =>
          t.clips.some((c) => stemIds.has(c.stem_id)) ? { ...t, clips: t.clips.filter((c) => !stemIds.has(c.stem_id)) } : t,
        ),
  }
}
