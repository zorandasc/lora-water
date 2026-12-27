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
  RED_REMINDER_HOURS,
  QUIET_HOURS_START,
  QUIET_HOURS_END,
  ALERT_TIME_ZONE,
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

/* Tekst crvenog statusa (za podsjetnik kad je vrijednost u zoni histereze). */
function redText(kind: AlertKind): string {
  return kind === "water_level"
    ? "Upozorenje – Bazen prazan!"
    : "Upozorenje – premali dotok vode u bazen!";
}

type StateRow = {
  key: string;
  status: string;
  pending_status: string | null;
  pending_count: number;
  last_reading_ts: string | null;
  alert_since: string | null;
  last_notified_at: string | null;
};

/* Da li je trenutno tihi period (lokalno vrijeme), npr. 22:00–07:00. */
function isQuietHours(now: Date): boolean {
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      hourCycle: "h23",
      timeZone: ALERT_TIME_ZONE,
    }).format(now)
  );
  return QUIET_HOURS_START > QUIET_HOURS_END
    ? hour >= QUIET_HOURS_START || hour < QUIET_HOURS_END
    : hour >= QUIET_HOURS_START && hour < QUIET_HOURS_END;
}

/* Trajanje u čitljivom obliku, npr. "12 h" ili "1 dan 4 h". */
function formatDuration(ms: number): string {
  const totalHours = Math.max(0, Math.floor(ms / 3_600_000));
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  if (days === 0) return `${totalHours} h`;
  const dayWord = days === 1 ? "dan" : "dana";
  return hours ? `${days} ${dayWord} ${hours} h` : `${days} ${dayWord}`;
}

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
    .select("key,status,pending_status,pending_count,last_reading_ts,alert_since,last_notified_at")
    .eq("key", kind)
    .maybeSingle();
  if (error) throw error;

  const state: StateRow = data ?? {
    key: kind,
    status: "normal",
    pending_status: null,
    pending_count: 0,
    last_reading_ts: null,
    alert_since: null,
    last_notified_at: null,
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
  let isReminder = false;
  let alertSince = state.alert_since;
  let lastNotifiedAt = state.last_notified_at;
  const now = new Date();

  if (candidate !== state.status) {
    pendingStatus = candidate;
    pendingCount = state.pending_status === candidate ? state.pending_count + 1 : 1;

    if (pendingCount >= cfg.confirmReadings) {
      status = candidate;
      pendingStatus = null;
      pendingCount = 0;

      if (severityOf(kind, candidate) > 0) {
        /* Novo upozorenje: šalje se uvijek, i u tihim satima. */
        notifyWith = candidateInfo;
        alertSince = readingTs;
      } else {
        /* Povratak u normalu: bez obavijesti, brišemo podatke o upozorenju. */
        alertSince = null;
        lastNotifiedAt = null;
      }
    }
  } else if (currentSeverity === 2) {
    /*
     * Crveno stanje i dalje traje: podsjetnik svakih RED_REMINDER_HOURS,
     * ali ne u tihim satima (tada se šalje prvim očitanjem nakon njih).
     */
    const last = lastNotifiedAt ? new Date(lastNotifiedAt).getTime() : 0;
    const due = now.getTime() - last >= RED_REMINDER_HOURS * 3_600_000;
    if (due && !isQuietHours(now)) {
      /* Vrijednost može biti u zoni histereze (malo iznad praga), a stanje je i dalje crveno. */
      notifyWith =
        raw.severity === 2
          ? raw
          : { key: state.status, severity: 2, text: redText(kind), className: "" };
      isReminder = true;
    }
  }

  if (notifyWith) lastNotifiedAt = now.toISOString();

  const { error: upsertError } = await supabase.from("alert_state").upsert({
    key: kind,
    status,
    pending_status: pendingStatus,
    pending_count: pendingCount,
    last_value: value,
    last_reading_ts: readingTs,
    alert_since: alertSince,
    last_notified_at: lastNotifiedAt,
    updated_at: now.toISOString(),
  });
  if (upsertError) throw upsertError;

  if (notifyWith) {
    const critical = notifyWith.severity === 2;
    const duration = alertSince
      ? formatDuration(now.getTime() - new Date(alertSince).getTime())
      : null;

    await sendPushToAll({
      title: isReminder
        ? "⚠️ Podsjetnik – Nadzor vode"
        : critical
          ? "⚠️ Nadzor vode – KRITIČNO"
          : "Nadzor vode – Upozorenje",
      body: isReminder
        ? `${notifyWith.text}\nStanje traje ${duration ?? "duže vrijeme"}. ${cfg.format(value)}`
        : `${notifyWith.text}\n${cfg.format(value)}`,
      tag: kind,
      urgent: critical,
      url: "/",
    });
  }
}
