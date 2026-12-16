'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useAuth } from '@/lib/auth-context';
import { MARKETING_HOME, marketingCanOpen } from '@/lib/roles';

/** Marketing solo ve el tablero (sus tareas), Publicaciones, Calendario y su cuenta; no monta la página mientras redirige. */
export function MarketingGuard({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const path = usePathname();
  const router = useRouter();
  const blocked = user?.role === 'marketing' && !marketingCanOpen(path);
  useEffect(() => { if (blocked) router.replace(MARKETING_HOME); }, [blocked, router]);
  return blocked ? null : <>{children}</>;
}
