import { config } from "./config.js";
import type { Device, PokemonFilters } from "./devices/types.js";
import type { DeviceStore } from "./devices/store.js";
import { ExpiringSet } from "./expiringSet.js";
import { direction, distanceMeters, inArea } from "./geo.js";
import type { PokemonMessage } from "./golbat.js";
import type { MapImages } from "./mapImage.js";
import { pokemonFullName, pokemonIcon, speciesMatcher } from "./pokemonForms.js";
import { matchesEncounterTypes, matchesIv, pvpLabel, type EncounterTypes, type PvpRank } from "./pvp.js";
import { ANDROID_CHANNELS, type PushMessage, type PushSender } from "./push/push.js";

const fmtClock = (unix: number) =>
  new Date(unix * 1000).toLocaleTimeString("es-AR", {
    timeZone: config.timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

const fmtDistance = (m: number) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`);

export interface MatchablePokemon {
  message: PokemonMessage;
  /** IV en %, null si todavía no se escaneó */
  iv: number | null;
  /** Mejores ranks PvP (top 3) por liga */
  pvp: PvpRank[];
}

/** Los tipos de encuentro que pidió el dispositivo (los viejos no tienen ivEnabled/pvpLeagues). */
export const encounterTypesOf = (f: PokemonFilters): EncounterTypes => ({
  minIv: f.ivEnabled === false ? null : f.minIv,
  pvpLeagues: f.pvpLeagues ?? [],
});

/** Los ranks PvP de las ligas que eligió el dispositivo. */
const pvpFor = (f: PokemonFilters, pvp: PvpRank[]) => pvp.filter((p) => f.pvpLeagues?.includes(p.league));

/** ¿Este Pokémon le interesa a este dispositivo? (filtros + ubicación). No mira el dedupe. */
export function matches(device: Device, { message: m, iv, pvp }: MatchablePokemon, nowMs = Date.now()): boolean {
  const { filters, location } = device;
  if (!device.push || !filters.enabled || !location) return false;
  if (nowMs - location.updatedAt.getTime() > config.locationMaxAgeHours * 3_600_000) return false;

  if (!matchesEncounterTypes(iv, pvp, encounterTypesOf(filters))) return false;
  if (!speciesMatcher(filters.pokemonIds, filters.pokemonForms)(m.pokemon_id, m.form)) return false;
  return inArea(location, { lat: m.latitude, lon: m.longitude }, filters.boxKm, filters.areaShape);
}

export function buildPokemonPush(device: Device, { message: m, iv, pvp }: MatchablePokemon): PushMessage {
  const here = device.location!;
  const spot = { lat: m.latitude, lon: m.longitude };
  const meters = distanceMeters(here, spot);

  const name = pokemonFullName(m.pokemon_id, m.form);
  // Género de Niantic: 1 macho, 2 hembra, 3 sin género (en el título solo ♂/♀)
  const gender = m.gender === 1 ? " ♂" : m.gender === 2 ? " ♀" : "";
  const title = [name + gender, iv != null ? `${iv}%` : null, m.cp != null ? `PC ${m.cp}` : null]
    .filter(Boolean)
    .join(" · ");

  let until = "";
  if (m.disappear_time) {
    const minutes = Math.max(0, Math.round((m.disappear_time - Date.now() / 1000) / 60));
    until = ` · se va ${fmtClock(m.disappear_time)}${m.disappear_time_verified ? "" : "~"} (${minutes} min)`;
  }
  // Un sonido por tipo de encuentro (canal de Android); si cumple los dos, suena como IV alto
  const channelId = matchesIv(iv, encounterTypesOf(device.filters)) ? ANDROID_CHANNELS.iv : ANDROID_CHANNELS.pvp;
  const ranks = pvpFor(device.filters, pvp);
  const pvpText = ranks.length ? `🏆 ${ranks.map((p) => pvpLabel(p, m.pokemon_id)).join(", ")} · ` : "";
  const body = `${pvpText}${fmtDistance(meters)} al ${direction(here, spot)}${until}`;

  return {
    token: device.push!.token,
    title,
    body,
    tag: `pokemon:${m.encounter_id}`,
    channelId,
    ...(m.disappear_time && { expiresAt: m.disappear_time }),
    data: {
      type: "pokemon",
      encounterId: m.encounter_id,
      pokemonId: String(m.pokemon_id),
      name,
      icon: pokemonIcon(m.pokemon_id, m.form),
      form: String(m.form ?? 0),
      lat: String(m.latitude),
      lon: String(m.longitude),
      iv: iv != null ? String(iv) : "",
      cp: m.cp != null ? String(m.cp) : "",
      level: m.pokemon_level != null ? String(m.pokemon_level) : "",
      gender: m.gender != null ? String(m.gender) : "",
      disappearTime: String(m.disappear_time || ""),
      disappearTimeVerified: String(Boolean(m.disappear_time_verified)),
      pvp: JSON.stringify(pvp), // todas las ligas: la app filtra las que muestra
      channel: channelId, // para mostrarla en el mismo canal con la app abierta
    },
  };
}

function samplePokemon(device: Device): MatchablePokemon {
  const here = device.location!;
  const now = Math.floor(Date.now() / 1000);
  const { pokemonIds, pokemonForms } = device.filters;
  const [pokemonId, form] = pokemonIds?.length
    ? [pokemonIds[0]!, 0]
    : pokemonForms?.length
      ? (pokemonForms[0]!.split(":").map(Number) as [number, number])
      : [77, 2336];
  const dLat = 0.0016; // ~180 m al N y ~180 m al E
  const dLon = dLat / Math.max(Math.cos((here.lat * Math.PI) / 180), 1e-6);
  const message = {
    encounter_id: `test-${now}`,
    pokemon_id: pokemonId,
    form,
    latitude: here.lat + dLat,
    longitude: here.lon + dLon,
    disappear_time: now + 20 * 60,
    disappear_time_verified: true,
    individual_attack: 15,
    individual_defense: 15,
    individual_stamina: 15,
    cp: 1234,
    pokemon_level: 30,
    gender: 2,
  } as PokemonMessage;
  // Si tiene PvP activado, la prueba también muestra un rank
  const league = device.filters.pvpLeagues?.[0];
  const pvp: PvpRank[] = league
    ? [{ league, rank: 1, pokemonId, form, name: pokemonFullName(pokemonId, form), cp: 1498, level: 25.5, percentage: 100 }]
    : [];
  return { message, iv: 100, pvp };
}

/** Cruza cada Pokémon contra los dispositivos y manda las pushes que correspondan. */
export class Notifier {
  // dispositivo + encuentro: Golbat manda el mismo encounter varias veces (sin IV, con IV, cambios)
  private readonly notified = new ExpiringSet();
  sent = 0;

  constructor(
    private readonly devices: DeviceStore,
    private readonly sender: PushSender,
    private readonly mapImages: MapImages,
  ) {}

  onPokemon(pokemon: MatchablePokemon): void {
    const { disappear_time } = pokemon.message;
    if (disappear_time && disappear_time - Date.now() / 1000 < config.minSecondsLeft) return;

    const targets = [...this.devices.all()].filter((d) => matches(d, pokemon) && this.notified.firstTime(`${d._id}:${pokemon.message.encounter_id}`, disappear_time));
    if (!targets.length) return;
    void this.withMap(pokemon).then((imageUrl) => {
      for (const device of targets) void this.deliver(device, { ...buildPokemonPush(device, pokemon), imageUrl });
    });
  }

  /** URL de la imagen del mapa (una por encuentro, compartida), o undefined si no se pudo generar. */
  private async withMap({ message: m }: MatchablePokemon): Promise<string | undefined> {
    const url = await this.mapImages.urlFor({
      encounterId: m.encounter_id,
      lat: m.latitude,
      lon: m.longitude,
      spriteUrl: pokemonIcon(m.pokemon_id, m.form),
      expiresAt: m.disappear_time || undefined,
    });
    return url ?? undefined;
  }

  /**
   * Push de prueba igual a una real: un Pokémon inventado (100%, a ~250 m al NE, se va en 20 min).
   * Especie: la primera de los filtros del dispositivo (o su primera forma), o Ponyta de Galar. Requiere ubicación.
   */
  async sendTest(device: Device) {
    const sample = samplePokemon(device);
    return this.sender.send({ ...buildPokemonPush(device, sample), imageUrl: await this.withMap(sample) });
  }

  private async deliver(device: Device, message: PushMessage): Promise<void> {
    const result = await this.sender.send(message);
    if (result === "ok") this.sent++;
    if (result === "invalid-token") {
      console.warn(`Token de push inválido para ${device._id}: se borra`);
      await this.devices.clearPushToken(device._id, message.token);
    }
  }
}
