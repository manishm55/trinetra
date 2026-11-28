import sqlite3 from 'sqlite3';
import { User } from '../types';

export const createUser = (db: sqlite3.Database, username: string, passwordHash: string, email: string, role: 'admin' | 'user' = 'user', mustChangePassword: number = 0): Promise<number> => {
    return new Promise((resolve, reject) => {
        const stmt = db.prepare(`
            INSERT INTO users (username, password_hash, email, role, created_at, must_change_password)
            VALUES (?, ?, ?, ?, ?, ?)
        `);
        stmt.run(username, passwordHash, email, role, Date.now(), mustChangePassword, function (this: any, err: Error | null) {
            if (err) reject(err);
            else resolve(this.lastID);
        });
        stmt.finalize();
    });
};

export const getUserByUsername = (db: sqlite3.Database, username: string): Promise<User | undefined> => {
    return new Promise((resolve, reject) => {
        db.get('SELECT * FROM users WHERE username = ? AND is_deleted = 0', [username], (err, row: any) => {
            if (err) reject(err);
            else resolve(row as User | undefined);
        });
    });
};

export const getUserById = (db: sqlite3.Database, id: number): Promise<User | undefined> => {
    return new Promise((resolve, reject) => {
        db.get('SELECT * FROM users WHERE id = ? AND is_deleted = 0', [id], (err, row: any) => {
            if (err) reject(err);
            else resolve(row as User | undefined);
        });
    });
};

export const getAllUsers = (db: sqlite3.Database): Promise<User[]> => {
    return new Promise((resolve, reject) => {
        db.all('SELECT * FROM users WHERE is_deleted = 0', (err, rows: any[]) => {
            if (err) reject(err);
            else resolve(rows as User[]);
        });
    });
};

export const getUsersPaginated = (db: sqlite3.Database, limit: number = 100, offset: number = 0): Promise<User[]> => {
    return new Promise((resolve, reject) => {
        db.all(
            'SELECT * FROM users WHERE is_deleted = 0 ORDER BY created_at DESC LIMIT ? OFFSET ?',
            [limit, offset],
            (err, rows: any[]) => {
                if (err) reject(err);
                else resolve(rows as User[]);
            }
        );
    });
};

export const deleteUser = (db: sqlite3.Database, id: number): Promise<void> => {
    return new Promise((resolve, reject) => {
        db.serialize(() => {
            const suffix = `_deleted_${Date.now()}`;
            db.run('UPDATE users SET is_deleted = 1, username = username || ? WHERE id = ?', [suffix, id], (err) => {
                if (err) { reject(err); return; }
                db.run('UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', [Date.now(), id], (err) => {
                    if (err) { reject(err); return; }
                    db.run('DELETE FROM user_stations WHERE user_id = ?', [id], (err) => {
                        if (err) reject(err);
                        else resolve();
                    });
                });
            });
        });
    });
};

export const updateUser = (db: sqlite3.Database, id: number, updates: Partial<User>): Promise<void> => {
    return new Promise((resolve, reject) => {
        const fields = Object.keys(updates).filter(key => key !== 'id');
        if (fields.length === 0) {
            resolve();
            return;
        }
        const setClause = fields.map(f => `${f} = ?`).join(', ');
        const values = fields.map(f => (updates as any)[f]);
        db.run(`UPDATE users SET ${setClause} WHERE id = ?`, [...values, id], (err) => {
            if (err) reject(err);
            else resolve();
        });
    });
};

export const saveRefreshToken = (db: sqlite3.Database, token: string, userId: number, expiresAt: number): Promise<void> => {
    return new Promise((resolve, reject) => {
        const stmt = db.prepare(`
            INSERT OR REPLACE INTO refresh_tokens (token, user_id, expires_at, revoked_at, created_at)
            VALUES (?, ?, ?, NULL, ?)
        `);
        stmt.run(token, userId, expiresAt, Date.now(), (err: Error | null) => {
            if (err) reject(err);
            else resolve();
        });
        stmt.finalize();
    });
};

export const getRefreshToken = (db: sqlite3.Database, token: string): Promise<any> => {
    return new Promise((resolve, reject) => {
        db.get('SELECT token, user_id, expires_at, revoked_at FROM refresh_tokens WHERE token = ?', [token], (err, row: any) => {
            if (err) reject(err);
            else resolve(row || undefined);
        });
    });
};

export const revokeRefreshToken = (db: sqlite3.Database, token: string): Promise<void> => {
    return new Promise((resolve, reject) => {
        db.run('UPDATE refresh_tokens SET revoked_at = ? WHERE token = ?', [Date.now(), token], (err) => {
            if (err) reject(err);
            else resolve();
        });
    });
};

export const revokeAllRefreshTokensForUser = (db: sqlite3.Database, userId: number): Promise<void> => {
    return new Promise((resolve, reject) => {
        db.run('UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', [Date.now(), userId], (err) => {
            if (err) reject(err);
            else resolve();
        });
    });
};
export const getUserCount = (db: sqlite3.Database): Promise<number> => {
    return new Promise((resolve, reject) => {
        db.get('SELECT COUNT(*) as count FROM users', (err, row: any) => {
            if (err) reject(err);
            else resolve(row.count);
        });
    });
};
