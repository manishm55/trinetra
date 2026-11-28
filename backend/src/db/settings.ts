import sqlite3 from 'sqlite3';
import { NoiseFilterConfig } from '../types';

export const getNoiseFilterConfig = (db: sqlite3.Database): Promise<NoiseFilterConfig> => {
    return new Promise((resolve) => {
        db.get("SELECT value FROM system_settings WHERE key = 'noise_filter_config'", (err, row: any) => {
            if (err || !row) {
                // Fallback default
                resolve({
                    enabled: true,
                    useMinConfidence: true,
                    minConfidence: 3.0,
                    useMinPower: true,
                    minPower: -65,
                    useMinDoaStd: true,
                    minDoaStd: 0.15,
                    useMaxDoaPeaks: true,
                    maxDoaPeaks: 2,
                    useMinSpectralPurity: true,
                    minSpectralPurity: 3.0,
                    useMinPeakPurity: true,
                    minPeakPurity: 1.2,
                    useMaxBeamWidth: true,
                    maxBeamWidth: 45,
                    excludeFromTriangulation: true
                });
            } else {
                try {
                    const parsed = JSON.parse(row.value);
                    if (parsed.minPowerMargin !== undefined && parsed.minPower === undefined) {
                        parsed.minPower = -120 + parsed.minPowerMargin;
                        delete parsed.minPowerMargin;
                    }
                    if (parsed.maxDoaPeaks === undefined) parsed.maxDoaPeaks = 2;
                    if (parsed.minSpectralPurity === undefined) parsed.minSpectralPurity = 3.0;
                    if (parsed.minPeakPurity === undefined) parsed.minPeakPurity = 1.2;
                    if (parsed.maxBeamWidth === undefined) parsed.maxBeamWidth = 45;
                    
                    if (parsed.useMinConfidence === undefined) parsed.useMinConfidence = true;
                    if (parsed.useMinPower === undefined) parsed.useMinPower = true;
                    if (parsed.useMinDoaStd === undefined) parsed.useMinDoaStd = true;
                    if (parsed.useMaxDoaPeaks === undefined) parsed.useMaxDoaPeaks = true;
                    if (parsed.useMinSpectralPurity === undefined) parsed.useMinSpectralPurity = true;
                    if (parsed.useMinPeakPurity === undefined) parsed.useMinPeakPurity = true;
                    if (parsed.useMaxBeamWidth === undefined) parsed.useMaxBeamWidth = true;

                    resolve(parsed);
                } catch (e) {
                    resolve({
                        enabled: true,
                        useMinConfidence: true,
                        minConfidence: 3.0,
                        useMinPower: true,
                        minPower: -65,
                        useMinDoaStd: true,
                        minDoaStd: 0.15,
                        useMaxDoaPeaks: true,
                        maxDoaPeaks: 2,
                        useMinSpectralPurity: true,
                        minSpectralPurity: 3.0,
                        useMinPeakPurity: true,
                        minPeakPurity: 1.2,
                        useMaxBeamWidth: true,
                        maxBeamWidth: 45,
                        excludeFromTriangulation: true
                    });
                }
            }
        });
    });
};

export const updateNoiseFilterConfig = (db: sqlite3.Database, config: NoiseFilterConfig): Promise<void> => {
    return new Promise((resolve, reject) => {
        db.run(
            "INSERT OR REPLACE INTO system_settings (key, value) VALUES ('noise_filter_config', ?)",
            [JSON.stringify(config)],
            (err) => {
                if (err) reject(err);
                else resolve();
            }
        );
    });
};
