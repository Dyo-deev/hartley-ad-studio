import { api } from '../api';
import { navigate, useAction, useStudio } from '../core';
import type { Project } from '../types';

export function useNavigateAfterDelete(project: Project) {
  const { confirm } = useStudio();
  const { run } = useAction();
  return async () => {
    if (!(await confirm({ title: 'Delete this project?', body: 'All pictures, audio and renders of this project will be removed from this machine. This cannot be undone.', confirmLabel: 'Delete project', danger: true }))) return;
    await run('del', async () => { await api.del(`/api/projects/${project.id}`); navigate('/projects'); }, 'Project deleted');
  };
}
