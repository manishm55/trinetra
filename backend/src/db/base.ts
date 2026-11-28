import sqlite3 from 'sqlite3';

export const initPragmas = (db: sqlite3.Database) => {
  db.serialize(() => {
    db.run("PRAGMA foreign_keys = ON");
    db.run("PRAGMA journal_mode = WAL");
    db.run("PRAGMA synchronous = NORMAL");
  });
};

export const createBaseTables = (db: sqlite3.Database): Promise<void> => {
  return new Promise((resolve, reject) => {
    db.serialize(() => {
      // Create Users Table
      db.run(`
        CREATE TABLE IF NOT EXISTS users (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          username TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          email TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'user',
          created_at INTEGER NOT NULL,
          must_change_password INTEGER NOT NULL DEFAULT 0,
          is_deleted INTEGER NOT NULL DEFAULT 0
        )
      `);

      // Create Stations Table
      db.run(`
        CREATE TABLE IF NOT EXISTS stations (
          station_id INTEGER PRIMARY KEY, 
          name TEXT NOT NULL UNIQUE,
          apikey TEXT,
          apikey_created_at INTEGER,
          apikey_last_used_at INTEGER,
          apikey_disabled INTEGER DEFAULT 0,
          latitude REAL,
          longitude REAL,
          freq INTEGER,
          antenna_type TEXT,
          active INTEGER DEFAULT 1,
          is_deleted INTEGER DEFAULT 0,
          group_id INTEGER,
          heading REAL,
          calibration_offset_deg REAL DEFAULT 0,
          weight REAL DEFAULT 1.0,
          noise_floor REAL DEFAULT -120,
          beamwidth REAL DEFAULT 360
        )
      `);

      // Create Localization Logs Table
      db.run(`
        CREATE TABLE IF NOT EXISTS localization_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          timestamp INTEGER,
          latitude REAL,
          longitude REAL,
          confidence REAL,
          frequency INTEGER,
          error_radius REAL,
          ellipse_angle REAL,
          user_id INTEGER,
          remark TEXT,
          participating_stations TEXT,
          geohash TEXT,
          FOREIGN KEY (user_id) REFERENCES users(id)
        )
      `);

      // Create Batch Archives Table
      db.run(`
        CREATE TABLE IF NOT EXISTS batch_archives (
          analysis_id TEXT PRIMARY KEY,
          user_id INTEGER,
          timestamp INTEGER NOT NULL,
          type TEXT NOT NULL,
          name TEXT,
          file_count INTEGER,
          result_count INTEGER,
          status TEXT,
          results_json TEXT,
          FOREIGN KEY (user_id) REFERENCES users(id)
        )
      `);

      // Create Measurements Table
      db.run(`
        CREATE TABLE IF NOT EXISTS measurements (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          timestamp INTEGER NOT NULL,
          station_id INTEGER,
          station_name TEXT,
          measured_lat REAL,
          measured_lon REAL,
          bearing REAL,
          confidence REAL,
          power REAL,
          frequency INTEGER,
          heading REAL,
          antenna_type TEXT,
          calibration_offset_deg REAL DEFAULT 0,
          integration_time INTEGER,
          latency INTEGER,
          callsign TEXT,
          rx_status TEXT,
          doa_json TEXT,
          raw_line TEXT,
          analysis_id TEXT,
          geohash TEXT,
          is_noise INTEGER DEFAULT 0,
          FOREIGN KEY (station_id) REFERENCES stations(station_id),
          FOREIGN KEY (analysis_id) REFERENCES batch_archives(analysis_id) ON DELETE CASCADE
        )
      `);

      // Create Junction Table
      db.run(`
        CREATE TABLE IF NOT EXISTS localization_measurements (
          localization_id INTEGER,
          measurement_id INTEGER,
          PRIMARY KEY (localization_id, measurement_id),
          FOREIGN KEY (localization_id) REFERENCES localization_logs(id) ON DELETE CASCADE,
          FOREIGN KEY (measurement_id) REFERENCES measurements(id) ON DELETE RESTRICT
        )
      `);

      // Indices
      db.run(`CREATE INDEX IF NOT EXISTS idx_logs_timestamp ON localization_logs (timestamp)`);
      db.run(`CREATE INDEX IF NOT EXISTS idx_logs_geo ON localization_logs (latitude, longitude)`);
      db.run(`CREATE INDEX IF NOT EXISTS idx_logs_frequency ON localization_logs (frequency)`);
      db.run(`CREATE INDEX IF NOT EXISTS idx_batch_timestamp ON batch_archives (timestamp)`);
      db.run(`CREATE INDEX IF NOT EXISTS idx_batch_archives_user ON batch_archives (user_id)`);
      db.run(`CREATE INDEX IF NOT EXISTS idx_measurements_analysis ON measurements (analysis_id)`);
      db.run(`CREATE INDEX IF NOT EXISTS idx_measurements_timestamp ON measurements (timestamp)`);
      db.run(`CREATE INDEX IF NOT EXISTS idx_measurements_station_freq ON measurements (station_id, frequency)`);
      db.run(`CREATE INDEX IF NOT EXISTS idx_measurements_station ON measurements (station_id)`);
      db.run(`CREATE INDEX IF NOT EXISTS idx_loc_meas_measurement ON localization_measurements (measurement_id)`);
      db.run(`CREATE UNIQUE INDEX IF NOT EXISTS idx_measurements_unique_event ON measurements (timestamp, station_id, frequency)`);

      // Additional Tables (user_stations, refresh_tokens)
      db.run(`
        CREATE TABLE IF NOT EXISTS user_stations (
          user_id INTEGER NOT NULL,
          station_id INTEGER NOT NULL,
          is_owner INTEGER DEFAULT 0,
          permissions TEXT DEFAULT 'read',
          PRIMARY KEY (user_id, station_id),
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
          FOREIGN KEY (station_id) REFERENCES stations(station_id) ON DELETE CASCADE
        )
      `);

      db.run(`
        CREATE TABLE IF NOT EXISTS refresh_tokens (
          token TEXT PRIMARY KEY,
          user_id INTEGER NOT NULL,
          expires_at INTEGER NOT NULL,
          revoked_at INTEGER,
          created_at INTEGER NOT NULL,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )
      `);

      // Station Health Table
      db.run(`
        CREATE TABLE IF NOT EXISTS station_health_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          station_id INTEGER NOT NULL,
          timestamp INTEGER NOT NULL,
          status TEXT NOT NULL,
          latency_ms INTEGER,
          bearing_rate REAL,
          avg_confidence REAL,
          FOREIGN KEY (station_id) REFERENCES stations(station_id)
        )
      `);
      db.run(`CREATE INDEX IF NOT EXISTS idx_health_station_time ON station_health_logs(station_id, timestamp)`);

      // Alert Rules & Events
      db.run(`
        CREATE TABLE IF NOT EXISTS alert_rules (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL,
          name TEXT NOT NULL,
          type TEXT NOT NULL,
          config_json TEXT NOT NULL,
          enabled INTEGER DEFAULT 1,
          created_at INTEGER NOT NULL,
          FOREIGN KEY (user_id) REFERENCES users(id)
        )
      `);
      db.run(`
        CREATE TABLE IF NOT EXISTS alert_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          rule_id INTEGER NOT NULL,
          timestamp INTEGER NOT NULL,
          message TEXT NOT NULL,
          data_json TEXT,
          localization_log_id INTEGER,
          acknowledged INTEGER DEFAULT 0,
          FOREIGN KEY (rule_id) REFERENCES alert_rules(id) ON DELETE CASCADE,
          FOREIGN KEY (localization_log_id) REFERENCES localization_logs(id)
        )
      `);

      // Map Annotations
      db.run(`
        CREATE TABLE IF NOT EXISTS map_annotations (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL,
          latitude REAL NOT NULL,
          longitude REAL NOT NULL,
          title TEXT NOT NULL,
          description TEXT,
          color TEXT DEFAULT '#3B82F6',
          icon TEXT DEFAULT 'pin',
          created_at INTEGER NOT NULL,
          updated_at INTEGER,
          FOREIGN KEY (user_id) REFERENCES users(id)
        )
      `);
      
      // --- Self-Localization Tables ---
      
      // Presets for reference points
      db.run(`
        CREATE TABLE IF NOT EXISTS self_loc_presets (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          latitude REAL NOT NULL,
          longitude REAL NOT NULL,
          frequency INTEGER NOT NULL,
          created_at INTEGER NOT NULL
        )
      `);

      // Recording sessions
      db.run(`
        CREATE TABLE IF NOT EXISTS self_loc_sessions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          station_id INTEGER NOT NULL,
          start_time INTEGER NOT NULL,
          end_time INTEGER,
          name TEXT,
          FOREIGN KEY (station_id) REFERENCES stations(station_id) ON DELETE CASCADE
        )
      `);

      // Captured bearings within a session
      db.run(`
        CREATE TABLE IF NOT EXISTS self_loc_measurements (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          session_id INTEGER NOT NULL,
          timestamp INTEGER NOT NULL,
          bearing REAL NOT NULL,
          confidence REAL,
          power REAL,
          frequency INTEGER,
          ref_lat REAL,
          ref_lon REAL,
          ref_name TEXT,
          is_selected INTEGER DEFAULT 1,
          FOREIGN KEY (session_id) REFERENCES self_loc_sessions(id) ON DELETE CASCADE
        )
      `);

      // Localization results (Fixes)
      db.run(`
        CREATE TABLE IF NOT EXISTS self_loc_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          session_id INTEGER NOT NULL,
          timestamp INTEGER NOT NULL,
          latitude REAL NOT NULL,
          longitude REAL NOT NULL,
          confidence REAL,
          error_radius REAL,
          remark TEXT,
          participating_refs TEXT,
          gdop REAL,
          cross_angle REAL,
          residual_error REAL,
          true_latitude REAL,
          true_longitude REAL,
          FOREIGN KEY (session_id) REFERENCES self_loc_sessions(id) ON DELETE CASCADE
        )
      `);

      // Indices for S-Loc
      db.run(`CREATE INDEX IF NOT EXISTS idx_sloc_meas_session ON self_loc_measurements(session_id)`);
      db.run(`CREATE INDEX IF NOT EXISTS idx_sloc_logs_session ON self_loc_logs(session_id)`);

      // Persistent Map Labels
      db.run(`
        CREATE TABLE IF NOT EXISTS map_labels (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL,
          latitude REAL NOT NULL,
          longitude REAL NOT NULL,
          text TEXT NOT NULL,
          color TEXT DEFAULT '#ffffff',
          font_size INTEGER DEFAULT 14,
          created_at INTEGER NOT NULL,
          updated_at INTEGER,
          FOREIGN KEY (user_id) REFERENCES users(id)
        )
      `);

      // System Settings Table
      db.run(`
        CREATE TABLE IF NOT EXISTS system_settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        )
      `, (err: Error | null) => {
        if (err) reject(err);
        else resolve();
      });
    });
  });
};
