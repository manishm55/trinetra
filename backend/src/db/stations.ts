import sqlite3 from 'sqlite3';
import { Station } from '../types';

export const getAllStations = (db: sqlite3.Database): Promise<Station[]> => {
    return new Promise((resolve, reject) => {
        db.all('SELECT * FROM stations WHERE is_deleted = 0', (err, rows: any[]) => {
            if (err) reject(err);
            else resolve(rows.map(row => ({ ...row, active: row.active === 1 })));
        });
    });
};

export const getStation = (db: sqlite3.Database, id: number): Promise<Station | undefined> => {
    return new Promise((resolve, reject) => {
        db.get('SELECT * FROM stations WHERE station_id = ? AND is_deleted = 0', [id], (err, row: any) => {
            if (err) reject(err);
            else resolve(row ? { ...row, active: row.active === 1 } : undefined);
        });
    });
};

export const createStation = (db: sqlite3.Database, station: Station): Promise<number> => {
    return new Promise((resolve, reject) => {
        const stmt = db.prepare(`
            INSERT INTO stations (station_id, name, apikey, apikey_created_at, apikey_last_used_at, apikey_disabled, latitude, longitude, freq, antenna_type, active, group_id, heading, calibration_offset_deg, weight, noise_floor, beamwidth, ip_address, ssh_username, ssh_password, ssh_key)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        stmt.run(
            station.station_id || null,
            station.name,
            station.apikey,
            station.apikey_created_at || Date.now(),
            station.apikey_last_used_at || null,
            station.apikey_disabled ? 1 : 0,
            station.latitude,
            station.longitude,
            station.freq,
            station.antenna_type,
            station.active ? 1 : 0,
            station.group_id,
            station.heading,
            station.calibration_offset_deg || 0,
            station.weight || 1.0,
            station.noise_floor || -120,
            station.beamwidth || 360,
            station.ip_address || null,
            station.ssh_username || null,
            station.ssh_password || null,
            station.ssh_key || null,
            function (this: any, err: Error | null) {
                if (err) reject(err);
                else resolve(this.lastID);
            }
        );
        stmt.finalize();
    });
};

export const updateStation = (db: sqlite3.Database, id: number, station: Partial<Station>): Promise<void> => {
    return new Promise((resolve, reject) => {
        const fields = Object.keys(station).filter(key => key !== 'station_id');
        if (fields.length === 0) { resolve(); return; }
        const setClause = fields.map(f => `${f} = ?`).join(', ');
        const values = fields.map(f => {
            const val = (station as any)[f];
            return f === 'active' ? (val ? 1 : 0) : val;
        });
        db.run(`UPDATE stations SET ${setClause} WHERE station_id = ?`, [...values, id], (err) => {
            if (err) reject(err);
            else resolve();
        });
    });
};

export const deleteStation = (db: sqlite3.Database, id: number): Promise<void> => {
    return new Promise((resolve, reject) => {
        db.serialize(() => {
            db.run('DELETE FROM user_stations WHERE station_id = ?', [id]);
            const suffix = `_deleted_${Date.now()}`;
            db.run(`
                UPDATE stations 
                SET is_deleted = 1, active = 0, name = name || ? 
                WHERE station_id = ?
            `, [suffix, id], (err) => {
                if (err) reject(err);
                else resolve();
            });
        });
    });
};

export const assignStationToUser = (db: sqlite3.Database, userId: number, stationId: number): Promise<void> => {
    return new Promise((resolve, reject) => {
        db.run('INSERT OR IGNORE INTO user_stations (user_id, station_id) VALUES (?, ?)', [userId, stationId], (err) => {
            if (err) reject(err);
            else resolve();
        });
    });
};export const getStationCount = (db: sqlite3.Database): Promise<number> => {
    return new Promise((resolve, reject) => {
        db.get('SELECT COUNT(*) as count FROM stations', (err, row: any) => {
            if (err) reject(err);
            else resolve(row.count);
        });
    });
};

export const assignStationsToAdmin = (db: sqlite3.Database, adminId: number): Promise<void> => {
    return new Promise((resolve, reject) => {
        db.run(`
            INSERT INTO user_stations (user_id, station_id)
            SELECT ?, station_id FROM stations s
            WHERE NOT EXISTS (SELECT 1 FROM user_stations us WHERE us.station_id = s.station_id)
        `, [adminId], (err) => {
            if (err) reject(err);
            else resolve();
        });
    });
};

export const defaultStations: Station[] = [
    {
        station_id: 3826,
        name: 'kraken_one',
        apikey: 'c7301b17829fd3d6',
        latitude: 50.73698963565033,
        longitude: 7.009624403772563,
        freq: 433420000,
        antenna_type: 'UCA',
        active: true,
        group_id: 1531,
        heading: 0
    },
    {
        station_id: 3827,
        name: 'kraken_two',
        apikey: '6c72753aaae0141b',
        latitude: 50.75053003467639,
        longitude: 7.130660264638948,
        freq: 433420000,
        antenna_type: 'UCA',
        active: true,
        group_id: 1531,
        heading: 0
    },
    {
        station_id: 3828,
        name: 'kraken_three',
        apikey: '6c72753aaae0141c',
        latitude: 50.85053003467639,
        longitude: 7.330660264638948,
        freq: 433420000,
        antenna_type: 'UCA',
        active: true,
        group_id: 1531,
        heading: 0
    }
];

export const getStationByApiKey = (db: sqlite3.Database, apikey: string): Promise<Station | undefined> => {
    return new Promise((resolve, reject) => {
        db.get('SELECT * FROM stations WHERE apikey = ? AND is_deleted = 0', [apikey], (err, row: any) => {
            if (err) reject(err);
            else resolve(row ? { ...row, active: row.active === 1 } : undefined);
        });
    });
};

export const getStationsByUser = (db: sqlite3.Database, userId: number): Promise<Station[]> => {
    return new Promise((resolve, reject) => {
        db.all(`
            SELECT s.* FROM stations s
            JOIN user_stations us ON s.station_id = us.station_id
            WHERE us.user_id = ? AND s.is_deleted = 0
        `, [userId], (err, rows: any[]) => {
            if (err) reject(err);
            else resolve(rows.map(row => ({ ...row, active: row.active === 1 })));
        });
    });
};

export const getUsersByStation = (db: sqlite3.Database, stationId: number): Promise<number[]> => {
    return new Promise((resolve, reject) => {
        db.all(`
            SELECT us.user_id 
            FROM user_stations us
            JOIN users u ON us.user_id = u.id
            WHERE us.station_id = ? AND u.is_deleted = 0
        `, [stationId], (err, rows: any[]) => {
            if (err) reject(err);
            else resolve(rows.map(r => r.user_id));
        });
    });
};

export const unassignStationFromUser = (db: sqlite3.Database, userId: number, stationId: number): Promise<void> => {
    return new Promise((resolve, reject) => {
        db.run('DELETE FROM user_stations WHERE user_id = ? AND station_id = ?', [userId, stationId], (err) => {
            if (err) reject(err);
            else resolve();
        });
    });
};

export const clearStationAssignments = (db: sqlite3.Database, stationId: number): Promise<void> => {
    return new Promise((resolve, reject) => {
        db.run('DELETE FROM user_stations WHERE station_id = ?', [stationId], (err) => {
            if (err) reject(err);
            else resolve();
        });
    });
};
