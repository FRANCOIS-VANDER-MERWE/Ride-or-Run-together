/**
 * Static map preview of a route: Esri tiles plus the route line,
 * fitted to the route's bounding box. Shared by PLAN (route detail)
 * and NOW (lobby and recap). No interaction, it is a picture of the
 * route, drawn with the same projection helpers as the live map.
 */
import React, { useMemo, useState } from 'react';
import { Image, Text, View } from 'react-native';
import Svg, { Polyline } from 'react-native-svg';
import { tileUrl, TILE_ATTRIBUTION_LABEL } from './mapTiles';
import {
  getVisibleTiles,
  project,
  type LatLng,
} from './rideMapGeometry';

export default function RoutePreview({
  coords,
  height = 190,
}: {
  coords: LatLng[];
  height?: number;
}) {
  const [size, setSize] = useState({ w: 0, h: height });
  const fitted = useMemo(() => {
    if (coords.length === 0 || size.w === 0) return null;
    const mid: LatLng = {
      lat:
        (Math.min(...coords.map((c) => c.lat)) +
          Math.max(...coords.map((c) => c.lat))) /
        2,
      lng:
        (Math.min(...coords.map((c) => c.lng)) +
          Math.max(...coords.map((c) => c.lng))) /
        2,
    };
    for (let z = 17; z >= 10; z--) {
      const pts = coords.map((c) => project(c, mid, size, z));
      const spanX = Math.max(...pts.map((p) => p.x)) - Math.min(...pts.map((p) => p.x));
      const spanY = Math.max(...pts.map((p) => p.y)) - Math.min(...pts.map((p) => p.y));
      if (spanX <= size.w - 32 && spanY <= size.h - 32) {
        return { center: mid, zoom: z };
      }
    }
    return { center: coords[0], zoom: 10 };
  }, [coords, size]);

  const tiles = fitted ? getVisibleTiles(fitted.center, size, fitted.zoom) : [];
  const points = fitted
    ? coords
        .map((c) => {
          const s = project(c, fitted.center, size, fitted.zoom);
          return `${s.x},${s.y}`;
        })
        .join(' ')
    : '';
  const startPt =
    fitted && coords.length > 0
      ? project(coords[0], fitted.center, size, fitted.zoom)
      : null;
  const endPt =
    fitted && coords.length > 1
      ? project(coords[coords.length - 1], fitted.center, size, fitted.zoom)
      : null;

  return (
    <View
      className="overflow-hidden rounded-2xl border border-line bg-panel"
      style={{ height }}
      onLayout={(e) =>
        setSize({ w: e.nativeEvent.layout.width, h: height })
      }
    >
      {tiles.map((t) => (
        <Image
          key={t.key}
          source={{ uri: tileUrl(fitted!.zoom, t.column, t.row) }}
          style={{
            position: 'absolute',
            left: t.left,
            top: t.top,
            width: 256,
            height: 256,
          }}
        />
      ))}
      {fitted && coords.length > 1 && (
        <Svg
          width={size.w}
          height={size.h}
          style={{ position: 'absolute', left: 0, top: 0 }}
        >
          <Polyline
            points={points}
            fill="none"
            stroke="#34D399"
            strokeWidth={4}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </Svg>
      )}
      {startPt && (
        <View
          className="absolute h-4 w-4 rounded-full border-2 border-white"
          style={{ left: startPt.x - 8, top: startPt.y - 8, backgroundColor: '#34D399' }}
        />
      )}
      {endPt && (
        <View
          className="absolute h-4 w-4 rounded-full border-2 border-white"
          style={{ left: endPt.x - 8, top: endPt.y - 8, backgroundColor: '#F87171' }}
        />
      )}
      <Text className="absolute bottom-1 right-2 font-mono text-[9px] text-black/60">
        {TILE_ATTRIBUTION_LABEL}
      </Text>
    </View>
  );
}
