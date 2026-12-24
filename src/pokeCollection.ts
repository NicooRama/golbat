/**
 * Integración con poke-collection: cuánto de la familia evolutiva de cada Pokémon tengo en mi
 * colección de GO (100%, XXL, XXS), para pintar la sombra de los spawns del mapa.
 *
 * La familia es la de poke-collection: la cadena evolutiva, pero cada forma de la primera etapa va
 * aparte con sus evoluciones (Vulpix de Alola → Ninetales de Alola, Unown A, Shellos mar este). Por eso se busca por forma: el proto de
 * la forma de Golbat (VULPIX_ALOLA, CHARMANDER_NORMAL → CHARMANDER) es la clave del catálogo; si no
 * está (disfraces, forma desconocida) se usa la tarjeta por defecto de la especie.
 *
 * Se baja todo el resumen (`GET /api/go/collection/family-status`, con api key) y se refresca cada
 * {@link PokeCollection.refreshMs}: el mapa nunca espera a poke-collection. Si falla, se sigue usando
 * el último resumen bueno; sin URL o sin api key, la integración queda apagada.
 */

import { formProto } from "./pokemonForms.js";
import { extremeSize, type PokemonSize } from "./pvp.js";

/** Casilla de la colección que se mira para un spawn: 100% o tamaño extremo. */
export type CollectionSlot = "hundo" | PokemonSize;

/** De la familia del Pokémon, cuántos tengo en esa casilla (`transfer` = en camino cuenta como que lo tengo). */
export interface CollectionStatus {
  slot: CollectionSlot;
  owned: number;
  total: number;
}

type FamilyCounts = Partial<Record<CollectionSlot, { owned: number; total: number }>>;

export class PokeCollection {
  private families: FamilyCounts[] = [];
  private byKey = new Map<string, number>();
  private byDex = new Map<number, number>();
  private loadedAt: number | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    /** Base del backend incluyendo `/poke-collection`, sin `/api` (ej. http://poke-collection-app:8080/poke-collection) */
    private readonly url: string | null,
    private readonly apiKey: string | null,
    private readonly refreshMs: number,
  ) {}

  get enabled(): boolean {
    return Boolean(this.url && this.apiKey);
  }

  /** Para /health: si está activa y hace cuántos segundos se bajó el resumen. */
  get health() {
    if (!this.enabled) return { enabled: false };
    return { enabled: true, families: this.families.length, ageS: this.loadedAt ? Math.round((Date.now() - this.loadedAt) / 1000) : null };
  }

  start(): void {
    if (!this.enabled || this.timer) return;
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), this.refreshMs);
    this.timer.unref();
  }

  async refresh(): Promise<void> {
    try {
      const res = await fetch(`${this.url}/api/go/collection/family-status`, {
        headers: { "x-api-key": this.apiKey! },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as { families?: FamilyCounts[]; byKey?: Record<string, number>; byDex?: Record<string, number> };
      if (!Array.isArray(json.families) || !json.byKey) throw new Error("respuesta sin families/byKey (¿poke-collection desactualizado?)");
      if (!this.loadedAt) console.log(`poke-collection: colección cargada (${json.families.length} familias)`);
      this.families = json.families;
      this.byKey = new Map(Object.entries(json.byKey));
      this.byDex = new Map(Object.entries(json.byDex ?? {}).map(([dex, index]) => [Number(dex), index]));
      this.loadedAt = Date.now();
    } catch (err) {
      console.warn("poke-collection: no se pudo bajar la colección:", err instanceof Error ? err.message : err);
    }
  }

  /**
   * Las casillas que aplican a este spawn (100% si tiene IV 100, XXL/XXS por tamaño), cada una con
   * cuántos de la familia tengo. Vacío si no aplica ninguna o la colección no está cargada.
   */
  statusFor(pokemonId: number, form: number | null, iv: number | null, size: number | null): CollectionStatus[] {
    const counts = this.familyOf(pokemonId, form);
    if (!counts) return [];
    const slots: CollectionSlot[] = [];
    if (iv === 100) slots.push("hundo");
    const extreme = extremeSize(size);
    if (extreme) slots.push(extreme);
    return slots.flatMap((slot) => {
      const c = counts[slot];
      return c && c.total > 0 ? [{ slot, owned: c.owned, total: c.total }] : [];
    });
  }

  private familyOf(pokemonId: number, form: number | null): FamilyCounts | undefined {
    const proto = formProto(pokemonId, form);
    const index = proto
      ? (this.byKey.get(proto) ?? this.byKey.get(proto.replace(/_NORMAL$/, "")) ?? this.byDex.get(pokemonId))
      : this.byDex.get(pokemonId);
    return index == null ? undefined : this.families[index];
  }
}
