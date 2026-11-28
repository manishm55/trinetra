import sqlite3 from 'sqlite3';

export const createLabel = (db: sqlite3.Database, userId: number, lat: number, lon: number, text: string, color?: string, fontSize?: number): Promise<number> => {
    return new Promise((resolve, reject) => {
        db.run(
            'INSERT INTO map_labels (user_id, latitude, longitude, text, color, font_size, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [userId, lat, lon, text, color || '#ffffff', fontSize || 14, Date.now()],
            function (this: any, err) { if (err) reject(err); else resolve(this.lastID); }
        );
    });
};

export const getLabels = (db: sqlite3.Database): Promise<any[]> => {
    return new Promise((resolve, reject) => {
        db.all(`
            SELECT l.*, u.username as author
            FROM map_labels l
            LEFT JOIN users u ON l.user_id = u.id
            ORDER BY l.created_at DESC
        `, (err, rows) => {
            if (err) reject(err); else resolve(rows || []);
        });
    });
};

export const updateLabel = (db: sqlite3.Database, id: number, userId: number, userRole: string, updates: any): Promise<boolean> => {
    return new Promise((resolve, reject) => {
        const ownerCheck = userRole === 'admin' ? '' : ' AND user_id = ?';
        const fields: string[] = [];
        const values: any[] = [];
        if (updates.text !== undefined) { fields.push('text = ?'); values.push(updates.text); }
        if (updates.color !== undefined) { fields.push('color = ?'); values.push(updates.color); }
        if (updates.font_size !== undefined) { fields.push('font_size = ?'); values.push(updates.font_size); }
        if (updates.latitude !== undefined) { fields.push('latitude = ?'); values.push(updates.latitude); }
        if (updates.longitude !== undefined) { fields.push('longitude = ?'); values.push(updates.longitude); }
        fields.push('updated_at = ?');
        values.push(Date.now());
        if (fields.length === 1) return resolve(false); // Only updated_at, no real change
        const query = `UPDATE map_labels SET ${fields.join(', ')} WHERE id = ? ${ownerCheck}`;
        values.push(id);
        if (userRole !== 'admin') values.push(userId);
        db.run(query, values, function (this: any, err) {
            if (err) reject(err); else resolve(this.changes > 0);
        });
    });
};

export const deleteLabel = (db: sqlite3.Database, id: number, userId: number, userRole: string): Promise<boolean> => {
    return new Promise((resolve, reject) => {
        const ownerCheck = userRole === 'admin' ? '' : ' AND user_id = ?';
        const query = `DELETE FROM map_labels WHERE id = ? ${ownerCheck}`;
        const params: any[] = [id];
        if (userRole !== 'admin') params.push(userId);
        db.run(query, params, function (this: any, err) {
            if (err) reject(err); else resolve(this.changes > 0);
        });
    });
};
