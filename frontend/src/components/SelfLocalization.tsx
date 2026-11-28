import React, { useState, useEffect, useMemo } from 'react';
import { Station, BearingData, TriangulationResult, SelfLocPreset, NoiseFilterConfig } from '../types';
import { Target, Activity, RefreshCw, Layers, Crosshair, MapPin, Save, Trash2, ChevronRight, History, X, Check, Compass, Zap, AlertCircle, ShieldCheck, Settings, Pencil, Play, Pause } from 'lucide-react';
import { apiUrl } from '../utils/api';
import { useAuth } from '../contexts/AuthContext';
import NoiseFilterModal from './NoiseFilterModal';


/**
 * Port of core circular mean logic for frontend outlier detection.
 */
const calculateCircularMean = (angles: number[]): number => {
  if (angles.length === 0) return 0;
  let sumSin = 0;
  let sumCos = 0;
  for (const angle of angles) {
    const rad = (angle * Math.PI) / 180;
    sumSin += Math.sin(rad);
    sumCos += Math.cos(rad);
  }
  const meanRad = Math.atan2(sumSin, sumCos);
  return (meanRad * 180 / Math.PI + 360) % 360;
};

/**
 * Returns absolute angular difference in [0, 180].
 */
const angularDifference = (a: number, b: number): number => {
  let diff = Math.abs(a - b) % 360;
  if (diff > 180) diff = 360 - diff;
  return diff;
};

/**
 * Returns calibrated bearing in [0, 360) incorporating station heading and calibration offset.
 */
const getCalibratedBearing = (b: BearingData): number => {
  const raw = (b.radioBearing || 0) + (b.heading || 0) + (b.calibration_offset_deg || 0);
  return ((raw % 360) + 360) % 360;
};

/**
 * Signal Quality Guard logic (Mirrors Backend SignalQualityService)
 */
const isSignalQualityNoise = (b: BearingData, config: NoiseFilterConfig | null): boolean => {
  if (!config) return false;

  // 1. Confidence
  if ((config.useMinConfidence ?? true) && (b.confidence || 0) < config.minConfidence) return true;

  // 2. Power
  if ((config.useMinPower ?? true) && (b.power || 0) < config.minPower) return true;

  if (b.doaArray && b.doaArray.length > 0) {
    const peak = Math.max(...b.doaArray);
    const avg = b.doaArray.reduce((acc, v) => acc + v, 0) / b.doaArray.length;

    // 3. Peak Factor (Spectral Purity)
    const peakFactor = avg === 0 ? 0 : peak / avg;
    if ((config.useMinSpectralPurity ?? true) && peakFactor < config.minSpectralPurity) return true;

    // 4. Max Peaks
    if (config.useMaxDoaPeaks ?? true) {
      let peaks = 0;
      let inPeak = false;
      b.doaArray.forEach(v => {
        if (v > 0.7) {
          if (!inPeak) { peaks++; inPeak = true; }
        } else { inPeak = false; }
      });
      if (peaks > config.maxDoaPeaks) return true;
    }

    // 5. Peak Purity
    if (config.useMinPeakPurity ?? true) {
      const peakIdx = b.doaArray.indexOf(peak);
      const masked = [...b.doaArray];
      for (let i = -15; i <= 15; i++) {
        const idx = (peakIdx + i + b.doaArray.length) % b.doaArray.length;
        masked[idx] = 0;
      }
      const secondPeak = Math.max(...masked);
      const purity = secondPeak === 0 ? 999 : peak / secondPeak;
      if (purity < (config.minPeakPurity || 1.2)) return true;
    }

    // 6. Beam Width
    if (config.useMaxBeamWidth ?? true) {
      const width = b.doaArray.filter(v => v >= peak * 0.5).length;
      if (width > (config.maxBeamWidth || 40)) return true;
    }

    // 7. DOA Variation
    if (config.useMinDoaStd ?? true) {
      const meanValue = avg;
      const variance = b.doaArray.reduce((acc, v) => acc + Math.pow(v - meanValue, 2), 0) / b.doaArray.length;
      const std = Math.sqrt(variance);
      if (std < config.minDoaStd) return true;
    }
  }
  return false;
};

interface ReferencePoint {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  frequency: number; // Hz
  enabled: boolean;
}

// --- Preset Name Input Component ---
const PresetNameInput: React.FC<{
  value: string,
  onSelect: (p: SelfLocPreset) => void,
  onChange: (val: string) => void,
  presets: SelfLocPreset[]
}> = ({ value, onSelect, onChange, presets }) => {
  const [show, setShow] = useState(false);
  const filtered = value.trim().length > 0
    ? presets.filter(p => p.name.toLowerCase().includes(value.toLowerCase()) && p.name.toLowerCase() !== value.toLowerCase())
    : presets;

  return (
    <div className="relative flex-1">
      <input
        type="text"
        value={value}
        onChange={e => onChange(e.target.value)}
        onFocus={() => setShow(true)}
        onBlur={() => setTimeout(() => setShow(false), 200)}
        className="bg-transparent border-none text-[10px] text-white font-bold p-0 focus:outline-none w-full cursor-pointer"
        placeholder="Name / Select Preset..."
      />
      {show && filtered.length > 0 && (
        <div className="absolute z-[2100] left-0 right-0 top-full mt-1 bg-gray-900 border border-white/10 rounded-lg shadow-2xl overflow-hidden max-h-40 overflow-y-auto no-scrollbar">
          {filtered.map((p, i) => (
            <button
              key={p.id || i}
              onMouseDown={() => onSelect(p)}
              className="w-full text-left px-3 py-2 text-[10px] text-gray-300 hover:bg-blue-500/20 hover:text-blue-300 transition-all border-b border-white/5 last:border-0 flex items-center justify-between"
            >
              <span className="font-bold text-white">{p.name}</span>
              <span className="text-[8px] opacity-60 font-mono text-cyan-400">{(p.frequency / 1e6).toFixed(2)}MHz</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

interface SelfLocalizationProps {
  stations: Station[];
  realtimeBearings: BearingData[];
  transmitters?: any[]; // Allow picking from found targets
  useEqualWeighting?: boolean;
  onSolved?: (result: TriangulationResult) => void;
  onPlotOnMap?: (lat: number, lon: number, label: string) => void;
  onOpenGlobalConfig?: (stationId: number) => void;
  onDataUpdate?: (data: { refs: ReferencePoint[], bearings: BearingData[], lastResult: TriangulationResult | null, sessionResults: TriangulationResult[], recordedBearings?: BearingData[], excludedTimestamps?: Set<number> }) => void;
  showToast?: (message: string, type?: any) => void;
}

const SelfLocalization: React.FC<SelfLocalizationProps> = ({ stations, realtimeBearings, transmitters = [], useEqualWeighting = false, onSolved, onPlotOnMap, onOpenGlobalConfig, onDataUpdate, showToast }) => {
  const { token } = useAuth();
  const [selectedStationId, setSelectedStationId] = useState<number | null>(null);
  const [isAutoSolving, setIsAutoSolving] = useState(true);
  const [lastResult, setLastResult] = useState<TriangulationResult | null>(null);
  const [isSolving, setIsSolving] = useState(false);
  const [showTargetPicker, setShowTargetPicker] = useState<string | null>(null); // ID of ref being picked
  const [bufferedBearings, setBufferedBearings] = useState<Record<string, BearingData>>({});
  const [bearingHistory, setBearingHistory] = useState<Record<string, BearingData[]>>({});
  const [showHistoryFor, setShowHistoryFor] = useState<string | null>(null);
  const [sessionResults, setSessionResults] = useState<TriangulationResult[]>([]);
  const [isRecording, setIsRecording] = useState(false);
  const [currentSessionId, setCurrentSessionId] = useState<number | null>(null);
  const [recordedBearings, setRecordedBearings] = useState<BearingData[]>([]);
  const [hasInitialized, setHasInitialized] = useState(false);
  const syncedTimestampsRef = React.useRef<Set<number>>(new Set());

  // Persistence State
  const [presets, setPresets] = useState<SelfLocPreset[]>([]);
  const [showPresetManager, setShowPresetManager] = useState(false);
  const [showSolveConfirmation, setShowSolveConfirmation] = useState(false);
  const [selectedRefsForSolve, setSelectedRefsForSolve] = useState<Set<string>>(new Set());

  const [noiseFilterEnabled, setNoiseFilterEnabled] = useState(false);
  const [globalNoiseConfig, setGlobalNoiseConfig] = useState<NoiseFilterConfig | null>(null);
  const [showNoiseModal, setShowNoiseModal] = useState(false);
  const [droppedCount, setDroppedCount] = useState(0);
  const [excludedTimestamps, setExcludedTimestamps] = useState<Set<number>>(new Set());
  const [tick, setTick] = useState(0); // 1s Heartbeat

  // Preset Edit State
  const [editingPresetId, setEditingPresetId] = useState<number | null>(null);
  const [editForm, setEditForm] = useState<Partial<SelfLocPreset>>({});

  // Initialize 3 reference points
  const [refs, setRefs] = useState<ReferencePoint[]>([
    { id: '1', name: 'Ref 1', latitude: 0, longitude: 0, frequency: 0, enabled: true },
    { id: '2', name: 'Ref 2', latitude: 0, longitude: 0, frequency: 0, enabled: true },
    { id: '3', name: 'Ref 3', latitude: 0, longitude: 0, frequency: 0, enabled: true },
  ]);

  // Heartbeat to force periodic "isLive" re-evaluation
  useEffect(() => {
    const interval = setInterval(() => {
      setTick(t => t + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  // Load presets on mount
  useEffect(() => {
    const fetchPresets = async () => {
      try {
        const res = await fetch(apiUrl('/api/self-localization/presets'), {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (res.ok) {
          const data = await res.json();
          setPresets(data);
        }
      } catch (e) { console.error('Failed to fetch presets:', e); }
    };
    if (token) fetchPresets();
  }, [token]);

  // Load global noise config
  useEffect(() => {
    const fetchNoiseConfig = async () => {
      try {
        const res = await fetch(apiUrl('/api/settings/noise'), {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (res.ok) {
          const data = await res.json();
          setGlobalNoiseConfig(data);
        }
      } catch (e) { console.error('Failed to fetch noise config:', e); }
    };
    if (token) fetchNoiseConfig();
  }, [token]);

  const onSaveNoiseConfig = async (newConfig: NoiseFilterConfig) => {
    try {
      const res = await fetch(apiUrl('/api/settings/noise'), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify(newConfig)
      });
      if (res.ok) {
        setGlobalNoiseConfig(newConfig);
        if (showToast) showToast('Signal Quality Guard updated', 'success');
      }
    } catch (e) {
      console.error('Failed to update noise config:', e);
      if (showToast) showToast('Failed to save noise settings', 'error');
    }
  };

  // Auto-populate initial 3 reference points from stored presets (or transmitters as fallback)
  useEffect(() => {
    if (!hasInitialized) {
      if (presets && presets.length > 0) {
        setRefs(prev => {
          const next = [...prev];
          presets.slice(0, 3).forEach((p, idx) => {
            if (next[idx]) {
              next[idx] = {
                ...next[idx],
                name: p.name,
                latitude: p.latitude,
                longitude: p.longitude,
                frequency: p.frequency,
                enabled: true
              };
            }
          });
          return next;
        });
        setHasInitialized(true);
      } else if (transmitters && transmitters.length >= 2) {
        setRefs(prev => {
          const next = [...prev];
          if (next.length >= 1) {
            next[0] = {
              ...next[0],
              name: `Target ${transmitters[0].frequencyMHz}`,
              latitude: transmitters[0].estimatedLocation.latitude,
              longitude: transmitters[0].estimatedLocation.longitude,
              frequency: transmitters[0].frequency,
              enabled: true
            };
          }
          if (next.length >= 2) {
            next[1] = {
              ...next[1],
              name: `Target ${transmitters[1].frequencyMHz}`,
              latitude: transmitters[1].estimatedLocation.latitude,
              longitude: transmitters[1].estimatedLocation.longitude,
              frequency: transmitters[1].frequency,
              enabled: true
            };
          }
          return next;
        });
        setHasInitialized(true);
      }
    }
  }, [presets, transmitters, hasInitialized]);

  // Set default station
  useEffect(() => {
    if (stations.length > 0 && selectedStationId === null) {
      setSelectedStationId(stations[0].station_id);
    }
  }, [stations, selectedStationId]);

  const updateRef = (id: string, updates: Partial<ReferencePoint>) => {
    setRefs(prev => prev.map(r => r.id === id ? { ...r, ...updates } : r));
    setHasInitialized(true); // Don't preset anymore if user starts manual editing
  };

  const addRef = () => {
    const newId = (Math.max(...refs.map(r => parseInt(r.id)), 0) + 1).toString();
    setRefs(prev => [...prev, { id: newId, name: `Ref ${newId}`, latitude: 0, longitude: 0, frequency: 0, enabled: true }]);
    setHasInitialized(true);
  };

  const removeRef = (id: string) => {
    if (refs.length <= 2) return; // Maintain minimum 2 for triangulation
    setRefs(prev => prev.filter(r => r.id !== id));
    setBufferedBearings(prev => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  // Automated Logging: Monitor incoming bearings and buffer them
  useEffect(() => {
    if (selectedStationId === null) return;

    // 1. Process all incoming bearings in a single pass
    const newBufferedUpdates: Record<string, BearingData> = {};
    const newHistoryUpdates: Record<string, BearingData[]> = {};
    const newlyRecorded: BearingData[] = [];

    let bufferedChanged = false;
    let historyChanged = false;

    refs.forEach(ref => {
      if (ref.frequency === 0) return;

      // Find latest bearings for this frequency in the current socket batch
      const matches = realtimeBearings.filter(b =>
        b.station_id === selectedStationId &&
        Math.abs(b.frequency - ref.frequency) < 1000
      );

      if (matches.length > 0) {
        // Latest snapshot for this Ref
        const latest = [...matches].sort((a, b) => b.timestamp - a.timestamp)[0];
        newBufferedUpdates[ref.id] = latest;
        bufferedChanged = true;

        // History accumulation keyed by ref.id to prevent collisions on shared frequencies
        const currentRefHistory = bearingHistory[ref.id] || [];
        const uniqueNewItems = matches.filter(m => !currentRefHistory.some(h => h.timestamp === m.timestamp));
        if (uniqueNewItems.length > 0) {
          newHistoryUpdates[ref.id] = [...uniqueNewItems, ...currentRefHistory]
            .sort((a, b) => b.timestamp - a.timestamp)
            .slice(0, 50);
          historyChanged = true;
          
          if (isRecording) {
             newlyRecorded.push(...uniqueNewItems);
          }
        }
      }
    });

    // 2. Batch State Updates
    if (bufferedChanged) {
      setBufferedBearings(prev => ({ ...prev, ...newBufferedUpdates }));
    }
    if (historyChanged) {
      setBearingHistory(prev => ({ ...prev, ...newHistoryUpdates }));
    }
    if (newlyRecorded.length > 0) {
      setRecordedBearings(prev => {
        const consolidated = [...newlyRecorded, ...prev];
        // Deduplicate and prune
        const unique = consolidated.filter((v, i, a) => a.findIndex(t => t.timestamp === v.timestamp) === i);
        return unique.sort((a, b) => b.timestamp - a.timestamp).slice(0, 500);
      });
    }
  }, [realtimeBearings, selectedStationId, refs]); // refs included to catch frequency changes

  const startRecordingSession = async () => {
    if (!selectedStationId) return;
    try {
      const res = await fetch(apiUrl('/api/self-localization/sessions'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          stationId: selectedStationId,
          name: `Session ${new Date().toLocaleString()}`
        })
      });
      if (res.ok) {
        const data = await res.json();
        syncedTimestampsRef.current.clear();
        setCurrentSessionId(data.id);
        setIsRecording(true);
        setRecordedBearings([]);
        if (showToast) showToast('Recording started', 'success');
      }
    } catch (e) {
      console.error('Failed to start session:', e);
      if (showToast) showToast('Failed to start recording session', 'error');
    }
  };

  const syncMeasurements = async () => {
    if (!currentSessionId || recordedBearings.length === 0) return;
    const unsynced = recordedBearings.filter(b => !syncedTimestampsRef.current.has(b.timestamp));
    if (unsynced.length === 0) return;

    try {
      const res = await fetch(apiUrl(`/api/self-localization/sessions/${currentSessionId}/measurements`), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          measurements: unsynced.map(b => {
            const ref = refs.find(r => Math.abs(r.frequency - b.frequency) < 1000);
            return {
              timestamp: b.timestamp,
              bearing: getCalibratedBearing(b),
              confidence: b.confidence,
              power: b.power,
              frequency: b.frequency,
              ref_lat: ref?.latitude,
              ref_lon: ref?.longitude,
              ref_name: ref?.name
            };
          })
        })
      });
      if (res.ok) {
        unsynced.forEach(b => syncedTimestampsRef.current.add(b.timestamp));
      }
    } catch (e) {
      console.error('Failed to sync measurements:', e);
    }
  };

  const pauseRecording = async () => {
    setIsRecording(false);
    await syncMeasurements();
    if (showToast) showToast('Recording paused', 'info');
  };

  const finalizeRecordingSession = async (shouldReset: boolean = false) => {
    if (!currentSessionId) return;
    try {
      // 1. Final sync
      await syncMeasurements();

      // 2. Stop session in DB
      await fetch(apiUrl(`/api/self-localization/sessions/${currentSessionId}/stop`), {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` }
      });

      setIsRecording(false);
      setCurrentSessionId(null);
      if (shouldReset) {
        setRecordedBearings([]);
        setSessionResults([]);
      }
      if (showToast) showToast('Recording session finalized', 'success');
    } catch (e) {
      console.error('Failed to finalize session:', e);
      if (showToast) showToast('Failed to finalize session', 'error');
    }
  };

  // Deprecated: Internal stop for logic consistency
  const stopRecordingSession = finalizeRecordingSession;

  const saveAsPreset = async (ref: ReferencePoint) => {
    try {
      const res = await fetch(apiUrl('/api/self-localization/presets'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          name: ref.name,
          latitude: ref.latitude,
          longitude: ref.longitude,
          frequency: ref.frequency
        })
      });
      if (res.ok) {
        const data = await res.json();
        setPresets(prev => [...prev, { ...ref, id: data.id, created_at: Date.now() }]);
        if (showToast) showToast(`Preset '${ref.name}' saved`, 'success');
      }
    } catch (e) { console.error('Failed to save preset:', e); }
  };

  const deletePreset = async (id: number) => {
    try {
      const res = await fetch(apiUrl(`/api/self-localization/presets/${id}`), {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (res.ok) {
        setPresets(prev => prev.filter(p => p.id !== id));
      }
    } catch (e) { console.error('Failed to delete preset:', e); }
  };

  const handleUpdatePreset = async (id: number) => {
    try {
      const res = await fetch(apiUrl(`/api/self-localization/presets/${id}`), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify(editForm)
      });
      if (res.ok) {
        setPresets(prev => prev.map(p => p.id === id ? { ...p, ...editForm } : p));
        setEditingPresetId(null);
        if (showToast) showToast('Preset updated successfully', 'success');
      }
    } catch (e) {
      console.error('Failed to update preset:', e);
      if (showToast) showToast('Failed to update preset', 'error');
    }
  };

  const resetBuffer = () => {
    syncedTimestampsRef.current.clear();
    setExcludedTimestamps(new Set());
    setDroppedCount(0);
    if (currentSessionId) {
      finalizeRecordingSession(true);
    } else {
      setBufferedBearings({});
      setBearingHistory({});
      setSessionResults([]);
      setRecordedBearings([]);
      setIsRecording(false);
      setCurrentSessionId(null);
      setLastResult(null);
    }
  };

  // Get best bearings for each ref (priority: Live if current, else Buffered)
  const currentBearings = useMemo(() => {
    if (selectedStationId === null) return [];

    const now = Date.now();
    return refs.map(ref => {
      const buffered = bufferedBearings[ref.id];
      const isLive = buffered && (now - buffered.timestamp < 10000); // Consider "Live" if seen in last 10s

      // QUALITY GUARD CHECK: Check if this sample is considered noise
      const isNoise = buffered && noiseFilterEnabled && isSignalQualityNoise(buffered, globalNoiseConfig);

      return {
        ref,
        bearing: buffered || null,
        isLive,
        hasData: !!buffered,
        isNoise: !!isNoise
      };
    });
  }, [bufferedBearings, selectedStationId, refs, noiseFilterEnabled, globalNoiseConfig, tick]);

  // All bearings seen in the last 10s
  const liveBearings = useMemo(() =>
    currentBearings
      .filter(cb => cb.bearing !== null && cb.isLive)
      .map(cb => ({
        ...cb.bearing!,
        is_noise: cb.isNoise,
        refId: cb.ref.id // Pin this bearing to its specific reference
      })),
    [currentBearings]);

  // Only clean bearings for solver status/triangulation
  const activeBearings = useMemo(() =>
    liveBearings.filter(b => !b.is_noise),
    [liveBearings]);

  // Notify parent of data updates
  useEffect(() => {
    if (onDataUpdate) {
      onDataUpdate({
        refs,
        bearings: liveBearings, // Send ALL live bearings (including noise-flagged ones)
        lastResult,
        sessionResults,
        recordedBearings,
        excludedTimestamps
      });
    }
  }, [refs, liveBearings, lastResult, sessionResults, recordedBearings, excludedTimestamps, onDataUpdate]);

  const solve = React.useCallback(async (saveToHistory: boolean = false, filteredRefIds?: Set<string>) => {
    // Only use refs that are enabled AND optionally filtered by user selection
    const enabledRefs = refs.filter(r => r.enabled && (!filteredRefIds || filteredRefIds.has(r.id)));
    const validData = currentBearings.filter(cb => cb.bearing !== null && cb.ref.enabled && (!filteredRefIds || filteredRefIds.has(cb.ref.id)));

    if (validData.length < 2) return;
    setIsSolving(true);

    try {
      // 1. Data Selection
      let inputData: { ref: ReferencePoint, bearing: BearingData }[] = [];

      if (recordedBearings.length > 0) {
        // Use all recorded bearings mapped to their corresponding enabled refs
        recordedBearings.forEach(b => {
          enabledRefs.forEach(match => {
            if (Math.abs(match.frequency - b.frequency) < 1000) {
              inputData.push({ ref: match, bearing: b });
            }
          });
        });
      } else {
        // Fallback to latest snapshot
        inputData = validData.map(d => ({ ref: d.ref, bearing: d.bearing! }));
      }

      // --- DATA FILTERING LAYERS ---
      let filteredData = [...inputData];
      const newExcludedTimestamps = new Set<number>();
      let layer1Dropped = 0;
      let layer2Dropped = 0;

      // Layer 1: Robust Weighted Circular Medoid + Adaptive Circular MAD Outlier Detection
      // Locks onto the densest high-confidence mode (50% breakdown point) even under heavy multipath.
      const byRef = new Map<string, typeof inputData>();
      for (const item of filteredData) {
        if (!byRef.has(item.ref.id)) byRef.set(item.ref.id, []);
        byRef.get(item.ref.id)!.push(item);
      }

      const outlierCleaned: typeof inputData = [];
      for (const [, items] of byRef.entries()) {
        if (items.length < 3) {
          outlierCleaned.push(...items);
          continue;
        }

        const angles = items.map(it => getCalibratedBearing(it.bearing));
        const weights = items.map(it => Math.max(0.1, Math.sqrt(Math.max(0.05, it.bearing.confidence || 1))));

        // Find weighted circular medoid using truncated L1 loss (30° cap)
        let bestIdx = 0;
        let bestScore = Infinity;
        for (let i = 0; i < items.length; i++) {
          let score = 0;
          for (let j = 0; j < items.length; j++) {
            if (i === j) continue;
            score += weights[j] * Math.min(angularDifference(angles[i], angles[j]), 30.0);
          }
          if (score < bestScore) {
            bestScore = score;
            bestIdx = i;
          }
        }
        const medoid = angles[bestIdx];

        // Adaptive circular MAD cutoff in [8°, 15°]
        const diffs = angles.map(a => angularDifference(a, medoid));
        const sortedDiffs = [...diffs].sort((a, b) => a - b);
        const mad = sortedDiffs[Math.floor(sortedDiffs.length / 2)];
        const robustSigma = Math.max(3.0, 1.4826 * mad);
        const cutoff = Math.min(15.0, Math.max(8.0, 2.5 * robustSigma));

        for (let i = 0; i < items.length; i++) {
          if (diffs[i] <= cutoff) {
            outlierCleaned.push(items[i]);
          } else {
            console.log(`[SelfLoc] EXCLUDED OUTLIER: ${angles[i].toFixed(1)}° from ${items[i].ref.name} (Medoid: ${medoid.toFixed(1)}°, Diff: ${diffs[i].toFixed(1)}° > ${cutoff.toFixed(1)}°)`);
            newExcludedTimestamps.add(items[i].bearing.timestamp);
            layer1Dropped++;
          }
        }
      }
      filteredData = outlierCleaned;

      // Layer 2: Optional Signal Quality Guard (Mirroring Global Noise Shield)
      // TRIGGERS ONLY if the "Noise Filter" toggle is active
      if (noiseFilterEnabled) {
        filteredData = filteredData.filter(item => {
          const isNoise = isSignalQualityNoise(item.bearing, globalNoiseConfig);
          if (isNoise) {
            console.log(`[SelfLoc] QUALITY GUARD REJECTED bearing from ${item.ref.name} (Confidence: ${item.bearing.confidence.toFixed(1)}, Power: ${item.bearing.power.toFixed(0)}dB)`);
            newExcludedTimestamps.add(item.bearing.timestamp);
            layer2Dropped++;
          }
          return !isNoise;
        });
      }

      setExcludedTimestamps(newExcludedTimestamps);
      setDroppedCount(layer1Dropped + layer2Dropped);

      inputData = filteredData;

      // Aggregate cleaned samples into 1 circular-mean representative bearing per unique ref
      // so TriangulationEngine's per-station outlier rejection evaluates each ref cleanly.
      const cleanedByRef = new Map<string, typeof inputData>();
      for (const item of inputData) {
        if (!cleanedByRef.has(item.ref.id)) cleanedByRef.set(item.ref.id, []);
        cleanedByRef.get(item.ref.id)!.push(item);
      }

      const uniqueRefs = Array.from(cleanedByRef.keys())
        .map(id => refs.find(r => r.id === id)!)
        .filter(Boolean);

      if (uniqueRefs.length < 2) {
        const reason = noiseFilterEnabled ? "Not enough high-quality data to solve" : "Not enough consistent data to solve";
        if (showToast) showToast(reason, "warning");
        return;
      }

      // 2. Create Virtual Stations (1 per unique enabled ref)
      const virtualStations: Station[] = uniqueRefs.map((ref, idx) => ({
        station_id: 1000 + idx, // Virtual IDs
        name: ref.name || `Ref ${idx + 1}`,
        latitude: ref.latitude,
        longitude: ref.longitude,
        active: true,
        freq: ref.frequency,
        antenna_type: 'UCA',
        group_id: 1,
        heading: 0,
        apikey: 'virtual'
      }));

      // 3. Invert Calibrated Consensus Bearings (zero out heading/calibration so backend doesn't double-apply)
      const invertedBearings: BearingData[] = uniqueRefs.map((ref, idx) => {
        const samples = cleanedByRef.get(ref.id)!;
        const consensusCalibrated = calculateCircularMean(samples.map(s => getCalibratedBearing(s.bearing)));
        const avgConfidence = samples.reduce((sum, s) => sum + (s.bearing.confidence || 0), 0) / samples.length;
        const latestSample = [...samples].sort((a, b) => b.bearing.timestamp - a.bearing.timestamp)[0].bearing;

        return {
          ...latestSample,
          station_id: 1000 + idx,
          station_name: ref.name,
          latitude: ref.latitude,
          longitude: ref.longitude,
          confidence: avgConfidence,
          heading: 0,
          calibration_offset_deg: 0,
          radioBearing: (consensusCalibrated + 180) % 360
        };
      });

      const endpoint = saveToHistory ? '/api/self-localization/log-group' : '/api/triangulate';
      const finalRemark = saveToHistory ? `Recording Solve (${inputData.length} bearings): ${uniqueRefs.map(r => r.name).join(', ')}` : undefined;

      // 4. Call standard triangulation with inverted data
      const res = await fetch(apiUrl(endpoint), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          bearings: invertedBearings,
          stations: virtualStations,
          remark: finalRemark,
          useEqualWeighting,
          gridRadiusKm: 2.0
        })
      });

      if (res.ok) {
        const data = await res.json();
        const result = saveToHistory ? data.result : data;

        if (result) {
          setLastResult(result);

          // If we are solve-logging, also save to persistent S-Loc log
          if (saveToHistory && currentSessionId) {
            await fetch(apiUrl('/api/self-localization/logs'), {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`
              },
              body: JSON.stringify({
                session_id: currentSessionId,
                timestamp: Date.now(),
                latitude: result.estimatedLocation.latitude,
                longitude: result.estimatedLocation.longitude,
                confidence: result.confidence,
                error_radius: result.errorRadius,
                remark: finalRemark || 'Manual Solve/Log',
                participating_refs: JSON.stringify(uniqueRefs.map(r => r.name)),
                gdop: result.qualityMetrics?.gdop,
                cross_angle: result.qualityMetrics?.crossAngle,
                residual_error: result.qualityMetrics?.residualError
              })
            });

            // Auto stop session if solving and logging
            await stopRecordingSession();
          }

          if (onSolved) onSolved(result);
          if (saveToHistory) {
            setSessionResults(prev => [...prev, result]);
          }
        }
      } else if (res.status === 422) {
        const errorData = await res.json();
        const msg = errorData.error || 'Could not compute a valid location from the provided group';
        if (showToast) showToast(msg, 'error');
        console.error('Triangulation failed (422):', msg);
      } else {
        if (showToast) showToast(`Server returned error ${res.status}`, 'error');
      }
    } catch (e) {
      console.error('Self-localization failed:', e);
      if (showToast) showToast("Network error during triangulation", "error");
    } finally {
      setIsSolving(false);
    }
  }, [refs, currentBearings, recordedBearings, noiseFilterEnabled, globalNoiseConfig, useEqualWeighting, currentSessionId, token, onSolved, showToast]);

  // Auto-solve every few seconds if enabled (only if we have enough bearings)
  useEffect(() => {
    if (!isAutoSolving || activeBearings.length < 2) return;
    const interval = setInterval(() => solve(false), 3000);
    return () => clearInterval(interval);
  }, [isAutoSolving, activeBearings.length, solve]);

  const inputClass = "w-full bg-gray-900/50 border border-white/10 rounded-lg px-3 py-1.5 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-blue-500/50 transition-all";
  const labelClass = "text-[9px] font-black text-gray-500 uppercase tracking-widest mb-1 block";

  return (
    <div className="flex flex-col h-full bg-gray-950 overflow-hidden">
      {/* Mini Header for Sidebar */}
      <div className="p-3 border-b border-white/5 bg-gray-900/40">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <Crosshair className="w-4 h-4 text-blue-400" />
            <span className="text-[10px] font-black text-white uppercase tracking-widest">Self-Localization</span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => {
                // Clicking icon opens modal, but we must also have a way to toggle filtering
                // Maybe the modal itself has the "Enable" toggle? Yes, it does.
                setShowNoiseModal(true);
              }}
              className={`p-1.5 rounded-lg transition-all ${noiseFilterEnabled ? 'bg-blue-500/20 text-blue-400 border border-blue-500/30' : 'bg-white/5 text-gray-400 border border-white/10'
                }`}
              title={noiseFilterEnabled ? 'Signal Quality Guard ACTIVE (Configure...)' : 'Signal Quality Guard OFF (Configure...)'}
            >
              <ShieldCheck className={`w-3.5 h-3.5 ${noiseFilterEnabled ? 'opacity-100' : 'opacity-40'}`} />
            </button>
            <span
              className={`px-2 py-1 rounded-lg text-[9px] font-black uppercase tracking-wider transition-all border ${useEqualWeighting ? 'bg-amber-500/20 text-amber-300 border-amber-500/40' : 'bg-white/5 text-gray-400 border-white/10'}`}
              title={useEqualWeighting ? 'Global Weighting: Equal (All stations equal weight)' : 'Global Weighting: Option B (Compressed confidence)'}
            >
              {useEqualWeighting ? 'Equal Wt' : 'Conf Wt'}
            </span>
            <button
              onClick={() => setIsAutoSolving(!isAutoSolving)}
              className={`p-1.5 rounded-lg transition-all ${isAutoSolving ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30' : 'bg-white/5 text-gray-400 border border-white/10'
                }`}
              title={isAutoSolving ? 'Live Solver Active' : 'Manual Mode'}
            >
              <Activity className={`w-3.5 h-3.5 ${isAutoSolving ? 'animate-pulse' : ''}`} />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="flex flex-col">
            <span className={labelClass}>Source Station</span>
            <div className="flex items-center gap-1">
              <select
                value={selectedStationId || ''}
                onChange={e => {
                  setSelectedStationId(Number(e.target.value));
                  resetBuffer();
                }}
                className="flex-1 bg-gray-800 border border-white/10 text-white text-[9px] rounded px-2 py-1 outline-none"
              >
                {stations.map(s => <option key={s.station_id} value={s.station_id}>{s.name}</option>)}
              </select>
              {selectedStationId && onOpenGlobalConfig && (
                <button
                  onClick={() => onOpenGlobalConfig(selectedStationId)}
                  className="p-1 bg-white/5 hover:bg-cyan-500/20 border border-white/10 hover:border-cyan-500/30 rounded text-cyan-400 transition-all"
                  title="Tune/Configure Selected Station"
                >
                  <Settings size={12} />
                </button>
              )}
            </div>
          </div>
          <div className="flex items-end justify-end pb-0.5">
            <button
              onClick={resetBuffer}
              className="px-2 py-1 text-[9px] font-bold text-gray-400 hover:text-red-400 border border-white/5 hover:border-red-500/20 rounded transition-all flex items-center gap-1.5"
            >
              <RefreshCw className="w-3 h-3" />
              Reset
            </button>
          </div>
        </div>
      </div>

      <div className="flex-1 p-3 space-y-4 overflow-y-auto no-scrollbar pb-20">
        {/* Status indicator */}
        <div className={`flex items-center gap-2 p-2 rounded-lg border text-[9px] font-black uppercase tracking-widest ${activeBearings.length >= 2 ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400' : 'bg-orange-500/10 border-orange-500/20 text-orange-400'}`}>
          <div className={`w-1.5 h-1.5 rounded-full ${activeBearings.length >= 2 ? 'bg-emerald-500 animate-pulse' : 'bg-orange-500'}`} />
          {activeBearings.length >= 2 ? 'Ready to Solve' : `Awaiting Data (${activeBearings.length}/2)`}
        </div>

        {/* Reference Points */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Target className="w-3.5 h-3.5 text-emerald-400" />
              <h3 className="text-[10px] font-black text-white uppercase tracking-widest">References</h3>
            </div>
            <div className="flex items-center gap-3">
              <button
                onClick={() => setShowPresetManager(true)}
                className="text-[9px] font-bold text-blue-400 hover:text-white transition-colors flex items-center gap-1"
              >
                <History className="w-3 h-3" />
                Presets
              </button>
              <button
                onClick={addRef}
                className="text-[9px] font-bold text-emerald-400 hover:text-white transition-colors"
              >
                + Add Point
              </button>
            </div>
          </div>

          {refs.map((ref) => {
            const status = currentBearings.find(cb => cb.ref.id === ref.id);
            const history = bearingHistory[ref.id] || [];
            const isHistoryOpen = showHistoryFor === ref.id;

            const isNoise = status?.isNoise;
            const cardBg = isNoise 
              ? 'bg-red-500/5 border-red-500/20 shadow-inner' 
              : status?.isLive 
                ? 'bg-emerald-500/5 border-emerald-500/20' 
                : 'bg-white/5 border-white/5';

            return (
              <div key={ref.id} className={`p-3 rounded-xl border transition-all ${cardBg}`}>
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-1.5 flex-1 mr-2">
                    {isNoise && (
                       <div className="absolute top-2 right-2 flex items-center gap-1 bg-red-500/20 text-red-500 px-1.5 py-0.5 rounded text-[7px] font-black uppercase tracking-tighter border border-red-500/30 animate-pulse">
                         <AlertCircle size={8} />
                         Noisy Signal
                       </div>
                    )}
                    <input
                      type="checkbox"
                      checked={ref.enabled}
                      onChange={e => updateRef(ref.id, { enabled: e.target.checked })}
                      className="w-3 h-3 rounded border-white/10 bg-black/40 text-blue-500 focus:ring-0 focus:ring-offset-0 transition-all cursor-pointer mr-1"
                    />
                    <PresetNameInput
                      value={ref.name}
                      presets={presets}
                      onChange={val => updateRef(ref.id, { name: val })}
                      onSelect={p => updateRef(ref.id, {
                        name: p.name,
                        latitude: p.latitude,
                        longitude: p.longitude,
                        frequency: p.frequency,
                        enabled: true
                      })}
                    />
                  </div>
                  <div className="flex items-center gap-1">
                    <button onClick={() => saveAsPreset(ref)} className="text-gray-500 hover:text-emerald-400 p-1" title="Save as Preset">
                      <Save className="w-3 h-3" />
                    </button>
                    <button onClick={() => setShowTargetPicker(ref.id)} className="text-[8px] font-bold text-blue-400 uppercase p-1">Pick</button>
                    {refs.length > 2 && (
                      <button onClick={() => removeRef(ref.id)} className="text-[8px] font-bold text-red-400 uppercase p-1">Kill</button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className={labelClass}>Freq (MHz)</label>
                    <input
                      type="number"
                      step="0.001"
                      value={ref.frequency ? (ref.frequency / 1e6).toFixed(3) : ''}
                      onChange={e => updateRef(ref.id, { frequency: Math.round(parseFloat(e.target.value) * 1e6) || 0 })}
                      className={inputClass}
                      placeholder="0.000"
                    />
                  </div>
                  <div>
                    <label className={labelClass}>LOB</label>
                    <div
                      onClick={() => setShowHistoryFor(isHistoryOpen ? null : ref.id)}
                      className={`px-2 py-1.5 text-[10px] font-mono rounded-lg border cursor-pointer hover:scale-[1.02] transition-all flex items-center justify-between ${
                        isNoise ? 'bg-red-500/20 border-red-500/30 text-red-400' :
                        status?.hasData ? 'bg-blue-500/20 border-blue-500/30 text-blue-400' : 'bg-black/20 border-white/5 text-gray-600'
                      }`}
                    >
                      <span>{status?.hasData ? `${status.bearing?.radioBearing.toFixed(1)}°` : 'Wait'}</span>
                      {history.length > 0 && <Activity className="w-2.5 h-2.5 opacity-50" />}
                    </div>
                  </div>
                  <div>
                    <label className={labelClass}>Lat</label>
                    <input
                      type="number"
                      step="0.000001"
                      value={ref.latitude || ''}
                      onChange={e => updateRef(ref.id, { latitude: parseFloat(e.target.value) || 0 })}
                      className={inputClass}
                      placeholder="0.000000"
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Lon</label>
                    <input
                      type="number"
                      step="0.000001"
                      value={ref.longitude || ''}
                      onChange={e => updateRef(ref.id, { longitude: parseFloat(e.target.value) || 0 })}
                      className={inputClass}
                      placeholder="0.000000"
                    />
                  </div>
                </div>

                {isHistoryOpen && history.length > 0 && (
                  <div className="mt-3 pt-3 border-t border-white/5 space-y-1 max-h-32 overflow-y-auto no-scrollbar animate-in slide-in-from-top-2 duration-300">
                    <div className="flex items-center justify-between text-[8px] font-black text-gray-500 uppercase tracking-widest px-1 mb-1">
                      <span>Recent Bearings</span>
                      <span>{history.length} caps</span>
                    </div>
                    {history.map((h, hi) => {
                      const isExcluded = excludedTimestamps.has(h.timestamp);
                      return (
                        <div key={hi} className={`flex items-center justify-between px-2 py-1 bg-white/5 rounded text-[9px] font-mono ${isExcluded ? 'border border-orange-500/30' : ''}`}>
                          <span className={isExcluded ? 'text-orange-500 line-through opacity-50' : 'text-blue-400'}>{h.radioBearing.toFixed(1)}°</span>
                          <span className="text-gray-500 text-[8px]">{new Date(h.timestamp).toLocaleTimeString([], { hour12: false, minute: '2-digit', second: '2-digit' })}</span>
                          <span className={isExcluded ? 'text-red-400 font-bold' : (h.power > -50 ? 'text-emerald-400' : 'text-orange-400')}>
                            {isExcluded ? 'OUTLIER' : `${h.power.toFixed(0)}dB`}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Results Summary */}
        {lastResult && (
          <div className="space-y-3 pt-2 border-t border-white/5">
            <div className="flex items-center gap-2">
              <Layers className="w-3.5 h-3.5 text-blue-400" />
              <h3 className="text-[10px] font-black text-white uppercase tracking-widest">Result</h3>
            </div>

            <div className="bg-blue-500/10 border border-blue-500/20 p-3 rounded-xl">
              <div className="grid grid-cols-2 gap-2 mb-3">
                <div className="text-center">
                  <span className={labelClass}>Lat</span>
                  <div className="text-xs font-black text-white font-mono">{lastResult.estimatedLocation.latitude.toFixed(6)}</div>
                </div>
                <div className="text-center">
                  <span className={labelClass}>Lon</span>
                  <div className="text-xs font-black text-white font-mono">{lastResult.estimatedLocation.longitude.toFixed(6)}</div>
                </div>
              </div>

              <div className="flex items-center justify-between text-[8px] font-bold text-gray-500 uppercase mt-2 pt-2 border-t border-white/5">
                <span>Dropped Data</span>
                <span className={droppedCount > 0 ? 'text-orange-400 block' : 'text-gray-600'}>
                  {droppedCount} Bearings Excluded
                </span>
              </div>

              <div className="flex items-center justify-between text-[8px] font-bold text-gray-500 uppercase mt-1">
                <span>Confidence</span>
                <span className="text-emerald-400">{lastResult.confidence.toFixed(1)}%</span>
              </div>
              <div className="w-full bg-white/5 h-1 rounded-full mt-1">
                <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${lastResult.confidence}%` }} />
              </div>
            </div>

            <button
              onClick={() => onPlotOnMap && onPlotOnMap(lastResult.estimatedLocation.latitude, lastResult.estimatedLocation.longitude, `Self-Pos`)}
              className="w-full bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 text-[9px] font-black uppercase tracking-widest py-2 rounded-lg border border-emerald-500/30 transition-all flex items-center justify-center gap-2"
            >
              <MapPin className="w-3 h-3" />
              Save to Map
            </button>
          </div>
        )}

        <div className="flex gap-2">
          <button
            onClick={() => {
              if (!currentSessionId) startRecordingSession();
              else if (isRecording) pauseRecording();
              else setIsRecording(true);
            }}
            className={`flex-1 flex items-center justify-center gap-2 py-3 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all shadow-lg ${
              isRecording
                ? 'bg-amber-500 hover:bg-amber-600 text-white shadow-amber-500/20'
                : currentSessionId 
                  ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-500/20'
                  : 'bg-blue-600 hover:bg-blue-500 text-white shadow-blue-500/20'
            }`}
          >
            {isRecording ? <Pause className="w-3.5 h-3.5" /> : currentSessionId ? <Play className="w-3.5 h-3.5" /> : <Activity className="w-3.5 h-3.5" />}
            {isRecording ? 'Pause Recording' : currentSessionId ? 'Resume Recording' : 'Start Recording'}
            {recordedBearings.length > 0 && (
              <span className="ml-1 bg-black/20 px-1.5 py-0.5 rounded text-[8px]">{recordedBearings.length}</span>
            )}
          </button>

          <button
            onClick={() => {
              // Pre-select all enabled refs that have buffered data
              const dataRefIds = currentBearings.filter(cb => cb.hasData && cb.ref.enabled).map(cb => cb.ref.id);
              setSelectedRefsForSolve(new Set(dataRefIds));
              setShowSolveConfirmation(true);
            }}
            disabled={(activeBearings.length < 2 && recordedBearings.length < 2) || isSolving}
            className="flex-1 bg-blue-600 hover:bg-blue-500 text-white text-[10px] font-black uppercase tracking-widest py-3 rounded-xl transition-all disabled:opacity-50 flex items-center justify-center gap-2 shadow-lg shadow-blue-600/20"
          >
            {isSolving ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Layers className="w-3.5 h-3.5" />}
            {isRecording ? 'Stop & Solve' : 'Calculate & Log'}
          </button>
        </div>
      </div>

      {/* Target Picker Modal */}
      {showTargetPicker && (
        <div className="fixed inset-0 z-[2000] flex items-center justify-center p-6 bg-black/80 backdrop-blur-sm animate-in fade-in duration-300">
          <div className="bg-gray-900 border border-white/10 rounded-2xl w-full max-w-md overflow-hidden flex flex-col shadow-2xl">
            <div className="p-4 border-b border-white/5 flex items-center justify-between bg-white/5">
              <h3 className="text-xs font-black text-white uppercase tracking-widest">Select Known Target</h3>
              <button onClick={() => setShowTargetPicker(null)} className="text-gray-500 hover:text-white transition-colors">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 max-h-[250px] overflow-y-auto space-y-2 no-scrollbar">
              {transmitters.length === 0 ? (
                <div className="text-center py-12 opacity-50">
                  <Target className="w-8 h-8 mx-auto mb-2 text-gray-600" />
                  <div className="text-[10px] font-bold uppercase tracking-widest text-gray-500">No targets found in Database</div>
                  <div className="text-[9px] mt-1 italic">Scan spectrum or use Analytics/Batch to populate targets.</div>
                </div>
              ) : (
                transmitters.map((tx, i) => (
                  <button
                    key={i}
                    onClick={() => {
                      updateRef(showTargetPicker, {
                        name: `Target ${tx.frequencyMHz}`,
                        latitude: tx.estimatedLocation.latitude,
                        longitude: tx.estimatedLocation.longitude,
                        frequency: tx.frequency
                      });
                      setShowTargetPicker(null);
                    }}
                    className="w-full text-left p-3 rounded-xl bg-white/5 border border-white/5 hover:bg-blue-500/10 hover:border-blue-500/30 transition-all flex items-center justify-between group"
                  >
                    <div>
                      <div className="text-[11px] font-mono font-black text-white group-hover:text-blue-400">{tx.frequencyMHz} MHz</div>
                      <div className="text-[9px] text-gray-500 font-bold uppercase tracking-tighter">Loc: {tx.estimatedLocation.latitude.toFixed(4)}, {tx.estimatedLocation.longitude.toFixed(4)}</div>
                    </div>
                    <div className="text-[9px] font-black text-blue-500 opacity-0 group-hover:opacity-100 uppercase tracking-widest transition-opacity">Select</div>
                  </button>
                ))
              )}
            </div>
            <div className="p-4 border-t border-white/5 bg-black/20 flex justify-end">
              <button onClick={() => setShowTargetPicker(null)} className="px-4 py-1.5 rounded-lg text-[10px] font-black text-gray-400 uppercase tracking-widest hover:text-white transition-colors">Cancel</button>
            </div>
          </div>
        </div>
      )}

      {/* Preset Manager Modal */}
      {showPresetManager && (
        <div className="fixed inset-0 z-[2000] flex items-center justify-center p-6 bg-black/80 backdrop-blur-sm animate-in fade-in duration-300">
          <div className="bg-gray-900 border border-white/10 rounded-2xl w-full max-w-md overflow-hidden flex flex-col shadow-2xl">
            <div className="p-4 border-b border-white/5 flex items-center justify-between bg-white/5">
              <div className="flex items-center gap-2">
                <History className="w-4 h-4 text-blue-400" />
                <h3 className="text-xs font-black text-white uppercase tracking-widest">Saved Presets</h3>
              </div>
              <button onClick={() => setShowPresetManager(false)} className="text-gray-500 hover:text-white transition-colors">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 max-h-[300px] overflow-y-auto space-y-2 no-scrollbar">
              {presets.length === 0 ? (
                <div className="text-center py-12 opacity-50">
                  <Save className="w-8 h-8 mx-auto mb-2 text-gray-600" />
                  <div className="text-[10px] font-bold uppercase tracking-widest text-gray-500">No Presets Saved</div>
                  <div className="text-[9px] mt-1 italic">Save reference points to see them here.</div>
                </div>
              ) : (
                presets.map((preset, i) => (
                  <div key={i} className="group flex flex-col p-1 rounded-2xl border border-transparent hover:border-white/5 hover:bg-white/5 transition-all">
                    {editingPresetId === preset.id ? (
                      <div className="p-3 space-y-3">
                        <div className="grid grid-cols-2 gap-2">
                          <div className="col-span-2">
                            <label className={labelClass}>Name</label>
                            <input
                              type="text"
                              value={editForm.name || ''}
                              onChange={e => setEditForm(prev => ({ ...prev, name: e.target.value }))}
                              className={inputClass}
                            />
                          </div>
                          <div>
                            <label className={labelClass}>Freq (MHz)</label>
                            <input
                              type="number"
                              step="0.001"
                              value={editForm.frequency ? editForm.frequency / 1e6 : ''}
                              onChange={e => setEditForm(prev => ({ ...prev, frequency: Math.round(parseFloat(e.target.value) * 1e6) || 0 }))}
                              className={inputClass}
                            />
                          </div>
                          <div>
                            <label className={labelClass}>Lat</label>
                            <input
                              type="number"
                              step="0.000001"
                              value={editForm.latitude || ''}
                              onChange={e => setEditForm(prev => ({ ...prev, latitude: parseFloat(e.target.value) || 0 }))}
                              className={inputClass}
                            />
                          </div>
                          <div className="col-span-1">
                            <label className={labelClass}>Lon</label>
                            <input
                              type="number"
                              step="0.000001"
                              value={editForm.longitude || ''}
                              onChange={e => setEditForm(prev => ({ ...prev, longitude: parseFloat(e.target.value) || 0 }))}
                              className={inputClass}
                            />
                          </div>
                        </div>
                        <div className="flex gap-2">
                          <button
                            onClick={() => handleUpdatePreset(preset.id!)}
                            className="flex-1 py-1.5 bg-blue-600 hover:bg-blue-500 text-white text-[9px] font-black uppercase tracking-widest rounded-lg transition-all"
                          >
                            Save
                          </button>
                          <button
                            onClick={() => setEditingPresetId(null)}
                            className="flex-1 py-1.5 bg-white/5 hover:bg-white/10 text-gray-400 text-[9px] font-black uppercase tracking-widest rounded-lg transition-all"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => {
                            setRefs(prev => {
                              const next = [...prev];
                              const emptyIdx = next.findIndex(r => r.frequency === 0);
                              const idx = emptyIdx !== -1 ? emptyIdx : 0;
                              next[idx] = {
                                id: next[idx].id,
                                name: preset.name,
                                latitude: preset.latitude,
                                longitude: preset.longitude,
                                frequency: preset.frequency,
                                enabled: true
                              };
                              return next;
                            });
                            setShowPresetManager(false);
                          }}
                          className="flex-1 text-left p-3 rounded-xl bg-transparent transition-all flex items-center justify-between"
                        >
                          <div>
                            <div className="text-[11px] font-bold text-white group-hover:text-blue-400">{preset.name}</div>
                            <div className="text-[9px] text-gray-500 font-mono">{(preset.frequency / 1e6).toFixed(3)} MHz</div>
                          </div>
                          <ChevronRight className="w-3.5 h-3.5 text-gray-600 group-hover:text-blue-400" />
                        </button>
                        <div className="flex items-center pr-2 opacity-0 group-hover:opacity-100 transition-opacity">
                          <button
                            onClick={() => {
                              setEditingPresetId(preset.id!);
                              setEditForm({ ...preset });
                            }}
                            className="p-2 text-gray-500 hover:text-blue-400 transition-colors"
                            title="Edit Preset"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => deletePreset(preset.id!)}
                            className="p-2 text-gray-600 hover:text-red-500 transition-colors"
                            title="Delete Preset"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>

            <div className="p-4 border-t border-white/5 bg-black/20 flex justify-end">
              <button onClick={() => setShowPresetManager(false)} className="px-4 py-1.5 rounded-lg text-[10px] font-black text-gray-400 uppercase tracking-widest hover:text-white transition-colors">Close</button>
            </div>
          </div>
        </div>
      )}

      {/* Solve Confirmation Modal */}
      {showSolveConfirmation && (
        <div className="fixed inset-0 z-[2000] flex items-center justify-center p-6 bg-black/90 backdrop-blur-md animate-in fade-in duration-300">
          <div className="bg-gray-900 border border-white/10 rounded-3xl w-full max-w-md overflow-hidden flex flex-col shadow-2xl ring-1 ring-white/20">
            <div className="p-5 border-b border-white/5 flex items-center justify-between bg-white/5">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-blue-500/20 rounded-xl">
                  <Activity className="w-4 h-4 text-blue-400" />
                </div>
                <div>
                  <h3 className="text-[11px] font-black text-white uppercase tracking-widest">Verify Reference Data</h3>
                  <p className="text-[9px] text-gray-500 font-bold uppercase">Select points to include in final solve</p>
                </div>
              </div>
              <button onClick={() => setShowSolveConfirmation(false)} className="p-2 text-gray-500 hover:text-white transition-colors">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-3 no-scrollbar max-h-[450px]">
              {currentBearings.filter(cb => cb.hasData && cb.ref.enabled).length === 0 ? (
                <div className="text-center py-10 opacity-50">
                  <div className="text-[10px] font-bold uppercase text-gray-500 italic">No Valid Data Samples Found</div>
                </div>
              ) : (
                currentBearings.filter(cb => cb.hasData && cb.ref.enabled).map((cb) => (
                  <label
                    key={cb.ref.id}
                    className={`flex items-center gap-4 p-4 rounded-2xl border transition-all cursor-pointer group ${selectedRefsForSolve.has(cb.ref.id)
                      ? 'bg-blue-500/10 border-blue-500/30'
                      : 'bg-white/5 border-transparent opacity-60 hover:opacity-100'
                      }`}
                  >
                    <div className="relative flex items-center justify-center">
                      <input
                        type="checkbox"
                        checked={selectedRefsForSolve.has(cb.ref.id)}
                        onChange={(e) => {
                          const next = new Set(selectedRefsForSolve);
                          if (e.target.checked) next.add(cb.ref.id);
                          else next.delete(cb.ref.id);
                          setSelectedRefsForSolve(next);
                        }}
                        className="sr-only"
                      />
                      <div className={`w-5 h-5 rounded-md border-2 flex items-center justify-center transition-all ${selectedRefsForSolve.has(cb.ref.id) ? 'bg-blue-500 border-blue-500' : 'border-white/10 group-hover:border-white/30'
                        }`}>
                        {selectedRefsForSolve.has(cb.ref.id) && <Check className="w-3.5 h-3.5 text-white" />}
                      </div>
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between mb-0.5">
                        <span className="text-[11px] font-black text-white truncate">{cb.ref.name}</span>
                        <span className="text-[9px] font-mono font-bold text-gray-500">{(cb.ref.frequency / 1e6).toFixed(3)} MHz</span>
                      </div>
                      <div className="flex items-center gap-3">
                        <div className="flex items-center gap-1">
                          <Compass className="w-2.5 h-2.5 text-gray-500" />
                          <span className="text-[10px] font-mono font-black text-blue-400">
                            {cb.bearing?.radioBearing?.toFixed(1) || '0.0'}°
                          </span>
                        </div>
                        <div className="flex items-center gap-1">
                          <Zap className="w-2.5 h-2.5 text-gray-500" />
                          <span className="text-[10px] font-mono font-black text-emerald-400">
                            {cb.bearing?.confidence?.toFixed(1) || '0'}c
                          </span>
                        </div>
                      </div>
                    </div>
                  </label>
                ))
              )}

              {selectedRefsForSolve.size < 2 && (
                <div className="flex items-center gap-2 p-3 bg-red-500/10 border border-red-500/20 rounded-xl">
                  <AlertCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />
                  <p className="text-[9px] font-bold text-red-300 leading-tight">Min. 2 points required for triangulation.</p>
                </div>
              )}
            </div>

            <div className="p-5 border-t border-white/5 bg-black/40 flex gap-3">
              <button
                onClick={() => setShowSolveConfirmation(false)}
                className="flex-1 px-4 py-3 rounded-xl text-[10px] font-black text-gray-400 uppercase tracking-widest hover:text-white hover:bg-white/5 transition-all"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  solve(true, selectedRefsForSolve);
                  setShowSolveConfirmation(false);
                }}
                disabled={selectedRefsForSolve.size < 2 || isSolving}
                className="flex-[2] bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-[10px] font-black uppercase tracking-widest py-3 rounded-xl transition-all shadow-lg shadow-blue-600/20 flex items-center justify-center gap-2"
              >
                {isSolving ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Layers className="w-3.5 h-3.5" />}
                Run Triangulation
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Noise Filter Settings Modal */}
      {globalNoiseConfig && (
        <NoiseFilterModal
          isOpen={showNoiseModal}
          onClose={() => {
            setShowNoiseModal(false);
            setNoiseFilterEnabled(globalNoiseConfig.enabled);
          }}
          config={globalNoiseConfig}
          onSave={onSaveNoiseConfig}
          currentBearings={activeBearings}
        />
      )}
    </div>
  );
};

export default SelfLocalization;
