import express from "express";
import type { GolbatEnvelope, PokemonMessage, RaidMessage } from "./golbat.js";

const PORT = Number(process.env.PORT ?? 4000);
// 127.0.0.1 por default: usá 0.0.0.0 solo si Golbat corre en otra máquina/contenedor (y definí WEBHOOK_TOKEN)
const HOST = process.env.HOST || "127.0.0.1";
const TOKEN = process.env.WEBHOOK_TOKEN || null;
const MIN_IV = process.env.MIN_IV ? Number(process.env.MIN_IV) : null;
const POKEMON_IDS = process.env.POKEMON_IDS
  ? new Set(process.env.POKEMON_IDS.split(",").map((s) => Number(s.trim())))
  : null;
const DISCORD_WEBHOOK_URL = process.env.DISCORD_WEBHOOK_URL || null;
const TIME_ZONE = "America/Argentina/Buenos_Aires"; // GMT-3, sin horario de verano
// Prefijo de todas las rutas. Coincide con el path público (nginx pasa el path sin reescribir):
// POST {BASE_PATH} recibe los webhooks, GET {BASE_PATH}/health. "" o "/" = en la raíz.
const BASE_PATH = "/" + (process.env.BASE_PATH ?? "/golbat").replace(/^\/+|\/+$/g, "");

const app = express();
app.disable("x-powered-by");
const router = express.Router();

// Dedupe: clave -> unix (s) hasta el que se recuerda
const seen = new Map<string, number>();
const MAX_SEEN = 200_000; // tope duro por si llegan eventos sin tiempo de expiración

/** true la primera vez que se ve `key`; la recuerda hasta `until` (+5 min de margen). */
function firstTime(key: string, until: number): boolean {
  if (seen.has(key)) return false;
  if (seen.size >= MAX_SEEN) seen.delete(seen.keys().next().value!); // descarta la más vieja
  // Golbat manda 0 cuando no conoce la hora: recordar 1 h
  seen.set(key, (until || Date.now() / 1000 + 3600) + 300);
  return true;
}

// Limpia entradas expiradas cada minuto para que el Map no crezca sin límite
setInterval(() => {
  const now = Date.now() / 1000;
  for (const [key, until] of seen) if (until < now) seen.delete(key);
}, 60_000).unref();

const fmtTime = (unix: number): string =>
  unix ? new Date(unix * 1000).toLocaleTimeString("es-AR", { timeZone: TIME_ZONE, hour12: false }) : "?";
const mapsLink = (lat: number, lon: number) => `https://maps.google.com/?q=${lat},${lon}`;

async function notify(text: string): Promise<void> {
  if (!DISCORD_WEBHOOK_URL) return;
  try {
    const res = await fetch(DISCORD_WEBHOOK_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: text }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) console.error(`Discord respondió ${res.status}`);
  } catch (err) {
    console.error("Error enviando a Discord:", err instanceof Error ? err.message : err);
  }
}

function ivPercent(m: PokemonMessage): number | null {
  const { individual_attack: a, individual_defense: d, individual_stamina: s } = m;
  return a != null && d != null && s != null ? Math.round(((a + d + s) / 45) * 100) : null;
}

function handlePokemon(m: PokemonMessage): void {
  const iv = ivPercent(m);
  // Golbat manda el mismo encounter primero sin IV y después con IV (y otra vez si cambia de especie, ej. Ditto)
  if (!firstTime(`pokemon:${m.encounter_id}:${m.pokemon_id}:${iv == null ? "noiv" : "iv"}`, m.disappear_time)) return;

  if (POKEMON_IDS && !POKEMON_IDS.has(m.pokemon_id)) return;
  if (MIN_IV != null && (iv == null || iv < MIN_IV)) return;

  const line = `#${m.pokemon_id} IV:${iv ?? "?"} CP:${m.cp ?? "?"} @ ${m.latitude},${m.longitude} hasta ${fmtTime(m.disappear_time)}${m.disappear_time_verified ? "" : " (estimado)"}`;
  console.log(line);
  void notify(`${line}\n${mapsLink(m.latitude, m.longitude)}`);
}

function handleRaid(m: RaidMessage): void {
  // Golbat reenvía la raid en cada cambio (RSVPs, etc.). Huevo -> eclosión (cambia pokemon_id) sí se notifica.
  if (!firstTime(`raid:${m.gym_id}:${m.start}:${m.pokemon_id}`, m.end)) return;

  const line = `Raid nivel ${m.level} en ${m.gym_name || m.gym_id}, boss #${m.pokemon_id || "huevo"} (${fmtTime(m.start)}–${fmtTime(m.end)})`;
  console.log(line);
  void notify(`${line}\n${mapsLink(m.latitude, m.longitude)}`);
}

function handleEvent(event: GolbatEnvelope): void {
  switch (event.type) {
    case "pokemon":
      return handlePokemon(event.message);
    case "raid":
      return handleRaid(event.message);
    // quest, invasion, gym_details, pokestop, weather, fort_update...: tipalos en golbat.ts y agregalos acá
  }
}

function checkToken(req: express.Request, res: express.Response, next: express.NextFunction): void {
  if (TOKEN && req.query.token !== TOKEN && req.get("x-webhook-token") !== TOKEN) {
    res.sendStatus(401);
    return;
  }
  next();
}

// El token se valida antes de parsear el body: no se procesan hasta 10 MB de alguien sin token
router.post("/", checkToken, express.json({ limit: "10mb" }), (req, res) => {
  if (!Array.isArray(req.body)) {
    res.sendStatus(400);
    return;
  }
  res.sendStatus(200); // responder rápido, procesar después

  // El body viene de afuera: los tipos describen lo que Golbat manda, no lo garantizan
  for (const event of req.body as unknown[]) {
    if (typeof event !== "object" || event === null || !("message" in event) || !event.message) continue;
    try {
      handleEvent(event as GolbatEnvelope);
    } catch (err) {
      console.error(`Error procesando ${(event as { type?: unknown }).type}:`, err); // un evento roto no corta el resto
    }
  }
});

router.get("/health", (_req, res) => {
  res.json({ ok: true, tracked: seen.size });
});

app.use(BASE_PATH, router);

app.listen(PORT, HOST, () => {
  const base = BASE_PATH === "/" ? "" : BASE_PATH;
  console.log(`Escuchando webhooks de Golbat en http://${HOST}:${PORT}${base || "/"} (health: ${base}/health)`);
  if (!TOKEN && HOST !== "127.0.0.1" && HOST !== "localhost") {
    console.warn("⚠ Escuchando fuera de localhost sin WEBHOOK_TOKEN: cualquiera puede mandar eventos");
  }
});
