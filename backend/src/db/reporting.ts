import sqlite3 from 'sqlite3';

export interface MissionSummary {
    sessionDurationMs: number;
    totalDetections: number;
    peakActivityHour: string | null;
    topFrequencies: Array<{ frequency: number; count: number }>;
    averageConfidence: number;
    confidenceDistribution: {
        low: number;    // < 30%
        medium: number; // 30-70%
        high: number;   // > 70%
    };
    spatialBoundingBox: {
        minLat: number;
        maxLat: number;
        minLon: number;
        maxLon: number;
    } | null;
    spatialConcentration: {
        centroidLat: number;
        centroidLon: number;
        cep95: number; // 95% circular error probable in meters
    } | null;
    temporalIntensity: Array<{
        time: string;
        count: number;
    }>;
    stationParticipation: Array<{
        stationId: number;
        stationName: string;
        hitPercentage: number;
    }>;
}

export const generateMissionSummary = (
    db: sqlite3.Database,
    startTime: number,
    endTime: number,
    stationIds?: number[]
): Promise<MissionSummary> => {
    return new Promise(async (resolve, reject) => {
        try {
            // 1. Core aggregates, Peak Hour, and Confidence Distribution
            const coreQuery = `
                SELECT 
                    COUNT(*) as total,
                    AVG(confidence) as avg_conf,
                    MIN(timestamp) as min_ts,
                    MAX(timestamp) as max_ts,
                    SUM(CASE WHEN confidence < 30 THEN 1 ELSE 0 END) as low_conf,
                    SUM(CASE WHEN confidence >= 30 AND confidence < 70 THEN 1 ELSE 0 END) as med_conf,
                    SUM(CASE WHEN confidence >= 70 THEN 1 ELSE 0 END) as high_conf,
                    strftime('%H:00', datetime(timestamp/1000, 'unixepoch', 'localtime')) as hour_bucket
                FROM localization_logs
                WHERE timestamp >= ? AND timestamp <= ?
                GROUP BY hour_bucket
                ORDER BY COUNT(*) DESC
            `;

            db.all(coreQuery, [startTime, endTime], async (err, rows: any[]) => {
                if (err) return reject(err);

                if (rows.length === 0) {
                    return resolve({
                        sessionDurationMs: 0,
                        totalDetections: 0,
                        peakActivityHour: null,
                        topFrequencies: [],
                        averageConfidence: 0,
                        confidenceDistribution: { low: 0, medium: 0, high: 0 },
                        spatialBoundingBox: null,
                        spatialConcentration: null,
                        temporalIntensity: [],
                        stationParticipation: []
                    });
                }

                const totalDetections = rows.reduce((acc, r) => acc + r.total, 0);
                const avgConf = rows.reduce((acc, r) => acc + (r.avg_conf * r.total), 0) / totalDetections;
                const minTs = Math.min(...rows.map(r => r.min_ts));
                const maxTs = Math.max(...rows.map(r => r.max_ts));
                const peakHour = rows[0].hour_bucket;

                const confidenceDistribution = {
                    low: rows.reduce((acc, r) => acc + r.low_conf, 0),
                    medium: rows.reduce((acc, r) => acc + r.med_conf, 0),
                    high: rows.reduce((acc, r) => acc + r.high_conf, 0),
                };

                // 2. Spatial Analysis (Bounding Box & CEP95)
                const spatialQuery = `
                    SELECT latitude, longitude
                    FROM localization_logs
                    WHERE timestamp >= ? AND timestamp <= ?
                `;

                const spatialData: any[] = await new Promise((res, rej) => {
                    db.all(spatialQuery, [startTime, endTime], (e, r) => e ? rej(e) : res(r));
                });

                let boundingBox = null;
                let concentration = null;

                if (spatialData.length > 0) {
                    const lats = spatialData.map(d => d.latitude);
                    const lons = spatialData.map(d => d.longitude);
                    const avgLat = lats.reduce((a, b) => a + b, 0) / lats.length;
                    const avgLon = lons.reduce((a, b) => a + b, 0) / lons.length;

                    boundingBox = {
                        minLat: Math.min(...lats),
                        maxLat: Math.max(...lats),
                        minLon: Math.min(...lons),
                        maxLon: Math.max(...lons),
                    };

                    // CEP95 Calculation (Heuristic: 95th percentile distance to centroid)
                    const distances = spatialData.map(d => {
                        const R = 6371000;
                        const dLat = (d.latitude - avgLat) * Math.PI / 180;
                        const dLon = (d.longitude - avgLon) * Math.PI / 180;
                        const a = Math.sin(dLat / 2) ** 2 + Math.cos(avgLat * Math.PI / 180) * Math.cos(d.latitude * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
                        return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
                    }).sort((a, b) => a - b);

                    concentration = {
                        centroidLat: avgLat,
                        centroidLon: avgLon,
                        cep95: distances[Math.floor(distances.length * 0.95)] || 0
                    };
                }

                // 3. Temporal Intensity (15-min buckets)
                const intensityQuery = `
                    SELECT 
                        strftime('%H:%M', datetime((timestamp/1000/900)*900, 'unixepoch', 'localtime')) as time_bucket,
                        COUNT(*) as count
                    FROM localization_logs
                    WHERE timestamp >= ? AND timestamp <= ?
                    GROUP BY time_bucket
                    ORDER BY time_bucket ASC
                `;
                const temporalIntensity = await new Promise<any[]>((res, rej) => {
                    db.all(intensityQuery, [startTime, endTime], (e, r: any[]) => e ? rej(e) : res(r.map((row: any) => ({ time: row.time_bucket, count: row.count }))));
                });

                // 4. Top Frequencies
                const freqQuery = `
                    SELECT frequency, COUNT(*) as count
                    FROM localization_logs
                    WHERE timestamp >= ? AND timestamp <= ?
                    GROUP BY frequency
                    ORDER BY count DESC
                    LIMIT 5
                `;
                const topFreqs = await new Promise<any[]>((res, rej) => {
                    db.all(freqQuery, [startTime, endTime], (e, r) => e ? rej(e) : res(r));
                });

                // 5. Station Participation
                const stationQuery = `
                    SELECT 
                        m.station_id, 
                        s.name as station_name,
                        COUNT(DISTINCT lm.localization_id) as hits
                    FROM localization_measurements lm
                    JOIN measurements m ON lm.measurement_id = m.id
                    LEFT JOIN stations s ON m.station_id = s.station_id
                    JOIN localization_logs l ON lm.localization_id = l.id
                    WHERE l.timestamp >= ? AND l.timestamp <= ?
                    GROUP BY m.station_id
                `;
                const stationStats = await new Promise<any[]>((res, rej) => {
                    db.all(stationQuery, [startTime, endTime], (e, r) => e ? rej(e) : res(r));
                });

                const stationParticipation = stationStats.map(s => ({
                    stationId: s.station_id,
                    stationName: s.station_name || `Station ${s.station_id}`,
                    hitPercentage: (s.hits / totalDetections) * 100
                }));

                resolve({
                    sessionDurationMs: maxTs - minTs,
                    totalDetections,
                    peakActivityHour: peakHour,
                    topFrequencies: topFreqs.map(f => ({ frequency: f.frequency, count: f.count })),
                    averageConfidence: avgConf,
                    confidenceDistribution,
                    spatialBoundingBox: boundingBox,
                    spatialConcentration: concentration,
                    temporalIntensity,
                    stationParticipation
                });
            });
        } catch (e) {
            reject(e);
        }
    });
};
