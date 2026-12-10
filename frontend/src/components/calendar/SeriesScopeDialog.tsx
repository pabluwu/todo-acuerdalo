'use client';

import { useId, useState } from 'react';
import type { SeriesScope } from '@/lib/types';
import { ConfirmDialog } from '../ConfirmDialog';

const OPTIONS: { value: SeriesScope; label: string }[] = [
  { value: 'this', label: 'Solo esta reunión' },
  { value: 'following', label: 'Esta y las siguientes' },
  { value: 'all', label: 'Todas las reuniones' },
];

/** Pregunta a cuáles reuniones de una serie se aplica un cambio o una eliminación. */
export function SeriesScopeDialog({
  action,
  allowThis = true,
  busy,
  onConfirm,
  onCancel,
}: {
  action: 'save' | 'delete';
  /** Falso cuando cambió la regla de repetición: ya no puede ser solo una. */
  allowThis?: boolean;
  busy?: boolean;
  onConfirm: (scope: SeriesScope) => void;
  onCancel: () => void;
}) {
  const name = useId();
  const options = allowThis ? OPTIONS : OPTIONS.slice(1);
  const [scope, setScope] = useState<SeriesScope>(allowThis ? 'this' : 'following');
  const del = action === 'delete';
  return (
    <ConfirmDialog
      title={del ? 'Eliminar reunión repetida' : 'Guardar reunión repetida'}
      confirmLabel={del ? 'Eliminar' : 'Guardar'}
      busyLabel={del ? 'Eliminando…' : 'Guardando…'}
      tone={del ? 'danger' : 'accent'}
      busy={busy}
      onConfirm={() => onConfirm(scope)}
      onCancel={onCancel}
    >
      <fieldset className="space-y-1">
        <legend className="mb-2">{del ? '¿Cuáles reuniones quieres eliminar?' : '¿A cuáles reuniones aplicar los cambios?'}</legend>
        {options.map((o) => (
          <label key={o.value} className="flex cursor-pointer items-center gap-2.5 rounded-md px-1 py-1.5 text-zinc-800 hover:bg-zinc-50">
            <input type="radio" name={name} className="h-3.5 w-3.5 accent-indigo-600" checked={scope === o.value} onChange={() => setScope(o.value)} />
            {o.label}
          </label>
        ))}
      </fieldset>
    </ConfirmDialog>
  );
}
