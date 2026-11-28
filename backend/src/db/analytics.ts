import sqlite3 from 'sqlite3';
import { encodeGeohash } from '../utils/geohash';

/**
 * Calculates the Haversine distance between two points in meters.
 */
export const haversineDistance = (lat1: number, lon1: number, lat2: number, lon2: number): number => {
    const R = 6371000; // Earth radius in meters
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = 
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * 
        Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
};

/**
 * Formats station IDs for IN clauses
 */
const formatStationIds = (ids?: number[]): string => {
    if (!ids || ids.length === 0) return '';
    return `AND station_id IN (${ids.join(',')})`;
};

/**
 * General purpose measurement query with pagination and filters
 */
export const queryMeasurements = (
    db: sqlite3.Database,
    options: {
        startTime?: number;
        endTime?: number;
        minConfidence?: number;
        maxConfidence?: number;
        minFrequency?: number;
        maxFrequency?: number;
        stationIds?: number[];
        limit?: number;
        offset?: number;
    }
): Promise<{ results: any[], total: number }> => {
    return new Promise((resolve, reject) => {
        let where = 'WHERE 1=1';
        const params: any[] = [];

        if (options.startTime) { where += ' AND timestamp >= ?'; params.push(options.startTime); }
        if (options.endTime) { where += ' AND timestamp <= ?'; params.push(options.endTime); }
        if (options.minConfidence !== undefined) { where += ' AND confidence >= ?'; params.push(options.minConfidence); }
        if (options.maxConfidence !== undefined) { where += ' AND confidence <= ?'; params.push(options.maxConfidence); }
        if (options.minFrequency) { where += ' AND frequency >= ?'; params.push(options.minFrequency); }
        if (options.maxFrequency) { where += ' AND frequency <= ?'; params.push(options.maxFrequency); }
        if (options.stationIds && options.stationIds.length > 0) {
            where += ` AND station_id IN (${options.stationIds.join(',')})`;
        }

        const countQuery = `SELECT COUNT(*) as total FROM measurements ${where}`;
        const dataQuery = `SELECT * FROM measurements ${where} ORDER BY timestamp DESC LIMIT ? OFFSET ?`;

        db.get(countQuery, params, (err, countRow: any) => {
            if (err) return reject(err);
            const total = countRow?.total || 0;

            db.all(dataQuery, [...params, options.limit || 50, options.offset || 0], (e, rows) => {
                if (e) return reject(e);
                resolve({ results: rows || [], total });
            });
        });
    });
};

/**
 * Filtered spatial analytics based on geohash prefix
 */
export const getSpatialAnalytics = (
    db: sqlite3.Database,
    lat: number,
    lon: number,
    radiusMeters: number,
    limit: number = 100,
    offset: number = 0,
    stationIds?: number[]
): Promise<{ results: any[], total: number }> => {
    // For simplicity without R-Tree, we use geohash prefixing
    // A 4-char geohash is roughly 20km x 20km
    const hash = encodeGeohash(lat, lon, 4);
    
    return new Promise((resolve, reject) => {
        let where = 'WHERE geohash LIKE ?';
        const params: any[] = [`${hash}%`];
        
        if (stationIds && stationIds.length > 0) {
            where += ` AND station_id IN (${stationIds.join(',')})`;
        }

        const countQuery = `SELECT COUNT(*) as total FROM measurements ${where}`;
        const dataQuery = `SELECT * FROM measurements ${where} LIMIT ? OFFSET ?`;

        db.get(countQuery, params, (err, countRow: any) => {
            if (err) return reject(err);
            db.all(dataQuery, [...params, limit, offset], (e, rows) => {
                if (e) return reject(e);
                
                // Post-filter by exact distance
                const filtered = (rows || []).filter((r: any) => haversineDistance(lat, lon, r.measured_lat, r.measured_lon) <= radiusMeters);
                resolve({ results: filtered, total: countRow?.total || 0 });
            });
        });
    });
};

/**
 * Ray-casting point-in-polygon test.
 * Returns true if (testLat, testLon) is inside the polygon defined by vertices.
 */
const pointInPolygon = (testLat: number, testLon: number, polygon: { lat: number; lng: number }[]): boolean => {
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const yi = polygon[i].lat, xi = polygon[i].lng;
        const yj = polygon[j].lat, xj = polygon[j].lng;
        const intersect = ((yi > testLat) !== (yj > testLat)) &&
            (testLon < (xj - xi) * (testLat - yi) / (yj - yi) + xi);
        if (intersect) inside = !inside;
    }
    return inside;
};

/**
 * Filtered spatial analytics within a polygon boundary.
 * Queries localization_logs (triangulated location fixes) which have latitude/longitude.
 * Uses bounding-box pre-filter for performance, then exact point-in-polygon test.
 */
export const getPolygonSpatialAnalytics = (
    db: sqlite3.Database,
    polygon: { lat: number; lng: number }[],
    limit: number = 100,
    offset: number = 0,
    stationIds?: number[]
): Promise<{ results: any[], total: number }> => {
    // Compute bounding box for fast SQL pre-filter
    const lats = polygon.map(p => p.lat);
    const lngs = polygon.map(p => p.lng);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);

    return new Promise((resolve, reject) => {
        let where = 'WHERE latitude >= ? AND latitude <= ? AND longitude >= ? AND longitude <= ?';
        const params: any[] = [minLat, maxLat, minLng, maxLng];

        // Fetch all within bounding box (we'll post-filter, so use a generous SQL limit)
        const dataQuery = `SELECT * FROM localization_logs ${where} ORDER BY timestamp DESC LIMIT ?`;

        db.all(dataQuery, [...params, Math.max(limit * 10, 5000)], (e, rows) => {
            if (e) return reject(e);

            // Post-filter by exact polygon containment
            const allFiltered = (rows || []).filter((r: any) => pointInPolygon(r.latitude, r.longitude, polygon));
            const total = allFiltered.length;
            const paged = allFiltered.slice(offset, offset + limit);
            resolve({ results: paged, total });
        });
    });
};

/**
 * Aggregates measurements by frequency
 */
export const getFrequencyAnalytics = (
    db: sqlite3.Database,
    startTime: number,
    endTime: number,
    stationIds?: number[]
): Promise<any[]> => {
    return new Promise((resolve, reject) => {
        let query = `
            SELECT frequency, COUNT(*) as hit_count, AVG(confidence) as avg_confidence, MAX(power) as max_power
            FROM measurements
            WHERE timestamp >= ? AND timestamp <= ?
        `;
        if (stationIds && stationIds.length > 0) query += ` AND station_id IN (${stationIds.join(',')})`;
        query += ' GROUP BY frequency ORDER BY hit_count DESC';

        db.all(query, [startTime, endTime], (err, rows) => {
            if (err) reject(err);
            else resolve(rows || []);
        });
    });
};

/**
 * Aggregates measurements by temporal buckets
 */
export const getTemporalAnalytics = (
    db: sqlite3.Database,
    startTime: number,
    endTime: number,
    bucketSize: 'hour' | 'day',
    stationIds?: number[]
): Promise<any[]> => {
    const format = bucketSize === 'hour' ? '%Y-%m-%d %H:00:00' : '%Y-%m-%d';
    return new Promise((resolve, reject) => {
        let query = `
            SELECT strftime(?, datetime(timestamp/1000, 'unixepoch', 'localtime')) as bucket, COUNT(*) as hit_count
            FROM measurements
            WHERE timestamp >= ? AND timestamp <= ?
        `;
        if (stationIds && stationIds.length > 0) query += ` AND station_id IN (${stationIds.join(',')})`;
        query += ' GROUP BY bucket ORDER BY bucket ASC';

        db.all(query, [format, startTime, endTime], (err, rows) => {
            if (err) reject(err);
            else resolve(rows || []);
        });
    });
};

/**
 * Complex transmitter history analysis (clustering hits)
 */
export const getTransmitterHistory = (
    db: sqlite3.Database,
    startTime: number,
    endTime: number,
    freqMin?: number,
    freqMax?: number,
    limit: number = 2000,
    stationIds?: number[]
): Promise<any[]> => {
    return new Promise((resolve, reject) => {
        let query = `
            SELECT frequency, AVG(latitude) as lat, AVG(longitude) as lon, COUNT(*) as detections, MAX(timestamp) as last_seen
            FROM localization_logs
            WHERE timestamp >= ? AND timestamp <= ?
        `;
        const params: any[] = [startTime, endTime];
        
        if (freqMin) { query += ' AND frequency >= ?'; params.push(freqMin); }
        if (freqMax) { query += ' AND frequency <= ?'; params.push(freqMax); }
        
        query += ' GROUP BY frequency, ROUND(latitude, 3), ROUND(longitude, 3)';
        query += ' ORDER BY detections DESC LIMIT ?';
        params.push(limit);

        db.all(query, params, (err, rows) => {
            if (err) reject(err);
            else resolve(rows || []);
        });
    });
};

/**
 * Returns raw coordinates for heatmap generation
 */
export const getHeatmapData = (
    db: sqlite3.Database,
    startTime: number,
    endTime: number,
    freqMin?: number,
    freqMax?: number,
    stationIds?: number[]
): Promise<any[]> => {
    return new Promise((resolve, reject) => {
        let query = 'SELECT latitude, longitude, confidence, frequency FROM localization_logs WHERE timestamp >= ? AND timestamp <= ?';
        const params: any[] = [startTime, endTime];

        if (freqMin) { query += ' AND frequency >= ?'; params.push(freqMin); }
        if (freqMax) { query += ' AND frequency <= ?'; params.push(freqMax); }
        if (stationIds && stationIds.length > 0) query += ` AND id IN (SELECT localization_id FROM localization_measurements WHERE measurement_id IN (SELECT id FROM measurements WHERE station_id IN (${stationIds.join(',')})))`;

        db.all(query, params, (err, rows) => {
            if (err) reject(err);
            else resolve(rows || []);
        });
    });
};
