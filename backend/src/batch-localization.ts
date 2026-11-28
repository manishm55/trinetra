import { AlignedEvent } from './csv-batch-processor';
import { TriangulationEngine } from './triangulation';
import { BearingData, Station } from './types';
import * as turf from '@turf/turf';

export interface LocalizationResult {
    eventTimestamp: number;
    frequency: number;
    estimatedLocation: { latitude: number; longitude: number };
    confidence: number;
    errorRadius: number;
    ellipseMajor?: number;
    ellipseMinor?: number;
    ellipseOrientation?: number;
    stationsUsed: number[];
    method: 'triangulation';
    qualityMetrics: {
        gdop: number;
        residualError: number;
        crossAngle: number;
    };
    areaSqMeters?: number;
    enclosingRadiusMeters?: number;
    bearingLines: Array<{
        stationId: number;
        stationLat: number;
        stationLon: number;
        bearing: number;
    }>;
    measurements: BearingData[];
    individualFixes: Array<{
        timestamp: number;
        latitude: number;
        longitude: number;
        confidence: number;
        stations: string[];
        qualityMetrics?: {
            gdop: number;
            residualError: number;
            crossAngle: number;
        };
        bearingLines: Array<{
            stationId: number;
            stationLat: number;
            stationLon: number;
            bearing: number;
        }>;
        measurements: BearingData[];
        areaSqMeters?: number;
        enclosingRadiusMeters?: number;
    }>;
    stationNames: string[];
}

export interface LocalizationConfig {
    method: 'geometric' | 'least-squares' | 'both';
    gridRadiusKm: number;
    gridSize: number;
    minCrossAngle: number;
    syncWindowMs: number;
    baseSigma?: number;
}

/**
 * Engine for processing batched, time-aligned bearing events into localization results.
 * This engine handles the conversion of raw CSV row data into structured Station and Bearing objects
 * suitable for the core TriangulationEngine.
 */
export class BatchLocalizationEngine {
    private engine: TriangulationEngine;
    private config: LocalizationConfig;

    constructor(config?: Partial<LocalizationConfig>) {
        this.engine = new TriangulationEngine();
        this.config = {
            method: config?.method ?? 'geometric',
            gridRadiusKm: config?.gridRadiusKm ?? 50,
            gridSize: config?.gridSize ?? 200,
            minCrossAngle: config?.minCrossAngle ?? 5,
            syncWindowMs: config?.syncWindowMs ?? 1000, // Default to 1000ms for robust field alignment
            baseSigma: 0.5
        };
    }

    /**
     * Processes a list of time-aligned events (snapshots) and attempts to localize each one.
     * 
     * @param events List of AlignedEvent objects, each containing measurements from multiple stations at a specific time/frequency.
     * @returns Array of successfully localized results.
     */
    async processEvents(events: AlignedEvent[]): Promise<LocalizationResult[]> {
        const results: LocalizationResult[] = [];
        let processedCount = 0;

        for (const event of events) {
            const result = this.localizeEvent(event);
            if (result) {
                results.push(result);
            }

            processedCount++;
            // Yield to event loop every 20 bursts to prevent hanging
            if (processedCount % 20 === 0) {
                await new Promise(resolve => setImmediate(resolve));
                console.log(`[BatchLocalizationEngine] Processed ${processedCount}/${events.length} bursts...`);
            }
        }
        return results;
    }

    localizeEvent(event: AlignedEvent): LocalizationResult | null {
        if (event.measurements.length < 2) return null;

        const stations: Station[] = [];
        const uniqueStationIds = new Set<number>();
        const usedMeasurements = new Set<any>();

        // First pass: collect unique stations
        for (const m of event.measurements) {
            if (!uniqueStationIds.has(m.stationId)) {
                stations.push({
                    station_id: m.stationId,
                    name: m.stationName,
                    latitude: m.latitude,
                    longitude: m.longitude,
                    heading: m.heading || 0,
                    active: true,
                    freq: m.frequency,
                    antenna_type: 'UCA',
                    calibration_offset_deg: 0,
                    apikey: 'BATCH',
                    group_id: 0
                });
                uniqueStationIds.add(m.stationId);
            }
        }

        // Need at least 2 unique stations for triangulation
        if (stations.length < 2) return null;

        // Time-Sync Matrix: Break the parent burst into discrete clusters.
        // Dynamic window size based on user configuration (defaults to 1000ms).
        const roundingWindow = this.config.syncWindowMs;
        const timeMap = new Map<number, AlignedEvent>();

        for (const m of event.measurements) {
            const timeKey = Math.round(m.timestamp / roundingWindow) * roundingWindow;
            if (!timeMap.has(timeKey)) {
                timeMap.set(timeKey, {
                    ...event,
                    measurements: [],
                    referenceTimestamp: timeKey
                });
            }
            timeMap.get(timeKey)!.measurements.push(m);
        }

        const microFixes: Array<{
            timestamp: number;
            latitude: number;
            longitude: number;
            confidence: number;
            stations: string[];
            errorRadius: number;
            ellipseOrientation: number;
            areaSqMeters?: number;
            enclosingRadiusMeters?: number;
            qualityMetrics?: {
                gdop: number;
                residualError: number;
                crossAngle: number;
            };
            bearingLines: Array<{
                stationId: number;
                stationLat: number;
                stationLon: number;
                bearing: number;
            }>;
            measurements?: BearingData[];
        }> = [];

        const validWindows: number[] = Array.from(timeMap.keys()).filter(timeKey => {
            const windowStationIds = new Set<number>(timeMap.get(timeKey)!.measurements.map(m => m.stationId));
            return windowStationIds.size >= 2;
        }).sort((a, b) => a - b);

        // Generate intersection for all valid windows to support high-fidelity playback
        let sampledWindows = validWindows;

        // PHASE 1: Fast Geometric Sampling (Zero Grid-Scan)
        for (const timeKey of sampledWindows) {
            const subEvent = timeMap.get(timeKey)!;

            // CRITICAL: Deduplicate to ONE measurement per station per window.
            // If a station has multiple measurements in one window, keep the highest confidence one.
            // Without this, two bearings from the same station can falsely "intersect" each other.
            const bestPerStation = new Map<number, typeof subEvent.measurements[0]>();
            for (const m of subEvent.measurements) {
                const existing = bestPerStation.get(m.stationId);
                if (!existing || (m.confidence || 0) > (existing.confidence || 0)) {
                    bestPerStation.set(m.stationId, m);
                }
            }
            const dedupedMeasurements = Array.from(bestPerStation.values());

            // Need at least 2 unique stations for an intersection
            if (dedupedMeasurements.length < 2) continue;

            const subStationData = dedupedMeasurements.map(m => ({
                point: turf.point([m.longitude, m.latitude]),
                bearing: m.calibratedBearing,
                confidenceFactor: m.confidence || 0.5
            }));

            // Using the new fast linear intersection method instead of compute()
            const intersections = this.engine.getLinearIntersections(subStationData);

            if (intersections.length > 0) {
                // MARK MEASUREMENTS AS USED: 
                // ONLY those bearings that resulted in a valid intersection (micro-fix)
                // Indices reference dedupedMeasurements (one-per-station)
                const validIndicesInWindow = new Set<number>();
                intersections.forEach(inter => {
                    validIndicesInWindow.add(inter.indices[0]);
                    validIndicesInWindow.add(inter.indices[1]);
                });

                validIndicesInWindow.forEach(idx => {
                    usedMeasurements.add(dedupedMeasurements[idx]);
                });

                // Robust Medoid center of intersections
                let lat = intersections[0].point[1];
                let lon = intersections[0].point[0];
                if (intersections.length > 1) {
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
                    const medoid = intersections[bestIdx];
                    let clusterTotalW = 0, clusterSumLat = 0, clusterSumLon = 0;
                    for (const inter of intersections) {
                        const dLat = (inter.point[1] - medoid.point[1]) * 111320;
                        const dLon = (inter.point[0] - medoid.point[0]) * 111320 * Math.cos(medoid.point[1] * Math.PI / 180);
                        if (Math.hypot(dLat, dLon) <= 5000) {
                            clusterSumLat += inter.point[1] * inter.weight;
                            clusterSumLon += inter.point[0] * inter.weight;
                            clusterTotalW += inter.weight;
                        }
                    }
                    if (clusterTotalW > 0) {
                        lat = clusterSumLat / clusterTotalW;
                        lon = clusterSumLon / clusterTotalW;
                    } else {
                        lat = medoid.point[1];
                        lon = medoid.point[0];
                    }
                }

                const actualFixTimestamp = dedupedMeasurements.reduce((sum, m) => sum + m.timestamp, 0) / dedupedMeasurements.length;

                // Only use the valid measurements for GDOP calculation in this window
                const validMeasurementsInWindow = dedupedMeasurements.filter((_, idx) => validIndicesInWindow.has(idx));

                const microGDOP = this.engine.computeGDOP(lat, lon, validMeasurementsInWindow.map(m => ({
                    point: turf.point([m.longitude, m.latitude]),
                    bearing: m.calibratedBearing,
                    sigma: 1.0,
                    weight: 1.0,
                    confidence: m.confidence || 50
                })));

                const { areaSqMeters, enclosingRadiusMeters } = TriangulationEngine.calculateGeometricMetrics(
                    intersections.length > 1
                        ? intersections.map(inter => ({ latitude: inter.point[1], longitude: inter.point[0] }))
                        : [{ latitude: lat, longitude: lon }]
                );

                microFixes.push({
                    timestamp: actualFixTimestamp,
                    latitude: lat,
                    longitude: lon,
                    confidence: 50, // Coarse confidence for micro-fixes
                    stations: Array.from(new Set(validMeasurementsInWindow.map(m => stations.find(s => s.station_id === m.stationId)?.name || "Unknown"))),
                    errorRadius: enclosingRadiusMeters || 100,
                    ellipseOrientation: 0,
                    areaSqMeters: areaSqMeters || 0,
                    enclosingRadiusMeters: enclosingRadiusMeters || 0,
                    qualityMetrics: {
                        gdop: microGDOP.gdop,
                        residualError: microGDOP.residualError,
                        crossAngle: microGDOP.minCrossAngle
                    },
                    bearingLines: validMeasurementsInWindow.map(m => ({
                        stationId: m.stationId,
                        stationLat: m.latitude,
                        stationLon: m.longitude,
                        bearing: m.calibratedBearing
                    })),
                    measurements: validMeasurementsInWindow.map(m => this.mapToBearingData(m))
                });
            }
        }

        if (microFixes.length === 0) return null;

        // PHASE 2: Single High-Precision Master Scan
        // 2a. IDENTIFY OUTLIERS: Remove "jumpy" bearings that deviate significantly from a station's average in this burst.
        const cleanedMeasurements = this.filterOutlierBearings(Array.from(usedMeasurements));

        // 2b. ALIGNMENT SEED: Use the geometric medoid of micro-fixes as the robust starting point for Phase 2.
        let avgLat = microFixes[0].latitude;
        let avgLon = microFixes[0].longitude;
        if (microFixes.length > 1) {
            let bestDistSum = Infinity;
            let bestIdx = 0;
            for (let i = 0; i < microFixes.length; i++) {
                let distSum = 0;
                for (let j = 0; j < microFixes.length; j++) {
                    if (i === j) continue;
                    const dLat = (microFixes[i].latitude - microFixes[j].latitude) * 111320;
                    const dLon = (microFixes[i].longitude - microFixes[j].longitude) * 111320 * Math.cos(microFixes[i].latitude * Math.PI / 180);
                    distSum += Math.hypot(dLat, dLon);
                }
                if (distSum < bestDistSum) {
                    bestDistSum = distSum;
                    bestIdx = i;
                }
            }
            avgLat = microFixes[bestIdx].latitude;
            avgLon = microFixes[bestIdx].longitude;
        }

        // 2c. ONLY use deduplicated measurements that successfully contributed to a micro-fix & survived outlier pruning
        const allBurstMeasurements: BearingData[] = cleanedMeasurements.map(m => this.mapToBearingData(m));

        // 2d. High-precision scan starting from the micro-fix consensus center
        const masterResult = this.engine.compute(allBurstMeasurements, stations, event.frequency, {
            gridRadiusKm: Math.min(this.config.gridRadiusKm || 50, 10.0),
            gridSize: this.config.gridSize,
            baseSigma: this.config.baseSigma,
            minCrossAngle: this.config.minCrossAngle,
            seedLocation: { latitude: avgLat, longitude: avgLon },
            batchMode: true
        });

        if (!masterResult || !masterResult.estimatedLocation) return null;

        // Return all micro-fixes for high-fidelity playback without downsampling
        let displayFixes = [...microFixes].sort((a, b) => a.timestamp - b.timestamp);

        const { areaSqMeters, enclosingRadiusMeters } = TriangulationEngine.calculateGeometricMetrics(
            displayFixes.map(f => ({ latitude: f.latitude, longitude: f.longitude }))
        );

        const individualFixesOut = displayFixes.map(f => ({
            timestamp: f.timestamp,
            latitude: f.latitude,
            longitude: f.longitude,
            confidence: f.confidence,
            stations: f.stations,
            qualityMetrics: f.qualityMetrics,
            bearingLines: f.bearingLines,
            measurements: f.measurements || [],
            areaSqMeters: f.areaSqMeters,
            enclosingRadiusMeters: f.enclosingRadiusMeters
        }));

        // Respect station-level outlier pruning performed by TriangulationEngine.compute()
        const survivingStationSet = new Set<number>(masterResult.stationsUsed);
        const survivingMeasurements = cleanedMeasurements.filter(m => survivingStationSet.has(m.stationId));

        const finalStationsUsed = Array.from(new Set(survivingMeasurements.map(m => m.stationId)));
        const finalStationNames = Array.from(new Set(survivingMeasurements.map(m => {
            const s = stations.find(st => st.station_id === m.stationId);
            return s ? s.name : (m.stationName || `ID-${m.stationId}`);
        })));

        return {
            eventTimestamp: event.referenceTimestamp,
            frequency: event.frequency,
            estimatedLocation: masterResult.estimatedLocation,
            confidence: masterResult.confidence,
            errorRadius: masterResult.errorRadius || 0,
            ellipseOrientation: masterResult.ellipseOrientation || 0,
            stationsUsed: finalStationsUsed,
            method: 'triangulation',
            qualityMetrics: masterResult.qualityMetrics ? {
                gdop: masterResult.qualityMetrics.gdop,
                residualError: masterResult.qualityMetrics.residualError,
                crossAngle: (masterResult.qualityMetrics as any).minCrossAngle || (masterResult.qualityMetrics as any).crossAngle || 0
            } : {
                gdop: 1,
                residualError: 0,
                crossAngle: 0
            },
            // Filtered bearing lines: only show what survived both burst & engine outlier pruning
            bearingLines: survivingMeasurements.map(m => ({
                stationId: m.stationId,
                stationLat: m.latitude,
                stationLon: m.longitude,
                bearing: m.calibratedBearing
            })),
            areaSqMeters,
            enclosingRadiusMeters,
            measurements: survivingMeasurements.map(m => this.mapToBearingData(m)),
            individualFixes: individualFixesOut,
            stationNames: finalStationNames
        };
    }

    /**
     * Map internal ParsedMeasurement to the public BearingData interface.
     */
    private mapToBearingData(m: any): BearingData {
        return {
            timestamp: m.timestamp,
            station_id: m.stationId,
            latitude: m.latitude,
            longitude: m.longitude,
            radioBearing: m.bearing, // raw
            confidence: m.confidence,
            power: m.power,
            frequency: m.frequency,
            doaArray: m.doaArray,
            heading: m.heading,
            antenna_type: (m.antennaType === 'ULA' || m.antennaType === 'Custom') ? m.antennaType : 'UCA',
            latency: m.latency,
            integration_time: m.integrationTime,
            callsign: m.callsign,
            rx_status: m.rxStatus,
            raw_line: m.rawLine
        };
    }

    /**
     * Identifies and excludes outlier bearings by analyzing the circular distribution
     * of each station's measurements within a burst.
     */
    private filterOutlierBearings(measurements: any[], thresholdDeg: number = 15): any[] {
        if (measurements.length < 3) return measurements;

        const byStation = new Map<number, any[]>();
        for (const m of measurements) {
            if (!byStation.has(m.stationId)) byStation.set(m.stationId, []);
            byStation.get(m.stationId)!.push(m);
        }

        const filtered: any[] = [];
        for (const [stationId, stationMs] of byStation.entries()) {
            // Requirement for outlier detection: at least 3 samples per station.
            if (stationMs.length < 3) {
                filtered.push(...stationMs);
                continue;
            }

            // Calculate the circular average for this station's burst data using calibrated bearings
            const angles = stationMs.map(m => m.calibratedBearing ?? m.bearing);
            const mean = TriangulationEngine.calculateCircularMean(angles);

            for (const m of stationMs) {
                const angle = m.calibratedBearing ?? m.bearing;
                const diff = TriangulationEngine.angularDifference(angle, mean);
                if (diff <= thresholdDeg) {
                    filtered.push(m);
                } else {
                    console.log(`[BatchLocalization] EXCLUDED OUTLIER bearing ${angle.toFixed(1)}° from Station ${stationId} (Mean: ${mean.toFixed(1)}°, Diff: ${diff.toFixed(1)}°)`);
                }
            }
        }

        return filtered;
    }
}

export default BatchLocalizationEngine;
