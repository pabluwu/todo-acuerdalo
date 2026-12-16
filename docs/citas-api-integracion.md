# Integración: reserva de citas con todo-acuerdalo

Guía para el sitio externo (Next.js) que permite a un cliente reservar una cita. La agenda, los correos y la gestión de estados viven en **todo-acuerdalo**; este sitio solo consulta disponibilidad y envía solicitudes.

## Resumen

| | |
|---|---|
| Base URL | `https://api-todo.acuerdalo.cl/api/public/appointments` |
| Autenticación | Header `X-Api-Key: <PUBLIC_API_KEY>` |
| Formato | JSON (`Content-Type: application/json`) |
| Zona horaria | `America/Santiago`; todas las fechas viajan en ISO 8601 UTC |
| CORS | **No habilitado.** Solo llamadas servidor a servidor |

## Regla de seguridad (obligatoria)

La API key **nunca** debe llegar al navegador:

- Guárdala en una variable de entorno de servidor: `PUBLIC_API_KEY` (sin prefijo `NEXT_PUBLIC_`).
- El navegador llama a rutas **propias** del sitio (`/api/citas/...`); esas rutas (Route Handlers o Server Actions) llaman a todo-acuerdalo agregando el header.
- Reenvía la IP del visitante en `X-Forwarded-For` para que el límite de peticiones se aplique por visitante y no al servidor completo.
- No registres la key en logs ni la devuelvas en respuestas.

```
Navegador ──► sitio externo /api/citas/* (servidor, agrega X-Api-Key) ──► api-todo.acuerdalo.cl
```

## Reglas de negocio

- Bloques de **1 hora**, de **lunes a viernes**, de **09:00 a 18:00** (hora de Santiago).
- Ventana: desde **mañana** hasta **hoy + 30 días**. El día en curso nunca se ofrece.
- Anticipación mínima: solo se ofrecen (y se aceptan) bloques que empiecen **al menos 24 horas** después del momento de la consulta; un bloque que empieza exactamente 24 h después sí se ofrece. Es configurable con `APPOINTMENT_MIN_NOTICE_HOURS`.
- Un bloque está disponible si al menos una persona del equipo está libre y no hay otra cita en ese horario. El backend ya resuelve esto: el sitio solo muestra lo que recibe.
- Toda cita creada por esta API queda en estado **`solicitada`**. El equipo la pasa a **`aceptada`** (cuando se confirma el pago) o **`cancelada`** de forma manual.
- El cliente recibe correos automáticos:
  - al solicitar: acuse de recibo con invitación de calendario (`.ics`);
  - al ser aceptada: confirmación;
  - al ser cancelada: aviso con cancelación del `.ics`.

  El sitio externo **no** necesita enviar correos.

## Endpoints

### `GET /availability`

Devuelve los días con al menos un bloque libre. Los días sin bloques no aparecen.

```http
GET /api/public/appointments/availability
X-Api-Key: <PUBLIC_API_KEY>
```

Respuesta `200`:

```json
[
  {
    "date": "2026-12-01",
    "slots": [
      { "start": "2026-12-01T12:00:00.000Z", "end": "2026-12-01T13:00:00.000Z" },
      { "start": "2026-12-01T13:00:00.000Z", "end": "2026-12-01T14:00:00.000Z" }
    ]
  }
]
```

- `date` es la fecha local (Santiago), en formato `YYYY-MM-DD`.
- `start` y `end` son instantes UTC. Para mostrarlos, formatea con `timeZone: 'America/Santiago'`. Por ejemplo, `12:00Z` corresponde a las 09:00 en horario de verano.

### `POST /`

Crea la solicitud de cita.

```http
POST /api/public/appointments
X-Api-Key: <PUBLIC_API_KEY>
Content-Type: application/json

{
  "name": "María Pérez",
  "email": "maria@example.com",
  "phone": "+56 9 1234 5678",
  "description": "Breve descripción del caso",
  "startAt": "2026-12-01T12:00:00.000Z"
}
```

| Campo | Regla |
|---|---|
| `name` | 2 a 120 caracteres |
| `email` | email válido |
| `phone` | dígitos, espacios, `+ ( ) - .`; mínimo 6 caracteres y máximo 30 |
| `description` | texto, máximo 2000 caracteres |
| `startAt` | debe ser **exactamente** el `start` de un bloque recibido en `/availability` |

La duración no se envía: siempre es un bloque de 1 hora. El campo de origen tampoco se envía: el backend marca la cita como externa automáticamente.

Respuesta `201`:

```json
{ "id": "de03521e-…", "status": "solicitada", "startAt": "2026-12-01T12:00:00.000Z", "endAt": "2026-12-01T13:00:00.000Z" }
```

### Errores

| Código | Cuándo | Qué hacer en la UI |
|---|---|---|
| `400` | Datos inválidos, o `startAt` que no es un bloque (desalineado, fin de semana, hoy, fuera de ventana) | Mostrar el `message` del error y revisar el formulario |
| `401` | API key ausente o incorrecta | Error de configuración: revisar `PUBLIC_API_KEY` |
| `409` | El bloque se ocupó entre la consulta y el envío, o empieza con menos de 24 horas de anticipación | Mostrar el `message` ("Ese horario ya no está disponible" o el aviso de anticipación) y volver a cargar `/availability` |
| `429` | Límite superado (20 req/min por IP; 5 reservas/min) | "Demasiados intentos, espera un momento" |
| `503` | API pública deshabilitada en el servidor | Error temporal |

Cuerpo de error (estándar NestJS):

```json
{ "statusCode": 409, "message": "El horario ya no está disponible", "error": "Conflict" }
```

En `400` por validación, `message` puede ser un arreglo de strings.

## Implementación de referencia (Next.js App Router)

`.env.local` (y en el hosting, como variable **de servidor**):

```bash
ACUERDALO_API_URL=https://api-todo.acuerdalo.cl/api/public/appointments
PUBLIC_API_KEY=<entregada por separado>
```

`lib/acuerdalo.ts` (solo servidor):

```ts
import 'server-only';

const BASE = process.env.ACUERDALO_API_URL!;

export async function acuerdalo(path: string, init: RequestInit & { clientIp?: string | null } = {}) {
  const { clientIp, headers, ...rest } = init;
  return fetch(`${BASE}${path}`, {
    ...rest,
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      'X-Api-Key': process.env.PUBLIC_API_KEY!,
      ...(clientIp ? { 'X-Forwarded-For': clientIp } : {}),
      ...headers,
    },
  });
}
```

`app/api/citas/disponibilidad/route.ts`:

```ts
import { acuerdalo } from '@/lib/acuerdalo';

export async function GET(req: Request) {
  const r = await acuerdalo('/availability', { clientIp: req.headers.get('x-forwarded-for') });
  return new Response(await r.text(), { status: r.status, headers: { 'Content-Type': 'application/json' } });
}
```

`app/api/citas/route.ts`:

```ts
import { acuerdalo } from '@/lib/acuerdalo';

export async function POST(req: Request) {
  const { name, email, phone, description, startAt } = await req.json();
  const r = await acuerdalo('', {
    method: 'POST',
    clientIp: req.headers.get('x-forwarded-for'),
    body: JSON.stringify({ name, email, phone, description, startAt }),
  });
  return new Response(await r.text(), { status: r.status, headers: { 'Content-Type': 'application/json' } });
}
```

En el cliente (componente `'use client'`), llama a `/api/citas/disponibilidad` y a `/api/citas`, nunca a `api-todo.acuerdalo.cl` directamente.

### Mostrar los horarios

```ts
const fmtDay = new Intl.DateTimeFormat('es-CL', { timeZone: 'America/Santiago', weekday: 'long', day: 'numeric', month: 'long' });
const fmtTime = new Intl.DateTimeFormat('es-CL', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit' });

// día:    fmtDay.format(new Date(slot.start))
// bloque: `${fmtTime.format(new Date(slot.start))} – ${fmtTime.format(new Date(slot.end))}`
```

## Flujo de UI sugerido

1. Cargar la disponibilidad y mostrar un calendario o lista de días (solo los días recibidos).
2. Al elegir un día, mostrar sus bloques.
3. Formulario: nombre, correo, teléfono y descripción del caso.
4. Enviar con el `start` del bloque elegido como `startAt`.
5. Si la respuesta es `201`, mostrar algo como: "Recibimos tu solicitud; te enviamos un correo con los detalles. Te confirmaremos la cita una vez validado el pago."
6. Si la respuesta es `409`, avisar al cliente y recargar la disponibilidad.
7. Deshabilitar el botón de envío mientras la petición está en curso, para evitar dobles envíos.

## Prueba rápida (desde una terminal, nunca desde el navegador)

```bash
curl -s -H "X-Api-Key: $PUBLIC_API_KEY" https://api-todo.acuerdalo.cl/api/public/appointments/availability | head -c 400
```
