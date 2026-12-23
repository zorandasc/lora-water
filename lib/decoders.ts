import { MAX_WATER_LEVEL_M, SENSOR_HEIGHT_M } from "./config";
export type Decoded = Record<string, string | number | boolean | null>;

const bytes = (hex: string) => {
  const h = (hex || "").replace(/\s+/g, "").toLowerCase();
  if (!/^[0-9a-f]*$/.test(h) || h.length % 2) throw new Error("Neispravan HEX payload");
  return Uint8Array.from(h.match(/../g)?.map((x) => parseInt(x, 16)) || []);
};
const u16be = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1];
const u32le = (b: Uint8Array, i: number) => (b[i] + b[i + 1] * 256 + b[i + 2] * 65536 + b[i + 3] * 16777216) >>> 0;
const i8 = (n: number) => (n > 127 ? n - 256 : n);

export function decodeCM3020(hex: string, fport: number): Decoded {
  const b = bytes(hex);
  if (fport === 14) {
    if (b.length !== 4) throw new Error("CM3020 fPort 14 zahtijeva tačno 4 bajta");
    return { message_type: "usage", meter_total_l: u32le(b, 0) };
  }
  if (fport === 24) {
    if (b.length < 9) throw new Error("CM3020 fPort 24 zahtijeva najmanje 9 bajtova");
    return {
      message_type: "status", meter_total_l: u32le(b, 0), battery_v: (b[4] * 16) / 1000,
      temperature_c: i8(b[5]), temperature_detection_enabled: Boolean(b[7] & 0x04),
      temperature_alert: Boolean(b[8] & 0x04), user_triggered: Boolean(b[8] & 0x40), is_alert: Boolean(b[8] & 0x80)
    };
  }
  if (fport === 99) {
    if (b.length < 2) throw new Error("CM3020 fPort 99 poruka je prekratka");
    if (b[0] === 0) return { message_type: "boot", boot_reason: b[8] === 0x10 ? "calibration_timeout" : "unknown" };
    if (b[0] === 1) return { message_type: "shutdown", shutdown_reason: b[1] === 0x31 ? "shutdown_by_user_magnet" : b[1] === 0x10 ? "calibration_timeout" : "unknown" };
    return { message_type: "debug" };
  }
  throw new Error(`CM3020 nepodržan fPort ${fport}`);
}

export function decodeDLMBX(hex: string): Decoded {
  const b = bytes(hex);
  if (b.length < 5) throw new Error("DL-MBX poruka mora imati najmanje 5 bajtova");
  const version = b[0], payload_device_id = u16be(b, 1), flags = u16be(b, 3);
  if (version !== 2) throw new Error(`Nepodržana DL-MBX verzija ${version}`);
  let i = 5;
  const out: Decoded = { message_type: "report", protocol_version: version, payload_device_id, flags };
  if (flags & 1) {
    if (b.length < i + 4) throw new Error("Nepotpuni DL-MBX distance blok");
    const mm = u16be(b, i), valid = u16be(b, i + 2); i += 4;
    const distanceM = mm / 1000;
    out.distance_m = distanceM; out.valid_samples = valid;
    if (valid === 0 && distanceM <= 0.5) {
      out.water_level_m = MAX_WATER_LEVEL_M; out.tank_fill_percent = 100; out.tank_full = true;
      out.measurement_status = "full_below_minimum_distance";
    } else if (valid > 0) {
      const level = Math.max(0, Math.min(MAX_WATER_LEVEL_M, SENSOR_HEIGHT_M - distanceM));
      out.water_level_m = level; out.tank_fill_percent = MAX_WATER_LEVEL_M > 0 ? Math.max(0, Math.min(100, level / MAX_WATER_LEVEL_M * 100)) : null;
      out.tank_full = level >= MAX_WATER_LEVEL_M; out.measurement_status = "valid";
    } else {
      out.water_level_m = null; out.tank_fill_percent = null; out.tank_full = false; out.measurement_status = "invalid";
    }
  }
  if (flags & 2) {
    if (b.length < i + 2) throw new Error("Nepotpuni DL-MBX battery blok");
    out.battery_v = u16be(b, i) / 1000;
  }
  return out;
}