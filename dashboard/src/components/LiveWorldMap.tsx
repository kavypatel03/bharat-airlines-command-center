import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { Layers, LocateFixed, Plane, Radio } from 'lucide-react';
import {
  CARTO_STYLE_OPTIONS,
  createGreatCirclePoints,
  getBasemapConfig,
  hasCartoApiToken,
  type CartoBasemapStyle,
} from '../config/cartoConfig.js';

interface MapAirport {
  iata: string;
  city: string;
  lat: number;
  lon: number;
  weatherProfile?: { currentCondition: string; delayRiskPct: number; windKnots?: number };
}

interface MapRoute {
  routeCode: string;
  originIata: string;
  destinationIata: string;
  competitors?: Array<{ airline: string; flightNumber: string; departureTimeLocal: string }>;
}

interface MapFlight {
  flightNumber: string;
  routeCode: string;
  originIata: string;
  destinationIata: string;
  aircraftRegistration: string;
  aircraftModel: string;
  status: string;
  progressPct: number;
  currentLat?: number;
  currentLon?: number;
}

export const LiveWorldMap: React.FC<{
  airports: MapAirport[];
  routes: MapRoute[];
  flights: MapFlight[];
  activeHubs: string[];
  showCompetitors?: boolean;
  darkMode?: boolean;
}> = ({ airports, routes, flights, activeHubs, showCompetitors = true, darkMode = false }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const overlayLayerRef = useRef<L.TileLayer | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);

  const [basemap, setBasemap] = useState<CartoBasemapStyle>(darkMode ? 'dark' : 'voyager');
  const [selectedHub, setSelectedHub] = useState<string>('ALL');

  const cartoConfigured = useMemo(() => hasCartoApiToken(), []);

  useEffect(() => {
    setBasemap(darkMode ? 'dark' : 'voyager');
  }, [darkMode]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;
    const map = L.map(el, {
      center: [24.5, 62.0],
      zoom: 3,
      minZoom: 2,
      maxZoom: 12,
      worldCopyJump: true,
      zoomControl: false,
    });

    L.control.zoom({ position: 'bottomright' }).addTo(map);

    const cfg = getBasemapConfig(basemap);
    const tiles = L.tileLayer(cfg.tileUrl, {
      attribution: cfg.attribution,
      maxZoom: cfg.maxZoom,
    }).addTo(map);

    tileLayerRef.current = tiles;
    overlayLayerRef.current = cfg.overlayTileUrl
      ? L.tileLayer(cfg.overlayTileUrl, { maxZoom: cfg.maxZoom }).addTo(map)
      : null;
    layerGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    const timer = setTimeout(() => map.invalidateSize(), 250);
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(el);

    return () => {
      clearTimeout(timer);
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      overlayLayerRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!mapRef.current || !tileLayerRef.current) return;
    const cfg = getBasemapConfig(basemap);
    tileLayerRef.current.remove();
    overlayLayerRef.current?.remove();
    tileLayerRef.current = L.tileLayer(cfg.tileUrl, {
      attribution: cfg.attribution,
      maxZoom: cfg.maxZoom,
    }).addTo(mapRef.current);
    overlayLayerRef.current = cfg.overlayTileUrl
      ? L.tileLayer(cfg.overlayTileUrl, { maxZoom: cfg.maxZoom }).addTo(mapRef.current)
      : null;
  }, [basemap]);

  useEffect(() => {
    const group = layerGroupRef.current;
    if (!group) return;
    group.clearLayers();

    const apMap = new Map(airports.map((a) => [a.iata, a]));
    const isDarkTiles = basemap === 'dark' || basemap === 'satellite';

    for (const r of routes) {
      const o = apMap.get(r.originIata);
      const d = apMap.get(r.destinationIata);
      if (!o || !d) continue;

      const focused =
        selectedHub === 'ALL' || r.originIata === selectedHub || r.destinationIata === selectedHub;
      const gcPts = createGreatCirclePoints(o.lat, o.lon, d.lat, d.lon, 36);

      L.polyline(gcPts, {
        color: focused ? (isDarkTiles ? '#F6E2A8' : '#47143D') : 'rgba(150, 120, 145, 0.32)',
        weight: focused ? 2.6 : 1.3,
        opacity: focused ? 0.88 : 0.45,
      })
        .bindPopup(
          `<div style="font-family:'Plus Jakarta Sans',sans-serif;min-width:190px;">
            <strong style="color:#47143D;">Bharat Corridor ${r.routeCode}</strong><br/>
            <span style="font-size:11px;">Competitors: ${
              r.competitors?.map((c) => `${c.airline} ${c.flightNumber} (${c.departureTimeLocal})`).join(', ') || 'Direct Monopoly'
            }</span>
          </div>`
        )
        .addTo(group);

      if (showCompetitors && r.competitors && r.competitors.length > 0 && focused) {
        const compPts = gcPts.map(([la, lo]) => [la + 0.55, lo + 0.35] as [number, number]);
        L.polyline(compPts, {
          color: '#C9A24B',
          weight: 1.5,
          dashArray: '5, 6',
          opacity: 0.72,
        }).addTo(group);
      }
    }

    for (const ap of airports) {
      const isHub = activeHubs.includes(ap.iata);
      const isSel = selectedHub === ap.iata;

      if (isHub) {
        L.circleMarker([ap.lat, ap.lon], {
          radius: isSel ? 16 : 13,
          color: '#C9A24B',
          weight: 1.5,
          fillColor: '#C9A24B',
          fillOpacity: 0.18,
        }).addTo(group);
      }

      L.circleMarker([ap.lat, ap.lon], {
        radius: isHub ? 7.5 : 5,
        fillColor: isHub ? '#F6E2A8' : '#47143D',
        color: isHub ? '#47143D' : '#C9A24B',
        weight: 2,
        fillOpacity: 0.96,
      })
        .bindTooltip(`${ap.iata} · ${ap.city}${isHub ? ' (HUB)' : ''}`, { direction: 'top' })
        .bindPopup(
          `<div style="font-family:'Plus Jakarta Sans',sans-serif;">
            <strong style="color:#47143D;">${ap.city} (${ap.iata})</strong><br/>
            <span style="font-size:11px;">Role: <b>${isHub ? 'Primary Hub Bank' : 'Spoke Gateway'}</b></span><br/>
            <span style="font-size:11px;">Weather: ${ap.weatherProfile?.currentCondition ?? 'Clear'} (Delay Risk ${ap.weatherProfile?.delayRiskPct ?? 4}%)</span>
          </div>`
        )
        .on('click', () => setSelectedHub(ap.iata))
        .addTo(group);
    }

    for (const f of flights) {
      if (f.status !== 'IN_AIR' && f.status !== 'BOARDING') continue;
      const o = apMap.get(f.originIata);
      const lat = f.currentLat ?? o?.lat;
      const lon = f.currentLon ?? o?.lon;
      if (lat === undefined || lon === undefined) continue;

      const badgeColor = f.status === 'IN_AIR' ? '#47143D' : '#9C6B19';
      const icon = L.divIcon({
        className: 'bh-plane-marker',
        html: `<div style="background:${badgeColor};color:#F6E2A8;border:1.5px solid #C9A24B;border-radius:999px;padding:2px 7px;font-size:10px;font-weight:700;white-space:nowrap;box-shadow:0 4px 12px rgba(0,0,0,0.4);">✈ ${f.flightNumber}</div>`,
        iconSize: [72, 22],
        iconAnchor: [36, 11],
      });

      L.marker([lat, lon], { icon })
        .bindPopup(
          `<div style="font-family:'Plus Jakarta Sans',sans-serif;">
            <strong style="color:#47143D;">${f.flightNumber} (${f.routeCode})</strong><br/>
            <span style="font-size:11px;">Tail: ${f.aircraftRegistration} · ${f.aircraftModel}</span><br/>
            <span style="font-size:11px;">Phase: <b>${f.status}</b> (${f.progressPct}%)</span>
          </div>`
        )
        .addTo(group);
    }
  }, [airports, routes, flights, activeHubs, showCompetitors, basemap, selectedHub]);

  const focusAirport = (iata: string) => {
    setSelectedHub(iata);
    if (!mapRef.current) return;
    if (iata === 'ALL') {
      mapRef.current.flyTo([24.5, 62.0], 3, { duration: 0.7 });
      return;
    }
    const ap = airports.find((a) => a.iata === iata);
    if (ap) {
      mapRef.current.flyTo([ap.lat, ap.lon], 5, { duration: 0.7 });
    }
  };

  const airborneCount = flights.filter((f) => f.status === 'IN_AIR').length;

  return (
    <div className="relative isolate z-0 rounded-2xl overflow-hidden border border-[#C9A24B]/45 shadow-lg">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 bg-[#280B22] text-[#F8F3E8] border-b border-[#C9A24B]/30 text-[11px]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#2D6A4F]/30 border border-[#58B987]/50 text-[#58B987] font-semibold">
            <Radio className="w-3 h-3 animate-pulse" />
            {cartoConfigured ? 'Live GIS Radar Active' : 'Open World Tiles Active'}
          </span>
          <span className="inline-flex items-center gap-1 text-[#F6E2A8] font-mono-code font-semibold">
            <Plane className="w-3.5 h-3.5 text-[#C9A24B]" /> {airborneCount} Airborne · {routes.length} Great-Circle Routes
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="hidden sm:flex items-center gap-1 mr-2">
            <button
              type="button"
              onClick={() => focusAirport('ALL')}
              className={`px-2 py-0.5 rounded-md font-semibold transition ${
                selectedHub === 'ALL' ? 'bg-[#C9A24B] text-[#280B22]' : 'bg-white/10 hover:bg-white/20'
              }`}
            >
              <LocateFixed className="w-3 h-3 inline mr-0.5" /> Network
            </button>
            {activeHubs.map((hub) => (
              <button
                key={hub}
                type="button"
                onClick={() => focusAirport(hub)}
                className={`px-2 py-0.5 rounded-md font-mono-code font-semibold transition ${
                  selectedHub === hub ? 'bg-[#C9A24B] text-[#280B22]' : 'bg-white/10 hover:bg-white/20'
                }`}
              >
                {hub}
              </button>
            ))}
          </div>

          <Layers className="w-3.5 h-3.5 text-[#C9A24B]" />
          {CARTO_STYLE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setBasemap(opt.id)}
              className={`px-2 py-0.5 rounded-md transition font-semibold ${
                basemap === opt.id ? 'bg-[#C9A24B] text-[#280B22]' : 'bg-white/10 hover:bg-white/20'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div ref={containerRef} className="w-full h-[380px] z-0 bg-[#1A0616]" />
    </div>
  );
};
