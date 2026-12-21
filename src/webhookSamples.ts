import type { Collection, Db } from "mongodb";

interface WebhookSample {
  /** Día en la zona horaria del servicio, "YYYY-MM-DD". */
  day: string;
  type: string;
  receivedAt: Date;
  /** El envelope tal cual llegó de Golbat ({ type, message }). */
  event: unknown;
}

/**
 * Guarda en Mongo (colección `webhook_samples`) los primeros N eventos de cada tipo por día, tal cual
 * llegan del webhook, para tener ejemplos reales del formato. Los contadores viven en memoria
 * (se cargan de Mongo al arrancar), así que en régimen no hay lecturas a la base por evento.
 */
export class WebhookSamples {
  private collection?: Collection<WebhookSample>;
  private day = "";
  private readonly counts = new Map<string, number>();

  constructor(
    private readonly perDay: number,
    private readonly timeZone: string,
  ) {}

  get enabled(): boolean {
    return this.perDay > 0;
  }

  async connect(db: Db): Promise<void> {
    if (!this.enabled) return;
    this.collection = db.collection<WebhookSample>("webhook_samples");
    await this.collection.createIndex({ day: 1, type: 1 });
    // TTL: Mongo borra solo las muestras de más de 10 días
    await this.collection.createIndex({ receivedAt: 1 }, { expireAfterSeconds: 10 * 24 * 60 * 60 });
    // Retomar los contadores de hoy (por si el servicio se reinicia en el medio del día)
    this.day = this.today();
    const rows = await this.collection
      .aggregate<{ _id: string; n: number }>([{ $match: { day: this.day } }, { $group: { _id: "$type", n: { $sum: 1 } } }])
      .toArray();
    for (const { _id, n } of rows) this.counts.set(_id, n);
  }

  /** Guarda el evento si todavía no se llegó al cupo de su tipo para hoy. No bloquea ni tira errores. */
  maybeSave(event: object): void {
    if (!this.collection) return;
    const day = this.today();
    if (day !== this.day) {
      this.day = day;
      this.counts.clear();
    }
    const type = String((event as { type?: unknown }).type ?? "unknown").slice(0, 50);
    const n = this.counts.get(type) ?? 0;
    if (n >= this.perDay) return;
    this.counts.set(type, n + 1); // se reserva antes del insert: los eventos del mismo lote no se pasan del cupo

    this.collection.insertOne({ day, type, receivedAt: new Date(), event }).catch((err) => {
      console.error("Error guardando muestra del webhook:", err instanceof Error ? err.message : err);
    });
  }

  private today(): string {
    return new Date().toLocaleDateString("en-CA", { timeZone: this.timeZone }); // en-CA = YYYY-MM-DD
  }
}
