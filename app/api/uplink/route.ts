import { NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { DEVICES, FLOW_COEFFICIENT } from "@/lib/config";
import { decodeCM3020, decodeDLMBX, type Decoded } from "@/lib/decoders";
import { evaluateAlert } from "@/lib/alertEngine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type DeviceEui = keyof typeof DEVICES;
const num = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
const bool = (v: unknown) => (typeof v === "boolean" ? v : null);
const text = (v: unknown) => (typeof v === "string" ? v : null);
const normalize = (v: unknown) =>
  String(v ?? "")
    .trim()
    .replace(/[:-]/g, "")
    .toUpperCase();

// Supabase greške su obični objekti (ne Error), pa String() daje "[object Object]".
function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object") {
    const e = error as { message?: unknown; code?: unknown; hint?: unknown };
    const parts = [e.code, e.message, e.hint].filter(
      (p) => typeof p === "string" && p,
    );
    if (parts.length) return parts.join(" – ");
    return JSON.stringify(error);
  }
  return String(error);
}

async function handle(req: Request) {
  try {
    const configuredToken = process.env.ACTILITY_WEBHOOK_TOKEN;
    if (configuredToken) {
      const url = new URL(req.url);
      const supplied =
        req.headers.get("x-webhook-token") ?? url.searchParams.get("token");
      if (supplied !== configuredToken)
        return NextResponse.json(
          { success: false, error: "Neispravan webhook token" },
          { status: 401 },
        );
    }
    const body = await req.json();
    const uplink = body?.DevEUI_uplink ?? body;
    const deviceEui = normalize(
      uplink?.DevEUI ?? uplink?.deviceId ?? uplink?.deveui,
    );
    const fport = num(uplink?.FPort ?? uplink?.fPort);
    const frameCounter = num(uplink?.FCntUp);
    const payload = text(uplink?.payload_hex ?? uplink?.payloadHex);
    const timestamp =
      text(uplink?.Time) && !Number.isNaN(Date.parse(uplink.Time))
        ? new Date(uplink.Time).toISOString()
        : new Date().toISOString();
    const rssi = num(uplink?.LrrRSSI),
      snr = num(uplink?.LrrSNR);
    if (!deviceEui || !(deviceEui in DEVICES))
      return NextResponse.json(
        { success: false, error: `Nepoznat DevEUI: ${deviceEui || "prazan"}` },
        { status: 422 },
      );
    if (fport === null || !payload)
      return NextResponse.json(
        { success: false, error: "Nedostaje FPort ili payload_hex" },
        { status: 400 },
      );
    const device = DEVICES[deviceEui as DeviceEui];
    const decoded: Decoded =
      device.decoder === "decentlab_mbx"
        ? decodeDLMBX(payload)
        : decodeCM3020(payload, fport);
    const meterTotalL = num(decoded.meter_total_l);
    let waterAddedL: number | null = null,
      meterBranchFlowLpm: number | null = null,
      totalInflowLpm: number | null = null;
    if (device.type === "water_meter" && meterTotalL !== null) {
      const { data: previous, error } = await supabase
        .from("measurements")
        .select("ts,meter_total_l")
        .eq("device_eui", deviceEui)
        .eq("device_type", "water_meter")
        .not("meter_total_l", "is", null)
        .lt("ts", timestamp)
        .order("ts", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      if (previous && typeof previous.meter_total_l === "number") {
        const minutes =
          (new Date(timestamp).getTime() - new Date(previous.ts).getTime()) /
          60000;
        const diff = meterTotalL - previous.meter_total_l;
        if (minutes > 0 && diff >= 0) {
          waterAddedL = diff;
          meterBranchFlowLpm = diff / minutes;
          totalInflowLpm = meterBranchFlowLpm * FLOW_COEFFICIENT;
        }
      }
    }
    const row = {
      device_eui: deviceEui,
      device_type: device.type,
      message_type: text(decoded.message_type) ?? "report",
      ts: timestamp,
      fport,
      frame_counter: frameCounter,
      raw_payload: JSON.stringify(body),
      raw_payload_hex: payload,
      meter_total_l: meterTotalL,
      water_added_l: waterAddedL,
      meter_branch_flow_lpm: meterBranchFlowLpm,
      total_inflow_lpm: totalInflowLpm,
      distance_m: num(decoded.distance_m),
      water_level_m: num(decoded.water_level_m),
      valid_samples: num(decoded.valid_samples),
      battery_v: num(decoded.battery_v),
      temperature_c: num(decoded.temperature_c),
      temperature_detection_enabled: bool(
        decoded.temperature_detection_enabled,
      ),
      temperature_alert: bool(decoded.temperature_alert),
      user_triggered: bool(decoded.user_triggered),
      is_alert: bool(decoded.is_alert),
      boot_reason: text(decoded.boot_reason),
      shutdown_reason: text(decoded.shutdown_reason),
      status_json: decoded,
      rssi,
      snr,
    };
    const { data, error } = await supabase
      .from("measurements")
      .upsert(row, {
        onConflict: "device_eui,ts,frame_counter",
        ignoreDuplicates: true,
      })
      .select("id")
      .maybeSingle();
    if (error) throw error;

    /*
     * Provjera pragova i push obavijesti (samo za nova očitanja).
     * Greška ovdje ne smije oboriti prijem podataka.
     */
    if (data) {
      try {
        if (device.type === "water_level") {
          await evaluateAlert("water_level", row.water_level_m, timestamp);
        } else if (device.type === "water_meter") {
          await evaluateAlert("inflow", totalInflowLpm, timestamp);
        }
      } catch (alertError) {
        console.error("Greška pri provjeri upozorenja:", alertError);
      }
    }

    return NextResponse.json({
      success: true,
      duplicate: !data,
      device_eui: deviceEui,
      device_type: device.type,
      decoded,
      calculated: {
        water_added_l: waterAddedL,
        meter_branch_flow_lpm: meterBranchFlowLpm,
        total_inflow_lpm: totalInflowLpm,
      },
    });
  } catch (error) {
    console.error(error);
    return NextResponse.json(
      {
        success: false,
        error: errorMessage(error),
      },
      { status: 400 },
    );
  }
}
export async function POST(req: Request) {
  return handle(req);
}
export async function PUT(req: Request) {
  return handle(req);
}
