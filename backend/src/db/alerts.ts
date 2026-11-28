import sqlite3 from 'sqlite3';

export const createAlertTables = (db: sqlite3.Database): Promise<void> => {
    return Promise.resolve();
};

export const createAlertRule = (db: sqlite3.Database, userId: number, name: string, type: string, configJson: string): Promise<number> => {
    return new Promise((resolve, reject) => {
        db.run(
            'INSERT INTO alert_rules (user_id, name, type, config_json, created_at) VALUES (?, ?, ?, ?, ?)',
            [userId, name, type, configJson, Date.now()],
            function (this: any, err) { if (err) reject(err); else resolve(this.lastID); }
        );
    });
};

export const getAlertRules = (db: sqlite3.Database, userId: number): Promise<any[]> => {
    return new Promise((resolve, reject) => {
        db.all('SELECT * FROM alert_rules WHERE user_id = ? ORDER BY created_at DESC', [userId], (err, rows) => {
            if (err) reject(err); else resolve(rows || []);
        });
    });
};

export const updateAlertRule = (db: sqlite3.Database, id: number, userId: number, updates: any): Promise<void> => {
    const fields: string[] = [];
    const values: any[] = [];
    if (updates.name !== undefined) { fields.push('name = ?'); values.push(updates.name); }
    if (updates.type !== undefined) { fields.push('type = ?'); values.push(updates.type); }
    if (updates.config_json !== undefined) { fields.push('config_json = ?'); values.push(updates.config_json); }
    if (updates.enabled !== undefined) { fields.push('enabled = ?'); values.push(updates.enabled); }
    
    if (fields.length === 0) return Promise.resolve();
    
    values.push(id, userId);
    return new Promise((resolve, reject) => {
        db.run(`UPDATE alert_rules SET ${fields.join(', ')} WHERE id = ? AND user_id = ?`, values,
            (err) => { if (err) reject(err); else resolve(); });
    });
};

export const deleteAlertRule = (db: sqlite3.Database, id: number, userId: number): Promise<void> => {
    return new Promise((resolve, reject) => {
        db.run('DELETE FROM alert_rules WHERE id = ? AND user_id = ?', [id, userId], function(this: any, err) {
            if (err) reject(err);
            else if (this.changes === 0) reject(new Error('Rule not found or access denied'));
            else resolve();
        });
    });
};

export const getAlertEvents = (db: sqlite3.Database, userId: number, limit: number = 50, offset: number = 0): Promise<any[]> => {
    return new Promise((resolve, reject) => {
        db.all(`
            SELECT e.*, r.name as rule_name, r.type as rule_type,
                   ll.latitude as log_latitude, ll.longitude as log_longitude,
                   ll.confidence as log_confidence, ll.frequency as log_frequency,
                   ll.timestamp as log_timestamp, ll.error_radius as log_error_radius,
                   GROUP_CONCAT(COALESCE(s.name, m.station_name)) as station_names
            FROM alert_events e
            JOIN alert_rules r ON e.rule_id = r.id
            LEFT JOIN localization_logs ll ON e.localization_log_id = ll.id
            LEFT JOIN localization_measurements lm ON ll.id = lm.localization_id
            LEFT JOIN measurements m ON lm.measurement_id = m.id
            LEFT JOIN stations s ON m.station_id = s.station_id
            WHERE r.user_id = ?
            GROUP BY e.id
            ORDER BY e.timestamp DESC
            LIMIT ? OFFSET ?
        `, [userId, limit, offset], (err, rows) => {
            if (err) reject(err); else resolve(rows || []);
        });
    });
};

export const getUnacknowledgedAlertCount = (db: sqlite3.Database, userId: number): Promise<number> => {
    return new Promise((resolve, reject) => {
        db.get(`
            SELECT COUNT(*) as count
            FROM alert_events e
            JOIN alert_rules r ON e.rule_id = r.id
            WHERE r.user_id = ? AND e.acknowledged = 0
        `, [userId], (err, row: any) => {
            if (err) reject(err); else resolve(row?.count || 0);
        });
    });
};

export const acknowledgeAlert = (db: sqlite3.Database, id: number): Promise<void> => {
    return new Promise((resolve, reject) => {
        db.run('UPDATE alert_events SET acknowledged = 1 WHERE id = ?', [id], (err) => {
            if (err) reject(err); else resolve();
        });
    });
};

export const insertAlertEvent = (db: sqlite3.Database, ruleId: number, message: string, dataJson: string, localizationLogId: number | null): Promise<number> => {
    return new Promise((resolve, reject) => {
        db.run(
            'INSERT INTO alert_events (rule_id, timestamp, message, data_json, localization_log_id) VALUES (?, ?, ?, ?, ?)',
            [ruleId, Date.now(), message, dataJson, localizationLogId],
            function (this: any, err) { if (err) reject(err); else resolve(this.lastID); }
        );
    });
};

export const getAllEnabledAlertRules = (db: sqlite3.Database): Promise<any[]> => {
    return new Promise((resolve, reject) => {
        db.all('SELECT * FROM alert_rules WHERE enabled = 1', (err, rows) => {
            if (err) reject(err); else resolve(rows || []);
        });
    });
};
