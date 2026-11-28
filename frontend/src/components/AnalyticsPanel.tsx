import React, { useEffect, useMemo, useState } from 'react';
import { Activity, BarChart2, Clock, Globe, MapPin, Radio, Search, Hexagon } from 'lucide-react';
import { apiUrl } from '../utils/api';
import { useAuth } from '../contexts/AuthContext';
import FixDetailModal from './FixDetailModal';

interface LocalizationLog {
  id: number;
  timestamp: number;
  latitude: number;
  longitude: number;
  confidence: number;
  stations_used: any[];
  frequency?: number;
}

interface BatchHistoryItem {
  analysisId: string;
  timestamp: number;
  fileCount: number;
  resultCount: number;
  status: 'complete' | 'processing' | 'error';
  type?: string;
}

interface MeasurementRow {
  timestamp: number;
  station_id: number;
  station_name: string;
  confidence: number;
  frequency: number;
}

interface AnalyticsPanelProps {
  realtimeLogs: LocalizationLog[];
  batchHistory: BatchHistoryItem[];
  onPlotOnMap?: (markers: { latitude: number; longitude: number; label?: string }[]) => void;
  onHeatmapGenerated?: (data: any[]) => void;
  isSelectingOnMap?: boolean;
  onToggleSelection?: () => void;
  lastSelectedLocation?: { latitude: number; longitude: number } | null;
  onSpatialConfigChange?: (config: { latitude: number; longitude: number; radius: number }) => void;
  onOpenPersistence?: () => void;
  isDrawingPolygon?: boolean;
  onTogglePolygonDrawing?: () => void;
  polygonVertices?: { lat: number; lng: number }[];
  onClearPolygon?: () => void;
}

type QueryTab = 'spatial' | 'frequency' | 'temporal';

const AnalyticsPanel: React.FC<AnalyticsPanelProps> = ({ 
  realtimeLogs, batchHistory, onPlotOnMap, onHeatmapGenerated,
  isSelectingOnMap = false, onToggleSelection, lastSelectedLocation, onSpatialConfigChange,
  onOpenPersistence,
  isDrawingPolygon = false, onTogglePolygonDrawing, polygonVertices = [], onClearPolygon
}) => {
  const { token } = useAuth();
  const [measurements, setMeasurements] = useState<MeasurementRow[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  // Modal State
  const [selectedFix, setSelectedFix] = useState<LocalizationLog | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);

  // Query Tab State
  const [activeTab, setActiveTab] = useState<QueryTab>('spatial');
  const [queryLoading, setQueryLoading] = useState(false);
  const [queryError, setQueryError] = useState<string | null>(null);

  // Spatial Query State
  const [spatialLat, setSpatialLat] = useState('');
  const [spatialLon, setSpatialLon] = useState('');
  const [spatialRadius, setSpatialRadius] = useState('100');
  const [spatialResults, setSpatialResults] = useState<{ results: any[], total: number } | null>(null);
  const [spatialPage, setSpatialPage] = useState(0);
  const [isFetchingMore, setIsFetchingMore] = useState(false);
  const SPATIAL_LIMIT = 50;

  // Spatial query mode: 'circle' or 'polygon'
  const [spatialMode, setSpatialMode] = useState<'circle' | 'polygon'>('circle');

  const [totalDetectionsCount, setTotalDetectionsCount] = useState(0);

  // Helper for local datetime-local format
  const getLocalTimestamp = (date: Date = new Date()) => {
    const offset = date.getTimezoneOffset();
    const localDate = new Date(date.getTime() - offset * 60 * 1000);
    return localDate.toISOString().slice(0, 16);
  };

  // Frequency Query State
  const [freqStartTime, setFreqStartTime] = useState(() => {
    const d = new Date();
    d.setHours(d.getHours() - 24);
    return getLocalTimestamp(d);
  });
  const [freqEndTime, setFreqEndTime] = useState(() => getLocalTimestamp());
  const [freqResults, setFreqResults] = useState<any>(null);

  // Temporal Query State
  const [tempStartTime, setTempStartTime] = useState(() => {
    const d = new Date();
    d.setHours(d.getHours() - 24);
    return getLocalTimestamp(d);
  });
  const [tempEndTime, setTempEndTime] = useState(() => getLocalTimestamp());
  const [tempBucketSize, setTempBucketSize] = useState<'hour' | 'day'>('hour');
  const [tempResults, setTempResults] = useState<any>(null);

  // Sync with map selection
  useEffect(() => {
    if (lastSelectedLocation) {
      setSpatialLat(lastSelectedLocation.latitude.toString());
      setSpatialLon(lastSelectedLocation.longitude.toString());
    }
  }, [lastSelectedLocation]);

  // Sync spatial config for map visualization
  useEffect(() => {
    if (onSpatialConfigChange && spatialLat && spatialLon && spatialRadius) {
      const lat = parseFloat(spatialLat);
      const lon = parseFloat(spatialLon);
      const radius = parseFloat(spatialRadius);
      if (!isNaN(lat) && !isNaN(lon) && !isNaN(radius)) {
        onSpatialConfigChange({ latitude: lat, longitude: lon, radius });
      }
    }
  }, [spatialLat, spatialLon, spatialRadius, onSpatialConfigChange]);

  // Fetch measurement KPIs
  useEffect(() => {
    let cancelled = false;
    const fetchMeasurements = async () => {
      if (!token) return;
      setIsLoading(true);
      try {
        const endTime = Date.now();
        const startOfToday = new Date();
        startOfToday.setHours(0, 0, 0, 0);
        const startTime = startOfToday.getTime();
        const res = await fetch(apiUrl('/api/measurements/query'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`,
          },
          body: JSON.stringify({ startTime, endTime, limit: 2000 }),
        });
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled && data && Array.isArray(data.results)) {
          setMeasurements(
            data.results.map((m: any) => ({
              timestamp: m.timestamp,
              station_id: m.station_id,
              station_name: m.station_name || `Station ${m.station_id}`,
              confidence: m.confidence ?? 0,
              frequency: m.frequency ?? 0,
            }))
          );
          // Store the true total for the KPI
          setTotalDetectionsCount(data.total || data.results.length);
        }
      } catch {
        // Best-effort analytics
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };
    fetchMeasurements();
    return () => { cancelled = true; };
  }, [token]);

  const {
    recentLockCount,
    batchCompleteCount,
  } = useMemo(() => {
    const now = Date.now();
    return {
      recentLockCount: realtimeLogs.filter(l => now - l.timestamp < 10 * 60 * 1000).length,
      batchCompleteCount: batchHistory.filter(b => b.status === 'complete').length,
    };
  }, [measurements, realtimeLogs, batchHistory]);

  // Query Handlers
  const runSpatialQuery = async () => {
    if (!spatialLat || !spatialLon) { setQueryError('Latitude and Longitude are required.'); return; }
    setQueryLoading(true);
    setQueryError(null);
    setSpatialPage(0);
    try {
      const res = await fetch(apiUrl(`/api/analytics/spatial?lat=${spatialLat}&lon=${spatialLon}&radiusMeters=${spatialRadius}&limit=${SPATIAL_LIMIT}&offset=0`), {
        headers: { 'Authorization': `Bearer ${token}` },
      });
      if (!res.ok) throw new Error((await res.json()).error || 'Query failed');
      const data = await res.json();
      setSpatialResults({ results: data.results, total: data.total });
    } catch (e: any) {
      setQueryError(e.message);
    } finally {
      setQueryLoading(false);
    }
  };

  const runPolygonQuery = async () => {
    if (polygonVertices.length < 3) { setQueryError('Draw at least 3 vertices on the map to define a polygon.'); return; }
    setQueryLoading(true);
    setQueryError(null);
    setSpatialPage(0);
    try {
      const res = await fetch(apiUrl('/api/analytics/spatial-polygon'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({ polygon: polygonVertices, limit: SPATIAL_LIMIT, offset: 0 }),
      });
      if (!res.ok) throw new Error((await res.json()).error || 'Query failed');
      const data = await res.json();
      setSpatialResults({ results: data.results, total: data.total });
    } catch (e: any) {
      setQueryError(e.message);
    } finally {
      setQueryLoading(false);
    }
  };

  const loadMoreSpatialResults = async () => {
    if (isFetchingMore || !spatialResults || spatialResults.results.length >= spatialResults.total) return;

    setIsFetchingMore(true);
    const nextPage = spatialPage + 1;
    const offset = nextPage * SPATIAL_LIMIT;

    try {
      const res = await fetch(apiUrl(`/api/analytics/spatial?lat=${spatialLat}&lon=${spatialLon}&radiusMeters=${spatialRadius}&limit=${SPATIAL_LIMIT}&offset=${offset}`), {
        headers: { 'Authorization': `Bearer ${token}` },
      });
      if (!res.ok) return;
      const data = await res.json();
      
      setSpatialResults(prev => ({
        results: [...(prev?.results || []), ...data.results],
        total: data.total
      }));
      setSpatialPage(nextPage);
    } catch (e) {
      console.error('Failed to load more results', e);
    } finally {
      setIsFetchingMore(false);
    }
  };

  const handleSpatialScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const { scrollTop, scrollHeight, clientHeight } = e.currentTarget;
    if (scrollHeight - scrollTop <= clientHeight + 100) {
      loadMoreSpatialResults();
    }
  };

  const runFrequencyQuery = async () => {
    setQueryLoading(true);
    setQueryError(null);
    try {
      const startMs = new Date(freqStartTime).getTime();
      const endMs = new Date(freqEndTime).getTime();
      const res = await fetch(apiUrl(`/api/analytics/frequencies?startTime=${startMs}&endTime=${endMs}`), {
        headers: { 'Authorization': `Bearer ${token}` },
      });
      if (!res.ok) throw new Error((await res.json()).error || 'Query failed');
      const data = await res.json();
      setFreqResults(data);
    } catch (e: any) {
      setQueryError(e.message);
    } finally {
      setQueryLoading(false);
    }
  };

  const runTemporalQuery = async () => {
    setQueryLoading(true);
    setQueryError(null);
    try {
      const startMs = new Date(tempStartTime).getTime();
      const endMs = new Date(tempEndTime).getTime();
      const res = await fetch(apiUrl(`/api/analytics/temporal?startTime=${startMs}&endTime=${endMs}&bucketSize=${tempBucketSize}`), {
        headers: { 'Authorization': `Bearer ${token}` },
      });
      if (!res.ok) throw new Error((await res.json()).error || 'Query failed');
      const data = await res.json();
      setTempResults(data);
    } catch (e: any) {
      setQueryError(e.message);
    } finally {
      setQueryLoading(false);
    }
  };

  const inputClass = "w-full bg-gray-900/80 border border-white/10 rounded-lg px-3 py-1.5 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-blue-500/50 focus:ring-1 focus:ring-blue-500/30 transition-all";
  const labelClass = "text-[9px] font-black text-gray-500 uppercase tracking-widest mb-1 block";

  return (
    <div className="glass-panel h-full p-4 flex flex-col overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-blue-500/10 rounded-xl border border-blue-500/30">
            <BarChart2 className="w-4 h-4 text-blue-400" />
          </div>
          <div>
            <h2 className="text-xs font-black text-white tracking-[0.25em] uppercase">
              Analytics
            </h2>
            <p className="text-[10px] text-gray-500 uppercase tracking-[0.18em] font-bold">
              Query Engine
            </p>
          </div>
        </div>
        {(isLoading || queryLoading) && (
          <div className="flex items-center gap-2 text-[10px] text-blue-400">
            <Activity className="w-3 h-3 animate-spin" />
            {queryLoading ? 'Querying...' : 'Syncing'}
          </div>
        )}
      </div>

      {/* KPI row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mb-3">
        <div className="glass-card p-2.5 border-white/5">
          <div className="flex items-center justify-between mb-0.5">
            <span className="text-[8px] font-black text-gray-500 uppercase tracking-widest flex items-center gap-1">
              Detections
              <span className="text-[7px] bg-white/5 text-gray-400 px-1 py-0.5 rounded normal-case tracking-normal">Today</span>
            </span>
            <Radio className="w-3 h-3 text-blue-400" />
          </div>
          <div className="text-base font-black text-blue-300 leading-none">{totalDetectionsCount.toLocaleString()}</div>
        </div>
        <div className="glass-card p-2.5 border-white/5">
          <div className="flex items-center justify-between mb-0.5">
            <span className="text-[8px] font-black text-gray-500 uppercase tracking-widest flex items-center gap-1">
              Recent
              <span className="text-[7px] bg-white/5 text-gray-400 px-1 py-0.5 rounded normal-case tracking-normal">10m</span>
            </span>
            <MapPin className="w-3 h-3 text-emerald-400" />
          </div>
          <div className="text-base font-black text-emerald-300 leading-none">{recentLockCount}</div>
        </div>
        <div className="glass-card p-2.5 border-white/5">
          <div className="flex items-center justify-between mb-0.5">
            <span className="text-[8px] font-black text-gray-500 uppercase tracking-widest">Archives</span>
            <Activity className="w-3 h-3 text-violet-400" />
          </div>
          <div className="text-base font-black text-violet-300 leading-none">{batchCompleteCount}</div>
        </div>
      </div>

      {/* Heatmap Generator */}
      {onHeatmapGenerated && (
        <div className="mb-3 p-2.5 bg-white/[0.03] border border-white/5 rounded-xl flex items-center gap-2">
          <Globe className="w-3.5 h-3.5 text-orange-400 shrink-0" />
          <span className="text-[9px] font-black text-gray-400 uppercase tracking-widest">Heatmap</span>
          <button
            className="ml-auto text-[10px] font-bold px-3 py-1 bg-orange-600/30 border border-orange-500/30 text-orange-300 rounded-lg hover:bg-orange-600/50 transition-colors"
            onClick={async () => {
              try {
                setQueryLoading(true);
                const res = await fetch(apiUrl(`/api/analytics/heatmap?startTime=${new Date(freqStartTime).getTime()}&endTime=${new Date(freqEndTime).getTime()}&limit=10000`), {
                  headers: { 'Authorization': `Bearer ${token}` },
                });
                const data = await res.json();
                if (data.success) onHeatmapGenerated(data.points || []);
              } catch (e) {
                console.error('Heatmap fetch failed:', e);
              } finally {
                setQueryLoading(false);
              }
            }}
          >
            Generate
          </button>
          <div className="w-[1px] h-3 bg-white/10 mx-1" />
          <button
            onClick={onOpenPersistence}
            className="text-[10px] font-bold px-3 py-1 bg-purple-600/30 border border-purple-500/30 text-purple-300 rounded-lg hover:bg-purple-600/50 transition-colors flex items-center gap-1.5"
          >
            <Activity size={12} />
            Persistence
          </button>
        </div>
      )}

      {/* Query Tabs */}
      <div className="flex gap-1 mb-3 bg-white/5 rounded-xl p-1 border border-white/5">
        {([
          { key: 'spatial' as QueryTab, icon: Globe, label: 'Spatial', color: 'blue' },
          { key: 'frequency' as QueryTab, icon: Radio, label: 'Frequency', color: 'emerald' },
          { key: 'temporal' as QueryTab, icon: Clock, label: 'Temporal', color: 'violet' },
        ]).map(tab => (
          <button
            key={tab.key}
            onClick={() => { 
              setActiveTab(tab.key); 
              setQueryError(null); 
              // Always refresh end time to now when switching tabs
              const now = getLocalTimestamp();
              setFreqEndTime(now);
              setTempEndTime(now);
            }}
            className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-all
              ${activeTab === tab.key
                ? `bg-${tab.color}-500/20 text-${tab.color}-300 border border-${tab.color}-500/30 shadow-lg shadow-${tab.color}-500/10`
                : 'text-gray-500 hover:text-gray-300 hover:bg-white/5 border border-transparent'
              }`}
          >
            <tab.icon className="w-3 h-3" />
            {tab.label}
          </button>
        ))}
      </div>

      {/* Query Forms */}
      <div className="flex-1 overflow-y-auto custom-scrollbar space-y-3">
        {queryError && (
          <div className="bg-red-500/10 border border-red-500/30 rounded-xl px-3 py-2 text-[10px] text-red-300">
            {queryError}
          </div>
        )}

        {/* --- Spatial Tab --- */}
        {activeTab === 'spatial' && (
          <div className="space-y-3">
            <div className="glass-card p-3 border-white/5 space-y-2">
              <div className="flex items-center gap-2 mb-1">
                <Globe className="w-3.5 h-3.5 text-blue-400" />
                <span className="text-[10px] font-black text-white uppercase tracking-widest">Geospatial Query</span>
              </div>

              {/* Circle / Polygon Mode Toggle */}
              <div className="flex gap-1 mb-2 bg-white/5 rounded-lg p-0.5 border border-white/5">
                <button
                  onClick={() => { setSpatialMode('circle'); setSpatialResults(null); }}
                  className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-md text-[9px] font-bold uppercase tracking-wider transition-all
                    ${spatialMode === 'circle'
                      ? 'bg-blue-500/20 text-blue-300 border border-blue-500/30'
                      : 'text-gray-500 hover:text-gray-300 border border-transparent'
                    }`}
                >
                  <Globe className="w-3 h-3" />
                  Circle
                </button>
                <button
                  onClick={() => { setSpatialMode('polygon'); setSpatialResults(null); }}
                  className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-md text-[9px] font-bold uppercase tracking-wider transition-all
                    ${spatialMode === 'polygon'
                      ? 'bg-violet-500/20 text-violet-300 border border-violet-500/30'
                      : 'text-gray-500 hover:text-gray-300 border border-transparent'
                    }`}
                >
                  <Hexagon className="w-3 h-3" />
                  Polygon
                </button>
              </div>

              {spatialMode === 'circle' ? (
                <>
              <p className="text-[10px] text-gray-500 leading-relaxed">Find all fixes within a radius of a geographic point.</p>
              
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="relative">
                  <label className={labelClass}>Latitude</label>
                  <div className="flex gap-1">
                    <input type="text" value={spatialLat} onChange={e => setSpatialLat(e.target.value)} className={inputClass} placeholder="22.63000" />
                    <button
                      onClick={() => onToggleSelection && onToggleSelection()}
                      title="Select center point from map"
                      className={`shrink-0 p-1.5 rounded-lg border transition-all ${
                        isSelectingOnMap 
                          ? 'bg-blue-600 text-white border-blue-500 shadow-[0_0_10px_rgba(37,99,235,0.4)]' 
                          : 'bg-white/5 border-white/10 text-gray-400 hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      <Globe className={`w-3.5 h-3.5 ${isSelectingOnMap ? 'animate-pulse' : ''}`} />
                    </button>
                  </div>
                </div>
                <div>
                  <label className={labelClass}>Longitude</label>
                  <input type="text" value={spatialLon} onChange={e => setSpatialLon(e.target.value)} className={inputClass} placeholder="75.66000" />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className={labelClass}>Radius (meters)</label>
                  <input type="number" value={spatialRadius} onChange={e => setSpatialRadius(e.target.value)} className={inputClass} placeholder="100" />
                </div>
                <div className="flex items-end">
                  <button onClick={runSpatialQuery} disabled={queryLoading} className="w-full bg-gradient-to-r from-blue-600 to-blue-500 hover:from-blue-500 hover:to-blue-400 text-white text-[10px] font-bold uppercase tracking-widest py-2 rounded-lg transition-all disabled:opacity-50 flex items-center justify-center gap-2 shadow-lg shadow-blue-600/20">
                    <Search className="w-3 h-3" /> Query
                  </button>
                </div>
              </div>
              </>
              ) : (
                <>
              <p className="text-[10px] text-gray-500 leading-relaxed mb-2">Draw a polygon on the map to find all fixes within the boundary.</p>
              
              <div className="flex items-center gap-2 mb-2">
                <button
                  onClick={() => onTogglePolygonDrawing && onTogglePolygonDrawing()}
                  className={`flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg text-[10px] font-bold uppercase tracking-widest transition-all border ${
                    isDrawingPolygon
                      ? 'bg-violet-600 text-white border-violet-500 shadow-lg shadow-violet-600/30'
                      : 'bg-white/5 border-white/10 text-gray-300 hover:bg-white/10'
                  }`}
                >
                  <Hexagon className={`w-3.5 h-3.5 ${isDrawingPolygon ? 'animate-pulse' : ''}`} />
                  {isDrawingPolygon ? 'Drawing... (Dbl-click to finish)' : 'Draw Polygon on Map'}
                </button>
              </div>

              {polygonVertices.length > 0 && (
                <div className="flex items-center justify-between mb-2 px-2 py-1.5 bg-violet-500/10 border border-violet-500/20 rounded-lg">
                  <span className="text-[10px] font-bold text-violet-300">{polygonVertices.length} vertices drawn</span>
                  <button
                    onClick={() => onClearPolygon && onClearPolygon()}
                    className="text-[9px] font-bold text-red-400 bg-red-500/10 px-2 py-0.5 rounded-full hover:bg-red-500/20 transition-all border border-red-500/20"
                  >
                    Clear
                  </button>
                </div>
              )}

              <button
                onClick={runPolygonQuery}
                disabled={queryLoading || polygonVertices.length < 3}
                className="w-full bg-gradient-to-r from-violet-600 to-violet-500 hover:from-violet-500 hover:to-violet-400 text-white text-[10px] font-bold uppercase tracking-widest py-2 rounded-lg transition-all disabled:opacity-50 flex items-center justify-center gap-2 shadow-lg shadow-violet-600/20"
              >
                <Search className="w-3 h-3" /> Query Polygon
              </button>
              </>
              )}
            </div>

            {spatialResults && (
              <div className="glass-card p-3 border-white/5 space-y-2 animate-in fade-in slide-in-from-bottom-2 duration-300">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-black text-blue-300 uppercase tracking-widest">Results</span>
                  <div className="flex items-center gap-2">
                    {spatialResults.results.length > 0 && onPlotOnMap && (
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => onPlotOnMap(spatialResults.results.map((r: any) => ({
                            latitude: r.latitude,
                            longitude: r.longitude,
                            label: `${(r.frequency / 1e6).toFixed(2)} MHz`
                          })))}
                          className="text-[9px] font-bold text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-full hover:bg-emerald-500/20 transition-all border border-emerald-500/20"
                        >
                          Plot on Map
                        </button>
                        <button
                          onClick={() => onPlotOnMap([])}
                          className="text-[9px] font-bold text-red-400 bg-red-500/10 px-2 py-0.5 rounded-full hover:bg-red-500/20 transition-all border border-red-500/20"
                        >
                          Clear Map
                        </button>
                      </div>
                    )}
                    <span className="text-xs font-mono font-bold text-blue-200 bg-blue-500/10 px-2 py-0.5 rounded-full">{spatialResults.results.length} / {spatialResults.total}</span>
                  </div>
                </div>
                {spatialResults.total === 0 ? (
                  <p className="text-[10px] text-gray-500">No fixes found within the specified radius.</p>
                ) : (
                  <div 
                    className="max-h-64 overflow-y-auto custom-scrollbar space-y-1"
                    onScroll={handleSpatialScroll}
                  >
                    {spatialResults.results.map((r: any, i: number) => (
                      <div
                        key={i}
                        onClick={() => { setSelectedFix(r); setIsModalOpen(true); }}
                        className="flex items-center justify-between text-[10px] text-gray-300 py-1.5 px-2 bg-white/5 rounded-lg hover:bg-white/10 cursor-pointer transition-colors border border-transparent hover:border-blue-500/20 gap-3"
                      >
                        <div className="flex items-center gap-2">
                          <span className="text-[8px] font-black text-gray-600 w-4 text-right">{i + 1}.</span>
                          <div className="flex flex-col gap-0.5">
                            <span className="text-[8px] font-bold text-gray-500 tracking-tighter">
                              {new Date(r.timestamp).toLocaleString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                            </span>
                            <span className="font-mono">{r.latitude?.toFixed(5)}, {r.longitude?.toFixed(5)}</span>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-gray-500">{r.frequency ? `${(r.frequency / 1e6).toFixed(2)} MHz` : ''}</span>
                          <span className="text-blue-300 font-bold">{r.confidence?.toFixed(1)}%</span>
                        </div>
                      </div>
                    ))}
                    {isFetchingMore && (
                      <div className="flex justify-center py-2">
                        <div className="w-3 h-3 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
                      </div>
                    )}
                    {spatialResults.results.length < spatialResults.total && !isFetchingMore && (
                      <p className="text-[8px] text-gray-600 text-center py-1 uppercase tracking-widest font-bold opacity-50">Scroll for more</p>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* --- Frequency Tab --- */}
        {activeTab === 'frequency' && (
          <div className="space-y-3">
            <div className="glass-card p-3 border-white/5 space-y-2">
              <div className="flex items-center gap-2 mb-1">
                <Radio className="w-3.5 h-3.5 text-emerald-400" />
                <span className="text-[10px] font-black text-white uppercase tracking-widest">Frequency Analysis</span>
              </div>
              <p className="text-[10px] text-gray-500 leading-relaxed">Group signal detections by frequency and view average confidence.</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className={labelClass}>Start Time</label>
                  <input type="datetime-local" value={freqStartTime} onChange={e => setFreqStartTime(e.target.value)} className={inputClass} />
                </div>
                <div>
                  <label className={labelClass}>End Time</label>
                  <input type="datetime-local" value={freqEndTime} onChange={e => setFreqEndTime(e.target.value)} className={inputClass} />
                </div>
              </div>
              <button onClick={runFrequencyQuery} disabled={queryLoading} className="w-full bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-500 hover:to-emerald-400 text-white text-[10px] font-bold uppercase tracking-widest py-2 rounded-lg transition-all disabled:opacity-50 flex items-center justify-center gap-2 shadow-lg shadow-emerald-600/20">
                <Search className="w-3 h-3" /> Analyze
              </button>
            </div>

            {freqResults && (
              <div className="glass-card p-3 border-white/5 space-y-2 animate-in fade-in slide-in-from-bottom-2 duration-300">
                <span className="text-[10px] font-black text-emerald-300 uppercase tracking-widest">Frequency Distribution</span>
                {freqResults.results?.length === 0 ? (
                  <p className="text-[10px] text-gray-500">No data found for this time range.</p>
                ) : (
                  <div className="space-y-1.5">
                    {freqResults.results?.map((r: any, i: number) => {
                      const maxCount = freqResults.results[0]?.count || 1;
                      const pct = Math.max(5, (r.count / maxCount) * 100);
                      return (
                        <div key={i} className="space-y-0.5">
                          <div className="flex items-center justify-between text-[10px]">
                            <span className="text-white font-bold font-mono">{r.frequency ? `${(r.frequency / 1e6).toFixed(3)} MHz` : 'Unknown'}</span>
                            <div className="flex items-center gap-3">
                              <span className="text-gray-400">{r.count} hits</span>
                              <span className="text-emerald-300 font-bold">{r.avg_confidence?.toFixed(1)}% avg</span>
                            </div>
                          </div>
                          <div className="h-1.5 bg-white/5 rounded-full overflow-hidden">
                            <div className="h-full bg-gradient-to-r from-emerald-500 to-emerald-400 rounded-full transition-all duration-500" style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* --- Temporal Tab --- */}
        {activeTab === 'temporal' && (
          <div className="space-y-3">
            <div className="glass-card p-3 border-white/5 space-y-2">
              <div className="flex items-center gap-2 mb-1">
                <Clock className="w-3.5 h-3.5 text-violet-400" />
                <span className="text-[10px] font-black text-white uppercase tracking-widest">Temporal Analysis</span>
              </div>
              <p className="text-[10px] text-gray-500 leading-relaxed">Find peak activity times and daily/hourly trends.</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className={labelClass}>Start Time</label>
                  <input type="datetime-local" value={tempStartTime} onChange={e => setTempStartTime(e.target.value)} className={inputClass} />
                </div>
                <div>
                  <label className={labelClass}>End Time</label>
                  <input type="datetime-local" value={tempEndTime} onChange={e => setTempEndTime(e.target.value)} className={inputClass} />
                </div>
              </div>
              <div>
                <label className={labelClass}>Bucket Size</label>
                <div className="flex gap-2">
                  {(['hour', 'day'] as const).map(size => (
                    <button
                      key={size}
                      onClick={() => setTempBucketSize(size)}
                      className={`flex-1 py-1.5 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-all border
                        ${tempBucketSize === size
                          ? 'bg-violet-500/20 text-violet-300 border-violet-500/30'
                          : 'bg-white/5 text-gray-500 border-white/5 hover:text-gray-300'
                        }`}
                    >
                      {size === 'hour' ? 'Hourly' : 'Daily'}
                    </button>
                  ))}
                </div>
              </div>
              <button onClick={runTemporalQuery} disabled={queryLoading} className="w-full bg-gradient-to-r from-violet-600 to-violet-500 hover:from-violet-500 hover:to-violet-400 text-white text-[10px] font-bold uppercase tracking-widest py-2 rounded-lg transition-all disabled:opacity-50 flex items-center justify-center gap-2 shadow-lg shadow-violet-600/20">
                <Search className="w-3 h-3" /> Analyze
              </button>
            </div>

            {tempResults && (
              <div className="glass-card p-3 border-white/5 space-y-2 animate-in fade-in slide-in-from-bottom-2 duration-300">
                <span className="text-[10px] font-black text-violet-300 uppercase tracking-widest">Activity Timeline</span>
                {tempResults.results?.length === 0 ? (
                  <p className="text-[10px] text-gray-500">No data found for this time range.</p>
                ) : (
                  <div className="space-y-1">
                    {(() => {
                      const maxCount = Math.max(...(tempResults.results || []).map((r: any) => r.count), 1);
                      const peakBucket = tempResults.results?.reduce((a: any, b: any) => (a.count > b.count ? a : b), { count: 0 });
                      return (
                        <>
                          {peakBucket && peakBucket.count > 0 && (
                            <div className="bg-violet-500/10 border border-violet-500/20 rounded-lg px-3 py-2 mb-2">
                              <span className="text-[9px] font-black text-violet-400 uppercase tracking-widest">Peak Activity</span>
                              <div className="text-sm font-bold text-violet-200 mt-0.5">{peakBucket.bucket}</div>
                              <div className="text-[10px] text-gray-400">{peakBucket.count} detections</div>
                            </div>
                          )}
                          <div className="max-h-48 overflow-y-auto custom-scrollbar space-y-1">
                            {tempResults.results?.map((r: any, i: number) => {
                              const pct = Math.max(5, (r.count / maxCount) * 100);
                              const isPeak = r.bucket === peakBucket?.bucket;
                              return (
                                <div key={i} className={`flex items-center gap-2 text-[10px] py-1 px-2 rounded-lg ${isPeak ? 'bg-violet-500/10 border border-violet-500/20' : 'bg-white/5'}`}>
                                  <span className={`w-28 shrink-0 font-mono ${isPeak ? 'text-violet-200 font-bold' : 'text-gray-400'}`}>{r.bucket}</span>
                                  <div className="flex-1 h-1.5 bg-white/5 rounded-full overflow-hidden">
                                    <div className={`h-full rounded-full transition-all duration-500 ${isPeak ? 'bg-gradient-to-r from-violet-400 to-fuchsia-400' : 'bg-violet-500/60'}`} style={{ width: `${pct}%` }} />
                                  </div>
                                  <span className={`w-10 text-right font-mono font-bold ${isPeak ? 'text-violet-200' : 'text-gray-500'}`}>{r.count}</span>
                                </div>
                              );
                            })}
                          </div>
                        </>
                      );
                    })()}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      <FixDetailModal
        token={token ?? undefined}
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        fix={selectedFix}
        onPlotOnMap={(fix) => {
          if (onPlotOnMap) {
            onPlotOnMap([{
              latitude: fix.latitude,
              longitude: fix.longitude,
              label: `Analytic-${new Date(fix.timestamp).toLocaleTimeString()}`
            }]);
          }
          setIsModalOpen(false);
        }}
      />
    </div>
  );
};

export default AnalyticsPanel;
