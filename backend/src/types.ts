export interface Station {
  station_id: number;
  name: string;  // Matches log field 8
  apikey: string;
  apikey_created_at?: number;
  apikey_last_used_at?: number;
  apikey_disabled?: boolean;
  latitude: number;
  longitude: number;
  freq: number;  // Default frequency in Hz; overridden by log field 5
  antenna_type: 'UCA' | 'ULA' | 'Custom';  // From log field 6
  active: boolean;
  group_id: number;
  heading: number;  // From log fields 11/12, using field 13 to select
  calibration_offset_deg?: number;
  weight?: number;
  noise_floor?: number;
  beamwidth?: number;
  ip_address?: string; // For real-time polling
  ssh_username?: string;
  ssh_password?: string;
  ssh_key?: string;
}

export interface User {
  id: number;
  username: string;
  password_hash: string;
  email: string;
  role: 'admin' | 'user';
  created_at: number;
  must_change_password?: number;
  is_deleted?: number;
}

export interface BearingData {
  id?: number;
  timestamp: number;  // From log field 1 (ms epoch)
  station_id: number;  // Mapped from log field 8 name
  latitude: number;   // From log field 9
  longitude: number;  // From log field 10
  radioBearing: number;  // From log field 2 (compass 0-360)
  confidence: number;    // Log field 3 / 10 (scale 0-99 to 0-10)
  power: number;         // -Log field 4 (convert to dBm-like, assuming 0 dB max → higher negative for weaker)
  frequency: number;     // From log field 5 (Hz)
  doaArray: number[];    // 360 values, rotated to compass convention (0° North)
  latency: number;       // From log field 7 (ms) (Old) or derived (New)
  antenna_type: 'UCA' | 'ULA' | 'Custom';  // From log field 6
  heading: number;       // Combined from fields 11-13
  calibration_offset_deg?: number;

  // New CSV Fields
  integration_time?: number;
  callsign?: string;
  station_name?: string;
  rx_status?: string[];
  raw_line?: string;
  receivedAt?: number; // Server reception time (for pruning only)
  is_noise?: boolean;  // Mark as noise for filtering
}

export interface TriangulationResult {
  estimatedLocation: { latitude: number; longitude: number };
  confidence: number;  // 0-10, based on GDOP and weights
  stationsUsed: number[];
  heatmapTiles: Array<{ latitude: number; longitude: number; power: number }>;  // 250x250 grid points
  frequency: number;  // Frequency of this transmitter
  errorRadius?: number;
  ellipseOrientation?: number;
  bearingMeasurements?: BearingData[];
  label?: string;
  areaSqMeters?: number;
  enclosingRadiusMeters?: number;
  eventTimestamp?: number;
  userId?: number;
  remark?: string;
  qualityMetrics?: {
    gdop: number;           // Geometric Dilution of Precision (lower = better geometry, <2 excellent, >6 poor)
    crossAngle: number;     // Minimum angular separation between any two LOBs (degrees)
    residualError: number;  // Average angular error between measured and expected bearings (degrees)
  };
}

export interface Transmitter {
  id: string;  // Unique identifier (frequency-based)
  frequency: number;
  location: { latitude: number; longitude: number };
  confidence: number;
  lastSeen: number;
  stationsUsed: number[];
}

export interface LogIngestRequest {
  stationName: string;
  logLine: string;
  apikey?: string;
}

export interface BearingUpdate {
  bearings: BearingData[];
  results: TriangulationResult[];  // Multiple results for different frequencies
}

export interface LoginRequest {
  username: string;
  password: string;
}

export interface LoginResponse {
  token: string;
  user: {
    id: number;
    username: string;
    email: string;
    role: 'admin' | 'user';
  };
}

export interface RegisterRequest {
  username: string;
  password: string;
  email: string;
  role?: 'admin' | 'user';
}

// ============================================================================
// Batch Analysis Types
// ============================================================================

export interface BatchStationMetadata {
  filename: string;
  stationName: string;
  latitude?: number;
  longitude?: number;
  heading?: number;
}

export interface BatchAnalysisConfig {
  timeToleranceMs: number;
  freqToleranceHz: number;
  minConfidence: number;
  minStations: number;
  method: 'geometric' | 'least-squares' | 'both';
  averageBearings: boolean;
  averageWindowMs?: number;
  noArchive?: boolean;
  minCrossAngle?: number;
  syncWindowMs?: number;
}

export interface BatchUploadResponse {
  uploadId: string;
  files: Array<{
    filename: string;
    rows: number;
    valid: boolean;
    error?: string;
    // Auto-extracted metadata
    extractedMetadata?: {
      stationName?: string;
      latitude?: number;
      longitude?: number;
      heading?: number;
    }
  }>;
  status: 'uploaded' | 'error';
}

export interface BatchHistoryItem {
  analysisId: string;
  timestamp: number;
  fileCount: number;
  resultCount: number;
  status: 'complete' | 'processing' | 'error';
}

export interface BatchAnalysisRequest {
  uploadId: string;
  config: BatchAnalysisConfig;
  stationMetadata: BatchStationMetadata[];
}

export interface BatchLocalizationResultAPI {
  eventTimestamp: number;
  frequency: number;
  estimatedLocation: { latitude: number; longitude: number };
  confidence: number;
  errorRadius: number;
  stationsUsed: number[];
  method: string;
  areaSqMeters?: number;
  enclosingRadiusMeters?: number;
  qualityMetrics: {
    gdop: number;
    residualError: number;
    crossAngle: number;
  };
  bearingLines: Array<{
    stationId: number;
    stationLat: number;
    stationLon: number;
    bearing: number;
  }>;
  measurements: BearingData[];
  individualFixes: Array<{
    timestamp: number;
    latitude: number;
    longitude: number;
    confidence: number;
    stations: string[];
    qualityMetrics?: {
      gdop: number;
      residualError: number;
      crossAngle: number;
    };
  }>;
  stationNames: string[];
}

export interface BatchAnalysisResponse {
  analysisId: string;
  status: 'complete' | 'processing' | 'error';
  results: BatchLocalizationResultAPI[];
  stats: {
    totalMeasurements: number;
    validMeasurements: number;
    alignedEvents: number;
    uniqueFrequencies: number;
    uniqueStations: number;
    timeRange: { start: number; end: number };
  };
  errors: string[];
}

export interface NoiseFilterConfig {
  enabled: boolean;
  
  useMinConfidence?: boolean;
  minConfidence: number;        // Absolute confidence value
  
  useMinPower?: boolean;
  minPower: number;             // Absolute min power in dB (e.g., -130 to 0)
  
  useMinDoaStd?: boolean;
  minDoaStd: number;            // 0-1.0 (Standard Deviation of DOA array)
  
  useMaxDoaPeaks?: boolean;
  maxDoaPeaks: number;          // Multipath rejection (1-5 sharp peaks)
  
  useMinSpectralPurity?: boolean;
  minSpectralPurity: number;    // Peak-to-Average ratio (Peak Factor) (1-50+)

  useMinPeakPurity?: boolean;
  minPeakPurity: number;        // Ratio of max peak to second lobe (1-10+)

  useMaxBeamWidth?: boolean;
  maxBeamWidth: number;         // Bin count within 50% of peak (1-360)
  
  excludeFromTriangulation: boolean;
  useEqualWeighting?: boolean;
}

// ============================================================================
// Self-Localization Types
// ============================================================================

export interface SelfLocPreset {
  id?: number;
  name: string;
  latitude: number;
  longitude: number;
  frequency: number;
  created_at: number;
}

export interface SelfLocSession {
  id: number;
  station_id: number;
  start_time: number;
  end_time?: number;
  name?: string;
  measurement_count?: number;
}

export interface SelfLocMeasurement {
  id?: number;
  session_id: number;
  timestamp: number;
  bearing: number;
  confidence?: number;
  power?: number;
  frequency?: number;
  ref_lat: number;
  ref_lon: number;
  ref_name?: string;
  is_selected?: boolean;
}

export interface SelfLocLog {
  id?: number;
  session_id: number;
  timestamp: number;
  latitude: number;
  longitude: number;
  confidence?: number;
  error_radius?: number;
  remark?: string;
  participating_refs?: string; // JSON string of used preset names/ids
  gdop?: number;
  cross_angle?: number;
  residual_error?: number;
  true_latitude?: number;
  true_longitude?: number;
}
