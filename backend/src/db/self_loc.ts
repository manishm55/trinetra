import sqlite3 from 'sqlite3';
import { SelfLocPreset, SelfLocSession, SelfLocMeasurement, SelfLocLog } from '../types';

/**
 * Self-Localization DB operations
 */

export const getPresets = (db: sqlite3.Database): Promise<SelfLocPreset[]> => {
  return new Promise((resolve, reject) => {
    db.all(`SELECT * FROM self_loc_presets ORDER BY name ASC`, (err, rows) => {
      if (err) reject(err);
      else resolve(rows as SelfLocPreset[]);
    });
  });
};

export const savePreset = (db: sqlite3.Database, preset: SelfLocPreset): Promise<number> => {
  return new Promise((resolve, reject) => {
    db.run(
      `INSERT INTO self_loc_presets (name, latitude, longitude, frequency, created_at) VALUES (?, ?, ?, ?, ?)`,
      [preset.name, preset.latitude, preset.longitude, preset.frequency, preset.created_at || Date.now()],
      function(err) {
        if (err) reject(err);
        else resolve(this.lastID);
      }
    );
  });
};

export const deletePreset = (db: sqlite3.Database, id: number): Promise<void> => {
  return new Promise((resolve, reject) => {
    db.run(`DELETE FROM self_loc_presets WHERE id = ?`, [id], (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
};

export const updatePreset = (db: sqlite3.Database, id: number, preset: Partial<SelfLocPreset>): Promise<void> => {
  return new Promise((resolve, reject) => {
    const fields: string[] = [];
    const values: any[] = [];
    
    if (preset.name !== undefined) { fields.push('name = ?'); values.push(preset.name); }
    if (preset.latitude !== undefined) { fields.push('latitude = ?'); values.push(preset.latitude); }
    if (preset.longitude !== undefined) { fields.push('longitude = ?'); values.push(preset.longitude); }
    if (preset.frequency !== undefined) { fields.push('frequency = ?'); values.push(preset.frequency); }
    
    if (fields.length === 0) return resolve();
    
    values.push(id);
    db.run(
      `UPDATE self_loc_presets SET ${fields.join(', ')} WHERE id = ?`,
      values,
      (err) => {
        if (err) reject(err);
        else resolve();
      }
    );
  });
};

export const startSession = (db: sqlite3.Database, stationId: number, name?: string): Promise<number> => {
  return new Promise((resolve, reject) => {
    db.run(
      `INSERT INTO self_loc_sessions (station_id, start_time, name) VALUES (?, ?, ?)`,
      [stationId, Date.now(), name || `Session ${new Date().toLocaleString()}`],
      function(err) {
        if (err) reject(err);
        else resolve(this.lastID);
      }
    );
  });
};

export const stopSession = (db: sqlite3.Database, sessionId: number): Promise<void> => {
  return new Promise((resolve, reject) => {
    db.run(`UPDATE self_loc_sessions SET end_time = ? WHERE id = ?`, [Date.now(), sessionId], (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
};

export const addMeasurements = (db: sqlite3.Database, sessionId: number, measurements: any[]): Promise<void> => {
  return new Promise((resolve, reject) => {
    if (!measurements || measurements.length === 0) return resolve();

    const stmt = db.prepare(`
      INSERT INTO self_loc_measurements 
      (session_id, timestamp, bearing, confidence, power, frequency, ref_lat, ref_lon, ref_name) 
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    db.serialize(() => {
      db.run('BEGIN TRANSACTION');
      measurements.forEach(m => {
        stmt.run([
          sessionId, 
          m.timestamp, 
          m.bearing, 
          m.confidence, 
          m.power, 
          m.frequency, 
          m.ref_lat, 
          m.ref_lon, 
          m.ref_name
        ]);
      });
      stmt.finalize();
      db.run('COMMIT', (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  });
};

export const saveLog = (db: sqlite3.Database, log: SelfLocLog): Promise<number> => {
  return new Promise((resolve, reject) => {
    db.run(
      `INSERT INTO self_loc_logs (session_id, timestamp, latitude, longitude, confidence, error_radius, remark, participating_refs, gdop, cross_angle, residual_error) 
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        log.session_id, 
        log.timestamp, 
        log.latitude, 
        log.longitude, 
        log.confidence, 
        log.error_radius, 
        log.remark, 
        log.participating_refs,
        log.gdop || null,
        log.cross_angle || null,
        log.residual_error || null
      ],
      function(err) {
        if (err) reject(err);
        else resolve(this.lastID);
      }
    );
  });
};

export const getLogs = (db: sqlite3.Database, limit: number = 50): Promise<any[]> => {
  return new Promise((resolve, reject) => {
    db.all(`
      SELECT l.*, s.name as session_name, st.name as station_name 
      FROM self_loc_logs l
      LEFT JOIN self_loc_sessions s ON l.session_id = s.id
      LEFT JOIN stations st ON s.station_id = st.station_id
      ORDER BY l.timestamp DESC LIMIT ?
    `, [limit], (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
};

export const getSessionData = (db: sqlite3.Database, sessionId: number): Promise<{ session: SelfLocSession, measurements: SelfLocMeasurement[], logs: SelfLocLog[] }> => {
  return new Promise((resolve, reject) => {
    const data: any = { session: null, measurements: [], logs: [] };
    
    db.get(`SELECT * FROM self_loc_sessions WHERE id = ?`, [sessionId], (err, row) => {
      if (err) return reject(err);
      data.session = row;
      
      db.all(`SELECT * FROM self_loc_measurements WHERE session_id = ?`, [sessionId], (err, mRows) => {
        if (err) return reject(err);
        data.measurements = mRows;
        
        db.all(`SELECT * FROM self_loc_logs WHERE session_id = ?`, [sessionId], (err, lRows) => {
          if (err) return reject(err);
          data.logs = lRows;
          resolve(data);
        });
      });
    });
  });
};

export const getSessions = (db: sqlite3.Database, limit: number = 20): Promise<any[]> => {
  return new Promise((resolve, reject) => {
    db.all(`
      SELECT s.*, st.name as station_name, 
             (SELECT COUNT(*) FROM self_loc_measurements WHERE session_id = s.id) as measurement_count
      FROM self_loc_sessions s
      LEFT JOIN stations st ON s.station_id = st.station_id
      ORDER BY s.start_time DESC LIMIT ?
    `, [limit], (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
};

/**
 * Delete a session and all associated measurements/logs via ON DELETE CASCADE
 */
export const deleteSession = (db: sqlite3.Database, sessionId: number): Promise<void> => {
  return new Promise((resolve, reject) => {
    db.run(`DELETE FROM self_loc_sessions WHERE id = ?`, [sessionId], (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
};

export const updateLogTrueLocation = (db: sqlite3.Database, id: number, trueLat: number | null, trueLon: number | null): Promise<void> => {
  return new Promise((resolve, reject) => {
    db.run(
      `UPDATE self_loc_logs SET true_latitude = ?, true_longitude = ? WHERE id = ?`,
      [trueLat, trueLon, id],
      (err) => {
        if (err) reject(err);
        else resolve();
      }
    );
  });
};
