import { MongoClient, type Collection, type Db } from "mongodb";
import {
  DEFAULT_FILTERS,
  type Device,
  type DeviceLocation,
  type Platform,
  type PokemonFilters,
} from "./types.js";

/**
 * Dispositivos persistidos en Mongo + copia en memoria.
 *
 * Cada Pokémon que llega se compara contra todos los dispositivos, así que el matching lee de
 * memoria y nunca de la base. Mongo es la fuente de verdad: cada escritura va primero a Mongo y
 * después actualiza el cache. Supone UNA sola instancia del servicio (con varias, el cache de
 * cada una quedaría desactualizado).
 */
export class DeviceStore {
  private readonly cache = new Map<string, Device>();
  private collection!: Collection<Device>;
  private client!: MongoClient;

  async connect(uri: string): Promise<void> {
    this.client = new MongoClient(uri, { serverSelectionTimeoutMS: 10_000 });
    await this.client.connect();
    this.collection = this.client.db().collection<Device>("devices");
    await this.collection.createIndex({ userId: 1 });
    for (const device of await this.collection.find().toArray()) this.cache.set(device._id, device);
  }

  /** La base conectada, para que otros módulos usen la misma conexión. */
  get db(): Db {
    return this.client.db();
  }

  async close(): Promise<void> {
    await this.client?.close();
  }

  /** Todos los dispositivos (para el matching). */
  all(): Iterable<Device> {
    return this.cache.values();
  }

  get size(): number {
    return this.cache.size;
  }

  /** Dispositivo de ese usuario, o undefined si no existe o es de otro usuario. */
  get(userId: string, id: string): Device | undefined {
    const device = this.cache.get(id);
    return device?.userId === userId ? device : undefined;
  }

  /**
   * Alta o actualización. Al crearlo arranca con los filtros por defecto; al actualizarlo
   * conserva filtros y ubicación. Devuelve undefined si el id ya pertenece a otro usuario.
   */
  async register(
    userId: string,
    id: string,
    platform: Platform,
    pushToken: string | null | undefined,
  ): Promise<Device | undefined> {
    const existing = this.cache.get(id);
    if (existing && existing.userId !== userId) return undefined;

    const now = new Date();
    const device: Device = existing
      ? {
          ...existing,
          platform,
          // undefined = no tocar el token; null = la app lo perdió/revocó
          push: pushToken === undefined ? existing.push : pushToken ? { provider: "fcm", token: pushToken } : null,
          updatedAt: now,
        }
      : {
          _id: id,
          userId,
          platform,
          push: pushToken ? { provider: "fcm", token: pushToken } : null,
          filters: { ...DEFAULT_FILTERS },
          location: null,
          createdAt: now,
          updatedAt: now,
        };

    await this.collection.replaceOne({ _id: id }, device, { upsert: true });
    this.cache.set(id, device);
    return device;
  }

  async setFilters(device: Device, filters: PokemonFilters): Promise<Device> {
    return this.update(device, { filters });
  }

  async setLocation(device: Device, location: DeviceLocation): Promise<Device> {
    return this.update(device, { location });
  }

  /** FCM avisó que el token ya no sirve (app desinstalada, token rotado...). */
  async clearPushToken(id: string, token: string): Promise<void> {
    const device = this.cache.get(id);
    if (device?.push?.token === token) await this.update(device, { push: null });
  }

  async remove(device: Device): Promise<void> {
    await this.collection.deleteOne({ _id: device._id });
    this.cache.delete(device._id);
  }

  private async update(device: Device, changes: Partial<Pick<Device, "filters" | "location" | "push">>) {
    const updated: Device = { ...device, ...changes, updatedAt: new Date() };
    await this.collection.updateOne(
      { _id: device._id },
      { $set: { ...changes, updatedAt: updated.updatedAt } },
    );
    this.cache.set(device._id, updated);
    return updated;
  }
}
