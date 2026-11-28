import sqlite3 from 'sqlite3';

export const saveBatchArchive = (db: sqlite3.Database, item: any, resultsJson: string): Promise<void> => {
    return new Promise((resolve, reject) => {
        const stmt = db.prepare(`
            INSERT OR REPLACE INTO batch_archives (analysis_id, user_id, timestamp, type, name, file_count, result_count, status, results_json)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        stmt.run(
            item.analysisId, item.userId || null, item.timestamp || Date.now(),
            item.type || 'batch', item.name || null, item.fileCount || 0,
            item.resultCount || 0, item.status || 'complete', resultsJson,
            (err: Error | null) => {
                if (err) reject(err);
                else resolve();
            }
        );
        stmt.finalize();
    });
};

export const getBatchHistory = (db: sqlite3.Database, userId?: number, isAdmin: boolean = false, limit: number = 100, offset: number = 0): Promise<any[]> => {
    return new Promise((resolve, reject) => {
        let query = 'SELECT analysis_id as analysisId, user_id as userId, timestamp, type, name, file_count as fileCount, result_count as resultCount, status FROM batch_archives';
        const params: any[] = [];
        if (!isAdmin && userId) {
            query += ' WHERE user_id = ?';
            params.push(userId);
        }
        query += ' ORDER BY timestamp DESC LIMIT ? OFFSET ?';
        params.push(limit, offset);
        db.all(query, params, (err, rows) => {
            if (err) reject(err);
            else resolve(rows);
        });
    });
};

export const getBatchResult = (db: sqlite3.Database, analysisId: string): Promise<any | undefined> => {
    return new Promise((resolve, reject) => {
        db.get('SELECT results_json FROM batch_archives WHERE analysis_id = ?', [analysisId], (err, row: any) => {
            if (err) reject(err);
            else if (row && row.results_json) {
                try { resolve(JSON.parse(row.results_json)); }
                catch (e) { reject(new Error('Failed to parse results JSON')); }
            } else { resolve(undefined); }
        });
    });
};

export const deleteBatchArchive = (db: sqlite3.Database, analysisId: string, userId?: number, isAdmin: boolean = false): Promise<void> => {
    return new Promise((resolve, reject) => {
        let query = 'DELETE FROM batch_archives WHERE analysis_id = ?';
        const params: any[] = [analysisId];
        if (!isAdmin && userId) {
            query += ' AND user_id = ?';
            params.push(userId);
        }
        db.run(query, params, function (this: any, err) {
            if (err) reject(err);
            else if (this.changes === 0) reject(new Error('Archive not found'));
            else resolve();
        });
    });
};

export const saveBatchMeasurements = (db: sqlite3.Database, analysisId: string, measurements: any[], writeLock: any): Promise<void> => {
    return writeLock.runExclusive(async () => {
        const validStationIds = await new Promise<Set<number>>((resolve) => {
            db.all("SELECT station_id FROM stations", (err, rows: any[]) => {
                const ids = new Set<number>();
                if (rows) rows.forEach(r => ids.add(r.station_id));
                resolve(ids);
            });
        });

        return new Promise<void>((resolve, reject) => {
            db.serialize(() => {
                db.run('BEGIN TRANSACTION');
                const stmt = db.prepare(`
                    INSERT INTO measurements (
                        analysis_id, timestamp, station_id, station_name, measured_lat, measured_lon, 
                        bearing, confidence, power, frequency, heading, antenna_type, 
                        calibration_offset_deg, integration_time, latency, callsign, rx_status, 
                        doa_json, raw_line, geohash
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(timestamp, station_id, frequency) DO UPDATE SET
                        analysis_id = excluded.analysis_id,
                        geohash = COALESCE(measurements.geohash, excluded.geohash)
                `);
                measurements.forEach(m => {
                    let sId = m.stationId || m.station_id;
                    if (sId && !validStationIds.has(sId)) sId = null;
                    
                    const lat = m.latitude !== undefined ? m.latitude : (m.measured_lat || 0);
                    const lon = m.longitude !== undefined ? m.longitude : (m.measured_lon || 0);
                    const geohash = (lat && lon) ? require('../utils/geohash').encodeGeohash(lat, lon) : null;
                    const calibration = m.calibration_offset_deg || 0;

                    stmt.run(
                        analysisId, m.timestamp, sId, m.stationName || m.station_name || null,
                        lat, lon, m.bearing !== undefined ? m.bearing : m.radioBearing,
                        m.confidence, m.power, m.frequency, m.heading || 0, m.antennaType || m.antenna_type || 'UCA',
                        calibration, m.integration_time || m.integrationTime || 0, m.latency || 0, 
                        m.callsign || 'NOCALL', JSON.stringify(m.rx_status || []),
                        JSON.stringify(m.doaArray || []), m.raw_line || null, geohash,
                        (err: Error | null) => {
                            if (err && !err.message.includes('UNIQUE constraint failed')) {
                                console.error('[db/batch] Individual measurement insert/update failed:', err.message);
                            }
                        }
                    );
                });
                stmt.finalize();
                db.run('COMMIT', (err) => {
                    if (err) reject(err);
                    else resolve();
                });
            });
        });
    });
};

export const renameBatchArchive = (db: sqlite3.Database, analysisId: string, newName: string, userId?: number, isAdmin: boolean = false): Promise<void> => {
    return new Promise((resolve, reject) => {
        let query = 'UPDATE batch_archives SET name = ? WHERE analysis_id = ?';
        const params: any[] = [newName, analysisId];
        if (!isAdmin && userId) {
            query += ' AND user_id = ?';
            params.push(userId);
        }
        db.run(query, params, function (this: any, err) {
            if (err) reject(err);
            else if (this.changes === 0) reject(new Error('Archive not found'));
            else resolve();
        });
    });
};

export const getBatchMeasurements = (db: sqlite3.Database, analysisId: string): Promise<any[]> => {
    return new Promise((resolve, reject) => {
        db.all(`
            SELECT m.*, 
                   COALESCE(s.name, m.station_name) as station_name, 
                   COALESCE(s.heading, m.heading) as heading, 
                   COALESCE(s.antenna_type, m.antenna_type) as antenna_type
            FROM measurements m
            LEFT JOIN stations s ON m.station_id = s.station_id
            WHERE m.analysis_id = ? ORDER BY m.timestamp ASC
        `, [analysisId], (err, rows: any[]) => {
            if (err) reject(err);
            else {
                resolve(rows.map(r => ({
                    ...r,
                    latitude: r.measured_lat,
                    longitude: r.measured_lon,
                    stationId: r.station_id,
                    stationName: r.station_name,
                    doaArray: r.doa_json ? JSON.parse(r.doa_json) : []
                })));
            }
        });
    });
};


