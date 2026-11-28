/**
 * @file server.ts
 * @description Main entry point for the KrakenRF backend server.
 * Handles API endpoints, WebSocket connections (Socket.IO), log ingestion,
 * database interactions, and real-time triangulation logic.
 *
 * @module BackendServer
 */

import express from 'express';
import { createServer } from 'http';
import * as fs from 'fs';
import * as path from 'path';
import { Server } from 'socket.io';
import cors from 'cors';
import bodyParser from 'body-parser';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import { LogParser } from './log-parser';
import { TriangulationEngine } from './triangulation';
import { DataSimulator } from './simulator';
import { LogFetcher } from './log-fetcher';
import { Station, BearingData, LogIngestRequest, BearingUpdate, LoginRequest, RegisterRequest, BatchAnalysisConfig, BatchStationMetadata, BatchAnalysisResponse, BatchUploadResponse, BatchLocalizationResultAPI, NoiseFilterConfig } from './types';
import { Database } from './database';
import * as dbSettings from './db/settings';
import * as selfLoc from './db/self_loc';
import { SignalQualityService } from './services/SignalQualityService';
import * as reporting from './db/reporting';
import * as analyticsPersistence from './db/analytics_persistence';
import { authenticateToken, requireAdmin, hashPassword, verifyPassword, generateToken, generateAccessToken, generateRefreshToken, verifyToken, setUserStatusChecker } from './auth';
import { validateStation, validateLogIngest } from './validation';
import { errorHandler, asyncHandler, AppError } from './error-handler';
import { CSVBatchProcessor, BatchUploadFile, AlignedEvent } from './csv-batch-processor';
import { BatchLocalizationEngine } from './batch-localization';
import { TerminalManager } from './terminal/TerminalManager';
import axios from 'axios';


const app = express();
const server = createServer(app);

// Allow any origin for development/LAN access
const CORS_ORIGIN = process.env.CORS_ORIGIN || "*";
const io = new Server(server, {
  cors: {
    origin: CORS_ORIGIN,
    methods: ["GET", "POST"]
  }
});

// Rate limiters
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5, // Limit each IP to 5 requests per windowMs
  message: 'Too many authentication attempts, please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
});

const ingestLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 100, // Limit each IP to 100 requests per minute
  message: 'Too many log ingestion requests, please slow down.',
  standardHeaders: true,
  legacyHeaders: false,
});

// Simple input validation helpers for auth-related payloads
function isValidEmail(email: string): boolean {
  // Basic RFC 5322–ish check, good enough for server-side sanity
  const re = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return re.test(email);
}

function isStrongPassword(password: string): boolean {
  // Minimum 8 characters, at least one letter and one number
  if (typeof password !== 'string' || password.length < 8) return false;
  const hasLetter = /[A-Za-z]/.test(password);
  const hasNumber = /[0-9]/.test(password);
  return hasLetter && hasNumber;
}

const heavyOperationLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 60, // Limit each IP to 60 heavy operations per hour
  message: 'Too many heavy operations, please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
});

// Middleware
app.use(cors({
  origin: CORS_ORIGIN,
  credentials: true
}));
app.use(bodyParser.json({ limit: '50mb' }));

// Global Request Logger for better system traceability
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    const duration = Date.now() - start;
    if (res.statusCode >= 400) {
      console.error(`[HTTP] ${req.method} ${req.path} ${res.statusCode} - ${duration}ms`);
    } else {
      console.log(`[HTTP] ${req.method} ${req.path} ${res.statusCode} - ${duration}ms`);
    }
  });
  next();
});


// Serve static files from dist if needed (but NOT the root directory)
// app.use(express.static('.')); 

// Initialize Database
const db = new Database();
let stations: Station[] = [];
let noiseFilterConfig: NoiseFilterConfig = {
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
};

// Initialize noise filter config
(async () => {
  try {
    const config = await dbSettings.getNoiseFilterConfig(db.getDb());
    noiseFilterConfig = config;
    console.log('[INIT] Noise Filter Configuration loaded:', noiseFilterConfig.enabled ? 'ENABLED' : 'DISABLED');
  } catch (err) {
    console.error('[INIT] Failed to load noise filter config:', err);
  }
})();

// Initialize components (will update stations later)
const logParser = new LogParser([]);
const triangulationEngine = new TriangulationEngine();
const terminalManager = new TerminalManager(io, db);

// In-memory state
const bearings = new Map<string, BearingData>();
let dataSimulator: DataSimulator | null = null;

// Track last logged bearing data per station/frequency for stale detection
const lastLoggedBearings = new Map<string, BearingData>();

/**
 * Deep comparison of bearing payloads to detect stale data.
 * Returns true if the data is stale (identical to previous), false if fresh.
 * Compares signal metrics, GPS coords, and DOA array.
 */
function isBearingDataStale(current: BearingData, previous: BearingData): boolean {
  // If measurement timestamp hasn't advanced, it is identical historical data
  if (current.timestamp && previous.timestamp && current.timestamp <= previous.timestamp) {
    return true;
  }

  // Core signal metrics
  if (Math.abs(current.radioBearing - previous.radioBearing) > 0.001) return false;
  if (Math.abs(current.confidence - previous.confidence) > 0.001) return false;
  if (Math.abs(current.power - previous.power) > 0.001) return false;
  if (current.latitude !== previous.latitude || current.longitude !== previous.longitude) return false;
  if (current.frequency !== previous.frequency) return false;
  if (current.heading !== previous.heading) return false;

  // DOA Array comparison
  if (current.doaArray && previous.doaArray) {
    if (current.doaArray.length !== previous.doaArray.length) return false;
    for (let i = 0; i < current.doaArray.length; i++) {
      if (Math.abs(current.doaArray[i] - previous.doaArray[i]) > 0.0001) return false;
    }
  } else if (current.doaArray || previous.doaArray) {
    return false;
  }

  // Metadata
  if (current.callsign !== previous.callsign) return false;
  if (current.integration_time !== previous.integration_time) return false;
  
  if (current.rx_status && previous.rx_status) {
    if (current.rx_status.length !== previous.rx_status.length) return false;
    for (let i = 0; i < current.rx_status.length; i++) {
      if (current.rx_status[i] !== previous.rx_status[i]) return false;
    }
  } else if (current.rx_status || previous.rx_status) {
    return false;
  }

  return true;
}

// Ingestion Tracking for structured logging
const ingestionStats = {
  bearingsCount: 0,
  stations: new Set<number>(),
  frequencies: new Set<number>(),
  lastLogTime: Date.now()
};

// Initialize LogFetcher
const logFetcher = new LogFetcher(logParser, async (bearing: BearingData) => {
  const key = `${bearing.station_id}_${bearing.frequency}`;

  // 1. CONTINUOUS LOGGING & DEDUPLICATION
  const previous = lastLoggedBearings.get(key);
  const isStale = previous ? isBearingDataStale(bearing, previous) : false;

  if (!isStale) {
    if (Math.random() < 0.1) console.log(`[INGEST] NEW DATA for ${key}. Logging to DB...`);
    
    // Noise filtering
    const station = stations.find(s => s.station_id === bearing.station_id);
    bearing.is_noise = SignalQualityService.isNoise(bearing, station, noiseFilterConfig);

    lastLoggedBearings.set(key, { ...bearing }); // Store a copy
    
    // Fire and forget log to DB
    db.logMeasurement(bearing).catch(err => {
      console.error(`[INGEST] Measurement logging CRITICAL FAIL for ${bearing.station_id}:`, err.message);
    });

    // 2. REAL-TIME MAP UPDATES
    // Tag with server reception time for pruning, but keep original KrakenSDR timestamp
    bearing.receivedAt = Date.now();
    bearings.set(key, bearing);

    // Synchronize station location if GPS data is present
    syncStationLocation(bearing).catch(err => console.error('[GPS] Sync error:', err));
  } else {
    // Duplicate/stale DB measurement: Refresh receivedAt timestamp so station stays active in live triangulation
    if (bearings.has(key)) {
      const current = bearings.get(key)!;
      current.receivedAt = Date.now();
    } else {
      bearing.receivedAt = Date.now();
      bearings.set(key, bearing);
    }
  }

  // Track stats for periodic summary instead of logging every time
  ingestionStats.bearingsCount++;
  ingestionStats.stations.add(bearing.station_id);
  ingestionStats.frequencies.add(bearing.frequency);
});

// Periodic Ingestion Summary
setInterval(() => {
  if (ingestionStats.bearingsCount > 0) {
    const freqList = Array.from(ingestionStats.frequencies)
      .map(f => `${(f / 1e6).toFixed(2)}MHz`)
      .slice(0, 3);
    const freqSummary = ingestionStats.frequencies.size > 3
      ? `${freqList.join(', ')}...`
      : freqList.join(', ');

    console.log(`[INGEST] Last 10s: ${ingestionStats.bearingsCount} bearings from ${ingestionStats.stations.size} stations (${freqSummary})`);

    // Reset stats
    ingestionStats.bearingsCount = 0;
    ingestionStats.stations.clear();
    ingestionStats.frequencies.clear();
  }
}, 10000);

// Buffer: tracks the last GPS coordinates received from DOA per station.
// This ensures we only sync when DOA reports a genuinely NEW position,
// preventing stale DOA data from overwriting manual station location changes.
const lastReceivedGPS = new Map<number, { latitude: number, longitude: number }>();

/**
 * Synchronizes station location from incoming GPS data in logs.
 * Only updates if the GPS data from DOA has actually changed from the
 * last received DOA coordinates (not the station's current position).
 */
async function syncStationLocation(bearing: BearingData) {
  if (bearing.latitude === 0 && bearing.longitude === 0) return;

  const station = stations.find(s => s.station_id === bearing.station_id);
  if (!station) return;

  const lastGPS = lastReceivedGPS.get(bearing.station_id);

  if (lastGPS) {
    // Compare incoming DOA GPS against the LAST RECEIVED DOA GPS (not station position)
    const latDiff = Math.abs(lastGPS.latitude - bearing.latitude);
    const lonDiff = Math.abs(lastGPS.longitude - bearing.longitude);

    if (latDiff < 0.00001 && lonDiff < 0.00001) {
      // DOA is sending the same GPS as before — do NOT overwrite station location
      return;
    }
  }

  // DOA sent genuinely new GPS data — update the buffer and sync
  lastReceivedGPS.set(bearing.station_id, { latitude: bearing.latitude, longitude: bearing.longitude });

  // Only write to DB if station position actually differs
  const stationLatDiff = Math.abs((station.latitude || 0) - bearing.latitude);
  const stationLonDiff = Math.abs((station.longitude || 0) - bearing.longitude);

  if (stationLatDiff > 0.00001 || stationLonDiff > 0.00001) {
    if (Math.random() < 0.1) console.log(`[GPS] Updating station ${station.name} location: ${bearing.latitude}, ${bearing.longitude}`);
    try {
      await db.updateStation(station.station_id, {
        latitude: bearing.latitude,
        longitude: bearing.longitude
      });
      // Update local memory immediately for triangulation consistency
      station.latitude = bearing.latitude;
      station.longitude = bearing.longitude;

      // PROACTIVE BROADCAST: Notify clients of the station's new position
      throttledBroadcastStations();
    } catch (error) {
      console.error(`[GPS] Failed to update station ${station.name} location:`, error);
    }
  }
}

let stationBroadcastTimeout: NodeJS.Timeout | null = null;
let isBroadcasting = false;

/**
 * Throttled version of broadcastStations to prevent event loop block/crash
 * on rapid bursts of GPS updates.
 */
function throttledBroadcastStations() {
  if (stationBroadcastTimeout || isBroadcasting) return;

  stationBroadcastTimeout = setTimeout(async () => {
    stationBroadcastTimeout = null;
    isBroadcasting = true;
    try {
      await broadcastStations();
    } finally {
      isBroadcasting = false;
    }
  }, 1000); // Max 1 broadcast per second
}

/**
 * Broadcasts the current (in-memory) stations to all connected clients,
 * respecting per-user visibility rules.
 */
async function broadcastStations() {
  try {
    const sockets = await io.fetchSockets();
    // Cache user permissions for this cycle to avoid duplicate DB hits
    const userStationsCache = new Map<number, Station[]>();

    for (const socket of sockets) {
      const user = (socket as any).user;
      if (!user) continue;

      if (user.role === 'admin') {
        socket.emit('stations', stations);
      } else {
        let userStations = userStationsCache.get(user.id);
        if (!userStations) {
          userStations = await db.getStationsByUser(user.id);
          userStationsCache.set(user.id, userStations);
        }
        socket.emit('stations', userStations);
      }
    }
  } catch (error) {
    console.error('[SOCKET] Failed to broadcast stations:', error);
  }
}

async function refreshStations() {
  stations = await db.getAllStations();
  logParser.updateStations(stations);
  logFetcher.updateStations(stations); // Update fetcher
  if (dataSimulator) {
    dataSimulator.updateStations(stations);
  }

  // Notify connected clients (filtered)
  await broadcastStations();

  console.log(`Stations refreshed: ${stations.length} active. Stations: ${JSON.stringify(stations.map(s => ({id: s.station_id, name: s.name, ip: s.ip_address})))}`);

  if (dataSimulator) {
    dataSimulator.updateStations(stations);
  }
}

// Async Setup
async function startServer() {
  try {
    await db.init();

    // Initialize new feature tables
    await db.createHealthTables();
    await db.createAlertTables();
    await db.createAnnotationTables();
    
    // Initialize Auth status checker to handle soft deletes
    setUserStatusChecker(async (id: number) => {
      const user = await db.getUserById(id);
      return !!user && !user.is_deleted;
    });

    await refreshStations();

    // Start fetching
    logFetcher.start(1000);

    // Data simulator (only if USE_SIMULATION=true)
    if (process.env.USE_SIMULATION === 'true') {
      dataSimulator = new DataSimulator((bearing: BearingData) => {
        const key = `${bearing.station_id}_${bearing.frequency}`;
        
        const station = stations.find(s => s.station_id === bearing.station_id);
        bearing.is_noise = SignalQualityService.isNoise(bearing, station, noiseFilterConfig);
        
        bearing.receivedAt = Date.now();
        db.logMeasurement(bearing).catch(err => console.error('[SIM] Measurement logging failed:', err));

        bearings.set(key, bearing);
      });
      dataSimulator.start(stations);
    }

    const PORT = process.env.PORT || 3001;
    server.listen(Number(PORT), '0.0.0.0', () => {
      console.log('\n' + '='.repeat(50));
      console.log(`🚀 TRINETRA SERVER RUNNING ON PORT ${PORT} (0.0.0.0)`);
      console.log(`📂 DB: SQLite ('kraken.db')`);
      console.log(`📡 Simulation: ${process.env.USE_SIMULATION === 'true' ? 'ENABLED' : 'DISABLED'}`);
      console.log('='.repeat(50) + '\n');
      // Initialize Terminal Manager
      terminalManager.init();
    });

  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
}

// Military simulation removed (backend + frontend).

// Simulator Control Endpoints
app.get('/api/simulator/status', authenticateToken, (req, res) => {
  res.json({ 
    active: dataSimulator ? dataSimulator.status() : false,
    available: process.env.USE_SIMULATION === 'true'
  });
});

app.post('/api/simulator/toggle', authenticateToken, requireAdmin, (req, res) => {
  if (process.env.USE_SIMULATION !== 'true') {
    return res.status(403).json({ error: 'Simulation is disabled in server environment.' });
  }

  if (!dataSimulator) {
    // Should theoretically exist if USE_SIMULATION is true, but safety first
    dataSimulator = new DataSimulator((bearing: BearingData) => {
      const key = `${bearing.station_id}_${bearing.frequency}`;
      
      const station = stations.find(s => s.station_id === bearing.station_id);
      bearing.is_noise = SignalQualityService.isNoise(bearing, station, noiseFilterConfig);
      
      bearing.receivedAt = Date.now();
      db.logMeasurement(bearing).catch(err => console.error('[SIM] Measurement logging failed:', err));

      bearings.set(key, bearing);
    });
  }

  if (dataSimulator.status()) {
    dataSimulator.stop();
    console.log('[SYSTEM] Simulator PAUSED by admin');
  } else {
    dataSimulator.start(stations);
    console.log('[SYSTEM] Simulator RESUMED by admin');
  }

  res.json({ active: dataSimulator.status() });
});

// Authentication Routes
app.post('/api/auth/login', authLimiter, asyncHandler(async (req, res) => {
  const { username, password }: LoginRequest = req.body;

  if (!username || !password) {
    throw new AppError('Username and password are required', 400);
  }

  const user = await db.getUserByUsername(username);
  if (!user) {
    throw new AppError('Invalid credentials', 401);
  }

  const isValid = await verifyPassword(password, user.password_hash);
  if (!isValid) {
    throw new AppError('Invalid credentials', 401);
  }

  const accessToken = generateAccessToken(user);
  const refreshToken = generateRefreshToken(user);

  const refreshExpiresAt = Date.now() + 30 * 24 * 60 * 60 * 1000;
  await db.saveRefreshToken(refreshToken, user.id, refreshExpiresAt);

  res.json({
    success: true,
    token: accessToken,
    accessToken,
    refreshToken,
    user: {
      id: user.id,
      username: user.username,
      email: user.email,
      role: user.role,
      mustChangePassword: !!user.must_change_password
    }
  });
}));

// Refresh access token using a refresh token
app.post('/api/auth/refresh', asyncHandler(async (req, res) => {
  const { refreshToken } = req.body || {};

  if (!refreshToken || typeof refreshToken !== 'string') {
    throw new AppError('Refresh token is required', 400);
  }

  const stored = await db.getRefreshToken(refreshToken);
  if (!stored) {
    throw new AppError('Invalid refresh token', 401);
  }

  if (stored.revoked_at) {
    throw new AppError('Refresh token has been revoked', 401);
  }

  if (stored.expires_at <= Date.now()) {
    throw new AppError('Refresh token has expired', 401);
  }

  const decoded = verifyToken(refreshToken);
  if (!decoded || decoded.tokenType !== 'refresh' || decoded.id !== stored.user_id) {
    throw new AppError('Invalid refresh token', 401);
  }

  const user = await db.getUserById(stored.user_id);
  if (!user) {
    throw new AppError('User not found', 404);
  }

  const newAccessToken = generateAccessToken(user);
  res.json({
    success: true,
    accessToken: newAccessToken,
    user: {
      id: user.id,
      username: user.username,
      email: user.email,
      role: user.role,
      mustChangePassword: !!user.must_change_password
    }
  });
}));

// Logout endpoint to revoke a refresh token
app.post('/api/auth/logout', authenticateToken, asyncHandler(async (req, res) => {
  const { refreshToken } = req.body || {};
  if (refreshToken && typeof refreshToken === 'string') {
    await db.revokeRefreshToken(refreshToken);
  }
  res.json({ success: true });
}));

app.post('/api/auth/register', authenticateToken, requireAdmin, asyncHandler(async (req, res) => {
  const { username, password, email, role }: RegisterRequest = req.body;

  if (!username || !password || !email) {
    throw new AppError('Username, password, and email are required', 400);
  }

  if (!isValidEmail(email)) {
    throw new AppError('Invalid email format', 400);
  }

  if (!isStrongPassword(password)) {
    throw new AppError('Password must be at least 8 characters and include letters and numbers', 400);
  }

  const existingUser = await db.getUserByUsername(username);
  if (existingUser) {
    throw new AppError('Username already exists', 400);
  }

  const passwordHash = await hashPassword(password);
  const userId = await db.createUser(username, passwordHash, email, role || 'user');

  res.status(201).json({ success: true, userId });
}));

// Onboarding endpoint: allow a logged-in user to change initial credentials
app.post('/api/auth/complete-setup', authenticateToken, asyncHandler(async (req, res) => {
  const userId = req.user!.id;
  const { currentPassword, newPassword, email } = req.body || {};

  if (!currentPassword || !newPassword) {
    throw new AppError('Current password and new password are required', 400);
  }

  const user = await db.getUserById(userId);
  if (!user) {
    throw new AppError('User not found', 404);
  }

  const isValid = await verifyPassword(currentPassword, user.password_hash);
  if (!isValid) {
    throw new AppError('Current password is incorrect', 401);
  }

  if (!isStrongPassword(newPassword)) {
    throw new AppError('Password must be at least 8 characters and include letters and numbers', 400);
  }

  const updates: any = {};
  updates.password_hash = await hashPassword(newPassword);
  updates.must_change_password = 0;

  if (email) {
    if (!isValidEmail(email)) {
      throw new AppError('Invalid email format', 400);
    }
    updates.email = email;
  }

  await db.updateUser(userId, updates);
  await db.revokeAllRefreshTokensForUser(userId);

  res.json({ success: true });
}));

app.get('/api/auth/me', authenticateToken, async (req, res) => {
  try {
    const userId = req.user!.id;
    const user = await db.getUserById(userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    res.json({
      id: user.id,
      username: user.username,
      email: user.email,
      role: user.role,
      mustChangePassword: !!user.must_change_password
    });
  } catch (error) {
    console.error('Get user error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// User Management Routes (Admin only)
app.get('/api/users', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const limit = req.query.limit ? parseInt(req.query.limit as string) : 100;
    const offset = req.query.offset ? parseInt(req.query.offset as string) : 0;
    const users = await db.getUsersPaginated(limit, offset);
    const sanitizedUsers = users.map(u => ({
      id: u.id,
      username: u.username,
      email: u.email,
      role: u.role,
      created_at: u.created_at
    }));
    res.json(sanitizedUsers);
  } catch (error) {
    console.error('Get users error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/users/:id', authenticateToken, requireAdmin, asyncHandler(async (req, res) => {
  const id = parseInt(req.params.id);
  const { username, email, role, password } = req.body;

  if (isNaN(id)) {
    throw new AppError('Invalid user ID', 400);
  }

  const updates: any = {};
  if (username) updates.username = username;
  if (email) {
    if (!isValidEmail(email)) {
      throw new AppError('Invalid email format', 400);
    }
    updates.email = email;
  }
  if (role) updates.role = role;
  if (password) {
    if (!isStrongPassword(password)) {
      throw new AppError('Password must be at least 8 characters and include letters and numbers', 400);
    }
    updates.password_hash = await hashPassword(password);
    // Clear mandatory password change flag if password is explicitly updated
    updates.must_change_password = 0;
  }

  if (Object.keys(updates).length === 0) {
    throw new AppError('No updates provided', 400);
  }

  await db.updateUser(id, updates);
  res.json({ success: true, message: 'User updated successfully' });
}));

app.delete('/api/users/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    await db.deleteUser(id);
    res.json({ success: true });
  } catch (error) {
    console.error('Delete user error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// API Routes
app.get('/api/stations', authenticateToken, async (req, res) => {
  try {
    const limit = req.query.limit ? parseInt(req.query.limit as string) : 500;
    const offset = req.query.offset ? parseInt(req.query.offset as string) : 0;
    const userRole = req.user!.role;
    const userId = req.user!.id;

    if (userRole === 'admin') {
      const allStations = await db.getAllStations();
      // Add assigned user_ids for each station for admin management
      const stationsWithUsers = await Promise.all(allStations.map(async s => {
        const userIds = await db.getUsersByStation(s.station_id);
        return { ...s, user_ids: userIds };
      }));
      res.json(stationsWithUsers.slice(offset, offset + limit));
    } else {
      const userStations = await db.getStationsByUser(userId);
      res.json(userStations.slice(offset, offset + limit));
    }
  } catch (error) {
    console.error('Get stations error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Create Station (Admin only)
app.post('/api/stations', authenticateToken, requireAdmin, validateStation, async (req, res) => {
  try {
    const userId = req.user!.id;
    // user_id in station object is now legacy, we use user_stations junction table
    const stationData = { ...req.body };
    delete stationData.user_id;

    const station: Station = { ...stationData };

    // Additional required field validation
    if (!station.name) {
      return res.status(400).json({ error: 'Missing required field: name' });
    }

    const newId = await db.createStation(station);
    // Assign to the admin who created it by default
    await db.assignStationToUser(userId, newId);

    await refreshStations();
    res.status(201).json({ success: true });
  } catch (error) {
    console.error('Error creating station:', error);
    res.status(500).json({ error: 'Failed to create station' });
  }
});

// Update Station
app.put('/api/stations/:id', authenticateToken, validateStation, async (req, res) => {
  try {
    const userId = req.user!.id;
    const userRole = req.user!.role;
    const stationId = parseInt(req.params.id);

    if (isNaN(stationId)) {
      return res.status(400).json({ error: 'Invalid station ID' });
    }

    // Verify existence
    const station = await db.getStation(stationId);
    if (!station) {
      return res.status(404).json({ error: 'Station not found' });
    }

    // Verify ownership (at least one user assigned OR admin)
    if (userRole !== 'admin') {
      const userStations = await db.getStationsByUser(userId);
      if (!userStations.find(s => s.station_id === stationId)) {
        return res.status(403).json({ error: 'Access denied' });
      }
    }

    const { user_ids, ...updates } = req.body;

    // Remove legacy user_id
    delete (updates as any).user_id;

    await db.updateStation(stationId, updates);

    // Handle many-to-many updates (Admin only)
    if (userRole === 'admin' && Array.isArray(user_ids)) {
      await db.clearStationAssignments(stationId);
      for (const uid of user_ids) {
        await db.assignStationToUser(uid, stationId);
      }
    }

    await refreshStations();
    res.json({ success: true });
  } catch (error) {
    console.error('Error updating station:', error);
    res.status(500).json({ error: 'Failed to update station' });
  }
});

// Delete Station (Admin only)
app.delete('/api/stations/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const userId = req.user!.id;
    const id = parseInt(req.params.id);

    // Verify existence
    const station = await db.getStation(id);
    if (!station) {
      return res.status(404).json({ error: 'Station not found' });
    }
    await db.deleteStation(id);
    await refreshStations();
    res.json({ success: true });
  } catch (error) {
    console.error('Error deleting station:', error);
    res.status(500).json({ error: 'Failed to delete station' });
  }
});

/**
 * Station Proxy Routes
 * Used to bypass CORS restrictions when communicating with KrakenSDR hardware directly.
 */

app.post('/api/stations/proxy/get-settings', authenticateToken, asyncHandler(async (req, res) => {
  const { targetIp } = req.body;
  if (!targetIp) throw new AppError('targetIp is required', 400);

  const url = `http://${targetIp}:8082/settings.json`;
  try {
    const response = await axios.get(url, { timeout: 5000 });
    res.json(response.data);
  } catch (err: any) {
    console.error(`[Proxy GET] Failed to fetch from ${url}:`, err.message);
    throw new AppError(`Failed to fetch settings from station: ${err.message}`, 502);
  }
}));

app.post('/api/stations/proxy/upload-settings', authenticateToken, asyncHandler(async (req, res) => {
  const { targetIp, settings } = req.body;
  if (!targetIp || !settings) throw new AppError('targetIp and settings are required', 400);

  const url = `http://${targetIp}:8082/upload?path=/`;
  try {
    // Port 8082 requires multipart/form-data with a file field named 'path'
    const formData = new FormData();
    const settingsJson = JSON.stringify(settings, null, 2);
    
    // Convert string to Blob for multipart upload
    const blob = new Blob([settingsJson], { type: 'application/octet-stream' });
    formData.append('path', blob, 'settings.json');

    const response = await axios.post(url, formData, {
      timeout: 10000,
      headers: {
        'Accept': '*/*',
        // Content-Type is set automatically with boundary by axios when FormData is passed
      }
    });

    res.json({ success: true, stationResponse: response.data });
  } catch (err: any) {
    let detail = err.message;
    if (err.response) {
      detail = `Station responded with ${err.response.status}: ${JSON.stringify(err.response.data)}`;
    } else if (err.request) {
      detail = `No response from station at ${url}`;
    }
    console.error(`[Proxy POST] Failure:`, detail);
    throw new AppError(`Failed to upload settings to station: ${detail}`, 502);
  }
}));






// Analytics Routes
app.get('/api/analytics/spatial', authenticateToken, asyncHandler(async (req, res) => {
  const lat = parseFloat(req.query.lat as string);
  const lon = parseFloat(req.query.lon as string);
  const radius = parseFloat(req.query.radiusMeters as string || '100');
  const limit = parseInt(req.query.limit as string || '50');
  const offset = parseInt(req.query.offset as string || '0');

  if (isNaN(lat) || isNaN(lon)) {
    throw new AppError('Latitude and longitude are required', 400);
  }

  const user = req.user!;
  let stationIds: number[] | undefined = undefined;
  if (user.role !== 'admin') {
    const userStations = await db.getStationsByUser(user.id);
    stationIds = userStations.map(s => s.station_id);
    if (stationIds.length === 0) return res.json({ success: true, count: 0, total: 0, results: [] });
  }

  const { results, total } = await db.getSpatialAnalytics(lat, lon, radius, limit, offset, stationIds);
  res.json({
    success: true,
    count: results.length,
    total,
    results
  });
}));

// Polygon Spatial Query
app.post('/api/analytics/spatial-polygon', authenticateToken, asyncHandler(async (req, res) => {
  const { polygon, limit = 50, offset = 0 } = req.body;

  if (!polygon || !Array.isArray(polygon) || polygon.length < 3) {
    throw new AppError('A polygon with at least 3 vertices is required', 400);
  }

  // Validate each vertex
  for (const v of polygon) {
    if (typeof v.lat !== 'number' || typeof v.lng !== 'number' || isNaN(v.lat) || isNaN(v.lng)) {
      throw new AppError('Each polygon vertex must have valid lat and lng numbers', 400);
    }
  }

  const user = req.user!;
  let stationIds: number[] | undefined = undefined;
  if (user.role !== 'admin') {
    const userStations = await db.getStationsByUser(user.id);
    stationIds = userStations.map(s => s.station_id);
    if (stationIds.length === 0) return res.json({ success: true, count: 0, total: 0, results: [] });
  }

  const { results, total } = await db.getPolygonSpatialAnalytics(polygon, limit, offset, stationIds);
  res.json({
    success: true,
    count: results.length,
    total,
    results
  });
}));

app.get('/api/analytics/frequencies', authenticateToken, asyncHandler(async (req, res) => {
  const startTime = parseInt(req.query.startTime as string) || (Date.now() - 24 * 60 * 60 * 1000);
  const endTime = parseInt(req.query.endTime as string) || Date.now();

  const user = req.user!;
  let stationIds: number[] | undefined = undefined;
  if (user.role !== 'admin') {
    const userStations = await db.getStationsByUser(user.id);
    stationIds = userStations.map(s => s.station_id);
    if (stationIds.length === 0) return res.json({ success: true, results: [] });
  }

  const results = await db.getFrequencyAnalytics(startTime, endTime, stationIds);
  res.json({
    success: true,
    results
  });
}));

app.get('/api/analytics/temporal', authenticateToken, asyncHandler(async (req, res) => {
  const startTime = parseInt(req.query.startTime as string) || (Date.now() - 24 * 60 * 60 * 1000);
  const endTime = parseInt(req.query.endTime as string) || Date.now();
  const bucketSize = (req.query.bucketSize as 'hour' | 'day') || 'hour';

  if (!['hour', 'day'].includes(bucketSize)) {
    throw new AppError('Invalid bucketSize. Use "hour" or "day"', 400);
  }

  const user = req.user!;
  let stationIds: number[] | undefined = undefined;
  if (user.role !== 'admin') {
    const userStations = await db.getStationsByUser(user.id);
    stationIds = userStations.map(s => s.station_id);
    if (stationIds.length === 0) return res.json({ success: true, results: [] });
  }

  const results = await db.getTemporalAnalytics(startTime, endTime, bucketSize, stationIds);
  res.json({
    success: true,
    results
  });
}));

app.patch('/api/logs/:id/remark', authenticateToken, asyncHandler(async (req, res) => {
  const id = parseInt(req.params.id);
  const { remark } = req.body;

  if (isNaN(id)) {
    throw new AppError('Invalid log ID', 400);
  }

  await db.updateLogRemark(id, remark);
  res.json({ success: true });
}));

// Station API key lifecycle management (Admin only)
app.get('/api/stations/:id/api-key', authenticateToken, requireAdmin, asyncHandler(async (req, res) => {
  const stationId = parseInt(req.params.id);
  if (isNaN(stationId)) {
    throw new AppError('Invalid station ID', 400);
  }

  const station = await db.getStation(stationId);
  if (!station) {
    throw new AppError('Station not found', 404);
  }

  res.json({
    station_id: station.station_id,
    apikey: station.apikey,
    apikey_created_at: station.apikey_created_at || null,
    apikey_last_used_at: station.apikey_last_used_at || null,
    apikey_disabled: !!station.apikey_disabled
  });
}));

app.post('/api/stations/:id/rotate-apikey', authenticateToken, requireAdmin, asyncHandler(async (req, res) => {
  const stationId = parseInt(req.params.id);
  if (isNaN(stationId)) {
    throw new AppError('Invalid station ID', 400);
  }

  const station = await db.getStation(stationId);
  if (!station) {
    throw new AppError('Station not found', 404);
  }

  const newKey = Math.random().toString(36).slice(2, 18) + Math.random().toString(36).slice(2, 10);
  const now = Date.now();

  await db.updateStation(stationId, {
    apikey: newKey,
    apikey_created_at: now,
    apikey_last_used_at: undefined,
    apikey_disabled: false
  });

  await refreshStations();

  res.json({
    station_id: stationId,
    apikey: newKey,
    apikey_created_at: now,
    apikey_last_used_at: null,
    apikey_disabled: false
  });
}));

app.post('/api/stations/:id/api-key/disable', authenticateToken, requireAdmin, asyncHandler(async (req, res) => {
  const stationId = parseInt(req.params.id);
  if (isNaN(stationId)) {
    throw new AppError('Invalid station ID', 400);
  }

  const station = await db.getStation(stationId);
  if (!station) {
    throw new AppError('Station not found', 404);
  }

  await db.updateStation(stationId, { apikey_disabled: true });
  await refreshStations();

  res.json({ success: true });
}));

app.post('/api/ingest-log', ingestLimiter, validateLogIngest, (req, res) => {
  try {
    const { stationName, logLine, apikey }: LogIngestRequest = req.body;

    // Check station exists in memory
    const station = stations.find(s => s.name === stationName);
    if (!station) {
      return res.status(404).json({ error: `Station '${stationName}' not found` });
    }

    // Require API key authentication for security
    if (!apikey) {
      return res.status(401).json({ error: 'API key required' });
    }

    if (station.apikey_disabled) {
      return res.status(401).json({ error: 'API key disabled for this station' });
    }

    if (station.apikey !== apikey) {
      return res.status(401).json({ error: 'Invalid API key' });
    }

    const bearing = logParser.parseLogLine(stationName, logLine);
    if (!bearing) {
      if (Math.random() < 0.1) console.error(`[INGEST] Failed to parse log line from ${stationName}`);
      return res.status(400).json({ error: 'Failed to parse log line' });
    }

    const key = `${bearing.station_id}_${bearing.frequency}`;

    // CONTINUOUS LOGGING & DEDUPLICATION (Same as LogFetcher)
    const previous = lastLoggedBearings.get(key);
    const isStale = previous ? isBearingDataStale(bearing, previous) : false;

    if (!isStale) {
      if (Math.random() < 0.1) console.log(`[INGEST] /api/ingest-log NEW DATA for ${key}. Logging...`);
      
      // Noise filtering
      bearing.is_noise = SignalQualityService.isNoise(bearing, station, noiseFilterConfig);

      lastLoggedBearings.set(key, { ...bearing });
      
      db.logMeasurement(bearing).catch(err => {
        console.error(`[INGEST] /api/ingest-log CRITICAL FAIL for ${stationName}:`, err.message);
      });
    }

    // Tag with server reception time for pruning, but keep original KrakenSDR timestamp
    bearing.receivedAt = Date.now();

    // Update bearings map: keep station active in memory even for duplicate DB logs
    if (!isStale) {
      bearings.set(key, bearing);

      // Synchronize station location if GPS data is present
      syncStationLocation(bearing).catch(err => console.error('[GPS] Sync error (push):', err));
    } else {
      if (bearings.has(key)) {
        const current = bearings.get(key)!;
        current.receivedAt = Date.now();
      } else {
        bearings.set(key, bearing);
      }
    }

    // Track for summary
    ingestionStats.bearingsCount++;
    ingestionStats.stations.add(bearing.station_id);
    ingestionStats.frequencies.add(bearing.frequency);

    // Update API key last used timestamp asynchronously
    db.updateStation(station.station_id, { apikey_last_used_at: Date.now() })
      .catch(err => console.error('[INGEST] Failed to update API key last used time:', err));

    res.json({ success: true, bearing });
  } catch (error) {
    console.error('Error ingesting log:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/compute', authenticateToken, (req, res) => {
  try {
    const { bearings: requestBearings } = req.body;
    const bearingsToUse = requestBearings || Array.from(bearings.values());
    // Pass RAW bearings
    const result = triangulationEngine.compute(bearingsToUse, stations); // Use current stations
    res.json({ result: result, originalBearings: bearingsToUse });
  } catch (error) {
    console.error('Error computing triangulation:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Debug endpoint (Admin only)
app.get('/api/debug', authenticateToken, requireAdmin, (req, res) => {
  const currentBearings = Array.from(bearings.values());
  res.json({
    simulationEnabled: process.env.USE_SIMULATION === 'true',
    simulatorRunning: dataSimulator ? true : false,
    bearingsCount: currentBearings.length,
    stationsCount: stations.length,
    stations: stations
  });
});

// Secure Trigger Simulation (admin-only)
app.post('/api/trigger-simulation', authenticateToken, requireAdmin, (req, res) => {
  if (!dataSimulator) {
    return res.status(400).json({ error: 'Simulation not enabled' });
  }
  try {
    dataSimulator.generateSimulatedData(stations);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed' });
  }
});

// Logs API
app.get('/api/logs', authenticateToken, async (req, res) => {
  try {
    const limit = req.query.limit ? parseInt(req.query.limit as string) : 1000;
    const offset = req.query.offset ? parseInt(req.query.offset as string) : 0;
    const userRole = req.user!.role;
    const userId = req.user!.id;

    if (userRole === 'admin') {
      const logs = await db.getLogs(limit, offset);
      console.log(`[API /logs] Returning ${logs.length} logs (offset: ${offset}). First log has ${logs[0]?.bearings?.length || 0} bearings`);
      res.json(logs);
    } else {
      // For standard users, only show logs where at least one station used is assigned to them
      const userStations = await db.getStationsByUser(userId);
      const userStationIds = new Set(userStations.map(s => s.station_id));

      // Fetch logs starting from offset
      const logs = await db.getLogs(limit * 5, offset);

      const filteredLogs = logs.filter(log => {
        // stations_used is now a number[] array from normalized junction table
        const used: number[] = Array.isArray(log.stations_used) ? log.stations_used : [];
        return used.some(id => userStationIds.has(id));
      });

      res.json(filteredLogs.slice(0, limit));
    }
  } catch (error) {
    console.error('Error fetching logs:', error);
    res.status(500).json({ error: 'Failed to fetch logs' });
  }
});

app.get('/api/logs/range', authenticateToken, async (req, res) => {
  try {
    const start = parseInt(req.query.start as string);
    const end = parseInt(req.query.end as string);

    if (isNaN(start) || isNaN(end)) {
      return res.status(400).json({ error: 'Start and end timestamps are required' });
    }

    const logs = await db.getLogsByRange(start, end);
    res.json(logs);
  } catch (error) {
    console.error('Error fetching logs by range:', error);
    res.status(500).json({ error: 'Failed to fetch logs' });
  }
});

app.get('/api/logs/:id', authenticateToken, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    if (isNaN(id)) {
      return res.status(400).json({ error: 'Invalid log ID' });
    }

    const log = await db.getLogById(id);
    if (!log) {
      return res.status(404).json({ error: 'Log not found' });
    }

    const userRole = req.user!.role;
    const userId = req.user!.id;

    if (userRole !== 'admin') {
      const userStations = await db.getStationsByUser(userId);
      const userStationIds = new Set(userStations.map(s => s.station_id));
      const used: number[] = Array.isArray(log.stations_used) ? log.stations_used : [];
      if (!used.some(sid => userStationIds.has(sid))) {
        return res.status(403).json({ error: 'Access denied' });
      }
    }

    res.json(log);
  } catch (error) {
    console.error('Error fetching log by ID:', error);
    res.status(500).json({ error: 'Failed to fetch log' });
  }
});

app.delete('/api/logs/:id', authenticateToken, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    await db.deleteLog(id);
    res.json({ success: true });
  } catch (error) {
    console.error('Error deleting log:', error);
    res.status(500).json({ error: 'Failed to delete log' });
  }
});

// CSV Export API
app.get('/api/export/measurements', authenticateToken, heavyOperationLimiter, asyncHandler(async (req, res) => {
  let { start, end, preset } = req.query;
  let startTime = parseInt(start as string);
  let endTime = parseInt(end as string) || Date.now();

  if (preset) {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

    switch (preset) {
      case 'today':
        startTime = startOfToday;
        endTime = Date.now();
        break;
      case 'yesterday':
        startTime = startOfToday - 24 * 60 * 60 * 1000;
        endTime = startOfToday - 1;
        break;
      case 'last7days':
        startTime = Date.now() - 7 * 24 * 60 * 60 * 1000;
        endTime = Date.now();
        break;
      case 'last30days':
        startTime = Date.now() - 30 * 24 * 60 * 60 * 1000;
        endTime = Date.now();
        break;
    }
  }

  if (isNaN(startTime)) {
    return res.status(400).json({ error: 'Valid start time or preset required' });
  }

  const data = await db.getMeasurementsByRange(startTime, endTime);

  // Simple CSV conversion
  const csvHeaders = ['Timestamp', 'Station ID', 'Station Name', 'Latitude', 'Longitude', 'Bearing', 'Confidence', 'Power', 'Frequency', 'Callsign', 'Antenna Type'];
  const csvRows = data.map(m => [
    new Date(m.timestamp).toISOString(),
    m.station_id,
    m.station_name,
    m.measured_lat,
    m.measured_lon,
    m.bearing,
    m.confidence,
    m.power,
    m.frequency,
    m.callsign,
    m.antenna_type
  ]);

  const csvContent = [
    csvHeaders.join(','),
    ...csvRows.map(line => line.map(cell => `"${cell !== undefined && cell !== null ? cell : ''}"`).join(','))
  ].join('\n');

  const filename = `kraken_export_${new Date().toISOString().split('T')[0]}_${preset || 'custom'}.csv`;

  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename=${filename}`);
  res.send(csvContent);
}));

// Raw Measurement Export: list stations that have measurement data
app.get('/api/export/measurement-stations', authenticateToken, asyncHandler(async (req, res) => {
  const stationsList = await db.getDistinctMeasurementStations();
  res.json(stationsList);
}));

// Raw Measurement Export: export raw DOA_value.html lines for a station and time range
app.get('/api/export/raw-measurements', authenticateToken, heavyOperationLimiter, asyncHandler(async (req, res) => {
  let { start, end, preset, station_id, format: fmt } = req.query;
  let startTime = parseInt(start as string);
  let endTime = parseInt(end as string) || Date.now();

  if (preset) {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

    switch (preset) {
      case 'today':
        startTime = startOfToday;
        endTime = Date.now();
        break;
      case 'yesterday':
        startTime = startOfToday - 24 * 60 * 60 * 1000;
        endTime = startOfToday - 1;
        break;
      case 'last7days':
        startTime = Date.now() - 7 * 24 * 60 * 60 * 1000;
        endTime = Date.now();
        break;
      case 'last30days':
        startTime = Date.now() - 30 * 24 * 60 * 60 * 1000;
        endTime = Date.now();
        break;
    }
  }

  if (isNaN(startTime)) {
    return res.status(400).json({ error: 'Valid start time or preset required' });
  }

  const stationIdNum = station_id ? parseInt(station_id as string) : null;
  const data = await db.getRawMeasurementsByStationAndRange(stationIdNum, startTime, endTime);

  if (data.length === 0) {
    return res.status(404).json({ error: 'No measurements found for the specified criteria' });
  }

  // Build output: one raw line per measurement
  const lines: string[] = [];
  for (const row of data) {
    if (row.raw_line && row.raw_line.trim().length > 0) {
      lines.push(row.raw_line);
    } else {
      // Reconstruct raw line from stored fields
      lines.push(reconstructRawLine(row));
    }
  }

  const content = lines.join('\n') + '\n';

  // Determine filename
  const stationName = data[0].station_name || `Station_${stationIdNum || 'All'}`;
  const startDateStr = new Date(startTime).toISOString().split('T')[0];
  const endDateStr = new Date(endTime).toISOString().split('T')[0];
  const ext = (fmt === 'csv') ? 'csv' : 'txt';
  const filename = `${stationName}_${startDateStr}_${endDateStr}.${ext}`;

  res.setHeader('Content-Type', 'text/plain');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(content);
}));

/**
 * Reconstruct a raw KrakenSDR log line from stored database fields.
 * Format: timestamp,bearing,confidence,power,frequency,stationName,antennaType,callsign,
 *         lat,lon,gpsHeading,compassHeading,headingSource,rxStatus[4],doaArray[360]
 */
function reconstructRawLine(row: any): string {
  const doaArray: number[] = row.doa_json ? JSON.parse(row.doa_json) : [];
  const rxStatus: string[] = row.rx_status ? JSON.parse(row.rx_status) : ['R', 'R', 'R', 'R'];

  const fields: (string | number)[] = [
    row.timestamp,                           // 0: Timestamp
    row.bearing ?? 0,                        // 1: DOA angle
    row.confidence ?? 0,                     // 2: Confidence
    row.power ?? 0,                          // 3: RSSI power
    row.frequency ?? 0,                      // 4: Frequency Hz
    row.station_name || '',                  // 5: Station name
    row.antenna_type || 'UCA',               // 6: Antenna type
    row.callsign || 'NOCALL',                // 7: Callsign
    row.measured_lat ?? 0,                   // 8: Latitude
    row.measured_lon ?? 0,                   // 9: Longitude
    row.heading ?? 0,                        // 10: GPS Heading
    row.heading ?? 0,                        // 11: Compass Heading
    'GPS',                                   // 12: Heading Source
    ...(rxStatus.length >= 4 ? rxStatus.slice(0, 4) : [...rxStatus, ...Array(4 - rxStatus.length).fill('R')]), // 13-16: Rx status
    ...doaArray                              // 17+: DOA array values
  ];

  return fields.join(',');
}

// ============================================================================
// Batch Analysis API
// ============================================================================

// Configure multer for file uploads (memory storage)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 50 * 1024 * 1024, // 50MB max per file
    files: 10 // Max 10 files at once
  },
  fileFilter: (req, file, cb) => {
    // Accept .txt, .csv, .log files
    if (file.originalname.match(/\.(txt|csv|log)$/i)) {
      cb(null, true);
    } else {
      cb(new Error('Only .txt, .csv, and .log files are allowed'));
    }
  }
});

// In-memory storage for batch uploads (in production, use a database or file system)
const batchUploads = new Map<string, { files: Map<string, string>; createdAt: number }>();
const batchResults = new Map<string, BatchAnalysisResponse>();

// Cleanup old uploads every 30 minutes
setInterval(() => {
  const now = Date.now();
  const maxAge = 30 * 60 * 1000; // 30 minutes
  for (const [id, data] of batchUploads.entries()) {
    if (now - data.createdAt > maxAge) {
      batchUploads.delete(id);
    }
  }
  for (const [id, data] of batchResults.entries()) {
    if (now - (data.stats?.timeRange?.end || 0) > maxAge * 2) {
      batchResults.delete(id);
    }
  }
}, 30 * 60 * 1000);

// GET /api/save-moving-history - Manually save a moving station session
app.post('/api/save-moving-history', authenticateToken, asyncHandler(async (req, res) => {
  const { name, results, bearings, stationCount } = req.body;

  if (!results) {
    return res.status(400).json({ error: 'No results provided' });
  }

  const analysisId = `moving_${Date.now()}`;
  const user = req.user!;

  const savedData: BatchAnalysisResponse = {
    analysisId,
    status: 'complete',
    results: results,
    stats: {
      totalMeasurements: bearings.length,
      validMeasurements: bearings.length,
      alignedEvents: results.length,
      uniqueFrequencies: new Set(results.map((r: any) => r.frequency)).size,
      uniqueStations: stationCount || 1,
      timeRange: { start: Date.now(), end: Date.now() }
    },
    errors: []
  };

  await db.saveBatchArchive({
    analysisId,
    timestamp: Date.now(),
    fileCount: 0,
    resultCount: results.length,
    status: 'complete',
    userId: user.id,
    type: 'moving',
    name: name || 'Moving Station Session'
  }, JSON.stringify(savedData));

  // Save raw measurements for consistency (Full KrakenSDR format)
  if (bearings && bearings.length > 0) {
    await db.saveBatchMeasurements(analysisId, bearings.map((b: any) => ({
      timestamp: b.timestamp, // Original log timestamp
      stationId: b.station_id,
      stationName: b.station_name || b.stationName || b.callsign || 'NOCALL',
      latitude: b.latitude,
      longitude: b.longitude,
      bearing: b.radioBearing,
      confidence: b.confidence,
      power: b.power,
      frequency: b.frequency,
      heading: b.heading,
      antennaType: b.antennaType || b.antenna_type || 'UCA',
      integrationTime: b.integrationTime || b.integration_time || 0,
      latency: b.latency || 0,
      callsign: b.callsign || 'NOCALL',
      rxStatus: b.rxStatus || b.rx_status || [],
      doaArray: b.doaArray || [],
      rawLine: b.rawLine || null
    })));
  }

  res.json({ success: true, analysisId });
}));

// GET /api/batch-history - Get analysis history
app.get('/api/batch-history', authenticateToken, asyncHandler(async (req, res) => {
  const user = req.user!;
  const limit = req.query.limit ? parseInt(req.query.limit as string) : 100;
  const offset = req.query.offset ? parseInt(req.query.offset as string) : 0;
  const history = await db.getBatchHistory(user.id, user.role === 'admin', limit, offset);
  res.json(history);
}));

// DELETE /api/batch-history/:analysisId - Delete a batch analysis
app.delete('/api/batch-history/:analysisId', authenticateToken, asyncHandler(async (req, res) => {
  const { analysisId } = req.params;
  const user = req.user!;

  await db.deleteBatchArchive(analysisId, user.id, user.role === 'admin');
  res.json({ success: true });
}));

// PATCH /api/batch-history/:analysisId/rename - Rename a batch analysis
app.patch('/api/batch-history/:analysisId/rename', authenticateToken, asyncHandler(async (req, res) => {
  const { analysisId } = req.params;
  const { name } = req.body;
  const user = req.user!;

  if (!name || typeof name !== 'string') {
    return res.status(400).json({ error: 'Name is required' });
  }

  await db.renameBatchArchive(analysisId, name.trim(), user.id, user.role === 'admin');
  res.json({ success: true });
}));

// GET /api/batch-results/:analysisId - Get analysis results
app.get('/api/batch-results/:analysisId', authenticateToken, asyncHandler(async (req, res) => {
  const { analysisId } = req.params;

  // Try memory first
  const memResult = batchResults.get(analysisId);
  if (memResult) {
    return res.json(memResult);
  }

  // Try database
  const result = await db.getBatchResult(analysisId);
  if (result) {
    return res.json(result);
  }

  return res.status(404).json({ error: 'Analysis not found or expired' });
}));

// GET /api/batch-measurements/:analysisId - Get raw measurements for an analysis
app.get('/api/batch-measurements/:analysisId', authenticateToken, asyncHandler(async (req, res) => {
  const { analysisId } = req.params;
  const measurements = await db.getBatchMeasurements(analysisId);

  if (measurements && measurements.length > 0) {
    return res.json(measurements);
  }

  return res.status(404).json({ error: 'Measurements not found' });
}));

// POST /api/batch-upload - Upload multiple CSV files

// POST /api/batch-upload - Upload multiple CSV files
app.post('/api/batch-upload', authenticateToken, heavyOperationLimiter, upload.array('files', 10), (req, res) => {
  try {
    const files = req.files as Express.Multer.File[];

    if (!files || files.length === 0) {
      return res.status(400).json({ error: 'No files uploaded' });
    }

    const uploadId = `upload_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const fileMap = new Map<string, string>();
    const fileResults: BatchUploadResponse['files'] = [];

    for (const file of files) {
      try {
        const content = file.buffer.toString('utf-8');
        const lines = content.split(/\r?\n/).filter(l => l.trim().length > 0);

        let extractedMetadata: any = {};

        // Try to extract coordinates from the first valid line
        if (lines.length > 0) {
          // KrakenSDR format: ... lat(8), lon(9), heading(10) ...
          const parts = lines[0].split(',').map(p => p.trim());
          if (parts.length >= 11) {
            const lat = parseFloat(parts[8]);
            const lon = parseFloat(parts[9]);
            const headingGPS = parseFloat(parts[10]);

            if (!isNaN(lat) && lat !== 0) extractedMetadata.latitude = lat;
            if (!isNaN(lon) && lon !== 0) extractedMetadata.longitude = lon;
            if (!isNaN(headingGPS)) extractedMetadata.heading = headingGPS;

            const callsign = parts[7];
            if (callsign && callsign !== 'NOCALL') extractedMetadata.stationName = callsign;
          }
        }

        fileMap.set(file.originalname, content);
        fileResults.push({
          filename: file.originalname,
          rows: lines.length,
          valid: lines.length > 0,
          extractedMetadata
        });
      } catch (err) {
        fileResults.push({
          filename: file.originalname,
          rows: 0,
          valid: false,
          error: err instanceof Error ? err.message : 'Parse error'
        });
      }
    }

    batchUploads.set(uploadId, { files: fileMap, createdAt: Date.now() });

    const response: BatchUploadResponse = {
      uploadId,
      files: fileResults,
      status: fileResults.some(f => f.valid) ? 'uploaded' : 'error'
    };

    console.log(`Batch upload: ${uploadId}, ${files.length} files`);
    res.json(response);
  } catch (error) {
    console.error('Batch upload error:', error);
    res.status(500).json({ error: 'Upload failed' });
  }
});

// Endpoint to re-triangulate a set of bearings
app.post('/api/triangulate', authenticateToken, asyncHandler(async (req, res) => {
  const bearings: BearingData[] = req.body.bearings;
  const adhocStations: Station[] = req.body.stations;

  if (!bearings || !Array.isArray(bearings) || bearings.length === 0) {
    throw new AppError('Invalid bearings data Provided', 400);
  }

  // Use ad-hoc stations if provided (for self-localization), otherwise use global stations
  let activeStations = adhocStations && Array.isArray(adhocStations) && adhocStations.length > 0
    ? adhocStations
    : stations;

  // Ensure stations are up to date if using global ones
  if (activeStations.length === 0 && !adhocStations) {
    await refreshStations();
    activeStations = stations;
  }

  const frequency = adhocStations ? undefined : bearings[0].frequency;
  const useEqualWeighting = req.body.useEqualWeighting === true;
  const gridRadiusKm = typeof req.body.gridRadiusKm === 'number' ? req.body.gridRadiusKm : undefined;
  const result = triangulationEngine.compute(bearings, activeStations, frequency, { useEqualWeighting, gridRadiusKm });

  if (!result) {
    return res.status(200).json(null);
  }

  res.json(result);
}));

// Route for grouped self-localization logging
app.post('/api/self-localization/log-group', authenticateToken, asyncHandler(async (req, res) => {
  const { bearings: inputBearings, stations: adhocStations, remark } = req.body;

  if (!inputBearings || !Array.isArray(inputBearings) || inputBearings.length === 0) {
    throw new AppError('No bearings provided for grouped logging', 400);
  }

  if (!adhocStations || !Array.isArray(adhocStations) || adhocStations.length === 0) {
    throw new AppError('Reference stations are required for self-localization logging', 400);
  }

  // 1. Triangulate the group
  // For S-Loc, frequency is usually mixed or specific to the group, so we pass undefined to allow cross-frequency triangulation
  const useEqualWeighting = req.body.useEqualWeighting === true;
  const gridRadiusKm = typeof req.body.gridRadiusKm === 'number' ? req.body.gridRadiusKm : undefined;
  const result = triangulationEngine.compute(inputBearings, adhocStations, undefined, { useEqualWeighting, gridRadiusKm });

  if (!result) {
    return res.status(422).json({ error: 'Could not compute a valid location from the provided group' });
  }

  // Return the result for session-based tracking (In-memory mode)
  res.json({
    success: true,
    logId: 'temp-' + Date.now(),
    result: {
      ...result,
      eventTimestamp: Date.now()
    }
  });
}));

// --- Persistent Self-Localization API ---

// 1. Presets (Reference Points)
app.get('/api/self-localization/presets', authenticateToken, asyncHandler(async (req, res) => {
  const presets = await selfLoc.getPresets(db.getDb());
  res.json(presets);
}));

app.post('/api/self-localization/presets', authenticateToken, asyncHandler(async (req, res) => {
  const presetId = await selfLoc.savePreset(db.getDb(), req.body);
  res.json({ success: true, id: presetId });
}));

app.put('/api/self-localization/presets/:id', authenticateToken, asyncHandler(async (req, res) => {
  await selfLoc.updatePreset(db.getDb(), parseInt(req.params.id), req.body);
  res.json({ success: true });
}));

app.delete('/api/self-localization/presets/:id', authenticateToken, asyncHandler(async (req, res) => {
  await selfLoc.deletePreset(db.getDb(), parseInt(req.params.id));
  res.json({ success: true });
}));

// 2. Sessions
app.get('/api/self-localization/sessions', authenticateToken, asyncHandler(async (req, res) => {
  const sessions = await selfLoc.getSessions(db.getDb());
  res.json(sessions);
}));

app.post('/api/self-localization/sessions', authenticateToken, asyncHandler(async (req, res) => {
  const { stationId, name } = req.body;
  if (!stationId) throw new AppError('Station ID is required to start a session', 400);
  const sessionId = await selfLoc.startSession(db.getDb(), stationId, name);
  res.json({ success: true, id: sessionId });
}));

app.post('/api/self-localization/sessions/:id/stop', authenticateToken, asyncHandler(async (req, res) => {
  await selfLoc.stopSession(db.getDb(), parseInt(req.params.id));
  res.json({ success: true });
}));

app.post('/api/self-localization/sessions/:id/measurements', authenticateToken, asyncHandler(async (req, res) => {
  const { measurements } = req.body;
  if (!measurements || !Array.isArray(measurements)) throw new AppError('Measurements array required', 400);
  await selfLoc.addMeasurements(db.getDb(), parseInt(req.params.id), measurements);
  res.json({ success: true });
}));

app.get('/api/self-localization/sessions/:id', authenticateToken, asyncHandler(async (req, res) => {
  const data = await selfLoc.getSessionData(db.getDb(), parseInt(req.params.id));
  res.json(data);
}));

app.delete('/api/self-localization/sessions/:id', authenticateToken, asyncHandler(async (req, res) => {
  await selfLoc.deleteSession(db.getDb(), parseInt(req.params.id));
  res.json({ success: true });
}));

// 3. Logs (Final Results)
function calculateBearing(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const lat1Rad = lat1 * Math.PI / 180;
  const lat2Rad = lat2 * Math.PI / 180;

  const y = Math.sin(dLon) * Math.cos(lat2Rad);
  const x = Math.cos(lat1Rad) * Math.sin(lat2Rad) -
            Math.sin(lat1Rad) * Math.cos(lat2Rad) * Math.cos(dLon);

  const brng = Math.atan2(y, x) * 180 / Math.PI;
  return (brng + 360) % 360;
}

function angularDifference(a: number, b: number): number {
  let diff = Math.abs(a - b) % 360;
  if (diff > 180) diff = 360 - diff;
  return diff;
}

app.get('/api/self-localization/logs', authenticateToken, asyncHandler(async (req, res) => {
  const logs = await selfLoc.getLogs(db.getDb());
  const enrichedLogs = [];

  for (const log of logs) {
    if (log.true_latitude !== null && log.true_latitude !== undefined && log.true_longitude !== null && log.true_longitude !== undefined) {
      try {
        const sessionData = await selfLoc.getSessionData(db.getDb(), log.session_id);
        const measurements = sessionData.measurements || [];
        let totalError = 0;
        let validCount = 0;

        for (const m of measurements) {
          if (m.ref_lat !== null && m.ref_lat !== undefined && m.ref_lon !== null && m.ref_lon !== undefined && m.bearing !== undefined && m.bearing !== null) {
            const trueBrg = calculateBearing(log.true_latitude, log.true_longitude, m.ref_lat, m.ref_lon);
            const err = angularDifference(m.bearing, trueBrg);
            totalError += err;
            validCount++;
          }
        }

        log.approx_bearing_error = validCount > 0 ? totalError / validCount : null;
      } catch (e) {
        console.error(`Failed to calculate bearing error for log ${log.id}:`, e);
        log.approx_bearing_error = null;
      }
    } else {
      log.approx_bearing_error = null;
    }
    enrichedLogs.push(log);
  }

  res.json(enrichedLogs);
}));

app.post('/api/self-localization/logs', authenticateToken, asyncHandler(async (req, res) => {
  const logId = await selfLoc.saveLog(db.getDb(), req.body);
  res.json({ success: true, id: logId });
}));

app.patch('/api/self-localization/logs/:id/true-location', authenticateToken, asyncHandler(async (req, res) => {
  const { true_latitude, true_longitude } = req.body;
  const logId = parseInt(req.params.id);
  await selfLoc.updateLogTrueLocation(db.getDb(), logId, true_latitude, true_longitude);
  res.json({ success: true });
}));
app.post('/api/measurements/query', authenticateToken, asyncHandler(async (req, res) => {
  const {
    startTime,
    endTime,
    stationIds,
    minConfidence,
    maxConfidence,
    minFrequency,
    maxFrequency,
    limit,
    offset
  } = req.body || {};

  const parsedLimit = typeof limit === 'number' && limit > 0 && limit <= 5000 ? limit : 1000;
  const parsedOffset = typeof offset === 'number' && offset >= 0 ? offset : 0;

  const stationIdArray = Array.isArray(stationIds)
    ? stationIds
        .map((id: any) => parseInt(id))
        .filter((id: any) => !isNaN(id))
    : undefined;

  const filters = {
    startTime: typeof startTime === 'number' ? startTime : undefined,
    endTime: typeof endTime === 'number' ? endTime : undefined,
    stationIds: stationIdArray,
    minConfidence: typeof minConfidence === 'number' ? minConfidence : undefined,
    maxConfidence: typeof maxConfidence === 'number' ? maxConfidence : undefined,
    minFrequency: typeof minFrequency === 'number' ? minFrequency : undefined,
    maxFrequency: typeof maxFrequency === 'number' ? maxFrequency : undefined,
    limit: parsedLimit,
    offset: parsedOffset
  };

  const { results, total } = await db.queryMeasurements(filters);
  res.json({ results, total });
}));

// GET /api/reports/mission-summary - Generate briefing
app.get('/api/reports/mission-summary', authenticateToken, asyncHandler(async (req, res) => {
  const startTime = parseInt(req.query.start as string);
  const endTime = parseInt(req.query.end as string);

  if (isNaN(startTime) || isNaN(endTime)) {
    throw new AppError('Valid start and end timestamps required', 400);
  }

  const summary = await reporting.generateMissionSummary(db.getDb(), startTime, endTime);
  res.json(summary);
}));

// GET /api/analytics/persistence-profile - Signal Persistence Profiling
app.get('/api/analytics/persistence-profile', authenticateToken, asyncHandler(async (req, res) => {
  const startTime = parseInt(req.query.start as string) || (Date.now() - 30 * 24 * 60 * 60 * 1000);
  const endTime = parseInt(req.query.end as string) || Date.now();

  const profiles = await analyticsPersistence.getSignalPersistenceProfiles(db.getDb(), startTime, endTime);
  res.json(profiles);
}));

// POST /api/batch-analyze - Analyze uploaded files
app.post('/api/batch-analyze', authenticateToken, heavyOperationLimiter, asyncHandler(async (req, res) => {
  // Extend response timeout for large datasets (default Node.js timeout is 120s which is too short)
  req.setTimeout(600000);  // 10 minutes
  res.setTimeout(600000);  // 10 minutes

  const { uploadId, config, stationMetadata } = req.body as {
    uploadId: string;
    config: Partial<BatchAnalysisConfig>;
    stationMetadata: BatchStationMetadata[];
  };

  if (!uploadId) {
    throw new AppError('Upload ID required', 400);
  }

  const uploadData = batchUploads.get(uploadId);
  if (!uploadData) {
    throw new AppError('Upload not found or expired', 404);
  }

  // Build file list with metadata
  const batchFiles: BatchUploadFile[] = [];

  for (const meta of stationMetadata) {
    const content = uploadData.files.get(meta.filename);
    if (content) {
      batchFiles.push({
        filename: meta.filename,
        stationName: meta.stationName,
        latitude: meta.latitude,
        longitude: meta.longitude,
        heading: meta.heading,
        content
      });
    }
  }

  if (batchFiles.length === 0) {
    throw new AppError('No valid files matched with metadata', 400);
  }

  // Process CSVs
  const processor = new CSVBatchProcessor({
    timeToleranceMs: config.timeToleranceMs ?? 100,
    freqToleranceHz: config.freqToleranceHz ?? 1000,
    minConfidence: config.minConfidence ?? 1,
    minStations: config.minStations ?? 2,
    averageBearings: config.averageBearings ?? false,
    averageWindowMs: config.averageWindowMs
  });

  const processResult = processor.process(batchFiles);

  // Localize events
  const localizer = new BatchLocalizationEngine({
    method: config.method ?? 'geometric',
    minCrossAngle: config.minCrossAngle ?? 5,
    syncWindowMs: config.syncWindowMs ?? 1000
  });

  // Group events by burst/session to improve accuracy
  // For moving station sessions (noArchive), we use a much larger gap threshold (e.g. 1 hour)
  // to ensure all pings in the session are grouped into a single sequence result.
  const gapThreshold = config.noArchive ? (3600 * 1000) : 5000;
  const groupedEvents = groupEventsByBurst(processResult.events, gapThreshold);
  console.log(`Grouped ${processResult.events.length} events into ${groupedEvents.length} bursts using ${gapThreshold}ms gap`);

  const localizationResults = await localizer.processEvents(groupedEvents);

  // Convert to API format
  const apiResults: BatchLocalizationResultAPI[] = localizationResults.map(r => ({
    eventTimestamp: r.eventTimestamp,
    frequency: r.frequency,
    estimatedLocation: r.estimatedLocation,
    confidence: r.confidence,
    errorRadius: r.errorRadius,
    areaSqMeters: r.areaSqMeters,
    enclosingRadiusMeters: r.enclosingRadiusMeters,
    stationsUsed: r.stationsUsed,
    method: r.method,
    qualityMetrics: r.qualityMetrics,
    bearingLines: r.bearingLines,
    measurements: r.measurements,
    individualFixes: r.individualFixes,
    stationNames: r.stationNames
  }));

  const analysisId = `analysis_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const response: BatchAnalysisResponse = {
    analysisId,
    status: 'complete',
    results: apiResults,
    stats: {
      totalMeasurements: processResult.stats.totalMeasurements,
      validMeasurements: processResult.stats.validMeasurements,
      alignedEvents: processResult.stats.alignedEvents,
      uniqueFrequencies: processResult.stats.uniqueFrequencies,
      uniqueStations: processResult.stats.uniqueStations,
      timeRange: processResult.stats.timeRange
    },
    errors: processResult.errors
  };

  batchResults.set(analysisId, response);

  // Only archive if not explicitly disabled (e.g., from Moving Station compute)
  if (!config.noArchive) {
    // Save to database persistence
    await db.saveBatchArchive({
      analysisId,
      timestamp: Date.now(),
      fileCount: batchFiles.length,
      resultCount: apiResults.length,
      status: 'complete',
      userId: (req.user as any)?.id,
      type: 'batch'
    }, JSON.stringify(response));

    // Save raw measurements for consistency (using original log timestamps)
    const allRawMeasurements = processResult.events.flatMap(e => e.measurements);
    if (allRawMeasurements.length > 0) {
      await db.saveBatchMeasurements(analysisId, allRawMeasurements);
    }
  }

  console.log(`Batch analysis: ${analysisId}, ${apiResults.length} results`);
  res.json(response);
}));

// Note: Redundant route removed (already handled above)

// GET /api/batch-export/:analysisId - Export results
app.get('/api/batch-export/:analysisId', authenticateToken, heavyOperationLimiter, asyncHandler(async (req, res) => {
  const { analysisId } = req.params;
  const format = req.query.format as string || 'csv';

  let result = batchResults.get(analysisId);
  if (!result) {
    // Try loading from database
    result = await db.getBatchResult(analysisId);
  }

  if (!result) {
    throw new AppError('Analysis not found or expired', 404);
  }


  if (format === 'geojson') {
    // GeoJSON export - include individual fixes and group summary
    const features: any[] = [];

    result.results.forEach((r, groupIdx) => {
      // Add group result as a feature
      features.push({
        type: 'Feature',
        properties: {
          id: `group_${groupIdx + 1}`,
          type: 'group_result',
          timestamp: new Date(r.eventTimestamp).toISOString(),
          frequency: r.frequency,
          frequencyMHz: r.frequency / 1e6,
          confidence: r.confidence,
          errorRadius: r.errorRadius,
          stationsUsed: r.stationsUsed.length,
          stationNames: r.stationNames.join(', '),
          method: r.method,
          gdop: r.qualityMetrics.gdop,
          residualError: r.qualityMetrics.residualError,
          crossAngle: r.qualityMetrics.crossAngle,
          individualFixCount: r.individualFixes.length,
          measurementCount: r.measurements.length
        },
        geometry: {
          type: 'Point',
          coordinates: [r.estimatedLocation.longitude, r.estimatedLocation.latitude]
        }
      });

      // Add each individual fix as a feature
      r.individualFixes.forEach((fix, fixIdx) => {
        features.push({
          type: 'Feature',
          properties: {
            id: `fix_${groupIdx + 1}_${fixIdx + 1}`,
            type: 'individual_fix',
            parentGroup: groupIdx + 1,
            timestamp: new Date(fix.timestamp).toISOString(),
            confidence: fix.confidence,
            stations: fix.stations.join(', ')
          },
          geometry: {
            type: 'Point',
            coordinates: [fix.longitude, fix.latitude]
          }
        });
      });
    });

    const geojson = {
      type: 'FeatureCollection',
      features
    };

    res.setHeader('Content-Type', 'application/geo+json');
    res.setHeader('Content-Disposition', `attachment; filename="batch_results_${analysisId}.geojson"`);
    res.json(geojson);
  } else {
    // CSV export - include all measurements as rows
    const headers = [
      'Type', 'GroupID', 'FixID', 'Timestamp', 'Frequency_Hz', 'Frequency_MHz',
      'Latitude', 'Longitude', 'Confidence', 'ErrorRadius_m',
      'StationsUsed', 'StationNames', 'Method', 'GDOP', 'ResidualError', 'CrossAngle'
    ].join(',');

    const rows: string[] = [];

    result.results.forEach((r, groupIdx) => {
      // Add the group summary row
      rows.push([
        'GROUP',
        groupIdx + 1,
        '',
        new Date(r.eventTimestamp).toISOString(),
        r.frequency,
        (r.frequency / 1e6).toFixed(3),
        r.estimatedLocation.latitude.toFixed(6),
        r.estimatedLocation.longitude.toFixed(6),
        r.confidence.toFixed(2),
        r.errorRadius.toFixed(1),
        r.stationsUsed.length,
        `"${r.stationNames.join(', ')}"`,
        r.method,
        r.qualityMetrics.gdop.toFixed(3),
        r.qualityMetrics.residualError.toFixed(2),
        r.qualityMetrics.crossAngle.toFixed(1)
      ].join(','));

      // Add individual fix rows
      r.individualFixes.forEach((fix, fixIdx) => {
        rows.push([
          'FIX',
          groupIdx + 1,
          fixIdx + 1,
          new Date(fix.timestamp).toISOString(),
          r.frequency,
          (r.frequency / 1e6).toFixed(3),
          fix.latitude.toFixed(6),
          fix.longitude.toFixed(6),
          fix.confidence.toFixed(2),
          '',
          fix.stations.length,
          `"${fix.stations.join(', ')}"`,
          'individual',
          '', '', ''
        ].join(','));
      });
    });

    const csv = [headers, ...rows].join('\n');

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="batch_results_${analysisId}.csv"`);
    res.send(csv);
  }
}));

// Socket.IO authentication middleware
io.use((socket, next) => {
  const token = socket.handshake.auth?.token;

  if (!token) {
    return next(new Error('Authentication token required'));
  }

  const decoded = verifyToken(token);
  if (!decoded) {
    return next(new Error('Invalid or expired token'));
  }

  // Attach user info to socket
  (socket as any).user = decoded;
  next();
});

// Socket.IO handlers
io.on('connection', async (socket) => {
  const user = (socket as any).user;
  if (!user) return;

  console.log(`Client connected: ${user.username} (ID: ${user.id})`);

  // Join user room
  socket.join(`user_${user.id}`);

  // Emit filtered stations
  if (user.role === 'admin') {
    socket.emit('stations', stations);
  } else {
    const userStations = await db.getStationsByUser(user.id);
    socket.emit('stations', userStations);
  }

  socket.on('changeFrequency', async (data) => {
    const { stationId, frequency } = data;
    // Check ownership
    if (user.role !== 'admin') {
      const userStations = await db.getStationsByUser(user.id);
      if (!userStations.find(s => s.station_id === stationId)) {
        console.warn(`Unauthorised frequency change attempt by ${user.username} for station ${stationId}`);
        return;
      }
    }
    // Update DB
    await db.updateStation(stationId, { freq: frequency });
    await refreshStations();
  });

  socket.on('disconnect', () => {
    console.log(`Client disconnected: ${user.username}`);
  });
});

// Helper for filtered broadcast
/**
 * Broadcasts filtered bearing updates to connected clients via Socket.IO.
 * 
 * Logic:
 * 1. Prunes stale bearings (older than 2s).
 * 2. Iterates through all connected sockets.
 * 3. Identifies the user attached to the socket.
 * 4. Retrieves the subset of stations assigned to that user.
 * 5. Filters the global bearing list to only include data from those assigned stations.
 * 6. Performs multi-frequency triangulation using ONLY the user's visible data.
 * 7. Emits a 'bearingUpdate' event with the specific bearings and computed results.
 * 8. If the user is an Admin, logs the computed triangulation result to the database under their ID.
 */
/**
 * Global Triangulation and Logging
 * Runs in the background independently of user connections.
 * Ensures the 'measurements' and 'localization_logs' tables are populated.
 */
async function globalTriangulationAndLogging() {
  try {
    const now = Date.now();

    // 1. Cleanup old bearings: Prune if server reception was > 15s ago
    for (const [key, bearing] of bearings.entries()) {
      const isReceptionOld = bearing.receivedAt ? (now - bearing.receivedAt > 15000) : false;
      // If receivedAt is missing, fallback to timestamp with 60s window to tolerate clock drift
      const isMeasurementOld = !bearing.receivedAt && bearing.timestamp ? Math.abs(now - bearing.timestamp) > 60000 : false;
      if (isReceptionOld || isMeasurementOld) {
        bearings.delete(key);
      }
    }

    const allBearings = Array.from(bearings.values());
    if (allBearings.length >= 2) {
      // 2. Compute triangulation for all active stations
      const resultOptions = { 
        excludeNoise: noiseFilterConfig.excludeFromTriangulation,
        useEqualWeighting: noiseFilterConfig.useEqualWeighting === true,
        maxSyncWindowMs: 8000
      };
      const results = triangulationEngine.computeMultiFrequency(allBearings, stations, resultOptions);

      // 3. Log results to database and collect logIds
      const logIdMap = new Map<number, number>(); // index -> logId
      for (let i = 0; i < results.length; i++) {
        const result = results[i];
        // Do not persist degenerate / skewed fixes with zero confidence or extreme GDOP
        if (result && result.confidence > 0.05 && (!result.qualityMetrics || result.qualityMetrics.gdop < 50.0)) {
          try {
            const logId = await db.logLocalization(result);
            logIdMap.set(i, logId);
          } catch (err) {
            console.error('[DATABASE] Periodic logging failed:', err);
          }
        }
      }

      // 4. Check alert rules against new results (with logId references)
      if (results.length > 0) {
        checkAlerts(results, logIdMap).catch(err => {
          console.error('[ALERTS] Alert check failed:', err);
        });
      }
    }
  } catch (error) {
    console.error('[SYSTEM] Error in global triangulation loop:', error);
  }
}

/**
 * Filtered Bearing Update
 * Broadcasts bearings and triangulation results to connected users
 * based on their station permissions.
 */
async function broadcastFilteredBearingUpdate() {
  try {
    const sockets = await io.fetchSockets();
    const allBearings = Array.from(bearings.values());

    for (const socket of sockets) {
      const user = (socket as any).user;
      if (!user) continue;

      let userStations: Station[] = [];
      if (user.role === 'admin') {
        userStations = stations;
      } else {
        userStations = await db.getStationsByUser(user.id);
      }

      if (userStations.length === 0) {
        socket.emit('bearingUpdate', { bearings: [], results: [] });
        continue;
      }

      const userStationIds = new Set(userStations.map(s => s.station_id));
      const filteredBearings = allBearings.filter(b => userStationIds.has(b.station_id));

      if (filteredBearings.length >= 2) {
        const resultOptions = { 
          excludeNoise: noiseFilterConfig.excludeFromTriangulation,
          useEqualWeighting: noiseFilterConfig.useEqualWeighting === true
        };
        const results = triangulationEngine.computeMultiFrequency(filteredBearings, userStations, resultOptions);
        socket.emit('bearingUpdate', { bearings: filteredBearings, results });
      } else {
        socket.emit('bearingUpdate', { bearings: filteredBearings, results: [] });
      }
    }
  } catch (error) {
    console.error('[SOCKET] Error in filtered update broadcast:', error);
  }
}

// ====================================================================
// Phase 1: Transmitter Endpoints
// ====================================================================
app.get('/api/transmitters/active', authenticateToken, asyncHandler(async (req, res) => {
  const minConfidence = parseFloat(req.query.minConfidence as string) || 0;
  const freqMin = req.query.freqMin ? parseFloat(req.query.freqMin as string) : undefined;
  const freqMax = req.query.freqMax ? parseFloat(req.query.freqMax as string) : undefined;

  const allBearings = Array.from(bearings.values());
  const now = Date.now();

  // Group by frequency
  const freqMap = new Map<number, { bearings: BearingData[], lastSeen: number }>();
  for (const b of allBearings) {
    if (now - b.timestamp > 30000) continue; // Only recent 30s
    if (b.confidence < minConfidence) continue;
    if (freqMin !== undefined && b.frequency < freqMin) continue;
    if (freqMax !== undefined && b.frequency > freqMax) continue;

    if (!freqMap.has(b.frequency)) {
      freqMap.set(b.frequency, { bearings: [], lastSeen: 0 });
    }
    const entry = freqMap.get(b.frequency)!;
    entry.bearings.push(b);
    if (b.timestamp > entry.lastSeen) entry.lastSeen = b.timestamp;
  }

  const transmitters: any[] = [];
  for (const [freq, data] of freqMap.entries()) {
    // Spatial-Temporal Filtering: 
    // If we have bearings spread across time, favor the most recent ones 
    // to avoid "collision" with a transmitter that just stopped.
    // Threshold: 1500ms as requested.
    const latestTimestamp = data.lastSeen;
    const activeRecentBearings = data.bearings.filter(b => (latestTimestamp - b.timestamp) < 1500);
    
    // Only compute if we still have at least 2 stations seeing the "newest" event
    const bearingsToUse = activeRecentBearings.length >= 2 ? activeRecentBearings : data.bearings;

    if (bearingsToUse.length < 2) continue;
    const result = triangulationEngine.compute(bearingsToUse, stations, freq);
    if (result && result.confidence > 0) {
      transmitters.push({
        frequency: freq,
        frequencyMHz: (freq / 1e6).toFixed(3),
        estimatedLocation: result.estimatedLocation,
        confidence: result.confidence,
        stationsUsed: result.stationsUsed,
        stationCount: result.stationsUsed.length,
        lastSeen: data.lastSeen,
        errorRadius: result.errorRadius || 0
      });
    }
  }

  transmitters.sort((a, b) => b.confidence - a.confidence);
  res.json({ success: true, transmitters });
}));

app.get('/api/analytics/transmitter-history', authenticateToken, asyncHandler(async (req, res) => {
  const startTime = parseInt(req.query.startTime as string) || (Date.now() - 3600000);
  const endTime = parseInt(req.query.endTime as string) || Date.now();
  const freqMin = req.query.freqMin ? parseFloat(req.query.freqMin as string) : undefined;
  const freqMax = req.query.freqMax ? parseFloat(req.query.freqMax as string) : undefined;
  const limit = parseInt(req.query.limit as string) || 2000;

  const user = req.user!;
  let stationIds: number[] | undefined = undefined;
  if (user.role !== 'admin') {
    const userStations = await db.getStationsByUser(user.id);
    stationIds = userStations.map(s => s.station_id);
    if (stationIds.length === 0) return res.json({ success: true, trails: [] });
  }

  const data = await db.getTransmitterHistory(startTime, endTime, freqMin, freqMax, limit, stationIds);

  // Group by frequency AND spatial-temporal clusters (Trails)
  const trails: any[] = [];
  const freqGroups = new Map<number, any[]>();
  
  for (const point of data) {
    if (!freqGroups.has(point.frequency)) freqGroups.set(point.frequency, []);
    freqGroups.get(point.frequency)!.push(point);
  }

  for (const [freq, points] of freqGroups.entries()) {
    if (points.length === 0) continue;
    points.sort((a, b) => a.timestamp - b.timestamp);

    let currentTrail: any[] = [points[0]];
    for (let i = 1; i < points.length; i++) {
      const prev = points[i - 1];
      const curr = points[i];
      const timeGap = curr.timestamp - prev.timestamp;
      
      let dist = 0;
      try {
          const R = 6371e3;
          const f1 = prev.latitude * Math.PI/180;
          const f2 = curr.latitude * Math.PI/180;
          const df = (curr.latitude - prev.latitude) * Math.PI/180;
          const dl = (curr.longitude - prev.longitude) * Math.PI/180;
          const a = Math.sin(df/2) * Math.sin(df/2) + Math.cos(f1) * Math.cos(f2) * Math.sin(dl/2) * Math.sin(dl/2);
          const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
          dist = R * c;
      } catch(e) {}

      // If the gap between recorded fixes is greater than 5 minutes (300,000ms) 
      // OR they jumped more than 2km, consider it a new continuous trail/session
      if (timeGap > 300000 || dist > 2000) {
        trails.push({
          frequency: freq,
          frequencyMHz: (freq / 1e6).toFixed(3),
          points: currentTrail,
          lastSeen: currentTrail[currentTrail.length - 1].timestamp,
          confidence: currentTrail.reduce((acc, p) => acc + p.confidence, 0) / currentTrail.length
        });
        currentTrail = [curr];
      } else {
        currentTrail.push(curr);
      }
    }

    trails.push({
      frequency: freq,
      frequencyMHz: (freq / 1e6).toFixed(3),
      points: currentTrail,
      lastSeen: currentTrail[currentTrail.length - 1].timestamp,
      confidence: currentTrail.reduce((acc, p) => acc + p.confidence, 0) / currentTrail.length
    });
  }

  res.json({ success: true, trails });
}));

// ====================================================================
// Phase 2: Heatmap Endpoint
// ====================================================================
app.get('/api/analytics/heatmap', authenticateToken, asyncHandler(async (req, res) => {
  const startTime = parseInt(req.query.startTime as string) || (Date.now() - 86400000);
  const endTime = parseInt(req.query.endTime as string) || Date.now();
  const freqMin = req.query.freqMin ? parseFloat(req.query.freqMin as string) : undefined;
  const freqMax = req.query.freqMax ? parseFloat(req.query.freqMax as string) : undefined;
  const limit = parseInt(req.query.limit as string) || 10000;

  const user = req.user!;
  let stationIds: number[] | undefined = undefined;
  if (user.role !== 'admin') {
    const userStations = await db.getStationsByUser(user.id);
    stationIds = userStations.map(s => s.station_id);
    if (stationIds.length === 0) return res.json({ success: true, count: 0, points: [] });
  }

  const points = await db.getHeatmapData(startTime, endTime, freqMin, freqMax, limit, stationIds);
  res.json({
    success: true,
    count: points.length,
    points: points.map((p: any) => ({
      lat: p.latitude,
      lon: p.longitude,
      intensity: Math.min(1, (p.confidence || 1) / 100)
    }))
  });
}));

// ====================================================================
// Phase 3: Station Health Endpoints
// ====================================================================
app.get('/api/stations/health', authenticateToken, asyncHandler(async (req, res) => {
  const summary = await db.getStationHealthSummary();

  // Also include stations with no health logs (never checked yet)
  const allStations = await db.getAllStations();
  const healthMap = new Map(summary.map((s: any) => [s.station_id, s]));

  const result = allStations.map(s => {
    const health = healthMap.get(s.station_id);
    if (health) return health;
    return {
      station_id: s.station_id,
      station_name: s.name,
      status: 'unknown',
      latency_ms: null,
      bearing_rate: null,
      avg_confidence: null,
      timestamp: null
    };
  });

  res.json({ success: true, stations: result });
}));

app.get('/api/stations/:id/health-history', authenticateToken, asyncHandler(async (req, res) => {
  const stationId = parseInt(req.params.id);
  const startTime = parseInt(req.query.startTime as string) || (Date.now() - 86400000);
  const endTime = parseInt(req.query.endTime as string) || Date.now();
  const limit = parseInt(req.query.limit as string) || 500;

  if (isNaN(stationId)) throw new AppError('Invalid station ID', 400);
  const history = await db.getStationHealthHistory(stationId, startTime, endTime, limit);
  res.json({ success: true, history });
}));

// ====================================================================
// Phase 4: Alert Endpoints
// ====================================================================
app.post('/api/alerts/rules', authenticateToken, asyncHandler(async (req, res) => {
  const userId = req.user!.id;
  const { name, type, config } = req.body;
  if (!name || !type || !config) throw new AppError('name, type, and config are required', 400);
  if (!['geofence', 'frequency', 'confidence'].includes(type)) throw new AppError('type must be geofence, frequency, or confidence', 400);
  const id = await db.createAlertRule(userId, name, type, JSON.stringify(config));
  res.status(201).json({ success: true, id });
}));

app.get('/api/alerts/rules', authenticateToken, asyncHandler(async (req, res) => {
  const rules = await db.getAlertRules(req.user!.id);
  res.json({ success: true, rules: rules.map((r: any) => ({ ...r, config: JSON.parse(r.config_json || '{}') })) });
}));

app.put('/api/alerts/rules/:id', authenticateToken, asyncHandler(async (req, res) => {
  const id = parseInt(req.params.id);
  if (isNaN(id)) throw new AppError('Invalid rule ID', 400);
  const updates: any = {};
  if (req.body.name) updates.name = req.body.name;
  if (req.body.type) updates.type = req.body.type;
  if (req.body.config) updates.config_json = JSON.stringify(req.body.config);
  if (req.body.enabled !== undefined) updates.enabled = req.body.enabled ? 1 : 0;
  await db.updateAlertRule(id, req.user!.id, updates);
  res.json({ success: true });
}));

app.delete('/api/alerts/rules/:id', authenticateToken, asyncHandler(async (req, res) => {
  const id = parseInt(req.params.id);
  if (isNaN(id)) throw new AppError('Invalid rule ID', 400);
  await db.deleteAlertRule(id, req.user!.id);
  res.json({ success: true });
}));

app.get('/api/alerts/events', authenticateToken, asyncHandler(async (req, res) => {
  const limit = parseInt(req.query.limit as string) || 50;
  const offset = parseInt(req.query.offset as string) || 0;
  const events = await db.getAlertEvents(req.user!.id, limit, offset);
  const unreadCount = await db.getUnacknowledgedAlertCount(req.user!.id);
  res.json({ success: true, events, unreadCount });
}));

app.patch('/api/alerts/events/:id/acknowledge', authenticateToken, asyncHandler(async (req, res) => {
  const id = parseInt(req.params.id);
  if (isNaN(id)) throw new AppError('Invalid event ID', 400);
  await db.acknowledgeAlertEvent(id);
  res.json({ success: true });
}));

// ====================================================================
// Phase 5: Annotation Endpoints
// ====================================================================
app.post('/api/annotations', authenticateToken, asyncHandler(async (req, res) => {
  const { latitude, longitude, title, description, color, icon } = req.body;
  if (latitude === undefined || longitude === undefined || !title) {
    throw new AppError('latitude, longitude, and title are required', 400);
  }
  const id = await db.createAnnotation(req.user!.id, latitude, longitude, title, description, color, icon);
  const annotations = await db.getAnnotations();
  // Broadcast to all connected clients
  const sockets = await io.fetchSockets();
  for (const socket of sockets) {
    socket.emit('annotationUpdate', annotations);
  }
  res.status(201).json({ success: true, id });
}));

app.get('/api/annotations', authenticateToken, asyncHandler(async (req, res) => {
  const annotations = await db.getAnnotations();
  res.json({ success: true, annotations });
}));

app.put('/api/annotations/:id', authenticateToken, asyncHandler(async (req, res) => {
  const id = parseInt(req.params.id);
  if (isNaN(id)) throw new AppError('Invalid annotation ID', 400);
  const updated = await db.updateAnnotation(id, req.user!.id, req.user!.role, req.body);
  if (!updated) throw new AppError('Annotation not found or access denied', 404);
  const annotations = await db.getAnnotations();
  const sockets = await io.fetchSockets();
  for (const socket of sockets) {
    socket.emit('annotationUpdate', annotations);
  }
  res.json({ success: true });
}));

app.delete('/api/annotations/:id', authenticateToken, asyncHandler(async (req, res) => {
  const id = parseInt(req.params.id);
  if (isNaN(id)) throw new AppError('Invalid annotation ID', 400);
  const deleted = await db.deleteAnnotation(id, req.user!.id, req.user!.role);
  if (!deleted) throw new AppError('Annotation not found or access denied', 404);
  const annotations = await db.getAnnotations();
  const sockets = await io.fetchSockets();
  for (const socket of sockets) {
    socket.emit('annotationUpdate', annotations);
  }
  res.json({ success: true });
}));

// ====================================================================
// Phase 6: Map Labels (Persistent)
// ====================================================================
app.post('/api/labels', authenticateToken, asyncHandler(async (req, res) => {
  const { latitude, longitude, text, color, fontSize } = req.body;
  if (latitude === undefined || longitude === undefined || !text) {
    throw new AppError('latitude, longitude, and text are required', 400);
  }
  const id = await db.createLabel(req.user!.id, latitude, longitude, text, color, fontSize);
  const labels = await db.getLabels();
  const sockets = await io.fetchSockets();
  for (const socket of sockets) {
    socket.emit('labelUpdate', labels);
  }
  res.status(201).json({ success: true, id });
}));

app.get('/api/labels', authenticateToken, asyncHandler(async (req, res) => {
  const labels = await db.getLabels();
  res.json({ success: true, labels });
}));

app.put('/api/labels/:id', authenticateToken, asyncHandler(async (req, res) => {
  const id = parseInt(req.params.id);
  if (isNaN(id)) throw new AppError('Invalid label ID', 400);
  const updated = await db.updateLabel(id, req.user!.id, req.user!.role, req.body);
  if (!updated) throw new AppError('Label not found or access denied', 404);
  const labels = await db.getLabels();
  const sockets = await io.fetchSockets();
  for (const socket of sockets) {
    socket.emit('labelUpdate', labels);
  }
  res.json({ success: true });
}));

app.delete('/api/labels/:id', authenticateToken, asyncHandler(async (req, res) => {
  const id = parseInt(req.params.id);
  if (isNaN(id)) throw new AppError('Invalid label ID', 400);
  const deleted = await db.deleteLabel(id, req.user!.id, req.user!.role);
  if (!deleted) throw new AppError('Label not found or access denied', 404);
  const labels = await db.getLabels();
  const sockets = await io.fetchSockets();
  for (const socket of sockets) {
    socket.emit('labelUpdate', labels);
  }
  res.json({ success: true });
}));

// ====================================================================
// Phase 3: Station Health Check Loop
// ====================================================================
const lastHealthStatus = new Map<number, string>();

async function checkStationHealth() {
  try {
    const now = Date.now();
    for (const station of stations) {
      const stationBearings = Array.from(bearings.values()).filter(b => b.station_id === station.station_id);
      const recentBearings = stationBearings.filter(b => now - b.timestamp < 60000);
      const veryRecentBearings = stationBearings.filter(b => now - b.timestamp < 10000);

      let status: string;
      let latencyMs: number | null = null;
      let bearingRate: number | null = null;
      let avgConfidence: number | null = null;

      if (veryRecentBearings.length > 0) {
        status = 'online';
        bearingRate = veryRecentBearings.length / 10;
        avgConfidence = veryRecentBearings.reduce((sum, b) => sum + b.confidence, 0) / veryRecentBearings.length;
        const latencies = veryRecentBearings.filter(b => b.latency > 0).map(b => b.latency);
        if (latencies.length > 0) latencyMs = latencies.reduce((a, b) => a + b, 0) / latencies.length;
      } else if (recentBearings.length > 0) {
        status = 'degraded';
        avgConfidence = recentBearings.reduce((sum, b) => sum + b.confidence, 0) / recentBearings.length;
      } else {
        status = 'offline';
      }

      const prevStatus = lastHealthStatus.get(station.station_id);
      if (prevStatus !== status) {
        lastHealthStatus.set(station.station_id, status);
        // Emit status change via WebSocket
        const sockets = await io.fetchSockets();
        for (const socket of sockets) {
          socket.emit('stationHealth', {
            station_id: station.station_id,
            station_name: station.name,
            status, latency_ms: latencyMs, bearing_rate: bearingRate, avg_confidence: avgConfidence,
            timestamp: now
          });
        }
      }

      // Log to database (every check)
      db.insertHealthLog(station.station_id, status, latencyMs, bearingRate, avgConfidence).catch(e => {
        console.error('[HEALTH] Failed to log:', e);
      });
    }
  } catch (error) {
    console.error('[HEALTH] Health check error:', error);
  }
}

// ====================================================================
// Phase 4: Alert Checking in Triangulation Loop
// ====================================================================
let cachedAlertRules: any[] = [];
let lastAlertRuleRefresh = 0;
const ALERT_COOLDOWN = new Map<number, number>(); // ruleId -> last trigger timestamp

async function checkAlerts(results: any[], logIdMap: Map<number, number> = new Map()) {
  try {
    const now = Date.now();
    // Refresh rules every 30s
    if (now - lastAlertRuleRefresh > 30000) {
      cachedAlertRules = await db.getAllEnabledAlertRules();
      lastAlertRuleRefresh = now;
    }

    for (const rule of cachedAlertRules) {
      const cooldown = ALERT_COOLDOWN.get(rule.id) || 0;
      if (now - cooldown < 60000) continue; // 1 min cooldown per rule

      const config = JSON.parse(rule.config_json || '{}');

      for (let rIdx = 0; rIdx < results.length; rIdx++) {
        const result = results[rIdx];
        let triggered = false;
        let message = '';

        if (rule.type === 'geofence' && config.lat !== undefined && config.lon !== undefined && config.radius !== undefined) {
          const dist = haversineDistanceMeters(
            config.lat, config.lon,
            result.estimatedLocation.latitude, result.estimatedLocation.longitude
          );
          if (dist <= config.radius) {
            triggered = true;
            message = `Signal detected inside geofence "${rule.name}" at ${(result.frequency / 1e6).toFixed(3)} MHz (${dist.toFixed(0)}m from center)`;
          }
        } else if (rule.type === 'frequency' && config.freqMin !== undefined && config.freqMax !== undefined) {
          if (result.frequency >= config.freqMin && result.frequency <= config.freqMax) {
            triggered = true;
            message = `Frequency ${(result.frequency / 1e6).toFixed(3)} MHz detected in watch range "${rule.name}"`;
          }
        } else if (rule.type === 'confidence') {
          const threshold = config.threshold || 50;
          const direction = config.direction || 'above';
          if ((direction === 'above' && result.confidence >= threshold) ||
              (direction === 'below' && result.confidence <= threshold)) {
            triggered = true;
            message = `Confidence ${result.confidence.toFixed(1)} ${direction} threshold ${threshold} for "${rule.name}"`;
          }
        }

        if (triggered) {
          ALERT_COOLDOWN.set(rule.id, now);
          const logId = logIdMap.get(rIdx);
          const eventId = await db.insertAlertEvent(rule.id, message, JSON.stringify({
            frequency: result.frequency,
            location: result.estimatedLocation,
            confidence: result.confidence,
            timestamp: now
          }), logId);

          // Push to the rule owner via WebSocket
          const sockets = await io.fetchSockets();
          for (const socket of sockets) {
            const user = (socket as any).user;
            if (user && user.id === rule.user_id) {
              socket.emit('alert', {
                id: eventId,
                rule_id: rule.id,
                rule_name: rule.name,
                rule_type: rule.type,
                message,
                timestamp: now
              });
            }
          }
          break; // One trigger per rule per cycle
        }
      }
    }
  } catch (error) {
    console.error('[ALERTS] Error checking alerts:', error);
  }
}

function haversineDistanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Periodic background processing
setInterval(globalTriangulationAndLogging, 2000);
// Periodic filtered broadcast to clients
setInterval(broadcastFilteredBearingUpdate, 2000);
// Station health checks every 30s
setInterval(checkStationHealth, 30000);

// --- NOISE FILTER SETTINGS ---
app.get('/api/settings/noise', authenticateToken, asyncHandler(async (req, res) => {
  const config = await dbSettings.getNoiseFilterConfig(db.getDb());
  res.json(config);
}));

app.put('/api/settings/noise', authenticateToken, asyncHandler(async (req, res) => {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ error: 'Only admins can modify system settings' });
  }

  const newConfig: NoiseFilterConfig = req.body;
  if (typeof newConfig.enabled !== 'boolean' || typeof newConfig.minConfidence !== 'number') {
    return res.status(400).json({ error: 'Invalid configuration object' });
  }

  await dbSettings.updateNoiseFilterConfig(db.getDb(), newConfig);
  noiseFilterConfig = newConfig; // Hot-update the local cache
  
  // Notify all clients of the config change
  io.emit('noiseConfigUpdate', newConfig);

  res.json({ success: true, config: newConfig });
}));

// Error handling middleware (must be last, after all routes)
app.use(errorHandler);

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('\nShutting down server...');
  if (dataSimulator) {
    dataSimulator.stop();
  }
  logFetcher.stop();
  server.close(() => {
    console.log('Server closed');
    process.exit(0);
  });
});

// Start
startServer();

// Helper to group events by frequency and time proximity
function groupEventsByBurst(events: AlignedEvent[], gapThresholdMs: number = 5000): AlignedEvent[] {
  const sorted = [...events].sort((a, b) => {
    if (a.frequency !== b.frequency) return a.frequency - b.frequency;
    return a.referenceTimestamp - b.referenceTimestamp;
  });

  const grouped: AlignedEvent[] = [];
  let currentGroup: AlignedEvent | null = null;
  let lastEventTime = 0;
  let burstStartTime = 0;
  const maxBurstDurationMs = 60000; // Force break after 60 seconds even if continuous

  for (const event of sorted) {
    if (!currentGroup) {
      currentGroup = { ...event, measurements: [...event.measurements] };
      lastEventTime = event.referenceTimestamp;
      burstStartTime = event.referenceTimestamp;
      continue;
    }

    const timeSinceLast = event.referenceTimestamp - lastEventTime;
    const totalBurstDuration = event.referenceTimestamp - burstStartTime;

    if (event.frequency === currentGroup.frequency &&
      timeSinceLast <= gapThresholdMs &&
      totalBurstDuration <= maxBurstDurationMs) {
      currentGroup.measurements.push(...event.measurements);
      lastEventTime = event.referenceTimestamp;
    } else {
      grouped.push(currentGroup);
      currentGroup = { ...event, measurements: [...event.measurements] };
      lastEventTime = event.referenceTimestamp;
      burstStartTime = event.referenceTimestamp;
    }
  }

  if (currentGroup) grouped.push(currentGroup);
  return grouped;
}
