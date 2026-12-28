/*
 * Zajednički pragovi i statusi za vodostaj i dotok.
 * Koriste ih i značke na stranici i push obavijesti, pa su uvijek usklađeni.
 * Ovaj fajl ne smije koristiti server-only stvari (uvozi ga i klijent).
 */

/* Vodostaj (m) */
export const OVERFLOW_LEVEL_M = 1.82; // od ove visine: bazen pun, voda ide na preliv
export const LOW_LEVEL_M = 1.0; // ispod: nizak nivo
export const EMPTY_LEVEL_M = 0.5; // ispod: bazen prazan

/* Dotok (L/min) */
export const NORMAL_INFLOW_LPM = 20; // iznad: normalan dotok
export const LOW_INFLOW_LPM = 15; // ispod: premali dotok

/*
 * Histereza za obavijesti: da bi se upozorenje "povuklo", vrijednost mora
 * porasti za ovoliko iznad praga (sprječava niz obavijesti kad vrijednost
 * titra oko granice).
 */
export const LEVEL_HYSTERESIS_M = 0.05;
export const INFLOW_HYSTERESIS_LPM = 0.5;

/*
 * Koliko uzastopnih očitanja treba prije promjene statusa obavijesti.
 * Vodostaj stiže svakih 15 min → 2 očitanja (štiti od pojedinačne greške).
 * Dotok stiže neredovno (1–4 h) i već je prosjek između dva očitanja → 1.
 */
export const LEVEL_CONFIRM_READINGS = 2;
export const INFLOW_CONFIRM_READINGS = 1;

/*
 * Podsjetnik dok traje CRVENO stanje (bazen prazan / premali dotok):
 * ponovna obavijest svakih 6 h, osim u tihim satima (22:00–07:00).
 * Prva obavijest o novom stanju se šalje uvijek, i noću.
 */
export const RED_REMINDER_HOURS = 6;
export const QUIET_HOURS_START = 22; // od 22:00
export const QUIET_HOURS_END = 7; // do 07:00
export const ALERT_TIME_ZONE = "Europe/Sarajevo";

export type StatusInfo = {
  /* Ključ statusa (sprema se u bazu) */
  key: string;
  /* 0 = u redu, 1 = upozorenje (narandžasto), 2 = kritično (crveno) */
  severity: 0 | 1 | 2;
  text: string;
  /* CSS klasa značke na stranici */
  className: string;
};

/*
 * Status vodostaja:
 *   ≥ 1.82 m        → pun, voda ide na preliv (zeleno; pola mm tolerancije
 *                     jer npr. 2.35 − 0.53 daje 1.8199999…)
 *   1.0 – 1.82 m    → zadovoljavajući nivo (plavo)
 *   0.5 – 1.0 m     → nizak nivo (narandžasto)
 *   < 0.5 m         → prazan (crveno, treperi)
 */
export function getLevelStatus(level: number | null): StatusInfo | null {
  if (level == null || !Number.isFinite(level)) return null;

  if (level >= OVERFLOW_LEVEL_M - 0.0005) {
    return { key: "full", severity: 0, text: "Bazen pun – voda ide na preliv!", className: "full" };
  }
  if (level >= LOW_LEVEL_M) {
    return { key: "normal", severity: 0, text: "Zadovoljavajući nivo vode u bazenu!", className: "normal" };
  }
  if (level >= EMPTY_LEVEL_M) {
    return { key: "low", severity: 1, text: "Upozorenje – Nizak nivo vode u bazenu!", className: "low" };
  }
  return { key: "empty", severity: 2, text: "Upozorenje – Bazen prazan!", className: "level-empty" };
}

/*
 * Status dotoka:
 *   > 20 L/min      → normalan dotok (zeleno)
 *   15 – 20 L/min   → smanjen dotok (narandžasto, blago pulsira)
 *   < 15 L/min      → premali dotok (crveno, blago pulsira)
 */
export function getInflowStatus(inflow: number | null): StatusInfo | null {
  if (inflow == null || !Number.isFinite(inflow)) return null;

  if (inflow > NORMAL_INFLOW_LPM) {
    return { key: "normal", severity: 0, text: "Normalan dotok vode u bazen!", className: "full" };
  }
  if (inflow >= LOW_INFLOW_LPM) {
    return { key: "reduced", severity: 1, text: "Upozorenje – smanjen dotok vode u bazen!", className: "low pulse" };
  }
  return { key: "low", severity: 2, text: "Upozorenje – premali dotok vode u bazen!", className: "danger pulse" };
}
