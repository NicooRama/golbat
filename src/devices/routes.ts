import express, { type NextFunction, type Request, type Response } from "express";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { Notifier } from "../notifier.js";
import type { DeviceStore } from "./store.js";
import {
  deviceIdSchema,
  locationSchema,
  pokemonFiltersSchema,
  registerDeviceSchema,
  type Device,
} from "./types.js";

/**
 * API para la app mobile, bajo {BASE_PATH}/devices:
 *
 *   PUT    /devices/:id           { platform, pushToken? }   alta / actualización (idempotente)
 *   GET    /devices/:id                                      dispositivo con filtros y ubicación
 *   PATCH  /devices/:id/filters   { minIv?, boxKm?, pvpBoxKm?, sizes?, ... } cambia filtros (merge)
 *   PUT    /devices/:id/location  { lat, lon, accuracy? }    actualiza la ubicación
 *   POST   /devices/:id/test                                 push de prueba igual a una real (Pokémon inventado cerca)
 *   DELETE /devices/:id                                      baja
 *
 * Auth: header `X-Api-Key: <API_KEY>` o `Authorization: Bearer <API_KEY>`.
 */

export type Authed = Request & { userId?: string };

/**
 * Hoy: una API key = un usuario ("owner"). Para varios usuarios se reemplaza este middleware
 * por uno de Auth0 que ponga `req.userId = sub`; el resto no cambia.
 */
export function apiKeyAuth(apiKey: string | null) {
  const expected = apiKey ? Buffer.from(apiKey) : null;
  return (req: Authed, res: Response, next: NextFunction) => {
    if (!expected) {
      res.status(503).json({ error: "API_KEY no configurada en el servidor" });
      return;
    }
    const header = req.get("x-api-key") ?? req.get("authorization")?.replace(/^Bearer\s+/i, "");
    const given = Buffer.from(header ?? "");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      res.status(401).json({ error: "API key inválida" });
      return;
    }
    req.userId = "owner";
    next();
  };
}

const publicDevice = ({ _id, userId: _userId, push, ...rest }: Device) => ({
  id: _id,
  ...rest,
  hasPushToken: push != null,
});

function parse<T>(schema: z.ZodType<T>, value: unknown, res: Response): T | undefined {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  res.status(400).json({ error: "Datos inválidos", issues: result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
  return undefined;
}

export function devicesRouter(store: DeviceStore, notifier: Notifier, apiKey: string | null) {
  const router = express.Router();
  router.use(apiKeyAuth(apiKey), express.json({ limit: "100kb" }));

  /** Busca el dispositivo del usuario o responde 404. */
  const load = (req: Authed, res: Response): Device | undefined => {
    const id = parse(deviceIdSchema, req.params.id, res);
    if (!id) return undefined;
    const device = store.get(req.userId!, id);
    if (!device) res.status(404).json({ error: "Dispositivo no encontrado" });
    return device;
  };

  router.put("/:id", async (req: Authed, res) => {
    const id = parse(deviceIdSchema, req.params.id, res);
    const body = id && parse(registerDeviceSchema, req.body, res);
    if (!id || !body) return;
    const device = await store.register(req.userId!, id, body.platform, body.pushToken);
    if (!device) {
      res.status(409).json({ error: "Ese deviceId pertenece a otro usuario" });
      return;
    }
    res.json(publicDevice(device));
  });

  router.get("/:id", (req: Authed, res) => {
    const device = load(req, res);
    if (device) res.json(publicDevice(device));
  });

  router.patch("/:id/filters", async (req: Authed, res) => {
    const device = load(req, res);
    const changes = device && parse(pokemonFiltersSchema.partial().strict(), req.body, res);
    if (!device || !changes) return;
    const updated = await store.setFilters(device, { ...device.filters, ...changes });
    res.json(publicDevice(updated));
  });

  router.put("/:id/location", async (req: Authed, res) => {
    const device = load(req, res);
    const body = device && parse(locationSchema, req.body, res);
    if (!device || !body) return;
    const updated = await store.setLocation(device, { ...body, accuracy: body.accuracy ?? null, updatedAt: new Date() });
    res.json(publicDevice(updated));
  });

  router.post("/:id/test", async (req: Authed, res) => {
    const device = load(req, res);
    if (!device) return;
    if (!device.push) {
      res.status(409).json({ error: "El dispositivo no tiene push token" });
      return;
    }
    if (!device.location) {
      res.status(409).json({ error: "El servidor todavía no recibió tu ubicación" });
      return;
    }
    const result = await notifier.sendTest(device);
    if (result === "invalid-token") await store.clearPushToken(device._id, device.push.token);
    res.status(result === "ok" ? 200 : 502).json({ result });
  });

  router.delete("/:id", async (req: Authed, res) => {
    const device = load(req, res);
    if (!device) return;
    await store.remove(device);
    res.sendStatus(204);
  });

  return router;
}
