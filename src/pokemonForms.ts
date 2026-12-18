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
const IGNORED = new Set(["Unset", "Normal", "Shadow", "Purified"]);

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} (${url})`);
  return (await res.json()) as T;
}

export async function loadPokemonForms(): Promise<void> {
  try {
    const [master, index] = await Promise.all([
      getJson<{ pokemon: Record<string, { forms?: Record<string, { name?: string }> }> }>(MASTERFILE),
      getJson<string[]>(ICON_INDEX),
    ]);
    for (const [id, p] of Object.entries(master.pokemon)) {
      for (const [form, f] of Object.entries(p.forms ?? {})) {
        if (f.name && !IGNORED.has(f.name)) formNames.set(`${id}:${form}`, f.name);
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
  return regional ? `${speciesName} ${regional}` : `${speciesName} (${name})`;
}

/** URL del sprite: el de la forma si UICONS lo tiene, si no el de la especie. */
export function pokemonIcon(pokemonId: number, form: number | null | undefined): string {
  const withFormFile = `${pokemonId}_f${form}.webp`;
  return ICON_BASE + (form && icons?.has(withFormFile) ? withFormFile : `${pokemonId}.webp`);
}

/** Nombre de especie + forma, ej. "Ponyta de Galar". */
export const pokemonFullName = (pokemonId: number, form: number | null | undefined): string =>
  withForm(pokemonName(pokemonId), pokemonId, form);
