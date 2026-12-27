
// ============================================================
// 1. app/api/history/route.ts
// ============================================================
// VAŽNO:
// .range(0, 50000) ne zaobilazi Supabase/PostgREST maksimalni broj
// redova po jednom odgovoru ako je server podešen na 1000.
// Zato podatke učitavamo stranicu po stranicu.

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

const measurementColumns = `
  id,
  device_eui,
  device_type,
  message_type,
  ts,
  fport,
  frame_counter,
  meter_total_l,
  water_added_l,
  meter_branch_flow_lpm,
  total_inflow_lpm,
  distance_m,
  water_level_m,
  valid_samples,
  battery_v,
  temperature_c,
  rssi,
  snr
`;

function getStartDate(range: string): Date | null {
  const now = new Date();

  if (range === "24h") {
    return new Date(now.getTime() - 24 * 60 * 60 * 1000);
  }

  if (range === "7d") {
    return new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  }

  if (range === "30d") {
    return new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  }

  return null;
}

// Početak današnjeg dana (ponoć) po lokalnom vremenu u Sarajevu.
function getLocalDayStart(now = new Date()): Date {
  const parts = (date: Date) => {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", {
        timeZone: "Europe/Sarajevo",
        hourCycle: "h23",
        year: "numeric",
        month: "numeric",
        day: "numeric",
        hour: "numeric",
      })
        .formatToParts(date)
        .map((part) => [part.type, Number(part.value)])
    );
    return p;
  };

  const today = parts(now);
  const utcMidnight = Date.UTC(today.year, today.month - 1, today.day);
  // U 00:00 UTC lokalni sat je jednak pomaku (1 zimi, 2 ljeti). Sat se
  // pomjera tek u 01:00 UTC, pa isti pomak važi i za lokalnu ponoć.
  const offsetHours = parts(new Date(utcMidnight)).hour;

  return new Date(utcMidnight - offsetHours * 60 * 60 * 1000);
}

async function loadMeasurements(range: string) {
  const pageSize = 1000;
  const startDate = getStartDate(range);
  const allRows: any[] = [];
  let from = 0;

  while (true) {
    let query = supabase
      .from("measurements")
      .select(measurementColumns)
      .order("ts", { ascending: true })
      .range(from, from + pageSize - 1);

    if (startDate) {
      query = query.gte("ts", startDate.toISOString());
    }

    const { data, error } = await query;

    if (error) {
      throw error;
    }

    const page = data ?? [];
    allRows.push(...page);

    if (page.length < pageSize) {
      break;
    }

    from += pageSize;
  }

  return allRows;
}

export async function GET(request: NextRequest) {
  try {
    const range = request.nextUrl.searchParams.get("range") ?? "24h";

    const measurements = await loadMeasurements(range);

    const [
      latestMeterResult,
      latestLevelResult,
      latestMeterBatteryResult,
      latestLevelBatteryResult,
    ] = await Promise.all([
      // Boot, shutdown i debug poruke nemaju stanje vodomjera.
      supabase
        .from("measurements")
        .select("*")
        .eq("device_type", "water_meter")
        .not("meter_total_l", "is", null)
        .order("ts", { ascending: false })
        .limit(1)
        .maybeSingle(),

      supabase
        .from("measurements")
        .select("*")
        .eq("device_type", "water_level")
        .order("ts", { ascending: false })
        .limit(1)
        .maybeSingle(),

      supabase
        .from("measurements")
        .select("*")
        .eq("device_type", "water_meter")
        .not("battery_v", "is", null)
        .order("ts", { ascending: false })
        .limit(1)
        .maybeSingle(),

      supabase
        .from("measurements")
        .select("*")
        .eq("device_type", "water_level")
        .not("battery_v", "is", null)
        .order("ts", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

    const latestErrors = [
      latestMeterResult.error,
      latestLevelResult.error,
      latestMeterBatteryResult.error,
      latestLevelBatteryResult.error,
    ].filter(Boolean);

    if (latestErrors.length > 0) {
      throw latestErrors[0];
    }

    // Očitanje od kojeg je oduzeto zadnje stanje (isti uslovi kao u uplink ruti).
    const latestMeter = latestMeterResult.data;
    let previousMeterTs: string | null = null;

    if (latestMeter && latestMeter.water_added_l !== null) {
      const { data: previousMeter, error: previousError } = await supabase
        .from("measurements")
        .select("ts")
        .eq("device_eui", latestMeter.device_eui)
        .eq("device_type", "water_meter")
        .not("meter_total_l", "is", null)
        .lt("ts", latestMeter.ts)
        .order("ts", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (previousError) {
        throw previousError;
      }

      previousMeterTs = previousMeter?.ts ?? null;
    }

    const todayStart = getLocalDayStart();

    const { data: todayRows, error: todayError } = await supabase
      .from("measurements")
      .select("water_added_l")
      .eq("device_type", "water_meter")
      .gte("ts", todayStart.toISOString());

    if (todayError) {
      throw todayError;
    }

    const todayAddedL = (todayRows ?? []).reduce(
      (sum, row) => sum + Number(row.water_added_l ?? 0),
      0
    );

    return NextResponse.json({
      measurements,
      latest: {
        meter: latestMeter ?? null,
        previousMeterTs,
        level: latestLevelResult.data ?? null,
        meterBattery: latestMeterBatteryResult.data ?? null,
        levelBattery: latestLevelBatteryResult.data ?? null,
      },
      summary: {
        today_added_l: todayAddedL,
      },
    });
  } catch (error) {
    console.error("History API error:", error);

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : error && typeof error === "object" && "message" in error
              ? String((error as { message: unknown }).message)
              : "Greška pri učitavanju mjerenja",
      },
      { status: 500 }
    );
  }
}