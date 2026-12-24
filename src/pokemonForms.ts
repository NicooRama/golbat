/**
 * Formas de Pokémon (regionales, Unown, Castform...) a partir del `form` que manda Golbat (ids de
 * los protos de Niantic, ej. Ponyta 77 forma 2336 = Galar).
 * - Nombres de forma: Masterfile de WatWowMap.
 * - Sprites: UICONS de WatWowMap (`{id}_f{form}.webp`; si no hay sprite de la forma, `{id}.webp`).
 * Se bajan una vez al arrancar; si falla, se usa solo el nombre/sprite de la especie y se reintenta.
 */

import { pokemonName } from "./pokemonNames.js";

const MASTERFILE = "https://raw.githubusercontent.com/WatWowMap/Masterfile-Generator/master/master-latest-everything.json";
const ICON_BASE = "https://raw.githubusercontent.com/WatWowMap/wwm-uicons-webp/main/pokemon/";
const ICON_INDEX = `${ICON_BASE}index.json`;

/** "77:2336" -> "Galarian" (sin "Normal"/"Unset") */
const formNames = new Map<string, string>();
/** "77:2336" -> "PONYTA_GALARIAN" (nombre de la forma en los protos; incluye "Normal" y disfraces) */
const formProtos = new Map<string, string>();
/** Archivos de UICONS que existen (ej. "77_f2336.webp") */
let icons: Set<string> | null = null;

const REGIONAL: Record<string, string> = {
  Alola: "de Alola",
  Galarian: "de Galar",
  Hisuian: "de Hisui",
  Paldea: "de Paldea",
  "Combat Breed": "de Paldea (Combate)",
  "Blaze Breed": "de Paldea (Llama)",
  "Aqua Breed": "de Paldea (Agua)",
};
/** Traducciones de los nombres de forma más comunes (el resto queda en inglés) */
const SPANISH: Record<string, string> = {
  "Dusk Form": "Crepúsculo",
  "Midday Form": "Diurna",
  "Midnight Form": "Nocturna",
  "Sunny Form": "Sol",
  "Rainy Form": "Lluvia",
  "Snowy Form": "Nieve",
  Female: "Hembra",
  "Origin Forme": "Origen",
  "Altered Forme": "Modificada",
  "Incarnate Forme": "Avatar",
  "Therian Forme": "Tótem",
  "Plant Cloak": "Tronco Planta",
  "Sandy Cloak": "Tronco Arena",
  "Trash Cloak": "Tronco Basura",
  "West Sea": "Mar Oeste",
  "East Sea": "Mar Este",
  "Spring Form": "Primavera",
  "Summer Form": "Verano",
  "Autumn Form": "Otoño",
  "Winter Form": "Invierno",
  "Red Flower": "Flor Roja",
  "Yellow Flower": "Flor Amarilla",
  "Orange Flower": "Flor Naranja",
  "Blue Flower": "Flor Azul",
  "White Flower": "Flor Blanca",
};
const IGNORED = new Set(["Unset", "Normal", "Shadow", "Purified"]);

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} (${url})`);
  return (await res.json()) as T;
}

export async function loadPokemonForms(): Promise<void> {
  try {
    const [master, index] = await Promise.all([
      getJson<{ pokemon: Record<string, { forms?: Record<string, { name?: string; proto?: string }> }> }>(MASTERFILE),
      getJson<string[]>(ICON_INDEX),
    ]);
    for (const [id, p] of Object.entries(master.pokemon)) {
      for (const [form, f] of Object.entries(p.forms ?? {})) {
        if (f.name && !IGNORED.has(f.name)) formNames.set(`${id}:${form}`, f.name);
        if (f.proto && f.proto !== "FORM_UNSET") formProtos.set(`${id}:${form}`, f.proto);
      }
    }
    icons = new Set(index);
    console.log(`Formas de Pokémon cargadas: ${formNames.size} (${icons.size} sprites)`);
  } catch (err) {
    console.warn("No se pudieron bajar las formas de Pokémon (reintento en 1 h):", err instanceof Error ? err.message : err);
    setTimeout(() => void loadPokemonForms(), 3_600_000).unref();
  }
}

/** "Ponyta" + forma 2336 -> "Ponyta de Galar"; Unown forma 2 -> "Unown (B)". Sin forma conocida: el nombre tal cual. */
export function withForm(speciesName: string, pokemonId: number, form: number | null | undefined): string {
  if (!form) return speciesName;
  const name = formNames.get(`${pokemonId}:${form}`);
  if (!name) return speciesName;
  const regional = REGIONAL[name];
  return regional ? `${speciesName} ${regional}` : `${speciesName} (${SPANISH[name] ?? name})`;
}

/** "PONYTA_GALARIAN" / "CHARMANDER_NORMAL", o null si no hay forma o todavía no se bajó el Masterfile. */
export const formProto = (pokemonId: number, form: number | null | undefined): string | null =>
  (form && formProtos.get(`${pokemonId}:${form}`)) || null;

/** URL del sprite: el de la forma si UICONS lo tiene, si no el de la especie. */
export function pokemonIcon(pokemonId: number, form: number | null | undefined): string {
  const withFormFile = `${pokemonId}_f${form}.webp`;
  return ICON_BASE + (form && icons?.has(withFormFile) ? withFormFile : `${pokemonId}.webp`);
}

/** Nombre de especie + forma, ej. "Ponyta de Galar". */
export const pokemonFullName = (pokemonId: number, form: number | null | undefined): string =>
  withForm(pokemonName(pokemonId), pokemonId, form);

/** Formas elegibles en el filtro de la app, ordenadas por número: [{ id, form, name: "Rockruff (Crepúsculo)" }] */
export const allPokemonForms = (): { id: number; form: number; name: string }[] =>
  [...formNames.keys()]
    .map((key) => key.split(":").map(Number) as [number, number])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])
    .map(([id, form]) => ({ id, form, name: pokemonFullName(id, form) }));

/**
 * Filtro de especies/formas (el mismo para notificaciones y mapa): pasa si la especie está en
 * `pokemonIds` (cualquier forma) o la forma está en `pokemonForms` ("744:2737"). Sin ninguno de los dos: todo.
 */
export function speciesMatcher(pokemonIds: readonly number[] | null | undefined, pokemonForms: readonly string[] | null | undefined) {
  if (!pokemonIds && !pokemonForms?.length) return () => true;
  const ids = new Set(pokemonIds ?? []);
  const forms = new Set(pokemonForms ?? []);
  return (pokemonId: number, form: number | null | undefined) => ids.has(pokemonId) || forms.has(`${pokemonId}:${form ?? 0}`);
}
