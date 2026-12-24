"use client";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Brush,
  ReferenceLine,
} from "recharts";
import { useEffect, useMemo, useState } from "react";
type M = {
  id: number;
  device_eui: string;
  device_type: string;
  message_type: string;
  ts: string;
  meter_total_l: number | null;
  water_added_l: number | null;
  meter_branch_flow_lpm: number | null;
  total_inflow_lpm: number | null;
  distance_m: number | null;
  water_level_m: number | null;
  battery_v: number | null;
  temperature_c: number | null;
  rssi: number | null;
  snr: number | null;
};
const f = (v: number | null | undefined, d = 2) =>
  v == null ? "--" : Number(v).toFixed(d);
type ChartRange = "24h" | "7d" | "30d" | "all";

type ChartPoint = {
  time: number;
  value: number;
};

function getBucketSize(range: ChartRange): number {
  const hour = 60 * 60 * 1000;

  if (range === "7d") {
    return hour;
  }

  if (range === "30d") {
    return 3 * hour;
  }

  if (range === "all") {
    return 12 * hour;
  }

  return 0;
}

/*
 * Veličina bloka za uprosječavanje prema širini vidljivog perioda
 * (koristi se kad je period suzen Brush klizačem u "Sve" prikazu).
 */
function getBucketSizeForSpan(spanMs: number): number {
  const hour = 60 * 60 * 1000;
  const day = 24 * hour;

  if (spanMs <= 2 * day) return 0;
  if (spanMs <= 10 * day) return hour;
  if (spanMs <= 40 * day) return 3 * hour;
  return 12 * hour;
}

function aggregateChartData(
  points: ChartPoint[],
  bucketSize: number,
): ChartPoint[] {
  /*
   * Za posljednja 24 sata prikazujemo svako mjerenje.
   */
  if (bucketSize === 0) {
    return points;
  }

  const buckets = new Map<
    number,
    {
      sum: number;
      count: number;
    }
  >();

  for (const point of points) {
    const bucketTime = Math.floor(point.time / bucketSize) * bucketSize;

    const current = buckets.get(bucketTime);

    if (current) {
      current.sum += point.value;
      current.count += 1;
    } else {
      buckets.set(bucketTime, {
        sum: point.value,
        count: 1,
      });
    }
  }

  return Array.from(buckets.entries())
    .map(([time, bucket]) => ({
      time,
      value: bucket.sum / bucket.count,
    }))
    .sort((a, b) => a.time - b.time);
}

function TimeSeriesChart({
  data,
  keyName,
  color,
  unit,
  range,
  yDomain,
  referenceLines,
}: {
  data: M[];
  keyName: keyof M;
  color: string;
  unit: string;
  range: ChartRange;
  yDomain?: [number, number] | ["auto", "auto"];
  /* Opcionalna horizontalna granična linija (npr. nivo preliva). */
  referenceLines?: {
    y: number;
    label: string;
    color?: string;
    /* true = prikaži liniju samo kad su podaci blizu nje */
    showWhenNear?: boolean;
  }[];
}) {
  /*
   * Odabrani vremenski prozor iz Brush klizača (samo za "Sve").
   * null = prikazuje se cijeli period.
   */
  const [zoomWindow, setZoomWindow] = useState<[number, number] | null>(null);

  useEffect(() => {
    setZoomWindow(null);
  }, [range]);

  /*
   * useMemo je bitan: Brush resetuje (i prekida) povlačenje svaki put
   * kad dobije novi niz podataka, pa niz mora ostati isti između rendera.
   */
  const rawChartData: ChartPoint[] = useMemo(
    () =>
      data
        .filter((row) => row[keyName] != null)
        .map((row) => ({
          time: new Date(row.ts).getTime(),
          value: Number(row[keyName]),
        }))
        .filter(
          (row) => Number.isFinite(row.time) && Number.isFinite(row.value),
        )
        .sort((a, b) => a.time - b.time),
    [data, keyName],
  );

  const overviewBucket = getBucketSize(range);
  const overviewData = useMemo(
    () => aggregateChartData(rawChartData, overviewBucket),
    [rawChartData, overviewBucket],
  );

  /*
   * Podaci za Brush traku: isti niz (ista referenca) dok god se ne promijene
   * vremenski blokovi. Osvježavanje svakih 30 s tako ne resetuje klizač
   * (Recharts Brush pri novom nizu vraća ručice na početak i daje NaN greške).
   * Kad se pojavi novi blok (u "Sve" prikazu svakih 12 h), traka se ponovo
   * kreira, a zoom vraća na cijeli period.
   */
  const brushTimesKey = overviewData.length
    ? `${overviewData.length}-${overviewData[0].time}-${overviewData[overviewData.length - 1].time}`
    : "empty";
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const brushData = useMemo(() => overviewData, [brushTimesKey]);

  useEffect(() => {
    setZoomWindow(null);
  }, [brushTimesKey]);

  const showBrush = range === "all" && brushData.length > 2;
  const activeWindow = showBrush ? zoomWindow : null;

  const bucketSize = activeWindow
    ? getBucketSizeForSpan(activeWindow[1] - activeWindow[0])
    : overviewBucket;

  const chartData = activeWindow
    ? aggregateChartData(
        rawChartData.filter(
          (p) => p.time >= activeWindow[0] && p.time <= activeWindow[1],
        ),
        bucketSize,
      )
    : overviewData;

  const visibleSpan = chartData.length
    ? chartData[chartData.length - 1].time - chartData[0].time
    : 0;
  const shortSpan =
    range === "24h" ||
    (activeWindow != null && visibleSpan <= 24 * 60 * 60 * 1000);

  function handleBrushChange(e: { startIndex?: number; endIndex?: number }) {
    const last = brushData.length - 1;
    const start = Math.min(Math.max(e.startIndex ?? 0, 0), last);
    const end = Math.min(Math.max(e.endIndex ?? last, start), last);

    if (start <= 0 && end >= last) {
      setZoomWindow(null);
      return;
    }

    setZoomWindow([
      brushData[start].time,
      brushData[end].time + overviewBucket,
    ]);
  }

  function resetZoom() {
    setZoomWindow(null);
  }

  /*
   * Pozicija klizača se izvodi iz zoomWindow (npr. nakon "Prikaži sve").
   */
  const lastIndex = Math.max(brushData.length - 1, 0);
  let brushStart = 0;
  let brushEnd = lastIndex;
  if (activeWindow) {
    const s = brushData.findIndex((p) => p.time >= activeWindow[0]);
    let e = lastIndex;
    while (e > 0 && brushData[e].time + overviewBucket > activeWindow[1]) e--;
    brushStart = s < 0 ? 0 : s;
    brushEnd = Math.max(e, brushStart);
  }

  if (!overviewData.length) {
    return <div className="empty">Nema podataka za odabrani period</div>;
  }

  /*
   * Dodajemo malu rezervu Y osi da linija ne dodiruje
   * gornji i donji rub grafikona.
   */
  const values = chartData.length ? chartData.map((point) => point.value) : [0];

  /*
   * Granične linije:
   *  - obične (npr. preliv) su uvijek vidljive,
   *  - one sa showWhenNear se prikazuju samo kad su podaci blizu
   *    (unutar 20% raspona podataka iznad maksimuma / ispod minimuma).
   * Vidljive linije uključujemo u raspon Y osi.
   */
  const dataMin = Math.min(...values);
  const dataMax = Math.max(...values);
  const dataRange = dataMax - dataMin;
  const nearMargin =
    dataRange > 0
      ? dataRange * 0.2
      : Math.max(Math.abs(dataMax) * 0.02, 0.001);

  const visibleReferenceLines = (referenceLines ?? []).filter(
    (ref) =>
      !ref.showWhenNear ||
      (ref.y >= dataMin - nearMargin && ref.y <= dataMax + nearMargin)
  );
  visibleReferenceLines.forEach((ref) => values.push(ref.y));
  const minimum = Math.min(...values);
  const maximum = Math.max(...values);
  const difference = maximum - minimum;

  const padding =
    difference > 0
      ? difference * 0.1
      : Math.max(Math.abs(maximum) * 0.01, 0.001);

  /*
   * Ako nema negativnih vrijednosti (dotok, vodostaj, napon),
   * Y os ne smije ići ispod 0.
   */
  const yMinimum =
    minimum >= 0 ? Math.max(0, minimum - padding) : minimum - padding;
  const yMaximum = maximum + padding;

  return (
    <>
      {activeWindow && (
        <div className="zoom-bar">
          <span>
            {new Date(activeWindow[0]).toLocaleDateString("bs-BA")}
            {" – "}
            {new Date(activeWindow[1]).toLocaleDateString("bs-BA")}
          </span>
          <button type="button" className="zoom-reset" onClick={resetZoom}>
            Prikaži sve
          </button>
        </div>
      )}
      {!chartData.length ? (
        <div className="empty">Nema podataka za odabrani period</div>
      ) : (
        <ResponsiveContainer width="100%" height={320}>
          <LineChart
            data={chartData}
            margin={{
              top: 28,
              right: 12,
              bottom: 10,
              left: 0,
            }}
          >
            <CartesianGrid
              strokeDasharray="4 4"
              stroke="#47677a"
              opacity={0.65}
            />

            <XAxis
              dataKey="time"
              type="number"
              scale="time"
              domain={["dataMin", "dataMax"]}
              tickCount={6}
              interval="preserveStartEnd"
              minTickGap={30}
              tick={{
                fontSize: 11,
                fill: "#91a9b9",
              }}
              axisLine={{
                stroke: "#47677a",
              }}
              tickLine={{
                stroke: "#47677a",
              }}
              tickFormatter={(value) =>
                new Date(Number(value)).toLocaleString(
                  "bs-BA",
                  shortSpan
                    ? {
                        hour: "2-digit",
                        minute: "2-digit",
                      }
                    : {
                        day: "2-digit",
                        month: "2-digit",
                        hour: "2-digit",
                        minute: "2-digit",
                      },
                )
              }
            />

            <YAxis
              domain={yDomain ?? [yMinimum, yMaximum]}
              tickCount={6}
              tick={{
                fontSize: 11,
                fill: "#91a9b9",
              }}
              axisLine={{
                stroke: "#47677a",
              }}
              tickLine={{
                stroke: "#47677a",
              }}
              tickFormatter={(value) =>
                String(Number(Number(value).toFixed(3)))
              }
              label={{
                value: unit,
                position: "top",
                offset: 14,
                fill: "#91a9b9",
                fontSize: 11,
              }}
              width={44}
            />

            <Tooltip
              labelFormatter={(value) =>
                new Date(Number(value)).toLocaleString("bs-BA", {
                  day: "2-digit",
                  month: "2-digit",
                  year: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                })
              }
              formatter={(value: any) => [
                `${Number(value).toFixed(3)} ${unit}`,
                bucketSize === 0 ? "Vrijednost" : "Prosječna vrijednost",
              ]}
              allowEscapeViewBox={{ x: false, y: false }}
              wrapperStyle={{ maxWidth: "calc(100% - 16px)", zIndex: 10 }}
              contentStyle={{
                whiteSpace: "normal",
                fontSize: 12,
                /* Tamna, poluprozirna pozadina sa zamućenjem (kao tema stranice) */
                backgroundColor: "rgba(6, 19, 29, 0.5)",
                backdropFilter: "blur(3px)",
                WebkitBackdropFilter: "blur(3px)",
                textShadow: "0 1px 2px rgba(0, 0, 0, 0.8)",
                border: `1px solid ${color}`,
                borderRadius: "8px",
                boxShadow: "0 8px 24px rgba(0,0,0,0.35)",
              }}
              labelStyle={{
                color: "#e7f2fa",
                fontWeight: "bold",
              }}
              itemStyle={{
                color: color,
              }}
              cursor={{ stroke: "#91a9b9", strokeDasharray: "3 3" }}
            />

            {visibleReferenceLines.map((ref) => (
              <ReferenceLine
                key={`${ref.y}-${ref.label}`}
                y={ref.y}
                stroke={ref.color ?? "#ef4444"}
                strokeDasharray="6 4"
                strokeWidth={1.5}
                ifOverflow="extendDomain"
                label={{
                  value: ref.label,
                  position: "insideTopRight",
                  fill: ref.color ?? "#ef4444",
                  fontSize: 11,
                  fontWeight: 700,
                }}
              />
            ))}

            <Line
              type="linear"
              dataKey="value"
              stroke={color}
              strokeWidth={2.5}
              dot={
                chartData.length <= 25
                  ? {
                      r: 3,
                      fill: color,
                      stroke: "#ffffff",
                      strokeWidth: 1,
                    }
                  : false
              }
              activeDot={{
                r: 5,
                fill: color,
                stroke: "#ffffff",
                strokeWidth: 2,
              }}
              connectNulls={false}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      )}

      {showBrush && (
        /*
         * Pregledna traka cijelog perioda s Brush klizačem.
         * startIndex/endIndex su kontrolisani iz zoomWindow.
         */
        <ResponsiveContainer width="100%" height={56} key={brushTimesKey}>
          <LineChart
            data={brushData}
            margin={{ top: 4, right: 40, bottom: 0, left: 44 }}
          >
            <Brush
              dataKey="time"
              startIndex={brushStart}
              endIndex={brushEnd}
              height={44}
              y={6}
              travellerWidth={16}
              stroke={color}
              fill="#0b2131"
              fillOpacity={0.35}
              tickFormatter={(value) =>
                new Date(Number(value)).toLocaleDateString("bs-BA", {
                  day: "2-digit",
                  month: "2-digit",
                })
              }
              onChange={handleBrushChange}
            >
              <LineChart data={brushData}>
                <YAxis hide domain={yDomain ?? ["auto", "auto"]} />
                <Line
                  type="linear"
                  dataKey="value"
                  stroke={color}
                  strokeWidth={1}
                  dot={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </Brush>
          </LineChart>
        </ResponsiveContainer>
      )}
    </>
  );
}
/* Iznad ovog vodostaja bazen je pun i voda ide na preliv. */
const OVERFLOW_LEVEL_M = 1.82;
/* Ispod ovog vodostaja nivo je nizak. */
const LOW_LEVEL_M = 1.0;
/* Ispod ovog vodostaja bazen je prazan. */
const EMPTY_LEVEL_M = 0.5;

/*
 * Status vodostaja za značku na kartici:
 *   > 1.82 m        → pun, voda ide na preliv (zeleno)
 *   1.0 – 1.82 m    → zadovoljavajući nivo (plavo)
 *   0.5 – 1.0 m     → nizak nivo (narandžasto)
 *   < 0.5 m         → prazan (crveno, treperi)
 */
function getLevelStatus(
  level: number | null
): { text: string; className: string } | null {
  if (level == null || !Number.isFinite(level)) return null;

  if (level > OVERFLOW_LEVEL_M) {
    return { text: "Bazen pun – voda ide na preliv!", className: "full" };
  }
  if (level >= LOW_LEVEL_M) {
    return { text: "Zadovoljavajući nivo vode u bazenu!", className: "normal" };
  }
  if (level >= EMPTY_LEVEL_M) {
    return { text: "Upozorenje – Nizak nivo vode u bazenu!", className: "low" };
  }
  return { text: "Upozorenje – Bazen prazan!", className: "empty" };
}

/* Iznad ovog dotoka (L/min) dotok je normalan. */
const NORMAL_INFLOW_LPM = 20;
/* Ispod ovog dotoka (L/min) dotok je premali. */
const LOW_INFLOW_LPM = 15;

/*
 * Status dotoka za značku na kartici:
 *   > 20 L/min      → normalan dotok (zeleno)
 *   15 – 20 L/min   → smanjen dotok (narandžasto)
 *   < 15 L/min      → premali dotok (crveno)
 */
function getInflowStatus(
  inflow: number | null
): { text: string; className: string } | null {
  if (inflow == null || !Number.isFinite(inflow)) return null;

  if (inflow > NORMAL_INFLOW_LPM) {
    return { text: "Normalan dotok vode u bazen!", className: "full" };
  }
  if (inflow >= LOW_INFLOW_LPM) {
    return { text: "Upozorenje – smanjen dotok vode u bazen!", className: "low" };
  }
  return { text: "Upozorenje – premali dotok vode u bazen!", className: "danger" };
}

const RANGE_OPTIONS: { value: ChartRange; label: string }[] = [
  { value: "24h", label: "24h" },
  { value: "7d", label: "7 dana" },
  { value: "30d", label: "30 dana" },
  { value: "all", label: "Sve" },
];

const formatTime = (ts?: string) =>
  ts ? new Date(ts).toLocaleString("bs-BA") : "--";
export default function Home() {
  const [rows, setRows] = useState<M[]>([]);
  const [today, setToday] = useState(0);
  const [error, setError] = useState("");
  const [latest, setLatest] = useState<any>(null);
  const [range, setRange] = useState<ChartRange>("24h");
  async function load() {
    try {
      const r = await fetch(`/api/history?range=${range}`, {
        cache: "no-store",
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Greška");
      setRows(j.measurements);
      setLatest(j.latest);
      setToday(j.summary.today_added_l);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  useEffect(() => {
    load();
    const id = setInterval(load, 30000);
    return () => clearInterval(id);
  }, [range]);
  const reversed = useMemo(() => [...rows].reverse(), [rows]);
  const meter = latest?.meter ?? null;
  const level = latest?.level ?? null;
  const meterBattery = latest?.meterBattery ?? null;
  const levelBattery = latest?.levelBattery ?? null;
  const levelValue: number | null =
    level?.water_level_m != null ? Number(level.water_level_m) : null;
  const levelStatus = getLevelStatus(levelValue);
  const inflowValue: number | null =
    meter?.total_inflow_lpm != null ? Number(meter.total_inflow_lpm) : null;
  const inflowStatus = getInflowStatus(inflowValue);
  return (
    <main className="shell">
      <header>
        <div>
          <p className="eyebrow">REZERVOAR · LORAWAN</p>
          <h1>Nadzor_vode: Zbjeg Bazen_Ličani</h1>
          <p className="muted">WEHRLE CM3020 i Decentlab DL-MBX</p>
        </div>
        <button onClick={load}>Osvježi</button>
      </header>
      {error && <div className="error">{error}</div>}

      {/* Glavne vrijednosti */}
      <section className="hero-cards">
        <article>
          <span>Trenutni vodostaj</span>
          <strong>{f(level?.water_level_m, 3)} m</strong>
          {levelStatus && (
            <div className={`status-badge ${levelStatus.className}`}>
              {levelStatus.text}
            </div>
          )}
          <small>
            Napomena: ako je vodostaj iznad {OVERFLOW_LEVEL_M} m, bazen je pun
            i voda ide na preliv.
          </small>
          <small>Udaljenost {f(level?.distance_m, 3)} m</small>
          <small>Ažurirano: {formatTime(level?.ts)}</small>
        </article>
        <article>
          <span>Trenutni dotok (vodomjer + slobodni izlaz)</span>
          <strong>{f(meter?.total_inflow_lpm, 3)} L/min</strong>
          {inflowStatus && (
            <div className={`status-badge ${inflowStatus.className}`}>
              {inflowStatus.text}
            </div>
          )}
          <small>Koeficijent 21/4 = 5.25</small>
          <small>Ažurirano: {formatTime(meter?.ts)}</small>
        </article>
      </section>

      {/* Vodomjer i baterije */}
      <section className="info-grid">
        <article className="info-card">
          <div className="info-head">
            <span>Vodomjer CM3020</span>
            <small>Ažurirano: {formatTime(meter?.ts)}</small>
          </div>
          <div className="mini-stats">
            <div>
              <span>Stanje vodomjera</span>
              <strong>{f(meter?.meter_total_l, 0)} L</strong>
            </div>
            <div>
              <span>Zadnje dodano</span>
              <strong>{f(meter?.water_added_l, 2)} L</strong>
              <small>između dva očitanja</small>
            </div>
            <div>
              <span>Dodano danas</span>
              <strong>{f(today, 2)} L</strong>
              <small>samo vodomjer, UTC dan</small>
            </div>
          </div>
        </article>

        <article className="info-card">
          <div className="info-head">
            <span>Baterije</span>
          </div>
          <div className="battery-row">
            <div>
              <b>DL-MBX</b>
              <small>mjerač nivoa · RSSI {f(level?.rssi, 0)} dBm</small>
              <small>{formatTime(levelBattery?.ts)}</small>
            </div>
            <strong>{f(levelBattery?.battery_v, 3)} V</strong>
          </div>
          <div className="battery-row">
            <div>
              <b>CM3020</b>
              <small>
                vodomjer ·{" "}
                {meterBattery ? "status poruka primljena" : "čeka FPort 24"}
              </small>
              <small>{formatTime(meterBattery?.ts)}</small>
            </div>
            <strong>{f(meterBattery?.battery_v, 3)} V</strong>
          </div>
        </article>
      </section>

      {/* Period grafikona – odmah iznad grafikona, na mobitelu ostaje pri vrhu */}
      <div className="range-bar">
        <span>Period grafikona</span>
        <div className="range-buttons">
          {RANGE_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              className={range === opt.value ? "active" : ""}
              onClick={() => setRange(opt.value)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <section className="charts">
        <article className="panel">
          <h2>Vodostaj kroz vrijeme</h2>

          <TimeSeriesChart
            data={rows.filter((x) => x.device_type === "water_level")}
            keyName="water_level_m"
            color="#38bdf8"
            unit="m"
            range={range}
            referenceLines={[
              {
                y: OVERFLOW_LEVEL_M,
                label: `Preliv ${OVERFLOW_LEVEL_M} m`,
                color: "#22c55e",
              },
            ]}
          />
        </article>

        <article className="panel">
          <h2>Ukupni dotok kroz vrijeme</h2>

          <TimeSeriesChart
            data={rows.filter((x) => x.device_type === "water_meter")}
            keyName="total_inflow_lpm"
            color="#34d399"
            unit="L/min"
            range={range}
            referenceLines={[
              {
                y: NORMAL_INFLOW_LPM,
                label: `Normalno ${NORMAL_INFLOW_LPM} L/min`,
                color: "#93c5fd",
                showWhenNear: true,
              },
              {
                y: LOW_INFLOW_LPM,
                label: `Premalo ${LOW_INFLOW_LPM} L/min`,
                color: "#f97316",
                showWhenNear: true,
              },
            ]}
          />
        </article>
      </section>
      <section className="charts">
        <article className="panel">
          <h2>Baterija DL-MBX (mjerac vodostaja) kroz vrijeme</h2>

          <TimeSeriesChart
            data={rows.filter(
              (x) => x.device_type === "water_level" && x.battery_v != null,
            )}
            keyName="battery_v"
            color="#f59e0b"
            unit="V"
            range={range}
            yDomain={[0, 3.1]}
          />
        </article>

        <article className="panel">
          <h2>Baterija CM3020 (vodomjer) kroz vrijeme</h2>

          <TimeSeriesChart
            data={rows.filter(
              (x) => x.device_type === "water_meter" && x.battery_v != null,
            )}
            keyName="battery_v"
            color="#ef4444"
            unit="V"
            range={range}
            yDomain={[0, 1.4]}
          />
        </article>
      </section>
      <section className="panel">
        <h2>Posljednja mjerenja</h2>
        <div className="table">
          <table>
            <thead>
              <tr>
                <th>Vrijeme</th>
                <th>Uređaj</th>
                <th>Stanje L</th>
                <th>Dodano L</th>
                <th>Dotok L/min</th>
                <th>Vodostaj m</th>
                <th>Baterija V</th>
              </tr>
            </thead>
            <tbody>
              {reversed.slice(0, 30).map((x) => (
                <tr key={x.id}>
                  <td>{new Date(x.ts).toLocaleString("bs-BA")}</td>
                  <td>{x.device_type}</td>
                  <td>{f(x.meter_total_l, 0)}</td>
                  <td>{f(x.water_added_l)}</td>
                  <td>{f(x.total_inflow_lpm, 3)}</td>
                  <td>{f(x.water_level_m, 3)}</td>
                  <td>{f(x.battery_v, 3)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
