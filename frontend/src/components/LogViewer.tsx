import React, { useState, useMemo, useRef, useEffect } from 'react';
import { X, Trash2, Clock, MapPin, RefreshCw, ChevronDown, Activity, History as HistoryIcon, Crosshair, Play, Check, Search, Filter, Radio } from 'lucide-react';
import { ToastType } from './Toast';
import * as turf from '@turf/turf';
import { useAuth } from '../contexts/AuthContext';
import { apiUrl } from '../utils/api';
import { solveRayIntersection } from '../utils/triangulation_utils';


interface LocalizationLog {
    id: number;
    timestamp: number;
    latitude: number;
    longitude: number;
    confidence: number;
    stations_used: number[]; // Array of station IDs (from normalized junction table)
    frequency?: number;
    bearings?: string; // JSON string of BearingData[]
    gdop?: number;
    cross_angle?: number;
    residual_error?: number;
    qualityMetrics?: {
        gdop: number;
        crossAngle: number;
        residualError: number;
    };
    remark?: string;
}

interface LogGroup {
    id: string;
    logs: LocalizationLog[];
    averageLatitude: number;
    averageLongitude: number;
    maxConfidence: number;
    startTime: number;
    endTime: number;
    frequency: number;
    areaSqMeters?: number;
    enclosingRadiusMeters?: number;
    isVerified?: boolean;
}

/**
 * Fast Linear Intersection Triangulation (Frontend Implementation)
 * Provides high-precision combined results for log groups without server round-trip.
 * Uses analytical forward ray intersection and medoid clustering.
 */
const computeFastTriangulation = (logs: LocalizationLog[]) => {
    const allBearings: any[] = [];
    logs.forEach(l => {
        try {
            if (l.bearings) {
                const b = typeof l.bearings === 'string' ? JSON.parse(l.bearings) : l.bearings;
                if (Array.isArray(b)) allBearings.push(...b);
            }
        } catch (e) { }
    });

    if (allBearings.length < 2) return null;

    // Filter to latest bearing per station to avoid over-weighting a single stationary node
    const latestStationBearings = new Map<number | string, any>();
    allBearings.forEach(b => {
        const sid = b.station_id ?? b.stationId;
        const lat = (typeof b.latitude === 'number' && isFinite(b.latitude) && b.latitude !== 0) ? b.latitude : 0;
        const lon = (typeof b.longitude === 'number' && isFinite(b.longitude) && b.longitude !== 0) ? b.longitude : 0;
        const heading = (typeof b.heading === 'number' && isFinite(b.heading)) ? b.heading : 0;
        const calib = (typeof b.calibration_offset_deg === 'number' && isFinite(b.calibration_offset_deg)) ? b.calibration_offset_deg : 0;
        const rBearing = (typeof b.radioBearing === 'number' && isFinite(b.radioBearing)) ? b.radioBearing : 0;

        if (lat !== 0 && lon !== 0 && sid !== undefined && sid !== null) {
            const calibratedBearing = ((rBearing + heading + calib) % 360 + 360) % 360;
            const existing = latestStationBearings.get(sid);
            if (!existing || (b.timestamp || 0) >= (existing.timestamp || 0)) {
                latestStationBearings.set(sid, {
                    station_id: sid,
                    lat,
                    lon,
                    bearing: calibratedBearing,
                    confidence: b.confidence || 1.0,
                    timestamp: b.timestamp || 0
                });
            }
        }
    });

    const uniqueStations = Array.from(latestStationBearings.values());
    if (uniqueStations.length < 2) return null;

    const intersections: { point: [number, number]; weight: number }[] = [];
    for (let i = 0; i < uniqueStations.length; i++) {
        for (let j = i + 1; j < uniqueStations.length; j++) {
            const s1 = uniqueStations[i];
            const s2 = uniqueStations[j];
            const inter = solveRayIntersection(s1.lon, s1.lat, s1.bearing, s2.lon, s2.lat, s2.bearing);
            if (inter) {
                const geomFactor = Math.sin(inter.angleDiff * Math.PI / 180);
                const w = Math.max(0.1, s1.confidence) * Math.max(0.1, s2.confidence) * geomFactor;
                intersections.push({
                    point: inter.point,
                    weight: w
                });
            }
        }
    }

    if (intersections.length === 0) return null;

    // Geometric medoid selection to reject outlier intersections
    let bestDistSum = Infinity;
    let bestIdx = 0;
    for (let i = 0; i < intersections.length; i++) {
        let distSum = 0;
        for (let j = 0; j < intersections.length; j++) {
            if (i === j) continue;
            const dLat = (intersections[i].point[1] - intersections[j].point[1]) * 111320;
            const dLon = (intersections[i].point[0] - intersections[j].point[0]) * 111320 * Math.cos(intersections[i].point[1] * Math.PI / 180);
            distSum += Math.hypot(dLat, dLon) * intersections[j].weight;
        }
        if (distSum < bestDistSum) {
            bestDistSum = distSum;
            bestIdx = i;
        }
    }

    // Refine with inliers within 5km of medoid
    const medoid = intersections[bestIdx];
    let clusterTotalW = 0;
    let clusterSumLat = 0;
    let clusterSumLon = 0;
    for (const inter of intersections) {
        const dLat = (inter.point[1] - medoid.point[1]) * 111320;
        const dLon = (inter.point[0] - medoid.point[0]) * 111320 * Math.cos(medoid.point[1] * Math.PI / 180);
        if (Math.hypot(dLat, dLon) <= 5000) {
            clusterSumLat += inter.point[1] * inter.weight;
            clusterSumLon += inter.point[0] * inter.weight;
            clusterTotalW += inter.weight;
        }
    }

    return {
        latitude: clusterTotalW > 0 ? clusterSumLat / clusterTotalW : medoid.point[1],
        longitude: clusterTotalW > 0 ? clusterSumLon / clusterTotalW : medoid.point[0]
    };
};

const getLogStationCount = (l: LocalizationLog): number => {
    let count = Array.isArray(l.stations_used) ? l.stations_used.length : 0;
    if (l.bearings) {
        try {
            const b = typeof l.bearings === 'string' ? JSON.parse(l.bearings) : l.bearings;
            if (Array.isArray(b)) {
                const unique = new Set(b.map((item: any) => item.station_id ?? item.stationId).filter((id: any) => id !== undefined && id !== null));
                count = Math.max(count, unique.size);
            }
        } catch (e) { }
    }
    return count;
};

interface LogGroupRowProps {
    group: LogGroup;
    token?: string | null;
    onSelectRealtimeLog?: (log: LocalizationLog) => void;
    onDeleteLog: (id: number) => void;
    onUpdateRemark: (id: number, remark: string) => void;
    onStartPlayback?: (logs: any[]) => void;
    selectedId?: string | null;
    setSelectedId: (id: string | null) => void;
}

const LogGroupRow = React.memo<LogGroupRowProps>(({ group, token, onSelectRealtimeLog, onDeleteLog, onUpdateRemark, onStartPlayback, selectedId, setSelectedId }) => {
    const [expanded, setExpanded] = useState(false);
    const [calculating, setCalculating] = useState(false);

    const duration = group.endTime - group.startTime;
    const durationStr = duration > 1000 ? `${(duration / 1000).toFixed(1)}s` : `${duration}ms`;

    const handleGroupView = async (e: React.MouseEvent) => {
        e.stopPropagation();
        if (!onSelectRealtimeLog) return;
        setCalculating(true);

        const allBearings: any[] = [];
        const allStations = new Set<string>();

        group.logs.forEach(l => {
            try {
                if (l.bearings) {
                    const b = typeof l.bearings === 'string' ? JSON.parse(l.bearings) : l.bearings;
                    if (Array.isArray(b)) allBearings.push(...b);
                }
                const s = Array.isArray(l.stations_used) ? l.stations_used : [];
                if (Array.isArray(s)) s.forEach((id: any) => allStations.add(String(id)));
            } catch (e) { }
        });

        let finalLat = group.averageLatitude;
        let finalLon = group.averageLongitude;
        let finalConf = group.maxConfidence;

        let resultData: any = null;
        if (token && allBearings.length > 0) {
            try {
                const res = await fetch(apiUrl('/api/triangulate'), {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${token}`
                    },
                    body: JSON.stringify({ bearings: allBearings })
                });

                if (res.ok) {
                    resultData = await res.json();
                    if (resultData && resultData.estimatedLocation) {
                        finalLat = resultData.estimatedLocation.latitude;
                        finalLon = resultData.estimatedLocation.longitude;
                        finalConf = resultData.confidence;
                    }
                }
            } catch (err) {
                console.warn('Triangulation API failed', err);
            }
        }

        setCalculating(false);

        // Build a robust LocalizationResult that the map can use for LOBs
        const resultPayload = {
            id: group.id,
            eventTimestamp: group.endTime,
            frequency: group.frequency,
            estimatedLocation: { latitude: finalLat, longitude: finalLon },
            confidence: finalConf,
            heatmapTiles: [],
            errorRadius: 0,
            stationsUsed: Array.from(allStations).map(Number),
            qualityMetrics: resultData?.qualityMetrics || {
                gdop: finalConf >= 5 ? 2.0 : 5.0,
                residualError: 0,
                crossAngle: 45
            },
            bearingLines: allBearings.map(b => ({
                ...b,
                stationId: b.station_id,
                stationLat: b.latitude,
                stationLon: b.longitude,
                bearing: b.radioBearing || b.bearing,
                radioBearing: b.radioBearing || b.bearing // Ensure consistency for recovery logic
            })),
            individualFixes: group.logs.map(l => ({
                timestamp: l.timestamp,
                latitude: l.latitude,
                longitude: l.longitude,
                confidence: l.confidence,
                stations: Array.isArray(l.stations_used) ? l.stations_used : [],
                bearings: typeof l.bearings === 'string' ? JSON.parse(l.bearings) : l.bearings,
                qualityMetrics: l.qualityMetrics || {
                    gdop: l.gdop || 0,
                    crossAngle: l.cross_angle || 0,
                    residualError: l.residual_error || 0
                }
            })),
            stationNames: Array.from(allStations),
            bearingMeasurements: allBearings
        };

        onSelectRealtimeLog(resultPayload as any);
    };

    return (
        <>
            <tr
                className={`transition-all duration-300 cursor-pointer group border-b border-white/5
                    ${selectedId === `group-${group.id}` ? 'bg-blue-500/20 border-l-2 border-blue-500' : expanded ? 'bg-blue-500/10' : 'hover:bg-white/5'}`}
                onClick={() => setExpanded(!expanded)}
            >
                <td className="p-4">
                    <ChevronDown className={`w-4 h-4 text-gray-700 transition-transform duration-300 ${expanded ? 'rotate-180 text-blue-400' : 'group-hover:text-gray-500'}`} />
                </td>
                <td className="p-4">
                    <div className="flex flex-col">
                        <span className="text-[11px] font-bold text-gray-300 tracking-tight">
                            {new Date(group.startTime).toLocaleTimeString()}
                        </span>
                        <div className="flex items-center gap-2 mt-1">
                            <span className="text-[9px] font-bold text-gray-600 uppercase tracking-tighter">
                                {new Date(group.startTime).toLocaleDateString()}
                            </span>
                            {group.logs.length > 1 && (
                                <span className="text-[9px] font-black text-amber-500/40 uppercase tracking-widest bg-amber-500/5 px-1 rounded">
                                    DUR: {durationStr}
                                </span>
                            )}
                        </div>
                    </div>
                </td>
                <td className="p-4 text-[11px] font-mono font-black text-violet-400/80">
                    {group.frequency ? `${(group.frequency / 1e6).toFixed(3)} MHz` : '-'}
                </td>
                <td className="p-4">
                    <div className="flex flex-col gap-0.5">
                        <div className="flex items-center gap-2 text-[10px] font-mono font-bold text-gray-400">
                            <MapPin size={12} className="text-blue-500/60 shrink-0" />
                            <span className={group.isVerified ? 'text-blue-300' : ''}>
                                {group.averageLatitude.toFixed(6)}, {group.averageLongitude.toFixed(6)}
                            </span>
                            {group.isVerified && (
                                <span className="text-[7px] bg-blue-500/10 text-blue-400 px-1.5 py-0.5 rounded border border-blue-500/20 font-black tracking-tighter uppercase ml-auto">Verified</span>
                            )}
                            {group.logs.some(l => getLogStationCount(l) >= 3) && (
                                <span className="text-[7px] bg-cyan-500/10 text-cyan-400 px-1.5 py-0.5 rounded border border-cyan-500/20 font-black tracking-tighter uppercase ml-1">3+ STATIONS</span>
                            )}
                        </div>
                        {group.enclosingRadiusMeters !== undefined && group.enclosingRadiusMeters > 0 && (
                            <span className="text-[9px] font-mono text-gray-500 pl-5">
                                ±{group.enclosingRadiusMeters.toFixed(0)}m cluster spread
                            </span>
                        )}
                    </div>
                </td>
                <td className="p-4">
                    <div className={`text-[10px] font-black px-2 py-0.5 rounded-lg border text-center whitespace-nowrap
                        ${group.maxConfidence >= 20 ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400' :
                            group.maxConfidence >= 5 ? 'bg-amber-500/10 border-amber-500/20 text-amber-400' :
                                'bg-red-500/10 border-red-500/20 text-red-400'
                        }`}>
                        MAX {group.maxConfidence.toFixed(1)}
                    </div>
                </td>
                <td className="p-4 text-[9px] font-black text-gray-500 uppercase tracking-widest text-right">
                    {group.logs.length} {group.logs.length === 1 ? 'READING' : 'READINGS'}
                </td>
                <td className="p-4 text-right">
                    <div className="flex items-center justify-end">
                        <button
                            onClick={(e) => {
                                e.stopPropagation();
                                setSelectedId(`group-${group.id}`);
                                handleGroupView(e);
                            }}
                            disabled={calculating}
                            className={`p-2 border rounded-xl transition-all disabled:opacity-50 ${selectedId === `group-${group.id}` ? 'bg-blue-600 text-white border-blue-500 shadow-lg' : 'bg-white/5 border-white/5 text-blue-400 hover:bg-blue-500/20'}`}
                            title="Display Matrix Aggregate"
                        >
                            {calculating ? <RefreshCw size={16} className="animate-spin" /> : <MapPin size={16} />}
                        </button>
                        {onStartPlayback && (
                            <button
                                onClick={(e) => {
                                    e.stopPropagation();
                                    onStartPlayback(group.logs);
                                }}
                                className="p-2 border border-white/5 bg-white/5 text-emerald-400 hover:bg-emerald-500/20 rounded-xl transition-all ml-2"
                                title="Play Sequence"
                            >
                                <Play size={16} fill="currentColor" />
                            </button>
                        )}
                    </div>
                </td>
            </tr>
            {expanded && (
                <tr className="bg-black/40">
                    <td colSpan={7} className="p-0 border-b border-blue-500/20">
                        <div className="p-4 animate-in fade-in slide-in-from-top-2 duration-500">
                            <div className="glass-card border-white/5 overflow-hidden">
                                <table className="w-full text-left">
                                    <thead className="bg-white/5">
                                        <tr className="text-[8px] font-black text-gray-500 uppercase tracking-widest">
                                            <th className="p-3 w-8"></th>
                                            <th className="p-3">Timestamp</th>
                                            <th className="p-3">Coordinates</th>
                                            <th className="p-3">Confidence</th>
                                            <th className="p-3">Stations</th>
                                            <th className="p-3 text-right">Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-white/5">
                                        {group.logs.map((log) => {
                                            const stationCount = getLogStationCount(log);
                                            let stations: number[] = Array.isArray(log.stations_used) ? [...log.stations_used] : [];
                                            if (log.bearings) {
                                                try {
                                                    const b = typeof log.bearings === 'string' ? JSON.parse(log.bearings) : log.bearings;
                                                    if (Array.isArray(b)) {
                                                        b.forEach((item: any) => {
                                                            const sId = item.station_id ?? item.stationId;
                                                            if (sId !== undefined && sId !== null && !stations.includes(Number(sId))) {
                                                                stations.push(Number(sId));
                                                            }
                                                        });
                                                    }
                                                } catch (e) { }
                                            }
                                            const isSelected = selectedId === `log-${log.id}`;
                                            return (
                                                <tr key={log.id} className={`hover:bg-white/5 transition-colors group ${isSelected ? 'bg-blue-500/25 border-l-2 border-blue-500' : ''}`}>
                                                    <td className="p-3"></td>
                                                    <td className="p-3">
                                                        <div className="text-[10px] font-mono font-bold text-gray-300">
                                                            {new Date(log.timestamp).toLocaleTimeString()}
                                                        </div>
                                                        <div className="text-[8px] font-black text-amber-500/50 tracking-tighter mt-0.5">
                                                            T+{((log.timestamp - group.startTime) / 1000).toFixed(1)}s
                                                        </div>
                                                    </td>
                                                    <td className="p-3">
                                                        <div className="text-[10px] font-mono font-bold text-gray-500">
                                                            {log.latitude.toFixed(6)}, {log.longitude.toFixed(6)}
                                                        </div>
                                                    </td>
                                                    <td className="p-3">
                                                        <span className={`text-[9px] font-black tracking-widest ${log.confidence >= 20 ? 'text-emerald-500/70' : log.confidence >= 5 ? 'text-amber-500/70' : 'text-red-500/70'}`}>
                                                            {(log.confidence || 0).toFixed(1)}
                                                        </span>
                                                    </td>
                                                    <td className="p-3">
                                                        <div className="flex gap-1 flex-wrap items-center">
                                                            {stationCount >= 3 && (
                                                                <span className="text-[7px] font-black bg-cyan-500/20 text-cyan-400 border border-cyan-500/30 px-1 py-0.5 rounded tracking-tighter uppercase mr-1">
                                                                    3+ STATIONS
                                                                </span>
                                                            )}
                                                            {stations.map((id: any, sIdx: number) => (
                                                                <span key={sIdx} className="text-[8px] font-bold text-blue-500/30">
                                                                    ID-{id}
                                                                </span>
                                                            ))}
                                                        </div>
                                                    </td>
                                                    <td className="p-3 text-right">
                                                        <div className="flex gap-2 justify-end">
                                                            <div className="flex items-center gap-1 group/remark">
                                                                <input
                                                                    type="text"
                                                                    id={`remark-${log.id}`}
                                                                    defaultValue={log.remark || ''}
                                                                    onKeyDown={(e) => {
                                                                        if (e.key === 'Enter') {
                                                                            const val = (e.target as HTMLInputElement).value;
                                                                            onUpdateRemark(log.id, val);
                                                                            (e.target as HTMLInputElement).blur();
                                                                        }
                                                                    }}
                                                                    placeholder="Add remark..."
                                                                    className="bg-white/5 border border-white/10 rounded px-2 py-0.5 text-[9px] text-gray-300 focus:outline-none focus:border-blue-500/50 w-32"
                                                                />
                                                                <button
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        const input = document.getElementById(`remark-${log.id}`) as HTMLInputElement;
                                                                        if (input) {
                                                                            onUpdateRemark(log.id, input.value);
                                                                        }
                                                                    }}
                                                                    className="p-1 text-emerald-500/40 hover:text-emerald-400 hover:bg-white/5 rounded transition-all opacity-0 group-hover/remark:opacity-100 focus-within:opacity-100"
                                                                    title="Save Remark"
                                                                >
                                                                    <Check size={12} />
                                                                </button>
                                                            </div>
                                                            <button
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    if (onSelectRealtimeLog) {
                                                                        onSelectRealtimeLog(log);
                                                                    }
                                                                }}
                                                                className={`p-1.5 rounded-lg transition-all ${isSelected ? 'text-blue-400 bg-blue-500/10' : 'text-blue-500/50 hover:text-blue-400 hover:bg-white/5'}`}
                                                                title="Plot Capture"
                                                            >
                                                                <MapPin size={14} />
                                                            </button>
                                                            <button
                                                                onClick={(e) => { e.stopPropagation(); onDeleteLog(log.id); }}
                                                                className="text-red-500/50 hover:text-red-400 p-1.5 hover:bg-white/5 rounded-lg transition-all"
                                                                title="Purge Entry"
                                                            >
                                                                <Trash2 size={14} />
                                                            </button>
                                                        </div>
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    </td>
                </tr>
            )}
        </>
    );
});

interface LogViewerProps {
    isOpen: boolean;
    onClose: () => void;
    onSelectBatchLog?: (id: string) => void;
    onDeleteBatchLog?: (id: string) => void;
    onSelectRealtimeLog?: (log: LocalizationLog) => void;
    realtimeLogs: LocalizationLog[];
    batchHistory: any[];
    isLoading: boolean;
    onRefresh?: () => void;
    onStartPlayback?: (logs: any[]) => void;
    onStartRangePlayback: (start: number, end: number) => void;
    onStartAllPlayback: () => void;
    isPlaybackLoading?: boolean;
    onLoadMore?: () => void;
    isFetchingMore?: boolean;
    onDeleteRealtimeLog?: (id: number) => void;
    onShowToast?: (message: string, type?: ToastType) => void;
    onStartSelfLocPlayback?: (result: any) => void;
    onPinpointTrueLocation?: (log: any) => void;
}

/**
 * Static storage for scroll positions to persist across modal unmounts
 */
const tabScrollPositions: Record<string, number> = {
    realtime: 0,
    batch: 0,
    moving: 0
};


const LogViewer: React.FC<LogViewerProps> = ({
    isOpen,
    onClose,
    realtimeLogs,
    batchHistory,
    onSelectRealtimeLog,
    onSelectBatchLog,
    onDeleteBatchLog,
    onStartPlayback,
    onStartRangePlayback,
    onStartAllPlayback,
    isLoading,
    onRefresh,
    isPlaybackLoading,
    onLoadMore,
    isFetchingMore,
    onDeleteRealtimeLog,
    onShowToast,
    onStartSelfLocPlayback,
    onPinpointTrueLocation
}) => {
    const { token } = useAuth();
    const [activeTab, setActiveTab] = useState<'realtime' | 'batch' | 'moving' | 'self-loc'>('realtime');
    const [selfLocLogs, setSelfLocLogs] = useState<any[]>([]);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [isRefreshing, setIsRefreshing] = useState(false);
    const [lastRefreshTime, setLastRefreshTime] = useState(Date.now());

    // Advanced realtime filters
    const [minConfidence, setMinConfidence] = useState<number>(0);
    const [freqBand, setFreqBand] = useState<'all' | 'vhf' | 'uhf' | 'shf'>('all');
    const [searchQuery, setSearchQuery] = useState("");
    const [stationFilter, setStationFilter] = useState("");
    const [showOnlyVerified, setShowOnlyVerified] = useState(false);
    const [showOnly3PlusStations, setShowOnly3PlusStations] = useState<boolean>(false);
    const [isRangeFilterActive, setIsRangeFilterActive] = useState(false);

    // Range Playback State
    const [rangeStart, setRangeStart] = useState("");
    const [rangeEnd, setRangeEnd] = useState("");

    // True Location Edit State
    const [editingTrueLocationLog, setEditingTrueLocationLog] = useState<any | null>(null);
    const [trueLatInput, setTrueLatInput] = useState<string>("");
    const [trueLonInput, setTrueLonInput] = useState<string>("");

    const scrollRef = useRef<HTMLDivElement>(null);

    // Restore scroll position when tab changes or modal opens
    useEffect(() => {
        if (isOpen && scrollRef.current) {
            // restoration must happen after the DOM has likely settled
            const position = tabScrollPositions[activeTab] || 0;
            scrollRef.current.scrollTop = position;
        }
    }, [isOpen, activeTab, isLoading]); // Also restore on isLoading change to handle data arrival

    const groups = useMemo(() => {
        const result: LogGroup[] = [];
        if (realtimeLogs.length === 0) return result;

        const sortedLogs = [...realtimeLogs].sort((a, b) => a.timestamp - b.timestamp);
        const openGroups = new Map<number, LogGroup>();

        // Pre-parse search and range constraints for efficiency
        const query = searchQuery.toLowerCase();
        const rStart = isRangeFilterActive && rangeStart ? new Date(rangeStart).getTime() : 0;
        const rEnd = isRangeFilterActive && rangeEnd ? new Date(rangeEnd).getTime() : Infinity;
        const filterStations = stationFilter.split(',').map(s => s.trim()).filter(s => s !== "").map(Number);

        for (const log of sortedLogs) {
            // 1. Confidence Filter
            if (log.confidence < minConfidence) continue;

            // 2. Frequency Band Filter
            const freq = log.frequency || 0;
            if (freqBand !== 'all') {
                const mhz = freq / 1e6;
                const inVhf = mhz >= 30 && mhz < 300;
                const inUhf = mhz >= 300 && mhz < 1000;
                const inShf = mhz >= 1000;
                if (
                    (freqBand === 'vhf' && !inVhf) ||
                    (freqBand === 'uhf' && !inUhf) ||
                    (freqBand === 'shf' && !inShf)
                ) {
                    continue;
                }
            }

            // 3. Time Range Filter (User requested "from only that range")
            if (isRangeFilterActive) {
                if (log.timestamp < rStart || log.timestamp > rEnd) {
                    continue;
                }
            }

            // 4. Station Filter
            if (filterStations.length > 0) {
                const hasStation = (log.stations_used || []).some(id => filterStations.includes(id));
                if (!hasStation) continue;
            }

            // 5. Search Query (Remarks)
            if (query && !(log.remark || "").toLowerCase().includes(query)) {
                continue;
            }

            // 6. 3+ Stations Filter
            if (showOnly3PlusStations) {
                if (getLogStationCount(log) < 3) continue;
            }

            let group = openGroups.get(freq);
            const timeDiff = group ? Math.abs(log.timestamp - group.endTime) : Infinity;
            const groupNotFull = group ? group.logs.length < 30 : false;

            if (group && timeDiff < 5000 && groupNotFull) {
                group.logs.push(log);
                group.endTime = log.timestamp;
                group.maxConfidence = Math.max(group.maxConfidence, log.confidence);
            } else {
                if (group) result.push(group);
                const newGroup: LogGroup = {
                    id: `group-${log.id}`,
                    logs: [log],
                    averageLatitude: log.latitude,
                    averageLongitude: log.longitude,
                    maxConfidence: log.confidence,
                    startTime: log.timestamp,
                    endTime: log.timestamp,
                    frequency: freq
                };
                openGroups.set(freq, newGroup);
            }
        }
        openGroups.forEach(g => result.push(g));

        // Post-filter groups for quality and consistency
        const finalResult = result.filter(g => {
            // High Precision Filter
            if (showOnlyVerified) {
                // We need to check if this group *will* be verified
                const fastTri = computeFastTriangulation(g.logs);
                if (!fastTri) return false;
            }
            return true;
        });

        finalResult.forEach(g => {
            // 1. Apply High-Precision Triangulation (Primary)
            const fastTri = computeFastTriangulation(g.logs);
            if (fastTri) {
                g.averageLatitude = fastTri.latitude;
                g.averageLongitude = fastTri.longitude;
                g.isVerified = true;
            } else {
                // 2. Fallback to simple weighted average of previous results
                g.isVerified = false;
                let totalWeight = 0;
                let weightedLatSum = 0;
                let weightedLonSum = 0;
                g.logs.forEach(l => {
                    const weight = Math.max(0.1, l.confidence);
                    weightedLatSum += l.latitude * weight;
                    weightedLonSum += l.longitude * weight;
                    totalWeight += weight;
                });
                if (totalWeight > 0) {
                    g.averageLatitude = weightedLatSum / totalWeight;
                    g.averageLongitude = weightedLonSum / totalWeight;
                }
            }
            const times = g.logs.map(l => l.timestamp);
            g.startTime = Math.min(...times);
            g.endTime = Math.max(...times);

            if (g.logs.length >= 2) {
                const validPoints = g.logs.filter(p => !isNaN(p.latitude) && !isNaN(p.longitude) && (p.latitude !== 0 || p.longitude !== 0));
                if (validPoints.length >= 2) {
                    const turfPoints = validPoints.map(p => turf.point([p.longitude, p.latitude]));
                    const featureColl = turf.featureCollection(turfPoints);

                    if (validPoints.length >= 3) {
                        try {
                            const hull = turf.convex(featureColl);
                            if (hull) g.areaSqMeters = turf.area(hull);
                        } catch (e) { }
                    }

                    try {
                        const center = turf.centerMean(featureColl);
                        let maxDist = 0;
                        for (const p of turfPoints) {
                            const dist = turf.distance(center, p, { units: 'meters' });
                            if (dist > maxDist) maxDist = dist;
                        }
                        g.enclosingRadiusMeters = maxDist;
                    } catch (e) { }
                }
            }
        });

        return finalResult.sort((a, b) => b.endTime - a.endTime);
    }, [realtimeLogs, minConfidence, freqBand, searchQuery, stationFilter, showOnlyVerified, showOnly3PlusStations, isRangeFilterActive, rangeStart, rangeEnd]);

    const setPresetRange = (preset: 'today' | 'yesterday' | '7d' | '30d') => {
        const now = new Date();
        const start = new Date(now);
        const end = new Date(now);

        // helper to format to YYYY-MM-DDTHH:mm
        const fmt = (d: Date) => {
            const pad = (n: number) => n < 10 ? '0' + n : n;
            return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
        };

        if (preset === 'today') {
            start.setHours(0, 0, 0, 0);
            end.setHours(23, 59, 59, 999);
        } else if (preset === 'yesterday') {
            start.setDate(now.getDate() - 1);
            start.setHours(0, 0, 0, 0);
            end.setDate(now.getDate() - 1);
            end.setHours(23, 59, 59, 999);
        } else if (preset === '7d') {
            start.setDate(now.getDate() - 7);
            start.setHours(0, 0, 0, 0);
            end.setHours(23, 59, 59, 999);
        } else if (preset === '30d') {
            start.setDate(now.getDate() - 30);
            start.setHours(0, 0, 0, 0);
            end.setHours(23, 59, 59, 999);
        }

        setRangeStart(fmt(start));
        setRangeEnd(fmt(end));
    };

    const handleRefresh = async () => {
        if (!onRefresh) return;
        setIsRefreshing(true);
        try {
            // Minimum delay of 500ms for visual feedback
            const start = Date.now();
            await onRefresh();
            const elapsed = Date.now() - start;
            if (elapsed < 500) {
                await new Promise(r => setTimeout(r, 500 - elapsed));
            }
            setLastRefreshTime(Date.now());
        } finally {
            setIsRefreshing(false);
        }
    };

    const handleDeleteSelfLocSession = async (sessionId: number) => {
        if (!confirm('Purge this self-localization session and all associated data?')) return;
        try {
            const headers: HeadersInit = {};
            if (token) {
                headers['Authorization'] = `Bearer ${token}`;
            }
            const res = await fetch(apiUrl(`/api/self-localization/sessions/${sessionId}`), {
                method: 'DELETE',
                headers
            });
            if (res.ok) {
                if (onShowToast) onShowToast("Session deleted successfully", "success");
                fetchSelfLocLogs();
            } else {
                if (onShowToast) onShowToast("Failed to delete session", "error");
            }
        } catch (e) {
            console.error(e);
            if (onShowToast) onShowToast("Error deleting session", "error");
        }
    };

    const handleDelete = async (id: number) => {
        if (!confirm('Purge this identification sequence from local storage?')) return;
        try {
            const headers: HeadersInit = {};
            if (token) {
                headers['Authorization'] = `Bearer ${token}`;
            }
            await fetch(apiUrl(`/api/logs/${id}`), {
                method: 'DELETE',
                headers
            });
            if (onDeleteRealtimeLog) onDeleteRealtimeLog(id);
        } catch (e) {
            console.error(e);
        }
    };

    const fetchSelfLocLogs = async () => {
        try {
            const res = await fetch(apiUrl('/api/self-localization/logs'), {
                headers: { 'Authorization': `Bearer ${token}` }
            });
            if (res.ok) {
                const data = await res.json();
                setSelfLocLogs(data);
            }
        } catch (e) {
            console.error('Failed to fetch self-loc logs', e);
        }
    };

    useEffect(() => {
        if (isOpen && activeTab === 'self-loc') {
            fetchSelfLocLogs();
        }
    }, [isOpen, activeTab, token]);

    const handleUpdateRemark = async (id: number, remark: string) => {
        try {
            const headers: HeadersInit = {
                'Content-Type': 'application/json'
            };
            if (token) {
                headers['Authorization'] = `Bearer ${token}`;
            }
            const res = await fetch(apiUrl(`/api/logs/${id}/remark`), {
                method: 'PATCH',
                headers,
                body: JSON.stringify({ remark })
            });
            if (res.ok) {
                // Locally update the log if needed, though a refresh or local state update would be better.
                // For now, we assume success or the user will see it on next refresh.
                if (onRefresh) onRefresh();
                if (onShowToast) onShowToast("Remark updated successfully", "success");
            } else {
                if (onShowToast) onShowToast("Failed to update remark", "error");
            }
        } catch (e) {
            console.error(e);
            if (onShowToast) onShowToast("Error updating remark", "error");
        }
    };

    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-md flex items-center justify-center z-[5000] p-6">
            <div className="glass-panel w-full max-w-7xl max-h-[90vh] flex flex-col rounded-[2.5rem] overflow-hidden border-white/5 shadow-[0_0_100px_rgba(0,0,0,0.5)]">
                {/* Header: Row 1 (Branding & Utilities) */}
                <div className="p-6 border-b border-white/5 flex justify-between items-center bg-white/5 relative overflow-hidden backdrop-blur-md">
                    <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-blue-600 via-violet-600 to-emerald-600 opacity-50" />

                    <div className="flex items-center gap-4 relative z-10 transition-all duration-500">
                        <div className="p-3 bg-blue-500/10 rounded-2xl border border-blue-500/20 shadow-[0_0_15px_rgba(59,130,246,0.2)]">
                            <Clock className="text-blue-400" size={24} />
                        </div>
                        <div>
                            <h2 className="text-2xl font-black text-white uppercase tracking-[0.4em] drop-shadow-lg">
                                System Logs
                            </h2>
                            <p className="text-[9px] text-gray-500 font-black uppercase tracking-[0.2em] mt-1 ml-1 opacity-80">
                                TRINETRA Intelligence Archive
                            </p>
                        </div>
                    </div>

                    <div className="flex items-center gap-3 relative z-10">
                        <button
                            onClick={handleRefresh}
                            disabled={isLoading || isRefreshing}
                            className="p-3 bg-white/5 border border-white/10 rounded-2xl text-gray-400 hover:text-white hover:bg-white/10 transition-all group hover:scale-105 active:scale-95 shadow-lg"
                            title="Refresh Data"
                        >
                            <RefreshCw size={20} className={`${isLoading || isRefreshing ? 'animate-spin text-blue-400' : 'group-hover:rotate-180 transition-transform duration-700'}`} />
                        </button>
                        <button
                            onClick={onClose}
                            className="p-3 bg-white/5 border border-white/10 rounded-2xl text-gray-400 hover:text-red-400 hover:bg-red-500/10 transition-all hover:scale-105 active:scale-95 shadow-lg"
                            title="Close Viewer"
                        >
                            <X size={20} />
                        </button>
                    </div>
                </div>

                {/* Header: Row 2 (Navigation & Controls) */}
                <div className="px-8 py-4 border-b border-white/5 flex flex-wrap gap-y-4 gap-x-6 justify-between items-center bg-black/20 backdrop-blur-xl relative">
                    <div className="flex items-center gap-6 relative z-10">
                        <div className="flex bg-black/40 rounded-[1.8rem] p-1.5 border border-white/10 shadow-2xl">
                            {[
                                { id: 'realtime', label: 'Real-time' },
                                { id: 'batch', label: 'Archives' },
                                { id: 'moving', label: 'Moving' },
                                { id: 'self-loc', label: 'Self-Loc' }
                            ].map(tab => (
                                <button
                                    key={tab.id}
                                    onClick={() => setActiveTab(tab.id as any)}
                                    className={`px-6 py-2 rounded-[1.2rem] text-[10px] font-black uppercase tracking-widest transition-all duration-500 ${activeTab === tab.id
                                        ? 'bg-blue-600 text-white shadow-[0_0_30px_rgba(37,99,235,0.4)] scale-105'
                                        : 'text-gray-500 hover:text-gray-300 hover:bg-white/5'
                                        }`}
                                >
                                    {tab.label}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-4 relative z-10">
                        {activeTab === 'realtime' && onStartPlayback && realtimeLogs.length > 0 && (
                            <div className="flex flex-wrap items-center gap-4 animate-in fade-in slide-in-from-right-4 duration-700">
                                <div className="flex bg-black/40 rounded-xl p-1 border border-white/5 shadow-inner">
                                    {[
                                        { id: 'today', label: 'Today' },
                                        { id: 'yesterday', label: 'Yesterday' },
                                        { id: '7d', label: '7D' },
                                        { id: '30d', label: '30D' }
                                    ].map(p => (
                                        <button
                                            key={p.id}
                                            onClick={() => setPresetRange(p.id as any)}
                                            className="px-3 py-1.5 rounded-lg text-[8px] font-black uppercase text-gray-500 hover:text-blue-400 hover:bg-blue-500/10 transition-all"
                                        >
                                            {p.label}
                                        </button>
                                    ))}
                                </div>
                                <div className="flex items-center gap-4 bg-black/60 px-5 py-2.5 rounded-2xl border border-white/5 shadow-inner">
                                    <div className="flex flex-col">
                                        <span className="text-[7px] font-black text-gray-500 uppercase tracking-widest mb-1 opacity-70">START DATA POINT</span>
                                        <input
                                            type="datetime-local"
                                            value={rangeStart}
                                            onChange={(e) => setRangeStart(e.target.value)}
                                            className="bg-transparent text-[11px] font-mono text-blue-400 focus:outline-none px-1 border-b border-white/10 hover:border-blue-500/40 transition-all cursor-pointer"
                                        />
                                    </div>
                                    <div className="w-px h-8 bg-white/10 mx-1" />
                                    <div className="flex flex-col">
                                        <span className="text-[7px] font-black text-gray-500 uppercase tracking-widest mb-1 opacity-70">END DATA POINT</span>
                                        <input
                                            type="datetime-local"
                                            value={rangeEnd}
                                            onChange={(e) => setRangeEnd(e.target.value)}
                                            className="bg-transparent text-[11px] font-mono text-emerald-400 focus:outline-none px-1 border-b border-white/10 hover:border-emerald-500/40 transition-all cursor-pointer"
                                        />
                                    </div>
                                </div>
                                <div className="flex items-center gap-3">
                                    <div className="flex flex-col items-center">
                                        <button
                                            onClick={() => {
                                                if (!rangeStart || !rangeEnd) {
                                                    alert("Please select both start and end times");
                                                    return;
                                                }
                                                setIsRangeFilterActive(!isRangeFilterActive);
                                            }}
                                            className={`flex items-center gap-3 px-5 py-3 border rounded-2xl text-[10px] font-black uppercase transition-all shadow-lg hover:scale-105 active:scale-95 whitespace-nowrap ${isRangeFilterActive
                                                ? 'bg-amber-500/20 border-amber-500/40 text-amber-400'
                                                : 'bg-white/5 border-white/10 text-gray-400 hover:bg-white/10'
                                                }`}
                                        >
                                            <Filter size={14} className={isRangeFilterActive ? 'animate-pulse' : ''} />
                                            {isRangeFilterActive ? 'Range Filter: ON' : 'Filter List by Range'}
                                        </button>
                                        <span className="text-[7px] font-black text-gray-500 uppercase mt-1 tracking-widest">Toggle View Restriction</span>
                                    </div>
                                    <div className="w-px h-10 bg-white/5 mx-1" />
                                    <div className="flex flex-col items-center">
                                        <button
                                            onClick={() => {
                                                if (!rangeStart || !rangeEnd) {
                                                    alert("Please select both start and end times");
                                                    return;
                                                }
                                                const s = new Date(rangeStart).getTime();
                                                const e = new Date(rangeEnd).getTime();
                                                if (onStartRangePlayback) onStartRangePlayback(s, e);
                                            }}
                                            disabled={isPlaybackLoading}
                                            className="flex items-center gap-3 px-5 py-3 bg-blue-600/20 border border-blue-500/40 rounded-2xl text-[10px] font-black uppercase text-blue-400 hover:bg-blue-600/30 disabled:bg-blue-800/10 disabled:text-blue-400/30 disabled:border-blue-500/10 transition-all shadow-[0_0_20px_rgba(37,99,235,0.2)] hover:scale-105 active:scale-95 whitespace-nowrap"
                                        >
                                            {isPlaybackLoading ? <Activity size={14} className="animate-spin" /> : <Play size={14} fill="currentColor" />}
                                            {isPlaybackLoading ? 'Fetching...' : 'Play Range'}
                                        </button>
                                        <span className="text-[7px] font-black text-blue-400/30 uppercase mt-1 tracking-widest">Max 5,000 logs</span>
                                    </div>
                                    <div className="flex flex-col items-center">
                                        <button
                                            onClick={() => onStartAllPlayback()}
                                            disabled={isPlaybackLoading}
                                            className="flex items-center gap-3 px-5 py-3 bg-emerald-600/20 border border-emerald-500/40 rounded-2xl text-[10px] font-black uppercase text-emerald-400 hover:bg-emerald-600/30 disabled:bg-emerald-800/10 disabled:text-emerald-400/30 disabled:border-emerald-500/10 transition-all shadow-[0_0_20px_rgba(16,185,129,0.2)] hover:scale-105 active:scale-95 whitespace-nowrap"
                                        >
                                            {isPlaybackLoading ? <Activity size={14} className="animate-spin" /> : <Play size={14} fill="currentColor" />}
                                            {isPlaybackLoading ? 'Fetching...' : 'Play All Stream'}
                                        </button>
                                        <span className="text-[7px] font-black text-emerald-400/30 uppercase mt-1 tracking-widest">Last 5,000 logs</span>
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>
                </div>

                {/* Content Area */}
                <div
                    ref={scrollRef}
                    onScroll={(e) => {
                        const target = e.currentTarget;

                        // Save scroll position for persistence
                        tabScrollPositions[activeTab] = target.scrollTop;

                        if (activeTab !== 'realtime' || !onLoadMore || isFetchingMore) return;
                        const isAtBottom = target.scrollHeight - target.scrollTop <= target.clientHeight + 50;
                        if (isAtBottom) {
                            onLoadMore();
                        }
                    }}
                    className={`p-8 overflow-y-auto flex-1 custom-scrollbar transition-opacity duration-300 ${isRefreshing ? 'opacity-50' : 'opacity-100 animate-in fade-in zoom-in-95 duration-300'}`}
                >
                    {activeTab === 'realtime' ? (
                        realtimeLogs.length === 0 ? (
                            <div className="flex flex-col items-center justify-center py-24 opacity-20">
                                <Activity size={64} className="text-gray-600 mb-4" />
                                <div className="text-[10px] font-black text-gray-600 uppercase tracking-[0.4em]">No active signals detected</div>
                            </div>
                        ) : (
                            <>
                                {/* Filters & Search System */}
                                <div className="glass-card border-white/5 mb-6 p-5 flex flex-wrap gap-6 items-end bg-black/40 relative overflow-hidden">
                                    <div className="absolute top-0 right-0 p-4 opacity-[0.03] pointer-events-none">
                                        <Search size={80} />
                                    </div>

                                    <div className="flex-1 min-w-[240px]">
                                        <div className="text-[9px] font-black text-blue-400/70 uppercase tracking-[0.2em] mb-2 flex items-center gap-2">
                                            <Search size={10} /> Search Remarks
                                        </div>
                                        <div className="relative">
                                            <input
                                                type="text"
                                                value={searchQuery}
                                                onChange={(e) => setSearchQuery(e.target.value)}
                                                placeholder="Filter by remark text..."
                                                className="w-full bg-black/60 border border-white/10 rounded-xl px-4 py-2 text-[12px] text-gray-200 focus:outline-none focus:border-blue-500/50 focus:ring-1 focus:ring-blue-500/20 transition-all placeholder:text-gray-700"
                                            />
                                            {searchQuery && (
                                                <button
                                                    onClick={() => setSearchQuery("")}
                                                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-600 hover:text-white"
                                                >
                                                    <X size={14} />
                                                </button>
                                            )}
                                        </div>
                                    </div>

                                    <div>
                                        <div className="text-[9px] font-black text-emerald-400/70 uppercase tracking-[0.2em] mb-2 flex items-center gap-2">
                                            <MapPin size={10} /> Station ID(s)
                                        </div>
                                        <input
                                            type="text"
                                            value={stationFilter}
                                            onChange={(e) => setStationFilter(e.target.value)}
                                            placeholder="e.g. 1, 2"
                                            className="bg-black/60 border border-white/10 rounded-xl px-4 py-2 text-[12px] text-gray-200 w-24 focus:outline-none focus:border-emerald-500/50 focus:ring-1 focus:ring-emerald-500/20 transition-all font-mono placeholder:text-gray-700"
                                        />
                                    </div>

                                    <div>
                                        <div className="text-[9px] font-black text-amber-400/70 uppercase tracking-[0.2em] mb-2 flex items-center gap-2">
                                            <Activity size={10} /> Min Conf.
                                        </div>
                                        <input
                                            type="number"
                                            min={0}
                                            max={100}
                                            value={minConfidence}
                                            onChange={(e) => setMinConfidence(Number(e.target.value) || 0)}
                                            className="bg-black/60 border border-white/10 rounded-xl px-4 py-2 text-[12px] text-blue-400 font-mono w-20 focus:outline-none focus:border-amber-500/50 focus:ring-1 focus:ring-amber-500/20 transition-all"
                                        />
                                    </div>

                                    <div>
                                        <div className="text-[9px] font-black text-violet-400/70 uppercase tracking-[0.2em] mb-2 flex items-center gap-2">
                                            <Activity size={10} /> Band
                                        </div>
                                        <select
                                            value={freqBand}
                                            onChange={(e) => setFreqBand(e.target.value as any)}
                                            className="bg-black/60 border border-white/10 rounded-xl px-4 py-2 text-[12px] text-gray-200 focus:outline-none focus:border-violet-500/50 transition-all appearance-none cursor-pointer"
                                        >
                                            <option value="all">All Spectrum</option>
                                            <option value="vhf">VHF (30–300MHz)</option>
                                            <option value="uhf">UHF (300–1000MHz)</option>
                                            <option value="shf">SHF (&gt;1GHz)</option>
                                        </select>
                                    </div>

                                    <div className="flex items-center gap-3 bg-black/40 p-2 rounded-xl border border-white/5">
                                        <div className="text-[8px] font-black text-gray-500 uppercase tracking-widest px-2">
                                            Precision
                                        </div>
                                        <button
                                            onClick={() => setShowOnlyVerified(!showOnlyVerified)}
                                            className={`px-3 py-1.5 rounded-lg text-[9px] font-black uppercase transition-all flex items-center gap-2 ${showOnlyVerified
                                                ? 'bg-blue-600 text-white shadow-lg shadow-blue-500/20 border border-blue-500'
                                                : 'bg-white/5 text-gray-600 hover:text-gray-400 border border-white/5'
                                                }`}
                                        >
                                            <Crosshair size={12} />
                                            Verified Matrix Only
                                        </button>
                                        <button
                                            onClick={() => setShowOnly3PlusStations(!showOnly3PlusStations)}
                                            className={`px-3 py-1.5 rounded-lg text-[9px] font-black uppercase transition-all flex items-center gap-2 ${showOnly3PlusStations
                                                ? 'bg-cyan-500 text-black shadow-lg shadow-cyan-500/20 border border-cyan-400 font-black'
                                                : 'bg-white/5 text-gray-600 hover:text-gray-400 border border-white/5'
                                                }`}
                                            title="Show only location fixes that have 3 or more participating stations"
                                        >
                                            <Radio size={12} className={showOnly3PlusStations ? 'text-black' : 'text-cyan-400'} />
                                            3+ Stations Only
                                        </button>
                                    </div>

                                    <div className="ml-auto flex flex-col items-end gap-1">
                                        <div className="text-[10px] text-gray-400 font-mono font-bold">
                                            {groups.length.toLocaleString()} Loaded Results
                                        </div>
                                        <div className="text-[7px] text-gray-600 uppercase font-black tracking-widest text-right">
                                            {isRangeFilterActive || searchQuery || stationFilter || minConfidence > 0 || showOnlyVerified || showOnly3PlusStations || freqBand !== 'all' ? 'Filtering Active' : 'Unfiltered Stream'}
                                            <div className="opacity-50 mt-0.5">Updated {new Date(lastRefreshTime).toLocaleTimeString()}</div>
                                        </div>
                                    </div>
                                </div>

                                <div className="glass-card border-white/5 overflow-hidden">
                                    <table className="w-full text-left border-collapse">
                                        <thead>
                                            <tr className="text-[9px] font-black text-gray-500 uppercase tracking-widest bg-black/40 border-b border-white/5">
                                                <th className="p-4 w-8"></th>
                                                <th className="p-4">Time &amp; Duration</th>
                                                <th className="p-4">Frequency</th>
                                                <th className="p-4">Location (Lat, Lon)</th>
                                                <th className="p-4">Confidence</th>
                                                <th className="p-4 text-right">Readings</th>
                                                <th className="p-4 text-right">Actions</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-white/5">
                                            {groups.map(group => (
                                                <LogGroupRow
                                                    key={group.id}
                                                    group={group}
                                                    token={token}
                                                    onSelectRealtimeLog={(log) => {
                                                        setSelectedId(`log-${log.id}`);
                                                        if (onSelectRealtimeLog) onSelectRealtimeLog(log);
                                                    }}
                                                    onDeleteLog={handleDelete}
                                                    onUpdateRemark={handleUpdateRemark}
                                                    onStartPlayback={onStartPlayback}
                                                    selectedId={selectedId}
                                                    setSelectedId={setSelectedId}
                                                />
                                            ))}
                                        </tbody>
                                    </table>
                                    {isFetchingMore && (
                                        <div className="flex items-center justify-center py-8 gap-3 border-t border-white/5 bg-black/20">
                                            <Activity size={16} className="animate-spin text-blue-400" />
                                            <span className="text-[10px] font-black text-blue-400 uppercase tracking-[0.2em]">Synchronizing older data...</span>
                                        </div>
                                    )}
                                </div>
                            </>
                        )
                    ) : activeTab === 'self-loc' ? (
                        selfLocLogs.length === 0 ? (
                            <div className="flex flex-col items-center justify-center py-24 opacity-20">
                                <Crosshair size={64} className="text-gray-600 mb-4" />
                                <div className="text-[10px] font-black text-gray-600 uppercase tracking-[0.4em]">No self-localization logs found</div>
                            </div>
                        ) : (
                            <div className="glass-card border-white/5 overflow-hidden">
                                <table className="w-full text-left border-collapse">
                                    <thead>
                                        <tr className="text-[9px] font-black text-gray-600 uppercase tracking-widest bg-black/40 border-b border-white/5">
                                            <th className="p-4">Time</th>
                                            <th className="p-4">Session & Station</th>
                                            <th className="p-4">Estimated Coordinates</th>
                                            <th className="p-4">True Coordinates & Error</th>
                                            <th className="p-4">Confidence</th>
                                            <th className="p-4">References</th>
                                            <th className="p-4">Remark</th>
                                            <th className="p-4 text-right">Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-white/5">
                                        {selfLocLogs.map(log => (
                                            <tr key={log.id} className="hover:bg-white/5 transition-colors group">
                                                <td className="p-4">
                                                    <div className="text-[11px] font-bold text-gray-300">
                                                        {new Date(log.timestamp).toLocaleTimeString()}
                                                    </div>
                                                    <div className="text-[9px] font-bold text-gray-600 uppercase mt-1">
                                                        {new Date(log.timestamp).toLocaleDateString()}
                                                    </div>
                                                </td>
                                                <td className="p-4">
                                                    <div className="text-[11px] font-bold text-blue-400 uppercase tracking-tight">
                                                        {log.session_name || 'Unnamed Session'}
                                                    </div>
                                                    <div className="text-[9px] font-bold text-gray-500 mt-0.5">
                                                        {log.station_name || 'Station Unknown'}
                                                    </div>
                                                </td>
                                                <td className="p-4">
                                                    <div className="text-[10px] font-mono font-bold text-gray-400">
                                                        {log.latitude.toFixed(6)}, {log.longitude.toFixed(6)}
                                                    </div>
                                                    {log.error_radius && (
                                                        <div className="text-[8px] font-black text-amber-500/50 uppercase tracking-tighter mt-1">
                                                            ±{log.error_radius.toFixed(0)}m accuracy
                                                        </div>
                                                    )}
                                                </td>
                                                <td className="p-4">
                                                    {log.true_latitude !== null && log.true_latitude !== undefined ? (
                                                        <div>
                                                            <div className="text-[10px] font-mono font-bold text-rose-400 flex items-center gap-1.5 cursor-pointer hover:text-rose-300 transition-colors"
                                                                 onClick={() => {
                                                                     setEditingTrueLocationLog(log);
                                                                     setTrueLatInput(log.true_latitude ? log.true_latitude.toString() : "");
                                                                     setTrueLonInput(log.true_longitude ? log.true_longitude.toString() : "");
                                                                 }}
                                                            >
                                                                <MapPin size={10} className="inline text-rose-400" />
                                                                <span>{log.true_latitude.toFixed(6)}, {log.true_longitude.toFixed(6)}</span>
                                                            </div>
                                                            {log.approx_bearing_error !== null && log.approx_bearing_error !== undefined ? (
                                                                <div className="text-[8.5px] font-black text-rose-500/80 uppercase tracking-tight mt-1">
                                                                    Error: ±{log.approx_bearing_error.toFixed(2)}°
                                                                </div>
                                                            ) : (
                                                                <div className="text-[8px] font-black text-gray-500 uppercase tracking-tighter mt-1">
                                                                    Calculating error...
                                                                </div>
                                                            )}
                                                        </div>
                                                    ) : (
                                                        <button
                                                            onClick={() => {
                                                                setEditingTrueLocationLog(log);
                                                                setTrueLatInput("");
                                                                setTrueLonInput("");
                                                            }}
                                                            className="text-[9px] font-bold px-2 py-1 bg-rose-500/10 border border-rose-500/20 text-rose-400 hover:bg-rose-500/20 rounded-lg transition-all flex items-center gap-1 uppercase"
                                                        >
                                                            <MapPin size={10} /> Set Position
                                                        </button>
                                                    )}
                                                </td>
                                                <td className="p-4">
                                                    <div className={`text-[10px] font-black px-2 py-0.5 rounded-lg border text-center inline-block
                                                        ${log.confidence >= 20 ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400' :
                                                            log.confidence >= 5 ? 'bg-amber-500/10 border-amber-500/20 text-amber-400' :
                                                                'bg-red-500/10 border-red-500/20 text-red-400'
                                                        }`}>
                                                        {log.confidence.toFixed(1)}%
                                                    </div>
                                                </td>
                                                <td className="p-4">
                                                    <div className="flex flex-wrap gap-1 max-w-[200px]">
                                                        {log.participating_refs ? JSON.parse(log.participating_refs).map((ref: string, i: number) => (
                                                            <span key={i} className="text-[8px] bg-white/5 border border-white/10 px-1.5 py-0.5 rounded text-gray-500">
                                                                {ref}
                                                            </span>
                                                        )) : '-'}
                                                    </div>
                                                </td>
                                                <td className="p-4 text-[10px] text-gray-500 italic max-w-[150px] truncate">
                                                    {log.remark || '-'}
                                                </td>
                                                <td className="p-4 text-right">
                                                    <div className="flex items-center justify-end gap-2">
                                                        <button
                                                            onClick={async () => {
                                                                let resultPayload: any = null;
                                                                if (log.session_id) {
                                                                    try {
                                                                        const res = await fetch(apiUrl(`/api/self-localization/sessions/${log.session_id}`), {
                                                                            headers: { 'Authorization': `Bearer ${token}` }
                                                                        });
                                                                        if (res.ok) {
                                                                            const data = await res.json();
                                                                            const measurements = data.measurements || [];
                                                                            const refMap = new Map();
                                                                            measurements.forEach((m: any) => {
                                                                                if (m.ref_name && !refMap.has(m.ref_name)) {
                                                                                    refMap.set(m.ref_name, {
                                                                                        station_id: 2000 + refMap.size,
                                                                                        name: m.ref_name,
                                                                                        latitude: m.ref_lat,
                                                                                        longitude: m.ref_lon
                                                                                    });
                                                                                }
                                                                            });
                                                                            const virtualStations = Array.from(refMap.values()).map(vs => ({
                                                                                ...vs,
                                                                                active: true,
                                                                                freq: measurements[0]?.frequency || 0,
                                                                                antenna_type: 'UCA',
                                                                                group_id: 1,
                                                                                heading: 0,
                                                                                apikey: 'virtual'
                                                                            }));
                                                                            const bearings = measurements.map((m: any) => ({
                                                                                stationId: virtualStations.find(vs => vs.name === m.ref_name)?.station_id,
                                                                                stationLat: m.ref_lat,
                                                                                stationLon: m.ref_lon,
                                                                                stationName: m.ref_name,
                                                                                name: m.ref_name,
                                                                                bearing: (m.bearing + 180) % 360,
                                                                                distance: 5000,
                                                                                frequency: m.frequency,
                                                                                confidence: m.confidence
                                                                            }));
                                                                            resultPayload = {
                                                                                ...log,
                                                                                estimatedLocation: { latitude: log.latitude, longitude: log.longitude },
                                                                                eventTimestamp: log.timestamp,
                                                                                label: 'S-LOC FIX',
                                                                                bearingLines: bearings,
                                                                                measurements: measurements,
                                                                                stationsUsed: virtualStations,
                                                                                isSelfLoc: true,
                                                                                qualityMetrics: {
                                                                                    gdop: log.gdop,
                                                                                    crossAngle: log.cross_angle,
                                                                                    residualError: log.residual_error
                                                                                }
                                                                            };
                                                                        }
                                                                    } catch (e) {
                                                                        console.error('Failed to fetch session data for playback:', e);
                                                                    }
                                                                }
                                                                if (resultPayload && onStartSelfLocPlayback) {
                                                                    onStartSelfLocPlayback(resultPayload);
                                                                }
                                                            }}
                                                            className="p-2 bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 hover:bg-emerald-500/20 rounded-xl transition-all"
                                                            title="Play Sequence"
                                                        >
                                                            <Play size={16} fill="currentColor" />
                                                        </button>
                                                        <button
                                                            onClick={async () => {
                                                                if (onSelectRealtimeLog) {
                                                                    let measurements: any[] = [];
                                                                    let bearings: any[] = [];
                                                                    let virtualStations: any[] = [];
                                                                    if (log.session_id) {
                                                                        try {
                                                                            const res = await fetch(apiUrl(`/api/self-localization/sessions/${log.session_id}`), {
                                                                                headers: { 'Authorization': `Bearer ${token}` }
                                                                            });
                                                                            if (res.ok) {
                                                                                const data = await res.json();
                                                                                measurements = data.measurements || [];
                                                                                const refMap = new Map();
                                                                                measurements.forEach((m: any) => {
                                                                                    if (m.ref_name && !refMap.has(m.ref_name)) {
                                                                                        refMap.set(m.ref_name, {
                                                                                            station_id: 2000 + refMap.size,
                                                                                            name: m.ref_name,
                                                                                            latitude: m.ref_lat,
                                                                                            longitude: m.ref_lon
                                                                                        });
                                                                                    }
                                                                                });
                                                                                virtualStations = Array.from(refMap.values()).map(vs => ({
                                                                                    ...vs,
                                                                                    active: true,
                                                                                    freq: measurements[0]?.frequency || 0,
                                                                                    antenna_type: 'UCA',
                                                                                    group_id: 1,
                                                                                    heading: 0,
                                                                                    apikey: 'virtual'
                                                                                }));
                                                                                bearings = measurements.map((m: any) => ({
                                                                                    stationId: virtualStations.find(vs => vs.name === m.ref_name)?.station_id,
                                                                                    stationLat: m.ref_lat,
                                                                                    stationLon: m.ref_lon,
                                                                                    stationName: m.ref_name,
                                                                                    name: m.ref_name,
                                                                                    bearing: (m.bearing + 180) % 360,
                                                                                    distance: 5000,
                                                                                    frequency: m.frequency,
                                                                                    confidence: m.confidence
                                                                                }));
                                                                            }
                                                                        } catch (e) {
                                                                            console.error('Failed to fetch session data for plotting:', e);
                                                                        }
                                                                    }
                                                                    onSelectRealtimeLog({
                                                                        ...log,
                                                                        estimatedLocation: { latitude: log.latitude, longitude: log.longitude },
                                                                        eventTimestamp: log.timestamp,
                                                                        label: 'S-LOC FIX',
                                                                        bearingLines: bearings,
                                                                        measurements: measurements,
                                                                        stationsUsed: virtualStations,
                                                                        isSelfLoc: true,
                                                                        qualityMetrics: {
                                                                            gdop: log.gdop,
                                                                            crossAngle: log.cross_angle,
                                                                            residualError: log.residual_error
                                                                        }
                                                                    } as any);
                                                                }
                                                            }}
                                                            className="p-2 bg-blue-500/10 border border-blue-500/20 text-blue-400 hover:bg-blue-500/20 rounded-xl transition-all"
                                                            title="Plot on Map"
                                                        >
                                                            <MapPin size={16} />
                                                        </button>
                                                        <button
                                                            onClick={() => handleDeleteSelfLocSession(log.session_id)}
                                                            className="p-2 bg-red-500/10 border border-red-500/20 text-red-400 hover:bg-red-500/20 rounded-xl transition-all"
                                                            title="Delete Session"
                                                        >
                                                            <Trash2 size={16} />
                                                        </button>
                                                    </div>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )
                    ) : (
                        (() => {
                            // Filter logic
                            const filteredHistory = batchHistory.filter(item => {
                                if (activeTab === 'moving') {
                                    return item.type === 'moving';
                                } else {
                                    // Batch tab shows items that are NOT moving (or explicitly batch)
                                    return item.type !== 'moving';
                                }
                            });

                            return filteredHistory.length === 0 ? (
                                <div className="flex flex-col items-center justify-center py-24 opacity-20">
                                    {activeTab === 'moving' ? <Crosshair size={64} className="text-gray-600 mb-4" /> : <HistoryIcon size={64} className="text-gray-600 mb-4" />}
                                    <div className="text-[10px] font-black text-gray-600 uppercase tracking-[0.4em]">Archive empty</div>
                                </div>
                            ) : (
                                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                                    {filteredHistory.map(item => (
                                        <div
                                            key={item.analysisId}
                                            onClick={() => onSelectBatchLog && onSelectBatchLog(item.analysisId)}
                                            className="glass-card p-6 cursor-pointer hover:bg-white/5 transition-all duration-300 border-white/5 hover:border-blue-500/30 group relative overflow-hidden"
                                        >
                                            <div className="flex justify-between items-start mb-6">
                                                <div className="p-2 bg-blue-500/10 rounded-xl">
                                                    {item.type === 'moving' ? (
                                                        <Crosshair className="text-emerald-500/50 group-hover:text-emerald-400 transition-colors" size={18} />
                                                    ) : (
                                                        <HistoryIcon className="text-blue-500/50 group-hover:text-blue-400 transition-colors" size={18} />
                                                    )}
                                                </div>
                                                <div className="text-right flex items-start gap-3">
                                                    <div>
                                                        <div className="text-[10px] font-black text-gray-300 group-hover:text-blue-400 transition-colors uppercase tracking-tight">
                                                            {item.name || (item.type === 'moving' ? "MOVING SESSION" : "UNNAMED ARCHIVE")}
                                                        </div>
                                                        <div className="text-[9px] font-bold text-gray-600 uppercase mt-1">
                                                            {new Date(item.timestamp).toLocaleDateString()}
                                                        </div>
                                                    </div>
                                                    {onDeleteBatchLog && (
                                                        <button
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                onDeleteBatchLog(item.analysisId);
                                                            }}
                                                            className="p-1.5 text-gray-700 hover:text-red-500 hover:bg-red-500/10 rounded-lg transition-all"
                                                            title="Delete Archive"
                                                        >
                                                            <Trash2 size={14} />
                                                        </button>
                                                    )}
                                                </div>
                                            </div>

                                            <div className="space-y-4">
                                                <div className="flex items-center justify-between">
                                                    <div className="text-[10px] font-black text-gray-500 uppercase tracking-widest flex items-center gap-2">
                                                        <span className="w-1.5 h-1.5 rounded-full bg-blue-500/40" />
                                                        {item.type === 'moving' ? 'Unique Locations' : 'Data Segments'}
                                                    </div>
                                                    <span className="text-[11px] font-mono font-black text-blue-400">
                                                        {item.type === 'moving' ? (item.stats?.uniqueStations || item.resultCount) : item.fileCount}
                                                    </span>
                                                </div>
                                                <div className="flex items-center justify-between">
                                                    <div className="text-[10px] font-black text-gray-500 uppercase tracking-widest flex items-center gap-2">
                                                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500/40" />
                                                        Computed Fixes
                                                    </div>
                                                    <span className="text-[11px] font-mono font-black text-emerald-400">{item.resultCount}</span>
                                                </div>
                                            </div>

                                            <div className="mt-8 pt-4 border-t border-white/5 flex items-center justify-between">
                                                <div className="text-[8px] font-mono text-gray-700 tracking-tighter uppercase whitespace-nowrap overflow-hidden text-ellipsis mr-4">
                                                    ID: {item.analysisId}
                                                </div>
                                                <div className="text-[10px] font-black text-blue-500 opacity-0 group-hover:opacity-100 transition-all transform translate-x-2 group-hover:translate-x-0 uppercase tracking-widest">
                                                    Access →
                                                </div>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            );
                        })()
                    )}
                </div>
            </div>

            {editingTrueLocationLog && (
                <div className="fixed inset-0 bg-black/80 backdrop-blur-lg flex items-center justify-center z-[6000] p-4 animate-premium-in">
                    <div className="glass-panel w-full max-w-md p-6 rounded-[2rem] border-white/10 shadow-[0_0_50px_rgba(0,0,0,0.8)] relative overflow-hidden">
                        <div className="absolute top-0 left-0 w-full h-1 bg-rose-600" />
                        <div className="flex justify-between items-center mb-6">
                            <div className="flex items-center gap-3">
                                <div className="p-2 bg-rose-500/10 rounded-xl border border-rose-500/20">
                                    <MapPin className="text-rose-400" size={18} />
                                </div>
                                <h3 className="text-sm font-black text-white uppercase tracking-wider">
                                    True Own Location
                                </h3>
                            </div>
                            <button
                                onClick={() => setEditingTrueLocationLog(null)}
                                className="p-1.5 hover:bg-white/5 rounded-lg text-gray-500 hover:text-white transition-colors"
                            >
                                <X size={16} />
                            </button>
                        </div>

                        <p className="text-[10px] text-gray-400 mb-6 uppercase tracking-wider font-bold">
                            Trial: {editingTrueLocationLog.session_name || 'Unnamed Session'}
                        </p>

                        <div className="space-y-4">
                            <div>
                                <label className="block text-[9px] font-black uppercase text-gray-500 tracking-widest mb-2">
                                    True Latitude
                                </label>
                                <input
                                    type="text"
                                    placeholder="e.g. 43.467823"
                                    value={trueLatInput}
                                    onChange={(e) => setTrueLatInput(e.target.value)}
                                    className="w-full bg-black/40 border border-white/10 rounded-xl px-4 py-2.5 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-rose-500/50 transition-all font-mono"
                                />
                            </div>

                            <div>
                                <label className="block text-[9px] font-black uppercase text-gray-500 tracking-widest mb-2">
                                    True Longitude
                                </label>
                                <input
                                    type="text"
                                    placeholder="e.g. -79.682341"
                                    value={trueLonInput}
                                    onChange={(e) => setTrueLonInput(e.target.value)}
                                    className="w-full bg-black/40 border border-white/10 rounded-xl px-4 py-2.5 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-rose-500/50 transition-all font-mono"
                                />
                            </div>
                        </div>

                        <div className="flex flex-col gap-2 mt-6">
                            <button
                                onClick={async () => {
                                    const lat = parseFloat(trueLatInput);
                                    const lon = parseFloat(trueLonInput);
                                    if (isNaN(lat) || isNaN(lon)) {
                                        if (onShowToast) onShowToast("Please enter valid numeric coordinates", "error");
                                        return;
                                    }
                                    try {
                                        const res = await fetch(apiUrl(`/api/self-localization/logs/${editingTrueLocationLog.id}/true-location`), {
                                            method: 'PATCH',
                                            headers: {
                                                'Content-Type': 'application/json',
                                                'Authorization': `Bearer ${token}`
                                            },
                                            body: JSON.stringify({ true_latitude: lat, true_longitude: lon })
                                        });
                                        if (res.ok) {
                                            if (onShowToast) onShowToast("True Location saved successfully", "success");
                                            setEditingTrueLocationLog(null);
                                            fetchSelfLocLogs();
                                        } else {
                                            if (onShowToast) onShowToast("Failed to save location", "error");
                                        }
                                    } catch (e) {
                                        console.error(e);
                                        if (onShowToast) onShowToast("Network error saving location", "error");
                                    }
                                }}
                                className="w-full py-2.5 bg-rose-600 hover:bg-rose-500 text-white rounded-xl text-[10px] font-black uppercase tracking-wider transition-all shadow-lg active:scale-98"
                            >
                                Save Coordinates
                            </button>

                            <button
                                onClick={() => {
                                    if (onPinpointTrueLocation) {
                                        onPinpointTrueLocation(editingTrueLocationLog);
                                        setEditingTrueLocationLog(null);
                                    }
                                }}
                                className="w-full py-2.5 bg-blue-600/20 border border-blue-500/30 hover:bg-blue-600/30 text-blue-300 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all"
                            >
                                Pinpoint on Map
                            </button>

                            {editingTrueLocationLog.true_latitude !== null && editingTrueLocationLog.true_latitude !== undefined && (
                                <button
                                    onClick={async () => {
                                        if (!confirm("Clear the True Location coordinates for this trial?")) return;
                                        try {
                                            const res = await fetch(apiUrl(`/api/self-localization/logs/${editingTrueLocationLog.id}/true-location`), {
                                                method: 'PATCH',
                                                headers: {
                                                    'Content-Type': 'application/json',
                                                    'Authorization': `Bearer ${token}`
                                                },
                                                body: JSON.stringify({ true_latitude: null, true_longitude: null })
                                            });
                                            if (res.ok) {
                                                if (onShowToast) onShowToast("True Location cleared", "success");
                                                setEditingTrueLocationLog(null);
                                                fetchSelfLocLogs();
                                            } else {
                                                if (onShowToast) onShowToast("Failed to clear location", "error");
                                            }
                                        } catch (e) {
                                            console.error(e);
                                            if (onShowToast) onShowToast("Network error clearing location", "error");
                                        }
                                    }}
                                    className="w-full py-2.5 hover:bg-red-500/10 text-red-400 rounded-xl text-[10px] font-bold uppercase tracking-wider transition-all"
                                >
                                    Clear Coordinates
                                </button>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div >
    );
};

export default LogViewer;
