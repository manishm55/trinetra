import React, { useState, useEffect } from 'react';
import { BearingData, BatchStationMetadata } from '../types';
import { Play, Square, MapPin, Upload, Trash2, Crosshair, Activity, ChevronDown, ChevronRight, Link, Unlink } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { apiUrl } from '../utils/api';
import * as turf from '@turf/turf';



// Props for MovingStation
interface MovingStationProps {
    bearings: BearingData[];
    onResultSelect: (result: any) => void;
    onClearResults?: () => void;
    onTargetStationChange?: (id: number | 'ALL') => void;
    onStartPlayback?: (results: any[]) => void;
}

interface AccumulatedPoint {
    id: string;
    timestamp: number;
    latitude: number;
    longitude: number;
    bearing: number;
    confidence: number;
    frequency: number;
    stationId: number;
    stationName: string;
    antennaType?: string;
    integrationTime?: number;
    latency?: number;
    callsign?: string;
    rxStatus?: string[];
    rawLine?: string;
    manualGroupId?: string; // For manual grouping
    doaArray?: number[];
}

interface LocationGroup {
    id: string;
    name: string;
    latitude: number;
    longitude: number;
    points: AccumulatedPoint[];
    areaSqMeters?: number;
    enclosingRadiusMeters?: number;
}

// Helper to group points by frequency within a location group
const groupPointsByFrequency = (points: AccumulatedPoint[]): Map<number, AccumulatedPoint[]> => {
    const freqMap = new Map<number, AccumulatedPoint[]>();
    points.forEach(p => {
        const existing = freqMap.get(p.frequency) || [];
        existing.push(p);
        freqMap.set(p.frequency, existing);
    });
    return freqMap;
};

const MovingStation: React.FC<MovingStationProps> = ({ bearings, onResultSelect, onClearResults, onTargetStationChange, onStartPlayback }) => {
    const { token } = useAuth();
    const [stations, setStations] = useState<import('../types').Station[]>([]);
    const [selectedStationId, setSelectedStationId] = useState<number | 'ALL'>('ALL');

    // Session State: 
    // isSessionActive = Session is open (holding data)
    // isRecording = Currently capturing new points
    const [isSessionActive, setIsSessionActive] = useState(false);
    const [isRecording, setIsRecording] = useState(false);

    const [sessionStartTime, setSessionStartTime] = useState<number | null>(null);
    const [accumulatedPoints, setAccumulatedPoints] = useState<AccumulatedPoint[]>([]);
    const [groups, setGroups] = useState<LocationGroup[]>([]);
    const [isAutoGrouping, setIsAutoGrouping] = useState(true);
    const [groupingRadiusMeters, setGroupingRadiusMeters] = useState(10);
    const [isAnalyzing, setIsAnalyzing] = useState(false);
    const [analysisError, setAnalysisError] = useState<string | null>(null);
    const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
    const [selectedPointsForGrouping, setSelectedPointsForGrouping] = useState<Set<string>>(new Set());

    // -- 0. Fetch Stations --
    useEffect(() => {
        const fetchStations = async () => {
            try {
                const res = await fetch(apiUrl('/api/stations'), {

                    headers: { 'Authorization': `Bearer ${token}` }
                });
                if (res.ok) {
                    const data = await res.json();
                    setStations(data);
                }
            } catch (e) {
                console.error("Failed to fetch stations", e);
            }
        };
        if (token) fetchStations();
    }, [token]);

    // -- 0.1. Notify Target Station Change --
    useEffect(() => {
        onTargetStationChange?.(selectedStationId);
    }, [selectedStationId, onTargetStationChange]);

    // -- 1. Data Accumulation --
    useEffect(() => {
        if (!isSessionActive || !isRecording || bearings.length === 0) return;

        setAccumulatedPoints(prev => {
            const newPoints: AccumulatedPoint[] = [];
            const seenIds = new Set(prev.map(p => p.id));

            bearings.forEach(b => {
                // Filter by selected station if not ALL
                if (selectedStationId !== 'ALL' && b.station_id !== selectedStationId) return;

                if (sessionStartTime && b.timestamp >= sessionStartTime) {
                    const id = `${b.station_id}_${b.timestamp}_${b.frequency}`;
                    if (!seenIds.has(id)) {
                        const station = stations.find(s => s.station_id === b.station_id);
                        newPoints.push({
                            id,
                            timestamp: b.timestamp,
                            latitude: b.latitude,
                            longitude: b.longitude,
                            bearing: b.radioBearing,
                            confidence: b.confidence,
                            frequency: b.frequency,
                            stationId: b.station_id,
                            stationName: station ? station.name : (b.callsign || `Station ${b.station_id}`),
                            antennaType: b.antenna_type,
                            integrationTime: b.integration_time,
                            latency: b.latency,
                            callsign: b.callsign,
                            rxStatus: b.rx_status,
                            rawLine: b.raw_line,
                            doaArray: b.doaArray
                        });
                        seenIds.add(id);
                    }
                }
            });

            if (newPoints.length === 0) return prev;
            return [...prev, ...newPoints];
        });
    }, [bearings, isSessionActive, isRecording, sessionStartTime, selectedStationId]);


    // -- 2. Grouping Logic --
    useEffect(() => {
        if (!isAutoGrouping) return;

        const newGroups: LocationGroup[] = [];

        // Helper to calculate distance in meters (Haversine)
        const dist = (lat1: number, lon1: number, lat2: number, lon2: number) => {
            const R = 6371e3; // metres
            const φ1 = lat1 * Math.PI / 180;
            const φ2 = lat2 * Math.PI / 180;
            const Δφ = (lat2 - lat1) * Math.PI / 180;
            const Δλ = (lon2 - lon1) * Math.PI / 180;
            const a = Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
                Math.cos(φ1) * Math.cos(φ2) *
                Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
            const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
            return R * c;
        };

        accumulatedPoints.forEach(point => {
            let closestGroupIndex = -1;
            let minDistance = Infinity;

            newGroups.forEach((g, idx) => {
                const d = dist(point.latitude, point.longitude, g.latitude, g.longitude);
                if (d < minDistance) {
                    minDistance = d;
                    closestGroupIndex = idx;
                }
            });

            if (closestGroupIndex !== -1 && minDistance <= groupingRadiusMeters) {
                newGroups[closestGroupIndex].points.push(point);
            } else {
                newGroups.push({
                    id: `loc_${newGroups.length + 1}`,
                    name: `${point.stationName} (Pos ${newGroups.length + 1})`,
                    latitude: point.latitude,
                    longitude: point.longitude,
                    points: [point]
                });
            }
        });


        // Calculate areas and radius for each group
        const groupsWithMetrics = newGroups.map(g => {
            let area = 0;
            let radius = 0;
            if (g.points.length >= 2) {
                try {
                    const uniquePoints = new Map<string, any>();
                    for (const p of g.points) {
                        uniquePoints.set(`${p.longitude.toFixed(6)},${p.latitude.toFixed(6)}`, p);
                    }
                    const pts = Array.from(uniquePoints.values());
                    if (pts.length >= 2) {
                        const turfPoints = pts.map(p => turf.point([p.longitude, p.latitude]));
                        const featureColl = turf.featureCollection(turfPoints);

                        if (pts.length >= 3) {
                            const hull = turf.convex(featureColl);
                            if (hull) area = turf.area(hull);
                        }

                        // Radius approximation
                        const center = turf.centerMean(featureColl);
                        let maxDist = 0;
                        for (const p of turfPoints) {
                            const d = turf.distance(center, p, { units: 'meters' });
                            if (d > maxDist) maxDist = d;
                        }
                        radius = maxDist;
                    }
                } catch (e) {}
            }
            return { ...g, areaSqMeters: area, enclosingRadiusMeters: radius };
        });

        setGroups(groupsWithMetrics);
    }, [accumulatedPoints, isAutoGrouping, groupingRadiusMeters]);

    // -- Handlers --

    const startSession = () => {
        onClearResults?.();
        setAccumulatedPoints([]);
        setGroups([]);
        setExpandedGroups(new Set());
        setSelectedPointsForGrouping(new Set());
        setSessionStartTime(Date.now());
        setIsSessionActive(true);
        setIsRecording(true);
        setAnalysisError(null);
    };

    const toggleRecording = () => {
        setIsRecording(!isRecording);
    };

    const stopSession = () => {
        setIsSessionActive(false);
        setIsRecording(false);
        // Do NOT clear data here, allow user to review/save/reset
    };

    const resetSession = () => {
        stopSession();
        setAccumulatedPoints([]);
        setGroups([]);
        setExpandedGroups(new Set());
        setSelectedPointsForGrouping(new Set());
        setAnalysisError(null);
        onClearResults?.();
    };

    const toggleGroupExpanded = (groupId: string) => {
        setExpandedGroups(prev => {
            const next = new Set(prev);
            if (next.has(groupId)) {
                next.delete(groupId);
            } else {
                next.add(groupId);
            }
            return next;
        });
    };

    const createManualGroup = () => {
        if (selectedPointsForGrouping.size < 2) {
            setAnalysisError("Select at least 2 points to create a group");
            return;
        }

        const selectedPoints = accumulatedPoints.filter(p => selectedPointsForGrouping.has(p.id));
        const avgLat = selectedPoints.reduce((sum, p) => sum + p.latitude, 0) / selectedPoints.length;
        const avgLon = selectedPoints.reduce((sum, p) => sum + p.longitude, 0) / selectedPoints.length;

        const newGroupId = `manual_${Date.now()}`;
        const newGroup: LocationGroup = {
            id: newGroupId,
            name: `${selectedPoints[0].stationName} (Manual ${groups.length + 1})`,
            latitude: avgLat,
            longitude: avgLon,
            points: selectedPoints
        };

        // Update points with manual group assignment
        setAccumulatedPoints(prev => prev.map(p =>
            selectedPointsForGrouping.has(p.id) ? { ...p, manualGroupId: newGroupId } : p
        ));

        setGroups(prev => [...prev, newGroup]);
        setSelectedPointsForGrouping(new Set());
    };

    const [lastResults, setLastResults] = useState<any[]>([]);

    const performTriangulationFixed = async () => {
        if (groups.length < 2) {
            setAnalysisError("Need at least 2 distinct locations to triangulate.");
            return;
        }

        setIsAnalyzing(true);
        setAnalysisError(null);
        setLastResults([]);

        try {
            const uploadFiles: File[] = [];
            const stationMetadata: BatchStationMetadata[] = [];

            // Calculate a common timestamp for each index across all groups
            // This ensures alignment while using realistic session-based times
            const indexTimeMap = new Map<number, number[]>();

            groups.forEach(group => {
                const freqMap = groupPointsByFrequency(group.points);
                freqMap.forEach((points) => {
                    points.forEach((p, index) => {
                        const times = indexTimeMap.get(index) || [];
                        times.push(p.timestamp);
                        indexTimeMap.set(index, times);
                    });
                });
            });

            const avgIndexTime = new Map<number, number>();
            indexTimeMap.forEach((times, index) => {
                const avg = times.reduce((a, b) => a + b, 0) / times.length;
                avgIndexTime.set(index, avg);
            });

            groups.forEach((group) => {
                const lines: string[] = [];
                // Group points by frequency to ensure we alignment indices per frequency
                const freqMap = groupPointsByFrequency(group.points);

                freqMap.forEach((points) => {
                    points.forEach((p, index) => {
                        // Align the i-th point of this group with the i-th point of other groups
                        // using the calculated average timestamp for this index
                        const timestamp = Math.round(avgIndexTime.get(index) || p.timestamp);

                        const line = [
                            timestamp,          // 0: Timestamp (Aligned)
                            p.bearing,          // 1
                            p.confidence,       // 2
                            -50,                // 3
                            p.frequency,        // 4
                            group.name,         // 5
                            'UCA',              // 6
                            0,                  // 7
                            group.latitude,     // 8
                            group.longitude,    // 9
                            0,                  // 10
                            0,                  // 11
                            'GPS',              // 12
                            0,                  // 13
                            0,                  // 14
                            p.stationName || p.callsign || 'NOCALL', // 15 Callsign (Physical Station)
                            JSON.stringify(p.rxStatus || []),   // 16
                            JSON.stringify(p.doaArray || [])    // 17
                        ].join(',');
                        lines.push(line);
                    });
                });

                const csvContent = lines.join('\n');
                const blob = new Blob([csvContent], { type: 'text/csv' });
                const file = new File([blob], `${group.id}.csv`, { type: 'text/csv' });
                uploadFiles.push(file);

                stationMetadata.push({
                    filename: file.name,
                    stationName: group.name,
                    latitude: group.latitude,
                    longitude: group.longitude,
                    heading: 0
                });
            });

            // Upload
            const formData = new FormData();
            uploadFiles.forEach(f => formData.append('files', f));

            const uploadRes = await fetch(apiUrl('/api/batch-upload'), {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${token}` },
                body: formData
            });
            if (!uploadRes.ok) throw new Error("Upload failed");
            const uploadData = await uploadRes.json();

            // Analyze
            const analyzeRes = await fetch(apiUrl('/api/batch-analyze'), {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    uploadId: uploadData.uploadId,
                    config: {
                        timeToleranceMs: 500, // Small window to isolate each point index
                        freqToleranceHz: 5000,
                        minConfidence: 0.1,
                        minStations: 2,
                        method: 'both',
                        averageBearings: false, // Don't average; we want the full sequence
                        noArchive: true // PREVENT PREMATURE ARCHIVAL
                    },
                    stationMetadata
                })
            });

            if (!analyzeRes.ok) throw new Error("Analysis failed");
            const analyzeData = await analyzeRes.json();

            if (analyzeData.results && analyzeData.results.length > 0) {
                // Aggregation Logic: Group results by frequency and create a "Master Result"
                const aggregatedResults: any[] = [];
                const resultsByFreq = new Map<number, any[]>();

                analyzeData.results.forEach((r: any) => {
                    const f = r.frequency;
                    if (!resultsByFreq.has(f)) resultsByFreq.set(f, []);
                    resultsByFreq.get(f)?.push(r);
                });

                resultsByFreq.forEach((resList, freq) => {
                    // 1. Calculate Centroid (Best Fix)
                    const avgLat = resList.reduce((sum, r) => sum + r.estimatedLocation.latitude, 0) / resList.length;
                    const avgLon = resList.reduce((sum, r) => sum + r.estimatedLocation.longitude, 0) / resList.length;

                    // 2. Average Confidence
                    const avgConf = resList.reduce((sum, r) => sum + r.confidence, 0) / resList.length;

                    // 3. Collect and flatten all individual fixes
                    const allIndividualFixes = resList.flatMap(r => {
                        if (r.individualFixes && r.individualFixes.length > 0) {
                            return r.individualFixes;
                        }
                        return [{
                            latitude: r.estimatedLocation.latitude,
                            longitude: r.estimatedLocation.longitude,
                            confidence: r.confidence,
                            timestamp: r.eventTimestamp || 0,
                            stations: r.stationNames || [],
                            bearingLines: r.bearingLines || []
                        }];
                    }).sort((a: any, b: any) => a.timestamp - b.timestamp);

                    let computedArea = 0;
                    let computedRadius = 0;
                    if (allIndividualFixes.length >= 2) {
                        try {
                            const uniquePoints = new Map<string, any>();
                            for (const f of allIndividualFixes) {
                                uniquePoints.set(`${f.longitude.toFixed(6)},${f.latitude.toFixed(6)}`, f);
                            }
                            const points = Array.from(uniquePoints.values());
                            if (points.length >= 2) {
                                const turfPoints = points.map(f => turf.point([f.longitude, f.latitude]));
                                const featureColl = turf.featureCollection(turfPoints);

                                if (points.length >= 3) {
                                    const hull = turf.convex(featureColl);
                                    if (hull) computedArea = turf.area(hull);
                                }

                                const center = turf.centerMean(featureColl);
                                let maxDist = 0;
                                for (const p of turfPoints) {
                                    const d = turf.distance(center, p, { units: 'meters' });
                                    if (d > maxDist) maxDist = d;
                                }
                                computedRadius = maxDist;
                            }
                        } catch (e) {
                            console.warn('Could not calc grouped geometry', e);
                        }
                    }

                    // 4. Create Master Result
                    const masterResult = {
                        eventTimestamp: allIndividualFixes.length > 0 ? allIndividualFixes[0].timestamp : Date.now(),
                        estimatedLocation: { latitude: avgLat, longitude: avgLon },
                        confidence: avgConf,
                        frequency: freq,
                        stationsUsed: Array.from(new Set(resList.flatMap(r => r.stationsUsed))),
                        heatmapTiles: resList.flatMap(r => r.heatmapTiles || []),
                        errorRadius: Math.max(...resList.map(r => r.errorRadius || 0)),
                        areaSqMeters: computedArea,
                        enclosingRadiusMeters: computedRadius,
                        label: `Sequence Log: ${allIndividualFixes.length} Triangulations`,
                        // Include all bearing lines for full visualization
                        bearingLines: resList.flatMap(r => r.bearingLines || []),
                        individualFixes: allIndividualFixes,
                        stationNames: Array.from(new Set(resList.flatMap(r => r.stationNames || []))),
                        measurements: resList.flatMap(r => r.measurements || []),
                        // Map to BearingData interface for Map component
                        bearingMeasurements: resList.flatMap(r => (r.measurements || r.bearingMeasurements || [])).map((m: any) => ({
                            timestamp: m.timestamp,
                            station_id: m.stationId || m.station_id,
                            latitude: m.latitude,
                            longitude: m.longitude,
                            radioBearing: m.bearing || m.radioBearing,
                            confidence: m.confidence,
                            power: m.power || 0,
                            frequency: m.frequency,
                            doaArray: m.doaArray || [],
                            latency: m.latency || 0,
                            antenna_type: m.antennaType || m.antenna_type || 'UCA',
                            heading: m.heading || 0
                        } as BearingData)),
                        method: 'moving-aggregate',
                        qualityMetrics: {
                            gdop: resList.reduce((sum, r) => sum + (r.qualityMetrics?.gdop || 0), 0) / resList.length,
                            residualError: resList.reduce((sum, r) => sum + (r.qualityMetrics?.residualError || 0), 0) / resList.length,
                            crossAngle: resList.reduce((sum, r) => sum + (r.qualityMetrics?.crossAngle || 0), 0) / resList.length,
                        }
                    };
                    aggregatedResults.push(masterResult);
                });

                setLastResults(aggregatedResults);
                aggregatedResults.forEach(r => onResultSelect(r));
            } else {
                setAnalysisError("No triangulation solution found. Check bearing intersections.");
            }

        } catch (err: any) {
            setAnalysisError(err.message);
            setAnalysisError(err.message);
        } finally {
            setIsAnalyzing(false);
        }
    };

    const handleSaveSession = async () => {
        if (lastResults.length === 0) {
            alert("No triangulation results to save. Run triangulation first.");
            return;
        }

        const name = prompt("Enter a name for this session archive:", `Moving Session ${new Date().toLocaleTimeString()}`);
        if (!name) return;

        try {
            const res = await fetch(apiUrl('/api/save-moving-history'), {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify({
                    name,
                    results: lastResults,
                    bearings: accumulatedPoints.map(p => ({
                        timestamp: p.timestamp,
                        station_id: p.stationId,
                        latitude: p.latitude,
                        longitude: p.longitude,
                        radioBearing: p.bearing,
                        confidence: p.confidence,
                        frequency: p.frequency,
                        antenna_type: p.antennaType,
                        integration_time: p.integrationTime,
                        latency: p.latency,
                        callsign: p.callsign,
                        rx_status: p.rxStatus,
                        rxStatus: p.rxStatus,
                        rawLine: p.rawLine,
                        doaArray: p.doaArray
                    })),
                    stationCount: groups.length
                })
            });

            if (res.ok) {
                alert("Session saved to archive successfully.");
            } else {
                alert("Failed to save session.");
            }
        } catch (e) {
            console.error(e);
            alert("Error saving session.");
        }
    };


    return (
        <div className="w-full h-full glass-panel p-5 overflow-y-auto custom-scrollbar flex flex-col">
            {/* Header */}
            <div className="flex items-center justify-between mb-6">
                <h2 className="text-sm font-black text-white flex items-center tracking-[0.2em] uppercase">
                    <Crosshair className="mr-3 text-emerald-400" size={18} />
                    Moving Station
                </h2>
                {isSessionActive && (
                    <div className={`flex items-center gap-2 ${isRecording ? 'animate-pulse' : ''}`}>
                        <div className={`w-2 h-2 rounded-full ${isRecording ? 'bg-red-500' : 'bg-yellow-500'}`} />
                        <span className={`text-[10px] font-bold uppercase tracking-widest ${isRecording ? 'text-red-400' : 'text-yellow-400'}`}>
                            {isRecording ? 'Recording' : 'Paused'}
                        </span>
                    </div>
                )}
            </div>

            {/* Controls */}
            <div className="space-y-3 mb-6">
                {/* Station Selection */}
                <div className="bg-white/5 rounded-xl p-3 border border-white/10">
                    <label className="text-[10px] text-gray-400 font-bold uppercase tracking-widest block mb-1">Target Station</label>
                    <select
                        value={selectedStationId}
                        onChange={(e) => setSelectedStationId(e.target.value === 'ALL' ? 'ALL' : Number(e.target.value))}
                        disabled={isSessionActive}
                        className="w-full bg-black/40 border border-white/5 rounded-lg px-3 py-2 text-xs font-bold text-white focus:outline-none focus:ring-1 focus:ring-blue-500/50 uppercase tracking-widest"
                    >
                        <option value="ALL">All Available Stations</option>
                        {stations.map(s => (
                            <option key={s.station_id} value={s.station_id}>
                                {s.name} (ID: {s.station_id})
                            </option>
                        ))}
                    </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                    {!isSessionActive ? (
                        <button
                            onClick={startSession}
                            className="flex items-center justify-center p-4 rounded-xl font-bold uppercase tracking-widest text-xs transition-all bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/20 col-span-2"
                        >
                            <Play className="mr-2" size={16} fill="currentColor" /> Start New Session
                        </button>
                    ) : (
                        <>
                            <button
                                onClick={toggleRecording}
                                className={`flex items-center justify-center p-4 rounded-xl font-bold uppercase tracking-widest text-xs transition-all border ${isRecording
                                    ? 'bg-yellow-500/10 border-yellow-500/30 text-yellow-400 hover:bg-yellow-500/20'
                                    : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/20'
                                    }`}
                            >
                                {isRecording ? (
                                    <><Square className="mr-2" size={16} fill="currentColor" /> Pause</>
                                ) : (
                                    <><Play className="mr-2" size={16} fill="currentColor" /> Resume</>
                                )}
                            </button>

                            <button
                                onClick={resetSession}
                                className="flex items-center justify-center p-4 rounded-xl font-bold uppercase tracking-widest text-xs transition-all bg-red-500/10 border border-red-500/30 text-red-400 hover:bg-red-500/20"
                            >
                                <Trash2 className="mr-2" size={16} /> End & Reset
                            </button>
                        </>
                    )}
                </div>
            </div>

            {/* Stats */}
            <div className="grid grid-cols-2 gap-2 mb-6">
                <div className="bg-black/20 rounded-xl p-3 border border-white/5 text-center">
                    <div className="text-[10px] text-gray-500 font-bold uppercase tracking-widest mb-1">Captured Points</div>
                    <div className="text-xl font-mono font-black text-white">{accumulatedPoints.length}</div>
                </div>
                <div className="bg-black/20 rounded-xl p-3 border border-white/5 text-center">
                    <div className="text-[10px] text-gray-500 font-bold uppercase tracking-widest mb-1">Locations</div>
                    <div className="text-xl font-mono font-black text-blue-400">{groups.length}</div>
                </div>
            </div>

            {/* Group Configuration */}
            <div className="mb-6 p-4 bg-white/5 rounded-xl border border-white/5">
                {/* Auto/Manual Toggle */}
                <div className="flex items-center justify-between mb-3">
                    <span className="text-[10px] text-gray-400 font-bold uppercase tracking-widest">Grouping Mode</span>
                    <button
                        onClick={() => setIsAutoGrouping(!isAutoGrouping)}
                        className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-all ${isAutoGrouping
                            ? 'bg-blue-500/20 text-blue-300 border border-blue-500/30'
                            : 'bg-orange-500/20 text-orange-300 border border-orange-500/30'
                            }`}
                    >
                        {isAutoGrouping ? <Link size={12} /> : <Unlink size={12} />}
                        {isAutoGrouping ? 'Auto' : 'Manual'}
                    </button>
                </div>

                {isAutoGrouping && (
                    <>
                        <div className="flex items-center justify-between mb-2">
                            <span className="text-[10px] text-gray-400 font-bold uppercase tracking-widest">Auto-Group Radius</span>
                            <span className="text-xs font-mono text-blue-300">{groupingRadiusMeters}m</span>
                        </div>
                        <input
                            type="range"
                            min="5"
                            max="100"
                            step="5"
                            value={groupingRadiusMeters}
                            onChange={(e) => setGroupingRadiusMeters(Number(e.target.value))}
                            className="w-full h-1 bg-gray-700 rounded-lg appearance-none cursor-pointer accent-blue-500"
                        />
                    </>
                )}

                {!isAutoGrouping && selectedPointsForGrouping.size > 0 && (
                    <button
                        onClick={createManualGroup}
                        className="w-full mt-2 py-2 bg-orange-500/20 border border-orange-500/30 text-orange-300 rounded-lg text-[10px] font-bold uppercase tracking-widest hover:bg-orange-500/30 transition-all"
                    >
                        Create Group from {selectedPointsForGrouping.size} Selected
                    </button>
                )}
            </div>

            {/* Locations List with Bearings Grouped by Frequency */}
            <div className="flex-1 overflow-y-auto custom-scrollbar space-y-3 mb-6 min-h-[200px]">
                {groups.length === 0 ? (
                    <div className="h-full flex flex-col items-center justify-center text-gray-600 space-y-3 opacity-50">
                        <MapPin size={32} />
                        <p className="text-xs uppercase tracking-widest font-bold text-center px-8">
                            Start session and move physical station to collect data points
                        </p>
                    </div>
                ) : (
                    groups.map(group => {
                        const isExpanded = expandedGroups.has(group.id);
                        const freqGroups = groupPointsByFrequency(group.points);

                        return (
                            <div key={group.id} className="glass-card border-white/5 overflow-hidden">
                                {/* Group Header - Clickable to Expand */}
                                <div
                                    className="p-3 cursor-pointer hover:bg-white/5 transition-all"
                                    onClick={() => toggleGroupExpanded(group.id)}
                                >
                                    <div className="flex items-center justify-between mb-2">
                                        <div className="flex items-center gap-2">
                                            {isExpanded ?
                                                <ChevronDown size={14} className="text-blue-400" /> :
                                                <ChevronRight size={14} className="text-blue-400" />
                                            }
                                            <MapPin size={14} className="text-blue-400" />
                                            <span className="text-xs font-bold text-white">{group.name}</span>
                                        </div>
                                        <span className="text-[9px] font-mono text-gray-500">
                                            {group.points.length} samples
                                        </span>
                                    </div>
                                    <div className="flex items-center justify-between text-[9px] text-gray-500 font-mono tracking-tighter ml-7">
                                        <span>{group.latitude.toFixed(6)}, {group.longitude.toFixed(6)}</span>
                                        <div className="flex gap-1.5">
                                            {group.areaSqMeters !== undefined && group.areaSqMeters > 0 && (
                                                <span className="text-blue-400 font-bold bg-blue-500/10 px-1 rounded border border-blue-500/20">
                                                    {group.areaSqMeters.toLocaleString(undefined, { maximumFractionDigits: 0 })} m²
                                                </span>
                                            )}
                                            {group.enclosingRadiusMeters !== undefined && group.enclosingRadiusMeters > 0 && (
                                                <span className="text-emerald-400 font-bold bg-emerald-500/10 px-1 rounded border border-emerald-500/20">
                                                    R: {group.enclosingRadiusMeters.toFixed(0)}m
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                    <div className="mt-2 ml-7 flex flex-wrap gap-1">
                                        {Array.from(freqGroups.keys()).map(f => (
                                            <span key={f} className="text-[9px] px-1.5 py-0.5 bg-blue-500/10 text-blue-300 rounded border border-blue-500/20">
                                                {(f / 1e6).toFixed(3)} MHz ({freqGroups.get(f)?.length || 0})
                                            </span>
                                        ))}
                                    </div>
                                </div>

                                {/* Expanded: Show Bearings Grouped by Frequency/Transmitter */}
                                {isExpanded && (
                                    <div className="border-t border-white/5 bg-black/20">
                                        {Array.from(freqGroups.entries()).map(([freq, points]) => (
                                            <div key={freq} className="p-3 border-b border-white/5 last:border-b-0">
                                                <div className="flex items-center gap-2 mb-2">
                                                    <div className="w-2 h-2 rounded-full bg-emerald-500" />
                                                    <span className="text-[10px] font-bold text-emerald-300 uppercase tracking-wider">
                                                        Transmitter @ {(freq / 1e6).toFixed(3)} MHz
                                                    </span>
                                                </div>
                                                <div className="ml-4 space-y-1">
                                                    {points.map((p, idx) => (
                                                        <div
                                                            key={p.id}
                                                            className={`flex items-center justify-between text-[9px] p-1.5 rounded ${!isAutoGrouping && selectedPointsForGrouping.has(p.id)
                                                                ? 'bg-orange-500/20 border border-orange-500/30'
                                                                : 'bg-white/5'
                                                                }`}
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                if (!isAutoGrouping) {
                                                                    setSelectedPointsForGrouping(prev => {
                                                                        const next = new Set(prev);
                                                                        if (next.has(p.id)) {
                                                                            next.delete(p.id);
                                                                        } else {
                                                                            next.add(p.id);
                                                                        }
                                                                        return next;
                                                                    });
                                                                }
                                                            }}
                                                        >
                                                            <div className="flex items-center gap-2">
                                                                <span className="text-gray-500">#{idx + 1}</span>
                                                                <span className="font-mono text-white">
                                                                    {p.bearing.toFixed(1)}°
                                                                </span>
                                                            </div>
                                                            <div className="flex items-center gap-3">
                                                                <span className={`px-1 rounded ${p.confidence > 0.7 ? 'bg-green-500/20 text-green-300' :
                                                                    p.confidence > 0.4 ? 'bg-yellow-500/20 text-yellow-300' :
                                                                        'bg-red-500/20 text-red-300'
                                                                    }`}>
                                                                    {(p.confidence * 100).toFixed(0)}%
                                                                </span>
                                                                <span className="text-gray-600">
                                                                    {new Date(p.timestamp).toLocaleTimeString()}
                                                                </span>
                                                            </div>
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        );
                    })
                )}
            </div>

            {/* Action Buttons */}
            <div className="flex gap-3">
                <button
                    onClick={() => onStartPlayback?.(lastResults)}
                    disabled={lastResults.length === 0}
                    className="flex-1 py-4 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-400 rounded-xl font-bold uppercase tracking-widest text-xs disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center transition-all"
                >
                    <Play className="mr-2" size={16} fill="currentColor" /> Playback
                </button>

                <button
                    onClick={performTriangulationFixed}
                    disabled={isAnalyzing || groups.length < 2}
                    className="flex-1 py-4 bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 text-white rounded-xl font-bold uppercase tracking-widest text-xs shadow-xl shadow-blue-900/20 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center transition-all"
                >
                    {isAnalyzing ? (
                        <><Activity className="mr-2 animate-spin" size={16} /> Computing...</>
                    ) : (
                        <><Upload className="mr-2" size={16} /> Triangulate</>
                    )}
                </button>

                <button
                    onClick={handleSaveSession}
                    disabled={lastResults.length === 0}
                    className="w-1/4 py-4 bg-white/5 hover:bg-white/10 border border-white/10 text-white rounded-xl font-bold uppercase tracking-widest text-xs disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center transition-all"
                >
                    <Upload className="mr-2" size={14} /> Save
                </button>
            </div>

            {analysisError && (
                <div className="mt-4 p-3 bg-red-500/10 border border-red-500/20 rounded-xl text-red-400 text-xs font-bold text-center animate-shake">
                    {analysisError}
                </div>
            )}

        </div>
    );
};

export default MovingStation;
