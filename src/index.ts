import express, { type NextFunction, type Request, type Response } from "express";
import { ActiveSpawns } from "./activeSpawns.js";
import { config } from "./config.js";
import { devicesRouter } from "./devices/routes.js";
import { DeviceStore } from "./devices/store.js";
import { ExpiringSet } from "./expiringSet.js";
import type { GolbatEnvelope, PokemonMessage, RaidMessage } from "./golbat.js";
import { MapImages } from "./mapImage.js";
import { mapRouter } from "./mapRoutes.js";
import { Notifier } from "./notifier.js";
import { PokeCollection } from "./pokeCollection.js";
import { loadPokemonForms, pokemonFullName } from "./pokemonForms.js";
import { loadPokemonNames, pokemonName } from "./pokemonNames.js";
import { createPushSender } from "./push/push.js";
import { topPvpRanks } from "./pvp.js";
import { WebhookSamples } from "./webhookSamples.js";

const seen = new ExpiringSet();
const store = new DeviceStore();
const sender = createPushSender(config.firebaseServiceAccount);
const mapImages = new MapImages(config.publicUrl);
const notifier = new Notifier(store, sender, mapImages);
const spawns = new ActiveSpawns();
const samples = new WebhookSamples(config.webhookSamplesPerDay, config.timeZone);
const collection = new PokeCollection(config.pokeCollectionUrl, config.pokeCollectionApiKey, config.pokeCollectionRefreshS * 1000);

const fmtTime = (unix: number): string =>
  unix ? new Date(unix * 1000).toLocaleTimeString("es-AR", { timeZone: config.timeZone, hour12: false }) : "?";
const mapsLink = (lat: number, lon: number) => `https://maps.google.com/?q=${lat},${lon}`;

/** Reenvío opcional a Discord (independiente de las pushes de la app). */
async function notifyDiscord(text: string): Promise<void> {
  if (!config.discordWebhookUrl) return;
  try {
    const res = await fetch(config.discordWebhookUrl, {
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
  const pvp = topPvpRanks(m);
  spawns.upsert(m, iv, pvp); // el mapa siempre muestra el último estado del encuentro
  // Golbat manda el mismo encounter primero sin IV y después con IV (y otra vez si cambia de especie, ej. Ditto)
  if (!seen.firstTime(`pokemon:${m.encounter_id}:${m.pokemon_id}:${iv == null ? "noiv" : "iv"}`, m.disappear_time)) return;

  notifier.onPokemon({ message: m, iv, pvp }); // pushes: cada dispositivo con sus filtros

  // Log de consola / Discord: filtros globales del .env
  if (config.logPokemonIds && !config.logPokemonIds.has(m.pokemon_id)) return;
  if (config.logMinIv != null && (iv == null || iv < config.logMinIv)) return;
  const line = `${pokemonFullName(m.pokemon_id, m.form)} IV:${iv ?? "?"} CP:${m.cp ?? "?"} @ ${m.latitude},${m.longitude} hasta ${fmtTime(m.disappear_time)}${m.disappear_time_verified ? "" : " (estimado)"}`;
  console.log(line);
  void notifyDiscord(`${line}\n${mapsLink(m.latitude, m.longitude)}`);
}

function handleRaid(m: RaidMessage): void {
  // Golbat reenvía la raid en cada cambio (RSVPs, etc.). Huevo -> eclosión (cambia pokemon_id) sí se notifica.
  if (!seen.firstTime(`raid:${m.gym_id}:${m.start}:${m.pokemon_id}`, m.end)) return;

  const boss = m.pokemon_id ? pokemonName(m.pokemon_id) : "huevo";
  const line = `Raid nivel ${m.level} en ${m.gym_name || m.gym_id}, boss ${boss} (${fmtTime(m.start)}–${fmtTime(m.end)})`;
  console.log(line);
  void notifyDiscord(`${line}\n${mapsLink(m.latitude, m.longitude)}`);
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

function checkWebhookToken(req: Request, res: Response, next: NextFunction): void {
  const token = config.webhookToken;
  if (token && req.query.token !== token && req.get("x-webhook-token") !== token) {
    res.sendStatus(401);
    return;
  }
  next();
}

const app = express();
app.disable("x-powered-by");
const router = express.Router();

// Webhooks de Golbat. El token se valida antes de parsear el body: no se procesan hasta 10 MB de alguien sin token
router.post("/", checkWebhookToken, express.json({ limit: "10mb" }), (req, res) => {
  if (!Array.isArray(req.body)) {
    res.sendStatus(400);
    return;
  }
  res.sendStatus(200); // responder rápido, procesar después

  // El body viene de afuera: los tipos describen lo que Golbat manda, no lo garantizan
  for (const event of req.body as unknown[]) {
    if (typeof event !== "object" || event === null) continue;
    samples.maybeSave(event); // ejemplos crudos, antes de cualquier filtro
    if (!("message" in event) || !event.message) continue;
    try {
      handleEvent(event as GolbatEnvelope);
    } catch (err) {
      console.error(`Error procesando ${(event as { type?: unknown }).type}:`, err); // un evento roto no corta el resto
    }
  }
});

router.get("/health", (_req, res) => {
  res.json({ ok: true, tracked: seen.size, devices: store.size, activeSpawns: spawns.size, push: sender.mode, pushesSent: notifier.sent, pokeCollection: collection.health });
});

// Imagen del mapa de una push: pública (Android la baja sin API key), el uuid no se puede adivinar
router.get("/push-map/:file", (req, res) => {
  const jpg = mapImages.get(req.params.file.replace(/\.jpg$/, ""));
  if (!jpg) {
    res.sendStatus(404);
    return;
  }
  res.set({ "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=3600" }).send(jpg);
});

router.use("/devices", devicesRouter(store, notifier, config.apiKey));
router.use(mapRouter(spawns, config.apiKey, collection));

app.use(config.basePath, router);

// Express 5 manda acá los errores de los handlers async (ej. Mongo caído)
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const status = (err as { status?: number }).status;
  if (status && status < 500) {
    res.status(status).json({ error: (err as Error).message }); // ej. JSON mal formado
    return;
  }
  console.error("Error no manejado:", err);
  res.status(500).json({ error: "Error interno" });
});

async function main() {
  await store.connect(config.mongoUri);
  console.log(`Mongo conectado: ${store.size} dispositivo(s)`);
  await samples.connect(store.db);
  void loadPokemonNames();
  void loadPokemonForms();
  collection.start();

  const server = app.listen(config.port, config.host, () => {
    const base = config.basePath === "/" ? "" : config.basePath;
    console.log(`Escuchando webhooks de Golbat en http://${config.host}:${config.port}${base || "/"} (health: ${base}/health)`);
    if (!config.webhookToken && config.host !== "127.0.0.1" && config.host !== "localhost") {
      console.warn("⚠ Escuchando fuera de localhost sin WEBHOOK_TOKEN: cualquiera puede mandar eventos");
    }
    if (!config.apiKey) console.warn("⚠ API_KEY no definida: la API de dispositivos responde 503");
    if (!mapImages.enabled) console.warn("⚠ PUBLIC_URL no definida: las pushes salen sin imagen del mapa");
    if (!collection.enabled) console.warn("⚠ POKE_COLLECTION_URL / POKE_COLLECTION_API_KEY no definidas: el mapa sale sin estado de la colección");
  });

  const shutdown = () => {
    server.close(() => void store.close().finally(() => process.exit(0)));
    setTimeout(() => process.exit(0), 5_000).unref();
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

main().catch((err) => {
  console.error("No se pudo arrancar:", err);
  process.exit(1);
});
