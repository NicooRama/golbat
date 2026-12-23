import type { PokemonMessage, PvpLeague } from "./golbat.js";
import { pokemonFullName } from "./pokemonForms.js";

/** Se avisa/muestra un Pokémon por PvP si en alguna liga queda en este rank o mejor. */
export const PVP_MAX_RANK = 3;

export const PVP_LEAGUES = ["great", "ultra", "little"] as const satisfies readonly PvpLeague[];

export const PVP_LEAGUE_LABEL: Record<PvpLeague, string> = { great: "Súper", ultra: "Ultra", little: "Little" };

/** El mejor rank de una liga (top {@link PVP_MAX_RANK}), en el formato que reciben la app y las pushes. */
export interface PvpRank {
  league: PvpLeague;
  rank: number;
  /** Especie rankeada: puede ser una evolución (ej. Machop salvaje → Machamp) */
  pokemonId: number;
  form: number;
  name: string;
  /** PC y nivel a los que hay que subirlo para la liga */
  cp: number | null;
  level: number;
  /** 0–100 respecto del mejor posible */
  percentage: number;
}

/**
 * Por liga, la mejor entrada con rank ≤ {@link PVP_MAX_RANK} (Golbat manda una por evolución y tope de
 * nivel), ordenadas por rank. Vacío si no tiene IV o no rankea.
 */
export function topPvpRanks(m: PokemonMessage): PvpRank[] {
  const result: PvpRank[] = [];
  for (const league of PVP_LEAGUES) {
    let best: PvpRank | undefined;
    for (const e of m.pvp?.[league] ?? []) {
      if (!(e.rank >= 1 && e.rank <= PVP_MAX_RANK) || (best && best.rank <= e.rank)) continue;
      best = {
        league,
        rank: e.rank,
        pokemonId: e.pokemon,
        form: e.form ?? 0,
        name: pokemonFullName(e.pokemon, e.form ?? 0),
        cp: e.cp ?? null,
        level: e.level,
        percentage: Math.round(e.percentage * 1000) / 10,
      };
    }
    if (best) result.push(best);
  }
  return result.sort((a, b) => a.rank - b.rank);
}

/** Tamaños extremos que se pueden pedir. Golbat manda `size` con el enum de Niantic: 1 XXS … 5 XXL. */
export const POKEMON_SIZES = ["xxs", "xxl"] as const;
export type PokemonSize = (typeof POKEMON_SIZES)[number];
const SIZE_BY_ID: Partial<Record<number, PokemonSize>> = { 1: "xxs", 5: "xxl" };

/** "xxs" / "xxl", o null si es de otro tamaño o no se conoce. */
export const extremeSize = (size: number | null | undefined): PokemonSize | null => (size != null && SIZE_BY_ID[size]) || null;

/** Qué tipos de encuentro busca alguien: IV alto (minIv; null = apagado), PvP en ciertas ligas y/o tamaños XXS/XXL. */
export interface EncounterTypes {
  minIv: number | null;
  pvpLeagues: readonly PvpLeague[];
  sizes: readonly PokemonSize[];
}

/** ¿Cumple el tipo "IV alto"? Con 0% también entran los que no tienen IV. */
export function matchesIv(iv: number | null, types: EncounterTypes): boolean {
  return types.minIv != null && (iv == null ? types.minIv === 0 : iv >= types.minIv);
}

/** ¿Cumple el tipo "PvP"? (top 3 en alguna de las ligas pedidas) */
export function matchesPvp(pvp: readonly PvpRank[], types: EncounterTypes): boolean {
  return pvp.some((p) => types.pvpLeagues.includes(p.league));
}

/** ¿Cumple el tipo "tamaño"? (XXS/XXL pedido) */
export function matchesSize(size: number | null | undefined, types: EncounterTypes): boolean {
  const s = extremeSize(size);
  return s != null && types.sizes.includes(s);
}

/** ¿Cumple alguno de los tipos de encuentro? */
export function matchesEncounterTypes(
  iv: number | null,
  pvp: readonly PvpRank[],
  size: number | null | undefined,
  types: EncounterTypes,
): boolean {
  return matchesIv(iv, types) || matchesPvp(pvp, types) || matchesSize(size, types);
}

/** "Súper #1 Machamp" (sin la especie si es la misma que la salvaje). */
export function pvpLabel(p: PvpRank, wildPokemonId: number): string {
  return `${PVP_LEAGUE_LABEL[p.league]} #${p.rank}${p.pokemonId === wildPokemonId ? "" : ` ${p.name}`}`;
}
