import type { UserLite } from './types';

/** Marketing solo usa estas secciones (tablero y tareas, publicaciones, calendario y cuenta); lo demás redirige a su inicio. */
export const MARKETING_HOME = '/';
const MARKETING_PATHS = [MARKETING_HOME, '/tasks', '/publicaciones', '/calendar', '/account'];

/** Coincide por segmento: '/calendar' y '/calendar/x', no '/calendario'. */
export const marketingCanOpen = (path: string) => MARKETING_PATHS.some((p) => path === p || path.startsWith(`${p}/`));

/** El usuario creó la tarea o está entre sus asignados (lo que decide si Marketing la ve). */
export const involvesUser = (task: { createdBy: { id: string } | null; assignees: { id: string }[] }, userId: string) =>
  task.createdBy?.id === userId || task.assignees.some((a) => a.id === userId);

/** Quita a Marketing de las menciones en tareas y de los selectores de notas, salvo a quien ya esté en la tarea o con acceso (`keep`). */
export const withoutMarketing = (users: UserLite[], keep: string[] = []) =>
  users.filter((u) => u.role !== 'marketing' || keep.includes(u.id));
