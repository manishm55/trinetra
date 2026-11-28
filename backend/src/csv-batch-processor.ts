/**
 * CSV Batch Processor for KrakenSDR Log Files
 * 
 * Handles multi-file upload, parsing, time alignment, and frequency matching
 * for batch transmitter localization.
 */

import { BearingData, Station } from './types';

// ============================================================================
// Types
// ============================================================================

export interface BatchUploadFile {
    filename: string;
    stationId?: number;       // Optional override
    stationName: string;      // From file or user input  
    latitude?: number;        // GPS override (required if log has 0,0)
    longitude?: number;       // GPS override
    heading?: number;         // Heading override
    content: string;          // Raw CSV content
}

export interface ParsedMeasurement {
    timestamp: number;        // Epoch ms
    stationId: number;
    stationName: string;
    latitude: number;
    longitude: number;
    bearing: number;          // Raw bearing from log
    calibratedBearing: number;// Bearing adjusted for heading + calibration
    confidence: number;       // 0-10 scale
    power: number;            // dB
    frequency: number;        // Hz
    heading: number;
    antennaType: string;
    integrationTime: number;
    latency: number;
    callsign: string;
    rxStatus: string[];
    doaArray: number[];
    rawLine?: string;         // The original log line
}

export interface AlignedEvent {
    referenceTimestamp: number; // Reference timestamp for the event
    frequency: number;
    measurements: ParsedMeasurement[];
}

export interface BatchProcessConfig {
    timeToleranceMs: number;    // Time window for grouping (default 100ms)
    freqToleranceHz: number;    // Frequency matching tolerance (default 1000 Hz)
    minConfidence: number;      // Minimum confidence threshold (0-10)
    minStations: number;        // Minimum stations required (default 2)
    averageBearings: boolean;   // Average multiple bearings per station in window
    averageWindowMs?: number;   // Window for averaging (default same as timeToleranceMs)
    noArchive?: boolean;        // Prevent saving to database (useful for preview/moving station)
}

export interface BatchProcessResult {
    events: AlignedEvent[];
    stats: {
        totalMeasurements: number;
        validMeasurements: number;
        skippedLowConfidence: number;
        skippedNoCoords: number;
        alignedEvents: number;
        uniqueFrequencies: number;
        uniqueStations: number;
        timeRange: { start: number; end: number };
    };
    errors: string[];
}

// ============================================================================
// CSV Batch Processor Class
// ============================================================================

export class CSVBatchProcessor {
    private config: BatchProcessConfig;

    constructor(config?: Partial<BatchProcessConfig>) {
        this.config = {
            timeToleranceMs: config?.timeToleranceMs ?? 100,
            freqToleranceHz: config?.freqToleranceHz ?? 1000,
            minConfidence: config?.minConfidence ?? 1,
            minStations: config?.minStations ?? 2,
            averageBearings: config?.averageBearings ?? false,
            averageWindowMs: config?.averageWindowMs ?? config?.timeToleranceMs ?? 100,
        };
    }

    /**
     * Parse multiple CSV files and align measurements by time and frequency
     */
    process(files: BatchUploadFile[]): BatchProcessResult {
        const errors: string[] = [];
        const allMeasurements: ParsedMeasurement[] = [];

        let totalMeasurements = 0;
        let skippedLowConfidence = 0;
        let skippedNoCoords = 0;

        // Step 1: Parse all files
        for (const file of files) {
            try {
                const measurements = this.parseFile(file);
                totalMeasurements += measurements.total;
                skippedLowConfidence += measurements.skippedLowConfidence;
                skippedNoCoords += measurements.skippedNoCoords;
                allMeasurements.push(...measurements.valid);
            } catch (err) {
                errors.push(`Error parsing ${file.filename}: ${err instanceof Error ? err.message : String(err)}`);
            }
        }

        if (allMeasurements.length === 0) {
            return {
                events: [],
                stats: {
                    totalMeasurements,
                    validMeasurements: 0,
                    skippedLowConfidence,
                    skippedNoCoords,
                    alignedEvents: 0,
                    uniqueFrequencies: 0,
                    uniqueStations: 0,
                    timeRange: { start: 0, end: 0 },
                },
                errors,
            };
        }

        // Step 2: Group by frequency
        const frequencyGroups = this.groupByFrequency(allMeasurements);

        // Step 3: Align by time within each frequency group
        const alignedEvents: AlignedEvent[] = [];

        for (const [freq, measurements] of frequencyGroups) {
            const events = this.alignByTime(measurements, freq);
            alignedEvents.push(...events);
        }

        // Step 4: Filter events with minimum stations
        const validEvents = alignedEvents.filter(
            (event) => this.getUniqueStationCount(event.measurements) >= this.config.minStations
        );

        // Collect stats
        const uniqueStationIds = new Set(allMeasurements.map((m) => m.stationId));
        const timestamps = allMeasurements.map((m) => m.timestamp);

        return {
            events: validEvents,
            stats: {
                totalMeasurements,
                validMeasurements: allMeasurements.length,
                skippedLowConfidence,
                skippedNoCoords,
                alignedEvents: validEvents.length,
                uniqueFrequencies: frequencyGroups.size,
                uniqueStations: uniqueStationIds.size,
                timeRange: {
                    start: Math.min(...timestamps),
                    end: Math.max(...timestamps),
                },
            },
            errors,
        };
    }

    /**
     * Parse a single CSV file into measurements
     */
    private parseFile(file: BatchUploadFile): {
        valid: ParsedMeasurement[];
        total: number;
        skippedLowConfidence: number;
        skippedNoCoords: number;
    } {
        const lines = file.content.split(/\r?\n/).filter((line) => line.trim().length > 0);
        const measurements: ParsedMeasurement[] = [];
        let skippedLowConfidence = 0;
        let skippedNoCoords = 0;

        for (const line of lines) {
            const parsed = this.parseLine(line, file);

            if (!parsed) continue;

            // Check coordinates
            if (parsed.latitude === 0 && parsed.longitude === 0) {
                skippedNoCoords++;
                continue;
            }

            // Check confidence
            if (parsed.confidence < this.config.minConfidence) {
                skippedLowConfidence++;
                continue;
            }

            measurements.push(parsed);
        }

        return {
            valid: measurements,
            total: lines.length,
            skippedLowConfidence,
            skippedNoCoords,
        };
    }

    /**
     * Parse a single log line (KrakenSDR format)
     */
    private parseLine(line: string, file: BatchUploadFile): ParsedMeasurement | null {
        try {
            const fields = line.split(',').map((f) => f.trim());

            // KrakenSDR format requires at least 18 fields
            if (fields.length < 18) {
                return null;
            }

            const rawTimestamp = parseFloat(fields[0]);
            if (isNaN(rawTimestamp)) return null;
            const timestamp = rawTimestamp < 100000000000 ? Math.round(rawTimestamp * 1000) : Math.round(rawTimestamp);

            const bearing = parseFloat(fields[1]);
            const confidenceRaw = parseFloat(fields[2]);
            const confidence = confidenceRaw; // Scale 0-1 to 0-10

            const power = parseFloat(fields[3]);
            const frequency = parseInt(fields[4]);

            const logStationName = fields[5]?.trim() || file.stationName;

            // Use log values or overrides
            let latitude = parseFloat(fields[8]) || 0;
            let longitude = parseFloat(fields[9]) || 0;
            let heading = parseFloat(fields[10]) || 0;

            // Parse heading source
            const headingSource = fields[12];
            if (headingSource === 'Compass') {
                heading = parseFloat(fields[11]) || heading;
            }

            // Apply explicit file overrides after parsing log heading so user override takes precedence
            if (file.latitude !== undefined && file.longitude !== undefined) {
                latitude = file.latitude;
                longitude = file.longitude;
            }
            if (file.heading !== undefined) {
                heading = file.heading;
            }

            // Generate station ID from name if not provided
            const stationId = file.stationId ?? this.hashStationName(file.stationName);

            // Calculate calibrated bearing (raw + heading), wrapped cleanly to [0, 360)
            const calibratedBearing = (((bearing + heading) % 360) + 360) % 360;

            // Extra fields for fidelity (matching LogParser schema)
            const antennaType = fields[6] || 'UCA';
            const integrationTime = parseInt(fields[13]) || 0;
            const latency = parseInt(fields[14]) || 0;
            const callsign = fields[7] || 'NOCALL';
            const rxStatus = fields.slice(13, 17).filter(Boolean);

            // Parse DOA array
            const doaArray: number[] = [];
            for (let i = 17; i < fields.length; i++) {
                const val = parseFloat(fields[i]);
                if (!isNaN(val)) doaArray.push(val);
            }

            return {
                timestamp,
                stationId,
                stationName: file.stationName || logStationName,
                latitude,
                longitude,
                bearing,
                calibratedBearing,
                confidence,
                power,
                frequency,
                heading,
                antennaType,
                integrationTime,
                latency,
                callsign,
                rxStatus,
                doaArray,
                rawLine: line
            };
        } catch (err) {
            return null;
        }
    }

    /**
     * Group measurements by frequency with tolerance
     */
    private groupByFrequency(measurements: ParsedMeasurement[]): Map<number, ParsedMeasurement[]> {
        const groups = new Map<number, ParsedMeasurement[]>();

        // Sort by frequency
        const sorted = [...measurements].sort((a, b) => a.frequency - b.frequency);

        for (const m of sorted) {
            let added = false;

            // Check if this measurement belongs to an existing frequency group
            for (const [freq, group] of groups) {
                if (Math.abs(m.frequency - freq) <= this.config.freqToleranceHz) {
                    group.push(m);
                    added = true;
                    break;
                }
            }

            if (!added) {
                groups.set(m.frequency, [m]);
            }
        }

        return groups;
    }

    /**
     * Align measurements by time within a frequency group
     */
    private alignByTime(measurements: ParsedMeasurement[], frequency: number): AlignedEvent[] {
        if (measurements.length === 0) return [];

        // Sort by timestamp
        const sorted = [...measurements].sort((a, b) => a.timestamp - b.timestamp);
        const events: AlignedEvent[] = [];

        let currentEvent: AlignedEvent = {
            referenceTimestamp: sorted[0].timestamp,
            frequency,
            measurements: [sorted[0]],
        };

        for (let i = 1; i < sorted.length; i++) {
            const m = sorted[i];
            const timeDiff = m.timestamp - currentEvent.referenceTimestamp;

            if (timeDiff <= this.config.timeToleranceMs) {
                // Add to current event
                currentEvent.measurements.push(m);
            } else {
                // Start new event
                if (currentEvent.measurements.length > 0) {
                    events.push(this.processEvent(currentEvent));
                }
                currentEvent = {
                    referenceTimestamp: m.timestamp,
                    frequency,
                    measurements: [m],
                };
            }
        }

        // Don't forget the last event
        if (currentEvent.measurements.length > 0) {
            events.push(this.processEvent(currentEvent));
        }

        return events;
    }

    /**
     * Process an event (optionally average bearings per station)
     */
    private processEvent(event: AlignedEvent): AlignedEvent {
        if (!this.config.averageBearings) {
            return event;
        }

        // Group by station and average
        const stationGroups = new Map<number, ParsedMeasurement[]>();
        for (const m of event.measurements) {
            const group = stationGroups.get(m.stationId) || [];
            group.push(m);
            stationGroups.set(m.stationId, group);
        }

        const averaged: ParsedMeasurement[] = [];
        for (const [stationId, group] of stationGroups) {
            if (group.length === 1) {
                averaged.push(group[0]);
            } else {
                averaged.push(this.averageMeasurements(group));
            }
        }

        return {
            ...event,
            measurements: averaged,
        };
    }

    /**
     * Average multiple measurements from the same station
     */
    private averageMeasurements(measurements: ParsedMeasurement[]): ParsedMeasurement {
        const n = measurements.length;
        const base = measurements[0];

        // Circular mean for bearings
        let sinSum = 0;
        let cosSum = 0;
        let confidenceSum = 0;
        let powerSum = 0;

        for (const m of measurements) {
            const rad = (m.calibratedBearing * Math.PI) / 180;
            sinSum += Math.sin(rad);
            cosSum += Math.cos(rad);
            confidenceSum += m.confidence;
            powerSum += m.power;
        }

        const avgBearingRad = Math.atan2(sinSum / n, cosSum / n);
        let avgBearing = (avgBearingRad * 180) / Math.PI;
        if (avgBearing < 0) avgBearing += 360;

        return {
            ...base,
            calibratedBearing: avgBearing,
            bearing: (((avgBearing - base.heading) % 360) + 360) % 360, // Approximate raw wrapped to [0, 360)
            confidence: confidenceSum / n,
            power: powerSum / n,
            timestamp: base.timestamp, // Keep original timestamp of the primary measurement for consistency
        };
    }

    /**
     * Count unique stations in a measurement array
     */
    private getUniqueStationCount(measurements: ParsedMeasurement[]): number {
        return new Set(measurements.map((m) => m.stationId)).size;
    }

    /**
     * Simple hash function for station name to ID
     */
    private hashStationName(name: string): number {
        let hash = 0;
        for (let i = 0; i < name.length; i++) {
            const char = name.charCodeAt(i);
            hash = ((hash << 5) - hash) + char;
            hash = hash & hash; // Convert to 32-bit integer
        }
        return Math.abs(hash) % 1000000;
    }

    /**
     * Get unique frequencies from events
     */
    static getUniqueFrequencies(events: AlignedEvent[]): number[] {
        return [...new Set(events.map((e) => e.frequency))].sort((a, b) => a - b);
    }

    /**
     * Filter events by frequency
     */
    static filterByFrequency(
        events: AlignedEvent[],
        frequency: number,
        tolerance: number = 1000
    ): AlignedEvent[] {
        return events.filter((e) => Math.abs(e.frequency - frequency) <= tolerance);
    }

    /**
     * Filter events by time range
     */
    static filterByTimeRange(
        events: AlignedEvent[],
        start: number,
        end: number
    ): AlignedEvent[] {
        return events.filter(
            (e) => e.referenceTimestamp >= start && e.referenceTimestamp <= end
        );
    }
}

export default CSVBatchProcessor;
