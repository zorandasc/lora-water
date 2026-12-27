#!/usr/bin/env node
/*
 * Šalje lažna (testna) očitanja senzora na /api/uplink, u istom formatu
 * kao Actility webhook. Služi za testiranje upozorenja i push obavijesti.
 *
 * NE KORISTITI na produkcijskoj bazi – očitanja se spremaju u measurements.
 *
 * Primjeri:
 *   node scripts/send-test-uplink.mjs --url https://v2-app.vercel.app --token TAJNA --level 0.8
 *   node scripts/send-test-uplink.mjs --url http://localhost:3000 --level 0.4 --repeat 2
 *   node scripts/send-test-uplink.mjs --url https://v2-app.vercel.app --token TAJNA --inflow 12
 *
 * Opcije:
 *   --url <adresa>          adresa aplikacije (bez /api/uplink)
 *   --token <token>         ACTILITY_WEBHOOK_TOKEN (ako je podešen na serveru)
 *   --level <m>             vodostaj u metrima (DL-MBX senzor)
 *   --inflow <L/min>        ukupni dotok u L/min (CM3020 vodomjer; šalju se 2 očitanja)
 *   --repeat <n>            koliko puta poslati očitanje vodostaja (default 1;
 *                           za upozorenje vodostaja trebaju 2 uzastopna)
 *   --sensor-height <m>     SENSOR_HEIGHT_M kao na serveru (default 2.35)
 *   --coefficient <k>       FLOW_COEFFICIENT kao na serveru (default 5.3)
 *   --level-eui <eui>       DevEUI senzora vodostaja (default 70B3D57BA0000A57)
 *   --meter-eui <eui>       DevEUI vodomjera (default 70B3D5B020038431)
 */

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
};

const baseUrl = opt("url");
const token = opt("token");
const level = opt("level");
const inflow = opt("inflow");
const repeat = Number(opt("repeat", "1"));
const sensorHeight = Number(opt("sensor-height", "2.35"));
const coefficient = Number(opt("coefficient", "5.3"));
const levelEui = opt("level-eui", "70B3D57BA0000A57");
const meterEui = opt("meter-eui", "70B3D5B020038431");

if (!baseUrl || (level === undefined && inflow === undefined)) {
  console.error("Upotreba: --url <adresa> [--token <token>] (--level <m> | --inflow <L/min>)");
  process.exit(1);
}

const hex = (n, bytes) => n.toString(16).padStart(bytes * 2, "0");
const u16be = (n) => hex(n & 0xffff, 2);
const u32le = (n) =>
  [0, 8, 16, 24].map((s) => hex((n >>> s) & 0xff, 1)).join("");

/* Isti oblik kao Actility "DevEUI_uplink" poruka. */
function uplinkBody({ devEui, fport, payloadHex, time }) {
  return {
    DevEUI_uplink: {
      Time: time.toISOString(),
      DevEUI: devEui,
      FPort: fport,
      FCntUp: Math.floor(Math.random() * 1_000_000),
      payload_hex: payloadHex,
      LrrRSSI: -95,
      LrrSNR: 7.5,
      _test: true,
    },
  };
}

async function send(body) {
  const url = new URL("/api/uplink", baseUrl);
  const headers = { "Content-Type": "application/json" };
  if (token) headers["x-webhook-token"] = token;

  const res = await fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  const u = body.DevEUI_uplink;
  console.log(`→ ${u.DevEUI} FPort ${u.FPort} @ ${u.Time}: HTTP ${res.status}`);
  console.log("  ", JSON.stringify(json.calculated ?? json.error ?? json));
  if (!res.ok) process.exitCode = 1;
}

/*
 * DL-MBX (Decentlab) payload:
 *   verzija 02 | device id (2 B) | flags 0003 (udaljenost + baterija)
 *   | udaljenost mm (2 B) | broj validnih uzoraka (2 B) | baterija mV (2 B)
 * Server računa: vodostaj = SENSOR_HEIGHT_M − udaljenost.
 */
async function sendLevel(levelM) {
  const distanceMm = Math.round((sensorHeight - levelM) * 1000);
  if (distanceMm <= 500) {
    console.warn("Upozorenje: udaljenost ≤ 0.5 m – server to može tumačiti kao pun bazen.");
  }
  const payloadHex = "02" + "0000" + "0003" + u16be(distanceMm) + u16be(10) + u16be(3000);

  for (let i = 0; i < repeat; i++) {
    await send(uplinkBody({ devEui: levelEui, fport: 1, payloadHex, time: new Date(Date.now() + i * 1000) }));
  }
}

/*
 * CM3020 vodomjer, FPort 14: stanje brojila u litrama (4 B, little-endian).
 * Dotok se računa iz razlike dva očitanja, pa šaljemo dva:
 * jedno prije 10 min i jedno sada, s razlikom koja daje traženi dotok.
 *   dotok = (razlika L / minute) × FLOW_COEFFICIENT
 * Između dva testa dotoka sačekajte bar 10 min, inače server može
 * upariti pogrešna dva očitanja i izračunati drugačiji dotok.
 */
async function sendInflow(inflowLpm) {
  const minutes = 10;
  const meterLpm = inflowLpm / coefficient;
  const start = 1_000_000 + Math.floor(Math.random() * 1_000_000);
  const end = start + Math.round(meterLpm * minutes);
  const now = Date.now();

  await send(uplinkBody({ devEui: meterEui, fport: 14, payloadHex: u32le(start), time: new Date(now - minutes * 60_000) }));
  await send(uplinkBody({ devEui: meterEui, fport: 14, payloadHex: u32le(end), time: new Date(now) }));
}

if (level !== undefined) await sendLevel(Number(level));
if (inflow !== undefined) await sendInflow(Number(inflow));
