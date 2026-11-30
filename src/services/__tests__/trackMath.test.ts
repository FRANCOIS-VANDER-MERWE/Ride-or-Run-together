import { describe, expect, it } from 'vitest';
import { summarizeTrack, type TrackPoint } from '../trackMath';

function pt(i: number, over: Partial<TrackPoint> = {}): TrackPoint {
  return {
    lat: 33.95,
    lng: -83.35 + i * 0.0002,
    altitudeM: 200,
    speedMps: 3.7,
    recordedAt: new Date(1700000000000 + i * 5000).toISOString(),
    ...over,
  };
}

describe('summarizeTrack', () => {
  it('returns null under 2 points', () => {
    expect(summarizeTrack([pt(0)])).toBeNull();
  });
  it('sums distance, moving time, avg and max', () => {
    const pts = Array.from({ length: 20 }, (_, i) => pt(i));
    const s = summarizeTrack(pts)!;
    expect(s.distanceM).toBeGreaterThan(330);
    expect(s.distanceM).toBeLessThan(375);
    expect(s.movingS).toBe(95);
    expect(s.elapsedS).toBe(95);
    expect(s.avgSpeedMps).toBeGreaterThan(3.4);
    expect(s.avgSpeedMps).toBeLessThan(4.0);
    expect(s.maxSpeedMps).toBe(3.7);
  });
  it('ignores a stopped stretch for moving time', () => {
    const pts = Array.from({ length: 10 }, (_, i) => pt(i));
    for (let i = 10; i < 20; i++) {
      pts.push(
        pt(9, {
          recordedAt: new Date(1700000000000 + i * 5000).toISOString(),
        })
      );
    }
    const s = summarizeTrack(pts)!;
    expect(s.movingS).toBe(45);
    expect(s.elapsedS).toBe(95);
  });
  it('accumulates elevation gain past the noise threshold', () => {
    const pts = Array.from({ length: 11 }, (_, i) =>
      pt(i, { altitudeM: 200 + i * 3 })
    );
    const s = summarizeTrack(pts)!;
    expect(s.elevationGainM).toBe(30);
  });
});
