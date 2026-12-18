import { config } from "./config.js";
import type { Device } from "./devices/types.js";
import type { DeviceStore } from "./devices/store.js";
import { ExpiringSet } from "./expiringSet.js";
import { direction, distanceMeters, inSquare } from "./geo.js";
import type { PokemonMessage } from "./golbat.js";
import { pokemonName } from "./pokemonNames.js";
import type { PushMessage, PushSender } from "./push/push.js";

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
}

/** ¿Este Pokémon le interesa a este dispositivo? (filtros + ubicación). No mira el dedupe. */
export function matches(device: Device, { message: m, iv }: MatchablePokemon, nowMs = Date.now()): boolean {
  const { filters, location } = device;
  if (!device.push || !filters.enabled || !location) return false;
  if (nowMs - location.updatedAt.getTime() > config.locationMaxAgeHours * 3_600_000) return false;

  if (iv == null ? filters.minIv > 0 : iv < filters.minIv) return false;
  if (filters.pokemonIds && !filters.pokemonIds.includes(m.pokemon_id)) return false;
  return inSquare(location, { lat: m.latitude, lon: m.longitude }, filters.boxKm);
}

export function buildPokemonPush(device: Device, { message: m, iv }: MatchablePokemon): PushMessage {
  const here = device.location!;
  const spot = { lat: m.latitude, lon: m.longitude };
  const meters = distanceMeters(here, spot);

  const title = [pokemonName(m.pokemon_id), iv != null ? `${iv}%` : null, m.cp != null ? `PC ${m.cp}` : null]
    .filter(Boolean)
    .join(" · ");

  let until = "";
  if (m.disappear_time) {
    const minutes = Math.max(0, Math.round((m.disappear_time - Date.now() / 1000) / 60));
    until = ` · se va ${fmtClock(m.disappear_time)}${m.disappear_time_verified ? "" : "~"} (${minutes} min)`;
  }
  const body = `${fmtDistance(meters)} al ${direction(here, spot)}${until}`;

  return {
    token: device.push!.token,
    title,
    body,
    tag: `pokemon:${m.encounter_id}`,
    ...(m.disappear_time && { expiresAt: m.disappear_time }),
    data: {
      type: "pokemon",
      encounterId: m.encounter_id,
      pokemonId: String(m.pokemon_id),
      name: pokemonName(m.pokemon_id),
      form: String(m.form ?? 0),
      lat: String(m.latitude),
      lon: String(m.longitude),
      iv: iv != null ? String(iv) : "",
      cp: m.cp != null ? String(m.cp) : "",
      level: m.pokemon_level != null ? String(m.pokemon_level) : "",
      disappearTime: String(m.disappear_time || ""),
      disappearTimeVerified: String(Boolean(m.disappear_time_verified)),
    },
  };
}

/** Cruza cada Pokémon contra los dispositivos y manda las pushes que correspondan. */
export class Notifier {
  // dispositivo + encuentro: Golbat manda el mismo encounter varias veces (sin IV, con IV, cambios)
  private readonly notified = new ExpiringSet();
  sent = 0;

  constructor(
    private readonly devices: DeviceStore,
    private readonly sender: PushSender,
  ) {}

  onPokemon(pokemon: MatchablePokemon): void {
    const { disappear_time } = pokemon.message;
    if (disappear_time && disappear_time - Date.now() / 1000 < config.minSecondsLeft) return;

    for (const device of this.devices.all()) {
      if (!matches(device, pokemon)) continue;
      if (!this.notified.firstTime(`${device._id}:${pokemon.message.encounter_id}`, disappear_time)) continue;
      void this.deliver(device, buildPokemonPush(device, pokemon));
    }
  }

  /** Push de prueba para verificar que el dispositivo recibe notificaciones. */
  async sendTest(device: Device) {
    return this.sender.send({
      token: device.push!.token,
      title: "Golbat: notificación de prueba",
      body: "Si ves esto, las notificaciones funcionan 🎉",
      data: { type: "test" },
    });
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
