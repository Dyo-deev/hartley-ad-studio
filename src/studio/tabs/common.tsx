import { useStudio } from '../core';
import type { Job, Project } from '../types';

export interface TabProps { project: Project; reload: () => Promise<void> }

export const isProducing = (p: Project) => p.production?.state === 'running' || !!p.producing;

/** Active job of a given kind for one scene of this project (label ends with "scene N"). */
export function useSceneJob(project: Project, kind: string, sceneIndex: number): Job | undefined {
  const { jobs } = useStudio();
  return jobs.active.find((j) => j.project === project.id && j.kind === kind && j.label.endsWith(`scene ${sceneIndex}`));
}
export function useProjectJobs(project: Project, kind?: string): Job[] {
  const { jobs } = useStudio();
  return jobs.active.filter((j) => j.project === project.id && (!kind || j.kind === kind));
}
export const PRODUCING_REASON = 'The Director is producing this video right now. Cancel it first, or wait.';

export const STAGE_LABEL: Record<string, string> = { plan: 'Script', characters: 'Characters', images: 'Pictures', inspect: 'Inspect', voices: 'Voices', motion: 'Camera', sound: 'Sound', render: 'Render', check: 'Quality' };
