import { readFileSync } from "node:fs";
import { cert, initializeApp } from "firebase-admin/app";
import { getMessaging, type Messaging } from "firebase-admin/messaging";

export interface PushMessage {
  /** Firebase Installation ID (FID) del dispositivo: lo que la app registra como pushToken */
  token: string;
  title: string;
  body: string;
  /** Datos para la app (al tocar la notificación). FCM solo acepta strings. */
  data: Record<string, string>;
  /** Agrupa: una notificación nueva con el mismo tag reemplaza a la anterior */
  tag?: string;
  /** Unix s a partir del cual ya no tiene sentido entregarla */
  expiresAt?: number;
  /** Imagen pública (https) que se muestra en la notificación, ej. el mapa del Pokémon */
  imageUrl?: string;
  /** Canal de Android (cada uno con su sonido, que el usuario elige en los ajustes del sistema) */
  channelId: AndroidChannelId;
}

export type SendResult = "ok" | "invalid-token" | "error";

export interface PushSender {
  readonly mode: "fcm" | "dry-run";
  send(message: PushMessage): Promise<SendResult>;
}

/**
 * Canales de Android que crea la app, uno por tipo de encuentro. Si el canal no existe (app vieja),
 * FCM usa el canal por defecto del manifest de la app.
 */
export const ANDROID_CHANNELS = { iv: "spawns_iv", pvp: "spawns_pvp", size: "spawns_size" } as const;
export type AndroidChannelId = (typeof ANDROID_CHANNELS)[keyof typeof ANDROID_CHANNELS];

// Errores de FCM que significan "este token no sirve más": hay que dejar de usarlo
const INVALID_TOKEN_CODES = new Set([
  "messaging/installation-id-not-registered",
  "messaging/registration-token-not-registered",
  "messaging/invalid-registration-token",
  "messaging/invalid-argument",
]);

class FcmSender implements PushSender {
  readonly mode = "fcm";
  constructor(private readonly messaging: Messaging) {}

  async send(m: PushMessage): Promise<SendResult> {
    const ttlSeconds = m.expiresAt ? Math.max(0, Math.floor(m.expiresAt - Date.now() / 1000)) : undefined;
    try {
      await this.messaging.send({
        fid: m.token, // envío por FID (el envío por token de registro está deprecado)
        notification: { title: m.title, body: m.body, ...(m.imageUrl && { imageUrl: m.imageUrl }) },
        data: { ...m.data, ...(m.imageUrl && { image: m.imageUrl }) }, // la app la usa con la app abierta
        android: {
          priority: "high",
          ...(ttlSeconds != null && { ttl: ttlSeconds * 1000 }),
          notification: { channelId: m.channelId, ...(m.tag && { tag: m.tag }) },
        },
        apns: {
          headers: {
            "apns-priority": "10",
            ...(m.expiresAt && { "apns-expiration": String(Math.floor(m.expiresAt)) }),
            ...(m.tag && { "apns-collapse-id": m.tag.slice(0, 64) }),
          },
          payload: { aps: { sound: "default", ...(m.imageUrl && { "mutable-content": 1 }) } },
          ...(m.imageUrl && { fcmOptions: { imageUrl: m.imageUrl } }),
        },
      });
      return "ok";
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code && INVALID_TOKEN_CODES.has(code)) return "invalid-token";
      console.error("Error enviando push FCM:", code ?? (err instanceof Error ? err.message : err));
      return "error";
    }
  }
}

/** Sin credenciales de Firebase: muestra en consola lo que se mandaría. */
class DryRunSender implements PushSender {
  readonly mode = "dry-run";
  async send(m: PushMessage): Promise<SendResult> {
    console.log(`[push dry-run] ${m.token.slice(0, 12)}… | ${m.title} | ${m.body}${m.imageUrl ? ` | ${m.imageUrl}` : ""}`);
    return "ok";
  }
}

export function createPushSender(serviceAccountPath: string | null): PushSender {
  if (!serviceAccountPath) {
    console.warn("⚠ FIREBASE_SERVICE_ACCOUNT no definido: las pushes solo se muestran en consola (dry-run)");
    return new DryRunSender();
  }
  const serviceAccount = JSON.parse(readFileSync(serviceAccountPath, "utf8"));
  const app = initializeApp({ credential: cert(serviceAccount) });
  console.log(`Push por FCM (proyecto ${serviceAccount.project_id})`);
  return new FcmSender(getMessaging(app));
}
