import sqlite3 from 'sqlite3';
import { haversineDistance } from './analytics';

export interface SignalProfile {
    frequency: number;
    totalHits: number;
    daysActive: number;
    firstSeen: number;
    lastSeen: number;
    centroidLat: number;
    centroidLon: number;
    spatialSpreadMeters: number; // Average distance from centroid
    persistenceScore: number;    // 0-100 score
    category: 'infrastructure' | 'patrol' | 'transient' | 'unknown';
}

export const getSignalPersistenceProfiles = (
    db: sqlite3.Database,
    startTime: number,
    endTime: number
): Promise<SignalProfile[]> => {
    return new Promise((resolve, reject) => {
        // Step 1: Get aggregate data per frequency
        const summaryQuery = `
            SELECT 
                frequency,
                COUNT(*) as total_hits,
                COUNT(DISTINCT strftime('%Y-%m-%d', datetime(timestamp/1000, 'unixepoch', 'localtime'))) as days_active,
                AVG(latitude) as avg_lat,
                AVG(longitude) as avg_lon,
                MIN(timestamp) as min_ts,
                MAX(timestamp) as max_ts
            FROM localization_logs
            WHERE timestamp >= ? AND timestamp <= ?
            GROUP BY frequency
            HAVING total_hits >= 3
        `;

        db.all(summaryQuery, [startTime, endTime], async (err, rows: any[]) => {
            if (err) return reject(err);

            const profiles: SignalProfile[] = [];

            for (const row of rows) {
                const { frequency, total_hits, days_active, avg_lat, avg_lon, min_ts, max_ts } = row;

                // Step 2: Calculate spatial spread (average distance from centroid)
                // We fetch a sample of points for this frequency to calculate variance/spread
                const pointsQuery = `
                    SELECT latitude, longitude 
                    FROM localization_logs 
                    WHERE frequency = ? AND timestamp >= ? AND timestamp <= ?
                    LIMIT 100
                `;

                const spread: number = await new Promise((res) => {
                    db.all(pointsQuery, [frequency, startTime, endTime], (e, points: any[]) => {
                        if (e || !points || points.length === 0) return res(0);
                        const distances = points.map(p => haversineDistance(avg_lat, avg_lon, p.latitude, p.longitude));
                        const avgDist = distances.reduce((a, b) => a + b, 0) / points.length;
                        res(avgDist);
                    });
                });

                // Step 3: Scoring & Categorization
                // Persistence Score = weighted combination of days active and hit density
                const timeSpanDays = Math.max(1, (endTime - startTime) / (24 * 60 * 60 * 1000));
                const temporalConsistency = (days_active / timeSpanDays) * 100;

                // Final Score: Higher if seen on many days and has lots of hits
                const persistenceScore = Math.min(100, (temporalConsistency * 0.7) + (Math.log10(total_hits) * 10));

                let category: SignalProfile['category'] = 'unknown';

                if (persistenceScore > 40) {
                    if (spread < 500) {
                        category = 'infrastructure'; // Static, recurring
                    } else {
                        category = 'patrol'; // Recurring, but moving/wide area
                    }
                } else if (days_active <= 2) {
                    category = 'transient'; // Rarely seen
                }

                profiles.push({
                    frequency,
                    totalHits: total_hits,
                    daysActive: days_active,
                    firstSeen: min_ts,
                    lastSeen: max_ts,
                    centroidLat: avg_lat,
                    centroidLon: avg_lon,
                    spatialSpreadMeters: spread,
                    persistenceScore,
                    category
                });
            }

            // Sort by persistence score
            profiles.sort((a, b) => b.persistenceScore - a.persistenceScore);
            resolve(profiles);
        });
    });
};
