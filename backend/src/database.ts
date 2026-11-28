import sqlite3 from 'sqlite3';
import { Station, User, BearingData } from './types';
import { hashPassword } from './auth';
import { Mutex } from 'async-mutex';
import * as dbBase from './db/base';
import * as dbUsers from './db/users';
import * as dbStations from './db/stations';
import * as dbLogs from './db/logs';
import * as dbBatch from './db/batch';
import * as dbAnalytics from './db/analytics';
import * as dbHealth from './db/health';
import * as dbAlerts from './db/alerts';
import * as dbAnnotations from './db/annotations';
import * as dbLabels from './db/labels';

/**
 * Database Management Class
 * 
 * Handles all interactions with the SQLite database ('kraken.db').
 * Implements the normalized schema for storing:
 * - Users & Auth
 * - Stations & Metadata
 * - Real-time Localization Logs
 * - Consolidated Measurements (Raw Bearings)
 * - Batch Analysis Archives
 * 
 * Used for persistent storage and historical data retrieval.
 */
import fs from 'fs';

export class Database {
    private db: sqlite3.Database;

    constructor(dbPath?: string) {
        let path = dbPath || process.env.DB_PATH;
        if (!path) {
            if (fs.existsSync('kraken.db') && !fs.existsSync('trinetra.db')) {
                path = 'kraken.db';
            } else {
                path = 'trinetra.db';
            }
        }
        this.db = new sqlite3.Database(path);
    }

    getDb(): sqlite3.Database {
        return this.db;
    }

    async init(): Promise<void> {
        dbBase.initPragmas(this.db);
        await dbBase.createBaseTables(this.db);
        
        // Auto-Migration: Add missing columns if table exists but schema is old
        const newColumns = [
            { name: 'integration_time', type: 'INTEGER' },
            { name: 'latency', type: 'INTEGER' },
            { name: 'callsign', type: 'TEXT' },
            { name: 'rx_status', type: 'TEXT' },
            { name: 'raw_line', type: 'TEXT' }
        ];

        for (const col of newColumns) {
            await new Promise<void>((resolve) => {
                this.db.run(`ALTER TABLE measurements ADD COLUMN ${col.name} ${col.type}`, (err) => {
                    if (err && !err.message.includes('duplicate column name') && !err.message.includes('no such table')) {
                        console.error(`Migration error adding ${col.name} to measurements:`, err.message);
                    }
                    resolve();
                });
            });
        }

        // Perform Migrations for existing tables
        await this.migrateSchema();

        try {
            // Check if empty and seed
            const userCount = await this.getUserCount();
            if (userCount === 0) {
                await this.seedDefaultAdmin();
            }

            const stationCount = await this.getStationCount();
            if (stationCount === 0) {
                await this.seedStations();
            }

            // Always assign existing stations to admin if they have no user
            // This fixes issues where seeded stations or pre-migration stations are orphans
            await this.assignStationsToAdmin();
        } catch (e) {
            console.error('Database seeding error:', e);
            throw e;
        }
    }

    private async migrateSchema(): Promise<void> {
        const db = this.db;
        
        const runQuery = (sql: string): Promise<any[]> => new Promise((resolve, reject) => {
            db.all(sql, (err, rows) => { if (err) reject(err); else resolve(rows || []); });
        });

        const runCmd = (sql: string): Promise<void> => new Promise((resolve, reject) => {
            db.run(sql, (err) => { if (err) reject(err); else resolve(); });
        });

        try {
            console.log('Starting sequential database migrations...');

            // 1. localization_logs migrations
            const logsCols = await runQuery("PRAGMA table_info(localization_logs)");
            const logsColNames = logsCols.map(r => r.name);
            
            if (!logsColNames.includes('user_id')) {
                console.log('Migrating: Adding user_id to localization_logs');
                await runCmd("ALTER TABLE localization_logs ADD COLUMN user_id INTEGER REFERENCES users(id)");
            }
            if (!logsColNames.includes('frequency')) {
                console.log('Migrating: Adding frequency to localization_logs');
                await runCmd("ALTER TABLE localization_logs ADD COLUMN frequency INTEGER");
            }
            if (!logsColNames.includes('error_radius')) {
                console.log('Migrating: Adding error metrics to localization_logs');
                await runCmd("ALTER TABLE localization_logs ADD COLUMN error_radius REAL");
                await runCmd("ALTER TABLE localization_logs ADD COLUMN ellipse_angle REAL");
            }
            if (!logsColNames.includes('remark')) {
                console.log('Migrating: Adding remark to localization_logs');
                await runCmd("ALTER TABLE localization_logs ADD COLUMN remark TEXT");
            }
            if (!logsColNames.includes('participating_stations')) {
                console.log('Migrating: Adding participating_stations to localization_logs');
                await runCmd("ALTER TABLE localization_logs ADD COLUMN participating_stations TEXT");
            }
            if (!logsColNames.includes('geohash')) {
                console.log('Migrating: Adding geohash to localization_logs');
                await runCmd("ALTER TABLE localization_logs ADD COLUMN geohash TEXT");
            }
            if (!logsColNames.includes('gdop')) {
                console.log('Migrating: Adding GDOP quality metrics to localization_logs');
                await runCmd("ALTER TABLE localization_logs ADD COLUMN gdop REAL");
                await runCmd("ALTER TABLE localization_logs ADD COLUMN cross_angle REAL");
                await runCmd("ALTER TABLE localization_logs ADD COLUMN residual_error REAL");
            }

            // 2. measurements migrations
            const measCols = await runQuery("PRAGMA table_info(measurements)");
            const measColNames = measCols.map(r => r.name);

            if (!measColNames.includes('station_name')) {
                console.log('Migrating: Adding snapshot columns to measurements');
                await runCmd("ALTER TABLE measurements ADD COLUMN station_name TEXT");
                await runCmd("ALTER TABLE measurements ADD COLUMN heading REAL");
                await runCmd("ALTER TABLE measurements ADD COLUMN antenna_type TEXT");
            }
            if (!measColNames.includes('calibration_offset_deg')) {
                console.log('Migrating: Adding calibration_offset_deg to measurements');
                await runCmd("ALTER TABLE measurements ADD COLUMN calibration_offset_deg REAL DEFAULT 0");
            }
            if (!measColNames.includes('is_noise')) {
                console.log('Migrating: Adding is_noise to measurements');
                await runCmd("ALTER TABLE measurements ADD COLUMN is_noise INTEGER DEFAULT 0");
            }

            // 3. stations migrations
            const stationCols = await runQuery("PRAGMA table_info(stations)");
            const stationColNames = stationCols.map(r => r.name);

            if (!stationColNames.includes('calibration_offset_deg')) {
                console.log('Migrating: Adding calibration fields to stations');
                await runCmd("ALTER TABLE stations ADD COLUMN calibration_offset_deg REAL DEFAULT 0");
                await runCmd("ALTER TABLE stations ADD COLUMN weight REAL DEFAULT 1.0");
                await runCmd("ALTER TABLE stations ADD COLUMN noise_floor REAL DEFAULT -120");
                await runCmd("ALTER TABLE stations ADD COLUMN beamwidth REAL DEFAULT 360");
            }
            if (!stationColNames.includes('ip_address')) {
                console.log('Migrating: Adding ip_address to stations');
                await runCmd("ALTER TABLE stations ADD COLUMN ip_address TEXT");
            }
            if (!stationColNames.includes('is_deleted')) {
                console.log('Migrating: Adding is_deleted to stations');
                await runCmd("ALTER TABLE stations ADD COLUMN is_deleted INTEGER DEFAULT 0");
            }
            if (!stationColNames.includes('apikey_created_at')) {
                console.log('Migrating: Adding API key metadata to stations');
                await runCmd("ALTER TABLE stations ADD COLUMN apikey_created_at INTEGER");
                await runCmd("ALTER TABLE stations ADD COLUMN apikey_last_used_at INTEGER");
                await runCmd("ALTER TABLE stations ADD COLUMN apikey_disabled INTEGER DEFAULT 0");
            }
            if (!stationColNames.includes('ssh_username')) {
                console.log('Migrating: Adding SSH credentials to stations');
                await runCmd("ALTER TABLE stations ADD COLUMN ssh_username TEXT");
                await runCmd("ALTER TABLE stations ADD COLUMN ssh_password TEXT");
                await runCmd("ALTER TABLE stations ADD COLUMN ssh_key TEXT");
            }

            // 4. users migrations
            const userCols = await runQuery("PRAGMA table_info(users)");
            const userColNames = userCols.map(r => r.name);

            if (!userColNames.includes('must_change_password')) {
                console.log('Migrating: Adding must_change_password to users');
                await runCmd("ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0");
            }
            if (!userColNames.includes('is_deleted')) {
                console.log('Migrating: Adding is_deleted to users');
                await runCmd("ALTER TABLE users ADD COLUMN is_deleted INTEGER NOT NULL DEFAULT 0");
            }

            // 5. system_settings seeding
            const settingsRows = await runQuery("SELECT key FROM system_settings WHERE key = 'noise_filter_config'");
            if (settingsRows.length === 0) {
                console.log('Seeding: Initial noise_filter_config');
                const defaultConfig = {
                    enabled: true,
                    minConfidence: 15,
                    minPowerMargin: 10,
                    minDoaStd: 0.15,
                    excludeFromTriangulation: true
                };
                await runCmd(`INSERT INTO system_settings (key, value) VALUES ('noise_filter_config', '${JSON.stringify(defaultConfig)}')`);
            }

            // 5. alert_events migrations
            const alertCols = await runQuery("PRAGMA table_info(alert_events)");
            if (!alertCols.some(r => r.name === 'localization_log_id')) {
                console.log('Migrating: Adding localization_log_id to alert_events');
                await runCmd("ALTER TABLE alert_events ADD COLUMN localization_log_id INTEGER REFERENCES localization_logs(id)");
            }

            console.log('Ensuring database indices...');
            await runCmd("CREATE INDEX IF NOT EXISTS idx_measurements_geohash ON measurements (geohash)");
            await runCmd("CREATE INDEX IF NOT EXISTS idx_measurements_station ON measurements (station_id)");
            await runCmd("CREATE INDEX IF NOT EXISTS idx_loc_meas_measurement ON localization_measurements (measurement_id)");
            
            try {
                await runCmd("CREATE UNIQUE INDEX IF NOT EXISTS idx_measurements_unique_event ON measurements (timestamp, station_id, frequency)");
                console.log('Migration: Unique index on measurements ensured.');
            } catch (e) {
                console.warn('Migration WARNING: Could not create unique index on measurements. This is likely due to pre-existing duplicate data. Continuous logging will still work but might create duplicates until cleaned. Error:', (e as Error).message);
            }

            // 7. Join table population (Legacy support: Migrate user associations from old stations table schema if present)
            if (stationColNames.includes('user_id')) {
                console.log('Migrating: Populating user_stations from legacy stations.user_id');
                await runCmd(`
                    INSERT OR IGNORE INTO user_stations (user_id, station_id)
                    SELECT user_id, station_id FROM stations WHERE user_id IS NOT NULL
                `);
            }

            // 8. self_loc_logs migrations
            try {
                const slocLogsCols = await runQuery("PRAGMA table_info(self_loc_logs)");
                const slocLogsColNames = slocLogsCols.map(r => r.name);
                if (slocLogsColNames.length > 0) {
                    if (!slocLogsColNames.includes('gdop')) {
                        console.log('Migrating: Adding GDOP quality metrics to self_loc_logs');
                        await runCmd("ALTER TABLE self_loc_logs ADD COLUMN gdop REAL");
                        await runCmd("ALTER TABLE self_loc_logs ADD COLUMN cross_angle REAL");
                        await runCmd("ALTER TABLE self_loc_logs ADD COLUMN residual_error REAL");
                    }
                    if (!slocLogsColNames.includes('true_latitude')) {
                        console.log('Migrating: Adding true location columns to self_loc_logs');
                        await runCmd("ALTER TABLE self_loc_logs ADD COLUMN true_latitude REAL");
                        await runCmd("ALTER TABLE self_loc_logs ADD COLUMN true_longitude REAL");
                    }
                }
            } catch (e) {
                console.warn('Migration status for self_loc_logs:', (e as Error).message);
            }

            console.log('Database migrations completed successfully.');
        } catch (err) {
            console.error('Critical Migration Error:', err);
            // We resolve to allow the server to attempt starting, but it might fail later.
        }
    }

    private async assignStationsToAdmin(): Promise<void> {
        const admin = await this.getUserByUsername('admin');
        if (admin) {
            return dbStations.assignStationsToAdmin(this.db, admin.id);
        }
    }

    // ... (unchanged getters)
    private async getUserCount(): Promise<number> {
        return dbUsers.getUserCount(this.db);
    }

    private async getStationCount(): Promise<number> {
        return dbStations.getStationCount(this.db);
    }

    private async seedDefaultAdmin(): Promise<void> {
        const passwordHash = await hashPassword('admin123');
        console.warn('\n' + '!'.repeat(50));
        console.warn('SECURITY WARNING: Default admin password "admin123" is active.');
        console.warn('Please change the admin password immediately via UserManager.');
        console.warn('!'.repeat(50) + '\n');
        
        await dbUsers.createUser(this.db, 'admin', passwordHash, 'admin@krakenrf.local', 'admin', 1);
        console.log('Default admin user created (username: admin, password: admin123, must_change_password=1)');
    }

    private async seedStations(): Promise<void> {
        for (const station of dbStations.defaultStations) {
            await this.createStation(station);
        }
    }

    async getAllStations(): Promise<Station[]> {
        return dbStations.getAllStations(this.db);
    }

    async getStation(id: number): Promise<Station | undefined> {
        return dbStations.getStation(this.db, id);
    }

    async getStationByApiKey(apikey: string): Promise<Station | undefined> {
        return dbStations.getStationByApiKey(this.db, apikey);
    }

    async createStation(station: Station): Promise<number> {
        return dbStations.createStation(this.db, station);
    }

    async updateStation(id: number, station: Partial<Station>): Promise<void> {
        return dbStations.updateStation(this.db, id, station);
    }

    async deleteStation(id: number): Promise<void> {
        return dbStations.deleteStation(this.db, id);
    }

    // User Management Methods
    async createUser(username: string, passwordHash: string, email: string, role: 'admin' | 'user' = 'user'): Promise<number> {
        return dbUsers.createUser(this.db, username, passwordHash, email, role);
    }

    async getUserByUsername(username: string): Promise<User | undefined> {
        return dbUsers.getUserByUsername(this.db, username);
    }

    async getUserById(id: number): Promise<User | undefined> {
        return dbUsers.getUserById(this.db, id);
    }

    async getAllUsers(): Promise<User[]> {
        return dbUsers.getAllUsers(this.db);
    }

    async getUsersPaginated(limit: number = 100, offset: number = 0): Promise<User[]> {
        return dbUsers.getUsersPaginated(this.db, limit, offset);
    }

    async deleteUser(id: number): Promise<void> {
        return dbUsers.deleteUser(this.db, id);
    }

    async updateUser(id: number, updates: Partial<User>): Promise<void> {
        return dbUsers.updateUser(this.db, id, updates);
    }

    // Refresh Token Management
    async saveRefreshToken(token: string, userId: number, expiresAt: number): Promise<void> {
        return dbUsers.saveRefreshToken(this.db, token, userId, expiresAt);
    }

    async getRefreshToken(token: string): Promise<{ token: string; user_id: number; expires_at: number; revoked_at: number | null } | undefined> {
        return dbUsers.getRefreshToken(this.db, token);
    }

    async revokeRefreshToken(token: string): Promise<void> {
        return dbUsers.revokeRefreshToken(this.db, token);
    }

    async revokeAllRefreshTokensForUser(userId: number): Promise<void> {
        return dbUsers.revokeAllRefreshTokensForUser(this.db, userId);
    }

    async getStationsByUser(userId: number): Promise<Station[]> {
        return dbStations.getStationsByUser(this.db, userId);
    }

    async getUsersByStation(stationId: number): Promise<number[]> {
        return dbStations.getUsersByStation(this.db, stationId);
    }

    async assignStationToUser(userId: number, stationId: number): Promise<void> {
        return dbStations.assignStationToUser(this.db, userId, stationId);
    }

    async unassignStationFromUser(userId: number, stationId: number): Promise<void> {
        return dbStations.unassignStationFromUser(this.db, userId, stationId);
    }

    async clearStationAssignments(stationId: number): Promise<void> {
        return dbStations.clearStationAssignments(this.db, stationId);
    }

    private writeLock = new Mutex();

    // Logging Methods
    async logLocalization(result: import('./types').TriangulationResult): Promise<number> {
        return dbLogs.logLocalization(this.db, result, this.writeLock);
    }

    async logMeasurement(m: BearingData): Promise<number> {
        return dbLogs.logMeasurement(this.db, m, this.writeLock);
    }

    async getLogs(limit: number = 1000, offset: number = 0): Promise<any[]> {
        return dbLogs.getLogs(this.db, limit, offset);
    }

    async getMeasurementsByRange(startTime: number, endTime: number): Promise<any[]> {
        return dbLogs.getMeasurementsByRange(this.db, startTime, endTime);
    }

    /**
     * Get distinct stations that have measurement data, for the raw export station picker.
     */
    async getDistinctMeasurementStations(): Promise<Array<{ station_id: number; station_name: string }>> {
        return dbLogs.getDistinctMeasurementStations(this.db);
    }

    /**
     * Get raw measurements for a specific station within a time range.
     * Returns raw_line and all fields needed to reconstruct it if raw_line is missing.
     */
    async getRawMeasurementsByStationAndRange(
        stationId: number | null,
        startTime: number,
        endTime: number
    ): Promise<any[]> {
        return dbLogs.getRawMeasurementsByStationAndRange(this.db, stationId, startTime, endTime);
    }

    async getLogsByRange(startTime: number, endTime: number): Promise<any[]> {
        return dbLogs.getLogsByRange(this.db, startTime, endTime);
    }

    async getLogById(id: number): Promise<any | null> {
        return dbLogs.getLogById(this.db, id);
    }

    async deleteLog(id: number): Promise<void> {
        return dbLogs.deleteLog(this.db, id);
    }

    // Batch Archive Methods
    async saveBatchArchive(item: any, resultsJson: string): Promise<void> {
        return dbBatch.saveBatchArchive(this.db, item, resultsJson);
    }

    async getBatchHistory(userId?: number, isAdmin: boolean = false, limit: number = 100, offset: number = 0): Promise<any[]> {
        return dbBatch.getBatchHistory(this.db, userId, isAdmin, limit, offset);
    }

    async getBatchResult(analysisId: string): Promise<any | undefined> {
        return dbBatch.getBatchResult(this.db, analysisId);
    }

    async deleteBatchArchive(analysisId: string, userId?: number, isAdmin: boolean = false): Promise<void> {
        return dbBatch.deleteBatchArchive(this.db, analysisId, userId, isAdmin);
    }

    async renameBatchArchive(analysis_id: string, name: string, userId?: number, isAdmin: boolean = false): Promise<void> {
        return dbBatch.renameBatchArchive(this.db, analysis_id, name, userId, isAdmin);
    }

    // Batch Measurements Methods
    async saveBatchMeasurements(analysisId: string, measurements: any[]): Promise<void> {
        return dbBatch.saveBatchMeasurements(this.db, analysisId, measurements, this.writeLock);
    }

    async getBatchMeasurements(analysisId: string): Promise<any[]> {
        return dbBatch.getBatchMeasurements(this.db, analysisId);
    }

    // Measurement query with flexible filters for analytics endpoints
    async queryMeasurements(options: {
        startTime?: number;
        endTime?: number;
        stationIds?: number[];
        minConfidence?: number;
        maxConfidence?: number;
        minFrequency?: number;
        maxFrequency?: number;
        limit?: number;
        offset?: number;
    }): Promise<{ results: any[], total: number }> {
        return dbAnalytics.queryMeasurements(this.db, options);
    }

    async getSpatialAnalytics(lat: number, lon: number, radiusMeters: number, limit: number = 100, offset: number = 0, stationIds?: number[]): Promise<{ results: any[], total: number }> {
        return dbAnalytics.getSpatialAnalytics(this.db, lat, lon, radiusMeters, limit, offset, stationIds);
    }

    async getPolygonSpatialAnalytics(polygon: { lat: number; lng: number }[], limit: number = 100, offset: number = 0, stationIds?: number[]): Promise<{ results: any[], total: number }> {
        return dbAnalytics.getPolygonSpatialAnalytics(this.db, polygon, limit, offset, stationIds);
    }

    async updateLogRemark(id: number, remark: string): Promise<void> {
        return dbLogs.updateLogRemark(this.db, id, remark);
    }

    async getFrequencyAnalytics(startTime: number, endTime: number, stationIds?: number[]): Promise<any[]> {
        return dbAnalytics.getFrequencyAnalytics(this.db, startTime, endTime, stationIds);
    }

    async getTemporalAnalytics(startTime: number, endTime: number, bucketSize: 'hour' | 'day', stationIds?: number[]): Promise<any[]> {
        return dbAnalytics.getTemporalAnalytics(this.db, startTime, endTime, bucketSize, stationIds);
    }

    // ====================================================================
    // Phase 1: Transmitter History
    // ====================================================================
    async getTransmitterHistory(startTime: number, endTime: number, freqMin?: number, freqMax?: number, limit: number = 2000, stationIds?: number[]): Promise<any[]> {
        return dbAnalytics.getTransmitterHistory(this.db, startTime, endTime, freqMin, freqMax, limit, stationIds);
    }

    // ====================================================================
    // Phase 2: Heatmap Data
    // ====================================================================
    async getHeatmapData(startTime: number, endTime: number, freqMin?: number, freqMax?: number, limit: number = 10000, stationIds?: number[]): Promise<any[]> {
        return dbAnalytics.getHeatmapData(this.db, startTime, endTime, freqMin, freqMax, stationIds);
    }

    // ====================================================================
    // Phase 3: Station Health
    // ====================================================================
    async createHealthTables(): Promise<void> {
        return dbHealth.createHealthTables(this.db);
    }

    async insertHealthLog(stationId: number, status: string, latencyMs: number | null, bearingRate: number | null, avgConfidence: number | null): Promise<void> {
        return dbHealth.insertHealthLog(this.db, stationId, status, latencyMs, bearingRate, avgConfidence);
    }

    async getStationHealthHistory(stationId: number, startTime: number, endTime: number, limit: number = 500): Promise<any[]> {
        return dbHealth.getStationHealthHistory(this.db, stationId, startTime, endTime, limit);
    }

    async getStationHealthSummary(): Promise<any[]> {
        return dbHealth.getStationHealthSummary(this.db);
    }

    // ====================================================================
    // Phase 4: Alerts
    // ====================================================================
    async createAlertTables(): Promise<void> {
        return dbAlerts.createAlertTables(this.db);
    }

    async createAlertRule(userId: number, name: string, type: string, configJson: string): Promise<number> {
        return dbAlerts.createAlertRule(this.db, userId, name, type, configJson);
    }

    async getAlertRules(userId: number): Promise<any[]> {
        return dbAlerts.getAlertRules(this.db, userId);
    }

    async getAllEnabledAlertRules(): Promise<any[]> {
        return dbAlerts.getAllEnabledAlertRules(this.db);
    }

    async updateAlertRule(id: number, userId: number, updates: any): Promise<void> {
        return dbAlerts.updateAlertRule(this.db, id, userId, updates);
    }

    async deleteAlertRule(id: number, userId: number): Promise<void> {
        return dbAlerts.deleteAlertRule(this.db, id, userId);
    }

    async insertAlertEvent(ruleId: number, message: string, dataJson: string, logId?: number): Promise<number> {
        return dbAlerts.insertAlertEvent(this.db, ruleId, message, dataJson, logId || null);
    }

    async getAlertEvents(userId: number, limit: number = 50, offset: number = 0): Promise<any[]> {
        return dbAlerts.getAlertEvents(this.db, userId, limit, offset);
    }

    async acknowledgeAlertEvent(eventId: number): Promise<void> {
        return dbAlerts.acknowledgeAlert(this.db, eventId);
    }

    async getUnacknowledgedAlertCount(userId: number): Promise<number> {
        return dbAlerts.getUnacknowledgedAlertCount(this.db, userId);
    }

    // ====================================================================
    // Phase 5: Map Annotations
    // ====================================================================
    async createAnnotationTables(): Promise<void> {
        return dbAnnotations.createAnnotationTables(this.db);
    }

    async createAnnotation(userId: number, lat: number, lon: number, title: string, description?: string, color?: string, icon?: string): Promise<number> {
        return dbAnnotations.createAnnotation(this.db, userId, lat, lon, title, description, color, icon);
    }

    async getAnnotations(): Promise<any[]> {
        return dbAnnotations.getAnnotations(this.db);
    }

    async updateAnnotation(id: number, userId: number, userRole: string, updates: any): Promise<boolean> {
        return dbAnnotations.updateAnnotation(this.db, id, userId, userRole, updates);
    }

    async deleteAnnotation(id: number, userId: number, userRole: string): Promise<boolean> {
        return dbAnnotations.deleteAnnotation(this.db, id, userId, userRole);
    }

    // ====================================================================
    // Map Labels (Persistent)
    // ====================================================================
    async createLabel(userId: number, lat: number, lon: number, text: string, color?: string, fontSize?: number): Promise<number> {
        return dbLabels.createLabel(this.db, userId, lat, lon, text, color, fontSize);
    }

    async getLabels(): Promise<any[]> {
        return dbLabels.getLabels(this.db);
    }

    async updateLabel(id: number, userId: number, userRole: string, updates: any): Promise<boolean> {
        return dbLabels.updateLabel(this.db, id, userId, userRole, updates);
    }

    async deleteLabel(id: number, userId: number, userRole: string): Promise<boolean> {
        return dbLabels.deleteLabel(this.db, id, userId, userRole);
    }
}
