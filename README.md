# golbat-webhook

Recibe los webhooks de [Golbat](https://github.com/UnownHash/Golbat) y manda notificaciones push (FCM)
a la app mobile según los filtros y la ubicación de cada dispositivo.

```
Golbat ──POST /golbat──▶ golbat-webhook ──FCM──▶ 📱 app (Flutter)
                              ▲
              app: registra token, filtros y ubicación (/golbat/devices)
```

## Endpoints

| Método | Ruta | |
|---|---|---|
| `POST` | `/golbat` | Recibe los lotes de eventos de Golbat (requiere token si `WEBHOOK_TOKEN` está definido) |
| `GET` | `/golbat/health` | `{ ok, tracked, devices, push, pushesSent }`, sin token |
| `GET` | `/golbat/push-map/<uuid>.jpg` | Imagen del mapa de una push (pública, vive hasta que despawnea el Pokémon) |
| | `/golbat/devices/...` | API de la app mobile (ver abajo), requiere `X-Api-Key` |

El prefijo `/golbat` sale de `BASE_PATH` y coincide con el path público:
`https://kaizenrecord.com/golbat`.

## API de la app mobile

Auth: header `X-Api-Key: <API_KEY>` (o `Authorization: Bearer <API_KEY>`). `:id` lo genera la app
una vez (UUID, 8–64 caracteres `[A-Za-z0-9_-]`) y lo guarda localmente.

| Método | Ruta | Body | |
|---|---|---|---|
| `PUT` | `/golbat/devices/:id` | `{ platform: "android"\|"ios", pushToken?: string\|null }` | Alta/actualización. Llamarlo al abrir la app y cuando FCM rota el token |
| `GET` | `/golbat/devices/:id` | | Dispositivo con filtros y ubicación |
| `PATCH` | `/golbat/devices/:id/filters` | `{ enabled?, ivEnabled?, minIv?, pvpLeagues?, sizes?, boxKm?, pvpBoxKm?, sizeBoxKm?, areaShape?, pokemonIds?, pokemonForms? }` | Cambia filtros (merge) |
| `PUT` | `/golbat/devices/:id/location` | `{ lat, lon, accuracy? }` | Ubicación actual |
| `POST` | `/golbat/devices/:id/test` | | Push de prueba igual a una real (Pokémon inventado cerca, con imagen del mapa) |
| `DELETE` | `/golbat/devices/:id` | | Baja |

Para el mapa:

| Método | Ruta | |
|---|---|---|
| `GET` | `/golbat/pokemon?minLat&maxLat&minLon&maxLon[&minIv][&pvpLeagues=great,ultra][&sizes=xxs,xxl][&pokemonIds=1,4,7][&pokemonForms=744:2737]` | Pokémon activos en la zona (máx. 0.5° de lado, 1000 resultados, ordenados por IV). Con `minIv`, `pvpLeagues` y/o `sizes`: los que cumplen alguno; cada uno trae `size` (1 XXS … 5 XXL), `pvp: [{ league, rank, pokemonId, form, name, cp, level, percentage }]` (top 3 por liga) y `collection: [{ slot, owned, total }]` (ver abajo) |
| `GET` | `/golbat/pokemon-names` | `[{ id, name }]` para el selector de especies |
| `GET` | `/golbat/pokemon-forms` | `[{ id, form, name }]` formas elegibles en el selector (regionales, Rockruff Crepúsculo, Unown...) |

**Colección (poke-collection)**: con `POKE_COLLECTION_URL` y `POKE_COLLECTION_API_KEY`, cada Pokémon 100% (`slot: "hundo"`),
XXL o XXS trae, de su familia evolutiva, cuántos tenés en esa casilla de tu colección de GO (`owned` de `total`; los
"en camino" cuentan como que los tenés). La app lo pinta como una sombra: verde = toda la familia, naranja = alguno,
rojo = ninguno. La familia es la cadena evolutiva, pero cada forma de la primera etapa va aparte con sus evoluciones:
Vulpix de Alola → Ninetales de Alola, Meowth de Galar → Perrserker, Unown A, Shellos mar este → Gastrodon mar este.
Raichu de Alola sigue con Pikachu (sale de él). Se busca por la forma
(proto del Masterfile = clave del catálogo de poke-collection; disfraces y formas desconocidas usan la especie).
La colección se baja entera de `GET /api/go/collection/family-status` cada `POKE_COLLECTION_REFRESH_S`.

Filtros por defecto: `{ enabled: true, minIv: 100, boxKm: 2, areaShape: "square", pokemonIds: null }` → Pokémon 100% dentro de un
cuadrado de 2 km de lado centrado en la última ubicación. `minIv: 0` también avisa los que no tienen IV;
`pokemonIds: null` = todas las especies;

**Tipos de encuentro** (avisa si cumple cualquiera de los activados): `ivEnabled` (default `true`) = IV ≥ `minIv`;
`pvpLeagues: ["great", "ultra", "little"]` (default `[]`) = rank ≤ 3 de PvP en esas ligas (contando evoluciones: un
Machop puede ser top de Machamp). Los rankings los calcula Golbat: necesita `[pvp] enabled = true` en su config.
`sizes: ["xxs", "xxl"]` (default `[]`) = Pokémon XXS / XXL.

**Área por tipo**: `boxKm` es el área de IV alto; `pvpBoxKm` y `sizeBoxKm` las de PvP y tamaño (`null`/sin
definir = usan `boxKm`). Cada tipo cuenta solo si el Pokémon cae dentro de su área (`areaShape` es la misma para todas).
 `pokemonForms: ["744:2737"]` suma formas puntuales (ej. Rockruff Crepúsculo; sin `pokemonIds` filtra solo esas). `areaShape: "circle"` usa un círculo de `boxKm` de diámetro.

No se notifica si la ubicación tiene más de `LOCATION_MAX_AGE_HOURS` (6 h), si al Pokémon le quedan menos
de `MIN_SECONDS_LEFT` (60 s), ni dos veces el mismo encuentro al mismo dispositivo.

### La push

- **notification**: título `Dragonite · 100% · PC 3792` (con `XXS`/`XXL` después del nombre si corresponde), cuerpo `620 m al NE · se va 17:36 (15 min)`
  (`~` si la hora es estimada).
- **data** (strings): `type=pokemon`, `encounterId`, `pokemonId`, `form`, `lat`, `lon`, `iv`, `cp`,
  `level`, `gender`, `size` (1 XXS … 5 XXL), `disappearTime` (unix s), `disappearTimeVerified`, `pvp`, `channel`.
- Android: canal `spawns_iv`, `spawns_pvp` o `spawns_size` según por qué se avisa (si cumple varios dentro de sus áreas: IV > PvP > tamaño), para que
  cada tipo tenga su sonido. La app crea los canales; `data.channel` lo repite para mostrarla igual con la app abierta.
  Prioridad alta, expira al despawn, `tag` por encuentro.

Sin `FIREBASE_SERVICE_ACCOUNT` funciona en **dry-run**: las pushes se muestran en consola.

## Uso

```bash
npm install
cp .env.example .env   # opcional
npm run dev            # desarrollo (tsx watch)
# producción: npm run build && npm start
```

## Config en Golbat (`config.toml`)

```toml
[[webhooks]]
url = "https://kaizenrecord.com/golbat?token=<WEBHOOK_TOKEN>"
types = ["pokemon_iv", "raid"]
```

## Variables

| Variable | Descripción |
|---|---|
| `PORT` | Puerto (default 4000) |
| `BASE_PATH` | Prefijo de las rutas (default `/golbat`) |
| `HOST` | Interfaz donde escucha (default `127.0.0.1`; `0.0.0.0` para exponerlo) |
| `WEBHOOK_TOKEN` | Si está, exige `?token=` en la URL o el header `X-Webhook-Token` |
| `MONGO_URI` | Mongo de los dispositivos (default `mongodb://127.0.0.1:27017/golbat`) |
| `API_KEY` | API key de la app mobile |
| `FIREBASE_SERVICE_ACCOUNT` | Ruta al JSON de la service account de Firebase (vacío = dry-run) |
| `PUBLIC_URL` | URL pública del servicio (ej. `https://kaizenrecord.com/golbat`): las pushes llevan una imagen del mapa (tiles de OSM + sprite) servida desde ahí. Vacío = sin imagen |
| `LOCATION_MAX_AGE_HOURS` | Ubicación más vieja que esto no notifica (default 6) |
| `MIN_SECONDS_LEFT` | Pokémon con menos tiempo que esto no notifica (default 60) |
| `WEBHOOK_SAMPLES_PER_DAY` | Eventos crudos de ejemplo que se guardan en Mongo (`webhook_samples`) por tipo y por día (default 100, `0` = no guardar). Se borran solas a los 10 días |
| `POKE_COLLECTION_URL` | Backend de poke-collection con `/poke-collection` y sin `/api` (en el server: `http://poke-collection-app:8080/poke-collection`). Junto con `POKE_COLLECTION_API_KEY` activa el estado de la colección en el mapa |
| `POKE_COLLECTION_API_KEY` | API key de tu usuario en poke-collection: de quién es la colección que se mira |
| `POKE_COLLECTION_REFRESH_S` | Cada cuántos segundos se vuelve a bajar la colección (default 60) |
| `MIN_IV` | Log de consola/Discord: solo IV ≥ este valor (0–100) |
| `POKEMON_IDS` | Log de consola/Discord: lista de ids separados por coma, ej. `1,4,7,147` |
| `DISCORD_WEBHOOK_URL` | Si está, reenvía cada notificación a Discord |

## Docker / deploy

La config de producción va en `.env.production` y el JSON de Firebase en `secrets/` (no se commitea; mismas variables que `.env.example`).

```bash
# en el server (primera vez: git clone ... ~/Projects/golbat && cp .env.example .env.production)
npm run deploy:docker           # build + up -d
npm run deploy:docker:nocache   # rebuild desde cero

# desde tu PC: SSH a consus@192.168.1.38 -> git pull -> deploy:docker
npm run deploy:remote -- <password>
```

`deploy:remote` acepta `SSH_PASSWORD`, `DEPLOY_HOST`, `DEPLOY_USER` y `DEPLOY_PROJECT_DIR`
(default `~/Projects/golbat`). Deploya lo que esté pusheado a `master`.

- `BIND` (default `127.0.0.1`): interfaz del host donde se publica el puerto. Usá `0.0.0.0` si Golbat
  corre en otra máquina, y en ese caso definí `WEBHOOK_TOKEN`.
- `PUBLIC_PORT` (default `4000`): puerto del host.
- Si Golbat corre en Docker en el mismo server, descomentá la red `golbat` del compose
  (`docker network create golbat`, y la misma red en el compose de Golbat) y apuntá Golbat a
  `http://golbat-webhook:4000/golbat`.

## nginx

Ver [`deploy/nginx-golbat.conf`](deploy/nginx-golbat.conf): va dentro del `server` HTTPS de
kaizenrecord.com. Dos detalles:

- `proxy_pass http://127.0.0.1:4000;` **sin** path al final, para que nginx pase `/golbat/...` sin
  reescribir (la app ya escucha en `/golbat`).
- `client_max_body_size 10m;`: Golbat manda los eventos de cada segundo en un solo POST y el
  límite por defecto de nginx (1 MB) los corta con 413.
