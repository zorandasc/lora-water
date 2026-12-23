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
}: {
  data: M[];
  keyName: keyof M;
  color: string;
  unit: string;
  range: ChartRange;
  yDomain?: [number, number] | ["auto", "auto"];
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
  const minimum = Math.min(...values);
  const maximum = Math.max(...values);
  const difference = maximum - minimum;

  const padding =
    difference > 0
      ? difference * 0.1
      : Math.max(Math.abs(maximum) * 0.01, 0.001);

  const yMinimum = minimum - padding;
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
                String(Number(Number(value).toFixed(2)))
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
                backgroundColor: "#ffffff",
                border: `1px solid ${color}`,
                borderRadius: "8px",
                boxShadow: "0 8px 24px rgba(0,0,0,0.25)",
              }}
              labelStyle={{
                color: "#111111",
                fontWeight: "bold",
              }}
              itemStyle={{
                color: "#333333",
              }}
            />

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
  return (
    <main className="shell">
      <header>
        <div>
          <p className="eyebrow">REZERVOAR · LORAWAN</p>
          <h1>Nadzor_vode: Zbjeg Bazen_Ličani</h1>
          <p className="muted">WEHRLE CM3020 i Decentlab DL-MBX</p>
        </div>
        <button onClick={load}>Osvježi</button>
        <div className="range-buttons">
          <button
            onClick={() => setRange("24h")}
            style={{
              backgroundColor: range === "24h" ? "#22c55e" : "#0f172a",
              color: "#ffffff",
              borderRadius: "8px",
              padding: "8px 14px",
              border: "1px solid #334155",
              cursor: "pointer",
            }}
          >
            24h
          </button>

          <button
            onClick={() => setRange("7d")}
            style={{
              backgroundColor: range === "7d" ? "#22c55e" : "#0f172a",
              color: "#ffffff",
              borderRadius: "8px",
              padding: "8px 14px",
              border: "1px solid #334155",
              cursor: "pointer",
            }}
          >
            7 dana
          </button>

          <button
            onClick={() => setRange("30d")}
            style={{
              backgroundColor: range === "30d" ? "#22c55e" : "#0f172a",
              color: "#ffffff",
              borderRadius: "8px",
              padding: "8px 14px",
              border: "1px solid #334155",
              cursor: "pointer",
            }}
          >
            30 dana
          </button>

          <button
            onClick={() => setRange("all")}
            style={{
              backgroundColor: range === "all" ? "#22c55e" : "#0f172a",
              color: "#ffffff",
              borderRadius: "8px",
              padding: "8px 14px",
              border: "1px solid #334155",
              cursor: "pointer",
            }}
          >
            Sve
          </button>
        </div>
      </header>
      {error && <div className="error">{error}</div>}
      <section className="cards">
        <article>
          <span>Trenutni vodostaj</span>
          <strong>{f(level?.water_level_m, 3)} m</strong>
          <small>Udaljenost {f(level?.distance_m, 3)} m</small>
          <small>
            Ažurirano:
            {formatTime(level?.ts)}
          </small>
          <small>_____________________________</small>
          <small>--------- Napomena ----------</small>
          <small>Ako je vodostaj iznad 1.82 m,</small>
          <small>bazen je pun i voda ide na preliv !!!</small>
        </article>
        <article>
          <span>Trenutni dotok (vodomjer+slobodni izlaz)</span>
          <strong>{f(meter?.total_inflow_lpm, 3)} L/min</strong>
          <small>Koeficijent 21/4=5.25</small>
          <small>
            Ažurirano:
            {formatTime(meter?.ts)}
          </small>
        </article>
        <article>
          <span>Stanje vodomjera</span>
          <strong>{f(meter?.meter_total_l, 0)} L</strong>
          <small>Zadnje očitanje</small>
          <small>
            Ažurirano:
            {formatTime(meter?.ts)}
          </small>
        </article>
        <article>
          <span>Zadnje dodano</span>
          <strong>{f(meter?.water_added_l, 2)} L</strong>
          <small>Između dva očitanja vodomjera</small>
          <small>
            Ažurirano:
            {formatTime(meter?.ts)}
          </small>
        </article>
        <article>
          <span>Dodano danas (samo preko vodomjera)</span>
          <strong>{f(today, 2)} L</strong>
          <small>UTC dan</small>
          <small>
            Ažurirano:
            {formatTime(meter?.ts)}
          </small>
        </article>
        <article>
          <span>Baterija - mjerač nivoa vode: DL-MBX</span>
          <strong>{f(levelBattery?.battery_v, 3)} V</strong>
          <small>RSSI {f(level?.rssi, 0)} dBm</small>
          <small>{formatTime(levelBattery?.ts)}</small>
        </article>
        <article>
          <span>Baterija - vodomjer: CM3020</span>
          <strong>{f(meterBattery?.battery_v, 3)} V</strong>
          <small>
            {meterBattery ? "Status poruka primljena" : "Čeka FPort 24"}
          </small>
          <small>
            Ažurirano:
            {formatTime(meterBattery?.ts)}
          </small>
        </article>
      </section>
      <section className="charts">
        <article className="panel">
          <h2>Vodostaj kroz vrijeme</h2>

          <TimeSeriesChart
            data={rows.filter((x) => x.device_type === "water_level")}
            keyName="water_level_m"
            color="#38bdf8"
            unit="m"
            range={range}
            yDomain={[0, 1.8]}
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
            yDomain={[17, 20.5]}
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
