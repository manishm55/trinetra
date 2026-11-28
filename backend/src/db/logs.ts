import sqlite3 from 'sqlite3';
import { BearingData } from '../types';
import { encodeGeohash } from '../utils/geohash';

export const logLocalization = (db: sqlite3.Database, result: any, writeLock: any): Promise<number> => {
    return writeLock.runExclusive(async () => {
        const run = (sql: string, params: any[] = []) => new Promise<number>((resolve, reject) => {
            db.run(sql, params, function (this: any, err) {
                if (err) reject(err);
                else resolve(this.lastID);
            });
        });

        const query = (sql: string, params: any[] = []) => new Promise<any[]>((resolve, reject) => {
            db.all(sql, params, (err, rows) => {
                if (err) reject(err);
                else resolve(rows);
            });
        });

        const queryOne = (sql: string, params: any[] = []) => new Promise<any>((resolve, reject) => {
            db.get(sql, params, (err, row) => {
                if (err) reject(err);
                else resolve(row || null);
            });
        });

        try {
            const stationRows = await query('SELECT station_id, name, heading, antenna_type, calibration_offset_deg FROM stations');
            const stationMap = new Map<number, any>();
            stationRows.forEach((r: any) => stationMap.set(r.station_id, r));

            const timestamp = Date.now();
            const uniqueMeasurements = new Map<number, BearingData>();
            if (result.bearingMeasurements) {
                result.bearingMeasurements.forEach((m: any) => {
                    const sid = Number(m.station_id || m.stationId);
                    if (!isNaN(sid)) {
                        uniqueMeasurements.set(sid, { ...m, station_id: sid });
                    }
                });
            }

            // --- Phase 1: Ensure measurements exist and collect IDs BEFORE the transaction ---
            // This runs outside BEGIN TRANSACTION so it can see the latest committed state
            // (the continuous ingestion pipeline may have already inserted these rows).
            const measurementIds: number[] = [];
            const linkedStationIds = new Set<number>();
            const measurementStationMap = new Map<number, number>();

            for (const m of uniqueMeasurements.values()) {
                const stationData = stationMap.get(m.station_id);
                const stationName = stationData?.name || (m as any).stationName || m.callsign || null;
                const heading = stationData?.heading !== undefined ? stationData.heading : (m.heading || 0);
                const antennaType = stationData?.antenna_type || m.antenna_type || 'UCA';
                const mTimestamp = m.timestamp || timestamp;
                const calibrationOffset = stationData?.calibration_offset_deg !== undefined ? stationData.calibration_offset_deg : (m.calibration_offset_deg || 0);
                const freq = m.frequency || result.frequency;

                // Try to insert (will be ignored if already exists via continuous pipeline)
                await run(`
                    INSERT OR IGNORE INTO measurements (timestamp, station_id, station_name, measured_lat, measured_lon, bearing, confidence, power, frequency, heading, antenna_type, calibration_offset_deg, integration_time, latency, callsign, rx_status, doa_json, raw_line, geohash, is_noise)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                `, [
                    mTimestamp, m.station_id, stationName, m.latitude, m.longitude, m.radioBearing,
                    m.confidence, m.power, freq, heading, antennaType, calibrationOffset, m.integration_time, m.latency,
                    m.callsign, JSON.stringify(m.rx_status || []), JSON.stringify(m.doaArray || []), m.raw_line,
                    encodeGeohash(m.latitude, m.longitude),
                    m.is_noise ? 1 : 0
                ]);

                // Strategy 1: Exact match on (timestamp, station_id, frequency)
                let mid = 0;
                let row = await queryOne(
                    'SELECT id FROM measurements WHERE timestamp = ? AND station_id = ? AND frequency = ?',
                    [mTimestamp, m.station_id, freq]
                );
                if (row) {
                    mid = row.id;
                }

                // Strategy 2: Exact timestamp, any frequency (handles freq=0 edge case)
                if (!mid) {
                    row = await queryOne(
                        'SELECT id FROM measurements WHERE timestamp = ? AND station_id = ? LIMIT 1',
                        [mTimestamp, m.station_id]
                    );
                    if (row) mid = row.id;
                }

                // Strategy 3: Closest measurement within ±2 seconds (handles stale bearings
                // where the same bearing object is reused across multiple triangulation cycles)
                if (!mid) {
                    row = await queryOne(
                        'SELECT id FROM measurements WHERE station_id = ? AND frequency = ? AND ABS(timestamp - ?) <= 2000 ORDER BY ABS(timestamp - ?) ASC LIMIT 1',
                        [m.station_id, freq, mTimestamp, mTimestamp]
                    );
                    if (row) mid = row.id;
                }

                if (mid) {
                    measurementIds.push(mid);
                    linkedStationIds.add(m.station_id);
                    measurementStationMap.set(mid, m.station_id);
                } else {
                    console.warn(`[db/logs] Failed to obtain measurement ID for station ${m.station_id} at ${mTimestamp} (freq=${freq})`);
                }
            }

            // Derive participating stations from ALL bearingMeasurements, not just linked ones
            // This ensures the metadata is always accurate regardless of linking success
            const allStationIds = new Set<number>();
            for (const sid of uniqueMeasurements.keys()) {
                allStationIds.add(sid);
            }
            // Merge with linked (in case linked found a station not in uniqueMeasurements)
            for (const sid of linkedStationIds) {
                allStationIds.add(sid);
            }
            const participatingStationsStr = ` ${Array.from(allStationIds).join(' ')} `;

            // --- Phase 2: Write the localization log and links in a transaction ---
            await run('BEGIN TRANSACTION');

            const logId = await run(`
                INSERT INTO localization_logs (timestamp, latitude, longitude, confidence, frequency, error_radius, ellipse_angle, user_id, remark, participating_stations, geohash, gdop, cross_angle, residual_error)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `, [
                result.eventTimestamp || timestamp, result.estimatedLocation.latitude, result.estimatedLocation.longitude,
                result.confidence, result.frequency, result.errorRadius || 0, result.ellipseOrientation || 0,
                result.userId || null, result.remark || null, participatingStationsStr,
                encodeGeohash(result.estimatedLocation.latitude, result.estimatedLocation.longitude),
                result.qualityMetrics?.gdop ?? null,
                result.qualityMetrics?.crossAngle ?? null,
                result.qualityMetrics?.residualError ?? null
            ]);

            for (const mid of measurementIds) {
                if (mid) {
                    // Link all burst measurements to log; participating_stations determines inliers vs outliers
                    await run('INSERT OR IGNORE INTO localization_measurements (localization_id, measurement_id) VALUES (?, ?)', [logId, mid]);
                }
            }

            await run('COMMIT');
            return logId;
        } catch (error) {
            try { await run('ROLLBACK'); } catch (e) { }
            throw error;
        }
    });
};

export const logMeasurement = (db: sqlite3.Database, m: BearingData, writeLock: any): Promise<number> => {
    return writeLock.runExclusive(async () => {
        const run = (sql: string, params: any[] = []) => new Promise<number>((resolve, reject) => {
            db.run(sql, params, function (this: any, err) {
                if (err) reject(err);
                else resolve(this.lastID);
            });
        });

        const query = (sql: string, params: any[] = []) => new Promise<any[]>((resolve, reject) => {
            db.all(sql, params, (err, rows) => {
                if (err) reject(err);
                else resolve(rows);
            });
        });

        try {
            const stationRows = await query('SELECT name, heading, antenna_type FROM stations WHERE station_id = ?', [m.station_id]);
            const stationData = stationRows.length > 0 ? stationRows[0] : null;

            const stationName = stationData?.name || (m as any).stationName || m.callsign || null;
            const heading = stationData?.heading !== undefined ? stationData.heading : (m.heading || 0);
            const antennaType = stationData?.antenna_type || m.antenna_type || 'UCA';
            const calibrationOffset = stationData?.calibration_offset_deg !== undefined ? stationData.calibration_offset_deg : (m.calibration_offset_deg || 0);

            await run(`
                INSERT OR IGNORE INTO measurements (timestamp, station_id, station_name, measured_lat, measured_lon, bearing, confidence, power, frequency, heading, antenna_type, calibration_offset_deg, integration_time, latency, callsign, rx_status, doa_json, raw_line, geohash, is_noise)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `, [
                m.timestamp, m.station_id, stationName, m.latitude, m.longitude, m.radioBearing,
                m.confidence, m.power, m.frequency, heading, antennaType, calibrationOffset, m.integration_time, m.latency,
                m.callsign, JSON.stringify(m.rx_status || []), JSON.stringify(m.doaArray || []), m.raw_line,
                encodeGeohash(m.latitude, m.longitude),
                m.is_noise ? 1 : 0
            ]);

            let id = 0;
            const rows = await query('SELECT id FROM measurements WHERE timestamp = ? AND station_id = ? AND frequency = ?', [m.timestamp, m.station_id, m.frequency]);
            if (rows.length > 0) id = rows[0].id;


            return id;
        } catch (error) {
            throw error;
        }
    });
};

interface LocalizationLog {
    id: number;
    timestamp: number;
    latitude: number;
    longitude: number;
    confidence: number;
    frequency: number;
    error_radius: number;
    ellipse_angle: number;
    user_id: number;
    remark?: string;
    bearings: BearingData[];
    stations_used: number[];
}

export const getLogs = (db: sqlite3.Database, limit: number = 30, offset: number = 0): Promise<LocalizationLog[]> => {
    return new Promise((resolve, reject) => {
        const query = `
            WITH limited_logs AS (
                SELECT * FROM localization_logs ORDER BY timestamp DESC LIMIT ? OFFSET ?
            )
            SELECT l.*, m.id as measurement_id, m.timestamp as m_timestamp, m.station_id, m.station_name as m_station_name,
                   m.measured_lat, m.measured_lon, m.bearing, m.confidence as m_confidence, 
                   m.power, m.frequency as m_frequency, m.heading as m_heading, m.antenna_type as m_antenna_type, m.calibration_offset_deg as m_calibration_offset_deg,
                   m.integration_time, m.latency, m.callsign, m.rx_status, m.doa_json,
                   s.name as station_name, s.heading as station_heading, s.antenna_type as station_antenna_type
            FROM limited_logs l
            LEFT JOIN localization_measurements lm ON l.id = lm.localization_id
            LEFT JOIN measurements m ON lm.measurement_id = m.id
            LEFT JOIN stations s ON m.station_id = s.station_id
            ORDER BY l.timestamp DESC
        `;
        db.all(query, [limit, offset], (err, rows: any[]) => {
            if (err) { reject(err); return; }
            if (!rows || rows.length === 0) { resolve([]); return; }
            const logsMap = new Map<number, any>();
            rows.forEach(row => {
                if (!logsMap.has(row.id)) {
                    // Parse participating_stations from the DB column
                    const participatingRaw = (row.participating_stations || '').trim();
                    const participatingIds = participatingRaw
                        ? participatingRaw.split(/\s+/).filter(Boolean).map(Number)
                        : [];

                    logsMap.set(row.id, {
                        id: row.id, timestamp: row.timestamp, latitude: row.latitude, longitude: row.longitude,
                        confidence: row.confidence, frequency: row.frequency, error_radius: row.error_radius,
                        ellipse_angle: row.ellipse_angle, user_id: row.user_id, remark: row.remark,
                        qualityMetrics: (row.gdop !== null && row.gdop !== undefined) ? {
                            gdop: row.gdop,
                            crossAngle: row.cross_angle || 0,
                            residualError: row.residual_error || 0
                        } : undefined,
                        bearings: [] as BearingData[], 
                        stations_used: participatingIds.length > 0 ? participatingIds : ([] as number[]),
                        _participatingIds: participatingIds
                    });
                }
                const log = logsMap.get(row.id);
                if (row.measurement_id) {
                    const isOutlier = log._participatingIds.length > 0 
                        ? !log._participatingIds.includes(row.station_id) 
                        : false;
                    log.bearings.push({
                        id: row.measurement_id, timestamp: row.m_timestamp, station_id: row.station_id,
                        station_name: row.station_name || row.m_station_name, latitude: row.measured_lat,
                        longitude: row.measured_lon, radioBearing: row.bearing, confidence: row.m_confidence,
                        power: row.power, frequency: row.m_frequency, 
                        heading: row.m_heading !== null ? row.m_heading : row.station_heading,
                        antenna_type: row.station_antenna_type || row.m_antenna_type,
                        calibration_offset_deg: row.m_calibration_offset_deg !== null ? row.m_calibration_offset_deg : row.station_calibration_offset_deg,
                        integration_time: row.integration_time, latency: row.latency, callsign: row.callsign,
                        rx_status: row.rx_status ? JSON.parse(row.rx_status) : [],
                        doaArray: row.doa_json ? JSON.parse(row.doa_json) : [],
                        is_outlier: isOutlier
                    });
                    // For stations_used fallback: only add if participating_stations was empty
                    if (log._participatingIds.length === 0 && row.station_id !== null && row.station_id !== undefined && !log.stations_used.includes(row.station_id)) {
                        log.stations_used.push(row.station_id);
                    }
                }
            });
            // Remove internal _participatingIds before returning
            const results = Array.from(logsMap.values());
            results.forEach(r => delete r._participatingIds);
            resolve(results);
        });
    });
};

export const getLogById = (db: sqlite3.Database, id: number): Promise<LocalizationLog | null> => {
    return new Promise((resolve, reject) => {
        const query = `
            SELECT l.*, m.id as measurement_id, m.timestamp as m_timestamp, m.station_id, m.station_name as m_station_name,
                   m.measured_lat, m.measured_lon, m.bearing, m.confidence as m_confidence, 
                   m.power, m.frequency as m_frequency, m.heading as m_heading, m.antenna_type as m_antenna_type, m.calibration_offset_deg as m_calibration_offset_deg,
                   m.integration_time, m.latency, m.callsign, m.rx_status, m.doa_json,
                   s.name as station_name, s.heading as station_heading, s.antenna_type as station_antenna_type,
                   s.calibration_offset_deg as station_calibration_offset_deg
            FROM localization_logs l
            LEFT JOIN localization_measurements lm ON l.id = lm.localization_id
            LEFT JOIN measurements m ON lm.measurement_id = m.id
            LEFT JOIN stations s ON m.station_id = s.station_id
            WHERE l.id = ?
        `;
        db.all(query, [id], (err, rows: any[]) => {
            if (err) { reject(err); return; }
            if (!rows || rows.length === 0) { resolve(null); return; }
            
            const firstRow = rows[0];
            const usedStationIds = (firstRow.participating_stations || '')
                .trim()
                .split(/\s+/)
                .filter(Boolean)
                .map(Number);

            const result: any = {
                id: firstRow.id, timestamp: firstRow.timestamp, latitude: firstRow.latitude, longitude: firstRow.longitude,
                confidence: firstRow.confidence, frequency: firstRow.frequency, error_radius: firstRow.error_radius,
                ellipse_angle: firstRow.ellipse_angle, user_id: firstRow.user_id, remark: firstRow.remark,
                qualityMetrics: (firstRow.gdop !== null && firstRow.gdop !== undefined) ? {
                    gdop: firstRow.gdop,
                    crossAngle: firstRow.cross_angle || 0,
                    residualError: firstRow.residual_error || 0
                } : undefined,
                bearings: [] as BearingData[], stations_used: usedStationIds
            };

            rows.forEach(row => {
                if (row.measurement_id) {
                    const isOutlier = usedStationIds.length > 0 ? !usedStationIds.includes(row.station_id) : false;
                    result.bearings.push({
                        id: row.measurement_id, timestamp: row.m_timestamp, station_id: row.station_id,
                        station_name: row.station_name || row.m_station_name, latitude: row.measured_lat,
                        longitude: row.measured_lon, radioBearing: row.bearing, confidence: row.m_confidence,
                        power: row.power, frequency: row.m_frequency, 
                        heading: row.m_heading !== null ? row.m_heading : row.station_heading,
                        antenna_type: row.station_antenna_type || row.m_antenna_type,
                        integration_time: row.integration_time, latency: row.latency, callsign: row.callsign,
                        rx_status: row.rx_status ? JSON.parse(row.rx_status) : [],
                        doaArray: row.doa_json ? JSON.parse(row.doa_json) : [],
                        is_outlier: isOutlier
                    });
                }
            });
            resolve(result);
        });
    });
};

export const deleteLog = (db: sqlite3.Database, id: number): Promise<void> => {
    return new Promise((resolve, reject) => {
        db.run('DELETE FROM localization_logs WHERE id = ?', [id], (err) => {
            if (err) reject(err);
            else resolve();
        });
    });
};

export const getMeasurementsByRange = (db: sqlite3.Database, startTime: number, endTime: number): Promise<any[]> => {
    return new Promise((resolve, reject) => {
        db.all(`
            SELECT m.*, s.name as station_name, s.heading as station_heading, s.antenna_type as station_antenna_type,
                   s.calibration_offset_deg as station_calibration_offset_deg
            FROM measurements m
            LEFT JOIN stations s ON m.station_id = s.station_id
            WHERE m.timestamp >= ? AND m.timestamp <= ?
            ORDER BY m.timestamp ASC
        `, [startTime, endTime], (err, rows: any[]) => {
            if (err) reject(err);
            else resolve(rows.map((row: any) => ({
                ...row,
                calibration_offset_deg: row.calibration_offset_deg !== null ? row.calibration_offset_deg : row.station_calibration_offset_deg,
                doaArray: row.doa_json ? JSON.parse(row.doa_json) : [],
                rx_status: row.rx_status ? JSON.parse(row.rx_status) : []
            })));
        });
    });
};

export const getDistinctMeasurementStations = (db: sqlite3.Database): Promise<any[]> => {
    return new Promise((resolve, reject) => {
        db.all(`
            SELECT DISTINCT m.station_id, COALESCE(s.name, m.station_name) as station_name
            FROM measurements m
            LEFT JOIN stations s ON m.station_id = s.station_id
            WHERE m.station_id IS NOT NULL
            ORDER BY station_name ASC
        `, [], (err, rows) => {
            if (err) reject(err);
            else resolve(rows || []);
        });
    });
};

export const getRawMeasurementsByStationAndRange = (db: sqlite3.Database, stationId: number | null, startTime: number, endTime: number): Promise<any[]> => {
    return new Promise((resolve, reject) => {
        let query: string;
        let params: any[];
        if (stationId !== null) {
            query = `
                SELECT m.*, s.name as station_name, s.heading as station_heading
                FROM measurements m
                LEFT JOIN stations s ON m.station_id = s.station_id
                WHERE m.station_id = ? AND m.timestamp >= ? AND m.timestamp <= ?
                ORDER BY m.timestamp ASC
            `;
            params = [stationId, startTime, endTime];
        } else {
            query = `
                SELECT m.*, s.name as station_name, s.heading as station_heading
                FROM measurements m
                LEFT JOIN stations s ON m.station_id = s.station_id
                WHERE m.timestamp >= ? AND m.timestamp <= ?
                ORDER BY m.station_id ASC, m.timestamp ASC
            `;
            params = [startTime, endTime];
        }
        db.all(query, params, (err, rows: any[]) => {
            if (err) reject(err);
            else resolve(rows || []);
        });
    });
};

export const getLogsByRange = (db: sqlite3.Database, startTime: number, endTime: number): Promise<any[]> => {
    return new Promise((resolve, reject) => {
        const query = `
            WITH limited_logs AS (
                SELECT * FROM localization_logs 
                WHERE timestamp >= ? AND timestamp <= ? 
                ORDER BY timestamp ASC 
                LIMIT 5000
            )
            SELECT l.*, m.id as measurement_id, m.timestamp as m_timestamp, m.station_id, m.station_name as m_station_name,
                   m.measured_lat, m.measured_lon, m.bearing, m.confidence as m_confidence, 
                   m.power, m.frequency as m_frequency, m.heading as m_heading, m.antenna_type as m_antenna_type, m.calibration_offset_deg as m_calibration_offset_deg,
                   m.integration_time, m.latency, m.callsign, m.rx_status, m.doa_json,
                   s.name as station_name, s.heading as station_heading, s.antenna_type as station_antenna_type
            FROM limited_logs l
            LEFT JOIN localization_measurements lm ON l.id = lm.localization_id
            LEFT JOIN measurements m ON lm.measurement_id = m.id
            LEFT JOIN stations s ON m.station_id = s.station_id
            ORDER BY l.timestamp ASC
        `;
        db.all(query, [startTime, endTime], (err, rows: any[]) => {
            if (err) { reject(err); return; }
            if (!rows || rows.length === 0) { resolve([]); return; }
            const logsMap = new Map<number, any>();
            rows.forEach(row => {
                if (!logsMap.has(row.id)) {
                    logsMap.set(row.id, {
                        id: row.id, timestamp: row.timestamp, latitude: row.latitude, longitude: row.longitude,
                        confidence: row.confidence, frequency: row.frequency, error_radius: row.error_radius,
                        ellipse_angle: row.ellipse_angle, user_id: row.user_id,
                        qualityMetrics: (row.gdop !== null && row.gdop !== undefined) ? {
                            gdop: row.gdop,
                            crossAngle: row.cross_angle || 0,
                            residualError: row.residual_error || 0
                        } : undefined,
                        bearings: [], stations_used: []
                    });
                }
                const log = logsMap.get(row.id);
                if (row.measurement_id) {
                    log.bearings.push({
                        id: row.measurement_id, timestamp: row.m_timestamp, station_id: row.station_id,
                        station_name: row.station_name || row.m_station_name, latitude: row.measured_lat,
                        longitude: row.measured_lon, radioBearing: row.bearing, confidence: row.m_confidence,
                        power: row.power, frequency: row.m_frequency, 
                        heading: row.m_heading !== null ? row.m_heading : row.station_heading,
                        antenna_type: row.station_antenna_type || row.m_antenna_type,
                        calibration_offset_deg: row.m_calibration_offset_deg !== null ? row.m_calibration_offset_deg : row.station_calibration_offset_deg,
                        integration_time: row.integration_time, latency: row.latency, callsign: row.callsign,
                        rx_status: row.rx_status ? JSON.parse(row.rx_status) : [],
                        doaArray: row.doa_json ? JSON.parse(row.doa_json) : []
                    });
                    if (row.station_id !== null && row.station_id !== undefined && !log.stations_used.includes(row.station_id)) {
                        log.stations_used.push(row.station_id);
                    }
                }
            });
            resolve(Array.from(logsMap.values()));
        });
    });
};

export const updateLogRemark = (db: sqlite3.Database, id: number, remark: string): Promise<void> => {
    return new Promise((resolve, reject) => {
        db.run('UPDATE localization_logs SET remark = ? WHERE id = ?', [remark, id], (err) => {
            if (err) reject(err);
            else resolve();
        });
    });
};
