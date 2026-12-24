import express from "express";
import { z } from "zod";
import type { ActiveSpawns } from "./activeSpawns.js";
import { apiKeyAuth } from "./devices/routes.js";
import { allPokemonForms, pokemonFullName, pokemonIcon, speciesMatcher } from "./pokemonForms.js";
import { allPokemonNames } from "./pokemonNames.js";
import type { PokeCollection } from "./pokeCollection.js";
import type { PvpLeague } from "./golbat.js";
import type { EncounterTypes, PokemonSize } from "./pvp.js";

/** Lado máximo de la zona consultable, en grados (~55 km): evita pedir "todo el mapa". */
const MAX_SPAN_DEG = 0.5;
const MAX_RESULTS = 1000;

const querySchema = z
  .object({
    minLat: z.coerce.number().min(-90).max(90),
    maxLat: z.coerce.number().min(-90).max(90),
    minLon: z.coerce.number().min(-180).max(180),
    maxLon: z.coerce.number().min(-180).max(180),
    /** IV mínimo; sin él (y con pvpLeagues) solo los de PvP */
    minIv: z.coerce.number().int().min(0).max(100).optional(),
    /** "great,ultra": también los top 3 de PvP en esas ligas */
    pvpLeagues: z
      .string()
      .regex(/^(great|ultra|little)(,(great|ultra|little))*$/)
      .transform((s) => s.split(",") as PvpLeague[])
      .optional(),
    /** "xxs,xxl": también los de esos tamaños */
    sizes: z
      .string()
      .regex(/^(xxs|xxl)(,(xxs|xxl))*$/)
      .transform((s) => s.split(",") as PokemonSize[])
      .optional(),
    /** "1,4,7" */
    pokemonIds: z
      .string()
      .regex(/^\d+(,\d+)*$/)
      .transform((s) => s.split(",").map(Number))
      .optional(),
    /** "744:2737,77:2336" */
    pokemonForms: z
      .string()
      .regex(/^\d+:\d+(,\d+:\d+)*$/)
      .transform((s) => s.split(","))
      .optional(),
  })
  .refine((q) => q.minLat <= q.maxLat && q.minLon <= q.maxLon, "min debe ser <= max")
  .refine((q) => q.maxLat - q.minLat <= MAX_SPAN_DEG && q.maxLon - q.minLon <= MAX_SPAN_DEG, `zona demasiado grande (máx ${MAX_SPAN_DEG}°)`);

/**
 * Para el mapa de la app (requiere API key):
 *   GET /pokemon?minLat&maxLat&minLon&maxLon[&minIv][&pvpLeagues=great,ultra][&sizes=xxs,xxl][&pokemonIds=1,4,7][&pokemonForms=744:2737]
 *       activos en la zona. Con minIv, pvpLeagues y/o sizes: los que cumplen alguno (IV alto, top 3 PvP o XXS/XXL); sin ninguno, todos.
 *       Cada uno trae `collection: [{ slot: "hundo"|"xxl"|"xxs", owned, total }]`: de su familia, cuántos tengo en poke-collection
 *   GET /pokemon-forms                                                    [{ id, form, name }] formas elegibles en el filtro
 *   GET /pokemon-names                                                    [{ id, name }]
 */
export function mapRouter(spawns: ActiveSpawns, apiKey: string | null, collection: PokeCollection) {
  const router = express.Router();
  router.use(["/pokemon", "/pokemon-names", "/pokemon-forms"], apiKeyAuth(apiKey));

  router.get("/pokemon", (req, res) => {
    const parsed = querySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: "Datos inválidos", issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
      return;
    }
    const { minIv, pvpLeagues, sizes, pokemonIds, pokemonForms, ...bounds } = parsed.data;
    const types: EncounterTypes | undefined =
      minIv != null || pvpLeagues || sizes ? { minIv: minIv ?? null, pvpLeagues: pvpLeagues ?? [], sizes: sizes ?? [] } : undefined;
    const list = spawns.query(bounds, { types, species: speciesMatcher(pokemonIds, pokemonForms) }, MAX_RESULTS);
    res.json({
      now: Math.floor(Date.now() / 1000),
      pokemon: list.map((s) => ({
        ...s,
        name: pokemonFullName(s.pokemonId, s.form),
        icon: pokemonIcon(s.pokemonId, s.form),
        pvp: s.pvp.map((p) => ({ ...p, name: pokemonFullName(p.pokemonId, p.form) })), // por si los nombres cargaron después
        collection: collection.statusFor(s.pokemonId, s.form, s.iv, s.size),
      })),
    });
  });

  router.get("/pokemon-names", (_req, res) => {
    res.set("Cache-Control", "private, max-age=86400").json(allPokemonNames());
  });

  router.get("/pokemon-forms", (_req, res) => {
    res.set("Cache-Control", "private, max-age=86400").json(allPokemonForms());
  });

  return router;
}
