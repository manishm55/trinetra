import sqlite3 from 'sqlite3';

export const createAnnotationTables = (db: sqlite3.Database): Promise<void> => {
    return Promise.resolve();
};

export const createAnnotation = (db: sqlite3.Database, userId: number, lat: number, lon: number, title: string, description?: string, color?: string, icon?: string): Promise<number> => {
    return new Promise((resolve, reject) => {
        db.run(
            'INSERT INTO map_annotations (user_id, latitude, longitude, title, description, color, icon, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [userId, lat, lon, title, description || null, color || '#3B82F6', icon || 'pin', Date.now()],
            function (this: any, err) { if (err) reject(err); else resolve(this.lastID); }
        );
    });
};

export const getAnnotations = (db: sqlite3.Database): Promise<any[]> => {
    return new Promise((resolve, reject) => {
        db.all(`
            SELECT a.*, u.username as author
            FROM map_annotations a
            LEFT JOIN users u ON a.user_id = u.id
            ORDER BY a.created_at DESC
        `, (err, rows) => {
            if (err) reject(err); else resolve(rows || []);
        });
    });
};

export const updateAnnotation = (db: sqlite3.Database, id: number, userId: number, userRole: string, updates: any): Promise<boolean> => {
    return new Promise((resolve, reject) => {
        const ownerCheck = userRole === 'admin' ? '' : ' AND user_id = ?';
        const fields: string[] = [];
        const values: any[] = [];
        if (updates.title !== undefined) { fields.push('title = ?'); values.push(updates.title); }
        if (updates.description !== undefined) { fields.push('description = ?'); values.push(updates.description); }
        if (updates.color !== undefined) { fields.push('color = ?'); values.push(updates.color); }
        if (updates.icon !== undefined) { fields.push('icon = ?'); values.push(updates.icon); }
        if (updates.latitude !== undefined) { fields.push('latitude = ?'); values.push(updates.latitude); }
        if (updates.longitude !== undefined) { fields.push('longitude = ?'); values.push(updates.longitude); }
        fields.push('updated_at = ?');
        values.push(Date.now());
        if (fields.length === 0) return resolve(false);
        const query = `UPDATE map_annotations SET ${fields.join(', ')} WHERE id = ? ${ownerCheck}`;
        values.push(id);
        if (userRole !== 'admin') values.push(userId);
        db.run(query, values, function (this: any, err) {
            if (err) reject(err); else resolve(this.changes > 0);
        });
    });
};

export const deleteAnnotation = (db: sqlite3.Database, id: number, userId: number, userRole: string): Promise<boolean> => {
    return new Promise((resolve, reject) => {
        const ownerCheck = userRole === 'admin' ? '' : ' AND user_id = ?';
        const query = `DELETE FROM map_annotations WHERE id = ? ${ownerCheck}`;
        const params = [id];
        if (userRole !== 'admin') params.push(userId);
        db.run(query, params, function (this: any, err) {
            if (err) reject(err); else resolve(this.changes > 0);
        });
    });
};
