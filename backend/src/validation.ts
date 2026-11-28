import { Request, Response, NextFunction } from 'express';
import { Station } from './types';

// Validation middleware for station data
export function validateStation(req: Request, res: Response, next: NextFunction) {
  const station: Partial<Station> = req.body;

  // Validate station_id (if provided)
  if (station.station_id !== undefined) {
    if (!Number.isInteger(station.station_id) || station.station_id <= 0) {
      return res.status(400).json({ error: 'Station ID must be a positive integer.' });
    }
  }

  // Validate name
  if (station.name !== undefined) {
    if (typeof station.name !== 'string' || station.name.trim().length === 0) {
      return res.status(400).json({ error: 'Station name is required and cannot be empty.' });
    }
    const sanitizedName = station.name.trim().replace(/[<>"/\\;]/g, ''); // Basic sanitization
    if (sanitizedName.length === 0) {
        return res.status(400).json({ error: 'Invalid station name characters.' });
    }
    if (sanitizedName.length > 100) {
      return res.status(400).json({ error: 'Station name must be 100 characters or less.' });
    }
    req.body.name = sanitizedName;
  }

  // Validate coordinates
  if (station.latitude !== undefined) {
    if (typeof station.latitude !== 'number' || isNaN(station.latitude) || !isFinite(station.latitude)) {
      return res.status(400).json({ error: 'Latitude must be a valid finite number.' });
    }
    if (station.latitude < -90 || station.latitude > 90) {
      return res.status(400).json({ error: 'Latitude must be between -90 and 90 degrees.' });
    }
  }

  if (station.longitude !== undefined) {
    if (typeof station.longitude !== 'number' || isNaN(station.longitude) || !isFinite(station.longitude)) {
      return res.status(400).json({ error: 'Longitude must be a valid finite number.' });
    }
    if (station.longitude < -180 || station.longitude > 180) {
      return res.status(400).json({ error: 'Longitude must be between -180 and 180 degrees.' });
    }
  }

  // Validate frequency
  if (station.freq !== undefined) {
    if (!Number.isInteger(station.freq) || station.freq <= 0) {
      return res.status(400).json({ error: 'Frequency must be a positive integer (Hz).' });
    }
    // Typical radio frequency range: 1 Hz to 300 GHz
    if (station.freq < 1 || station.freq > 300e9) {
      return res.status(400).json({ error: 'Frequency must be between 1 Hz and 300 GHz.' });
    }
  }

  // Validate antenna_type
  if (station.antenna_type !== undefined) {
    if (!['UCA', 'ULA', 'Custom'].includes(station.antenna_type)) {
      return res.status(400).json({ error: 'Antenna type must be UCA, ULA, or Custom.' });
    }
  }

  // Validate heading
  if (station.heading !== undefined) {
    if (typeof station.heading !== 'number' || isNaN(station.heading) || !isFinite(station.heading)) {
      return res.status(400).json({ error: 'Heading must be a valid finite number.' });
    }
    // Handle wrapping but keep it within 0-360 for UI consistency
    req.body.heading = ((station.heading % 360) + 360) % 360;
  }

  // Validate calibration_offset_deg
  if (station.calibration_offset_deg !== undefined) {
     if (typeof station.calibration_offset_deg !== 'number' || isNaN(station.calibration_offset_deg) || !isFinite(station.calibration_offset_deg)) {
       return res.status(400).json({ error: 'Calibration offset must be a valid finite number.' });
     }
  }

  // Validate weight
  if (station.weight !== undefined) {
    if (typeof station.weight !== 'number' || isNaN(station.weight) || station.weight < 0) {
        return res.status(400).json({ error: 'Weight must be a non-negative number.' });
    }
  }

  // Validate group_id
  if (station.group_id !== undefined) {
    if (!Number.isInteger(station.group_id) || station.group_id < 0) {
      return res.status(400).json({ error: 'Group ID must be a non-negative integer.' });
    }
  }

  // Validate apikey
  if (station.apikey !== undefined && station.apikey !== null) {
    if (typeof station.apikey !== 'string') {
      return res.status(400).json({ error: 'API key must be a string.' });
    }
    if (station.apikey.length > 512) {
        return res.status(400).json({ error: 'API key is too long.' });
    }
  }

  // Validate SSH fields
  if (station.ssh_username !== undefined && station.ssh_username !== null) {
      if (typeof station.ssh_username !== 'string' || station.ssh_username.length > 255) {
          return res.status(400).json({ error: 'Invalid SSH username format.' });
      }
  }

  if (station.ssh_password !== undefined && station.ssh_password !== null) {
      if (typeof station.ssh_password !== 'string' || station.ssh_password.length > 255) {
          return res.status(400).json({ error: 'Invalid SSH password format.' });
      }
  }

  if (station.ssh_key !== undefined && station.ssh_key !== null) {
      if (typeof station.ssh_key !== 'string' || station.ssh_key.length > 10000) {
          return res.status(400).json({ error: 'SSH key is too long or invalid.' });
      }
  }

  next();
}

// Validation for log ingestion
export function validateLogIngest(req: Request, res: Response, next: NextFunction) {
  const { stationName, logLine, apikey } = req.body;

  if (!stationName || typeof stationName !== 'string' || stationName.trim().length === 0) {
    return res.status(400).json({ error: 'stationName is required.' });
  }

  if (!logLine || typeof logLine !== 'string') {
    return res.status(400).json({ error: 'logLine is required and must be a string.' });
  }

  // Check that logLine has exactly 377 fields (standard project requirement)
  const fields = logLine.split(',');
  if (fields.length !== 377) {
    return res.status(400).json({ error: `Invalid log format: expected 377 fields, received ${fields.length}.` });
  }

  // Individual field spot-checks for high-risk data
  const timestamp = Number(fields[0]);
  if (isNaN(timestamp) || timestamp <= 0) {
      return res.status(400).json({ error: 'Invalid timestamp in log line.' });
  }

  const bearing = Number(fields[1]);
  if (isNaN(bearing)) {
      return res.status(400).json({ error: 'Invalid bearing in log line.' });
  }

  if (apikey !== undefined && apikey !== null) {
    if (typeof apikey !== 'string' || apikey.length < 8) {
      return res.status(401).json({ error: 'Invalid API key format.' });
    }
  }

  next();
}


