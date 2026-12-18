/**
 * Nombres de Pokémon por número de Pokédex, para el texto de las notificaciones.
 * Se bajan una vez de PokeAPI al arrancar; si falla, se usa "#<id>" y se reintenta más tarde.
 */

const names = new Map<number, string>();
const SOURCE = "https://pokeapi.co/api/v2/pokemon-species?limit=5000";
// Los nombres de PokeAPI vienen en minúscula con guiones; estos no siguen la regla general
const SPECIAL: Record<string, string> = {
  "nidoran-f": "Nidoran♀",
  "nidoran-m": "Nidoran♂",
  "mr-mime": "Mr. Mime",
  "mime-jr": "Mime Jr.",
  "mr-rime": "Mr. Rime",
  farfetchd: "Farfetch'd",
  sirfetchd: "Sirfetch'd",
  "type-null": "Type: Null",
  "ho-oh": "Ho-Oh",
  "porygon-z": "Porygon-Z",
  "jangmo-o": "Jangmo-o",
  "hakamo-o": "Hakamo-o",
  "kommo-o": "Kommo-o",
  flabebe: "Flabébé",
};

const titleCase = (slug: string) =>
  SPECIAL[slug] ?? slug.split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");

export async function loadPokemonNames(): Promise<void> {
  try {
    const res = await fetch(SOURCE, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as { results: { name: string; url: string }[] };
    for (const { name, url } of json.results) {
      const id = Number(url.match(/\/(\d+)\/?$/)?.[1]);
      if (id) names.set(id, titleCase(name));
    }
    console.log(`Nombres de Pokémon cargados: ${names.size}`);
  } catch (err) {
    console.warn("No se pudieron bajar los nombres de Pokémon (reintento en 1 h):", err instanceof Error ? err.message : err);
    setTimeout(() => void loadPokemonNames(), 3_600_000).unref();
  }
}

/** Todos los nombres cargados, ordenados por número (vacío si todavía no se bajaron). */
export const allPokemonNames = (): { id: number; name: string }[] =>
  [...names].sort((a, b) => a[0] - b[0]).map(([id, name]) => ({ id, name }));

export const pokemonName = (id: number): string => names.get(id) ?? `#${id}`;
