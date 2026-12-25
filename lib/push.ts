import "server-only";
import { sendNotification, setVapidDetails, type PushSubscription } from "web-push";
import { supabase } from "@/lib/supabase";

export type PushPayload = {
  title: string;
  body: string;
  /* Oznaka: nova obavijest s istom oznakom zamjenjuje staru na telefonu */
  tag?: string;
  /* Kritično upozorenje ostaje na ekranu dok ga korisnik ne skloni */
  urgent?: boolean;
  url?: string;
};

let configured = false;

/* VAPID ključevi se čitaju tek pri prvom slanju (ne pri buildu). */
function ensureConfigured(): boolean {
  if (configured) return true;

  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT;

  if (!publicKey || !privateKey || !subject) {
    console.warn("Web Push: nedostaju VAPID varijable okruženja, obavijesti se ne šalju.");
    return false;
  }

  setVapidDetails(subject, publicKey, privateKey);
  configured = true;
  return true;
}

type SubscriptionRow = { id: number; endpoint: string; p256dh: string; auth: string };

function toPushSubscription(row: SubscriptionRow): PushSubscription {
  return { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } };
}

/*
 * Šalje obavijest jednoj pretplati. Vraća false ako je pretplata istekla
 * (404/410) i treba je obrisati.
 */
async function sendOne(row: SubscriptionRow, payload: PushPayload): Promise<boolean> {
  try {
    await sendNotification(toPushSubscription(row), JSON.stringify(payload), {
      TTL: 60 * 60 * 12, // ako je telefon offline, isporuči do 12 h kasnije
      urgency: payload.urgent ? "high" : "normal",
    });
    return true;
  } catch (error) {
    const statusCode = (error as { statusCode?: number })?.statusCode;
    if (statusCode === 404 || statusCode === 410) return false;
    console.error("Web Push greška:", statusCode, error);
    return true; // privremena greška, pretplatu zadržavamo
  }
}

/* Šalje obavijest svim pretplaćenim uređajima i briše istekle pretplate. */
export async function sendPushToAll(payload: PushPayload): Promise<{ sent: number; removed: number }> {
  if (!ensureConfigured()) return { sent: 0, removed: 0 };

  const { data, error } = await supabase
    .from("push_subscriptions")
    .select("id,endpoint,p256dh,auth");
  if (error) throw error;

  const rows = (data ?? []) as SubscriptionRow[];
  const results = await Promise.all(rows.map((row) => sendOne(row, payload)));

  const expiredIds = rows.filter((_, i) => !results[i]).map((row) => row.id);
  if (expiredIds.length) {
    await supabase.from("push_subscriptions").delete().in("id", expiredIds);
  }

  return { sent: rows.length - expiredIds.length, removed: expiredIds.length };
}

/* Šalje obavijest samo jednoj pretplati (za probnu obavijest). */
export async function sendPushToEndpoint(endpoint: string, payload: PushPayload): Promise<"sent" | "not_found" | "expired" | "not_configured"> {
  if (!ensureConfigured()) return "not_configured";

  const { data, error } = await supabase
    .from("push_subscriptions")
    .select("id,endpoint,p256dh,auth")
    .eq("endpoint", endpoint)
    .maybeSingle();
  if (error) throw error;
  if (!data) return "not_found";

  const ok = await sendOne(data as SubscriptionRow, payload);
  if (!ok) {
    await supabase.from("push_subscriptions").delete().eq("id", data.id);
    return "expired";
  }
  return "sent";
}
