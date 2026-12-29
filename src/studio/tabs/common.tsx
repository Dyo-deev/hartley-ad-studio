import { useStudio } from '../core';
import type { Job, Project, Scene } from '../types';

export interface TabProps { project: Project; reload: () => Promise<void> }

export const isProducing = (p: Project) => p.production?.state === 'running' || !!p.producing;
export const PRODUCING_REASON = 'The video is being made right now. Stop it first, or wait until it is finished.';

/** The active job of one kind for one scene of this project (its label ends with "scene N"). */
export function useSceneJob(project: Project, kinds: string[], sceneIndex: number): Job | undefined {
  const { jobs } = useStudio();
  return jobs.active.find((j) => j.project === project.id && kinds.includes(j.kind) && j.label.endsWith(`scene ${sceneIndex}`));
}
export function useProjectJobs(project: Project, kind?: string): Job[] {
  const { jobs } = useStudio();
  return jobs.active.filter((j) => j.project === project.id && (!kind || j.kind === kind));
}

export const STAGE_LABEL: Record<string, string> = { plan: 'Script', voices: 'Voices', characters: 'Characters', images: 'Pictures', clips: 'Video clips', sound: 'Music and effects', render: 'Export', check: 'Check' };

/** Is the clip in use the one whose lips follow the voice? */
export const lipsMatched = (s?: Scene) => !!s?.lipSync && !!s.motion?.lips?.path && s.motion.path === s.motion.lips.path;

/** Scenes that cannot be put on the timeline yet. */
export const withoutPicture = (p: Project) => (p.plan?.scenes || []).filter((s) => !s.motion?.path && !(s.visualKind === 'camera-move' && s.image?.path)).map((s) => s.index);
export const listed = (n: number[]) => `${n.length === 1 ? 'Scene' : 'Scenes'} ${n.join(', ')} ${n.length === 1 ? 'has' : 'have'}`;
export const spokenText = (s: Scene) => (s.dialogue.length ? s.dialogue.map((d) => d.line).join(' ') : s.narration);
