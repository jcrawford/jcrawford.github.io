import React, { useEffect, useMemo, useRef, useState } from 'react';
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

/**
 * Constant horizontal scale. The chart is a timeline, not a fit-to-width plot:
 * every hour is always PX_PER_HOUR wide, so the component keeps a fixed size and
 * the history pans behind it instead of being squashed to fit. At 26 px/hour the
 * 610-unit plot area shows roughly a day at a glance.
 */
const PX_PER_HOUR = 26;
const MS_PER_HOUR = 3600 * 1000;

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

/** Widest legal pan for a document at the fixed time scale. */
function maxPanFor(doc: GravityDoc | null): number {
  if (!doc) return 0;
  const stamps = doc.points
    .map((p) => new Date(p.t).getTime())
    .filter((ts) => Number.isFinite(ts));
  if (stamps.length < 2) return 0;
  const contentW = (Math.max(...stamps) - Math.min(...stamps)) * (PX_PER_HOUR / MS_PER_HOUR);
  return Math.max(0, contentW - (WIDTH - PAD.left - PAD.right));
}

const GravityChart: React.FC<GravityChartProps> = ({
  dataUrl,
  title = 'Gravity Activity',
  stage = 'primary',
}) => {
  const rawId = React.useId();
  const clipId = `gravity-plot-clip-${rawId.replace(/[:]/g, '')}`;
  const [doc, setDoc] = useState<GravityDoc | null>(null);
  const [failed, setFailed] = useState(false);
  // Pointer hover is a desktop affordance only: touch pointers never set this,
  // so phones and tablets keep the plain chart.
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  /**
   * How far back the timeline is scrolled, in user units. 0 = the live edge:
   * the newest reading sits against the right axis. Positive values walk back
   * into the history; the content itself never changes scale.
   */
  const [pan, setPan] = useState(0);
  const [dragging, setDragging] = useState(false);
  const plotRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ startClientX: number; startPan: number } | null>(null);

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

  // Horizontal trackpad/shift-wheel panning. Registered natively so the wheel
  // event can be cancelled (React's synthetic handler is passive) — without that
  // the page scrolls while the timeline also moves.
  useEffect(() => {
    const element = plotRef.current;
    if (!element) return undefined;
    const onWheel = (event: WheelEvent) => {
      const limit = maxPanFor(doc);
      if (limit <= 0) return;
      const horizontal =
        Math.abs(event.deltaX) > Math.abs(event.deltaY)
          ? event.deltaX
          : event.shiftKey
            ? event.deltaY
            : 0;
      if (!horizontal) return;
      event.preventDefault();
      const box = element.getBoundingClientRect();
      const perUnit = WIDTH / Math.max(box.width, 1);
      setPan((current) => Math.min(Math.max(current - horizontal * perUnit, 0), limit));
      setHoverIdx(null);
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [doc]);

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

    const plotW = WIDTH - PAD.left - PAD.right;
    const plotH = HEIGHT - PAD.top - PAD.bottom;

    // Constant time scale: pxPerHour never adapts to how much history exists.
    const scale = PX_PER_HOUR / MS_PER_HOUR;
    const contentW = Math.max((tMax - tMin) * scale, 1);
    const maxPan = Math.max(0, contentW - plotW);
    const panX = Math.min(Math.max(pan, 0), maxPan);

    // Short histories sit flush left. Once the log is longer than the frame the
    // timeline is laid out left-to-right at the fixed scale and scrolled: pan 0
    // means scroll = maxPan, i.e. the live edge is against the right axis, and
    // increasing pan walks back into the past.
    const scroll = maxPan - panX;
    const x =
      contentW <= plotW
        ? (ts: number) => PAD.left + (ts - tMin) * scale
        : (ts: number) => PAD.left + (ts - tMin) * scale - scroll;

    const y = (sg: number) => PAD.top + plotH - ((sg - yMin) / Math.max(yMax - yMin, 0.001)) * plotH;

    // Time domain currently inside the frame, for axis labels and time ticks.
    const leftTs = Math.min(Math.max(tMin + scroll / scale, tMin), tMax);
    const rightTs = Math.min(tMin + (scroll + plotW) / scale, tMax);
    const visibleSpanMs = Math.max(rightTs - leftTs, MS_PER_HOUR);

    const timeTicks: Array<{ ts: number; xPos: number }> = [];
    const tickStepMs = 6 * MS_PER_HOUR;
    for (
      let tick = Math.ceil(leftTs / tickStepMs) * tickStepMs;
      tick <= rightTs;
      tick += tickStepMs
    ) {
      timeTicks.push({ ts: tick, xPos: x(tick) });
    }

    const gridlines: number[] = [];
    const step = 0.01;
    for (let v = Math.ceil(yMin / step) * step; v <= yMax + 1e-9; v += step) {
      gridlines.push(Number(v.toFixed(4)));
    }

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
      totalPoints: points.length,
      bridgeNotes: bridges.map((bridge) => {
        const hours = Math.max(1, Math.round((bridge.to.ts - bridge.from.ts) / 3600000));
        return {
          key: `note-${bridge.from.t}`,
          hours,
          from: formatPointStamp(bridge.from.ts),
          to: formatPointStamp(bridge.to.ts),
        };
      }),
      sgSegments,
      sgPaths: sgSegments.map((segment) => toPath(segment, (p) => y(p.sg))),
      bridges,
      gridlines,
      timeTicks,
      x,
      y,
      yMin,
      yMax,
      visibleSpanMs,
      leftTs,
      rightTs,
      plotW,
      contentW,
      maxPan,
      panX,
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
  }, [doc, pan]);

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
    series.maxPan > 0 ? `, timeline pannable back ${Math.round((series.contentW - series.plotW) / PX_PER_HOUR)} hours` : '',
  ].join('');

  const plotBoxWidth = (element: HTMLElement) => element.getBoundingClientRect().width;
  const setPanClamped = (value: number) =>
    setPan(Math.min(Math.max(value, 0), series.maxPan));

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (series.maxPan <= 0) return;
    dragRef.current = { startClientX: event.clientX, startPan: series.panX };
    setDragging(true);
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const target = event.currentTarget;
    if (drag) {
      const perUnit = WIDTH / Math.max(plotBoxWidth(target), 1);
      setPanClamped(drag.startPan + (event.clientX - drag.startClientX) * perUnit);
      return;
    }
    if (event.pointerType !== 'mouse') return;
    const box = target.getBoundingClientRect();
    if (!box.width) return;
    const userX = ((event.clientX - box.left) / box.width) * WIDTH;
    // Clamp into the plotted band so hovering the axis gutters still reads the
    // nearest sample instead of blanking the tooltip.
    const clampedX = Math.min(Math.max(userX, PAD.left), WIDTH - PAD.right);
    let nearest: number | null = null;
    let bestDelta = Number.POSITIVE_INFINITY;
    series.hoverPoints.forEach((point, index) => {
      if (point.x < PAD.left - 2 || point.x > WIDTH - PAD.right + 2) return;
      const delta = Math.abs(point.x - clampedX);
      if (delta < bestDelta) {
        bestDelta = delta;
        nearest = index;
      }
    });
    setHoverIdx(nearest);
  };

  const endDrag = () => {
    dragRef.current = null;
    setDragging(false);
  };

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

      {/* Fixed-size frame; the timeline pans behind it. Drag with a mouse, swipe
          on touch, trackpad-wheel horizontally, or use the scrollbar below. On
          load the view sits at the live edge (newest reading at the right). */}
      <div
        ref={plotRef}
        className={`gravity-chart-plot${dragging ? ' is-dragging' : ''}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onPointerLeave={() => {
          endDrag();
          setHoverIdx(null);
        }}
      >
      <svg
        className="gravity-chart-svg"
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={axisLabel}
        preserveAspectRatio="xMidYMid meet"
      >
        <defs>
          <clipPath id={clipId}>
            <rect x={PAD.left} y={PAD.top} width={series.plotW} height={HEIGHT - PAD.top - PAD.bottom} />
          </clipPath>
        </defs>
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

        {/* Vertical time gridlines every 6 hours — orientation while panning */}
        {series.timeTicks.map((tick) => (
          <line
            key={`tt-${tick.ts}`}
            x1={tick.xPos}
            x2={tick.xPos}
            y1={PAD.top}
            y2={HEIGHT - PAD.bottom}
            stroke={C.grid}
            strokeWidth={1}
          />
        ))}

        {/* X labels describe the visible span, not the whole history */}
        <text x={PAD.left} y={HEIGHT - PAD.bottom + 18} textAnchor="start" fontSize="12" fill={C.label}>
          {formatAxisTime(series.leftTs, series.visibleSpanMs)}
        </text>
        <text
          x={WIDTH - PAD.right}
          y={HEIGHT - PAD.bottom + 18}
          textAnchor="end"
          fontSize="12"
          fill={C.label}
        >
          {formatAxisTime(series.rightTs, series.visibleSpanMs)}
        </text>

        {/* Everything that belongs to the timeline is clipped to the plot area,
            so panning slides history under the fixed axes instead of spilling. */}
        <g clipPath={`url(#${clipId})`}>
          {/* Gaps in the Tilt log: bridge the hole with a dashed, muted line so
              the reader sees "no data here" instead of a measured-looking
              straight decline. */}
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

          {/* Current-gravity curve (left axis) — one path per unbroken run */}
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

          {/* Live value label */}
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
        </g>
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

      {/* Scrollbar for the timeline: the thumb is the visible window, the track
          is the whole log. Draggable, and clicking the track jumps there. */}
      {series.maxPan > 0 && (
        <div
          className="gravity-chart-scrollbar"
          role="scrollbar"
          aria-label="Gravity history position"
          aria-orientation="horizontal"
          aria-valuemin={0}
          aria-valuemax={Math.round(series.maxPan)}
          aria-valuenow={Math.round(series.panX)}
          onPointerDown={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            const ratio = Math.min(Math.max((event.clientX - box.left) / Math.max(box.width, 1), 0), 1);
            const target = ratio * series.maxPan;
            setPanClamped(target);
            dragRef.current = { startClientX: event.clientX, startPan: target };
            setDragging(true);
            event.currentTarget.setPointerCapture?.(event.pointerId);
          }}
          onPointerMove={(event) => {
            const drag = dragRef.current;
            if (!drag) return;
            const width = event.currentTarget.getBoundingClientRect().width;
            const delta = ((event.clientX - drag.startClientX) / Math.max(width, 1)) * series.maxPan;
            setPanClamped(drag.startPan + delta);
          }}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          <span
            className="gravity-chart-scrollbar-thumb"
            style={{
              width: `${Math.max((series.plotW / series.contentW) * 100, 8)}%`,
              left: `${series.maxPan > 0 ? (series.panX / series.maxPan) * (100 - Math.max((series.plotW / series.contentW) * 100, 8)) : 0}%`,
            }}
          />
        </div>
      )}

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
          {series.totalPoints} readings{stamp ? ` · last updated ${stamp}` : ''}
          {series.maxPan > 0 ? ' · drag or scroll to see the past' : ''}
        </span>
      </div>

      {/* Name the hole instead of leaving it to be guessed at: a wide span of
          empty plot is the Tilt log being offline, not lost data. */}
      {series.bridgeNotes.map((note) => (
        <p key={note.key} className="gravity-chart-gapnote">
          No Tilt readings {note.from} → {note.to} ({note.hours}h) — the logger was offline, so
          there is nothing to plot there.
        </p>
      ))}
    </section>
  );
};

export default GravityChart;
