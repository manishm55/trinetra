import React, { useEffect, useRef } from 'react';
import { X, MapPin, Crosshair, Layers, Ruler, Radio } from 'lucide-react';
import L from 'leaflet';
(window as any).L = L;
import 'leaflet/dist/leaflet.css';
import 'leaflet.heat';
import 'leaflet.marker.slideto';

import { Station, BearingData, TriangulationResult } from '../types';
import { generatePolarPlotSVG } from '../utils/polarPlot';
import { apiUrl } from '../utils/api';
import { calculateGDOP } from '../utils/triangulation_utils';

// Fix for default markers in Leaflet with Vite
delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon-2x.png',
  iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon.png',
  shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-shadow.png',
});

const DISTINCT_COLORS = [
  '#3b82f6', // blue-500
  '#ef4444', // red-500
  '#10b981', // emerald-500
  '#f59e0b', // amber-500
  '#8b5cf6', // violet-500
  '#ec4899', // pink-500
  '#06b6d4', // cyan-500
  '#f97316', // orange-500
];

interface MapProps {
  stations: Station[];
  bearings: BearingData[];
  results: TriangulationResult[];
  isConnected: boolean;
  autoFit?: boolean;
  isPlayback?: boolean;
  analyticsMarkers?: { latitude: number; longitude: number; label?: string }[];
  heatmapData?: any[];
  transmitterTrails?: any[];
  annotations?: any[];
  persistentLabels?: any[];
  stationHealthMap?: Record<number, string>;
  token?: string;
  user?: any;
  onFixClick?: (fix: any) => void;
  isSelectingLocation?: boolean;
  onLocationSelected?: (lat: number, lon: number) => void;
  spatialQueryCircle?: { latitude: number; longitude: number; radius: number } | null;
  spatialQueryPolygon?: { lat: number; lng: number }[] | null;
  isDrawingPolygon?: boolean;
  onPolygonVertex?: (lat: number, lng: number) => void;
  onPolygonComplete?: () => void;
  onResetMap?: () => void;
  selectedBatchResultId?: string | null;
  selfLocData?: {
    refs: any[],
    bearings: BearingData[],
    lastResult: TriangulationResult | null,
    sessionResults?: TriangulationResult[],
    recordedBearings?: BearingData[],
    excludedTimestamps?: Set<number>,
    playbackStep?: number
  } | null;
  showControls?: boolean;
  filterOnlyThreePlusStations?: boolean;
  onToggleFilterOnlyThreePlusStations?: (active: boolean) => void;
}

// Helper function to calculate destination point given start, bearing, and distance
// Uses the haversine formula for accurate geodetic calculations
function calculateDestination(
  lat: number,
  lon: number,
  bearing: number,
  distanceKm: number
): { lat: number; lon: number } {
  const R = 6371; // Earth's radius in km
  const bearingRad = (bearing * Math.PI) / 180;
  const latRad = (lat * Math.PI) / 180;
  const lonRad = (lon * Math.PI) / 180;

  const destLatRad = Math.asin(
    Math.sin(latRad) * Math.cos(distanceKm / R) +
    Math.cos(latRad) * Math.sin(distanceKm / R) * Math.cos(bearingRad)
  );

  const destLonRad =
    lonRad +
    Math.atan2(
      Math.sin(bearingRad) * Math.sin(distanceKm / R) * Math.cos(latRad),
      Math.cos(distanceKm / R) - Math.sin(latRad) * Math.sin(destLatRad)
    );

  return {
    lat: (destLatRad * 180) / Math.PI,
    lon: (destLonRad * 180) / Math.PI,
  };
}

function calculateBearing(startLat: number, startLon: number, destLat: number, destLon: number): number {
  const toRad = Math.PI / 180;
  const toDeg = 180 / Math.PI;
  const lat1 = startLat * toRad;
  const lat2 = destLat * toRad;
  const dLon = (destLon - startLon) * toRad;

  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  const brng = Math.atan2(y, x) * toDeg;
  return (brng + 360) % 360;
}

function checkStationIsUsed(res: any, stationId: any, matchingMeas: any): boolean {
  if (matchingMeas && typeof matchingMeas.is_outlier === 'boolean') {
    return !matchingMeas.is_outlier;
  }

  const raw = res.stations_used || res.stationsUsed || res.participating_stations || res.participatingStations;
  if (!raw) return true;

  let usedIds: number[] = [];
  if (Array.isArray(raw)) {
    usedIds = raw.map((s: any) => Number(typeof s === 'object' ? (s.station_id || s.id || s) : s)).filter((n: number) => !isNaN(n));
  } else if (typeof raw === 'string' && raw.trim() !== '') {
    const trimmed = raw.trim();
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      try { usedIds = JSON.parse(trimmed).map((s: any) => Number(s)).filter((n: number) => !isNaN(n)); } catch (e) {}
    } else {
      usedIds = trimmed.split(/\s+/).map(s => Number(s)).filter((n: number) => !isNaN(n));
    }
  }

  if (usedIds.length === 0) return true;
  const sIdNum = Number(stationId);
  return usedIds.includes(sIdNum);
}

function getStationCount(res: any): number {
  if (!res) return 0;
  let count = 0;
  const raw = res.stations_used || res.stationsUsed || res.participating_stations || res.participatingStations;
  if (Array.isArray(raw)) {
    count = raw.map((s: any) => Number(typeof s === 'object' ? (s.station_id || s.id || s) : s)).filter((n: number) => !isNaN(n)).length;
  } else if (typeof raw === 'string' && raw.trim() !== '') {
    const trimmed = raw.trim();
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      try { count = JSON.parse(trimmed).length; } catch (e) {}
    } else {
      count = trimmed.split(/\s+/).filter(Boolean).length;
    }
  }
  const bearings = res.bearingMeasurements || res.bearings;
  if (bearings) {
    try {
      const bArr = typeof bearings === 'string' ? JSON.parse(bearings) : bearings;
      if (Array.isArray(bArr)) {
        const unique = new Set(bArr.map((b: any) => b.station_id ?? b.stationId).filter((id: any) => id !== undefined && id !== null));
        count = Math.max(count, unique.size);
      }
    } catch (e) {}
  }
  return count;
}

/**
 * Generates high-fidelity HTML for GDOP and geometry quality section in map popups.
 * If qualityMetrics are missing, it attempts to calculate them from the result's bearings.
 */
function generateGDOPHtml(res: TriangulationResult): string {
  if (!res) return '';
  let qm = res.qualityMetrics;

  // Recovery: If quality metrics are missing or zero but bearings are available, calculate them
  if ((!qm || qm.gdop === 0) && res.bearingMeasurements && res.bearingMeasurements.length >= 2) {
    qm = calculateGDOP(
      res.estimatedLocation.latitude,
      res.estimatedLocation.longitude,
      res.bearingMeasurements.map((b: any) => ({
        latitude: b.latitude,
        longitude: b.longitude,
        radioBearing: b.radioBearing
      }))
    );
  }

  if (!qm) return '';

  const g = qm.gdop;
  const ca = qm.crossAngle;

  // Use professional color palette for quality levels
  const gdopColor = g < 2 ? '#10b981' : g < 4 ? '#3b82f6' : g < 6 ? '#f59e0b' : '#ef4444';
  const gdopLabel = g < 2 ? 'Excellent' : g < 4 ? 'Good' : g < 6 ? 'Fair' : 'Poor';
  const caColor = ca >= 30 ? '#10b981' : ca >= 15 ? '#f59e0b' : '#ef4444';

  return `
    <div style="margin-top:6px; padding-top:6px; border-top:1px solid rgba(255,255,255,0.1);">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:2px;">
        <span class="text-gray-500" style="font-size:9px; font-weight:800; text-transform:uppercase; letter-spacing:0.1em;">Geometry Quality</span>
        <span style="font-size:8px; font-weight:800; color:${gdopColor}; background:${gdopColor}20; padding:1px 6px; border-radius:8px;">${gdopLabel}</span>
      </div>
      <div style="display:flex; gap:8px; font-size:10px;">
        <span class="text-gray-600">GDOP: <b style="color:${gdopColor}">${(g !== null && g !== undefined) ? g.toFixed(2) : 'N/A'}</b></span>
        <span class="text-gray-600">X-Angle: <b style="color:${caColor}">${(ca !== null && ca !== undefined) ? ca.toFixed(1) : 'N/A'}°</b></span>
      </div>
    </div>`;
}

/**
 * KrakenMap Component
 * 
 * The core visualization component for the KrakenRF system.
 * Renders the primary Leaflet map with multiple data layers:
 * 
 * Layers:
 * - Stations: Interactive markers with DOAs, health status, and tooltips.
 * - Bearings: Lines of Bearing (LOBs) pointing towards signal sources.
 * - Heatmap: Probabilistic density map of estimated emitter locations.
 * - Targets: High-confidence triangulation fixes (triangles).
 * - Confidence: Ellipses indicating the margin of error (95% confidence).
 * 
 * Features:
 * - Satellite/Street toggle
 * - Heatmap accumulation mode
 * - Auto-fit bounds
 * - Custom specific styling (Green/Orange/Red confidence)
 */
const KrakenMap: React.FC<MapProps> = ({
  stations, bearings, results, isConnected, autoFit = false,
  isPlayback = false, analyticsMarkers = [], heatmapData = [],
  transmitterTrails = [], annotations = [], persistentLabels = [], stationHealthMap = {},
  token, user, onFixClick,
  isSelectingLocation = false, onLocationSelected, spatialQueryCircle, spatialQueryPolygon,
  isDrawingPolygon = false, onPolygonVertex, onPolygonComplete,
  onResetMap,
  selectedBatchResultId,
  selfLocData,
  showControls = true,
  filterOnlyThreePlusStations: externalFilter,
  onToggleFilterOnlyThreePlusStations
}) => {

  const mapRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const onFixClickRef = useRef(onFixClick);
  useEffect(() => {
    onFixClickRef.current = onFixClick;
  }, [onFixClick]);
  const layersRef = useRef<{
    stations: L.LayerGroup;
    bearings: L.LayerGroup;
    heatmap: any | null;
    targets: L.LayerGroup;
    confidence: L.LayerGroup;
    analytics: L.LayerGroup;
    transmitterTrails: L.LayerGroup;
    historicalHeatmap: any | null;
    annotations: L.LayerGroup;
    spatialQuery: L.LayerGroup;
    historicalStations: L.LayerGroup;
    selfLocalization: L.LayerGroup;
    tempLabels: L.LayerGroup;
    trueLocations: L.LayerGroup;
    persistentLabels: L.LayerGroup;
  }>({
    stations: new L.LayerGroup(),
    bearings: new L.LayerGroup(),
    heatmap: null,
    targets: new L.LayerGroup(),
    confidence: new L.LayerGroup(),
    analytics: new L.LayerGroup(),
    transmitterTrails: new L.LayerGroup(),
    historicalHeatmap: null,
    annotations: new L.LayerGroup(),
    spatialQuery: new L.LayerGroup(),
    historicalStations: new L.LayerGroup(),
    selfLocalization: new L.LayerGroup(),
    tempLabels: new L.LayerGroup(),
    trueLocations: new L.LayerGroup(),
    persistentLabels: new L.LayerGroup()
  });

  // Temporary labels state
  const [tempLabels, setTempLabels] = React.useState<{ id: string, lat: number, lng: number, text: string }[]>([]);
  const [isLabelMode, setIsLabelMode] = React.useState(false);

  // Tile layer refs
  const osmLayerRef = useRef<L.TileLayer | null>(null);
  const satelliteLayerRef = useRef<L.TileLayer | null>(null);
  const satelliteRoadsRef = useRef<L.TileLayer | null>(null);
  const satelliteLabelsRef = useRef<L.TileLayer | null>(null);

  // Layer visibility state
  const [showSatellite, setShowSatellite] = React.useState(false);
  const [showBearings, setShowBearings] = React.useState(true);
  const [showHeatmap, setShowHeatmap] = React.useState(true);
  const [showConfidence, setShowConfidence] = React.useState(true);
  const [enableAccumulation, setEnableAccumulation] = React.useState(false);
  const [lastSeenMap, setLastSeenMap] = React.useState<Record<number, number>>({});
  const [filterOnlyThreePlusStations, setFilterOnlyThreePlusStations] = React.useState(externalFilter ?? false);

  useEffect(() => {
    if (externalFilter !== undefined) {
      setFilterOnlyThreePlusStations(externalFilter);
    }
  }, [externalFilter]);

  // Coordinates tooltip state
  const [showCoordsTooltip, setShowCoordsTooltip] = React.useState(false);
  const [mouseCoords, setMouseCoords] = React.useState<{ lat: number; lng: number } | null>(null);

  // Measure tool state
  const [isMeasureMode, setIsMeasureMode] = React.useState(false);
  const [measureArea, setMeasureArea] = React.useState<number | null>(null);
  const [measureDimensions, setMeasureDimensions] = React.useState<{ width: number; height: number } | null>(null);
  const measureRectRef = useRef<any>(null);
  const measureStartRef = useRef<any>(null);

  // Ruler tool state
  const [isRulerMode, setIsRulerMode] = React.useState(false);
  const [rulerDistance, setRulerDistance] = React.useState<number | null>(null);
  const rulerLineRef = useRef<any>(null);
  const rulerStartRef = useRef<any>(null);


  // Annotation state
  const [isAnnotationModalOpen, setIsAnnotationModalOpen] = React.useState(false);
  const [annotationDraft, setAnnotationDraft] = React.useState<{ lat: number, lng: number } | null>(null);
  const [newAnnotation, setNewAnnotation] = React.useState({ title: '', description: '', color: '#3B82F6' });
  const [isSavingAnnotation, setIsSavingAnnotation] = React.useState(false);
  const [editingAnnotationId, setEditingAnnotationId] = React.useState<number | null>(null);
  const [showAnnotations, setShowAnnotations] = React.useState(false);

  // Accumulated grid: key="lat,lon", value=intensity
  const accumulatedGridRef = useRef<Map<string, number>>(new Map());

  // View locking & controls drawer state
  const [isAutoFitLocked, setIsAutoFitLocked] = React.useState(autoFit);
  const [isControlsExpanded, setIsControlsExpanded] = React.useState(false);
  const isProgrammaticMoveRef = useRef<boolean>(false);
  const lastSelectedKeyRef = useRef<string>("");

  // Find selected fix coordinates if selectedBatchResultId is provided or single result is shown
  const selectedLocation = React.useMemo(() => {
    // 1. Check selectedBatchResultId
    if (selectedBatchResultId) {
      const match = results.find(r => String(r.id) === String(selectedBatchResultId));
      if (match?.estimatedLocation && typeof match.estimatedLocation.latitude === 'number' && typeof match.estimatedLocation.longitude === 'number') {
        return match.estimatedLocation;
      }
      for (const r of results) {
        if (r.individualFixes && Array.isArray(r.individualFixes)) {
          const fixMatch = r.individualFixes.find((f: any) =>
            String(f.id) === String(selectedBatchResultId) ||
            String(f.resultId) === String(selectedBatchResultId) ||
            String(f.timestamp) === String(selectedBatchResultId)
          );
          if (fixMatch && typeof fixMatch.latitude === 'number' && typeof fixMatch.longitude === 'number') {
            return { latitude: fixMatch.latitude, longitude: fixMatch.longitude };
          }
        }
      }
    }

    // 2. If exactly one result is displayed (e.g. single fix plot from log viewer or tactical overlay)
    if (results.length === 1 && results[0]?.estimatedLocation) {
      const loc = results[0].estimatedLocation;
      if (typeof loc.latitude === 'number' && typeof loc.longitude === 'number') {
        return loc;
      }
    }

    // 3. Self-localization single result
    if (selfLocData?.lastResult?.estimatedLocation) {
      const loc = selfLocData.lastResult.estimatedLocation;
      if (typeof loc.latitude === 'number' && typeof loc.longitude === 'number') {
        return loc;
      }
    }

    return null;
  }, [selectedBatchResultId, results, selfLocData]);

  // Sync isAutoFitLocked with autoFit prop when it changes (e.g. view mode switch)
  useEffect(() => {
    setIsAutoFitLocked(autoFit);
  }, [autoFit]);

  // Inject highlighting styles
  useEffect(() => {
    const style = document.createElement('style');
    style.innerHTML = `
      .selected-marker-pulse {
        box-shadow: 0 0 0 0 rgba(37, 99, 235, 0.7);
        animation: pulse 1.5s infinite;
      }
      .selected-marker-fix-pulse {
        box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.7);
        animation: pulse-fix 1.5s infinite;
      }
      @keyframes pulse {
        0% { transform: scale(1); box-shadow: 0 0 0 0 rgba(37, 99, 235, 0.7); }
        70% { transform: scale(1.1); box-shadow: 0 0 0 10px rgba(37, 99, 235, 0); }
        100% { transform: scale(1); box-shadow: 0 0 0 0 rgba(37, 99, 235, 0); }
      }
      @keyframes pulse-fix {
        0% { transform: scale(1); box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.7); }
        70% { transform: scale(1.1); box-shadow: 0 0 0 10px rgba(16, 185, 129, 0); }
        100% { transform: scale(1); box-shadow: 0 0 0 0 rgba(16, 185, 129, 0); }
      }
      .historical-marker {
        opacity: 0.7;
        filter: grayscale(0.5);
      }
      .historical-marker:hover {
        opacity: 1;
        filter: grayscale(0);
      }
      .distance-tooltip {
        background: rgba(0, 0, 0, 0.85);
        border: 1px solid rgba(255, 255, 255, 0.3);
        color: #fff;
        font-size: 10px;
        font-weight: 800;
        padding: 2px 6px;
        border-radius: 4px;
        box-shadow: 0 2px 4px rgba(0,0,0,0.5);
        pointer-events: none;
        white-space: nowrap;
      }
      .distance-tooltip::before {
        display: none;
      }
      .outlier-tooltip {
        background: rgba(185, 28, 28, 0.95) !important;
        border: 1.5px solid rgba(239, 68, 68, 0.9) !important;
        color: #ffffff !important;
        font-size: 10px !important;
        font-weight: 900 !important;
        padding: 3px 8px !important;
        border-radius: 6px !important;
        box-shadow: 0 0 12px rgba(239, 68, 68, 0.8) !important;
        pointer-events: auto !important;
        white-space: nowrap !important;
        letter-spacing: 0.5px !important;
      }
      .outlier-tooltip::before {
        display: none;
      }
      .station-name-label {
        background: rgba(30, 41, 59, 0.9);
        border: 1px solid rgba(255, 255, 255, 0.2);
        color: #e2e8f0;
        font-size: 9px;
        font-weight: 700;
        padding: 1px 4px;
        border-radius: 4px;
        box-shadow: 0 1px 3px rgba(0,0,0,0.3);
        pointer-events: none;
        white-space: nowrap;
      }
      .station-name-label::before {
        display: none;
      }
    `;
    document.head.appendChild(style);
    return () => { document.head.removeChild(style); };
  }, []);


  useEffect(() => {
    if (!mapRef.current || mapInstanceRef.current) return;

    // Initialize map
    const map = L.map(mapRef.current, {
      center: [22.63, 75.66],
      zoom: 11,
      zoomControl: showControls,
      renderer: L.canvas()
    });

    // Initialize OSM layer
    osmLayerRef.current = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© OpenStreetMap contributors',
      maxZoom: 19
    });

    // Initialize Satellite layer (Esri)
    satelliteLayerRef.current = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      attribution: 'Tiles &copy; Esri &mdash; Source: Esri, i-cubed, USDA, USGS, AEX, GeoEye, Getmapping, Aerogrid, IGN, IGP, UPR-EGP, and the GIS User Community',
      maxZoom: 19
    });

    // Initialize road/street overlay for satellite view (Esri World Transportation)
    satelliteRoadsRef.current = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}', {
      attribution: 'Esri',
      maxZoom: 19,
      pane: 'shadowPane' // Render above tiles but below markers
    });

    // Initialize boundaries & place-name labels overlay for satellite view
    satelliteLabelsRef.current = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', {
      attribution: 'Esri',
      maxZoom: 19,
      pane: 'shadowPane'
    });

    if (showSatellite) {
      satelliteLayerRef.current.addTo(map);
      satelliteRoadsRef.current.addTo(map);
      satelliteLabelsRef.current.addTo(map);
    } else {
      osmLayerRef.current.addTo(map);
    }

    mapInstanceRef.current = map;

    // Handle context menu for annotations
    map.on('contextmenu', (e: any) => {
      setAnnotationDraft({ lat: e.latlng.lat, lng: e.latlng.lng });
      setIsAnnotationModalOpen(true);
    });

    // Handle annotation deletion from non-react popup
    (window as any).deleteAnnotation = async (id: number) => {
      if (!window.confirm('Delete this annotation?')) return;
      try {
        const res = await fetch(apiUrl('/api/annotations/' + id), {
          method: 'DELETE',
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!res.ok) alert('Failed to delete annotation');
      } catch (e) {
        console.error('Delete error:', e);
      }
    };

    // Handle annotation editing from non-react popup
    (window as any).editAnnotation = (id: number, title: string, description: string, color: string, lat: number, lng: number) => {
      setEditingAnnotationId(id);
      setNewAnnotation({ title, description: description || '', color: color || '#3B82F6' });
      setAnnotationDraft({ lat, lng });
      setIsAnnotationModalOpen(true);
      // Close any open popups so the modal is visible
      if (mapInstanceRef.current) mapInstanceRef.current.closePopup();
    };

    // Unlock auto-fit on manual user interaction (mouse drag or wheel/pinch, not programmatic flyTo/fitBounds)
    map.on('dragstart zoomstart', (e: any) => {
      if (isProgrammaticMoveRef.current) return;
      if (e.type === 'dragstart' || e.originalEvent) {
        setIsAutoFitLocked(false);
      }
    });

    // Track mouse coordinates for tooltip
    map.on('mousemove', (e: L.LeafletMouseEvent) => {
      setMouseCoords({ lat: e.latlng.lat, lng: e.latlng.lng });
    });

    // Add layer groups to map
    layersRef.current.stations.addTo(map);
    layersRef.current.bearings.addTo(map);
    layersRef.current.targets.addTo(map);
    layersRef.current.confidence.addTo(map);
    layersRef.current.analytics.addTo(map);
    layersRef.current.spatialQuery.addTo(map);
    layersRef.current.historicalStations.addTo(map);
    layersRef.current.selfLocalization.addTo(map);
    layersRef.current.tempLabels.addTo(map);
    layersRef.current.persistentLabels.addTo(map);

    // Handle map clicks for location selection
    map.on('click', (_e: any) => {
      // Use a ref for isSelectingLocation to avoid stale closure issues if needed, 
      // but here we can just use the prop since this effect runs on init and we'll add a separate effect for the listener if it depends on props
    });

    return () => {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.off('click');
        mapInstanceRef.current.off('mousemove');
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
    };
  }, []);

  // Update zoom control visibility dynamically
  useEffect(() => {
    if (!mapInstanceRef.current) return;
    const map = mapInstanceRef.current;
    if (showControls) {
      if (!map.zoomControl) {
        L.control.zoom({ position: 'topleft' }).addTo(map);
      }
    } else {
      if (map.zoomControl) {
        map.zoomControl.remove();
      }
    }
  }, [showControls]);

  // Update selection cursor and click handler
  useEffect(() => {
    if (!mapInstanceRef.current) return;
    const map = mapInstanceRef.current;

    if (isSelectingLocation) {
      map.getContainer().style.cursor = 'crosshair';
      const handleClick = (e: any) => {
        if (onLocationSelected) {
          onLocationSelected(e.latlng.lat, e.latlng.lng);
        }
      };
      map.on('click', handleClick);
      return () => {
        map.getContainer().style.cursor = '';
        map.off('click', handleClick);
      };
    }
  }, [isSelectingLocation, onLocationSelected]);

  // Update Spatial Query Circle or Polygon
  useEffect(() => {
    if (!mapInstanceRef.current) return;

    layersRef.current.spatialQuery.clearLayers();

    if (spatialQueryCircle) {
      const circle = L.circle([spatialQueryCircle.latitude, spatialQueryCircle.longitude], {
        radius: spatialQueryCircle.radius,
        color: '#3b82f6',
        fillColor: '#3b82f6',
        fillOpacity: 0.15,
        weight: 2,
        dashArray: '5, 5'
      });

      circle.addTo(layersRef.current.spatialQuery);
      mapInstanceRef.current.panTo([spatialQueryCircle.latitude, spatialQueryCircle.longitude]);
    }

    if (spatialQueryPolygon && spatialQueryPolygon.length >= 3) {
      const latlngs = spatialQueryPolygon.map(v => L.latLng(v.lat, v.lng));
      const polygon = L.polygon(latlngs, {
        color: '#8b5cf6',
        fillColor: '#8b5cf6',
        fillOpacity: 0.15,
        weight: 2,
        dashArray: '5, 5'
      });
      polygon.addTo(layersRef.current.spatialQuery);

      // Add vertex markers
      spatialQueryPolygon.forEach((v, i) => {
        L.circleMarker([v.lat, v.lng], {
          radius: 4,
          color: '#8b5cf6',
          fillColor: '#ffffff',
          fillOpacity: 1,
          weight: 2
        }).bindTooltip(`V${i + 1}`, { permanent: false, direction: 'top', className: 'text-[10px]' })
          .addTo(layersRef.current.spatialQuery);
      });

      mapInstanceRef.current.fitBounds(polygon.getBounds(), { padding: [40, 40], maxZoom: 16 });
    } else if (spatialQueryPolygon && spatialQueryPolygon.length >= 2) {
      // In-progress polygon: draw as polyline
      const latlngs = spatialQueryPolygon.map(v => L.latLng(v.lat, v.lng));
      L.polyline(latlngs, {
        color: '#8b5cf6',
        weight: 2,
        dashArray: '5, 5'
      }).addTo(layersRef.current.spatialQuery);

      spatialQueryPolygon.forEach((v) => {
        L.circleMarker([v.lat, v.lng], {
          radius: 4,
          color: '#8b5cf6',
          fillColor: '#ffffff',
          fillOpacity: 1,
          weight: 2
        }).addTo(layersRef.current.spatialQuery);
      });
    } else if (spatialQueryPolygon && spatialQueryPolygon.length === 1) {
      L.circleMarker([spatialQueryPolygon[0].lat, spatialQueryPolygon[0].lng], {
        radius: 5,
        color: '#8b5cf6',
        fillColor: '#ffffff',
        fillOpacity: 1,
        weight: 2
      }).addTo(layersRef.current.spatialQuery);
    }
  }, [spatialQueryCircle, spatialQueryPolygon]);

  // Polygon Drawing Mode
  useEffect(() => {
    if (!mapInstanceRef.current) return;
    const map = mapInstanceRef.current;

    if (!isDrawingPolygon) {
      if (mapRef.current && !isSelectingLocation && !isMeasureMode && !isRulerMode) {
        mapRef.current.style.cursor = '';
      }
      return;
    }

    if (mapRef.current) mapRef.current.style.cursor = 'crosshair';

    const onClick = (e: any) => {
      if (onPolygonVertex) {
        onPolygonVertex(e.latlng.lat, e.latlng.lng);
      }
    };

    const onDblClick = (e: any) => {
      L.DomEvent.stop(e);
      if (onPolygonComplete) {
        onPolygonComplete();
      }
    };

    map.on('click', onClick);
    map.on('dblclick', onDblClick);
    map.doubleClickZoom.disable();

    return () => {
      map.off('click', onClick);
      map.off('dblclick', onDblClick);
      map.doubleClickZoom.enable();
    };
  }, [isDrawingPolygon, onPolygonVertex, onPolygonComplete, isSelectingLocation, isMeasureMode, isRulerMode]);

  // Handle Tile Layer Switching
  useEffect(() => {
    if (!mapInstanceRef.current || !osmLayerRef.current || !satelliteLayerRef.current || !satelliteRoadsRef.current || !satelliteLabelsRef.current) return;
    const map = mapInstanceRef.current;

    if (showSatellite) {
      if (map.hasLayer(osmLayerRef.current)) map.removeLayer(osmLayerRef.current);
      if (!map.hasLayer(satelliteLayerRef.current)) satelliteLayerRef.current.addTo(map);
      if (!map.hasLayer(satelliteRoadsRef.current)) satelliteRoadsRef.current.addTo(map);
      if (!map.hasLayer(satelliteLabelsRef.current)) satelliteLabelsRef.current.addTo(map);
    } else {
      if (map.hasLayer(satelliteLayerRef.current)) map.removeLayer(satelliteLayerRef.current);
      if (map.hasLayer(satelliteRoadsRef.current)) map.removeLayer(satelliteRoadsRef.current);
      if (map.hasLayer(satelliteLabelsRef.current)) map.removeLayer(satelliteLabelsRef.current);
      if (!map.hasLayer(osmLayerRef.current)) osmLayerRef.current.addTo(map);
    }
  }, [showSatellite]);

  // Toggle Layers
  useEffect(() => {
    if (!mapInstanceRef.current) return;
    const map = mapInstanceRef.current;

    if (showBearings) {
      if (!map.hasLayer(layersRef.current.bearings)) map.addLayer(layersRef.current.bearings);
    } else {
      if (map.hasLayer(layersRef.current.bearings)) map.removeLayer(layersRef.current.bearings);
    }

    if (showConfidence) {
      if (!map.hasLayer(layersRef.current.confidence)) map.addLayer(layersRef.current.confidence);
    } else {
      if (map.hasLayer(layersRef.current.confidence)) map.removeLayer(layersRef.current.confidence);
    }

    // Heatmap is special because it's regenerated, handled in its own effect usually, 
    // but we can toggle visibility here by removing/adding the current instance
    if (layersRef.current.heatmap) {
      if (showHeatmap) {
        if (!map.hasLayer(layersRef.current.heatmap)) map.addLayer(layersRef.current.heatmap);
      } else {
        if (map.hasLayer(layersRef.current.heatmap)) map.removeLayer(layersRef.current.heatmap);
      }
    }

  }, [showBearings, showHeatmap, showConfidence]);

  // Track station liveness
  useEffect(() => {
    if (bearings.length === 0) return;
    const now = Date.now();
    setLastSeenMap(prev => {
      const next = { ...prev };
      bearings.forEach(b => {
        // We can use the current time as "last seen" whenever we get a bearing for this station
        next[b.station_id] = now;
      });
      return next;
    });
  }, [bearings]);

  // Periodic refresh for UI (every 1s) to toggle grey/online status
  // We can just use a dummy state to force re-render
  const [tick, setTick] = React.useState(0);
  useEffect(() => {
    const interval = setInterval(() => setTick(t => t + 1), 1000);
    return () => clearInterval(interval);
  }, []);

  // Track the start of playback to clear previous trails
  const lastPlaybackStateRef = useRef<boolean>(false);
  useEffect(() => {
    if (isPlayback && !lastPlaybackStateRef.current) {
      // Starting playback - clear previous trails
      layersRef.current.targets.clearLayers();
      targetMarkersRef.current.clear();
      fixMarkersRef.current.clear();
    }
    lastPlaybackStateRef.current = isPlayback;
  }, [isPlayback]);



  // Persistent marker refs
  const stationMarkersRef = useRef<Map<number, L.Marker>>(new Map());
  const historicalMarkersRef = useRef<Map<string, L.Marker>>(new Map());
  const targetMarkersRef = useRef<Map<number | string, L.Layer>>(new Map());
  const fixMarkersRef = useRef<Map<string, L.Layer>>(new Map());

  // Update stations
  useEffect(() => {
    if (!mapInstanceRef.current) return;

    const currentStationIds = new Set(stations.map(s => Number(s.station_id)));

    // If Self-Localization mode is active, hide regular Kraken stations to focus on reference towers
    if (selfLocData) {
      stationMarkersRef.current.forEach((marker) => {
        layersRef.current.stations.removeLayer(marker);
      });
      stationMarkersRef.current.clear();
      return;
    }

    // 1. Remove markers for stations that no longer exist
    stationMarkersRef.current.forEach((marker, id) => {
      const nid = Number(id);
      if (!currentStationIds.has(nid)) {
        layersRef.current.stations.removeLayer(marker);
        stationMarkersRef.current.delete(nid);
      }
    });

    // 2. Add or Update markers
    stations.forEach(station => {
      const sId = Number(station.station_id);
      let marker = stationMarkersRef.current.get(sId);
      const lastSeen = lastSeenMap[sId];
      const now = Date.now();
      const secondsAgo = lastSeen ? (now - lastSeen) / 1000 : Infinity;

      // If station is not active, skip it and ensure it's not on the map
      if (!station.active) {
        if (marker) {
          layersRef.current.stations.removeLayer(marker);
          stationMarkersRef.current.delete(sId);
        }
        return;
      }

      const isOnline = secondsAgo < 10;

      // Use health status from backend if available, otherwise fall back to bearing-based
      const healthStatus = stationHealthMap[sId];
      let markerColor = isOnline ? 'bg-blue-600' : 'bg-gray-500';
      let borderColor = 'border-white';
      if (healthStatus === 'online') { borderColor = 'border-green-400'; }
      else if (healthStatus === 'degraded') { borderColor = 'border-yellow-400'; markerColor = isOnline ? 'bg-blue-600' : 'bg-yellow-700'; }
      else if (healthStatus === 'offline') { borderColor = 'border-red-400'; markerColor = 'bg-red-700'; }

      const iconHtml = `<div title="${station.name}" class="flex items-center justify-center w-8 h-8 ${markerColor} text-white rounded-full border-2 ${borderColor} shadow-lg">
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4.9 19.1C3.3 17.4 3.3 14.6 4.9 12.9"/><path d="M7.8 16.2c-.7-.7-.7-2.1 0-3.3"/><circle cx="12" cy="12" r="2"/><path d="M16.2 7.8c.7.7.7 2.1 0 3.3"/><path d="M19.1 4.9C20.7 6.6 20.7 9.4 19.1 11.1"/></svg>
          </div>`;

      // Prepare Popup Content
      const stationBearings = bearings.filter(b => Number(b.station_id) === sId);
      stationBearings.sort((a, b) => b.timestamp - a.timestamp);
      const latestBearing = stationBearings[0];

      let polarPlotHtml = '';
      if (latestBearing && latestBearing.doaArray && latestBearing.doaArray.length > 0) {
        const svg = generatePolarPlotSVG(latestBearing.doaArray, latestBearing.radioBearing, latestBearing.confidence, 180);
        polarPlotHtml = `
          <div class="mt-2 pt-2 border-t border-gray-200">
            <div class="text-xs font-bold text-gray-500 mb-1 text-center">DOA Spectrum</div>
            <div class="flex justify-center bg-gray-900 rounded p-1">
              ${svg}
            </div>
             <div class="text-xs text-center mt-1 text-gray-400">
               C: ${latestBearing.confidence.toFixed(1)} (${latestBearing.confidence > 100 ? 'Ideal' :
            latestBearing.confidence > 20 ? 'Excellent' :
              latestBearing.confidence > 5 ? 'Very Strong' :
                latestBearing.confidence > 1.5 ? 'Good' :
                  latestBearing.confidence > 0.5 ? 'Weak' : 'Noise'
          }) | P: ${latestBearing.power.toFixed(1)} dB
            </div>
          </div>
        `;
      }

      const uniqueFreqs = Array.from(new Set(stationBearings.map(b => b.frequency))).sort((a, b) => a - b);
      const freqDisplay = uniqueFreqs.length > 0 ? uniqueFreqs.map(f => (f / 1e6).toFixed(3)).join(', ') + ' MHz' : 'No Active Signal';

      const popupContent = `
        <div class="p-2 text-sm">
          <div class="font-bold ${isOnline ? 'text-blue-600' : 'text-gray-500'}">${station.name}</div>
          <div class="text-gray-600">Freq: ${freqDisplay}</div>
          <div class="text-gray-600">Lat: ${station.latitude.toFixed(6)}</div>
          <div class="text-gray-600">Lon: ${station.longitude.toFixed(6)}</div>
          <div class="text-gray-600">Heading: ${station.heading.toFixed(1)}°</div>
           <div class="text-gray-600">Cal Offset: ${station.calibration_offset_deg || 0}°</div>
          <div class="text-gray-600">Type: ${station.antenna_type}</div>
          <div class="flex items-center mt-1">
            <div class="w-2 h-2 rounded-full ${isOnline ? 'bg-green-500' : 'bg-gray-400'} mr-2"></div>
            <span class="text-xs ${isOnline ? 'text-green-600' : 'text-gray-500'}">
              ${isOnline ? 'Online' : 'Offline (>10s)'}
            </span>
          </div>
          <div class="text-xs text-gray-400 mt-1">
            Last seen: ${lastSeen ? `${secondsAgo.toFixed(0)}s ago` : 'Never'}
          </div>
          ${polarPlotHtml}
        </div>
      `;


      if (marker) {
        // Smoothly move existing marker
        if ((marker as any).slideTo) {
          (marker as any).slideTo([station.latitude, station.longitude], { duration: 1000 });
        } else {
          marker.setLatLng([station.latitude, station.longitude]);
        }

        // Update Icon if needed (simplified: always set to ensure state matches)
        const icon = L.divIcon({
          html: iconHtml,
          className: 'custom-station-marker',
          iconSize: [32, 32],
          iconAnchor: [16, 16]
        });
        marker.setIcon(icon);

        // Update Tooltip
        if (!marker.getTooltip()) {
          marker.bindTooltip(station.name, {
            permanent: true,
            direction: 'top',
            offset: [0, -20],
            className: 'station-name-label'
          });
        } else {
          marker.setTooltipContent(station.name);
        }

        // Update Popup content
        const popup = marker.getPopup();
        if (popup) {
          // If popup is open, we can update content directly?
          // Leaflet strategy: setContent updates it even if open.
          popup.setContent(popupContent);
        } else {
          marker.bindPopup(popupContent, { maxWidth: 220, className: 'station-popup' });
        }
      } else {
        // Create new marker
        marker = L.marker([station.latitude, station.longitude], {
          icon: L.divIcon({
            html: iconHtml,
            className: 'custom-station-marker',
            iconSize: [32, 32],
            iconAnchor: [16, 16]
          })
        });

        marker.bindPopup(popupContent, { maxWidth: 220, className: 'station-popup' });

        // ADD PERMANENT STATION NAME LABEL
        marker.bindTooltip(station.name, {
          permanent: true,
          direction: 'top',
          offset: [0, -20],
          className: 'station-name-label'
        });

        marker.addTo(layersRef.current.stations);
        stationMarkersRef.current.set(sId, marker);
      }
    });

  }, [stations, tick, bearings, selfLocData]);

  // Update bearings
  useEffect(() => {
    if (!mapInstanceRef.current) return;

    layersRef.current.bearings.clearLayers();

    // If Self-Localization mode is active, hide standard bearings (LOBs) 
    // and only show reference station bearings (handled in selfLocalization effect)
    if (selfLocData) return;

    // Do NOT clear historicalStations here; we will reconcile them below

    const processedHistoricalMarkers = new Set<string>();
    const currentMarkerKeys = new Set<string>();

    // const now = Date.now();
    // Sort older to newer so new ones are on top
    const sortedBearings = [...bearings].sort((a, b) => ((a.receivedAt || a.timestamp) - (b.receivedAt || b.timestamp)));

    sortedBearings.forEach(bearing => {
      const station = stations.find(s => s.station_id === bearing.station_id);

      // Prioritize logged historical station name from the snapshot bearing record over current live station name
      const displayName = bearing.station_name || bearing.stationName || bearing.callsign || station?.name || `Station-${bearing.station_id}`;

      // Prioritize snapshot data from the bearing object, fall back to live station data
      const startLat = bearing.latitude !== undefined && !isNaN(bearing.latitude) ? bearing.latitude : station?.latitude;
      const startLon = bearing.longitude !== undefined && !isNaN(bearing.longitude) ? bearing.longitude : station?.longitude;
      const heading = bearing.heading !== undefined && !isNaN(bearing.heading) ? bearing.heading : (station?.heading || 0);
      const calibrationOffset = bearing.calibration_offset_deg !== undefined && !isNaN(bearing.calibration_offset_deg)
        ? bearing.calibration_offset_deg
        : (station?.calibration_offset_deg || 0);

      // Guard against missing location
      if (startLat === undefined || startLon === undefined || isNaN(startLat) || isNaN(startLon)) return;

      // Guard against invalid bearing
      if (bearing.radioBearing === undefined || isNaN(bearing.radioBearing)) return;

      // Absolute Bearing = (Radio Bearing + Station Heading + Calibration Offset) % 360
      const calibratedBearing = (bearing.radioBearing + heading + calibrationOffset) % 360;

      const startPoint = L.latLng(startLat, startLon);
      const destination = calculateDestination(
        startLat,
        startLon,
        calibratedBearing,
        50 // 50km
      );

      if (isNaN(destination.lat) || isNaN(destination.lon)) return;

      const endPoint = L.latLng(destination.lat, destination.lon);

      const isNoisy = bearing.is_noise;

      const line = L.polyline([startPoint, endPoint], {
        // Gray for noise, otherwise based on confidence
        color: isNoisy ? '#6b7280' :
          (bearing.confidence > 5 ? '#10b981' :
            bearing.confidence > 1.5 ? '#34d399' :
              bearing.confidence > 0.5 ? '#f59e0b' : '#ef4444'),
        weight: isNoisy ? 1 :
          (bearing.confidence > 5 ? 3 :
            bearing.confidence > 1.5 ? 2 : 1),
        opacity: isNoisy ? 0.3 : 0.85,
        dashArray: isNoisy ? '5, 5' : undefined,
        lineCap: 'round',
        lineJoin: 'round'
      });

      // Always add tooltip using historical logged station name
      line.bindTooltip(`
            <div class="p-2 text-sm">
            <div class="font-bold">${displayName}</div>
            <div>Bearing: ${calibratedBearing.toFixed(1)}°</div>
            </div>
        `, { direction: 'top', offset: [0, -10], className: 'bearing-tooltip' });

      line.addTo(layersRef.current.bearings);

      // --- Historical / Inactive Station Marker Logic ---
      // Show historical/ghost markers if in playback mode, focused, OR if the station marker is not live/active
      const focusedResult = selectedBatchResultId ? results.find(r => r.id === selectedBatchResultId) : null;

      const isBearingFocused = focusedResult?.bearingMeasurements?.some(m =>
        (m.station_id === bearing.station_id && Math.abs((m.radioBearing !== undefined ? m.radioBearing : (m as any).bearing) - bearing.radioBearing) < 0.1)
      );

      const isStationLiveAndActive = station && station.active && stationMarkersRef.current.has(Number(bearing.station_id));

      const shouldShowHistoricalMarkers = isPlayback || !!isBearingFocused || !isStationLiveAndActive;

      if (shouldShowHistoricalMarkers) {
        // Group markers by location per station to avoid duplicate markers
        const historicalKey = `${bearing.station_id}_${startLat.toFixed(6)}_${startLon.toFixed(6)}`;

        if (!processedHistoricalMarkers.has(historicalKey)) {
          processedHistoricalMarkers.add(historicalKey);
          currentMarkerKeys.add(historicalKey);

          let hMarker = historicalMarkersRef.current.get(historicalKey);
          if (!hMarker) {
            const iconHtml = `<div title="Historical: ${displayName}" class="flex items-center justify-center w-6 h-6 bg-gray-600 text-white rounded-full border-2 border-dashed border-white shadow-md historical-marker">
                <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4.9 19.1C3.3 17.4 3.3 14.6 4.9 12.9"/><path d="M7.8 16.2c-.7-.7-.7-2.1 0-3.3"/><circle cx="12" cy="12" r="2"/><path d="M16.2 7.8c.7.7.7 2.1 0 3.3"/><path d="M19.1 4.9C20.7 6.6 20.7 9.4 19.1 11.1"/></svg>
              </div>`;

            const popupContent = `
            <div class="p-3 text-sm min-w-[200px]">
              <div class="flex items-center gap-2 mb-2">
                <div class="w-3 h-3 bg-gray-600 rounded-full"></div>
                <div class="font-bold text-gray-800">Historical Snapshot</div>
              </div>
              <div class="space-y-1">
                <div class="flex justify-between">
                  <span class="text-gray-500">Station:</span>
                  <span class="font-medium">${displayName}</span>
                </div>
                <div class="flex justify-between">
                  <span class="text-gray-500">Position:</span>
                  <span class="font-mono text-[10px]">${startLat.toFixed(6)}, ${startLon.toFixed(6)}</span>
                </div>
                <div class="flex justify-between">
                  <span class="text-gray-500">Recorded:</span>
                  <span class="text-[10px]">${new Date(bearing.receivedAt || bearing.timestamp).toLocaleString()}</span>
                </div>
              </div>
              <div class="mt-2 text-[10px] text-gray-400 italic font-medium">
                * This represents the physical station snapshot when this measurement was captured.
              </div>
            </div>
          `;

            hMarker = L.marker([startLat, startLon], {
              icon: L.divIcon({
                html: iconHtml,
                className: 'custom-historical-marker',
                iconSize: [24, 24],
                iconAnchor: [12, 12]
              })
            }).bindPopup(popupContent, { maxWidth: 250 });

            // ADD HISTORICAL LOGGED STATION NAME LABEL
            hMarker.bindTooltip(displayName, {
              permanent: true,
              direction: 'top',
              offset: [0, -15],
              className: 'station-name-label'
            });

            hMarker.addTo(layersRef.current.historicalStations);
            historicalMarkersRef.current.set(historicalKey, hMarker);
          }
        }
      }
    });

    // Remove historical markers that are no longer in the current set
    historicalMarkersRef.current.forEach((marker, key) => {
      if (!currentMarkerKeys.has(key)) {
        layersRef.current.historicalStations.removeLayer(marker);
        historicalMarkersRef.current.delete(key);
      }
    });

    // Also draw lines from TriangulationResults if they have them (Batch/Moving/Log forensic)
    results.forEach(res => {
      const measurements = res.bearingMeasurements || res.bearings || [];

      const rawLines = (res.bearingLines && res.bearingLines.length > 0) ? res.bearingLines : measurements;

      if (rawLines && rawLines.length > 0) {
        rawLines.forEach((bl: any, idx: number) => {
          const stationId = Number(bl.station_id ?? bl.stationId ?? bl.station);
          const station = stations.find(s => Number(s.station_id) === stationId);

          const matchingMeas = measurements.find(m =>
            Number((m as any).station_id ?? (m as any).stationId) === stationId &&
            (Math.abs(((m as any).radioBearing !== undefined ? (m as any).radioBearing : (m as any).bearing) - (bl.radioBearing !== undefined ? bl.radioBearing : bl.bearing)) < 1.0)
          );

          // Absolute Bearing parity with live logic - Prioritize station snapshot data from measurement if available
          const heading = matchingMeas?.heading !== undefined ? matchingMeas.heading : (station?.heading || 0);
          const calibrationOffset = matchingMeas?.calibration_offset_deg !== undefined ? matchingMeas.calibration_offset_deg : (station?.calibration_offset_deg || 0);
          const rawBearing = bl.radioBearing !== undefined ? bl.radioBearing : (bl.bearing || 0);
          const calibratedBearing = (rawBearing + heading + calibrationOffset) % 360;

          const startLat = Number(bl.stationLat ?? bl.latitude ?? matchingMeas?.latitude ?? station?.latitude);
          const startLon = Number(bl.stationLon ?? bl.longitude ?? matchingMeas?.longitude ?? station?.longitude);

          if (isNaN(startLat) || isNaN(startLon) || isNaN(calibratedBearing)) return;

          const start = L.latLng(startLat, startLon);

          // Visual Fanning: subtle length jitter and opacity for density perception in clusters
          const jitter = 1 + ((idx % 10) - 5) / 250; // +/- 2% length variation
          const fannedLength = 50 * jitter;

          // Filtering: If a result is selected, only show bearings for that result
          if (!isPlayback && selectedBatchResultId) {
            if (res.id !== selectedBatchResultId) return;
          }

          const confidence = matchingMeas?.confidence ?? bl.confidence ?? res.confidence ?? 1.0;

          const dest = calculateDestination(
            startLat,
            startLon,
            calibratedBearing,
            fannedLength
          );

          if (isNaN(dest.lat) || isNaN(dest.lon)) return;

          const end = L.latLng(dest.lat, dest.lon);

          const isStationUsed = checkStationIsUsed(res, stationId, matchingMeas);
          const isOutlier = !isStationUsed;

          const line = L.polyline([start, end], {
            color: isOutlier ? '#ef4444' :
              confidence >= 20 ? '#10b981' :
              confidence >= 5 ? '#34d399' :
              confidence >= 1.5 ? '#f59e0b' : '#ef4444',
            weight: isOutlier ? 2 : (confidence >= 20 ? 2.5 : confidence >= 5 ? 2 : 1.5),
            opacity: isOutlier ? 0.75 : (0.5 + (idx % 4) / 10),
            dashArray: isOutlier ? '4, 8' : undefined,
            lineCap: 'round',
            lineJoin: 'round'
          });

          line.bindTooltip(isOutlier 
            ? `<div class="p-1 font-bold text-red-400">⚠️ [OUTLIER REJECTED]<br/>Bearing: ${rawBearing.toFixed(1)}° (Excluded from Fix)</div>` 
            : `Bearing: ${rawBearing.toFixed(1)}° (Conf: ${confidence.toFixed(1)})`);
          line.addTo(layersRef.current.bearings);

          // --- ADDITIONAL DIRECT LINE TO TRANSMITTER ---
          if (res.estimatedLocation) {
            const transmitterLoc = L.latLng(res.estimatedLocation.latitude, res.estimatedLocation.longitude);
            const distMeters = start.distanceTo(transmitterLoc);
            const distStr = distMeters > 1000 ? `${(distMeters / 1000).toFixed(2)} km` : `${distMeters.toFixed(0)} m`;
            const distinctColor = isOutlier ? '#ef4444' : DISTINCT_COLORS[idx % DISTINCT_COLORS.length];

            const directLine = L.polyline([start, transmitterLoc], {
              color: distinctColor,
              weight: isOutlier ? 3 : 3,
              opacity: 0.95,
              lineCap: 'round',
              lineJoin: 'round',
              dashArray: isOutlier ? '3, 6' : '5, 10'
            });

            const tooltipHtml = isOutlier
              ? `Dist: ${distStr} <span style="background:#dc2626; color:#ffffff; padding:2px 6px; border-radius:4px; font-weight:900; font-size:9px; margin-left:5px; border:1px solid #f87171; letter-spacing:0.5px;">OUTLIER REJECTED</span>`
              : `Dist: ${distStr}`;

            directLine.bindTooltip(tooltipHtml, {
              permanent: true,
              direction: 'center',
              className: isOutlier ? 'distance-tooltip outlier-tooltip' : 'distance-tooltip'
            });

            directLine.addTo(layersRef.current.bearings);
          }
        });
      }
    });
  }, [bearings, stations, results, selfLocData, selectedBatchResultId]);

  // Update heatmap and confidence
  useEffect(() => {
    if (!mapInstanceRef.current) return;
    const map = mapInstanceRef.current;

    // Remove existing heatmap
    if (layersRef.current.heatmap) {
      map.removeLayer(layersRef.current.heatmap);
      layersRef.current.heatmap = null;
    }

    // Aggregate heatmap tiles from ALL results
    const allHeatmapTiles = results
      .filter(r => !filterOnlyThreePlusStations || getStationCount(r) >= 3)
      .flatMap(r => r.heatmapTiles || []);

    if (allHeatmapTiles.length > 0) {
      let heatmapData: [number, number, number][] = [];

      if (enableAccumulation) {
        // Decay existing
        const newGrid = new Map<string, number>();

        // 1. Decay old values
        accumulatedGridRef.current.forEach((val, key) => {
          if (val > 0.05) { // Prune very low values
            newGrid.set(key, val * 0.90); // Decay by 10% per update
          }
        });

        // 2. Add new values
        allHeatmapTiles.forEach(tile => {
          const key = `${tile.latitude.toFixed(4)},${tile.longitude.toFixed(4)}`;
          const current = newGrid.get(key) || 0;
          // Add new probability, clamp at 1.0 (or higher? Heatmap can handle >1 but usually 1 is max intensity)
          // Let's sum them but cap at a reasonable 'hot' value.
          newGrid.set(key, Math.min(2.0, current + tile.power));
        });

        accumulatedGridRef.current = newGrid;

        // Convert Map to array
        heatmapData = Array.from(newGrid.entries()).map(([key, val]) => {
          const [lat, lon] = key.split(',').map(Number);
          return [lat, lon, val];
        });

      } else {
        // Instant mode: Just map current tiles
        // Clear accumulation so it doesn't linger
        accumulatedGridRef.current.clear();

        heatmapData = allHeatmapTiles.map(tile => [
          tile.latitude,
          tile.longitude,
          tile.power
        ]);
      }

      const heatmap = (L as any).heatLayer(heatmapData, {
        radius: 20,
        blur: 25,
        maxZoom: 17,
        gradient: {
          0.0: 'blue',
          0.2: 'cyan',
          0.4: 'lime',
          0.6: 'yellow',
          1.0: 'red'
        }
      });

      layersRef.current.heatmap = heatmap;
      if (showHeatmap) {
        heatmap.addTo(map);
      }
    }

    // Update Confidence Circles
    layersRef.current.confidence.clearLayers();
    results.forEach(res => {
      if (filterOnlyThreePlusStations && getStationCount(res) < 3) return;
      if (res.estimatedLocation && res.errorRadius) {
        const circle = L.circle([res.estimatedLocation.latitude, res.estimatedLocation.longitude], {
          radius: res.errorRadius, // meters
          color: '#ef4444',
          fillColor: '#ef4444',
          fillOpacity: 0.2,
          weight: 1
        });
        circle.bindTooltip(`Error Radius: ${res.errorRadius.toFixed(1)}m`);
        circle.addTo(layersRef.current.confidence);
      }
    });
  }, [results, showHeatmap, filterOnlyThreePlusStations]);

  // Update target markers
  useEffect(() => {
    if (!mapInstanceRef.current) return;

    const currentTargetFreqs = new Set<string>(); // Use string key to handle trail items
    const currentFixKeys = new Set<string>();
    const freqCounts = new Map<number, number>();

    results.forEach((res, index) => {
      if (!res.estimatedLocation) return;
      if (filterOnlyThreePlusStations && getStationCount(res) < 3) return;
      const freq = res.frequency;

      // Determine if this is a main marker or a trail point:
      // In playback mode, only the very last point is the "main" marker.
      // In regular mode, ALL points are "main" markers.
      const isMainMarker = !isPlayback || (index === results.length - 1);

      if (isMainMarker) {
        const count = (freqCounts.get(freq) || 0) + 1;
        freqCounts.set(freq, count);

        // Generate a unique marker key
        // In realtime mode, count is always 1, so the key is stable and the marker updates its pos.
        // In batch mode, multiple results with the same freq get unique keys (_1, _2, etc) preventing overwrite.
        const markerKey = res.id || ((res as any).label ? `label_${(res as any).label}` : `main_${freq}_${count}`);
        currentTargetFreqs.add(markerKey);

        const gdopHtml = generateGDOPHtml(res);

        const popupContent = `
          <div class="p-3 text-sm">
            <div class="font-bold text-red-600 mb-2">Transmitter ${(res.frequency / 1e6).toFixed(3)} MHz</div>
            <div class="text-gray-600 font-bold mb-1">Freq: ${(res.frequency / 1e6).toFixed(3)} MHz</div>
            <div class="text-gray-600">Lat: ${res.estimatedLocation.latitude.toFixed(6)}</div>
            <div class="text-gray-600">Lon: ${res.estimatedLocation.longitude.toFixed(6)}</div>
            <div class="text-gray-600">Confidence: ${res.confidence.toFixed(1)}</div>
            <div class="text-gray-600">Stations: ${res.stationsUsed?.length || 0}</div>
            <div class="text-gray-600">Heatmap Points: ${res.heatmapTiles?.length || 0}</div>
            ${res.enclosingRadiusMeters !== undefined && res.enclosingRadiusMeters > 0 ? `<div class="text-gray-600 mt-1">Radius: <span class="font-bold text-blue-500">${res.enclosingRadiusMeters.toLocaleString(undefined, { maximumFractionDigits: 0 })} m</span></div>` : ''}
            ${gdopHtml}
          </div>
        `;

        const isSelected = !isPlayback && selectedBatchResultId && res.id === selectedBatchResultId;
        const isGroupSelected = res.individualFixes && res.individualFixes.length > 0;
        const isFixSelected = (res as any).label && (res as any).label.includes('.');

        const zIndexOffset = isSelected ? 3000 : 0;
        const markerBgClass = isFixSelected ? 'bg-emerald-600' : (isSelected || isGroupSelected ? 'bg-blue-600' : 'bg-red-600');
        const pulseClass = isSelected ? (isFixSelected ? 'selected-marker-fix-pulse' : 'selected-marker-pulse') : '';
        const size = isSelected ? 48 : 40;
        const iconSize = isSelected ? 12 : 10;

        let iconHtml = `<div class="flex items-center justify-center w-${iconSize} h-${iconSize} ${markerBgClass} ${pulseClass} text-white rounded-full border-2 border-white shadow-lg transition-all duration-300">
                  <span class="${isSelected ? 'text-sm' : 'text-xs'} font-bold">${(res as any).label || index + 1}</span>
                </div>`;

        if ((res as any).isSelfLoc) {
          iconHtml = `
            <div class="flex flex-col items-center">
              <div class="w-10 h-10 bg-blue-600 ${pulseClass} text-white rounded-full border-2 border-white shadow-lg flex items-center justify-center transition-all duration-300">
                <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle></svg>
              </div>
              <div class="mt-1 px-2 py-0.5 bg-gray-900/80 border border-white/10 rounded shadow-md text-[9px] font-black text-white uppercase tracking-widest whitespace-nowrap">
                LOC FIX
              </div>
            </div>
          `;
        }

        let marker = targetMarkersRef.current.get(markerKey);

        if (marker) {
          if ((marker as any).slideTo) {
            (marker as any).slideTo([res.estimatedLocation.latitude, res.estimatedLocation.longitude], { duration: 1000 });
          } else {
            (marker as L.Marker).setLatLng([res.estimatedLocation.latitude, res.estimatedLocation.longitude]);
          }
          (marker as L.Marker).setZIndexOffset(zIndexOffset);
          (marker as L.Marker).setIcon(L.divIcon({
            html: iconHtml,
            className: 'custom-target-marker',
            iconSize: [size, size],
            iconAnchor: [size / 2, size / 2]
          }));
          const popup = (marker as L.Marker).getPopup();
          if (popup) popup.setContent(popupContent);
        } else {
          const newMarker = L.marker([res.estimatedLocation.latitude, res.estimatedLocation.longitude], {
            icon: L.divIcon({
              html: iconHtml,
              className: 'custom-target-marker',
              iconSize: [size, size],
              iconAnchor: [size / 2, size / 2]
            }),
            zIndexOffset
          });
          newMarker.bindPopup(popupContent, { maxWidth: 250, className: 'target-popup' });
          newMarker.on('click', (e) => {
            L.DomEvent.stopPropagation(e);
            if (onFixClickRef.current) {
              onFixClickRef.current({
                ...res,
                latitude: res.estimatedLocation.latitude,
                longitude: res.estimatedLocation.longitude
              });
            }
          });
          newMarker.addTo(layersRef.current.targets);
          targetMarkersRef.current.set(markerKey, newMarker);
        }
      } else {
        // Historical Trail breadcrumb
        const trailKey = `trail_${freq}_${index}`;
        currentTargetFreqs.add(trailKey);

        let trailMarker = targetMarkersRef.current.get(trailKey);

        const resTime = (res as any).timestamp || (res as any).eventTimestamp || (res as any).created_at;
        const timeStr = resTime ? new Date(resTime).toLocaleTimeString() : `Pos ${index + 1}`;
        const tooltipHtml = `${timeStr} | Conf: ${res.confidence.toFixed(1)}`;

        if (!trailMarker) {
          const newTrailMarker = L.circleMarker([res.estimatedLocation.latitude, res.estimatedLocation.longitude], {
            radius: 5,
            color: '#ef4444',
            fillColor: '#ef4444',
            fillOpacity: 0.4,
            weight: 1,
            opacity: 0.6,
            className: 'cursor-pointer',
            interactive: true
          });

          newTrailMarker.bindTooltip(tooltipHtml);
          newTrailMarker.addTo(layersRef.current.targets);

          // Make historical markers clickable in playback
          newTrailMarker.on('click', (e) => {
            L.DomEvent.stopPropagation(e);
            if (onFixClickRef.current) {
              onFixClickRef.current({
                ...res,
                // Add properties to ensure modal displays correctly, treating it like a fix
                latitude: res.estimatedLocation.latitude,
                longitude: res.estimatedLocation.longitude,
                stations_used: res.stationsUsed || []
              });
            }
          });

          targetMarkersRef.current.set(trailKey, newTrailMarker);
        } else {
          (trailMarker as L.CircleMarker).setLatLng([res.estimatedLocation.latitude, res.estimatedLocation.longitude]);
          (trailMarker as L.CircleMarker).setTooltipContent(tooltipHtml);
        }
      }

      // Handle individual fixes if present
      // In playback, we want ALL fixes from ALL historical points to be plotted and interactive
      if (res.individualFixes && res.individualFixes.length > 0) {
        res.individualFixes.forEach((fix, fixIdx) => {
          if (filterOnlyThreePlusStations && getStationCount(fix) < 3) return;
          // Use timestamp in key for stability during skip-to-end playback
          const fixKey = `${freq}_${fix.timestamp || res.eventTimestamp}_${fixIdx}_${fix.latitude.toFixed(6)}_${fix.longitude.toFixed(6)}`;
          currentFixKeys.add(fixKey);

          let fixMarker = fixMarkersRef.current.get(fixKey);
          if (!fixMarker) {
            fixMarker = L.circleMarker([fix.latitude, fix.longitude], {
              radius: 4,
              color: '#3b82f6', // blue-500
              fillColor: '#3b82f6',
              fillOpacity: 0.8,
              weight: 1,
              className: 'cursor-pointer', // Add pointer cursor
              interactive: true
            });
            const timeStr = fix.timestamp ? new Date(fix.timestamp).toLocaleTimeString() : '';
            fixMarker.bindTooltip(`${timeStr} | Conf: ${fix.confidence.toFixed(1)}`);
            fixMarker.addTo(layersRef.current.targets);
            fixMarkersRef.current.set(fixKey, fixMarker);

            // Add click handler for the individual fix ONCE
            fixMarker.on('click', (e) => {
              L.DomEvent.stopPropagation(e);
              if (onFixClickRef.current) {
                onFixClickRef.current({
                  ...fix,
                  resultId: res.id,
                  frequency: freq,
                  stations_used: (fix.stations || res.stationsUsed || [])
                    .filter((s: any) => s !== null && s !== undefined && s !== "" && s !== "undefined" && s !== "null")
                });
              }
            });
          }
        });
      }
    });

    // Cleanup old targets (including trails)
    targetMarkersRef.current.forEach((marker, key) => {
      if (!currentTargetFreqs.has(String(key))) {
        layersRef.current.targets.removeLayer(marker);
        targetMarkersRef.current.delete(key);
      }
    });

    // Cleanup old fix markers
    fixMarkersRef.current.forEach((marker, key) => {
      if (!currentFixKeys.has(key)) {
        layersRef.current.targets.removeLayer(marker);
        fixMarkersRef.current.delete(key);
      }
    });
  }, [results, isPlayback, onFixClick, filterOnlyThreePlusStations]);

  // Update analytics markers (from spatial query)
  useEffect(() => {
    if (!mapInstanceRef.current) return;

    layersRef.current.analytics.clearLayers();

    analyticsMarkers.forEach((m, idx) => {
      // COORDINATE VALIDATION: Prevent Invalid LatLng error
      if (typeof m.latitude !== 'number' || typeof m.longitude !== 'number' || isNaN(m.latitude) || isNaN(m.longitude)) {
        return;
      }

      const iconHtml = `<div class="flex items-center justify-center w-8 h-8 bg-emerald-600/80 text-white rounded-full border-2 border-white shadow-lg backdrop-blur-sm transition-all hover:scale-110">
        <span class="text-[9px] font-black">${m.label || idx + 1}</span>
      </div>`;

      const marker = L.marker([m.latitude, m.longitude], {
        icon: L.divIcon({
          html: iconHtml,
          className: 'analytics-marker',
          iconSize: [32, 32],
          iconAnchor: [16, 16]
        })
      });

      marker.bindPopup(`
        <div class="p-2 text-xs">
          <div class="font-black text-emerald-400 uppercase tracking-widest mb-1">Analytics Fix</div>
          <div class="text-gray-300 font-mono">${m.latitude.toFixed(6)}, ${m.longitude.toFixed(6)}</div>
          ${m.label ? `<div class="mt-1 text-gray-500 font-bold">${m.label}</div>` : ''}
        </div>
      `, { className: 'analytics-popup' });

      marker.addTo(layersRef.current.analytics);
    });

    if (analyticsMarkers.length > 0 && mapInstanceRef.current) {
      const validPoints = analyticsMarkers
        .filter(m => typeof m.latitude === 'number' && typeof m.longitude === 'number' && !isNaN(m.latitude) && !isNaN(m.longitude))
        .map(m => [m.latitude, m.longitude] as [number, number]);

      if (validPoints.length > 0) {
        const bounds = L.latLngBounds(validPoints);
        if (bounds.isValid() && !isMeasureMode) {
          mapInstanceRef.current.fitBounds(bounds, { padding: [100, 100], maxZoom: 16 });
        }
      }
    }
  }, [analyticsMarkers]);

  // Render transmitter trails as colored polylines
  useEffect(() => {
    if (!mapInstanceRef.current) return;
    layersRef.current.transmitterTrails.clearLayers();

    if (transmitterTrails.length === 0) return;

    transmitterTrails.forEach((trail: any) => {
      if (!trail.points || !Array.isArray(trail.points) || trail.points.length < 2) return;
      const hue = (trail.frequency / 1e6 * 37) % 360;
      const color = `hsl(${hue}, 70%, 60%)`;

      // COORDINATE VALIDATION: Handle missing data gracefully
      const latlngs = trail.points
        .filter((p: any) => typeof p.latitude === 'number' && typeof p.longitude === 'number' && !isNaN(p.latitude) && !isNaN(p.longitude))
        .map((p: any) => [p.latitude, p.longitude]);

      if (latlngs.length < 2) return;

      const polyline = L.polyline(latlngs, {
        color,
        weight: 3,
        opacity: 0.7,
        dashArray: '8, 4'
      });
      polyline.bindPopup(`
        <div class="p-2 text-xs">
          <div class="font-bold" style="color:${color}">${trail.frequencyMHz || (trail.frequency / 1e6).toFixed(1)} MHz</div>
          <div class="text-gray-400">${latlngs.length} positions</div>
        </div>
      `);
      polyline.addTo(layersRef.current.transmitterTrails);

      // Add trail start/end markers
      const validPoints = trail.points.filter((p: any) => typeof p.latitude === 'number' && typeof p.longitude === 'number' && !isNaN(p.latitude) && !isNaN(p.longitude));
      if (validPoints.length > 0) {
        const lastPt = validPoints[validPoints.length - 1];
        const endMarker = L.circleMarker([lastPt.latitude, lastPt.longitude], {
          radius: 5, fillColor: color, color: 'white', weight: 2, fillOpacity: 0.9
        });
        endMarker.addTo(layersRef.current.transmitterTrails);
      }
    });

    if (!mapInstanceRef.current.hasLayer(layersRef.current.transmitterTrails)) {
      layersRef.current.transmitterTrails.addTo(mapInstanceRef.current);
    }
  }, [transmitterTrails]);

  // Render historical heatmap overlay
  useEffect(() => {
    if (!mapInstanceRef.current) return;

    // Remove previous historical heatmap
    if (layersRef.current.historicalHeatmap) {
      mapInstanceRef.current.removeLayer(layersRef.current.historicalHeatmap);
      layersRef.current.historicalHeatmap = null;
    }

    if (heatmapData.length === 0) return;

    const points = heatmapData.map((p: any) => [p.lat, p.lon, p.intensity || 0.5]);
    layersRef.current.historicalHeatmap = (L as any).heatLayer(points, {
      radius: 20,
      blur: 15,
      maxZoom: 17,
      gradient: { 0.2: '#1e3a5f', 0.4: '#2563eb', 0.6: '#f59e0b', 0.8: '#ef4444', 1.0: '#ffffff' }
    });
    layersRef.current.historicalHeatmap.addTo(mapInstanceRef.current);
  }, [heatmapData]);

  // Render map annotations
  useEffect(() => {
    if (!mapInstanceRef.current) return;
    layersRef.current.annotations.clearLayers();

    if (!showAnnotations) return;

    annotations.forEach((a: any) => {
      const color = a.color || '#3B82F6';
      const iconHtml = `<div class="flex items-center justify-center w-7 h-7 rounded-full border-2 border-white shadow-lg" style="background:${color}">
        <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="white" stroke="none"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3" fill="${color}"/></svg>
      </div>`;

      const marker = L.marker([a.latitude, a.longitude], {
        icon: L.divIcon({
          html: iconHtml,
          className: 'annotation-marker',
          iconSize: [28, 28],
          iconAnchor: [14, 14]
        })
      });

      const isAuthor = user && (user.id === a.user_id || user.username === a.author);
      const isAdmin = user && user.role === 'admin';
      const canEdit = isAuthor || isAdmin;

      // Escape strings for safe embedding in onclick handlers
      const safeTitle = (a.title || '').replace(/'/g, "\\'").replace(/"/g, '&quot;');
      const safeDesc = (a.description || '').replace(/'/g, "\\'").replace(/"/g, '&quot;');

      const timestampDisplay = a.updated_at
        ? `Updated: ${new Date(a.updated_at).toLocaleString()}`
        : `Created: ${new Date(a.created_at).toLocaleString()}`;

      marker.bindPopup(`
        <div class="p-3 text-sm min-w-[200px]">
          <div class="flex items-center justify-between mb-2">
            <div class="font-bold text-blue-400 text-base">${a.title}</div>
            <div class="w-2 h-2 rounded-full" style="background:${color}"></div>
          </div>
          ${a.description ? `<div class="text-gray-300 mb-3 bg-white/5 p-2 rounded border border-white/10 italic">${a.description}</div>` : ''}
          <div class="text-gray-400 text-[10px] font-mono mb-2">${a.latitude.toFixed(6)}, ${a.longitude.toFixed(6)}</div>
          <div class="flex items-center justify-between mt-2 pt-2 border-t border-white/10">
            <div class="text-gray-500 text-[10px]">
              By ${a.author || 'Unknown'}<br/>
              ${timestampDisplay}
            </div>
            ${canEdit ? `
              <div class="flex items-center gap-1">
                <button 
                  onclick="window.editAnnotation(${a.id}, '${safeTitle}', '${safeDesc}', '${a.color || '#3B82F6'}', ${a.latitude}, ${a.longitude})"
                  class="p-1.5 hover:bg-blue-500/20 text-blue-400 rounded transition-colors"
                  title="Edit Annotation"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/></svg>
                </button>
                <button 
                  onclick="window.deleteAnnotation(${a.id})"
                  class="p-1.5 hover:bg-red-500/20 text-red-400 rounded transition-colors"
                  title="Delete Annotation"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/></svg>
                </button>
              </div>
            ` : ''}
          </div>
        </div>
      `, { className: 'annotation-popup', maxWidth: 300 });

      marker.addTo(layersRef.current.annotations);
    });

    if (!mapInstanceRef.current.hasLayer(layersRef.current.annotations)) {
      layersRef.current.annotations.addTo(mapInstanceRef.current);
    }
  }, [annotations, showAnnotations, user]);

  const trueLocMarkersRef = useRef<Map<string, L.LayerGroup>>(new Map());

  // Update True Locations (drawn independently from self-loc so popups don't close on tick)
  useEffect(() => {
    if (!mapInstanceRef.current) return;

    const allResults = [
      ...results,
      ...(selfLocData?.lastResult ? [selfLocData.lastResult] : []),
      ...(selfLocData?.sessionResults || [])
    ];

    const activeIds = new Set<string>();

    allResults.forEach((res: any) => {
      if (res.true_latitude !== undefined && res.true_longitude !== undefined && res.true_latitude !== null) {
        const key = res.id || res.eventTimestamp || `true_loc_${res.true_latitude}_${res.true_longitude}`;
        activeIds.add(key.toString());

        if (!trueLocMarkersRef.current.has(key.toString())) {
          const group = L.layerGroup();

          const trueLoc = L.latLng(res.true_latitude, res.true_longitude);
          const latitude = res.estimatedLocation?.latitude || res.latitude;
          const longitude = res.estimatedLocation?.longitude || res.longitude;
          const estLoc = L.latLng(latitude, longitude);

          // 1. True Loc Marker
          const trueIcon = L.divIcon({
            html: `
                <div class="flex items-center justify-center w-8 h-8 bg-purple-600 text-white rounded-full border-2 border-white shadow-lg z-[9500]">
                  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>
                </div>
              `,
            className: 'true-loc-marker',
            iconSize: [32, 32],
            iconAnchor: [16, 32]
          });
          const marker = L.marker(trueLoc, { icon: trueIcon, zIndexOffset: 9500 });
          marker.bindPopup(`
              <div class="p-2 text-xs">
                <div class="font-black text-purple-500 uppercase mb-1">True Location</div>
                <div class="font-mono">${res.true_latitude.toFixed(6)}, ${res.true_longitude.toFixed(6)}</div>
                ${res.approx_bearing_error !== undefined && res.approx_bearing_error !== null ? `<div class="mt-1 text-gray-600">Bearing Error: <span class="font-bold">${res.approx_bearing_error.toFixed(2)}°</span></div>` : ''}
              </div>
            `);
          group.addLayer(marker);

          // 2. Error Line to Estimated Location
          if (estLoc && !isNaN(estLoc.lat)) {
            const distMeters = estLoc.distanceTo(trueLoc);
            const distStr = distMeters > 1000 ? `${(distMeters / 1000).toFixed(2)} km` : `${distMeters.toFixed(0)} m`;
            const errorLine = L.polyline([estLoc, trueLoc], {
              color: '#9333ea',
              weight: 2,
              opacity: 0.8,
              dashArray: '5, 5',
              interactive: false
            });
            errorLine.bindTooltip(`Error: ${distStr}`, { permanent: true, direction: 'center', className: 'distance-tooltip' });
            group.addLayer(errorLine);
          }

          // 3. True Bearing Lines from Reference Points
          if (res.bearingMeasurements) {
            res.bearingMeasurements.forEach((meas: any) => {
              const refLoc = L.latLng(meas.latitude || meas.stationLat, meas.longitude || meas.stationLon);

              if (refLoc && !isNaN(refLoc.lat)) {
                const trueBearing = calculateBearing(refLoc.lat, refLoc.lng, trueLoc.lat, trueLoc.lng);
                const actualBearing = meas.radioBearing !== undefined ? meas.radioBearing : meas.bearing;
                let bearingError = Math.abs(trueBearing - actualBearing) % 360;
                if (bearingError > 180) bearingError = 360 - bearingError;

                const line = L.polyline([refLoc, trueLoc], {
                  color: '#d946ef', // fuchsia-500
                  weight: 2,
                  opacity: 0.7,
                  dashArray: '4, 8'
                });

                line.bindPopup(`
                      <div class="p-2 text-xs min-w-[200px]">
                        <div class="font-bold text-fuchsia-500 mb-1">True Bearing Analysis</div>
                        <div class="flex justify-between border-b border-gray-100 pb-1 mb-1">
                          <span class="text-gray-500">Ref Station:</span>
                          <span class="font-mono text-gray-700">${refLoc.lat.toFixed(4)}, ${refLoc.lng.toFixed(4)}</span>
                        </div>
                        <div class="flex justify-between mb-1">
                          <span class="text-gray-500">True Bearing:</span>
                          <span class="font-bold text-gray-800">${trueBearing.toFixed(1)}°</span>
                        </div>
                        <div class="flex justify-between mb-1">
                          <span class="text-gray-500">Actual Bearing:</span>
                          <span class="font-bold text-gray-800">${actualBearing.toFixed(1)}°</span>
                        </div>
                        <div class="flex justify-between mt-2 pt-1 border-t border-gray-200">
                          <span class="text-gray-600 font-bold">Bearing Error:</span>
                          <span class="text-red-500 font-black">${bearingError.toFixed(2)}°</span>
                        </div>
                      </div>
                    `);
                group.addLayer(line);
              }
            });
          }

          group.addTo(layersRef.current.trueLocations);
          trueLocMarkersRef.current.set(key.toString(), group);
        }
      }
    });

    // Cleanup
    trueLocMarkersRef.current.forEach((group, key) => {
      if (!activeIds.has(key)) {
        layersRef.current.trueLocations.removeLayer(group);
        trueLocMarkersRef.current.delete(key);
      }
    });

    if (!mapInstanceRef.current.hasLayer(layersRef.current.trueLocations)) {
      layersRef.current.trueLocations.addTo(mapInstanceRef.current);
    }
  }, [results, selfLocData]);

  // Update self-localization layer
  useEffect(() => {
    if (!mapInstanceRef.current) return;
    const layer = layersRef.current.selfLocalization;
    layer.clearLayers();

    if (!selfLocData) return;

    const { refs, bearings, lastResult, sessionResults = [], recordedBearings = [], playbackStep } = selfLocData;
    const isPlayback = playbackStep !== undefined;
    const currentLocKeys = new Set<string>();

    // 1. Plot Reference Points
    refs.forEach((ref: any, idx: number) => {
      if (ref.latitude === 0 && ref.longitude === 0) return;

      const towerIcon = L.divIcon({
        html: `
          <div class="flex flex-col items-center">
            <div class="w-8 h-8 bg-emerald-600 text-white rounded-lg border-2 border-white shadow-lg flex items-center justify-center">
              <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M12 9V5"/><path d="M12 19v-4"/><path d="M9 12H5"/><path d="M19 12h-4"/><path d="M18 6l-3 3"/><path d="M9 15l-3 3"/><path d="M18 18l-3-3"/><path d="M9 9l-3-3"/></svg>
            </div>
            <div class="mt-1 px-2 py-0.5 bg-gray-900/80 border border-white/10 rounded text-[8px] font-black text-white uppercase tracking-widest whitespace-nowrap">
              REF #${idx + 1}: ${ref.name}
            </div>
          </div>
        `,
        className: 'custom-ref-marker',
        iconSize: [32, 48],
        iconAnchor: [16, 40]
      });

      L.marker([ref.latitude, ref.longitude], { icon: towerIcon })
        .bindPopup(`
          <div class="p-2 text-xs">
            <div class="font-black text-emerald-500 uppercase mb-1">Reference Tower</div>
            <div class="font-bold">${ref.name}</div>
            <div class="text-gray-500">${(ref.frequency / 1e6).toFixed(3)} MHz</div>
          </div>
        `)
        .addTo(layer);

      // 2. Plot Recorded Bearings (Fans) - More Prominent Amber
      const matches = recordedBearings.filter(b => Math.abs(b.frequency - ref.frequency) < 1000);
      matches.forEach(meas => {
        const isExcluded = selfLocData?.excludedTimestamps?.has(meas.timestamp);
        const startPoint = L.latLng(ref.latitude, ref.longitude);
        const invertedBearing = (meas.radioBearing + 180) % 360;
        const dest = calculateDestination(ref.latitude, ref.longitude, invertedBearing, 20);

        L.polyline([startPoint, [dest.lat, dest.lon]], {
          color: isExcluded ? '#ef4444' : '#f59e0b', // Red-500 if dropped, else Amber-500
          weight: isExcluded ? 1 : 1.5,
          dashArray: isExcluded ? '5, 5' : undefined,
          opacity: isExcluded ? 0.4 : 0.35,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false
        }).addTo(layer);
      });

      // 3. Plot Latest Active Inverted Bearing from these refs (Highlighted Blue if clean, Red if Noise)
      if (isPlayback) {
        // In playback mode, sequential bearings are plotted outside the refs loop
      } else {
        const meas = bearings.find((b: any) => b.refId === ref.id || (Math.abs(b.frequency - ref.frequency) < 1000));
        if (meas) {
          const startPoint = L.latLng(ref.latitude, ref.longitude);
          const calibratedBearing = ((meas.radioBearing + (meas.heading || 0) + (meas.calibration_offset_deg || 0)) % 360 + 360) % 360;
          const invertedBearing = (calibratedBearing + 180) % 360;
          const dest = calculateDestination(ref.latitude, ref.longitude, invertedBearing, 25);
          const isRejected = (meas as any).is_noise;

          L.polyline([startPoint, [dest.lat, dest.lon]], {
            color: isRejected ? '#ef4444' : '#3b82f6',
            weight: isRejected ? 2 : 3,
            opacity: isRejected ? 0.6 : 0.9,
            dashArray: isRejected ? '10, 5' : undefined,
            lineCap: 'round',
            lineJoin: 'round'
          }).addTo(layer);
        }
      }
    });

    // 3.5 Playback Sequential Bearings
    if (isPlayback) {
      bearings.forEach((meas, idx) => {
        if (playbackStep >= idx + 1) {
          const measAny = meas as any;
          const startPoint = L.latLng(measAny.stationLat || meas.latitude, measAny.stationLon || meas.longitude);
          const bearing = meas.radioBearing ?? measAny.bearing ?? 0;
          const dest = calculateDestination(startPoint.lat, startPoint.lng, bearing, 30);

          L.polyline([startPoint, [dest.lat, dest.lon]], {
            color: '#3b82f6',
            weight: 3,
            opacity: 0.8,
            lineCap: 'round',
            lineJoin: 'round'
          }).addTo(layer);
        }
      });
    }

    // 4. Helper to plot a result and its associated bearings
    const plotResult = (result: TriangulationResult, isSessionHistory: boolean) => {
      const { latitude, longitude } = result.estimatedLocation;
      const key = `sloc_${latitude}_${longitude}_${result.eventTimestamp || Date.now()}`;
      currentLocKeys.add(key);

      const isPlaybackFinal = isPlayback && playbackStep >= bearings.length + 1;
      const color = isPlaybackFinal ? '#f59e0b' : (isSessionHistory ? '#10b981' : '#2563eb');
      const pulseClass = (isSessionHistory || isPlaybackFinal) ? '' : 'animate-ping';

      // Plot the Bearing Lines used for this specific result - Professional Emerald
      if (result.bearingMeasurements) {
        result.bearingMeasurements.forEach((meas, idx) => {
          const startPoint = L.latLng(meas.latitude, meas.longitude);
          const bearing = meas.radioBearing;

          const isOutlier = !checkStationIsUsed(result, meas.station_id, meas);

          const dest = calculateDestination(meas.latitude, meas.longitude, bearing, 30);

          const rayLine = L.polyline([startPoint, [dest.lat, dest.lon]], {
            color: isOutlier ? '#ef4444' : '#10b981',
            weight: isOutlier ? 2 : 2.5,
            opacity: isOutlier ? 0.6 : 0.6,
            dashArray: isOutlier ? '4, 8' : undefined,
            lineCap: 'round',
            lineJoin: 'round',
            interactive: true
          });

          rayLine.bindTooltip(
            isOutlier 
              ? `[EXCLUDED OUTLIER] Bearing: ${bearing.toFixed(1)}° (Rejected)` 
              : `Bearing: ${bearing.toFixed(1)}°`,
            { className: isOutlier ? 'distance-tooltip outlier-tooltip' : 'distance-tooltip' }
          );
          rayLine.addTo(layer);

          // --- ADDITIONAL DIRECT LINE TO IDENTIFIED LOCATION ---
          const estLoc = L.latLng(latitude, longitude);
          const distMeters = startPoint.distanceTo(estLoc);
          const distStr = distMeters > 1000 ? `${(distMeters / 1000).toFixed(2)} km` : `${distMeters.toFixed(0)} m`;
          const distinctColor = isOutlier ? '#ef4444' : DISTINCT_COLORS[idx % DISTINCT_COLORS.length];

          const directLine = L.polyline([startPoint, estLoc], {
            color: distinctColor,
            weight: isOutlier ? 2 : 3,
            opacity: isOutlier ? 0.8 : 0.9,
            lineCap: 'round',
            lineJoin: 'round',
            dashArray: isOutlier ? '3, 6' : '5, 10'
          });

          const tooltipHtml = isOutlier
            ? `Dist: ${distStr} <span style="background:#dc2626; color:#ffffff; padding:2px 6px; border-radius:4px; font-weight:900; font-size:9px; margin-left:5px; border:1px solid #f87171; letter-spacing:0.5px;">OUTLIER REJECTED</span>`
            : `Dist: ${distStr}`;

          directLine.bindTooltip(
            tooltipHtml, 
            {
              permanent: true,
              direction: 'center',
              className: isOutlier ? 'distance-tooltip outlier-tooltip' : 'distance-tooltip'
            }
          );

          directLine.addTo(layer);
        });
      }

      const gdopHtml = generateGDOPHtml(result);
      const markerBgClass = isPlaybackFinal ? 'bg-amber-600' : (isSessionHistory ? 'bg-emerald-600' : 'bg-blue-600');
      const typeLabel = isPlaybackFinal ? 'Playback Result' : (isSessionHistory ? 'Session Logged Fix' : 'Calculated Self-Position');

      const selfIcon = L.divIcon({
        html: `
          <div class="flex items-center justify-center w-12 h-12 ${markerBgClass} ${pulseClass} text-white rounded-full border-2 border-white shadow-lg transition-all duration-300">
            <div class="text-[8px] font-black leading-tight text-center uppercase tracking-tighter">S-LOC<br/>FIX</div>
          </div>
        `,
        className: 'self-pos-marker-standardized',
        iconSize: [48, 48],
        iconAnchor: [24, 24]
      });

      L.marker([latitude, longitude], { icon: selfIcon, zIndexOffset: 9000 })
        .bindPopup(`
          <div class="p-3 text-sm">
            <div class="font-black mb-1 uppercase tracking-widest text-[10px]" style="color: ${color}">${typeLabel}</div>
            <div class="text-gray-600">Lat: ${latitude.toFixed(6)}</div>
            <div class="text-gray-600">Lon: ${longitude.toFixed(6)}</div>
            <div class="text-gray-600">Confidence: ${result.confidence.toFixed(1)}%</div>
            ${result.eventTimestamp ? `<div class="text-[8px] text-gray-400 mt-1">${new Date(result.eventTimestamp).toLocaleTimeString()}</div>` : ''}
            ${gdopHtml}
          </div>
        `, { maxWidth: 250 })
        .on('click', (e) => {
          L.DomEvent.stopPropagation(e);
          if (onFixClickRef.current) {
            onFixClickRef.current({
              ...result,
              isSelfLoc: true,
              latitude,
              longitude,
              label: 'S-LOC FIX'
            });
          }
        })
        .addTo(layer);
    };

    // Plot current active result
    if (lastResult) {
      if (isPlayback) {
        // Only show final fix if we are at the last step
        if (playbackStep >= bearings.length + 1) {
          plotResult(lastResult, false);
        }
      } else {
        plotResult(lastResult, false);
      }
    }

    // Plot session history results
    sessionResults.forEach(res => plotResult(res, true));
  }, [selfLocData]);

  // Auto-fit & Lock View to Fixes Logic
  const lastFitRef = useRef<string>("");

  useEffect(() => {
    if (!mapInstanceRef.current || !isAutoFitLocked) return;

    // 1. When a specific fix/location is selected, zoom directly in to that location
    if (selectedLocation) {
      const key = `${selectedLocation.latitude.toFixed(6)},${selectedLocation.longitude.toFixed(6)}`;
      if (lastSelectedKeyRef.current === key) return;

      const map = mapInstanceRef.current;
      // Target zoom: zoom in to level 16 (or keep closer zoom if already deeper)
      const targetZoom = Math.max(map.getZoom(), 16);

      isProgrammaticMoveRef.current = true;
      map.flyTo([selectedLocation.latitude, selectedLocation.longitude], targetZoom, {
        animate: true,
        duration: 0.8
      });
      lastSelectedKeyRef.current = key;

      setTimeout(() => {
        isProgrammaticMoveRef.current = false;
      }, 1000);
      return;
    }

    // 2. If no specific location is selected, fit bounds to the active fixes
    lastSelectedKeyRef.current = "";
    if (stations.length === 0 && results.length === 0) return;

    const stationsSignature = stations.map(s => `${s.station_id},${s.latitude.toFixed(6)},${s.longitude.toFixed(6)}`).join('|');
    const resultsSignature = results.map(r =>
      `${r.estimatedLocation?.latitude.toFixed(6)},${r.estimatedLocation?.longitude.toFixed(6)},${r.confidence},${r.frequency}`
    ).join('|');

    const combinedSignature = `${resultsSignature}::${stationsSignature}`;

    if (combinedSignature === lastFitRef.current && combinedSignature !== "::") {
      return;
    }

    const bounds = L.latLngBounds([]);

    if (results.length > 0) {
      // Prioritize results locations
      results.forEach(r => {
        if (r.estimatedLocation) {
          bounds.extend([r.estimatedLocation.latitude, r.estimatedLocation.longitude]);
        }
      });

      // If no valid result coordinates yet, fall back to stations
      if (!bounds.isValid()) {
        stations.forEach(s => bounds.extend([s.latitude, s.longitude]));
      }
    } else {
      // No results, fit to all stations
      stations.forEach(s => bounds.extend([s.latitude, s.longitude]));
    }

    if (bounds.isValid()) {
      isProgrammaticMoveRef.current = true;
      mapInstanceRef.current.fitBounds(bounds, {
        padding: [80, 80],
        maxZoom: 16
      });
      lastFitRef.current = combinedSignature;
      setTimeout(() => {
        isProgrammaticMoveRef.current = false;
      }, 1000);
    }
  }, [results, isAutoFitLocked, autoFit, stations, selectedLocation]);

  // Map Area Measurement Logic
  useEffect(() => {
    if (!mapInstanceRef.current) return;
    const map = mapInstanceRef.current;

    if (!isMeasureMode) {
      if (measureRectRef.current) {
        map.removeLayer(measureRectRef.current);
        measureRectRef.current = null;
      }
      setMeasureArea(null);
      setMeasureDimensions(null);

      // Re-enable all interactions
      map.dragging.enable();
      map.touchZoom.enable();
      map.doubleClickZoom.enable();
      map.scrollWheelZoom.enable();
      map.boxZoom.enable();
      map.keyboard.enable();

      if (mapRef.current) mapRef.current.style.cursor = '';
      return;
    }

    // When measuring, disable ALL interactions to allow rectangle drawing without panning/zooming
    map.dragging.disable();
    map.touchZoom.disable();
    map.doubleClickZoom.disable();
    map.scrollWheelZoom.disable();
    map.boxZoom.disable();
    map.keyboard.disable();

    if (mapRef.current) mapRef.current.style.cursor = 'crosshair';

    const onMouseDown = (e: any) => {
      // Stop event from bubbling to map (prevents internal dragging/scrolling)
      if (e.originalEvent) {
        L.DomEvent.stop(e.originalEvent);
      }

      measureStartRef.current = e.latlng;
      if (measureRectRef.current) {
        map.removeLayer(measureRectRef.current);
      }
      measureRectRef.current = L.rectangle([e.latlng, e.latlng], {
        color: '#3b82f6',
        weight: 2,
        fillColor: '#3b82f6',
        fillOpacity: 0.2,
        dashArray: '5, 5'
      }).addTo(map);
    };

    const onMouseMove = (e: any) => {
      if (e.originalEvent) {
        L.DomEvent.stop(e.originalEvent);
      }

      if (!measureStartRef.current || !measureRectRef.current) return;

      const bounds = L.latLngBounds(measureStartRef.current, e.latlng);
      measureRectRef.current.setBounds(bounds);

      // Calculate area: R^2 * |sin(lat1) - sin(lat2)| * |lon1 - lon2|
      const lat1 = (measureStartRef.current.lat * Math.PI) / 180;
      const lat2 = (e.latlng.lat * Math.PI) / 180;
      const lon1 = (measureStartRef.current.lng * Math.PI) / 180;
      const lon2 = (e.latlng.lng * Math.PI) / 180;

      const R = 6371; // Earth radius in km
      const area = Math.pow(R, 2) * Math.abs(Math.sin(lat1) - Math.sin(lat2)) * Math.abs(lon1 - lon2);
      setMeasureArea(area);

      // Height (Latitude distance) = R * |lat1 - lat2|
      const heightKm = R * Math.abs(lat1 - lat2);

      // Width (Longitude distance at mean latitude) = R * cos(meanLat) * |lon1 - lon2|
      const meanLat = (lat1 + lat2) / 2;
      const widthKm = R * Math.cos(meanLat) * Math.abs(lon1 - lon2);

      setMeasureDimensions({
        width: widthKm * 1000,
        height: heightKm * 1000
      });
    };

    const onMouseUp = () => {
      measureStartRef.current = null;
    };

    map.on('mousedown', onMouseDown);
    map.on('mousemove', onMouseMove);
    map.on('mouseup', onMouseUp);

    return () => {
      map.off('mousedown', onMouseDown);
      map.off('mousemove', onMouseMove);
      map.off('mouseup', onMouseUp);
    };
  }, [isMeasureMode]);

  // Map Ruler Logic
  useEffect(() => {
    if (!mapInstanceRef.current) return;
    const map = mapInstanceRef.current;

    if (!isRulerMode) {
      if (rulerLineRef.current) {
        map.removeLayer(rulerLineRef.current);
        rulerLineRef.current = null;
      }
      setRulerDistance(null);

      // Only re-enable if measure mode is also off
      if (!isMeasureMode) {
        map.dragging.enable();
        map.touchZoom.enable();
        map.doubleClickZoom.enable();
        map.scrollWheelZoom.enable();
        map.boxZoom.enable();
        map.keyboard.enable();
        if (mapRef.current) mapRef.current.style.cursor = '';
      }
      return;
    }

    // Disable interactions for clean drawing
    map.dragging.disable();
    map.touchZoom.disable();
    map.doubleClickZoom.disable();
    map.scrollWheelZoom.disable();
    map.boxZoom.disable();
    map.keyboard.disable();
    if (mapRef.current) mapRef.current.style.cursor = 'crosshair';

    const onMouseDown = (e: any) => {
      if (e.originalEvent) L.DomEvent.stop(e.originalEvent);
      rulerStartRef.current = e.latlng;
      if (rulerLineRef.current) map.removeLayer(rulerLineRef.current);
      rulerLineRef.current = L.polyline([e.latlng, e.latlng], {
        color: '#3b82f6',
        weight: 3,
        dashArray: '5, 5'
      }).addTo(map);
    };

    const onMouseMove = (e: any) => {
      if (e.originalEvent) L.DomEvent.stop(e.originalEvent);
      if (!rulerStartRef.current || !rulerLineRef.current) return;
      rulerLineRef.current.setLatLngs([rulerStartRef.current, e.latlng]);
      const dist = rulerStartRef.current.distanceTo(e.latlng); // meters
      setRulerDistance(dist);
    };

    const onMouseUp = () => {
      rulerStartRef.current = null;
    };

    map.on('mousedown', onMouseDown);
    map.on('mousemove', onMouseMove);
    map.on('mouseup', onMouseUp);

    return () => {
      map.off('mousedown', onMouseDown);
      map.off('mousemove', onMouseMove);
      map.off('mouseup', onMouseUp);
    };
  }, [isRulerMode, isMeasureMode]);

  // Temporary Labels Effect
  useEffect(() => {
    if (!mapInstanceRef.current) return;
    const map = mapInstanceRef.current;

    if (!isLabelMode) {
      if (mapRef.current && !isMeasureMode && !isSelectingLocation) {
        mapRef.current.style.cursor = '';
      }
      return;
    }

    if (mapRef.current) mapRef.current.style.cursor = 'crosshair';

    const onMapClick = (e: any) => {
      const text = window.prompt("Enter label text (it will be draggable). Right-click label to remove.");
      if (text && text.trim() !== "") {
        setTempLabels(prev => [...prev, { id: Date.now().toString(), lat: e.latlng.lat, lng: e.latlng.lng, text }]);
      }
    };

    map.on('click', onMapClick);
    return () => {
      map.off('click', onMapClick);
    };
  }, [isLabelMode, isMeasureMode, isSelectingLocation]);

  // Persistent Labels Effect
  const [isPersistentLabelMode, setIsPersistentLabelMode] = React.useState(false);

  useEffect(() => {
    if (!mapInstanceRef.current) return;
    const map = mapInstanceRef.current;

    if (!isPersistentLabelMode) {
      if (mapRef.current && !isMeasureMode && !isSelectingLocation && !isLabelMode) {
        mapRef.current.style.cursor = '';
      }
      return;
    }

    if (mapRef.current) mapRef.current.style.cursor = 'cell';

    const onMapClick = (e: any) => {
      if (!token) return;
      const text = window.prompt("Enter persistent label text (it will be draggable and saved to DB). Right-click label to remove.");
      if (text && text.trim() !== "") {
        fetch(apiUrl('/api/labels'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
          body: JSON.stringify({ latitude: e.latlng.lat, longitude: e.latlng.lng, text: text.trim(), color: '#ffffff', fontSize: 14 })
        }).catch(err => console.error("Failed to add label", err));
      }
    };

    map.on('click', onMapClick);
    return () => {
      map.off('click', onMapClick);
    };
  }, [isPersistentLabelMode, isMeasureMode, isSelectingLocation, isLabelMode, token]);

  // Render Persistent Labels
  useEffect(() => {
    if (!mapInstanceRef.current || !persistentLabels) return;

    // Use annotations layer group since it fits perfectly or create a new one. 
    // Wait, persistentLabels should probably have its own layer group. I will add it to annotations for now or create it dynamically.
    if (!layersRef.current.persistentLabels) {
      layersRef.current.persistentLabels = new L.LayerGroup().addTo(mapInstanceRef.current);
    }

    const layer = layersRef.current.persistentLabels;
    layer.clearLayers();

    persistentLabels.forEach(label => {
      const iconHtml = `<div class="bg-gray-800/80 px-2 py-1 border border-white/30 rounded shadow-xl whitespace-nowrap text-[10px] font-bold backdrop-blur-sm select-none hover:bg-gray-700/90 transition-colors" style="color: ${label.color || '#ffffff'}; pointer-events: auto;">${label.text}</div>`;

      const marker = L.marker([label.latitude, label.longitude], {
        icon: L.divIcon({
          html: iconHtml,
          className: 'custom-persistent-label',
          iconSize: null as any,
          iconAnchor: [0, 0]
        }),
        draggable: true,
        zIndexOffset: 8500
      });

      marker.on('dragend', (e) => {
        if (!token) return;
        const newLatLng = e.target.getLatLng();
        fetch(apiUrl(`/api/labels/${label.id}`), {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
          body: JSON.stringify({ latitude: newLatLng.lat, longitude: newLatLng.lng })
        }).catch(err => console.error("Failed to move label", err));
      });

      marker.on('contextmenu', (e) => {
        L.DomEvent.stopPropagation(e as any);
        if (!token) return;
        if (window.confirm(`Delete label "${label.text}"?`)) {
          fetch(apiUrl(`/api/labels/${label.id}`), {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${token}` }
          }).catch(err => console.error("Failed to delete label", err));
        }
      });

      marker.addTo(layer);
    });
  }, [persistentLabels, token]);

  // Render Temporary Labels
  useEffect(() => {
    if (!mapInstanceRef.current) return;

    layersRef.current.tempLabels.clearLayers();

    tempLabels.forEach(label => {
      const iconHtml = `<div class="bg-gray-900/90 text-white px-2 py-1 border border-white/20 rounded shadow-xl whitespace-nowrap text-[10px] font-bold backdrop-blur-sm select-none" style="pointer-events: auto;">${label.text}</div>`;

      const marker = L.marker([label.lat, label.lng], {
        icon: L.divIcon({
          html: iconHtml,
          className: 'custom-temp-label',
          iconSize: null as any, // explicitly use null to inform leaflet to remove fixed size attributes
          iconAnchor: [0, 0] // Top-left anchor relative to click
        }),
        draggable: true,
        zIndexOffset: 9000 // Ensure these are always on top
      });

      marker.on('dragend', (e) => {
        const newLatLng = e.target.getLatLng();
        setTempLabels(prev => prev.map(l => l.id === label.id ? { ...l, lat: newLatLng.lat, lng: newLatLng.lng } : l));
      });

      marker.on('contextmenu', (e) => {
        L.DomEvent.stopPropagation(e as any); // prevent map context menu from bubbling
        setTempLabels(prev => prev.filter(l => l.id !== label.id));
      });

      marker.addTo(layersRef.current.tempLabels);
    });
  }, [tempLabels]);

  return (
    <div className="relative w-full h-full">
      <div
        ref={mapRef}
        className="w-full h-full rounded-lg"
        style={{ minHeight: '500px' }}
      />

      {/* Layer Controls (Collapsible for unobstructed map view) */}
      {showControls && (
        <div className="absolute bottom-4 left-4 z-[1000] flex flex-col items-start gap-2">
          {isControlsExpanded && (
            <div className="bg-gray-900/95 p-3.5 rounded-xl border border-white/15 text-white text-xs space-y-2.5 backdrop-blur-md shadow-2xl w-64">
              <div className="flex items-center justify-between border-b border-white/10 pb-2">
                <span className="font-bold text-gray-300 uppercase tracking-[0.16em] text-[10px]">
                  Layers &amp; Tools
                </span>
                <button
                  type="button"
                  onClick={() => setIsControlsExpanded(false)}
                  className="text-gray-400 hover:text-white p-0.5 rounded"
                  title="Collapse controls"
                >
                  <X size={14} />
                </button>
              </div>

              <div className="space-y-1.5">
                <div className="text-[9px] text-gray-500 uppercase tracking-[0.16em]">
                  Map Layers
                </div>
                <label className="flex items-center space-x-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showSatellite}
                    onChange={e => setShowSatellite(e.target.checked)}
                    className="rounded bg-gray-700 border-gray-600 text-blue-500 focus:ring-blue-500"
                  />
                  <span>Satellite imagery</span>
                </label>
                <label className="flex items-center space-x-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showBearings}
                    onChange={e => setShowBearings(e.target.checked)}
                    className="rounded bg-gray-700 border-gray-600 text-blue-500 focus:ring-blue-500"
                  />
                  <span title="Lines-of-bearing from each terminal">Bearings</span>
                </label>
                <label className="flex items-center space-x-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showHeatmap}
                    onChange={e => setShowHeatmap(e.target.checked)}
                    className="rounded bg-gray-700 border-gray-600 text-blue-500 focus:ring-blue-500"
                  />
                  <span title="Probability field of likely emitter positions">
                    Probability heatmap
                  </span>
                </label>
                <label className="flex items-center space-x-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showConfidence}
                    onChange={e => setShowConfidence(e.target.checked)}
                    className="rounded bg-gray-700 border-gray-600 text-blue-500 focus:ring-blue-500"
                  />
                  <span title="Uncertainty radius for current fixes">
                    Confidence region
                  </span>
                </label>
                <label className="flex items-center space-x-2 cursor-pointer text-yellow-500">
                  <input
                    type="checkbox"
                    checked={enableAccumulation}
                    onChange={e => {
                      setEnableAccumulation(e.target.checked);
                      if (!e.target.checked) accumulatedGridRef.current.clear();
                    }}
                    className="rounded bg-gray-700 border-gray-600 text-yellow-500 focus:ring-yellow-500"
                  />
                  <span title="Persist heatmap over time to reveal stable emitters">
                    Accumulate heatmap
                  </span>
                </label>
              </div>

              <div className="h-px bg-white/10" />

              <div className="space-y-1.5">
                <div className="text-[9px] text-gray-500 uppercase tracking-[0.16em]">
                  Tools
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShowCoordsTooltip(!showCoordsTooltip)}
                    className={`flex items-center space-x-1.5 px-2 py-1.5 rounded-lg text-[11px] transition-colors ${showCoordsTooltip ? 'bg-blue-600 text-white' : 'bg-white/5 hover:bg-white/10 text-gray-300'}`}
                    title="Show real-time coordinates under cursor"
                  >
                    <Crosshair size={12} />
                    <span>Coords</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsMeasureMode(!isMeasureMode)}
                    className={`flex items-center space-x-1.5 px-2 py-1.5 rounded-lg text-[11px] transition-colors ${isMeasureMode ? 'bg-blue-600 text-white' : 'bg-white/5 hover:bg-white/10 text-gray-300'}`}
                    title="Drag on map to measure area and extents"
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect width="18" height="18" x="3" y="3" rx="2" />
                      <path d="M3 9h18" />
                      <path d="M9 3v18" />
                    </svg>
                    <span>Area</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsRulerMode(!isRulerMode)}
                    className={`flex items-center space-x-1.5 px-2 py-1.5 rounded-lg text-[11px] transition-colors ${isRulerMode ? 'bg-blue-600 text-white' : 'bg-white/5 hover:bg-white/10 text-gray-300'}`}
                    title="Drag on map to measure linear distance"
                  >
                    <Ruler size={12} />
                    <span>Ruler</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsLabelMode(!isLabelMode)}
                    className={`flex items-center space-x-1.5 px-2 py-1.5 rounded-lg text-[11px] transition-colors ${isLabelMode ? 'bg-blue-600 text-white' : 'bg-white/5 hover:bg-white/10 text-gray-300'}`}
                    title="Click on the map to add temporary draggable labels"
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M4 7V4h16v3M9 20h6M12 4v16" />
                    </svg>
                    <span>Note</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsPersistentLabelMode(!isPersistentLabelMode)}
                    className={`flex items-center space-x-1.5 px-2 py-1.5 rounded-lg text-[11px] transition-colors ${isPersistentLabelMode ? 'bg-purple-600 text-white' : 'bg-white/5 hover:bg-white/10 text-gray-300'}`}
                    title="Click on the map to add permanent draggable labels"
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M4 7V4h16v3M9 20h6M12 4v16" />
                      <circle cx="19" cy="19" r="2" fill="currentColor" />
                    </svg>
                    <span>Pin Label</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAnnotations(!showAnnotations)}
                    className={`flex items-center space-x-1.5 px-2 py-1.5 rounded-lg text-[11px] transition-colors ${showAnnotations ? 'bg-blue-600 text-white' : 'bg-white/5 hover:bg-white/10 text-gray-300'}`}
                    title="Toggle visibility of all map annotations"
                  >
                    <Layers size={12} />
                    <span>Pins</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      if (!mapInstanceRef.current) return;
                      const map = mapInstanceRef.current;
                      const bounds = L.latLngBounds([]);
                      stations.forEach(s => bounds.extend([s.latitude, s.longitude]));
                      results.forEach(r => {
                        if (r.estimatedLocation) {
                          bounds.extend([
                            r.estimatedLocation.latitude,
                            r.estimatedLocation.longitude,
                          ]);
                        }
                      });
                      if (bounds.isValid()) {
                        map.fitBounds(bounds, { padding: [60, 60], maxZoom: 16 });
                      }
                    }}
                    className="flex items-center justify-center space-x-1.5 px-2 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-gray-300 transition-colors text-[11px]"
                    title="Fit view to all active stations and locks"
                  >
                    <span>Fit All</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (onResetMap) onResetMap();
                      setTempLabels([]);
                    }}
                    className="flex items-center justify-center space-x-1.5 px-2 py-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-400 transition-colors border border-red-500/20 text-[11px] font-bold"
                    title="Clear all transient data (markers, heatmaps, query circles)"
                  >
                    <span>Clear Map</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() => setIsControlsExpanded(prev => !prev)}
            className={`flex items-center gap-2 px-3 py-2 rounded-xl shadow-lg font-mono text-xs font-bold transition-all border backdrop-blur-md ${
              isControlsExpanded
                ? 'bg-blue-600 text-white border-blue-400'
                : 'bg-gray-900/90 hover:bg-gray-800 text-gray-200 border-white/10'
            }`}
            title="Toggle Map Layers &amp; Tools"
          >
            <Layers size={14} className={isControlsExpanded ? 'text-white' : 'text-cyan-400'} />
            <span>Layers &amp; Tools</span>
          </button>
        </div>
      )}


      {/* Coordinates Tooltip */}
      {showControls && showCoordsTooltip && mouseCoords && (
        <div className="absolute top-20 left-1/2 -translate-x-1/2 z-[1000] bg-gray-900/90 text-white px-4 py-2 rounded-2xl shadow-2xl border border-white/20 flex items-center space-x-3 pointer-events-none backdrop-blur-md">
          <div className="flex flex-col">
            <span className="text-[10px] uppercase font-bold text-blue-400 leading-none mb-1 tracking-widest">Map Coordinates</span>
            <div className="flex items-baseline space-x-3 font-mono">
              <div className="flex flex-col">
                <span className="text-xs text-gray-500 uppercase tracking-tighter">Latitude</span>
                <span className="text-sm font-black">{mouseCoords.lat.toFixed(6)}°</span>
              </div>
              <div className="w-px h-6 bg-white/10 self-end mb-1"></div>
              <div className="flex flex-col">
                <span className="text-xs text-gray-500 uppercase tracking-tighter">Longitude</span>
                <span className="text-sm font-black">{mouseCoords.lng.toFixed(6)}°</span>
              </div>
            </div>
          </div>
          <div className="w-px h-8 bg-white/20"></div>
          <Crosshair className="text-blue-500 animate-pulse" size={18} />
        </div>
      )}

      {/* Measure Tool Display */}
      {showControls && isMeasureMode && measureArea !== null && measureDimensions && (
        <div className="absolute top-20 left-1/2 -translate-x-1/2 z-[1000] bg-blue-600 text-white px-4 py-2 rounded-2xl shadow-2xl border-2 border-white flex items-center space-x-4 pointer-events-none backdrop-blur-md">
          <div className="flex flex-col">
            <span className="text-[10px] uppercase font-bold opacity-80 leading-none mb-1">Area Details</span>
            <div className="flex items-baseline space-x-2">
              <span className="text-xl font-black tracking-tight leading-none">
                {measureArea < 1
                  ? `${(measureArea * 1000000).toLocaleString(undefined, { maximumFractionDigits: 0 })} m²`
                  : `${measureArea.toLocaleString(undefined, { maximumFractionDigits: 2 })} km²`}
              </span>
            </div>
          </div>
          <div className="w-px h-8 bg-white/30"></div>
          <div className="flex flex-col text-xs font-mono">
            <div className="flex justify-between space-x-4">
              <span className="opacity-70">Length:</span>
              <span className="font-bold">{measureDimensions.height.toLocaleString(undefined, { maximumFractionDigits: 1 })}m</span>
            </div>
            <div className="flex justify-between space-x-4">
              <span className="opacity-70">Breadth:</span>
              <span className="font-bold">{measureDimensions.width.toLocaleString(undefined, { maximumFractionDigits: 1 })}m</span>
            </div>
          </div>
          <div className="w-px h-8 bg-white/30"></div>
          <div className="text-[10px] whitespace-nowrap opacity-90 leading-tight">
            Drag on map<br />to measure
          </div>
        </div>
      )}

      {/* Ruler Tool Display */}
      {showControls && isRulerMode && rulerDistance !== null && (
        <div className="absolute top-20 left-1/2 -translate-x-1/2 z-[1000] bg-blue-600 text-white px-6 py-3 rounded-2xl shadow-2xl border-2 border-white flex items-center space-x-4 pointer-events-none backdrop-blur-md">
          <div className="flex flex-col">
            <span className="text-[10px] uppercase font-bold opacity-80 leading-none mb-1">Linear Distance</span>
            <div className="flex items-baseline space-x-2">
              <span className="text-2xl font-black tracking-tight leading-none">
                {rulerDistance < 1000
                  ? `${rulerDistance.toLocaleString(undefined, { maximumFractionDigits: 1 })} m`
                  : `${(rulerDistance / 1000).toLocaleString(undefined, { maximumFractionDigits: 3 })} km`}
              </span>
            </div>
          </div>
          <div className="w-px h-8 bg-white/30"></div>
          <div className="flex flex-col text-xs font-mono">
            <div className="flex justify-between space-x-4">
              <span className="opacity-70">Calculated via Haversine</span>
            </div>
          </div>
          <div className="w-px h-8 bg-white/30"></div>
          <Ruler className="text-white animate-pulse" size={20} />
        </div>
      )}

      {/* Connection status overlay & HUD filters */}
      {showControls && (
        <div className="absolute top-4 right-4 z-[1000] flex items-center gap-2">
          {/* Quick Lock View HUD Button */}
          <button
            type="button"
            onClick={() => {
              const next = !isAutoFitLocked;
              setIsAutoFitLocked(next);
              if (next) {
                lastSelectedKeyRef.current = "";
              }
            }}
            className={`flex items-center px-3 py-2 rounded-lg shadow-lg font-mono text-xs font-bold transition-all border ${
              isAutoFitLocked
                ? 'bg-blue-600 hover:bg-blue-500 text-white border-blue-400 shadow-blue-500/30'
                : 'bg-gray-900/85 hover:bg-gray-800 text-gray-300 border-white/10 backdrop-blur-md'
            }`}
            title="Lock view and zoom in to selected location fixes"
          >
            <Crosshair size={14} className={`mr-1.5 ${isAutoFitLocked ? 'text-white' : 'text-blue-400'}`} />
            <span>LOCK VIEW</span>
            {isAutoFitLocked && (
              <span className="ml-1.5 w-2 h-2 rounded-full bg-white animate-pulse" />
            )}
          </button>

          {/* Quick 3+ Stations Filter HUD Button */}
          <button
            type="button"
            onClick={() => {
              const next = !filterOnlyThreePlusStations;
              setFilterOnlyThreePlusStations(next);
              if (onToggleFilterOnlyThreePlusStations) {
                onToggleFilterOnlyThreePlusStations(next);
              }
            }}
            className={`flex items-center px-3 py-2 rounded-lg shadow-lg font-mono text-xs font-bold transition-all border ${
              filterOnlyThreePlusStations
                ? 'bg-cyan-500 hover:bg-cyan-400 text-black border-cyan-300 shadow-cyan-500/30'
                : 'bg-gray-900/85 hover:bg-gray-800 text-gray-300 border-white/10 backdrop-blur-md'
            }`}
            title="Filter map to show only location fixes that have 3 or more stations"
          >
            <Radio size={14} className={`mr-1.5 ${filterOnlyThreePlusStations ? 'text-black' : 'text-cyan-400'}`} />
            <span>3+ STATIONS ONLY</span>
            {filterOnlyThreePlusStations && (
              <span className="ml-1.5 w-2 h-2 rounded-full bg-black animate-pulse" />
            )}
          </button>

          <div className={`flex items-center px-3 py-2 rounded-lg shadow-lg ${isConnected ? 'bg-green-600 text-white' : 'bg-red-600 text-white'
            }`}>
            <div className={`w-2 h-2 rounded-full mr-2 ${isConnected ? 'bg-green-300' : 'bg-red-300'
              }`} />
            <span className="text-sm font-medium">
              {isConnected ? 'Connected' : 'Disconnected'}
            </span>
          </div>
        </div>
      )}

      {/* Annotation Creation/Edit Modal */}
      {isAnnotationModalOpen && annotationDraft && (
        <div className="absolute inset-0 z-[2000] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-gray-900 border border-white/10 rounded-2xl shadow-2xl w-full max-w-md overflow-hidden transform scale-100 transition-all">
            <div className="px-6 py-4 border-b border-white/5 flex items-center justify-between bg-white/5">
              <h3 className="text-lg font-bold text-white flex items-center">
                <MapPin className="mr-2 text-blue-400" size={20} />
                {editingAnnotationId ? 'Edit Annotation' : 'Drop Annotation'}
              </h3>
              <button
                onClick={() => {
                  setIsAnnotationModalOpen(false);
                  setEditingAnnotationId(null);
                  setNewAnnotation({ title: '', description: '', color: '#3B82F6' });
                }}
                className="text-gray-400 hover:text-white transition-colors"
              >
                <X size={20} />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase tracking-widest mb-1.5">Title</label>
                <input
                  autoFocus
                  type="text"
                  value={newAnnotation.title}
                  onChange={e => setNewAnnotation(prev => ({ ...prev, title: e.target.value }))}
                  placeholder="e.g. Signal Source Alpha"
                  className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:ring-2 focus:ring-blue-500/50 transition-all placeholder:text-gray-600"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase tracking-widest mb-1.5">Description (Optional)</label>
                <textarea
                  value={newAnnotation.description}
                  onChange={e => setNewAnnotation(prev => ({ ...prev, description: e.target.value }))}
                  placeholder="Add details about this location..."
                  rows={3}
                  className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:ring-2 focus:ring-blue-500/50 transition-all placeholder:text-gray-600"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-gray-500 uppercase tracking-widest mb-1.5">Latitude</label>
                  <input
                    type="number"
                    step="0.000001"
                    value={annotationDraft.lat}
                    onChange={e => setAnnotationDraft(prev => prev ? ({ ...prev, lat: parseFloat(e.target.value) }) : null)}
                    className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:ring-2 focus:ring-blue-500/50 transition-all"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-500 uppercase tracking-widest mb-1.5">Longitude</label>
                  <input
                    type="number"
                    step="0.000001"
                    value={annotationDraft.lng}
                    onChange={e => setAnnotationDraft(prev => prev ? ({ ...prev, lng: parseFloat(e.target.value) }) : null)}
                    className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:ring-2 focus:ring-blue-500/50 transition-all"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase tracking-widest mb-1.5">Marker Color</label>
                <div className="flex gap-3">
                  {['#3B82F6', '#EF4444', '#10B981', '#F59E0B', '#8B5CF6'].map(color => (
                    <button
                      key={color}
                      onClick={() => setNewAnnotation(prev => ({ ...prev, color }))}
                      className={`w-8 h-8 rounded-full border-2 transition-all ${newAnnotation.color === color ? 'border-white scale-110 shadow-lg' : 'border-transparent opacity-60 hover:opacity-100'}`}
                      style={{ background: color }}
                    />
                  ))}
                </div>
              </div>

              <div className="pt-2 flex gap-3">
                <button
                  onClick={() => {
                    setIsAnnotationModalOpen(false);
                    setEditingAnnotationId(null);
                    setNewAnnotation({ title: '', description: '', color: '#3B82F6' });
                  }}
                  className="flex-1 px-4 py-2.5 bg-white/5 hover:bg-white/10 rounded-xl text-sm font-bold text-gray-300 transition-all"
                >
                  Cancel
                </button>
                <button
                  disabled={!newAnnotation.title || isSavingAnnotation || !annotationDraft}
                  onClick={async () => {
                    setIsSavingAnnotation(true);
                    try {
                      const url = editingAnnotationId
                        ? apiUrl(`/api/annotations/${editingAnnotationId}`)
                        : apiUrl('/api/annotations');

                      const res = await fetch(url, {
                        method: editingAnnotationId ? 'PUT' : 'POST',
                        headers: {
                          'Content-Type': 'application/json',
                          'Authorization': `Bearer ${token}`
                        },
                        body: JSON.stringify({
                          ...newAnnotation,
                          latitude: annotationDraft!.lat,
                          longitude: annotationDraft!.lng,
                          icon: 'pin'
                        })
                      });
                      if (res.ok) {
                        setIsAnnotationModalOpen(false);
                        setEditingAnnotationId(null);
                        setNewAnnotation({ title: '', description: '', color: '#3B82F6' });
                      }
                    } catch (e) {
                      console.error('Failed to save annotation:', e);
                    } finally {
                      setIsSavingAnnotation(false);
                    }
                  }}
                  className="flex-1 px-4 py-2.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl text-sm font-bold text-white transition-all shadow-lg shadow-blue-500/20"
                >
                  {isSavingAnnotation ? 'Saving...' : (editingAnnotationId ? 'Update Annotation' : 'Drop Pin')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default React.memo(KrakenMap);
