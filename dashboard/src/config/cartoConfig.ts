export type CartoBasemapStyle = 'voyager' | 'satellite' | 'dark' | 'positron';

export interface CartoStyleOption {
  id: CartoBasemapStyle;
  label: string;
  tileUrl: string;
  overlayTileUrl?: string;
  attribution: string;
  maxZoom: number;
}

const CARTO_BASEMAP_KEY = (import.meta.env.VITE_CARTO_BASEMAP_KEY as string | undefined)?.trim();

export const CARTO_STYLE_OPTIONS: CartoStyleOption[] = [
  {
    id: 'voyager',
    label: CARTO_BASEMAP_KEY ? 'CARTO Voyager' : 'Street Map',
    tileUrl: CARTO_BASEMAP_KEY
      ? `https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png?key=${encodeURIComponent(CARTO_BASEMAP_KEY)}`
      : 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
    attribution: CARTO_BASEMAP_KEY ? '&copy; OpenStreetMap &copy; CARTO' : 'Tiles &copy; Esri &mdash; World Street Map',
    maxZoom: 18,
  },
  {
    id: 'satellite',
    label: 'Satellite',
    tileUrl: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    overlayTileUrl: 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri &mdash; World Imagery &amp; Place Labels',
    maxZoom: 17,
  },
  {
    id: 'positron',
    label: CARTO_BASEMAP_KEY ? 'CARTO Positron' : 'OpenStreetMap',
    tileUrl: CARTO_BASEMAP_KEY
      ? `https://{s}.basemaps.cartocdn.com/rastertiles/light_all/{z}/{x}/{y}.png?key=${encodeURIComponent(CARTO_BASEMAP_KEY)}`
      : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: CARTO_BASEMAP_KEY ? '&copy; OpenStreetMap &copy; CARTO' : '&copy; OpenStreetMap contributors',
    maxZoom: 18,
  },
  {
    id: 'dark',
    label: CARTO_BASEMAP_KEY ? 'CARTO Dark Radar' : 'Dark Radar',
    tileUrl: CARTO_BASEMAP_KEY
      ? `https://{s}.basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}.png?key=${encodeURIComponent(CARTO_BASEMAP_KEY)}`
      : 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
    attribution: CARTO_BASEMAP_KEY ? '&copy; OpenStreetMap &copy; CARTO' : 'Tiles &copy; Esri &mdash; World Dark Gray',
    maxZoom: 16,
  },
];

export function hasCartoApiToken(): boolean {
  return Boolean(import.meta.env.VITE_CARTO_API_TOKEN?.trim() || CARTO_BASEMAP_KEY);
}

export function getBasemapConfig(style: CartoBasemapStyle = 'voyager'): CartoStyleOption {
  return CARTO_STYLE_OPTIONS.find((s) => s.id === style) ?? CARTO_STYLE_OPTIONS[0];
}

export function createGreatCirclePoints(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
  segments = 36
): Array<[number, number]> {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const toDeg = (rad: number) => (rad * 180) / Math.PI;

  const phi1 = toRad(lat1);
  const lam1 = toRad(lon1);
  const phi2 = toRad(lat2);
  const lam2 = toRad(lon2);

  const dPhi = phi2 - phi1;
  const dLam = lam2 - lam1;
  const a =
    Math.sin(dPhi / 2) * Math.sin(dPhi / 2) +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(dLam / 2) * Math.sin(dLam / 2);
  const delta = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));

  if (delta < 1e-6) {
    return [
      [lat1, lon1],
      [lat2, lon2],
    ];
  }

  const pts: Array<[number, number]> = [];
  for (let i = 0; i <= segments; i++) {
    const f = i / segments;
    const sinDelta = Math.sin(delta);
    const A = Math.sin((1 - f) * delta) / sinDelta;
    const B = Math.sin(f * delta) / sinDelta;
    const x = A * Math.cos(phi1) * Math.cos(lam1) + B * Math.cos(phi2) * Math.cos(lam2);
    const y = A * Math.cos(phi1) * Math.sin(lam1) + B * Math.cos(phi2) * Math.sin(lam2);
    const z = A * Math.sin(phi1) + B * Math.sin(phi2);
    const lat = toDeg(Math.atan2(z, Math.sqrt(x * x + y * y)));
    const lon = toDeg(Math.atan2(y, x));
    pts.push([lat, lon]);
  }
  return pts;
}
