import { z } from "zod";

/**
 * Un dispositivo = una instalación de la app. El id lo genera la app (UUID guardado localmente),
 * así re-registrarse es idempotente. `userId` sale de la autenticación: hoy una sola API key
 * ("owner"), mañana el `sub` de Auth0 sin cambiar el modelo.
 */
export interface Device {
  _id: string;
  userId: string;
  platform: Platform;
  /** null si la app todavía no tiene token o FCM lo invalidó */
  push: { provider: "fcm"; token: string } | null;
  filters: PokemonFilters;
  location: DeviceLocation | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface DeviceLocation {
  lat: number;
  lon: number;
  /** Precisión en metros que reporta el GPS */
  accuracy: number | null;
  updatedAt: Date;
}

export const platformSchema = z.enum(["android", "ios"]);
export type Platform = z.infer<typeof platformSchema>;

export const pokemonFiltersSchema = z.object({
  /** Apagar todas las notificaciones sin borrar el dispositivo */
  enabled: z.boolean(),
  /** Avisar por IV alto (según `minIv`). Falta = true (dispositivos viejos) */
  ivEnabled: z.boolean().optional(),
  /** IV mínimo 0–100. Con 0 también avisa los que todavía no tienen IV. */
  minIv: z.number().int().min(0).max(100),
  /** Avisar también los que son top 3 de PvP en estas ligas (aunque no cumplan el IV). Falta/vacío = no */
  pvpLeagues: z.array(z.enum(["great", "ultra", "little"])).max(3).nullable().optional(),
  /** Tamaño del área centrada en la ubicación del dispositivo, en km: lado del cuadrado o diámetro del círculo */
  boxKm: z.number().min(0.1).max(50),
  /** Forma del área. Los dispositivos viejos no lo tienen: falta = "square" */
  areaShape: z.enum(["square", "circle"]).optional(),
  /** Solo estas especies (n° de Pokédex). null = todas */
  pokemonIds: z.array(z.number().int().min(1).max(2000)).max(2000).nullable(),
  /** Además de `pokemonIds`: formas puntuales, "especie:forma" (ej. "744:2737" = Rockruff Crepúsculo). null = ninguna */
  pokemonForms: z.array(z.string().regex(/^\d+:\d+$/)).max(2000).nullable().optional(),
});
export type PokemonFilters = z.infer<typeof pokemonFiltersSchema>;

export const DEFAULT_FILTERS: PokemonFilters = {
  enabled: true,
  ivEnabled: true,
  minIv: 100,
  pvpLeagues: [],
  boxKm: 2,
  areaShape: "square",
  pokemonIds: null,
  pokemonForms: null,
};

export const deviceIdSchema = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, "deviceId inválido");

export const registerDeviceSchema = z.object({
  platform: platformSchema,
  /** Token de FCM. Puede faltar si el usuario todavía no dio permiso de notificaciones. */
  pushToken: z.string().min(1).max(4096).nullable().optional(),
});

export const locationSchema = z.object({
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  accuracy: z.number().min(0).nullable().optional(),
});
