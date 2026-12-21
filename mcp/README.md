# acuerdalo-mcp

Servidor [MCP](https://modelcontextprotocol.io) (stdio) que permite a Claude Code interactuar con la API REST de Acuérdalo: tareas y comentarios, publicaciones, calendario, clientes y notas. Se autentica con un token de API (`Authorization: Bearer acu_...`) de un usuario **bot**.

Todo lo que hace queda en la auditoría con el nombre del bot, y muchas acciones envían correos a personas reales. El servidor **no** tiene herramientas para eliminar. Sí puede subir y descargar archivos (ver «Archivos»).

## Requisitos

- Node.js 20 o superior.
- Un usuario bot y un token de API (ver abajo).

## Instalación

```bash
cd mcp
npm install
npm run build
```

## Obtener un token

El token se crea con el script del backend (ver la sección «MCP / tokens de API» del README raíz). Se muestra **una sola vez**:

```bash
# desde la raíz del repo, con docker compose
docker compose exec backend npm run api-token -- create-bot claude@tudominio.com "Claude"
docker compose exec backend npm run api-token -- create claude@tudominio.com "MCP local"
# listar / revocar
docker compose exec backend npm run api-token -- list
docker compose exec backend npm run api-token -- revoke acu_AbCd1234
```

(Sin docker: `cd backend && npm run api-token -- ...`.)

## Registrar en Claude Code

```bash
claude mcp add acuerdalo-local \
  -e ACUERDALO_URL=http://localhost:3000/api \
  -e ACUERDALO_TOKEN=acu_xxxxxxxx \
  -- node /ruta/absoluta/a/todo-acuerdalo/mcp/dist/index.js
```

Para producción usa otra entrada con su propia URL y token, p. ej. `acuerdalo` con `ACUERDALO_URL=https://api-todo.acuerdalo.cl/api`.

## Variables de entorno

| Variable | Descripción |
|---|---|
| `ACUERDALO_URL` | URL base de la API, **incluido `/api`** (la barra final se ignora). |
| `ACUERDALO_TOKEN` | Token de API, empieza por `acu_`. Nunca se escribe en logs. |
| `ACUERDALO_FILES_ROOT` | Opcional. Carpeta bajo la cual se pueden subir archivos (y elegir `destino` de descargas). Por defecto el home del usuario. |
| `ACUERDALO_DOWNLOAD_DIR` | Opcional. Carpeta de descargas por defecto. Por defecto `~/Downloads/acuerdalo` (se crea si falta). |
| `ACUERDALO_UPLOAD_MAX_MB` | Opcional. Máximo por archivo en comentarios, clientes y notas (por defecto 10). Debe coincidir con `UPLOAD_MAX_MB` del backend. |
| `ACUERDALO_PUBLICATION_UPLOAD_MAX_MB` | Opcional. Máximo por archivo en versiones de publicaciones (por defecto 500). Debe coincidir con `PUBLICATION_UPLOAD_MAX_MB` del backend. |

Si falta alguna, el proceso termina al arrancar con un mensaje en stderr. Los logs van solo a stderr (stdout es el protocolo).

## Herramientas (36)

Solo lectura (`readOnlyHint`) marcadas con 🔍; el resto escribe pero nunca elimina.

**Contexto**
- 🔍 `quien_soy` — usuario actual.
- 🔍 `listar_usuarios` — usuarios activos (para resolver nombres → IDs).
- 🔍 `listar_tipos_tarea` — tipos de tarea (obligatorio al crear una tarea).

**Tareas**
- 🔍 `listar_tareas` — filtros: asignado, prioridad, tipo, cliente, rango de fechas; localmente `estado`, `vencidas`, `limit`.
- 🔍 `ver_tarea` — detalle + comentarios.
- `crear_tarea`, `editar_tarea`, `mover_tarea` (estado + posición).
- 🔍 `listar_comentarios`, `comentar_tarea` (menciones y `archivos` adjuntos opcionales; `body` puede ir vacío si hay archivos).

**Publicaciones**
- 🔍 `listar_publicaciones`, 🔍 `ver_publicacion`, `crear_publicacion`, `editar_publicacion`.
- `cambiar_estado_publicacion` (`publish`, `cancel`, `restore`, `reopen`).
- `comentar_publicacion`, 🔍 `actividad_publicaciones`.
- `subir_version_publicacion` (`id`, `archivos`, `nota`): solo en estado idea/edición; video = 1 archivo de video, post = 1-20 imágenes.

**Calendario**
- 🔍 `listar_eventos`, 🔍 `ver_evento`, `crear_evento`, `editar_evento` (con `scope` en series), 🔍 `conflictos_evento`.
- Solo el creador del evento o un administrador pueden editarlo: el bot únicamente edita los suyos.

**Clientes y notas**
- 🔍 `listar_clientes`, 🔍 `ver_cliente`, 🔍 `notas_cliente`, 🔍 `ver_nota_cliente`, `crear_nota_cliente`.
- 🔍 `listar_notas`, 🔍 `ver_nota`, `crear_nota`, `editar_nota`.
- 🔍 `archivos_cliente` (carpetas y archivos de un cliente), `subir_archivo_cliente` (`id`, `archivos`, `folderId?`), `subir_archivo_nota` (`id`, `archivos`).

**Archivos**
- 🔍 `descargar_archivo` (`origen`: tarea | publicacion | cliente | nota, `fileId`, `padreId` para cliente/nota, `destino?`). No cambia nada en la app, solo escribe en disco local.

Los listados devuelven campos resumidos (descripciones recortadas a ~300 caracteres); las herramientas `ver_*` devuelven el detalle completo.

## Archivos

- **Subida**: las herramientas reciben rutas locales (`archivos`), nunca el contenido. Los archivos se envían en streaming (no se cargan en memoria; un video de 500 MB es viable). Se comprueba el tamaño antes de enviar. Tiempo de espera: 5 min (30 min en publicaciones).
- **Descarga**: se guarda en streaming, sin sobrescribir (`nombre (1).ext`), con el nombre original saneado. Devuelve ruta, tamaño y tipo; las imágenes png/jpeg/gif/webp de hasta 3 MB también se devuelven como imagen para que Claude las vea.
- **Restricciones de seguridad** (para que un prompt malicioso no pueda exfiltrar secretos):
  - La ruta (tras resolver `~` y enlaces simbólicos con `realpath`) debe estar dentro de `ACUERDALO_FILES_ROOT` (por defecto el home).
  - Se rechaza cualquier segmento oculto bajo la raíz (`~/.ssh`, `~/.aws`, `.git`, `.env`…).
  - Se rechazan nombres sensibles: `.env*`, `*.pem`, `*.key`, `id_rsa*`, `id_ed25519*`, `*.p12`, `*.pfx`, `credentials*`, `*.kdbx`.
  - Solo archivos regulares y no vacíos. El `destino` de descargas pasa las mismas comprobaciones de raíz/ocultos.
- Los permisos de la app se mantienen: el bot solo sube/baja lo que su usuario puede ver (p. ej. notas con permiso de edición). Subir archivos notifica a personas reales igual que en la app.

## Probar sin backend

```bash
ACUERDALO_URL=http://127.0.0.1:1/api ACUERDALO_TOKEN=acu_fake npm start
```

arranca, lista las herramientas por stdio y cualquier llamada responde `isError` («No se pudo conectar…»).
