/** Configuración leída del entorno (.env / .env.production). */

const env = process.env;

function numberOr<T>(value: string | undefined, fallback: T): number | T {
  if (value == null || value.trim() === "") return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error(`Valor numérico inválido: "${value}"`);
  return n;
}

export const config = {
  port: Number(env.PORT ?? 4000),
  // 127.0.0.1 por default: usá 0.0.0.0 solo si Golbat corre en otra máquina/contenedor (y definí WEBHOOK_TOKEN)
  host: env.HOST || "127.0.0.1",
  // Prefijo de todas las rutas. Coincide con el path público (nginx pasa el path sin reescribir). "/" = raíz.
  basePath: "/" + (env.BASE_PATH ?? "/golbat").replace(/^\/+|\/+$/g, ""),
  timeZone: "America/Argentina/Buenos_Aires", // GMT-3, sin horario de verano

  /** Secreto en la URL de Golbat (?token=) o header X-Webhook-Token. null = sin chequeo. */
  webhookToken: env.WEBHOOK_TOKEN || null,

  // Filtros del log de consola / Discord (las pushes usan los filtros de cada dispositivo)
  logMinIv: numberOr(env.MIN_IV, null),
  logPokemonIds: env.POKEMON_IDS ? new Set(env.POKEMON_IDS.split(",").map((s) => Number(s.trim()))) : null,
  discordWebhookUrl: env.DISCORD_WEBHOOK_URL || null,

  /**
   * URL pública de este servicio (ej. https://kaizenrecord.com/golbat), para las imágenes del mapa
   * de las pushes. Sin ella las pushes salen sin imagen.
   */
  publicUrl: env.PUBLIC_URL ? env.PUBLIC_URL.replace(/\/+$/, "") : null,

  /** Mongo donde se guardan los dispositivos. */
  mongoUri: env.MONGO_URI || "mongodb://127.0.0.1:27017/golbat",
  /** API key de la app mobile (header X-Api-Key o Authorization: Bearer). Sin ella, /devices responde 503. */
  apiKey: env.API_KEY || null,
  /** Ruta al JSON de la service account de Firebase. Sin ella las pushes solo se loguean (dry-run). */
  firebaseServiceAccount: env.FIREBASE_SERVICE_ACCOUNT || null,
  /** No notificar a dispositivos cuya última ubicación es más vieja que esto. */
  locationMaxAgeHours: numberOr(env.LOCATION_MAX_AGE_HOURS, 6),
  /** No notificar Pokémon a los que les quedan menos de estos segundos. */
  minSecondsLeft: numberOr(env.MIN_SECONDS_LEFT, 60),
  /** Eventos de ejemplo por tipo y por día que se guardan en Mongo (webhook_samples). 0 = desactivado. */
  webhookSamplesPerDay: numberOr(env.WEBHOOK_SAMPLES_PER_DAY, 100),

  /** poke-collection (ej. http://poke-collection-app:8080/poke-collection, sin /api). Sin URL o api key: el mapa no muestra la colección. */
  pokeCollectionUrl: env.POKE_COLLECTION_URL ? env.POKE_COLLECTION_URL.replace(/\/+$/, "") : null,
  /** API key de poke-collection: define de qué usuario es la colección. */
  pokeCollectionApiKey: env.POKE_COLLECTION_API_KEY || null,
  /** Cada cuántos segundos se vuelve a bajar la colección. */
  pokeCollectionRefreshS: numberOr(env.POKE_COLLECTION_REFRESH_S, 60),
};
