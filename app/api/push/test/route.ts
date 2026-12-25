import { NextResponse } from "next/server";
import { sendPushToEndpoint } from "@/lib/push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/*
 * Šalje probnu obavijest samo uređaju koji je traži
 * (ne svima), da korisnik provjeri da obavijesti rade.
 */
export async function POST(req: Request) {
  try {
    const body = await req.json();
    const endpoint = body?.endpoint;
    if (typeof endpoint !== "string" || !endpoint) {
      return NextResponse.json({ success: false, error: "Nedostaje endpoint" }, { status: 400 });
    }

    const result = await sendPushToEndpoint(endpoint, {
      title: "Nadzor vode – probna obavijest",
      body: "Obavijesti rade. Dobit ćete upozorenje kad vodostaj ili dotok padnu ispod granice.",
      tag: "test",
      url: "/",
    });

    if (result !== "sent") {
      const messages = {
        not_found: "Pretplata nije pronađena – isključite i ponovo uključite obavijesti.",
        expired: "Pretplata je istekla – ponovo uključite obavijesti.",
        not_configured: "Server nema podešene VAPID ključeve.",
      } as const;
      return NextResponse.json({ success: false, error: messages[result] }, { status: 400 });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Push test greška:", error);
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }
}
