/**
 * Pure track math for the NOW recap: turns a rider's recorded
 * location pings into distance, moving time, speeds, and elevation
 * gain. Kept free of Supabase imports so it can be unit-tested
 * directly, the same reason rideMapGeometry is its own module.
 */
export interface TrackPoint {
  lat: number;
  lng: number;
  altitudeM: number | null;
  speedMps: number | null;
  recordedAt: string;
}

export interface TrackSummary {
  distanceM: number;
  movingS: number;
  elapsedS: number;
  avgSpeedMps: number;
  maxSpeedMps: number;
  elevationGainM: number | null;
}

function haversineMeters(a: TrackPoint, b: TrackPoint): number {
  const R = 6371000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) *
      Math.cos((b.lat * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/**
 * Recap numbers from a recorded track. Segments under 3 m are GPS
 * jitter and over 200 m are gaps or jumps; both stay out of the
 * distance, the same filter the live ride screen uses. Moving time
 * counts only segments where the rider was actually moving, with
 * long gaps capped. Elevation gain uses a 2 m commit threshold so
 * altitude noise does not count as climbing, while gradual climbs
 * still accumulate. Max speed prefers the GPS-reported speeds and
 * falls back to segment speeds under a sanity cap.
 */
export function summarizeTrack(points: TrackPoint[]): TrackSummary | null {
  if (points.length < 2) return null;
  let distanceM = 0;
  let movingS = 0;
  let recordedMax = 0;
  let segmentMax = 0;
  let hasRecordedSpeed = false;
  for (const p of points) {
    if (p.speedMps != null) {
      hasRecordedSpeed = true;
      recordedMax = Math.max(recordedMax, p.speedMps);
    }
  }
  let elevationGainM = 0;
  let baseAlt: number | null = null;
  let hasAltitude = false;
  for (const p of points) {
    if (p.altitudeM == null) continue;
    hasAltitude = true;
    if (baseAlt === null) {
      baseAlt = p.altitudeM;
      continue;
    }
    const d = p.altitudeM - baseAlt;
    if (d > 2) {
      elevationGainM += d;
      baseAlt = p.altitudeM;
    } else if (d < 0) {
      baseAlt = p.altitudeM;
    }
  }
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const segM = haversineMeters(a, b);
    const dtS = (Date.parse(b.recordedAt) - Date.parse(a.recordedAt)) / 1000;
    if (segM < 3 || segM > 200 || dtS <= 0) continue;
    distanceM += segM;
    const segSpeed = segM / dtS;
    if (segSpeed <= 25) segmentMax = Math.max(segmentMax, segSpeed);
    if (dtS <= 30 && segSpeed >= 0.5) movingS += dtS;
  }
  const elapsedS = Math.max(
    0,
    (Date.parse(points[points.length - 1].recordedAt) -
      Date.parse(points[0].recordedAt)) /
      1000
  );
  return {
    distanceM,
    movingS,
    elapsedS,
    avgSpeedMps: movingS > 0 ? distanceM / movingS : 0,
    maxSpeedMps: hasRecordedSpeed ? recordedMax : segmentMax,
    elevationGainM: hasAltitude ? elevationGainM : null,
  };
}
