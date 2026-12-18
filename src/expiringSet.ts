/** Conjunto de claves que se olvidan solas al vencer. Para deduplicar eventos de Golbat. */
export class ExpiringSet {
  private readonly entries = new Map<string, number>(); // clave -> unix s de vencimiento

  constructor(private readonly maxSize = 200_000) {
    // Limpia vencidas cada minuto para que el Map no crezca sin límite
    setInterval(() => {
      const now = Date.now() / 1000;
      for (const [key, until] of this.entries) if (until < now) this.entries.delete(key);
    }, 60_000).unref();
  }

  /**
   * true la primera vez que se ve `key`; la recuerda hasta `until` (+5 min de margen).
   * Golbat manda 0 cuando no conoce la hora: en ese caso se recuerda 1 h.
   */
  firstTime(key: string, until: number): boolean {
    if (this.entries.has(key)) return false;
    if (this.entries.size >= this.maxSize) this.entries.delete(this.entries.keys().next().value!); // la más vieja
    this.entries.set(key, (until || Date.now() / 1000 + 3600) + 300);
    return true;
  }

  get size(): number {
    return this.entries.size;
  }
}
