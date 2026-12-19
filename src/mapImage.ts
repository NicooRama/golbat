import { randomUUID } from "node:crypto";
import sharp, { type OverlayOptions } from "sharp";

/**
 * Imagen del mapa para las pushes: tiles de OpenStreetMap centrados en el Pokémon, con su sprite
 * encima. Se genera una vez por encuentro (la comparten todos los dispositivos), se guarda en
 * memoria hasta que despawnea y se sirve en {PUBLIC_URL}/push-map/<uuid>.jpg (sin API key: FCM /
 * Android la bajan sin headers; el uuid aleatorio hace que no se pueda adivinar).
 */

const WIDTH = 720;
const HEIGHT = 360; // 2:1, lo que muestra Android expandida
const ZOOM = 16;
const TILE = 256;
const SPRITE = 96;
const RENDER_TIMEOUT_MS = 5_000;
const TILE_URL = (z: number, x: number, y: number) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;

/** Caché de tiles y sprites (la política de OSM pide no bajar la misma tile una y otra vez). */
class Lru<V> {
  private readonly map = new Map<string, V>();
  constructor(private readonly max: number) {}
  get(key: string): V | undefined {
    const v = this.map.get(key);
    if (v !== undefined) {
      this.map.delete(key);
      this.map.set(key, v);
    }
    return v;
  }
  set(key: string, value: V): void {
    this.map.delete(key);
    this.map.set(key, value);
    if (this.map.size > this.max) this.map.delete(this.map.keys().next().value!);
  }
}

const tiles = new Lru<Buffer>(1500);
const sprites = new Lru<Buffer>(300);

export class MapImages {
  /** uuid -> imagen */
  private readonly images = new Map<string, { jpg: Buffer; expiresAt: number }>();
  /** encounterId -> uuid (o la promesa mientras se genera, para no generarla dos veces) */
  private readonly byEncounter = new Map<string, Promise<string | null>>();
  private readonly userAgent: string;

  constructor(private readonly publicUrl: string | null) {
    this.userAgent = `golbat-webhook/1.0${publicUrl ? ` (+${publicUrl})` : ""}`;
    setInterval(() => this.purge(), 60_000).unref();
  }

  get enabled(): boolean {
    return this.publicUrl != null;
  }

  /** URL pública de la imagen de este encuentro, o null si no hay PUBLIC_URL o falló (la push sale sin imagen). */
  async urlFor(p: { encounterId: string; lat: number; lon: number; spriteUrl: string; expiresAt?: number }): Promise<string | null> {
    if (!this.publicUrl) return null;
    let pending = this.byEncounter.get(p.encounterId);
    if (!pending) {
      pending = this.render(p).then(
        (jpg) => {
          const id = randomUUID();
          this.images.set(id, { jpg, expiresAt: p.expiresAt ?? Date.now() / 1000 + 30 * 60 });
          return id;
        },
        (err) => {
          console.warn(`No se pudo generar el mapa de ${p.encounterId}:`, err instanceof Error ? err.message : err);
          this.byEncounter.delete(p.encounterId); // reintentar con el próximo aviso
          return null;
        },
      );
      this.byEncounter.set(p.encounterId, pending);
    }
    const id = await pending;
    return id ? `${this.publicUrl}/push-map/${id}.jpg` : null;
  }

  /** Para la ruta pública. */
  get(id: string): Buffer | undefined {
    return this.images.get(id)?.jpg;
  }

  private async render(p: { lat: number; lon: number; spriteUrl: string }): Promise<Buffer> {
    const timeout = AbortSignal.timeout(RENDER_TIMEOUT_MS);
    const [cx, cy] = worldPixel(p.lat, p.lon, ZOOM);
    const left = Math.round(cx - WIDTH / 2);
    const top = Math.round(cy - HEIGHT / 2);
    const tx0 = Math.floor(left / TILE);
    const ty0 = Math.floor(top / TILE);
    const tx1 = Math.floor((left + WIDTH - 1) / TILE);
    const ty1 = Math.floor((top + HEIGHT - 1) / TILE);
    const n = 2 ** ZOOM;

    const tileJobs: Promise<OverlayOptions>[] = [];
    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        const x = ((tx % n) + n) % n; // la longitud da la vuelta
        tileJobs.push(
          this.fetchCached(tiles, TILE_URL(ZOOM, x, ty), timeout).then((input) => ({
            input,
            left: (tx - tx0) * TILE,
            top: (ty - ty0) * TILE,
          })),
        );
      }
    }
    const [tileLayers, spriteRaw] = await Promise.all([
      Promise.all(tileJobs),
      this.fetchCached(sprites, p.spriteUrl, timeout).catch(() => null), // sin sprite: solo el punto
    ]);

    const base = await sharp({
      create: { width: (tx1 - tx0 + 1) * TILE, height: (ty1 - ty0 + 1) * TILE, channels: 3, background: "#e8e4dc" },
    })
      .composite(tileLayers)
      .png()
      .toBuffer();

    const overlays: OverlayOptions[] = [
      { input: Buffer.from(markerSvg()), left: WIDTH / 2 - 60, top: HEIGHT / 2 - 60 },
      { input: Buffer.from(attributionSvg()), gravity: "southeast" },
    ];
    if (spriteRaw) {
      const sprite = await sharp(spriteRaw).resize(SPRITE, SPRITE, { fit: "contain", background: "#0000" }).png().toBuffer();
      overlays.push({ input: sprite, left: WIDTH / 2 - SPRITE / 2, top: HEIGHT / 2 - SPRITE + 14 });
    }

    return sharp(base)
      .extract({ left: left - tx0 * TILE, top: top - ty0 * TILE, width: WIDTH, height: HEIGHT })
      .composite(overlays)
      .jpeg({ quality: 82 })
      .toBuffer();
  }

  private async fetchCached(cache: Lru<Buffer>, url: string, signal: AbortSignal): Promise<Buffer> {
    const hit = cache.get(url);
    if (hit) return hit;
    const res = await fetch(url, { signal, headers: { "User-Agent": this.userAgent } });
    if (!res.ok) throw new Error(`HTTP ${res.status} (${url})`);
    const buf = Buffer.from(await res.arrayBuffer());
    cache.set(url, buf);
    return buf;
  }

  private purge(): void {
    const now = Date.now() / 1000;
    for (const [id, img] of this.images) if (img.expiresAt <= now) this.images.delete(id);
    if (this.byEncounter.size > 5_000) this.byEncounter.clear(); // las imágenes vencidas ya no se sirven igual
  }
}

/** Píxel global Web Mercator (el mismo esquema que las tiles de OSM). */
function worldPixel(lat: number, lon: number, zoom: number): [number, number] {
  const scale = TILE * 2 ** zoom;
  const sin = Math.min(Math.max(Math.sin((lat * Math.PI) / 180), -0.9999), 0.9999);
  return [((lon + 180) / 360) * scale, (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale];
}

/** Sombra y punto exacto bajo el sprite (lienzo de 120x120 centrado en el Pokémon). */
const markerSvg = () => `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120">
  <ellipse cx="60" cy="66" rx="30" ry="9" fill="#000" fill-opacity="0.25"/>
  <circle cx="60" cy="60" r="7" fill="#e53935" stroke="#fff" stroke-width="3"/>
</svg>`;

const attributionSvg = () => `<svg xmlns="http://www.w3.org/2000/svg" width="150" height="20">
  <rect width="150" height="20" fill="#fff" fill-opacity="0.75"/>
  <text x="145" y="14" font-family="DejaVu Sans, Arial, sans-serif" font-size="12" fill="#333" text-anchor="end">© OpenStreetMap</text>
</svg>`;
