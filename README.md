# Custom Lab CRM v2

CRM para gestionar servicios de instalación, revisión y desinstalación de GPS entre
**Custom Lab** (solicita), **ATC Tracker** (coordina) y **Resultados** (cierra).

## Stack

| Capa | Tecnología |
|---|---|
| API | [Hono](https://hono.dev) sobre Cloudflare Workers |
| Base de datos | Cloudflare D1 (SQLite) + [Drizzle ORM](https://orm.drizzle.team) |
| Archivos | Cloudflare R2 (subida directa con URL prefirmada) |
| Frontend | React 19 + Vite + TanStack Query + wouter + Tailwind 4 |
| Validación | Zod, con los mismos esquemas en navegador y servidor (`src/shared`) |
| Compresión | Canvas/WebP (fotos), Mediabunny/WebCodecs (videos), pdf-lib (PDF) — todo en el navegador |

```
src/
  shared/      reglas de negocio, catálogos y validaciones (usadas por API y UI)
  worker/      API: db/ (esquema Drizzle), lib/ (auth, R2, eventos), routes/, jobs.ts (cron)
  client/      React: pages/, components/, compress/, lib/
migrations/    SQL generado por drizzle-kit
scripts/       seed de agencias y alta de usuarios
tests/         pruebas (vitest)
```

## Desarrollo local

```bash
pnpm install
pnpm setup:local     # crea la BD local, aplica migraciones, carga agencias y usuarios demo
pnpm dev             # http://localhost:5173
```

Usuarios demo (solo local, contraseña `demo1234`): `customlab`, `tracker`, `resultados`, `consulta`.

Otros comandos: `pnpm test`, `pnpm typecheck`, `pnpm build`.

### Cambiar el esquema de la BD

1. Edita `src/worker/db/schema.ts`.
2. `pnpm db:generate` crea la migración SQL en `migrations/`.
3. `pnpm db:migrate:local` (y `pnpm db:migrate:remote` en producción).

## Puesta en producción (Cloudflare)

```bash
pnpm exec wrangler login
pnpm exec wrangler d1 create custom-lab-crm          # copia el database_id a wrangler.jsonc
pnpm exec wrangler r2 bucket create custom-lab-crm-files
pnpm db:migrate:remote
pnpm db:seed:remote                                   # solo agencias, sin usuarios demo
pnpm user:create --username carlos --name "Carlos CL" --org "Custom Lab" --role custom_lab --remote
pnpm deploy
```

Roles: `custom_lab`, `tracker`, `results`, `viewer`. Permisos extra: `--can-delete` (eliminar
servicios), `--can-reopen` (reabrir folios *realizados*) y `--can-sync-sheet` (escribir en la hoja
"Plan Detallado CL"; en el CRM anterior solo lo tenía el usuario de Resultados de Campos).
El script imprime una contraseña aleatoria.

### Subida directa a R2 (recomendado)

Sin esto, los archivos pasan por el Worker y el máximo es ~95 MB. Con esto, el navegador sube
directo al bucket (hasta 1 GB por video) y el Worker no gasta CPU ni ancho de banda.

1. En el panel de Cloudflare: **R2 → Manage API tokens → Create API token** con permiso
   *Object Read & Write* limitado al bucket `custom-lab-crm-files`.
2. Guarda las credenciales como secretos:
   ```bash
   pnpm exec wrangler secret put R2_ACCOUNT_ID
   pnpm exec wrangler secret put R2_ACCESS_KEY_ID
   pnpm exec wrangler secret put R2_SECRET_ACCESS_KEY
   ```
3. Permite al navegador subir al bucket (CORS). Crea `cors.json`:
   ```json
   { "rules": [{ "allowed": { "origins": ["https://TU-DOMINIO"], "methods": ["PUT"], "headers": ["content-type"] }, "maxAgeSeconds": 3600 }] }
   ```
   y aplica: `pnpm exec wrangler r2 bucket cors set custom-lab-crm-files --file cors.json`

Para desarrollo local con subida directa, copia `.dev.vars.example` a `.dev.vars`.

### Google Sheets

- **Informes → Plan Detallado Custom Lab**: se lee la hoja *publicada* como CSV (sin credenciales).
  El Worker la guarda en caché 5 minutos, así que muchos usuarios abriendo Informes no saturan Google.
- **Sincronizar una unidad con "Plan Detallado CL"** (botón en el detalle del servicio): necesita una
  cuenta de servicio de Google con permiso de **edición** en la hoja:
  ```bash
  pnpm exec wrangler secret put CUSTOM_LAB_SHEETS_ACCOUNT   # pega el JSON completo de la cuenta de servicio
  ```
  Escribe las mismas celdas que el CRM anterior: A (fecha de cita), F, H–K, M–P y AD.

## Cómo se optimizan los archivos

Todo ocurre **en el navegador antes de subir**, sin servicios externos: el servidor nunca recibe el archivo pesado.

| Tipo | Qué se hace | Medido en Chrome |
|---|---|---|
| Fotos JPG/PNG/HEIC | WebP calidad 78, misma resolución (máx. 4096 px por lado), sin EXIF. HEIC de iPhone se convierte (nativo en Safari, `heic2any` en Chrome/Firefox) para que cualquiera pueda verla | 2.2 MB → 0.1 MB (imagen sintética; fotos reales: 60–85 %) |
| PDF | Recomprime las imágenes internas (escaneos, fotos) a JPEG 75 **con las mismas dimensiones en píxeles** + estructura con flujos comprimidos. No toca CMYK, máscaras ni imágenes indexadas | Escaneo 3 págs. 300 dpi: 9.0 MB → 3.5 MB (−61 %), texto nítido |
| Videos | MP4 H.264 + AAC 96 kbps, misma resolución, bitrate ~3.2 Mbps en 1080p; 60 fps → 30 fps. Se omite si el video ya está comprimido | 1080p60 10 s: 19 MB → 3.8 MB en 2.7 s |

Además:
- **Miniaturas** WebP de ~5 KB para fotos y videos: las listas no descargan el archivo completo.
- **Caché permanente** (`immutable`): un archivo visto una vez no se vuelve a descargar.
- **Subidas en paralelo**: fotos y PDFs de 3 en 3; videos de uno en uno.
- **Videos grandes (>150 MB)** se procesan en disco (OPFS) en lugar de memoria, para no reventar en celulares.

Si la compresión no ahorra al menos 10 % o el navegador no la soporta, se sube el original.
Las librerías pesadas (video ~195 KB, PDF ~175 KB, HEIC ~345 KB, comprimidos) solo se descargan cuando se suben archivos de ese tipo.

### Imágenes en comentarios

Las notas de la solicitud y los comentarios de coordinación aceptan letra, tamaño, color, listas e
imágenes. En el CRM anterior las imágenes se guardaban en base64 dentro de la base de datos; ahora se
comprimen a WebP (máx. 1600 px) y van a R2, y en D1 solo queda su id. El comentario se guarda como un
árbol JSON validado (lista blanca de etiquetas y colores), nunca como HTML, así que no se puede inyectar
código. Las imágenes que se quitan de un comentario se borran solas a las 24 h (cron).

## Decisiones de diseño

- **Un solo campo `status`** (`pendiente → coordinado/reagendado → realizado/no_realizado`, más
  `en_proceso`, `cancelado`, `pausado`) en lugar de tres campos que podían contradecirse.
- **Bloqueo optimista** (`version`): si dos personas editan a la vez, la segunda recibe 409 en vez
  de sobrescribir.
- **Bitácora en tabla** (`service_events`), notificaciones por usuario y unidades en
  `service_units`, en lugar de JSON en columnas de texto.
- **Cambio + bitácora + avisos en una transacción** (batch de D1): o se guarda todo o nada.
- **Visitas (`cycle`)**: al reabrir un folio, los archivos de la visita anterior quedan en el historial.
- **Sesiones en BD** (se pueden revocar), cookie `HttpOnly; Secure; SameSite=Lax`, contraseñas
  PBKDF2, límite de 10 intentos de login por minuto por IP y protección CSRF.
- **Cron cada 5 min**: avisos a ATC de solicitudes sin atender (31 min / 61 min / 2 h en horario
  laboral) y limpieza de subidas abandonadas y sesiones vencidas.
