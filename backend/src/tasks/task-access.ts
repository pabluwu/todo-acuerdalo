import { Role } from '../entities/user.entity';

type TaskRef = { createdById: string | null; assignees?: { id: string }[] | null };

/** El usuario creó la tarea o está entre sus asignados. */
export function involvesUser(task: TaskRef, userId: string): boolean {
  if (task.createdById && task.createdById === userId) return true;
  return (task.assignees ?? []).some((u) => u.id === userId);
}

/**
 * Marketing solo ve las tareas que creó o donde está asignado; el resto de los roles ve todas.
 * Para marketing, una tarea ajena se trata como inexistente (404).
 */
export function canSeeTask(task: TaskRef, actor: { id: string; role: Role }): boolean {
  return actor.role !== 'marketing' || involvesUser(task, actor.id);
}
