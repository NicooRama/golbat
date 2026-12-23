/**
 * Formato de los webhooks de Golbat.
 * Fuente: https://github.com/UnownHash/Golbat/blob/main/webhooks.md
 *
 * Transporte: POST application/json con header `X-Golbat: hey!`. Golbat junta los mensajes y los
 * manda cada 1 s: el body es SIEMPRE un array de envelopes, mezclando tipos. No reintenta, no tiene
 * timeout y la misma entidad se manda varias veces en su vida: el receptor tiene que deduplicar.
 *
 * Convenciones:
 * - Timestamps en Unix SEGUNDOS (salvo `rsvps[].timeslot`, que está en milisegundos).
 * - Campos "nullable" siempre vienen presentes: valor o `null` (nunca omitidos).
 * - Enums (gender, weather, team, alignment...) llegan como números crudos de los protos de Niantic.
 */

// ───────────────────────────── envelope ─────────────────────────────

export type GolbatBody = GolbatEnvelope[];

export type GolbatEnvelope =
  | { type: "pokemon"; message: PokemonMessage }
  | { type: "raid"; message: RaidMessage }
  | { type: UntypedWebhookType; message: Record<string, unknown> };

/** Tipos que Golbat manda y que este receptor todavía no modela. */
export type UntypedWebhookType =
  | "gym_details"
  | "quest"
  | "pokestop"
  | "invasion"
  | "weather"
  | "fort_update"
  | "max_battle"
  | "tappable"
  | "raid_lobby"
  | "max_battle_lobby";

// ───────────────────────────── pokemon ─────────────────────────────

/**
 * Se manda cuando el Pokémon aparece por primera vez o cambia: especie, clima, CP, pasa a
 * "encounter" (llegan los IV) o cambia la hora de despawn. Hay un solo `type: "pokemon"` para
 * con y sin IV: la diferencia es si `individual_*` vienen en `null` o con valor.
 */
export interface PokemonMessage {
  /** ID único del encuentro (uint64 como string decimal) */
  encounter_id: string;
  /** Número de Pokédex */
  pokemon_id: number;
  latitude: number;
  longitude: number;
  /** Unix s del despawn. **0 si no se conoce** */
  disappear_time: number;
  /** true = hora de despawn confirmada; false = estimada */
  disappear_time_verified: boolean;
  /** Unix s de la primera vez que Golbat lo vio */
  first_seen: number;
  /** Unix s del último update del registro */
  last_modified_time: number | null;

  /** Spawnpoint en hex minúscula, o `"None"` si no se conoce */
  spawnpoint_id: string;
  /** Pokeparada donde se lo vio, o `"None"` */
  pokestop_id: string;
  /** `null` si `pokestop_id` es `"None"`; `"Unknown"` si la parada no tiene nombre */
  pokestop_name: string | null;

  /** Ataque 0–15 (`null` hasta que se escanea) */
  individual_attack: number | null;
  /** Defensa 0–15 */
  individual_defense: number | null;
  /** PS 0–15 */
  individual_stamina: number | null;
  cp: number | null;
  /** Nivel 1–50 */
  pokemon_level: number | null;
  /** 1 = macho, 2 = hembra, 3 = sin género */
  gender: number | null;
  form: number | null;
  costume: number | null;
  /** Movimiento rápido */
  move_1: number | null;
  /** Movimiento cargado */
  move_2: number | null;
  /** kg (depende del escáner: poco confiable) */
  weight: number | null;
  /** m (depende del escáner: poco confiable) */
  height: number | null;
  /** Tamaño: 1 XXS, 2 XS, 3 normal, 4 XL, 5 XXL */
  size: number | null;
  /** Clima que lo potencia (enum) */
  weather: number | null;
  shiny: boolean | null;

  /** Lo que muestra el mapa cuando difiere de lo que se atrapa (ej. Ditto) */
  display_pokemon_id: number | null;
  display_pokemon_form: number | null;
  /** Cuenta del escáner que lo vio */
  username: string | null;
  is_event: number;
  /** Cómo se enteró Golbat: `nearby_*` → `wild` → `encounter` a medida que llega más info */
  seen_type: SeenType | null;
  /** Rankings PvP; `null` mientras no hay IV */
  pvp: PvpRankings | null;

  /** Legacy: siempre 0 */
  capture_1: number;
  capture_2: number;
  capture_3: number;
}

export type SeenType =
  /** Lista "nearby" de la celda: posición = centro de la celda S2, imprecisa */
  | "nearby_cell"
  /** Lista "nearby" de una parada: posición = la de la parada, imprecisa */
  | "nearby_stop"
  /** Visto en el mapa: posición real, sin IV todavía */
  | "wild"
  /** Encuentro completo: IV, movimientos, tamaño y PvP conocidos */
  | "encounter"
  | "lure_wild"
  | "lure_encounter"
  | "tappable_encounter"
  | "tappable_lure_encounter";

export type PvpLeague = "little" | "great" | "ultra";
export type PvpRankings = Partial<Record<PvpLeague, PvpEntry[]>>;

/** Los campos marcados opcionales se omiten cuando valen 0/false. */
export interface PvpEntry {
  /** Especie rankeada (puede ser una evolución proyectada) */
  pokemon: number;
  form?: number;
  /** Mega/primal */
  evolution?: number;
  /** Tope de NIVEL usado (40, 50...) */
  cap?: number;
  value?: number;
  /** Nivel al que hay que subirlo para la liga */
  level: number;
  cp?: number;
  /** 0–1 respecto del mejor posible */
  percentage: number;
  /** 1 = el mejor */
  rank: number;
  capped?: boolean;
}

// ───────────────────────────── raid ─────────────────────────────

/**
 * Se manda cuando aparece o cambia un huevo/raid: nivel, boss (eclosión), spawn o RSVPs.
 * Solo mientras no expiró.
 */
export interface RaidMessage {
  gym_id: string;
  /** `"Unknown"` si no se conoce */
  gym_name: string;
  /** "" si no hay foto */
  gym_url: string;
  latitude: number;
  longitude: number;
  /** 0 = neutral, 1 = Sabiduría (azul), 2 = Valor (rojo), 3 = Instinto (amarillo) */
  team_id: number;

  /** Unix s en que se vio el huevo */
  spawn: number;
  /** Unix s en que eclosiona / empieza la batalla */
  start: number;
  /** Unix s en que termina */
  end: number;
  /** Nivel 1–6 */
  level: number;

  /** Boss; **0 mientras es huevo** */
  pokemon_id: number;
  cp: number;
  gender: number;
  form: number;
  costume: number;
  /** Shadow / purificado / normal (enum) */
  alignment: number;
  /** Mega/primal (enum) */
  evolution: number;
  move_1: number;
  move_2: number;

  /** 0 | 1 */
  ex_raid_eligible: number;
  /** 0 | 1: raid EX */
  is_exclusive: number;
  sponsor_id: number;
  /** "" si no hay */
  partner_id: string;
  power_up_points: number;
  /** 0–3 */
  power_up_level: number;
  power_up_end_timestamp: number;
  /** 0 | 1 */
  ar_scan_eligible: number;
  /** `null` si nadie anotado */
  rsvps: RaidRsvp[] | null;
  /** int64 como string decimal */
  raid_seed: string | null;
}

export interface RaidRsvp {
  /** Unix **milisegundos** del inicio del turno */
  timeslot: number;
  going_count: number;
  maybe_count: number;
}
