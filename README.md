# golbat-webhook

Recibe los webhooks de [Golbat](https://github.com/UnownHash/Golbat) y procesa Pokémon y raids.

## Endpoints

| Método | Ruta | |
|---|---|---|
| `POST` | `/golbat` | Recibe los lotes de eventos de Golbat (requiere token si `WEBHOOK_TOKEN` está definido) |
| `GET` | `/golbat/health` | `{ ok, tracked }`, sin token |

El prefijo `/golbat` sale de `BASE_PATH` y coincide con el path público:
`https://kaizenrecord.com/golbat`.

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
| `MIN_IV` | Solo Pokémon con IV ≥ este valor (0–100) |
| `POKEMON_IDS` | Lista de ids separados por coma, ej. `1,4,7,147` |
| `DISCORD_WEBHOOK_URL` | Si está, reenvía cada notificación a Discord |

## Docker / deploy

La config de producción va en `.env.production` (no se commitea; mismas variables que `.env.example`).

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
