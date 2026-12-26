"use client";
import { useEffect, useState } from "react";

const VAPID_PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";

type State =
  | "loading"
  | "unsupported"
  | "ios-install" // iPhone: obavijesti rade samo iz aplikacije dodane na početni ekran
  | "denied"
  | "off"
  | "on";

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const normalized = (base64 + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(normalized);
  const output = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i);
  return output;
}

function isIos(): boolean {
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}

function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

async function postJson(url: string, body: unknown) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || "Greška na serveru");
  return json;
}

export default function PushToggle() {
  const [state, setState] = useState<State>("loading");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    (async () => {
      const supported =
        "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

      if (!supported) {
        setState(isIos() && !isStandalone() ? "ios-install" : "unsupported");
        return;
      }

      try {
        const registration = await navigator.serviceWorker.register("/sw.js");
        const subscription = await registration.pushManager.getSubscription();

        if (Notification.permission === "denied") setState("denied");
        else setState(subscription ? "on" : "off");

        /* Osvježi pretplatu na serveru (npr. ako je obrisana kao istekla). */
        if (subscription) {
          postJson("/api/push/subscribe", subscription.toJSON()).catch(() => {});
        }
      } catch (error) {
        console.error("Service worker greška:", error);
        setState("unsupported");
      }
    })();
  }, []);

  async function enable() {
    setBusy(true);
    setMessage("");
    try {
      if (!VAPID_PUBLIC_KEY) throw new Error("Nedostaje VAPID javni ključ.");

      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? "denied" : "off");
        return;
      }

      const registration = await navigator.serviceWorker.ready;
      const subscription =
        (await registration.pushManager.getSubscription()) ??
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
        }));

      await postJson("/api/push/subscribe", subscription.toJSON());
      setState("on");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    setMessage("");
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        await postJson("/api/push/unsubscribe", { endpoint: subscription.endpoint }).catch(() => {});
        await subscription.unsubscribe();
      }
      setState("off");
      setMessage("Obavijesti su isključene.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function sendTest() {
    setBusy(true);
    setMessage("");
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (!subscription) throw new Error("Obavijesti nisu uključene.");
      await postJson("/api/push/test", { endpoint: subscription.endpoint });
      setMessage("Probna obavijest poslana.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  if (state === "loading") return null;

  return (
    <div className="push-toggle">
      {state === "off" && (
        <button type="button" onClick={enable} disabled={busy}>
          🔔 Uključi obavijesti
        </button>
      )}

      {state === "on" && (
        <>
          <button type="button" className="button-secondary" onClick={disable} disabled={busy}>
            Isključi obavijesti
          </button>
          {/* Privremeno isključeno: slanje probne obavijesti
          <button type="button" className="push-secondary" onClick={sendTest} disabled={busy}>
            Probna
          </button>
          */}
          <span className="push-on">🔔 Obavijesti uključene</span>
        </>
      )}

      {state === "denied" && (
        <small>
          Obavijesti su blokirane. Dozvolite ih u postavkama preglednika za ovu stranicu.
        </small>
      )}

      {state === "ios-install" && (
        <small>
          Za obavijesti na iPhoneu: Dijeli → &quot;Dodaj na početni ekran&quot;, pa otvorite aplikaciju s ikone.
        </small>
      )}

      {state === "unsupported" && <small>Ovaj preglednik ne podržava obavijesti.</small>}

      {message && <small className="push-message">{message}</small>}
    </div>
  );
}
