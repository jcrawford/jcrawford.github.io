import React, { useEffect, useMemo, useState } from 'react';
import '../styles/gravity-chart.css';

/**
 * Live specific-gravity chart for a brewing recipe page.
 *
 * Data comes from a static JSON file that the Tilt feed rewrites on a
 * 4h/24h cadence, so the chart refreshes on every page load without a
 * rebuild. Expected shape:
 *
 * {
 *   "og": 1.103,
 *   "fg_target": [1.01, 1.018],
 *   "ferm_band": [66, 72],
 *   "batch": 2,
 *   "points": [{ "t": "2026-11-28T21:30:57+00:00", "sg": 1.103, "temp": 88.8 }],
 *   "updated_at": "2026-11-29T23:04:53+00:00"
 * }
 *
 * A bare array of points is also accepted so an older export still renders.
 *
 * Both series share ONE plot: specific gravity reads off the left axis
 * (orange), fermentation temperature off the right axis (blue), plus the
 * target fermentation band. Two curves on separate axes let the reader see
 * how temperature moves the gravity — the crossover is the interesting part,
 * which a separate temperature strip underneath hid.
 */

interface GravityPoint {
  t: string;
  sg: number;
  temp?: number;
}

interface GravityDoc {
  og?: number;
  fgTarget?: [number, number];
  fermBand?: [number, number];
  batch?: number;
  points: GravityPoint[];
  updatedAt?: string;
}

interface GravityChartProps {
  dataUrl: string;
  title?: string;
  /**
   * Where the batch sits in its life, which decides what the live SG reading is
   * called: while it is still fermenting in primary it is the "current gravity";
   * once it is racked to secondary the reading stops moving in the same way and
   * is referred to plainly as "specific gravity".
   */
  stage?: 'primary' | 'secondary' | 'packaged';
}

const WIDTH = 760;
const HEIGHT = 320;
const PAD = { top: 26, right: 92, bottom: 44, left: 58 };

const C = {
  curve: '#f97316',
  grid: 'rgba(107, 114, 128, 0.18)',
  axis: 'rgba(107, 114, 128, 0.45)',
  label: '#6b7280',
  fgBand: 'rgba(34, 197, 94, 0.16)',
  fgBandEdge: 'rgba(34, 197, 94, 0.55)',
  fermBand: 'rgba(59, 130, 246, 0.1)',
  fermBandEdge: 'rgba(59, 130, 246, 0.45)',
  temp: '#3b82f6',
};

function grav(v: number): string {
  return v.toFixed(3);
}

function parseDoc(raw: unknown): GravityDoc | null {
  if (Array.isArray(raw)) {
    const points = (raw as GravityPoint[]).filter((p) => p && typeof p.sg === 'number' && !!p.t);
    if (!points.length) return null;
    return { points, og: points[0].sg };
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const points = Array.isArray(obj.points)
      ? (obj.points as GravityPoint[]).filter((p) => p && typeof p.sg === 'number' && !!p.t)
      : [];
    if (!points.length) return null;
    const fg =
      Array.isArray(obj.fg_target) && obj.fg_target.length === 2
        ? ([Number(obj.fg_target[0]), Number(obj.fg_target[1])] as [number, number])
        : undefined;
    const band =
      Array.isArray(obj.ferm_band) && obj.ferm_band.length === 2
        ? ([Number(obj.ferm_band[0]), Number(obj.ferm_band[1])] as [number, number])
        : undefined;
    return {
      points,
      og: typeof obj.og === 'number' ? obj.og : points[0].sg,
      fgTarget: fg && fg.every((n) => Number.isFinite(n)) ? fg : undefined,
      fermBand: band && band.every((n) => Number.isFinite(n)) ? band : undefined,
      batch: typeof obj.batch === 'number' ? obj.batch : undefined,
      updatedAt: typeof obj.updated_at === 'string' ? obj.updated_at : undefined,
    };
  }
  return null;
}

function formatStamp(iso?: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return null;
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  });
}

function formatAxisTime(ts: number, spanMs: number): string {
  const d = new Date(ts);
  const opts: Intl.DateTimeFormatOptions =
    spanMs > 36 * 3600 * 1000
      ? { month: 'short', day: 'numeric' }
      : { month: 'short', day: 'numeric', hour: 'numeric' };
  return d.toLocaleString('en-US', opts);
}

/** Full stamp for the hover readout — every sample needs its exact time. */
function formatPointStamp(ts: number): string {
  return new Date(ts).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** Temperature tick step that keeps 3–6 labels on the axis. */
function tempStep(range: number): number {
  if (range <= 6) return 1;
  if (range <= 14) return 2;
  if (range <= 30) return 5;
  return 10;
}

const GravityChart: React.FC<GravityChartProps> = ({
  dataUrl,
  title = 'Gravity Activity',
  stage = 'primary',
}) => {
  const [doc, setDoc] = useState<GravityDoc | null>(null);
  const [failed, setFailed] = useState(false);
  // Pointer hover is a desktop affordance only: touch pointers never set this,
  // so phones and tablets keep the plain chart.
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    const url = `${dataUrl}${dataUrl.includes('?') ? '&' : '?'}t=${Date.now()}`;

    fetch(url, { cache: 'no-store' })
      .then((res) => {
        if (!res.ok) throw new Error(`gravity feed ${res.status}`);
        return res.json();
      })
      .then((json) => {
        if (cancelled) return;
        const parsed = parseDoc(json);
        if (parsed) setDoc(parsed);
        else setFailed(true);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });

    return () => {
      cancelled = true;
    };
  }, [dataUrl]);

  const series = useMemo(() => {
    if (!doc) return null;
    const points = [...doc.points]
      .map((p) => ({ ...p, ts: new Date(p.t).getTime() }))
      .filter((p) => Number.isFinite(p.ts))
      .sort((a, b) => a.ts - b.ts);
    if (points.length < 2) return null;

    const sgValues = points.map((p) => p.sg);
    const refs = [doc.og, ...(doc.fgTarget || [])].filter(
      (n): n is number => typeof n === 'number' && Number.isFinite(n)
    );

    const rawMin = Math.min(...sgValues, ...refs);
    const rawMax = Math.max(...sgValues, ...refs);
    // Snap the y-axis to 0.005 boundaries so gridlines land on readable numbers.
    const yMin = Math.floor((rawMin - 0.002) * 200) / 200;
    const yMax = Math.ceil((rawMax + 0.002) * 200) / 200;

    const tMin = points[0].ts;
    const tMax = points[points.length - 1].ts;
    const spanMs = Math.max(tMax - tMin, 6 * 3600 * 1000);

    const plotW = WIDTH - PAD.left - PAD.right;
    const plotH = HEIGHT - PAD.top - PAD.bottom;

    const x = (ts: number) => PAD.left + ((ts - tMin) / spanMs) * plotW;
    const y = (sg: number) => PAD.top + plotH - ((sg - yMin) / Math.max(yMax - yMin, 0.001)) * plotH;

    const gridlines: number[] = [];
    const step = 0.01;
    for (let v = Math.ceil(yMin / step) * step; v <= yMax + 1e-9; v += step) {
      gridlines.push(Number(v.toFixed(4)));
    }

    const path = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.ts).toFixed(1)},${y(p.sg).toFixed(1)}`).join(' ');
    const last = points[points.length - 1];

    // ---- gaps in the log ----
    // A Tilt logs every ~15 min. When the device's sync dies there can be hours
    // with no readings at all (Bee Sting batch 2 lost 18h overnight). Drawing one
    // continuous line across such a hole invents a smooth decline that never
    // happened, so the series is split into segments and the hole is bridged
    // with a dashed line: solid = measured, dashed = no data.
    const intervals = points.slice(1).map((p, i) => p.ts - points[i].ts);
    const sortedIntervals = [...intervals].sort((a, b) => a - b);
    const medianInterval = sortedIntervals.length
      ? sortedIntervals[Math.floor(sortedIntervals.length / 2)]
      : 15 * 60 * 1000;
    const gapMs = Math.max(medianInterval * 3, 45 * 60 * 1000);

    const sgSegments: typeof points[] = [];
    const bridges: Array<{ from: (typeof points)[number]; to: (typeof points)[number] }> = [];
    let currentSegment = [points[0]];
    for (let i = 1; i < points.length; i += 1) {
      if (points[i].ts - points[i - 1].ts > gapMs) {
        sgSegments.push(currentSegment);
        bridges.push({ from: points[i - 1], to: points[i] });
        currentSegment = [points[i]];
      } else {
        currentSegment.push(points[i]);
      }
    }
    sgSegments.push(currentSegment);

    const toPath = (segment: typeof points, yOf: (p: (typeof points)[number]) => number) =>
      segment
        .map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.ts).toFixed(1)},${yOf(p).toFixed(1)}`)
        .join(' ');

    // ---- temperature on the RIGHT axis, same plot ----
    const tempPoints = points.filter((p) => typeof p.temp === 'number' && Number.isFinite(p.temp));
    // Same right-axis mapping the temperature curve uses, kept here so the hover
    // readout can place a temperature marker at any point in the series.
    let tyFn: ((v: number) => number) | null = null;
    let tempBlock: {
      path: string;
      paths: string[];
      ticks: Array<{ value: number; yPos: number }>;
      bandTop: number;
      bandBottom: number;
      lastTemp: number;
      lastX: number;
      lastY: number;
      domain: [number, number];
    } | null = null;

    if (tempPoints.length >= 1) {
      const temps = tempPoints.map((p) => p.temp as number);
      const tLow = Math.min(...temps, ...(doc.fermBand ? [doc.fermBand[0]] : []));
      const tHigh = Math.max(...temps, ...(doc.fermBand ? [doc.fermBand[1]] : []));
      // 1°F of air above and below so the curve never rides the frame.
      const domainMin = Math.floor(tLow - 1);
      const domainMax = Math.ceil(tHigh + 1);
      const ty = (v: number) =>
        PAD.top + plotH - ((v - domainMin) / Math.max(domainMax - domainMin, 1)) * plotH;
      tyFn = ty;

      const tkStep = tempStep(domainMax - domainMin);
      const ticks: Array<{ value: number; yPos: number }> = [];
      for (let v = Math.ceil(domainMin / tkStep) * tkStep; v <= domainMax + 1e-9; v += tkStep) {
        ticks.push({ value: v, yPos: ty(v) });
      }

      const lastTempPoint = tempPoints[tempPoints.length - 1];
      // Same gap split as the gravity curve so the dashed bridge reads on both
      // series instead of a temperature line sailing across missing hours.
      const tempSegments: typeof tempPoints[] = [];
      let tempSegment = [tempPoints[0]];
      for (let i = 1; i < tempPoints.length; i += 1) {
        if (tempPoints[i].ts - tempPoints[i - 1].ts > gapMs) {
          tempSegments.push(tempSegment);
          tempSegment = [tempPoints[i]];
        } else {
          tempSegment.push(tempPoints[i]);
        }
      }
      tempSegments.push(tempSegment);
      tempBlock = {
        path: tempPoints
          .map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.ts).toFixed(1)},${ty(p.temp as number).toFixed(1)}`)
          .join(' '),
        paths: tempSegments.map((segment) => toPath(segment, (p) => ty(p.temp as number))),
        ticks,
        bandTop: ty(doc.fermBand ? doc.fermBand[1] : domainMax),
        bandBottom: ty(doc.fermBand ? doc.fermBand[0] : domainMin),
        lastTemp: lastTempPoint.temp as number,
        lastX: x(lastTempPoint.ts),
        lastY: ty(lastTempPoint.temp as number),
        domain: [domainMin, domainMax],
      };
    }

    return {
      points,
      path,
      sgSegments,
      sgPaths: sgSegments.map((segment) => toPath(segment, (p) => y(p.sg))),
      bridges,
      gridlines,
      x,
      y,
      yMin,
      yMax,
      spanMs,
      tMin,
      tMax,
      last,
      tempBlock,
      hoverPoints: points.map((p) => ({
        ts: p.ts,
        sg: p.sg,
        temp: typeof p.temp === 'number' && Number.isFinite(p.temp) ? p.temp : undefined,
        x: x(p.ts),
        ySg: y(p.sg),
        yTemp: typeof p.temp === 'number' && Number.isFinite(p.temp) && tyFn ? tyFn(p.temp) : undefined,
      })),
    };
  }, [doc]);

  if (failed || !doc || !series) return null;

  const stamp = formatStamp(doc.updatedAt || doc.points[doc.points.length - 1]?.t);
  const tempBlock = series.tempBlock;
  const hovered = hoverIdx === null ? null : series.hoverPoints[hoverIdx] ?? null;
  // While the batch is still in primary the top reading is the moving "current
  // gravity"; from secondary onward it is just the specific gravity. Final
  // gravity is the post-backsweetening number, so that is what the FG band means.
  const inPrimary = stage === 'primary';
  const sgStatLabel = inPrimary ? 'Current' : 'Specific';
  const sgLegendLabel = inPrimary ? 'Current gravity (left)' : 'Specific gravity (left)';
  // Standard homebrew approximation from the drop so far. Labelled as an
  // estimate because it is derived from the live reading rather than measured,
  // and because backsweetening lifts the final gravity — once honey goes back
  // in, the same formula reads low. It is also the number that matters while
  // the batch is still fermenting.
  const estAbv = doc.og ? Math.max(0, (doc.og - series.last.sg) * 131.25) : null;
  const axisLabel = [
    `${title}: ${doc.og ? grav(doc.og) : '—'} to ${grav(series.last.sg)}`,
    tempBlock ? `, temperature ${tempBlock.lastTemp.toFixed(1)} degrees Fahrenheit` : '',
    estAbv !== null ? `, estimated ${estAbv.toFixed(1)} percent alcohol by volume` : '',
    doc.fgTarget ? `, final gravity after backsweetening ${grav(doc.fgTarget[0])} to ${grav(doc.fgTarget[1])}` : '',
    series.bridges.length > 0 ? ', dashed spans mark periods with no readings' : '',
  ].join('');

  return (
    <section className="gravity-chart" aria-label={title}>
      <div className="gravity-chart-head">
        <h2>{title}</h2>
        <div className="gravity-chart-readout">
          <span className="gravity-chart-readout-item">
            <span className="gravity-chart-readout-label">Original</span>
            <span className="gravity-chart-readout-value">{doc.og ? grav(doc.og) : '—'}</span>
          </span>
          <span className="gravity-chart-readout-item current">
            <span className="gravity-chart-readout-label">{sgStatLabel}</span>
            <span className="gravity-chart-readout-value">{grav(series.last.sg)}</span>
          </span>
          {tempBlock && (
            <span className="gravity-chart-readout-item temp">
              <span className="gravity-chart-readout-label">Temp</span>
              <span className="gravity-chart-readout-value">{tempBlock.lastTemp.toFixed(1)}°F</span>
            </span>
          )}
          {estAbv !== null && (
            <span className="gravity-chart-readout-item abv">
              <span className="gravity-chart-readout-label">Est. ABV</span>
              <span className="gravity-chart-readout-value">{estAbv.toFixed(1)}%</span>
            </span>
          )}
        </div>
      </div>

      {/* Hover inspection (desktop, mouse only). The plot tracks the pointer,
          snaps to the nearest sample and shows that reading's timestamp plus
          both series values at that moment. */}
      <div
        className="gravity-chart-plot"
        onPointerMove={(event) => {
          if (event.pointerType !== 'mouse') return;
          const target = event.currentTarget.getBoundingClientRect();
          if (!target.width) return;
          const userX = ((event.clientX - target.left) / target.width) * WIDTH;
          // Clamp into the plotted band so hovering the axis gutters still
          // reads the nearest sample instead of blanking the tooltip.
          const clampedX = Math.min(Math.max(userX, PAD.left), WIDTH - PAD.right);
          let nearest = 0;
          let bestDelta = Number.POSITIVE_INFINITY;
          series.hoverPoints.forEach((point, index) => {
            const delta = Math.abs(point.x - clampedX);
            if (delta < bestDelta) {
              bestDelta = delta;
              nearest = index;
            }
          });
          setHoverIdx(nearest);
        }}
        onPointerLeave={() => setHoverIdx(null)}
      >
      <svg
        className="gravity-chart-svg"
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={axisLabel}
        preserveAspectRatio="xMidYMid meet"
      >
        {/* Fermentation temperature target band (right axis, behind everything) */}
        {tempBlock && doc.fermBand && (
          <>
            <rect
              x={PAD.left}
              y={Math.min(tempBlock.bandTop, tempBlock.bandBottom)}
              width={WIDTH - PAD.left - PAD.right}
              height={Math.abs(tempBlock.bandBottom - tempBlock.bandTop)}
              fill={C.fermBand}
            />
            <line
              x1={PAD.left}
              x2={WIDTH - PAD.right}
              y1={tempBlock.bandTop}
              y2={tempBlock.bandTop}
              stroke={C.fermBandEdge}
              strokeDasharray="4 4"
              strokeWidth={1}
            />
            <line
              x1={PAD.left}
              x2={WIDTH - PAD.right}
              y1={tempBlock.bandBottom}
              y2={tempBlock.bandBottom}
              stroke={C.fermBandEdge}
              strokeDasharray="4 4"
              strokeWidth={1}
            />
            <text
              x={PAD.left + 8}
              y={(tempBlock.bandTop + tempBlock.bandBottom) / 2 + 4}
              textAnchor="start"
              fontSize="11"
              fill={C.label}
            >
              ferm {doc.fermBand[0]}–{doc.fermBand[1]}°F
            </text>
          </>
        )}

        {/* FG target band (left axis) */}
        {doc.fgTarget && (
          <>
            <rect
              x={PAD.left}
              y={series.y(Math.max(doc.fgTarget[0], doc.fgTarget[1]))}
              width={WIDTH - PAD.left - PAD.right}
              height={Math.abs(
                series.y(doc.fgTarget[0]) - series.y(Math.max(doc.fgTarget[0], doc.fgTarget[1]))
              )}
              fill={C.fgBand}
            />
            <line
              x1={PAD.left}
              x2={WIDTH - PAD.right}
              y1={series.y(Math.max(doc.fgTarget[0], doc.fgTarget[1]))}
              y2={series.y(Math.max(doc.fgTarget[0], doc.fgTarget[1]))}
              stroke={C.fgBandEdge}
              strokeDasharray="4 4"
              strokeWidth={1}
            />
            <line
              x1={PAD.left}
              x2={WIDTH - PAD.right}
              y1={series.y(Math.min(doc.fgTarget[0], doc.fgTarget[1]))}
              y2={series.y(Math.min(doc.fgTarget[0], doc.fgTarget[1]))}
              stroke={C.fgBandEdge}
              strokeDasharray="4 4"
              strokeWidth={1}
            />
            <text
              x={WIDTH - PAD.right - 8}
              y={
                series.y(Math.max(doc.fgTarget[0], doc.fgTarget[1])) +
                Math.abs(
                  series.y(doc.fgTarget[0]) - series.y(Math.max(doc.fgTarget[0], doc.fgTarget[1]))
                ) /
                  2 +
                4
              }
              textAnchor="end"
              fontSize="11"
              fill={C.label}
            >
              Final gravity {grav(Math.min(doc.fgTarget[0], doc.fgTarget[1]))}–
              {grav(Math.max(doc.fgTarget[0], doc.fgTarget[1]))}
            </text>
          </>
        )}

        {/* Gridlines + left axis (specific gravity) */}
        {series.gridlines.map((v) => (
          <g key={v}>
            <line
              x1={PAD.left}
              x2={WIDTH - PAD.right}
              y1={series.y(v)}
              y2={series.y(v)}
              stroke={C.grid}
              strokeWidth={1}
            />
            <text
              x={PAD.left - 10}
              y={series.y(v) + 4}
              textAnchor="end"
              fontSize="12"
              fill={C.label}
            >
              {grav(v)}
            </text>
          </g>
        ))}

        {/* Axis lines */}
        <line
          x1={PAD.left}
          x2={PAD.left}
          y1={PAD.top}
          y2={HEIGHT - PAD.bottom}
          stroke={C.axis}
          strokeWidth={1}
        />
        <line
          x1={PAD.left}
          x2={WIDTH - PAD.right}
          y1={HEIGHT - PAD.bottom}
          y2={HEIGHT - PAD.bottom}
          stroke={C.axis}
          strokeWidth={1}
        />
        {tempBlock && (
          <line
            x1={WIDTH - PAD.right}
            x2={WIDTH - PAD.right}
            y1={PAD.top}
            y2={HEIGHT - PAD.bottom}
            stroke={C.axis}
            strokeWidth={1}
          />
        )}

        {/* Right axis: temperature ticks */}
        {tempBlock &&
          tempBlock.ticks.map((tick) => (
            <g key={`t-${tick.value}`}>
              <line
                x1={WIDTH - PAD.right}
                x2={WIDTH - PAD.right + 5}
                y1={tick.yPos}
                y2={tick.yPos}
                stroke={C.axis}
                strokeWidth={1}
              />
              <text
                x={WIDTH - PAD.right + 9}
                y={tick.yPos + 4}
                textAnchor="start"
                fontSize="11"
                fill={C.temp}
              >
                {tick.value}°
              </text>
            </g>
          ))}

        {/* X labels: first and last point */}
        <text x={PAD.left} y={HEIGHT - PAD.bottom + 18} textAnchor="start" fontSize="12" fill={C.label}>
          {formatAxisTime(series.tMin, series.spanMs)}
        </text>
        <text
          x={WIDTH - PAD.right}
          y={HEIGHT - PAD.bottom + 18}
          textAnchor="end"
          fontSize="12"
          fill={C.label}
        >
          {formatAxisTime(series.tMax, series.spanMs)}
        </text>

        {/* Gaps in the Tilt log: bridge the hole with a dashed, muted line so the
            reader sees "no data here" instead of a measured-looking straight
            decline. Drawn under both curves. */}
        {series.bridges.map((bridge, index) => {
          const x1 = series.x(bridge.from.ts);
          const x2 = series.x(bridge.to.ts);
          const y1 = series.y(bridge.from.sg);
          const y2 = series.y(bridge.to.sg);
          const hours = Math.max(1, Math.round((bridge.to.ts - bridge.from.ts) / 3600000));
          return (
            <g key={`gap-${index}-${bridge.from.t}`}>
              <line
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={C.curve}
                strokeOpacity={0.35}
                strokeWidth={1.5}
                strokeDasharray="5 5"
              />
              {x2 - x1 > 60 && (
                <text
                  x={(x1 + x2) / 2}
                  y={Math.min(y1, y2) - 8}
                  textAnchor="middle"
                  fontSize="11"
                  fill={C.label}
                >
                  {hours}h gap
                </text>
              )}
            </g>
          );
        })}

        {/* Temperature curve (right axis) */}
        {tempBlock && (
          <>
            {tempBlock.paths.map((pathData, index) => (
              <path
                key={`temp-${index}`}
                d={pathData}
                fill="none"
                stroke={C.temp}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            ))}
            <circle cx={tempBlock.lastX} cy={tempBlock.lastY} r={4.5} fill={C.temp} />
            <text
              x={Math.max(tempBlock.lastX - 8, PAD.left + 40)}
              y={tempBlock.lastY - 9}
              textAnchor="end"
              fontSize="12"
              fontWeight="600"
              fill={C.temp}
            >
              {tempBlock.lastTemp.toFixed(1)}°F
            </text>
          </>
        )}

        {/* Specific-gravity curve (left axis) — one path per unbroken run of readings */}
        {series.sgPaths.map((pathData, index) => (
          <path
            key={`sg-${index}`}
            d={pathData}
            fill="none"
            stroke={C.curve}
            strokeWidth={2.5}
            strokeLinejoin="round"
          />
        ))}

        {/* SG points */}
        {/* A Tilt feed logs a reading every ~15 minutes, so a dense series needs
            no per-reading markers at all — a row of outlined dots reads as beads
            on the line and hides the shape of the curve. Only the live value
            keeps a marker once the series is dense. */}
        {series.points.length <= 10
          ? series.points.map((p, i) => {
              const isLast = i === series.points.length - 1;
              return (
                <circle
                  key={`${p.t}-${i}`}
                  cx={series.x(p.ts)}
                  cy={series.y(p.sg)}
                  r={isLast ? 5.5 : 3}
                  fill={isLast ? C.curve : '#ffffff'}
                  stroke={C.curve}
                  strokeWidth={2}
                />
              );
            })
          : null}
        {series.points.length > 10 && (
          <circle
            cx={series.x(series.last.ts)}
            cy={series.y(series.last.sg)}
            r={5}
            fill={C.curve}
            stroke="#ffffff"
            strokeWidth={1.5}
          />
        )}

        {/* Last SG value */}
        <text
          x={Math.min(series.x(series.tMax) + 10, WIDTH - PAD.right - 6)}
          y={series.y(series.last.sg) + 4}
          fontSize="13"
          fontWeight="600"
          fill={C.curve}
        >
          {grav(series.last.sg)}
        </text>
        {/* Hover crosshair + per-series markers at the snapped sample */}
        {hovered && (
          <g className="gravity-chart-hover" aria-hidden="true">
            <line
              x1={hovered.x}
              x2={hovered.x}
              y1={PAD.top}
              y2={HEIGHT - PAD.bottom}
              stroke={C.axis}
              strokeDasharray="3 3"
              strokeWidth={1}
            />
            <circle
              cx={hovered.x}
              cy={hovered.ySg}
              r={4.5}
              fill={C.curve}
              stroke="#ffffff"
              strokeWidth={1.5}
            />
            {hovered.yTemp !== undefined && (
              <circle
                cx={hovered.x}
                cy={hovered.yTemp}
                r={4.5}
                fill={C.temp}
                stroke="#ffffff"
                strokeWidth={1.5}
              />
            )}
          </g>
        )}
      </svg>

        {hovered && (
          <div
            className="gravity-chart-tooltip"
            style={{
              // clamp keeps the bubble inside the chart box at either extreme
              left: `clamp(12%, ${(hovered.x / WIDTH) * 100}%, 88%)`,
              top: `${(Math.min(hovered.ySg, hovered.yTemp === undefined ? hovered.ySg : hovered.yTemp) / HEIGHT) * 100}%`,
            }}
            role="status"
          >
            <span className="gravity-chart-tooltip-time">{formatPointStamp(hovered.ts)}</span>
            <span className="gravity-chart-tooltip-row">
              <span className="gravity-chart-swatch sg" aria-hidden="true" />
              <span className="gravity-chart-tooltip-value">{grav(hovered.sg)}</span>
              <span className="gravity-chart-tooltip-unit">{inPrimary ? 'current' : 'specific'}</span>
            </span>
            {hovered.temp !== undefined && (
              <span className="gravity-chart-tooltip-row">
                <span className="gravity-chart-swatch temp" aria-hidden="true" />
                <span className="gravity-chart-tooltip-value">{hovered.temp.toFixed(1)}°F</span>
                <span className="gravity-chart-tooltip-unit">temp</span>
              </span>
            )}
          </div>
        )}
      </div>

      <div className="gravity-chart-foot">
        <span className="gravity-chart-legend">
          <span className="gravity-chart-key">
            <span className="gravity-chart-swatch sg" aria-hidden="true" />
            {sgLegendLabel}
          </span>
          {tempBlock && (
            <span className="gravity-chart-key">
              <span className="gravity-chart-swatch temp" aria-hidden="true" />
              Temperature (right)
            </span>
          )}
          {series.bridges.length > 0 && (
            <span className="gravity-chart-key">
              <span className="gravity-chart-swatch gap" aria-hidden="true" />
              No readings
            </span>
          )}
        </span>
        <span className="gravity-chart-count">
          {series.points.length} readings{doc.batch ? ` · batch ${doc.batch}` : ''}
          {stamp ? ` · last updated ${stamp}` : ''}
        </span>
      </div>
    </section>
  );
};

export default GravityChart;
