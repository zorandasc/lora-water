# LoRaWAN Water Dashboard

Produkcijski Next.js/Vercel + Supabase PostgreSQL projekat za prijem Actility JSON poruka od dva uređaja:

- `70B3D57BA0000A57`: Decentlab DL-MBX mjerač vodostaja
- `70B3D5B020038431`: NAS/WEHRLE CM3020 vodomjer

## Šta radi

`POST` ili `PUT /api/uplink` čita stvarni Actility format `DevEUI_uplink`, dekoduje payload, sprema timestamp, radio parametre i izmjerene vrijednosti. Za vodomjer računa količinu dodane vode, protok kroz granu i ukupni procijenjeni dotok sa koeficijentom `FLOW_COEFFICIENT` (trenutno `5.3`). Dashboard čita podatke preko server-side `/api/history` rute i prikazuje kartice, grafikone i tabelu.

## Supabase

1. Kreiraj Supabase projekat.
2. Otvori SQL Editor.
3. Pokreni kompletan sadržaj `supabase/schema.sql`.
4. U Settings/API Keys kopiraj server-side secret ili service role key. Ne izlaži ga browseru.

## Lokalno

```cmd
copy .env.example .env.local
npm install
npm run dev
```

Popuni `.env.local` stvarnim Supabase URL-om, service role ključem i webhook tokenom.

## Vercel bez Git-a

```cmd
npm install -g vercel
vercel login
vercel env add NEXT_PUBLIC_SUPABASE_URL
vercel env add SUPABASE_SERVICE_ROLE_KEY
vercel env add ACTILITY_WEBHOOK_TOKEN
vercel env add WATER_LEVEL_DEVEUI
vercel env add WATER_METER_DEVEUI
vercel env add SENSOR_HEIGHT_M
vercel env add MAX_WATER_LEVEL_M
vercel env add FLOW_COEFFICIENT
vercel --prod
```

Za sva pitanja označi Production, Preview i Development. Actility URL postavi kao:

`https://IME-PROJEKTA.vercel.app/api/uplink?token=TVOJ_TOKEN`

## Test Decentlab poruke

```cmd
curl -X POST "http://localhost:3000/api/uplink?token=TVOJ_TOKEN" ^
-H "Content-Type: application/json" ^
-d "{\"DevEUI_uplink\":{\"Time\":\"2026-09-05T18:49:16.916+02:00\",\"DevEUI\":\"70B3D57BA0000A57\",\"FPort\":1,\"FCntUp\":76,\"payload_hex\":\"020a57000301f400000b96\",\"LrrRSSI\":-115,\"LrrSNR\":-8.75}}"
```

## Napomena o CM3020

Dekoder implementira dostavljeni format: fPort 14 kao 4-bajtni little-endian kumulativni broj litara, fPort 24 kao status/usage poruku i fPort 99 kao boot/shutdown. Prije produkcije provjeri skaliranje sa stvarnim CM3020 uplinkom i dokumentacijom konkretnog firmwarea.
