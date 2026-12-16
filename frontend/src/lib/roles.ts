import type { UserLite } from './types';

/** Marketing solo usa estas secciones; lo demás redirige a su inicio. */
export const MARKETING_HOME = '/publicaciones';
const MARKETING_PATHS = [MARKETING_HOME, '/calendar', '/account'];

/** Coincide por segmento: '/calendar' y '/calendar/x', no '/calendario'. */
export const marketingCanOpen = (path: string) => MARKETING_PATHS.some((p) => path === p || path.startsWith(`${p}/`));

/** Quita a Marketing de selectores y menciones de tareas y notas, salvo a quien ya esté asignado o con acceso (`keep`). */
export const withoutMarketing = (users: UserLite[], keep: string[] = []) =>
  users.filter((u) => u.role !== 'marketing' || keep.includes(u.id));
