import React, { useState, useEffect, useMemo } from 'react';
import { io } from 'socket.io-client';
import Map from './components/Map';
import StationPanel from './components/StationPanel';
import StationManager from './components/StationManager';
import LogViewer from './components/LogViewer';
import BatchAnalysis from './components/BatchAnalysis';
import MovingStation from './components/MovingStation';
import Login from './components/Login';
import UserManager from './components/UserManager';
import FixDetailModal from './components/FixDetailModal';
import ExportModal from './components/ExportModal';
import PlaybackControls from './components/PlaybackControls';
import AnalyticsPanel from './components/AnalyticsPanel';
import TransmitterDashboard from './components/TransmitterDashboard';
import StationHealthPanel from './components/StationHealthPanel';
import AlertManager from './components/AlertManager';
import SelfLocalization from './components/SelfLocalization';
import GlobalConfigModal from './components/GlobalConfigModal';
import Toast, { ToastType } from './components/Toast';
import { useAuth } from './contexts/AuthContext';
import { Station, BearingData, TriangulationResult, NoiseFilterConfig } from './types';
import { apiUrl, WS_URL } from './utils/api';
import InteractiveTour from './components/InteractiveTour';
import PersistenceDashboard from './components/PersistenceDashboard';
import RemoteTerminal from './components/RemoteTerminal';
import AntennaCalculatorModal from './components/AntennaCalculatorModal';
import NoiseFilterModal from './components/NoiseFilterModal';
import { Radio, MapPin, Settings, History, LogOut, Upload, Activity, User as UserIcon, Crosshair, Download, Heart, Bell, Target, Layers, Menu, RotateCcw, Play, Shield, Sliders } from 'lucide-react';


/**
 * Robust Error Boundary Component
 * Prevents the entire application from crashing due to a localized UI error.
 */
class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { hasError: boolean; error: Error | null }> {
  constructor(props: any) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('[FATAL UI ERROR]', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#050505] flex flex-col items-center justify-center p-6 text-center">
          <div className="w-16 h-16 bg-red-500/10 rounded-3xl flex items-center justify-center mb-6 border border-red-500/20">
             <Activity className="text-red-500 w-8 h-8 animate-pulse" />
          </div>
          <h1 className="text-2xl font-black text-white uppercase tracking-tighter mb-2">System Core Failure</h1>
          <p className="text-gray-500 text-xs max-w-xs uppercase font-bold tracking-widest leading-relaxed mb-8">
            The application encountered an unrecoverable rendering error. Diagnostic data has been logged.
          </p>
          <button 
            onClick={() => window.location.reload()}
            className="px-8 py-4 bg-white text-black font-black uppercase text-[10px] tracking-[.3em] rounded-full hover:bg-blue-500 hover:text-white transition-all shadow-2xl shadow-blue-500/20"
          >
            Re-Initialize System
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}


/**
 * MainView Component
 * 
 * The primary application container that manages global state and routing between different views.
 * 
 * Responsibilities:
 * - WebSocket connection management (Socket.IO)
 * - Global state for stations, bearings, and triangulation results
 * - View switching (Realtime / Batch / Moving Station)
 * - Modal management (Station Manager, Log Viewer, User Manager)
 * - Data synchronization and background polling
 */
const MainView: React.FC<{ token: string; user: any; logout: () => void }> = ({ token, user, logout }) => {
  const [isConnected, setIsConnected] = useState(false);
  const [isDataSyncing, setIsDataSyncing] = useState(true);
  const [stations, setStations] = useState<Station[]>([]);
  // ... (other states unchanged)
  const [bearings, setBearings] = useState<BearingData[]>([]);
  const [results, setResults] = useState<TriangulationResult[]>([]);
  const [isStationManagerOpen, setIsStationManagerOpen] = useState(false);
  const [isUserManagerOpen, setIsUserManagerOpen] = useState(false);
  const [isLogViewerOpen, setIsLogViewerOpen] = useState(false);
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [viewMode, setViewMode] = useState<'realtime' | 'batch' | 'moving' | 'analytics' | 'transmitters' | 'selfLocalization'>('realtime');
  const [isSidebarVisible, setIsSidebarVisible] = useState(true);

  // New Feature States
  const [isStationHealthOpen, setIsStationHealthOpen] = useState(false);
  const [isAlertManagerOpen, setIsAlertManagerOpen] = useState(false);
  const [isGlobalConfigOpen, setIsGlobalConfigOpen] = useState(false);
  const [globalConfigInitialStations, setGlobalConfigInitialStations] = useState<number[]>([]);
  const [globalConfigInitialFields, setGlobalConfigInitialFields] = useState<any>({});
  const [toast, setToast] = useState<{ message: string; type: ToastType; isVisible: boolean }>({
    message: '',
    type: 'success',
    isVisible: false
  });
  const [annotations, setAnnotations] = useState<any[]>([]);
  const [persistentLabels, setPersistentLabels] = useState<any[]>([]);
  const [transmitterTrails, setTransmitterTrails] = useState<any[]>([]);
  const [activeTransmitters, setActiveTransmitters] = useState<any[]>([]);
  const [heatmapData, setHeatmapData] = useState<any[]>([]);
  const [alertBadgeCount, setAlertBadgeCount] = useState(0);
  const [stationHealthMap, setStationHealthMap] = useState<Record<number, string>>({});
  const [activeTerminal, setActiveTerminal] = useState<{ id: number; name: string } | null>(null);

  // Trigger map resize when sidebar toggles
  useEffect(() => {
    const timer = setTimeout(() => {
      window.dispatchEvent(new Event('resize'));
    }, 100); // Wait for transition
    return () => clearTimeout(timer);
  }, [isSidebarVisible]);

  // Playback State
  const [playbackSequence, setPlaybackSequence] = useState<any[] | null>(null);
  const [currentPlaybackIndex, setCurrentPlaybackIndex] = useState(0);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [isPlaybackPaused, setIsPlaybackPaused] = useState(false);
  const [isPlaybackLoading, setIsPlaybackLoading] = useState(false);
  const [isLooping, setIsLooping] = useState(false);
  const [isZenMode, setIsZenMode] = useState(false);

  const [batchResults, setBatchResults] = useState<TriangulationResult[]>([]);
  const [batchBearings, setBatchBearings] = useState<BearingData[]>([]);
  const [batchStations, setBatchStations] = useState<Station[]>([]);
  const [viewingHistoryItem, setViewingHistoryItem] = useState<TriangulationResult | null>(null);
  const [historyBearings, setHistoryBearings] = useState<BearingData[]>([]);
  const [historyStations, setHistoryStations] = useState<Station[]>([]);

  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(null);
  const [movingTargetStationId, setMovingTargetStationId] = useState<number | 'ALL'>('ALL');
  const [realtimeLogs, setRealtimeLogs] = useState<any[]>([]);
  const [batchHistory, setBatchHistory] = useState<any[]>([]);
  const [analyticsMarkers, setAnalyticsMarkers] = useState<{ latitude: number; longitude: number; label?: string }[]>([]);
  const [isMapSelectionActive, setIsMapSelectionActive] = useState(false);
  const [activePinpointLogId, setActivePinpointLogId] = useState<number | null>(null);
  const [spatialQueryConfig, setSpatialQueryConfig] = useState<{ latitude: number; longitude: number; radius: number } | null>(null);
  const [lastSelectedLocation, setLastSelectedLocation] = useState<{ latitude: number; longitude: number } | null>(null);

  // Polygon spatial query state
  const [polygonVertices, setPolygonVertices] = useState<{ lat: number; lng: number }[]>([]);
  const [isDrawingPolygon, setIsDrawingPolygon] = useState(false);

  const [selectedFix, setSelectedFix] = useState<any | null>(null);
  const [selectedBatchResultId, setSelectedBatchResultId] = useState<string | null>(null);
  const [isTourOpen, setIsTourOpen] = useState(false);
  const [isFetchingMore, setIsFetchingMore] = useState(false);
  const [isPersistenceDashboardOpen, setIsPersistenceDashboardOpen] = useState(false);
  const [isSimulationActive, setIsSimulationActive] = useState(false);
  const [isSimulationAvailable, setIsSimulationAvailable] = useState(false);
  const [isAntennaCalcOpen, setIsAntennaCalcOpen] = useState(false);
  const [isNoiseFilterOpen, setIsNoiseFilterOpen] = useState(false);
  const [noiseFilterConfig, setNoiseFilterConfig] = useState<NoiseFilterConfig>({
    enabled: true,
    useMinConfidence: true,
    minConfidence: 3.0,
    useMinPower: true,
    minPower: -65,
    useMinDoaStd: true,
    minDoaStd: 0.15,
    useMaxDoaPeaks: true,
    maxDoaPeaks: 2,
    useMinSpectralPurity: true,
    minSpectralPurity: 3.0,
    useMinPeakPurity: true,
    minPeakPurity: 1.2,
    useMaxBeamWidth: true,
    maxBeamWidth: 45,
    excludeFromTriangulation: true,
    useEqualWeighting: false
  });
  const [selfLocData, setSelfLocData] = useState<{ refs: any[], bearings: BearingData[], lastResult: TriangulationResult | null, sessionResults?: TriangulationResult[], recordedBearings?: BearingData[] } | null>(null);
  const [selfLocPlayback, setSelfLocPlayback] = useState<{ result: TriangulationResult; step: number } | null>(null);

  // Clear S-Loc markers when switching to Live View or other non-map modes
  useEffect(() => {
    if (viewMode === 'realtime') {
      setSelfLocData(null);
      setSelfLocPlayback(null);
    }
  }, [viewMode]);

  useEffect(() => {
    if (!selfLocPlayback || isPlaybackPaused) return;
    const maxSteps = (selfLocPlayback.result.bearingLines?.length || 0) + 1; // Last step is the fix
    
    // Pause longer at the final fix step
    const isAtFinalStep = selfLocPlayback.step === maxSteps;
    
    // For normal steps, scale by playbackSpeed. 
    // For the final fix, ensure a minimum of 2 seconds regardless of speed so it's always visible.
    const interval = isAtFinalStep 
      ? Math.max(2000, 3000 / (playbackSpeed || 1)) 
      : 1500 / (playbackSpeed || 1);

    const timer = setTimeout(() => {
      setSelfLocPlayback(prev => {
        if (!prev) return null;
        if (prev.step >= maxSteps) {
          if (isLooping) return { ...prev, step: 0 };
          setIsPlaybackPaused(true);
          return prev;
        }
        return { ...prev, step: prev.step + 1 };
      });
    }, interval);

    return () => clearTimeout(timer);
  }, [selfLocPlayback, isPlaybackPaused, playbackSpeed, isLooping]);

  const handleStartSelfLocPlayback = (result: any) => {
    setSelfLocPlayback({ result, step: 0 });
    setViewMode('selfLocalization');
    setIsLogViewerOpen(false);
    showToast("Starting Self-Localization Playback", "info");
  };


  // Helper to ensure only one major modal is open at a time
  const closeAllModals = () => {
    setIsStationManagerOpen(false);
    setIsUserManagerOpen(false);
    setIsLogViewerOpen(false);
    setIsExportModalOpen(false);
    setIsStationHealthOpen(false);
    setIsAlertManagerOpen(false);
    setIsGlobalConfigOpen(false);
    setIsPersistenceDashboardOpen(false);
    setIsAntennaCalcOpen(false);
    setIsNoiseFilterOpen(false);
  };

  // Keyboard Shortcuts Handler (Tactical Hotkeys: Space, F, M, C)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Ignore key events when typing inside inputs/textareas
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement)?.tagName)) {
        return;
      }

      switch (e.key.toUpperCase()) {
        case ' ': // Space: Pause stream or playback
          e.preventDefault();
          setIsPlaybackPaused(prev => !prev);
          showToast(`Stream / Playback ${isPlaybackPaused ? 'Resumed' : 'Paused'}`, 'info');
          break;

        case 'F': // F: Focus Target
          e.preventDefault();
          if (results.length > 0) {
            const latest = results[0];
            showToast(`Focusing Target at [${latest.estimatedLocation.latitude.toFixed(4)}, ${latest.estimatedLocation.longitude.toFixed(4)}]`, 'success');
          } else {
            showToast('No active target fix available to focus', 'info');
          }
          break;

        case 'M': // M: Toggle Map Sidebar / Controls
          e.preventDefault();
          setIsSidebarVisible(prev => !prev);
          showToast(`Sidebar UI ${isSidebarVisible ? 'Hidden' : 'Visible'}`, 'info');
          break;

        case 'C': // C: Clear current bearing overlays
          e.preventDefault();
          setBearings([]);
          showToast('Cleared active bearings overlay', 'info');
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isPlaybackPaused, results, isSidebarVisible]);


  // Robust mapping helper for triangulation results
  const mapLogToResult = React.useCallback((log: any): TriangulationResult => {
    // 1. Determine bearings
    let bearings = log.bearingMeasurements || log.measurements || log.bearings || [];
    if (typeof bearings === 'string' && bearings.trim() !== "") {
      try { bearings = JSON.parse(bearings); } catch (e) { bearings = []; }
    }
    const bearingList = Array.isArray(bearings) ? bearings : [];

    // 2. Determine stations used (handle field variations, space-separated strings, and JSON strings)
    let stationsUsed: number[] = [];
    const rawStations = log.stationsUsed || log.stations_used || log.participating_stations || log.stations;
    
    if (Array.isArray(rawStations)) {
      stationsUsed = rawStations.map(s => Number(s)).filter(n => !isNaN(n));
    } else if (typeof rawStations === 'string' && rawStations.trim() !== "") {
      const trimmed = rawStations.trim();
      if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
        try { 
          const parsed = JSON.parse(trimmed);
          stationsUsed = (Array.isArray(parsed) ? parsed : []).map(s => Number(s)).filter(n => !isNaN(n)); 
        } catch (e) { }
      } else {
        // Space-separated string format like ' 3829 3833 '
        stationsUsed = trimmed.split(/\s+/).map(s => Number(s)).filter(n => !isNaN(n));
      }
    }

    // Fallback: Derive stations from bearings if summary list is empty
    if (stationsUsed.length === 0 && bearingList.length > 0) {
      const derivedIds = new Set<number>();
      bearingList.forEach((b: any) => {
        const sId = Number(b.station_id ?? b.stationId);
        if (!isNaN(sId)) derivedIds.add(sId);
      });
      stationsUsed = Array.from(derivedIds);
    }

    // 3. Setup station name resolver
    const resolveStationNames = (ids: (number | string)[]) => {
      if (!Array.isArray(ids)) return [];
      return ids
        .filter(id => id !== null && id !== undefined && id !== "" && id !== "undefined" && id !== "null")
        .map(id => {
          const sId = Number(id);
          if (isNaN(sId)) return String(id); // Already a name
          const station = stations.find(s => s.station_id === sId);
          return station ? station.name : `ID-${sId}`;
        });
    };

    const qualityMetrics = log.qualityMetrics || (log.gdop ? {
      gdop: log.gdop,
      crossAngle: log.cross_angle || log.crossAngle || 0,
      residualError: log.residual_error || log.residualError || 0
    } : undefined);

    const res: TriangulationResult = {
      ...log,
      id: log.id || `res_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: log.timestamp || log.eventTimestamp || Date.now(),
      estimatedLocation: log.estimatedLocation || { latitude: log.latitude || 0, longitude: log.longitude || 0 },
      stationsUsed,
      frequency: log.frequency || 0,
      confidence: log.confidence || 0,
      bearingMeasurements: bearingList,
      bearings: bearingList,
      heatmapTiles: log.heatmapTiles || [],
      qualityMetrics,
      individualFixes: log.individualFixes && log.individualFixes.length > 0 
        ? log.individualFixes.map((f: any, fidx: number) => ({ 
            ...f, 
            id: f.id || `${log.id || 'tmp'}_fix_${fidx}`, 
            stations: resolveStationNames(f.stations || f.stations_used || stationsUsed),
            qualityMetrics: f.qualityMetrics || (f.gdop ? { 
              gdop: f.gdop, 
              crossAngle: f.cross_angle || f.crossAngle || 0, 
              residualError: f.residual_error || f.residualError || 0 
            } : undefined)
          }))
        : [{
            id: log.id ? `fix_${log.id}_0` : `fix_tmp_${Date.now()}_0`,
            latitude: log.latitude || log.estimatedLocation?.latitude || 0,
            longitude: log.longitude || log.estimatedLocation?.longitude || 0,
            confidence: log.confidence || 0,
            timestamp: log.eventTimestamp || log.timestamp || Date.now(),
            stations: resolveStationNames(stationsUsed),
            qualityMetrics
        }]
    };
    return res;

  }, [stations]);

  const currentPlaybackResult = useMemo(() => {
    if (!playbackSequence || !playbackSequence[currentPlaybackIndex]) return null;
    return mapLogToResult(playbackSequence[currentPlaybackIndex]);
  }, [playbackSequence, currentPlaybackIndex, mapLogToResult]);

  const currentPlaybackHistory = useMemo(() => {
    if (!playbackSequence) return [];
    return playbackSequence.slice(0, currentPlaybackIndex + 1).map(mapLogToResult);
  }, [playbackSequence, currentPlaybackIndex, mapLogToResult]);

  const currentPlaybackBearings = useMemo(() => {
    return currentPlaybackResult?.bearingMeasurements || [];
  }, [currentPlaybackResult]);

  // Load Noise Filter Config
  useEffect(() => {
    const fetchNoiseConfig = async () => {
      try {
        const response = await fetch(apiUrl('/api/settings/noise'), {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (response.ok) {
          const data = await response.json();
          setNoiseFilterConfig(data);
        }
      } catch (err) {
        console.error('Failed to fetch noise config:', err);
      }
    };
    fetchNoiseConfig();
  }, [token]);

  const saveNoiseConfig = async (newConfig: NoiseFilterConfig) => {
    try {
      const response = await fetch(apiUrl('/api/settings/noise'), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify(newConfig)
      });
      if (response.ok) {
        setNoiseFilterConfig(newConfig);
        setIsNoiseFilterOpen(false);
        showToast("Signal Quality Config updated", "success");
      } else {
        const err = await response.json();
        showToast(err.error || "Update failed", "error");
      }
    } catch (err) {
      showToast("Network error updating config", "error");
    }
  };

  // Synthesis playback station list to ensure all participating stations are visible
  // even if they aren't explicitly assigned to the user (non-admin view)
  const playbackStations = useMemo(() => {
    if (!playbackSequence) return [];
    
    const stationMap = new globalThis.Map<number, Station>();
    
    playbackSequence.forEach(log => {
      const bearings = log.bearingMeasurements || log.measurements || log.bearings || [];
      const bearingList = Array.isArray(bearings) ? bearings : [];
      
      bearingList.forEach((b: any) => {
        const sId = Number(b.station_id ?? b.stationId);
        if (isNaN(sId)) return;

        if (!stationMap.has(sId)) {
          // Check if it's in our known stations list first
          const knownStation = stations.find(s => s.station_id === sId);
          if (knownStation) {
            stationMap.set(sId, knownStation);
          } else {
            // Reconstruct from bearing metadata
            stationMap.set(sId, {
              station_id: sId,
              name: b.station_name || b.stationName || b.callsign || `Station ${sId}`,
              latitude: b.latitude,
              longitude: b.longitude,
              active: true,
              freq: log.frequency || 0,
              heading: b.heading || 0,
              antenna_type: b.antenna_type || b.antennaType || 'UCA',
              calibration_offset_deg: b.calibration_offset_deg || 0,
              group_id: 0,
              apikey: ''
            } as Station);
          }
        }
      });
    });
    
    return Array.from(stationMap.values());
  }, [playbackSequence, stations]);

  const mapResults = useMemo(() => {
    if (playbackSequence) return currentPlaybackHistory;
    const isMainView = (viewMode as string) === 'realtime' || (viewMode as string) === 'analytics' || (viewMode as string) === 'selfLocalization';
    const baseResults = isMainView
      ? (viewingHistoryItem ? [viewingHistoryItem] : results)
      : batchResults;
    return baseResults.map(mapLogToResult);
  }, [playbackSequence, currentPlaybackHistory, (viewMode as string), viewingHistoryItem, results, batchResults, mapLogToResult]);


  const showToast = (message: string, type: ToastType = 'success') => {
    setToast({ message, type, isVisible: true });
  };

  const fetchStations = React.useCallback(() => {
    fetch(apiUrl('/api/stations'), {
      headers: { 'Authorization': `Bearer ${token}` }
    })
      .then(res => res.json())
      .then(data => setStations(data))
      .catch(console.error);
  }, [token]);

  // URL Hash routing support
  useEffect(() => {
    const handleHashChange = () => {
      const hash = window.location.hash;
      if (hash === '#/self-localize') {
        setViewMode('selfLocalization');
      } else if (hash === '#/analytics') {
        setViewMode('analytics');
      } else if (hash === '#/realtime') {
        setViewMode('realtime');
      }
    };
    window.addEventListener('hashchange', handleHashChange);
    handleHashChange(); // Check on mount
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  useEffect(() => {
    const newSocket = io(WS_URL, {
      auth: { token }
    });

    newSocket.on('connect', () => {
      console.log('Socket: Connected to server');
      setIsConnected(true);
    });

    newSocket.on('disconnect', () => {
      console.log('Socket: Disconnected from server');
      setIsConnected(false);
    });

    newSocket.on('stations', (stationsData: Station[]) => {
      setStations(stationsData);
    });

    newSocket.on('bearingUpdate', (update: { bearings: BearingData[]; results: TriangulationResult[] }) => {
      setBearings(update.bearings || []);
      setResults(update.results || []);
    });

    // Station health status changes
    newSocket.on('stationHealth', (data: any) => {
      setStationHealthMap(prev => ({ ...prev, [data.station_id]: data.status }));
    });

    // Alert notifications
    newSocket.on('alert', (data: any) => {
      setAlertBadgeCount(prev => prev + 1);
      // Browser push notification
      if ('Notification' in window && Notification.permission === 'granted') {
        new Notification('TRINETRA Alert', {
          body: data.message,
          icon: '/favicon.ico'
        });
      }
    });

    // Annotation sync
    newSocket.on('annotationUpdate', (data: any[]) => {
      setAnnotations(data || []);
    });

    // Label sync
    newSocket.on('labelUpdate', (data: any[]) => {
      setPersistentLabels(data || []);
    });

    // Handle token expiration
    newSocket.on('connect_error', (err) => {
      if (err.message === 'Authentication error') {
        logout();
      }
    });

  // Sync state and station data 
    fetchStations();

    // Fetch initial annotations
    fetch(apiUrl('/api/annotations'), { headers: { 'Authorization': `Bearer ${token}` } })
      .then(r => r.json()).then(d => { if (d.success) setAnnotations(d.annotations || []); }).catch(() => {});

    // Fetch initial labels
    fetch(apiUrl('/api/labels'), { headers: { 'Authorization': `Bearer ${token}` } })
      .then(r => r.json()).then(d => { if (d.success) setPersistentLabels(d.labels || []); }).catch(() => {});

    // Request notification permission
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission();
    }

    return () => {
      newSocket.close();
    };
  }, [token, fetchStations]);

  // Combined background data fetch with initial sync awareness
  const fetchHistoryData = React.useCallback(async () => {
    try {
      const headers: HeadersInit = { 'Authorization': `Bearer ${token}` };

      // Fetch Real-time Logs
      const logsRes = await fetch(apiUrl('/api/logs'), { headers });
      const newLogs = await logsRes.json();
      setRealtimeLogs(prev => {
        const updated = [...prev];
        let hasChanges = false;
        newLogs.forEach((nl: any) => {
          const idx = updated.findIndex(ol => ol.id === nl.id);
          if (idx >= 0) {
            if (JSON.stringify(updated[idx]) !== JSON.stringify(nl)) {
              updated[idx] = nl;
              hasChanges = true;
            }
          } else {
            updated.unshift(nl);
            hasChanges = true;
          }
        });
        return hasChanges ? updated : prev;
      });

      // Fetch Batch History
      const batchRes = await fetch(apiUrl('/api/batch-history'), { headers });
      const batchData = await batchRes.json();
      setBatchHistory(batchData);
    } catch (e) {
      console.error('Failed to fetch history data:', e);
    } finally {
      setIsDataSyncing(false);
    }
  }, [token]);

  useEffect(() => {
    // Initial fetch
    fetchHistoryData();

    // Set up background interval
    const historyInterval = setInterval(fetchHistoryData, 30000);

    return () => clearInterval(historyInterval);
  }, [fetchHistoryData]);

  // Fetch transmitter trails for global use (e.g., Self-Localization presets)
  useEffect(() => {
    const fetchTrails = async () => {
      if (!token) return;
      try {
        const rangeMs = 3600000; // 1h
        const params = new URLSearchParams({
          startTime: String(Date.now() - rangeMs),
          endTime: String(Date.now()),
          limit: '1000'
        });
        const res = await fetch(apiUrl(`/api/analytics/transmitter-history?${params}`), {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        const data = await res.json();
        if (data.success) {
          setTransmitterTrails(data.trails || []);
        }
      } catch (e) {
        console.error('Global trail fetch failed:', e);
      }
    };
    
    fetchTrails();
    const interval = setInterval(fetchTrails, 30000); // 30s
    return () => clearInterval(interval);
  }, [token]);

  // Global fetch for active transmitters (used for Self-Localization presets)
  useEffect(() => {
    const fetchActive = async () => {
      if (!token) return;
      try {
        const res = await fetch(apiUrl('/api/transmitters/active'), {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        const data = await res.json();
        if (data.success) {
          setActiveTransmitters(data.transmitters || []);
        }
      } catch (e) {
        console.error('Global active transmitter fetch failed:', e);
      }
    };
    
    fetchActive();
    const interval = setInterval(fetchActive, 5000); // 5s
    return () => clearInterval(interval);
  }, [token]);

  // ... (rest of component until StationManager render)

  // Need to find StationManager render logic.
  // Using large replacement to be safe.

  // skipping to render return
  // ...


  // Safety timeout for sync overlay - don't keep user waiting more than 5s
  useEffect(() => {
    const timer = setTimeout(() => {
      setIsDataSyncing(false);
    }, 5000);
    return () => clearTimeout(timer);
  }, []);

  const handleBatchResultSelect = (result: any) => {
    // Handle signal to clear all individual fixes/selections
    if (result.clearSelection) {
      // Restore all bearings from the available batch results
      const allBearings: BearingData[] = [];
      batchResults.forEach(br => {
        if (br.bearingMeasurements) allBearings.push(...br.bearingMeasurements);
      });
      setBatchBearings(allBearings);
      setBatchStations([]);
      setSelectedBatchResultId(null);
      setBatchResults(prev => prev.map(r => ({ ...r, individualFixes: undefined })));
      return;
    }

    // Use the full measurements array if available, otherwise fall back to bearing lines
    const rawMeasurements = result.measurements || [];
    const bearings: BearingData[] = rawMeasurements.length > 0
      ? rawMeasurements.map((m: any) => ({
        ...m,
        station_id: m.station_id !== undefined ? m.station_id : (m.stationId || 0),
        radioBearing: m.radioBearing !== undefined ? m.radioBearing : (m.bearing || 0),
        antenna_type: m.antenna_type || m.antennaType || 'UCA',
        timestamp: m.timestamp || result.eventTimestamp || Date.now(),
        latitude: m.latitude || 0,
        longitude: m.longitude || 0
      }))
      : (result.bearingLines || []).map((line: any) => ({
        station_id: line.stationId || line.station_id || 0,
        latitude: line.stationLat || line.latitude || 0,
        longitude: line.stationLon || line.longitude || 0,
        radioBearing: line.bearing !== undefined ? line.bearing : (line.radioBearing || 0),
        timestamp: result.eventTimestamp || Date.now(),
        confidence: result.confidence || 1.0,
        power: 0,
        frequency: result.frequency || 0,
        doaArray: [],
        antenna_type: 'UCA',
        heading: 0,
        latency: 0,
      } as BearingData));

    setBatchBearings(bearings);

    const stationMap = new globalThis.Map<number, Station>();
    (result.bearingLines || []).forEach((line: any, idx: number) => {
      const id = line.stationId || line.station_id || idx;
      if (!stationMap.has(id)) {
        // Find heading from measurements if available
        const matchingMeas = result.measurements?.find((m: any) => (m.station_id === id || m.stationId === id));
        stationMap.set(id, {
          station_id: id,
          name: line.stationName || `Station ${id}`,
          latitude: line.stationLat || line.latitude || 0,
          longitude: line.stationLon || line.longitude || 0,
          active: true,
          freq: result.frequency || 0,
          heading: matchingMeas?.heading || 0,
          antenna_type: 'UCA',
          group_id: 0,
          apikey: '',
        } as Station);
      }
    });
    setBatchStations(Array.from(stationMap.values()));

    setBatchResults(prev => {
      const groupResults = prev.filter(r => !r.label || !r.label.includes('.'));
      
      // If result has a label, it's an individual fix (e.g. "1.1 HF")
      // We set its ID as the selected ID
      if (result.label && result.label.includes('.')) {
        const fixId = result.id || `fix-${result.eventTimestamp}-${result.label}`;
        setSelectedBatchResultId(fixId);

        const converted: TriangulationResult = {
          id: fixId,
          estimatedLocation: result.estimatedLocation,
          confidence: result.confidence,
          stationsUsed: result.stationsUsed || [],
          heatmapTiles: [],
          frequency: result.frequency,
          errorRadius: 0,
          label: result.label,
          bearingMeasurements: bearings,
          bearings: bearings,
          qualityMetrics: result.qualityMetrics
        };
        const clearedGroups = groupResults.map(r => ({ ...r, individualFixes: undefined }));
        return [...clearedGroups, converted];
      }

      if (result.clearSelection) {
        setSelectedBatchResultId(null);
        return groupResults.map(r => ({ ...r, individualFixes: undefined }));
      }

      return groupResults.map(r => {
        const isMatch = result.id && r.id ? r.id === result.id :
          (r.frequency === result.frequency &&
            Math.abs(r.estimatedLocation.latitude - result.estimatedLocation.latitude) < 0.0001 &&
            r.eventTimestamp === result.eventTimestamp);

        if (isMatch) {
          setSelectedBatchResultId(r.id || null);
          return {
            ...r,
            individualFixes: result.individualFixes,
            errorRadius: 0
          };
        }
        return {
          ...r,
          individualFixes: undefined
        };
      });
    });
  };

  // Simulation Control
  const fetchSimulationStatus = React.useCallback(async () => {
    try {
      const res = await fetch(apiUrl('/api/simulator/status'), {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setIsSimulationActive(data.active);
        setIsSimulationAvailable(data.available);
      }
    } catch (e) {
      console.error('Failed to fetch simulation status:', e);
    }
  }, [token]);

  const toggleSimulation = async () => {
    try {
      const res = await fetch(apiUrl('/api/simulator/toggle'), {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setIsSimulationActive(data.active);
        showToast(`Simulation ${data.active ? 'Resumed' : 'Paused'}`, data.active ? 'success' : 'info');
      } else {
        const data = await res.json();
        showToast(data.error || "Failed to toggle simulation", "error");
      }
    } catch (e) {
      console.error('Toggle simulation failed:', e);
      showToast("Network error toggling simulation", "error");
    }
  };

  useEffect(() => {
    if (token) {
      fetchSimulationStatus();
    }
  }, [token, fetchSimulationStatus]);

  const handleBatchHistorySelect = (analysisId: string) => {
    setSelectedBatchId(analysisId);
    setBatchBearings([]);
    setBatchStations([]);
    setBatchResults([]);
    setViewMode('batch');
    setIsLogViewerOpen(false);
  };

  const handleDeleteBatchHistory = async (analysisId: string) => {
    if (!window.confirm('Are you sure you want to delete this archive?')) return;
    try {
      const res = await fetch(apiUrl(`/api/batch-history/${analysisId}`), {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (res.ok) {
        setBatchHistory(prev => prev.filter(h => h.analysisId !== analysisId));
        if (selectedBatchId === analysisId) {
          setSelectedBatchId(null);
          setViewMode('realtime');
        }
      }
    } catch (e) {
      console.error('Failed to delete batch history:', e);
    }
  };

  const handleRealtimeHistorySelect = (log: any) => {
    const extractStationIds = (src: any): number[] => {
      const raw = src?.stations_used || src?.stationsUsed || src?.participating_stations || src?.stations;
      if (!raw) return [];
      if (Array.isArray(raw)) {
        return raw.map((s: any) => Number(typeof s === 'object' ? (s.station_id || s.id || s) : s)).filter((n: number) => !isNaN(n));
      }
      if (typeof raw === 'string' && raw.trim() !== '') {
        const trimmed = raw.trim();
        if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
          try { return JSON.parse(trimmed).map((s: any) => Number(s)).filter((n: number) => !isNaN(n)); } catch (e) {}
        }
        return trimmed.split(/\s+/).map(s => Number(s)).filter((n: number) => !isNaN(n));
      }
      return [];
    };

    const parsedStationsUsed = extractStationIds(log);

    // Detect if this is already a LocalizationResult (new behavior from LogViewer)
    if (log.estimatedLocation && (log.bearingLines || log.bearingMeasurements)) {
      const result = log as any;
      const rawBearings = result.bearingLines || result.bearingMeasurements || [];
      const bearings: BearingData[] = rawBearings.map((b: any) => ({
        ...b,
        station_id: b.stationId || b.station_id || 0,
        station_name: b.stationName || b.station_name || b.name || b.callsign || "",
        radioBearing: b.bearing !== undefined ? b.bearing : (b.radioBearing || 0),
        latitude: b.stationLat || b.latitude || 0,
        longitude: b.stationLon || b.longitude || 0,
        antenna_type: b.antenna_type || b.antennaType || 'UCA',
        timestamp: result.eventTimestamp || result.timestamp || Date.now()
      } as BearingData));

      const stationMap = new globalThis.Map<number, Station>();
      bearings.forEach(b => {
        if (!stationMap.has(b.station_id)) {
          const known = stations.find(s => s.station_id === b.station_id);
          stationMap.set(b.station_id, known || {
            station_id: b.station_id,
            name: b.station_name || (b as any).stationName || (b as any).name || `Station ${b.station_id}`,
            latitude: b.latitude,
            longitude: b.longitude,
            active: true,
            freq: result.frequency || log.frequency || 0,
            heading: 0,
            antenna_type: b.antenna_type || 'UCA',
            group_id: 0,
            apikey: ''
          } as Station);
        }
      });

      // Populate fields for maximum compatibility across components
      const convertedResult = {
        ...result,
        bearingLines: bearings,
        bearingMeasurements: bearings,
        bearings: bearings,
        stations_used: parsedStationsUsed.length > 0 ? parsedStationsUsed : (result.stations_used || result.stationsUsed || bearings.map(b => b.station_id)),
        stationsUsed: parsedStationsUsed.length > 0 ? parsedStationsUsed : (result.stationsUsed || result.stations_used || bearings.map(b => b.station_id)),
        isSelfLoc: true
      };

      setHistoryStations(Array.from(stationMap.values()));
      setHistoryBearings(bearings);
      setViewingHistoryItem(convertedResult);
      setSelectedBatchResultId(result.id || null);
      setViewMode('realtime');
      setIsLogViewerOpen(false);
      return;
    }

    // Fallback for legacy LocalizationLog objects
    let stationsUsed = parsedStationsUsed;

    let bearings: BearingData[] = [];
    if (log.bearings) {
      if (Array.isArray(log.bearings)) {
        bearings = log.bearings.map((b: any) => ({
          ...b,
          station_id: Number(b.station_id || b.stationId || 0)
        }));
      } else {
        try {
          const parsed = JSON.parse(log.bearings);
          bearings = (Array.isArray(parsed) ? parsed : []).map((b: any) => ({
            ...b,
            station_id: Number(b.station_id || b.stationId || 0)
          }));
        } catch (e) {
          console.warn('Failed to parse bearings:', e);
        }
      }
    }

    // Extract all stations involved in this log
    const stationMap = new globalThis.Map<number, Station>();
    
    // 1. First add stations found in bearings (they have metadata like lat/lon)
    bearings.forEach(b => {
      const sId = Number(b.station_id);
      if (!stationMap.has(sId)) {
        const knownStation = stations.find(s => Number(s.station_id) === sId);
        if (knownStation) {
          stationMap.set(sId, { ...knownStation, station_id: sId });
        } else {
          stationMap.set(sId, {
            station_id: sId,
            name: b.station_name || b.stationName || b.callsign || `Station ${sId}`,
            latitude: b.latitude,
            longitude: b.longitude,
            active: true,
            freq: log.frequency || 0,
            heading: b.heading || 0,
            antenna_type: b.antenna_type || b.antennaType || 'UCA',
            calibration_offset_deg: b.calibration_offset_deg || 0,
            group_id: 0,
            apikey: ''
          } as Station);
        }
      }
    });

    // 2. Ensure all IDs in stationsUsed are also present
    stationsUsed.forEach(sId => {
      if (!stationMap.has(sId)) {
        const knownStation = stations.find(s => Number(s.station_id) === sId);
        if (knownStation) {
          stationMap.set(sId, { ...knownStation, station_id: sId });
        }
      }
    });

    const result: TriangulationResult = {
      id: log.id,
      eventTimestamp: log.timestamp,
      estimatedLocation: { latitude: log.latitude, longitude: log.longitude },
      confidence: log.confidence,
      stationsUsed: stationsUsed,
      heatmapTiles: [],
      frequency: log.frequency || 0,
      errorRadius: 0,
      bearingMeasurements: bearings,
      qualityMetrics: log.qualityMetrics || (log.gdop ? { 
        gdop: log.gdop, 
        crossAngle: log.cross_angle || log.cross_angle_dg || 0, 
        residualError: log.residual_error || 0 
      } : undefined)
    };

    setViewingHistoryItem(result);
    setHistoryBearings(bearings);
    setHistoryStations(Array.from(stationMap.values()));
    setSelectedBatchResultId(result.id || null);
    setViewMode('realtime');
    setIsLogViewerOpen(false);
  };

  const handleStartPlayback = (logs: any[]) => {
    if (!logs || logs.length === 0) return;
    const sorted = [...logs].sort((a, b) => a.timestamp - b.timestamp);
    setPlaybackSequence(sorted);
    setCurrentPlaybackIndex(0);
    setPlaybackSpeed(1);
    setIsPlaybackPaused(false);
    setViewMode('realtime');
    setIsLogViewerOpen(false);
  };

  const handleStartRangePlayback = async (start: number, end: number) => {
    setIsPlaybackLoading(true);
    try {
      const res = await fetch(apiUrl(`/api/logs/range?start=${start}&end=${end}`), {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (res.ok) {
        const logs = await res.json();
        if (logs.length === 0) {
          alert("No logs found for the selected range");
          setIsPlaybackLoading(false);
          return;
        }
        handleStartPlayback(logs);
      } else {
        alert("Failed to fetch logs for range");
      }
    } catch (e) {
      console.error('Failed to start range playback:', e);
      alert("Error initiating range playback");
    } finally {
      setIsPlaybackLoading(false);
    }
  };

  const handleStartAllPlayback = async () => {
    setIsPlaybackLoading(true);
    try {
      const res = await fetch(apiUrl(`/api/logs?limit=5000`), {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (res.ok) {
        const logs = await res.json();
        if (logs.length === 0) {
          showToast("No logs found in the stream", "info");
          setIsPlaybackLoading(false);
          return;
        }
        handleStartPlayback(logs);
      } else {
        showToast("Failed to fetch logs for playback", "error");
      }
    } catch (e) {
      console.error('Failed to start all playback:', e);
      showToast("Error initiating playback", "error");
    } finally {
      setIsPlaybackLoading(false);
    }
  };
  const handleLoadMoreLogs = async () => {
    if (isFetchingMore) return;
    setIsFetchingMore(true);
    try {
      const offset = realtimeLogs.length;
      const headers: HeadersInit = { 'Authorization': `Bearer ${token}` };
      const res = await fetch(apiUrl(`/api/logs?limit=1000&offset=${offset}`), { headers });
      if (res.ok) {
        const newLogs = await res.json();
        if (newLogs.length > 0) {
          // Append only unique logs just in case of overlap during refresh
          setRealtimeLogs(prev => {
            const existingIds = new Set(prev.map(l => l.id));
            const uniqueNewLogs = newLogs.filter((l: any) => !existingIds.has(l.id));
            return [...prev, ...uniqueNewLogs];
          });
          showToast(`Loaded ${newLogs.length} more logs`, "info");
        } else {
          showToast("No more logs to load", "info");
        }
      } else {
        showToast("Failed to load more logs", "error");
      }
    } catch (e) {
      console.error('Failed to load more logs:', e);
      showToast("Error loading more logs", "error");
    } finally {
      setIsFetchingMore(false);
    }
  };

  const handleDeleteRealtimeLog = async (id: number) => {
    if (!window.confirm('Are you sure you want to delete this log entry?')) return;
    try {
      const res = await fetch(apiUrl(`/api/logs/${id}`), {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (res.ok) {
        setRealtimeLogs(prev => prev.filter(l => l.id !== id));
        showToast('Log entry deleted successfully', 'success');
      } else {
        showToast('Failed to delete log entry', 'error');
      }
    } catch (e) {
      console.error('Failed to delete realtime log:', e);
      showToast('Error deleting log entry', 'error');
    }
  };

  const handleSaveTrueLocation = async (logId: number, lat: number, lon: number) => {
    try {
      const res = await fetch(apiUrl(`/api/self-localization/logs/${logId}/true-location`), {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ true_latitude: lat, true_longitude: lon })
      });
      if (res.ok) {
        showToast('True location saved successfully', 'success');
        fetchHistoryData(); // Refresh logs to get updated bearing error
      } else {
        showToast('Failed to save true location', 'error');
      }
    } catch (e) {
      console.error('Failed to save true location:', e);
      showToast('Error saving true location', 'error');
    }
  };


  const handleStopPlayback = () => {
    setPlaybackSequence(null);
    setCurrentPlaybackIndex(0);
    setIsPlaybackPaused(true);
    showToast("Playback stopped", "info");
  };

  const handleStartBatchPlayback = (results: any[]) => {
    if (!results || results.length === 0) {
      showToast("No results to play back", "info");
      return;
    }

    const expandedSequence: any[] = [];
    results.forEach((res, resIdx) => {
      const mapBearings = (bearingsToMap: any[], fallbackTimestamp: number): BearingData[] => {
        return (bearingsToMap || []).map((b: any) => ({
          station_id: b.stationId !== undefined ? b.stationId : (b.station_id || 0),
          latitude: b.stationLat !== undefined ? b.stationLat : (b.latitude || 0),
          longitude: b.stationLon !== undefined ? b.stationLon : (b.longitude || 0),
          radioBearing: b.bearing !== undefined ? b.bearing : (b.radioBearing || 0),
          confidence: b.confidence !== undefined ? b.confidence : (res.confidence || 1.0),
          frequency: b.frequency || res.frequency || 0,
          timestamp: b.timestamp || fallbackTimestamp,
          doaArray: b.doaArray || [],
          antenna_type: b.antennaType || b.antenna_type || 'UCA',
          heading: b.heading || 0,
          power: b.power || 0,
          latency: b.latency || 0,
          station_name: b.stationName || b.name || b.station_name || '',
          name: b.stationName || b.name || b.station_name || ''
        }));
      };

      if (res.individualFixes && res.individualFixes.length > 0) {
        res.individualFixes.forEach((fix: any, fixIdx: number) => {
          expandedSequence.push({
            id: `batch-play-${resIdx}-${fixIdx}-${fix.timestamp}`,
            timestamp: fix.timestamp,
            latitude: fix.latitude,
            longitude: fix.longitude,
            confidence: fix.confidence,
            frequency: res.frequency,
            stations_used: fix.stations || res.stationNames || [],
            bearings: mapBearings(fix.bearingLines || [], fix.timestamp),
            error_radius: fix.errorRadius || 0,
            qualityMetrics: fix.qualityMetrics,
            isSelfLoc: res.label === 'S-LOC FIX',
            label: res.label
          });
        });
      } else {
        expandedSequence.push({
          id: res.id || `batch-play-${resIdx}-${res.eventTimestamp}`,
          timestamp: res.eventTimestamp,
          latitude: res.estimatedLocation.latitude,
          longitude: res.estimatedLocation.longitude,
          confidence: res.confidence,
          frequency: res.frequency,
          stations_used: res.stationNames || res.stationsUsed || [],
          bearings: mapBearings(res.measurements || res.bearingMeasurements || res.bearingLines || [], res.eventTimestamp),
          error_radius: res.errorRadius || 0,
          qualityMetrics: res.qualityMetrics,
          isSelfLoc: res.label === 'S-LOC FIX',
          label: res.label
        });
      }
    });

    const sorted = expandedSequence.sort((a, b) => a.timestamp - b.timestamp);
    setPlaybackSequence(sorted);
    setCurrentPlaybackIndex(0);
    setPlaybackSpeed(1);
    setIsPlaybackPaused(false);
    setIsLogViewerOpen(false);
    showToast(`Playing ${sorted.length} batch results`, "success");
  };

  useEffect(() => {
    if (!playbackSequence || isPlaybackPaused) return;
    const interval = setInterval(() => {
      setCurrentPlaybackIndex(prev => {
        if (prev >= playbackSequence.length - 1) {
          if (isLooping) {
            return 0;
          }
          setIsPlaybackPaused(true);
          showToast("Playback finished", "info");
          return prev;
        }
        return prev + 1;
      });
    }, 1000 / playbackSpeed);
    return () => clearInterval(interval);
  }, [playbackSequence, isPlaybackPaused, playbackSpeed, isLooping, showToast]);

  return (
    <div className="h-screen flex flex-col bg-[#020408] text-gray-100 font-sans selection:bg-cyan-500/30 overflow-hidden">
      {/* Sync Overlay */}
      {isDataSyncing && (
        <div className="fixed inset-0 z-[10000] bg-[#020408] backdrop-blur-xl flex flex-col items-center justify-center">
          {/* Radar rings */}
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">
            <div className="w-[300px] h-[300px] rounded-full border border-cyan-500/10 animate-ping [animation-duration:3s]" />
          </div>
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">
            <div className="w-[500px] h-[500px] rounded-full border border-cyan-500/5 animate-ping [animation-duration:3s] [animation-delay:1s]" />
          </div>
          {/* Rotating radar sweep */}
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[400px] h-[400px]">
            <div className="w-full h-full animate-spin-slower" style={{ background: 'conic-gradient(from 0deg, transparent 0%, transparent 70%, rgba(6, 182, 212, 0.08) 85%, transparent 100%)' }} />
          </div>
          {/* Center glow */}
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] bg-cyan-600/[0.06] rounded-full blur-[120px]" />
          <div className="relative z-10 flex flex-col items-center">
            <div className="w-24 h-24 bg-gradient-to-br from-cyan-500 to-violet-600 rounded-[2.5rem] flex items-center justify-center shadow-glow-cyan mb-10 group">
              <Activity size={48} className="text-white animate-spin-slow group-hover:scale-110 transition-transform duration-700" />
            </div>
            <h2 className="text-4xl font-black text-white tracking-[0.5em] mb-4 neon-text animate-pulse">SYNCHRONIZING</h2>
            <div className="flex flex-col items-center gap-2">
              <p className="text-[10px] text-cyan-400/60 font-bold uppercase tracking-[0.4em]">Establishing Secure Data Link</p>
              <div className="flex gap-1.5 mt-4">
                <div className="w-1.5 h-1.5 bg-cyan-500 rounded-full animate-bounce [animation-delay:-0.3s]" />
                <div className="w-1.5 h-1.5 bg-cyan-500 rounded-full animate-bounce [animation-delay:-0.15s]" />
                <div className="w-1.5 h-1.5 bg-cyan-500 rounded-full animate-bounce" />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Header */}
      <header className="glass-panel mx-2 mt-1.5 mb-1 rounded-xl py-1.5 px-3 relative z-[1001] hud-flicker" style={{ boxShadow: '0 1px 0 0 rgba(6, 182, 212, 0.08), 0 8px 32px rgba(0,0,0,0.4)' }}>
        <div className="flex items-center justify-between mx-auto max-w-[1920px]">
          {/* Brand + system name */}
          <div className="flex items-center gap-2.5">
            <div className="p-1.5 bg-gradient-to-br from-cyan-500 to-violet-600 rounded-lg shadow-glow-cyan-sm">
              <Radio className="text-white" size={16} />
            </div>
            <div>
              <h1 className="text-base font-black tracking-[0.25em] text-white leading-none mb-0.5 neon-text">
                TRINETRA
              </h1>
            </div>
          </div>

          {/* Right side controls: navigation, status HUD, user */}
          <div className="flex items-center gap-3 flex-wrap justify-end">
            {/* Primary navigation actions: Operations */}
            <div className="flex items-center gap-1.5 pr-2 border-r border-white/10 flex-wrap justify-end">
              <button
                id="station-manager-btn"
                onClick={() => setIsStationManagerOpen(true)}
                className="flex items-center px-2.5 py-1 bg-white/5 hover:bg-cyan-500/10 border border-white/5 hover:border-cyan-500/20 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-all relative overflow-hidden scan-sweep"
                title="Manage Kraken terminals"
              >
                <Settings className="lg:mr-1.5 text-cyan-400" size={13} />
                <span className="hidden lg:inline">Terminals</span>
              </button>

              <button
                id="log-history-btn"
                onClick={() => { closeAllModals(); setIsLogViewerOpen(true); }}
                className="flex items-center px-2.5 py-1 bg-white/5 hover:bg-violet-500/10 border border-white/5 hover:border-violet-500/20 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-all relative overflow-hidden scan-sweep"
                title="View archives and history"
              >
                <History className="lg:mr-1.5 text-violet-400" size={13} />
                <span className="hidden lg:inline">Archive</span>
              </button>

              <button
                id="export-btn"
                onClick={() => { closeAllModals(); setIsExportModalOpen(true); }}
                className="flex items-center px-2.5 py-1 bg-white/5 hover:bg-emerald-500/10 border border-white/5 hover:border-emerald-500/20 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-all relative overflow-hidden scan-sweep"
                title="Export measurements"
              >
                <Download className="lg:mr-1.5 text-emerald-400" size={13} />
                <span className="hidden lg:inline">Export</span>
              </button>

              <button
                id="health-monitor-btn"
                onClick={() => { closeAllModals(); setIsStationHealthOpen(true); }}
                className="flex items-center px-2.5 py-1 bg-white/5 hover:bg-cyan-500/10 border border-white/5 hover:border-cyan-500/20 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-all relative overflow-hidden scan-sweep"
                title="Station Health Monitor"
              >
                <Heart className="lg:mr-1.5 text-cyan-400" size={13} />
                <span className="hidden lg:inline">Health</span>
              </button>

              <button
                id="alert-manager-btn"
                onClick={() => { closeAllModals(); setIsAlertManagerOpen(true); setAlertBadgeCount(0); }}
                className="flex items-center px-2.5 py-1 bg-white/5 hover:bg-amber-500/10 border border-white/5 hover:border-amber-500/20 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-all relative overflow-hidden scan-sweep"
                title="Alert Manager"
              >
                <Bell className="lg:mr-1.5 text-amber-400" size={13} />
                <span className="hidden lg:inline">Alerts</span>
                {alertBadgeCount > 0 && (
                  <span className="absolute -top-1 -right-1 bg-red-500 text-white text-[8px] font-bold w-3.5 h-3.5 rounded-full flex items-center justify-center">
                    {alertBadgeCount}
                  </span>
                )}
              </button>
            </div>

            {/* Secondary system & RF tools */}
            <div className="flex items-center gap-1.5 pr-0 lg:pr-2 border-r-0 lg:border-r border-white/10 flex-wrap justify-end">
              {user?.role === 'admin' && (
                <button
                  onClick={() => setIsUserManagerOpen(true)}
                  className="flex items-center px-2.5 py-1 bg-gradient-to-r from-violet-600/20 to-violet-600/40 hover:from-violet-600/30 hover:to-violet-600/50 border border-violet-500/30 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-all text-violet-300"
                  title="Manage users"
                >
                  <div className="lg:mr-1.5 p-0.5 bg-violet-500/20 rounded-full">
                    <UserIcon className="w-2.5 h-2.5" />
                  </div>
                  <span className="hidden lg:inline">Users</span>
                </button>
              )}

              <button
                id="noise-filter-btn"
                onClick={() => { closeAllModals(); setIsNoiseFilterOpen(true); }}
                className={`flex items-center px-2.5 py-1 border rounded-lg text-[10px] font-bold uppercase tracking-wider transition-all relative overflow-hidden scan-sweep ${noiseFilterConfig.enabled ? 'bg-blue-600/20 border-blue-400/30 text-blue-300 shadow-[0_0_15px_rgba(59,130,246,0.2)]' : 'bg-white/5 border-white/10 text-gray-400 opacity-60'}`}
                title="Signal Quality Shield Settings"
              >
                <Shield className={`lg:mr-1.5 ${noiseFilterConfig.enabled ? 'text-blue-400 animate-pulse' : 'text-gray-500'}`} size={13} />
                <span className="hidden lg:inline">Noise Shield</span>
              </button>

              <button
                id="global-config-btn"
                onClick={() => setIsGlobalConfigOpen(true)}
                className="flex items-center px-2.5 py-1 bg-cyan-600 hover:bg-cyan-500 border border-cyan-400/30 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-all text-white shadow-glow-cyan-sm relative overflow-hidden scan-sweep"
                title="Global Kraken Configuration"
              >
                <RotateCcw className="lg:mr-1.5" size={13} />
                <span className="hidden lg:inline">Global Config</span>
              </button>

              <button
                id="antenna-tool-btn"
                onClick={() => { closeAllModals(); setIsAntennaCalcOpen(true); }}
                className="flex items-center px-2.5 py-1 bg-white/5 hover:bg-cyan-500/10 border border-white/10 hover:border-cyan-500/20 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-all text-slate-300 relative overflow-hidden scan-sweep"
                title="Antenna Array Size Calculator"
              >
                <Target className="lg:mr-1.5 text-cyan-400" size={13} />
                <span className="hidden lg:inline">Array Tool</span>
              </button>
            </div>

            {/* Status HUD: connection + primary lock + sim */}
            <div className="flex items-center gap-2 pr-2 border-r border-white/10">
              {isSimulationAvailable && user?.role === 'admin' && (
                <button
                  onClick={toggleSimulation}
                  className={`flex items-center gap-1.5 py-0.5 px-2.5 rounded-full border transition-all ${isSimulationActive ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400' : 'bg-amber-500/10 border-amber-500/30 text-amber-400'}`}
                  title={isSimulationActive ? "Pause Data Simulator" : "Resume Data Simulator"}
                >
                  <div className="relative">
                    <div className={`w-1.5 h-1.5 rounded-full ${isSimulationActive ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                    {isSimulationActive && <div className="absolute inset-[-2px] rounded-full border border-emerald-400/40 animate-ping [animation-duration:2s]" />}
                  </div>
                  <span className="text-[9px] font-bold uppercase tracking-[0.1em]">
                    Sim: {isSimulationActive ? 'Active' : 'Paused'}
                  </span>
                </button>
              )}
              <div className="flex items-center gap-1.5 py-0.5 px-2.5 bg-white/5 rounded-full border border-white/5">
                <div className="relative">
                  <div
                    className={`w-1.5 h-1.5 rounded-full ${isConnected
                        ? 'bg-emerald-400 shadow-glow-green'
                        : 'bg-red-400 shadow-glow-red'
                      }`}
                  />
                  {isConnected && <div className="absolute inset-[-3px] rounded-full border border-emerald-400/30 animate-ping [animation-duration:2.5s]" />}
                </div>
                <span className="text-[9px] font-bold uppercase tracking-[0.16em] text-gray-300">
                  {isConnected ? 'Online' : 'Offline'}
                </span>
              </div>

              {results.length > 0 && results[0].estimatedLocation && (
                <div className="hidden xl:flex items-center bg-cyan-500/5 border border-cyan-500/10 rounded-lg px-2 py-1">
                  <MapPin className="text-cyan-400 mr-1.5" size={14} />
                  <div>
                    <div className="text-[9px] font-mono font-bold text-cyan-200 tracking-tight data-readout">
                      {results[0].estimatedLocation.latitude.toFixed(5)}, {results[0].estimatedLocation.longitude.toFixed(5)}
                    </div>
                  </div>
                </div>
              )}

            </div>

            {/* User avatar / logout */}
            <div className="flex items-center gap-2 pl-1">
              <div className="flex items-center gap-1.5 py-0.5 px-2.5 bg-white/5 rounded-full border border-white/5">
                <span className="w-1.5 h-1.5 rounded-full bg-green-500 shadow-[0_0_8px_rgba(34,197,94,0.5)]" />
                <span className="text-[10px] font-bold text-gray-300 uppercase tracking-[0.16em]">
                  {user?.username}
                </span>
              </div>
              <button
                onClick={logout}
                className="p-2 hover:bg-red-500/10 text-gray-500 hover:text-red-400 rounded-xl transition-all"
                title="Logout"
              >
                <LogOut size={18} />
              </button>
            </div>
          </div>
        </div>
      </header>

      <div id="app-root" className="flex-1 flex flex-col lg:flex-row overflow-hidden pb-1">
        <div className="flex-1 w-full lg:min-0 h-[50vh] min-h-[400px] lg:h-full p-2 lg:p-4 transition-all duration-300 relative">
          <div id="tactical-map" className="h-full bg-[#0a0e18] rounded-xl overflow-hidden border border-cyan-500/10 relative">

            {(viewMode === 'realtime' || viewMode === 'batch' || viewMode === 'moving' || viewMode === 'analytics' || viewMode === 'transmitters' || viewMode === 'selfLocalization') && (
              <Map
                stations={
                  playbackSequence
                    ? playbackStations
                    : ((viewMode as string) === 'realtime' || (viewMode as string) === 'analytics'
                      ? (viewingHistoryItem ? historyStations : stations)
                      : (viewMode as string) === 'selfLocalization'
                        ? [
                            ...stations,
                            ...(selfLocData?.refs.map((r, idx) => ({
                              station_id: 2000 + idx,
                              name: r.name || `Ref ${idx + 1}`,
                              latitude: r.latitude,
                              longitude: r.longitude,
                              active: true,
                              freq: r.frequency,
                              heading: 0,
                              antenna_type: 'UCA',
                              group_id: 0,
                              apikey: 'virtual'
                            } as Station)) || [])
                          ]
                      : (viewMode as string) === 'moving'
                        ? [
                          ...(movingTargetStationId === 'ALL'
                            ? stations
                            : stations.filter(s => s.station_id === movingTargetStationId)),
                          ...batchStations
                        ]
                        : batchStations)
                }
                bearings={
                  playbackSequence
                    ? currentPlaybackBearings
                    : ((viewMode as string) === 'realtime' || (viewMode as string) === 'analytics'
                      ? (viewingHistoryItem ? historyBearings : bearings)
                      : (viewMode as string) === 'selfLocalization'
                        ? selfLocData?.bearings || []
                      : (viewMode as string) === 'moving'
                        ? [
                          ...(movingTargetStationId === 'ALL'
                            ? bearings
                            : bearings.filter(b => b.station_id === movingTargetStationId)),
                          ...batchBearings
                        ]
                        : (viewMode === 'batch' ? batchBearings : []))
                }
                results={(viewMode as string) === 'selfLocalization' ? [] : mapResults}
                isConnected={isConnected}
                autoFit={(viewMode as string) === 'realtime' || (viewMode as string) === 'analytics' || (viewMode as string) === 'selfLocalization'}
                isPlayback={!!playbackSequence}
                analyticsMarkers={analyticsMarkers}
                heatmapData={heatmapData}
                transmitterTrails={viewMode === 'analytics' ? transmitterTrails : []}
                annotations={annotations}
                persistentLabels={persistentLabels}
                stationHealthMap={stationHealthMap}
                onFixClick={(fix: any) => {
                  setSelectedFix(fix);
                  // Focusing a fix should also focus its result to show historical station markers
                  if (fix.id || fix.resultId) {
                    setSelectedBatchResultId(fix.resultId || fix.id);
                  }
                }}
                token={token}
                user={user}
                isSelectingLocation={isMapSelectionActive}
                onLocationSelected={(lat: number, lon: number) => {
                  if (activePinpointLogId !== null) {
                    handleSaveTrueLocation(activePinpointLogId, lat, lon);
                    setActivePinpointLogId(null);
                    setIsMapSelectionActive(false);
                    return;
                  }
                  setLastSelectedLocation({ latitude: lat, longitude: lon });
                  setIsMapSelectionActive(false);
                }}
                spatialQueryCircle={spatialQueryConfig}
                spatialQueryPolygon={polygonVertices.length > 0 ? polygonVertices : null}
                isDrawingPolygon={isDrawingPolygon}
                onPolygonVertex={(lat: number, lng: number) => {
                  setPolygonVertices(prev => [...prev, { lat, lng }]);
                }}
                onPolygonComplete={() => {
                  setIsDrawingPolygon(false);
                }}
                onResetMap={() => {
                  setAnalyticsMarkers([]);
                  setHeatmapData([]);
                  setTransmitterTrails([]);
                  setSpatialQueryConfig(null);
                  setLastSelectedLocation(null);
                  setPolygonVertices([]);
                  setIsDrawingPolygon(false);
                  setBatchResults([]);
                  setBatchStations([]);
                  setBatchBearings([]);
                  setViewingHistoryItem(null);
                  setSelectedBatchResultId(null);
                  setSelfLocData(null);
                  setActivePinpointLogId(null);
                  showToast("Map layers reset", "info");
                }}
                selectedBatchResultId={selectedBatchResultId}
                selfLocData={(viewMode as string) === 'selfLocalization' ? (selfLocPlayback ? {
                  refs: (selfLocPlayback.result as any).stationsUsed || [],
                  bearings: (selfLocPlayback.result as any).bearingLines || [],
                  lastResult: selfLocPlayback.result,
                  playbackStep: selfLocPlayback.step
                } : selfLocData) : null}
                showControls={!isZenMode}
              />
            )}

            {viewMode === 'selfLocalization' && (
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                 <div className="px-6 py-3 bg-cyan-600/15 backdrop-blur-xl border border-cyan-500/25 rounded-full text-[10px] font-black text-cyan-100 uppercase tracking-[0.3em] shadow-glow-cyan animate-pulse">
                    Tactical Self-Localization Active
                 </div>
              </div>
            )}

            {viewingHistoryItem && viewMode === 'realtime' && (
              <div className="absolute top-4 left-4 z-[1000]">
                <button
                  onClick={() => setViewingHistoryItem(null)}
                  className="bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 rounded shadow-lg font-semibold flex items-center gap-2"
                >
                  <Radio className="w-4 h-4" />
                  Return to Live View
                </button>
              </div>
            )}

            {stations.length === 0 && !isDataSyncing && (
              <div className="absolute inset-0 flex items-center justify-center bg-black/50 pointer-events-none">
                <div className="bg-gray-900 p-6 rounded-lg border border-gray-700 text-center shadow-xl">
                  <h3 className="text-xl font-bold mb-2">No Stations Configured</h3>
                  <p className="text-gray-400 mb-4">Click "Terminals" to add your KrakenSDR devices.</p>
                </div>
              </div>
            )}

            {/* Panel & Zen Toggles */}
            <div className="absolute top-16 right-4 z-[1000] flex flex-col gap-2">
              <button
                onClick={async () => {
                  const updated = { ...noiseFilterConfig, useEqualWeighting: !noiseFilterConfig.useEqualWeighting };
                  try {
                    const response = await fetch(apiUrl('/api/settings/noise'), {
                      method: 'PUT',
                      headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${token}`
                      },
                      body: JSON.stringify(updated)
                    });
                    if (response.ok) {
                      setNoiseFilterConfig(updated);
                      showToast(`Live Weighting: ${updated.useEqualWeighting ? 'Equal Weightage' : 'Option B (Compressed)'}`, 'info');
                    }
                  } catch (e) {
                    showToast('Failed to toggle live weighting mode', 'error');
                  }
                }}
                className={`flex items-center p-2 lg:px-3 lg:py-2 bg-black/50 hover:bg-black/70 border rounded-xl text-[10px] lg:text-[11px] font-bold uppercase tracking-widest transition-all shadow-xl backdrop-blur-md ${
                  noiseFilterConfig.useEqualWeighting 
                    ? 'text-amber-300 border-amber-500/40 bg-amber-500/10 shadow-glow-amber-sm' 
                    : 'text-gray-400 border-white/10'
                }`}
                title={noiseFilterConfig.useEqualWeighting ? "Live Triangulation: Equal Weightage Mode" : "Live Triangulation: Option B (Compressed Confidence Mode)"}
              >
                <Sliders className={noiseFilterConfig.useEqualWeighting ? "lg:mr-2 text-amber-300" : "lg:mr-2"} size={16} />
                <span className="hidden lg:inline">{noiseFilterConfig.useEqualWeighting ? 'Equal Weight' : 'Conf Weight'}</span>
              </button>
              <button
                onClick={() => setIsZenMode(prev => !prev)}
                className={`flex items-center p-2 lg:px-3 lg:py-2 bg-black/50 hover:bg-black/70 border rounded-xl text-[10px] lg:text-[11px] font-bold uppercase tracking-widest transition-all shadow-xl backdrop-blur-md ${isZenMode ? 'text-amber-400 border-amber-500/30 shadow-glow-amber-sm' : 'text-gray-400 border-white/10'}`}
                title={isZenMode ? "Exit Zen Mode (Show Controls)" : "Enter Zen Mode (Hide Controls)"}
              >
                <Layers className={isZenMode ? "lg:mr-2 text-amber-400" : "lg:mr-2"} size={16} />
                <span className="hidden lg:inline">{isZenMode ? 'Standard UI' : 'Zen View'}</span>
              </button>
              <button
                onClick={() => setIsSidebarVisible(prev => !prev)}
                className={`flex items-center p-2 lg:px-3 lg:py-2 bg-black/50 hover:bg-black/70 border rounded-xl text-[10px] lg:text-[11px] font-bold uppercase tracking-widest transition-all shadow-xl backdrop-blur-md ${isSidebarVisible ? 'text-cyan-400 border-cyan-500/30' : 'text-gray-400 border-white/10'}`}
                title="Toggle Panel"
              >
                <Menu className={isSidebarVisible ? "lg:mr-2 text-cyan-400" : "lg:mr-2"} size={16} />
                <span className="hidden lg:inline">{isSidebarVisible ? 'Hide Panel' : 'Show Panel'}</span>
              </button>
            </div>
          </div>
        </div>

        <div className={`w-full lg:w-1/4 lg:max-w-md lg:min-w-[320px] p-2 lg:p-4 lg:pl-0 h-[60vh] lg:h-full ${isSidebarVisible ? '' : 'hidden'}`}>
          <div className="h-full glass-card flex flex-col">
            <div className="p-4 border-b border-white/5 flex items-center justify-between">
              <span className="text-[10px] font-black tracking-[0.3em] text-gray-500 uppercase">Mission Console</span>
              <button 
                onClick={() => setIsTourOpen(true)}
                className="flex items-center gap-1.5 px-2 py-1 bg-cyan-600/10 hover:bg-cyan-600/20 text-cyan-400 border border-cyan-500/20 rounded-lg text-[9px] font-bold uppercase tracking-widest transition-all"
              >
                <Play size={10} fill="currentColor" /> Tour
              </button>
            </div>
            <div id="view-mode-tabs" className="flex bg-black/40 p-1.5 gap-1 overflow-x-auto no-scrollbar border-b border-white/5 rounded-t-xl snap-x">

              <button
                id="live-tab"
                onClick={() => setViewMode('realtime')}
                className={`flex-1 min-w-[60px] py-2 px-1 text-[10px] font-bold flex flex-col items-center justify-center gap-1 transition-all rounded-xl whitespace-nowrap
                  ${viewMode === 'realtime'
                    ? 'bg-cyan-600/15 text-cyan-400 border border-cyan-500/25 shadow-glow-cyan-sm'
                    : 'text-gray-400 hover:text-white hover:bg-white/5 border border-transparent'}`}
              >
                <Radio className="w-3.5 h-3.5" />
                Live
              </button>

              <button
                id="batch-tab"
                onClick={() => setViewMode('batch')}
                className={`flex-1 min-w-[60px] py-2 px-1 text-[10px] font-bold flex flex-col items-center justify-center gap-1 transition-all rounded-xl whitespace-nowrap
                  ${viewMode === 'batch'
                    ? 'bg-green-500/20 text-green-400 border border-green-500/30 shadow-[0_0_15px_rgba(34,197,94,0.2)]'
                    : 'text-gray-400 hover:text-white hover:bg-white/5 border border-transparent'}`}
              >
                <Upload className="w-3.5 h-3.5" />
                Batch
              </button>

              <button
                id="moving-tab"
                onClick={() => {
                  setBatchResults([]);
                  setBatchStations([]);
                  setBatchBearings([]);
                  setViewMode('moving');
                }}
                className={`flex-1 min-w-[60px] py-2 px-1 text-[10px] font-bold flex flex-col items-center justify-center gap-1 transition-all rounded-xl whitespace-nowrap
                  ${viewMode === 'moving'
                    ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 shadow-[0_0_15px_rgba(16,185,129,0.2)]'
                    : 'text-gray-400 hover:text-white hover:bg-white/5 border border-transparent'}`}
              >
                <Crosshair className="w-3.5 h-3.5" />
                Moving
              </button>

              <button
                id="self-loc-tab"
                onClick={() => setViewMode('selfLocalization')}
                className={`flex-1 min-w-[60px] py-2 px-1 text-[10px] font-bold flex flex-col items-center justify-center gap-1 transition-all rounded-xl whitespace-nowrap
                  ${viewMode === 'selfLocalization'
                    ? 'bg-cyan-500/15 text-cyan-400 border border-cyan-500/25 shadow-glow-cyan-sm'
                    : 'text-gray-400 hover:text-white hover:bg-white/5 border border-transparent'}`}
              >
                <Target className="w-3.5 h-3.5" />
                S-Loc
              </button>

              <button
                id="analytics-tab"
                onClick={() => setViewMode('analytics')}
                className={`flex-1 min-w-[60px] py-2 px-1 text-[10px] font-bold flex flex-col items-center justify-center gap-1 transition-all rounded-xl whitespace-nowrap
                  ${viewMode === 'analytics'
                    ? 'bg-violet-500/20 text-violet-400 border border-violet-500/30 shadow-[0_0_15px_rgba(139,92,246,0.2)]'
                    : 'text-gray-400 hover:text-white hover:bg-white/5 border border-transparent'}`}
              >
                <Activity className="w-3.5 h-3.5" />
                Stats
              </button>


              <button
                id="transmitters-tab"
                onClick={() => setViewMode('transmitters')}
                className={`flex-1 min-w-[60px] py-2 px-1 text-[10px] font-bold flex flex-col items-center justify-center gap-1 transition-all rounded-xl whitespace-nowrap
                  ${viewMode === 'transmitters'
                    ? 'bg-cyan-500/20 text-cyan-400 border border-cyan-500/30 shadow-[0_0_15px_rgba(6,182,212,0.2)]'
                    : 'text-gray-400 hover:text-white hover:bg-white/5 border border-transparent'}`}
              >
                <Layers className="w-3.5 h-3.5" />
                Targets
              </button>

            </div>

            <div className="flex-1 overflow-hidden animate-premium-in" key={viewMode}>
              {viewMode === 'realtime' ? (
                <StationPanel
                  stations={stations}
                  bearings={bearings}
                  onOpenTerminal={setActiveTerminal}
                />
              ) : viewMode === 'batch' ? (
                <BatchAnalysis
                  initialAnalysisId={selectedBatchId}
                  onResultsLoaded={(results) => {
                    const converted: TriangulationResult[] = results.map((r, rIdx) => ({
                      id: `batch-${rIdx}-${r.eventTimestamp}`,
                      estimatedLocation: r.estimatedLocation,
                      confidence: r.confidence,
                      stationsUsed: r.stationsUsed,
                      heatmapTiles: [],
                      frequency: r.frequency,
                      errorRadius: r.errorRadius,
                      areaSqMeters: r.areaSqMeters,
                      enclosingRadiusMeters: r.enclosingRadiusMeters,
                      eventTimestamp: r.eventTimestamp,
                      bearingMeasurements: r.measurements?.map((m: any) => ({
                        station_id: m.station_id || m.stationId,
                        latitude: m.latitude,
                        longitude: m.longitude,
                        radioBearing: m.radioBearing || m.bearing,
                        timestamp: m.timestamp,
                        confidence: m.confidence,
                        power: m.power,
                        frequency: m.frequency,
                        doaArray: m.doaArray || [],
                        antenna_type: m.antenna_type || m.antennaType || 'UCA',
                        heading: m.heading || 0,
                        latency: m.latency || 0,
                      } as BearingData)),
                      individualFixes: r.individualFixes,
                      bearingLines: r.bearingLines
                    }));
                    setBatchResults(converted);
                    
                    // Initially show all bearings from all results
                    const allBearings: BearingData[] = [];
                    converted.forEach(r => {
                      if (r.bearingMeasurements) {
                        allBearings.push(...r.bearingMeasurements);
                      }
                    });
                    setBatchBearings(allBearings);

                    const uniqueStations = new globalThis.Map<number, Station>();
                    results.forEach(r => {
                      r.bearingLines.forEach((line: any) => {
                        if (!uniqueStations.has(line.stationId)) {
                          uniqueStations.set(line.stationId, {
                            station_id: line.stationId,
                            name: `Station ${line.stationId}`,
                            latitude: line.stationLat,
                            longitude: line.stationLon,
                            active: true,
                            freq: 0,
                            heading: 0,
                            antenna_type: 'UCA',
                            group_id: 0,
                            apikey: ''
                          } as Station);
                        }
                      });
                    });
                    setBatchStations(Array.from(uniqueStations.values()));
                  }}
                  onResultSelect={handleBatchResultSelect}
                  onStartPlayback={handleStartBatchPlayback}
                />
              ) : viewMode === 'analytics' ? (
                <AnalyticsPanel
                  realtimeLogs={realtimeLogs}
                  batchHistory={batchHistory}
                  onPlotOnMap={(markers) => {
                    setAnalyticsMarkers(markers);
                  }}
                  onHeatmapGenerated={(data) => setHeatmapData(data)}
                  isSelectingOnMap={isMapSelectionActive}
                  onToggleSelection={() => setIsMapSelectionActive(!isMapSelectionActive)}
                  lastSelectedLocation={lastSelectedLocation}
                  onSpatialConfigChange={(config: { latitude: number; longitude: number; radius: number }) => setSpatialQueryConfig(config)}
                  onOpenPersistence={() => { closeAllModals(); setIsPersistenceDashboardOpen(true); }}
                  isDrawingPolygon={isDrawingPolygon}
                  onTogglePolygonDrawing={() => setIsDrawingPolygon(!isDrawingPolygon)}
                  polygonVertices={polygonVertices}
                  onClearPolygon={() => { setPolygonVertices([]); setIsDrawingPolygon(false); }}
                />
              ) : viewMode === 'transmitters' ? (
                <TransmitterDashboard
                  token={token}
                  onTrailsLoaded={(trails) => setTransmitterTrails(trails)}
                  onSelectTransmitter={(_freq, _loc) => {
                    // Could center map on selected transmitter
                  }}
                />
              ) : viewMode === 'selfLocalization' ? (
                <SelfLocalization
                  stations={stations}
                  realtimeBearings={bearings}
                  transmitters={activeTransmitters}
                  useEqualWeighting={noiseFilterConfig.useEqualWeighting}
                  onDataUpdate={setSelfLocData}
                  showToast={showToast}
                  onSolved={() => {
                    // Update main results if needed, but SelfLocalization now manages its own lastResult
                  }}
                  onOpenGlobalConfig={(stationId) => {
                    const station = stations.find(s => s.station_id === stationId);
                    setGlobalConfigInitialStations([stationId]);
                    // Default to current frequency if available for tuning
                    setGlobalConfigInitialFields({ center_freq: station?.freq || 433920000 });
                    setIsGlobalConfigOpen(true);
                  }}
                  onPlotOnMap={(lat, lon, label) => {
                    fetch(apiUrl('/api/annotations'), {
                      method: 'POST',
                      headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${token}`
                      },
                      body: JSON.stringify({
                        latitude: lat,
                        longitude: lon,
                        title: label,
                        description: `Self-localization result plotted on ${new Date().toLocaleString()}`,
                        color: '#10B981',
                        icon: 'pin'
                      })
                    }).then(res => {
                      if (res.ok) {
                        showToast(`Position persisted to map: ${label}`, "success");
                      } else {
                        showToast("Failed to persist position", "error");
                      }
                    }).catch(e => {
                      console.error('Plot on map failed:', e);
                      showToast("Network error pinning position", "error");
                    });
                  }}
                />
              ) : (
                <MovingStation
                  bearings={bearings}
                  onTargetStationChange={setMovingTargetStationId}
                  onResultSelect={(result: any) => {
                    // Stay in moving mode to allow saving!
                    const converted: TriangulationResult = {
                      estimatedLocation: result.estimatedLocation,
                      confidence: result.confidence,
                      stationsUsed: result.stationsUsed,
                      heatmapTiles: [],
                      frequency: result.frequency,
                      errorRadius: result.errorRadius,
                      bearingMeasurements: result.bearingMeasurements,
                      bearingLines: result.bearingLines,
                      individualFixes: result.individualFixes,
                      areaSqMeters: result.areaSqMeters,
                    };
                    // Accumulate results instead of replacing - check if this frequency already exists
                    setBatchResults(prev => {
                      const existingIndex = prev.findIndex(r => r.frequency === result.frequency);
                      if (existingIndex >= 0) {
                        // Update existing result for this frequency
                        const updated = [...prev];
                        updated[existingIndex] = converted;
                        return updated;
                      }
                      return [...prev, converted];
                    });
                    // Accumulate stations from all results
                    setBatchStations(prev => {
                      const stationMap = new globalThis.Map<number, Station>();
                      // Keep existing stations
                      prev.forEach(s => stationMap.set(s.station_id, s));
                      // Add new stations from this result
                      result.bearingLines.forEach((line: any) => {
                        if (!stationMap.has(line.stationId)) {
                          stationMap.set(line.stationId, {
                            station_id: line.stationId,
                            name: `Loc ${line.stationId}`,
                            latitude: line.stationLat,
                            longitude: line.stationLon,
                            active: true,
                            freq: result.frequency,
                            heading: 0,
                            antenna_type: 'UCA',
                            group_id: 0,
                            apikey: ''
                          } as Station);
                        }
                      });
                      return Array.from(stationMap.values());
                    });
                  }}
                  onClearResults={() => {
                    setBatchResults([]);
                    setBatchStations([]);
                    setBatchBearings([]);
                  }}
                  onStartPlayback={handleStartBatchPlayback}
                />
              )}
            </div>
          </div>
        </div>
      </div>

      <footer className="glass-panel p-2.5 mb-1.5 mx-2 rounded-xl relative z-[1001]" style={{ borderColor: 'rgba(6, 182, 212, 0.06)' }}>
        <div className="flex items-center justify-between text-xs text-gray-500">
          <div className="flex items-center gap-2">
            <div className="w-1 h-1 rounded-full bg-cyan-500/40 animate-pulse" />
            <span className="font-mono text-[10px] tracking-wider">
              Terminals: <span className="text-cyan-400/70">{stations.filter(s => s.active).length}</span>
              <span className="text-gray-700 mx-1.5">│</span>
              Bearings: <span className="text-cyan-400/70">{bearings.length}</span>
              <span className="text-gray-700 mx-1.5">│</span>
              {new Date().toLocaleTimeString()}
            </span>
          </div>
          <div className="font-mono text-[10px] tracking-wider flex items-center gap-2">
            <span className="data-stream">TRINETRA RDF v2.4</span>
            <span className="text-gray-700">│</span>
            <span className={isConnected ? 'text-emerald-400/70' : 'text-red-400/70'}>
              {isConnected ? 'REAL-TIME' : 'OFFLINE'}
            </span>
            <span className="blink-cursor" />
          </div>
        </div>
      </footer>

      <StationManager
        isOpen={isStationManagerOpen}
        onClose={() => setIsStationManagerOpen(false)}
        stations={stations}
        onUpdate={fetchStations}
        onQuickTune={(stationId) => {
          const station = stations.find(s => s.station_id === stationId);
          setGlobalConfigInitialStations([stationId]);
          // Default to current frequency if available for tuning
          setGlobalConfigInitialFields({ center_freq: station?.freq || 433920000 });
          setIsGlobalConfigOpen(true);
        }}
      />

      <PersistenceDashboard
        isOpen={isPersistenceDashboardOpen}
        onClose={() => setIsPersistenceDashboardOpen(false)}
        token={token}
      />

      <UserManager
        isOpen={isUserManagerOpen}
        onClose={() => setIsUserManagerOpen(false)}
      />

      <LogViewer
        isOpen={isLogViewerOpen}
        onClose={() => setIsLogViewerOpen(false)}
        onSelectBatchLog={handleBatchHistorySelect}
        onDeleteBatchLog={handleDeleteBatchHistory}
        onSelectRealtimeLog={handleRealtimeHistorySelect}
        realtimeLogs={realtimeLogs}
        batchHistory={batchHistory}
        isLoading={isDataSyncing}
        onRefresh={fetchHistoryData}
        onStartPlayback={handleStartPlayback}
        onStartRangePlayback={handleStartRangePlayback}
        onStartAllPlayback={handleStartAllPlayback}
        isPlaybackLoading={isPlaybackLoading}
        onLoadMore={handleLoadMoreLogs}
        isFetchingMore={isFetchingMore}
        onDeleteRealtimeLog={handleDeleteRealtimeLog}
        onShowToast={showToast}
        onStartSelfLocPlayback={handleStartSelfLocPlayback}
        onPinpointTrueLocation={(log: any) => {
          setActivePinpointLogId(log.id);
          setIsMapSelectionActive(true);
          setIsLogViewerOpen(false);
          setViewMode('realtime'); // Switch to map view
          showToast("Click on the map to pinpoint true location", "info");
        }}
      />

      <ExportModal
        isOpen={isExportModalOpen}
        onClose={() => setIsExportModalOpen(false)}
        token={token}
      />

      <PlaybackControls
        isVisible={(!!playbackSequence || !!selfLocPlayback) && !isZenMode}
        onClose={() => {
          handleStopPlayback();
          setSelfLocPlayback(null);
        }}
        onTogglePause={() => setIsPlaybackPaused(!isPlaybackPaused)}
        onSeek={(index) => {
          if (selfLocPlayback) {
            setSelfLocPlayback(prev => prev ? { ...prev, step: index } : null);
          } else {
            setCurrentPlaybackIndex(index);
          }
        }}
        onSpeedChange={setPlaybackSpeed}
        currentIndex={selfLocPlayback ? selfLocPlayback.step : currentPlaybackIndex}
        totalCount={selfLocPlayback ? (selfLocPlayback.result.bearingLines?.length || 0) + 2 : (playbackSequence?.length || 0)}
        isPaused={isPlaybackPaused}
        speed={playbackSpeed}
        currentTimestamp={selfLocPlayback ? selfLocPlayback.result.eventTimestamp : (playbackSequence ? playbackSequence[currentPlaybackIndex]?.timestamp : 0)}
        isLooping={isLooping}
        onToggleLoop={() => setIsLooping(!isLooping)}
      />

      <StationHealthPanel
        token={token}
        isOpen={isStationHealthOpen}
        onClose={() => setIsStationHealthOpen(false)}
      />

      <AlertManager
        token={token}
        isOpen={isAlertManagerOpen}
        onClose={() => setIsAlertManagerOpen(false)}
        onSelectRealtimeLog={handleRealtimeHistorySelect}
      />

      <GlobalConfigModal
        isOpen={isGlobalConfigOpen}
        onClose={() => {
          setIsGlobalConfigOpen(false);
          setGlobalConfigInitialStations([]);
          setGlobalConfigInitialFields({});
        }}
        stations={stations}
        initialSelectedStationIds={globalConfigInitialStations}
        initialFields={globalConfigInitialFields}
      />

      <Toast
        message={toast.message}
        type={toast.type}
        isVisible={toast.isVisible}
        onClose={() => setToast(prev => ({ ...prev, isVisible: false }))}
      />

      <FixDetailModal
        token={token}
        isOpen={!!selectedFix}
        onClose={() => setSelectedFix(null)}
        fix={selectedFix}
        onPlotOnMap={(fix) => {
          setAnalyticsMarkers(prev => [...prev, {
            latitude: fix.latitude,
            longitude: fix.longitude,
            label: `Fix-${new Date(fix.timestamp || fix.eventTimestamp || Date.now()).toLocaleTimeString()}`
          }]);
          if (fix.id || fix.resultId) {
            setSelectedBatchResultId(fix.resultId || fix.id);
          }
          setSelectedFix(null);
          showToast("Fix plotted on Tactical Overlay");
        }}
      />

      <InteractiveTour 
        isOpen={isTourOpen} 
        onClose={() => setIsTourOpen(false)} 
      />

      <AntennaCalculatorModal
        isOpen={isAntennaCalcOpen}
        onClose={() => setIsAntennaCalcOpen(false)}
      />

      {activeTerminal && (
        <RemoteTerminal
          stationId={activeTerminal.id}
          stationName={activeTerminal.name}
          onClose={() => setActiveTerminal(null)}
        />
      )}
      <NoiseFilterModal 
        isOpen={isNoiseFilterOpen}
        onClose={() => setIsNoiseFilterOpen(false)}
        config={noiseFilterConfig}
        onSave={saveNoiseConfig}
        currentBearings={bearings}
      />
    </div>
  );
};

const App: React.FC = () => {
  const { user, token, logout, isAuthenticated, isLoading } = useAuth();

  if (isLoading) {
    return (
      <div className="min-h-screen bg-[#020408] flex flex-col items-center justify-center relative overflow-hidden">
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] bg-cyan-600/5 rounded-full blur-[120px]" />
        {/* Radar ring */}
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">
          <div className="w-[200px] h-[200px] rounded-full border border-cyan-500/10 animate-ping [animation-duration:3s]" />
        </div>
        <div className="relative z-10 flex flex-col items-center">
          <div className="w-24 h-24 mb-8 relative group">
            <div className="absolute inset-[-10px] bg-cyan-500/10 rounded-full blur-2xl animate-pulse" />
            <img 
              src="/assets/logos/logo_512.png" 
              alt="Loading..." 
              className="w-full h-full object-contain relative z-10 drop-shadow-[0_0_20px_rgba(6,182,212,0.4)]"
            />
          </div>
          <h1 className="text-2xl font-black tracking-[0.3em] text-white mb-2 neon-text">TRINETRA</h1>
          <div className="flex items-center gap-2">
            <div className="w-1 h-1 bg-cyan-500 rounded-full animate-bounce [animation-delay:-0.3s]" />
            <div className="w-1 h-1 bg-cyan-500 rounded-full animate-bounce [animation-delay:-0.15s]" />
            <div className="w-1 h-1 bg-cyan-500 rounded-full animate-bounce" />
          </div>
        </div>
      </div>
    );
  }

  if (!isAuthenticated || !token) {
    return <Login />;
  }

  return (
    <ErrorBoundary>
      <MainView token={token} user={user} logout={logout} />
    </ErrorBoundary>
  );
};

export default App;

