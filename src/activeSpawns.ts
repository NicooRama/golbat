import type { PokemonMessage } from "./golbat.js";
import { matchesEncounterTypes, type EncounterTypes, type PvpRank } from "./pvp.js";

/** Lo que el mapa de la app necesita de cada Pokémon (versión compacta del mensaje de Golbat). */
export interface Spawn {
  encounterId: string;
  pokemonId: number;
  form: number;
  lat: number;
  lon: number;
  /** IV en %, null si todavía no se escaneó */
  iv: number | null;
  atk: number | null;
  def: number | null;
  sta: number | null;
  cp: number | null;
  level: number | null;
  gender: number | null;
  /** Unix s; 0 si no se conoce */
  disappearTime: number;
  disappearTimeVerified: boolean;
  seenType: string | null;
  /** Tamaño: 1 XXS, 2 XS, 3 normal, 4 XL, 5 XXL; null si no se conoce */
  size: number | null;
  /** Mejores ranks PvP (top 3) por liga; vacío si no rankea */
  pvp: PvpRank[];
}

export interface BoundsQuery {
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
}

/** Si Golbat no conoce la hora de despawn, se muestra este tiempo desde que se vio. */
const UNKNOWN_TTL_S = 20 * 60;

/**
 * Pokémon activos (todavía no despawnearon), para el mapa de la app. Uno por encuentro: cada
 * webhook nuevo del mismo encuentro (ej. llegan los IV) reemplaza al anterior.
 * La búsqueda por zona recorre todo: con decenas de miles de spawns tarda pocos ms.
 */
export class ActiveSpawns {
  private readonly spawns = new Map<string, { spawn: Spawn; expiresAt: number }>();

  constructor() {
    setInterval(() => this.purge(), 30_000).unref();
  }

  upsert(m: PokemonMessage, iv: number | null, pvp: PvpRank[]): void {
    const now = Date.now() / 1000;
    const expiresAt = m.disappear_time || now + UNKNOWN_TTL_S;
    if (expiresAt <= now) return;
    this.spawns.set(m.encounter_id, {
      expiresAt,
      spawn: {
        encounterId: m.encounter_id,
        pokemonId: m.pokemon_id,
        form: m.form ?? 0,
        lat: m.latitude,
        lon: m.longitude,
        iv,
        atk: m.individual_attack ?? null,
        def: m.individual_defense ?? null,
        sta: m.individual_stamina ?? null,
        cp: m.cp ?? null,
        level: m.pokemon_level ?? null,
        gender: m.gender ?? null,
        disappearTime: m.disappear_time || 0,
        disappearTimeVerified: Boolean(m.disappear_time_verified),
        seenType: m.seen_type ?? null,
        size: m.size ?? null,
        pvp,
      },
    });
  }

  /**
   * Spawns dentro del rectángulo, ordenados por IV (los sin IV al final), hasta `limit`.
   * `types`: IV alto, PvP y/o tamaño XXS/XXL, como en las notificaciones; sin él, todos.
   */
  query(
    bounds: BoundsQuery,
    filter: { types?: EncounterTypes; species?: (pokemonId: number, form: number) => boolean },
    limit: number,
  ): Spawn[] {
    const now = Date.now() / 1000;
    const result: Spawn[] = [];
    for (const { spawn, expiresAt } of this.spawns.values()) {
      if (expiresAt <= now) continue;
      if (spawn.lat < bounds.minLat || spawn.lat > bounds.maxLat) continue;
      if (spawn.lon < bounds.minLon || spawn.lon > bounds.maxLon) continue;
      if (filter.types && !matchesEncounterTypes(spawn.iv, spawn.pvp, spawn.size, filter.types)) continue;
      if (filter.species && !filter.species(spawn.pokemonId, spawn.form)) continue;
      result.push(spawn);
    }
    result.sort((a, b) => (b.iv ?? -1) - (a.iv ?? -1));
    return result.slice(0, limit);
  }

  get size(): number {
    return this.spawns.size;
  }

  private purge(): void {
    const now = Date.now() / 1000;
    for (const [id, { expiresAt }] of this.spawns) if (expiresAt <= now) this.spawns.delete(id);
  }
}
