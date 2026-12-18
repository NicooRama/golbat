#!/usr/bin/env node
/**
 * Deploy remoto de golbat-webhook (mismo esquema que kaizen-record-fitness).
 *
 * Se conecta por SSH a consus@192.168.1.38 y en el server:
 *   1. cd ~/Projects/golbat (o DEPLOY_PROJECT_DIR)
 *   2. git pull origin master
 *   3. npm run deploy:docker  (build de la imagen + up -d con .env.production)
 * Muestra la salida remota en vivo y termina con SUCCESS o ERROR según el exit code.
 *
 * Uso:
 *   npm run deploy:remote -- <password>
 *   SSH_PASSWORD=<password> npm run deploy:remote
 *
 * .cjs porque el package es "type": "module".
 */

const { Client } = require("ssh2");

const CONFIG = {
  host: process.env.DEPLOY_HOST || "192.168.1.38",
  port: 22,
  username: process.env.DEPLOY_USER || "consus",
  projectDir: process.env.DEPLOY_PROJECT_DIR || "~/Projects/golbat",
};

const password = process.env.SSH_PASSWORD || process.argv[2];
if (!password) {
  console.error("ERROR: falta la password.");
  console.error("Uso: npm run deploy:remote -- <password>");
  console.error("  o: SSH_PASSWORD=<password> npm run deploy:remote");
  process.exit(1);
}

// set -e + &&: si falla el pull no se deploya
const remoteCommand = ["set -e", `cd ${CONFIG.projectDir}`, "git pull origin master", "npm run deploy:docker"].join(" && ");

const conn = new Client();
conn
  .on("ready", () => {
    console.log(`Conectado a ${CONFIG.username}@${CONFIG.host}:${CONFIG.port}`);
    console.log(`Ejecutando: ${remoteCommand}`);
    console.log("-".repeat(60));

    // PTY para que docker/npm se comporten como en una terminal
    conn.exec(remoteCommand, { pty: true }, (err, stream) => {
      if (err) {
        console.error(`ERROR: no se pudo ejecutar el comando remoto: ${err.message}`);
        conn.end();
        process.exitCode = 1;
        return;
      }
      stream
        .on("close", (code, signal) => {
          conn.end();
          console.log("-".repeat(60));
          if (code === 0) {
            console.log(`SUCCESS: deploy completo en ${CONFIG.host}.`);
          } else {
            console.error(`ERROR: falló el deploy en ${CONFIG.host} (${signal != null ? `signal ${signal}` : `exit code ${code}`}).`);
            process.exitCode = code || 1;
          }
        })
        .on("data", (data) => process.stdout.write(data))
        .stderr.on("data", (data) => process.stderr.write(data));
    });
  })
  .on("error", (err) => {
    console.error(`ERROR: falló la conexión SSH: ${err.message}`);
    process.exitCode = 1;
  })
  .connect({ host: CONFIG.host, port: CONFIG.port, username: CONFIG.username, password, readyTimeout: 30000 });
