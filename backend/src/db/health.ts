import sqlite3 from 'sqlite3';

export const createHealthTables = (db: sqlite3.Database): Promise<void> => {
    return Promise.resolve();
};

export const insertHealthLog = (db: sqlite3.Database, stationId: number, status: string, latencyMs: number | null, bearingRate: number | null, avgConfidence: number | null): Promise<void> => {
    return new Promise((resolve, reject) => {
        db.run(
            'INSERT INTO station_health_logs (station_id, timestamp, status, latency_ms, bearing_rate, avg_confidence) VALUES (?, ?, ?, ?, ?, ?)',
            [stationId, Date.now(), status, latencyMs, bearingRate, avgConfidence],
            (err) => { if (err) reject(err); else resolve(); }
        );
    });
};

export const getStationHealthHistory = (db: sqlite3.Database, stationId: number, startTime: number, endTime: number, limit: number = 500): Promise<any[]> => {
    return new Promise((resolve, reject) => {
        db.all(
            'SELECT * FROM station_health_logs WHERE station_id = ? AND timestamp BETWEEN ? AND ? ORDER BY timestamp DESC LIMIT ?',
            [stationId, startTime, endTime, limit],
            (err, rows) => { if (err) reject(err); else resolve(rows || []); }
        );
    });
};

export const getStationHealthSummary = (db: sqlite3.Database): Promise<any[]> => {
    return new Promise((resolve, reject) => {
        db.all(`
            SELECT h.station_id, h.status, h.latency_ms, h.bearing_rate, h.avg_confidence, h.timestamp,
                   s.name as station_name
            FROM station_health_logs h
            INNER JOIN (
                SELECT station_id, MAX(timestamp) as max_ts
                FROM station_health_logs
                GROUP BY station_id
            ) latest ON h.station_id = latest.station_id AND h.timestamp = latest.max_ts
            LEFT JOIN stations s ON h.station_id = s.station_id
            ORDER BY s.name ASC
        `, (err, rows) => {
            if (err) reject(err);
            else resolve(rows || []);
        });
    });
};
