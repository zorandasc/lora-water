import "server-only";
import { supabase } from "@/lib/supabase";
import { sendPushToAll } from "@/lib/push";
import {
  getLevelStatus,
  getInflowStatus,
  LEVEL_HYSTERESIS_M,
  INFLOW_HYSTERESIS_LPM,
  LEVEL_CONFIRM_READINGS,
  INFLOW_CONFIRM_READINGS,
  type StatusInfo,
} from "@/lib/alerts";

export type AlertKind = "water_level" | "inflow";

const CONFIG: Record<
  AlertKind,
  {
    getStatus: (v: number | null) => StatusInfo | null;
    hysteresis: number;
    confirmReadings: number;
    format: (v: number) => string;
  }
> = {
  water_level: {
    getStatus: getLevelStatus,
    hysteresis: LEVEL_HYSTERESIS_M,
    confirmReadings: LEVEL_CONFIRM_READINGS,
    format: (v) => `Vodostaj: ${v.toFixed(3)} m`,
  },
  inflow: {
    getStatus: getInflowStatus,
    hysteresis: INFLOW_HYSTERESIS_LPM,
    confirmReadings: INFLOW_CONFIRM_READINGS,
    format: (v) => `Dotok: ${v.toFixed(2)} L/min`,
  },
};

/*
 * Status za obavijesti: svi "u redu" statusi (npr. pun / zadovoljavajući)
 * se svode na "normal", jer se na njih ne šalje obavijest.
 */
function alertKey(status: StatusInfo): string {
  return status.severity === 0 ? "normal" : status.key;
}

function severityOf(kind: AlertKind, key: string): number {
  if (kind === "water_level") return key === "empty" ? 2 : key === "low" ? 1 : 0;
  return key === "low" ? 2 : key === "reduced" ? 1 : 0;
}

type StateRow = {
  key: string;
  status: string;
  pending_status: string | null;
  pending_count: number;
  last_reading_ts: string | null;
};

/*
 * Obrađuje novo očitanje i šalje push obavijest ako je potvrđen prelaz
 * u narandžasti ili crveni status.
 *
 *  - Pogoršanje se prihvata odmah (uz potvrdu brojem očitanja).
 *  - Poboljšanje se prihvata tek kad je vrijednost za "histerezu" iznad praga.
 *  - Promjena statusa traži confirmReadings uzastopnih očitanja.
 *  - Starija ili ponovljena očitanja se ignorišu.
 */
export async function evaluateAlert(kind: AlertKind, value: number | null, readingTs: string): Promise<void> {
  const cfg = CONFIG[kind];
  const raw = cfg.getStatus(value);
  if (raw == null || value == null) return;

  const { data, error } = await supabase
    .from("alert_state")
    .select("key,status,pending_status,pending_count,last_reading_ts")
    .eq("key", kind)
    .maybeSingle();
  if (error) throw error;

  const state: StateRow = data ?? {
    key: kind,
    status: "normal",
    pending_status: null,
    pending_count: 0,
    last_reading_ts: null,
  };

  if (state.last_reading_ts && new Date(readingTs) <= new Date(state.last_reading_ts)) {
    return; // staro ili ponovljeno očitanje
  }

  const currentSeverity = severityOf(kind, state.status);

  /* Kandidat za novi status, uz histerezu kod poboljšanja. */
  let candidate = alertKey(raw);
  let candidateInfo: StatusInfo | null = raw;
  if (raw.severity < currentSeverity) {
    const withMargin = cfg.getStatus(value - cfg.hysteresis);
    if (withMargin && withMargin.severity < currentSeverity) {
      candidate = alertKey(withMargin);
      candidateInfo = withMargin;
    } else {
      candidate = state.status;
      candidateInfo = null;
    }
  }

  let status = state.status;
  let pendingStatus: string | null = null;
  let pendingCount = 0;
  let notifyWith: StatusInfo | null = null;

  if (candidate !== state.status) {
    pendingStatus = candidate;
    pendingCount = state.pending_status === candidate ? state.pending_count + 1 : 1;

    if (pendingCount >= cfg.confirmReadings) {
      status = candidate;
      pendingStatus = null;
      pendingCount = 0;
      if (severityOf(kind, candidate) > 0) notifyWith = candidateInfo;
    }
  }

  const { error: upsertError } = await supabase.from("alert_state").upsert({
    key: kind,
    status,
    pending_status: pendingStatus,
    pending_count: pendingCount,
    last_value: value,
    last_reading_ts: readingTs,
    updated_at: new Date().toISOString(),
  });
  if (upsertError) throw upsertError;

  if (notifyWith) {
    const critical = notifyWith.severity === 2;
    await sendPushToAll({
      title: critical ? "⚠️ Nadzor vode – KRITIČNO" : "Nadzor vode – Upozorenje",
      body: `${notifyWith.text}\n${cfg.format(value)}`,
      tag: kind,
      urgent: critical,
      url: "/",
    });
  }
}
