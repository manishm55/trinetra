export interface Station {
  station_id: number;
  name: string;
  apikey: string;
  latitude: number;
  longitude: number;
  freq: number;
  antenna_type: 'UCA' | 'ULA' | 'Custom';
  active: boolean;
  group_id: number;
  heading: number;
  user_id?: number;
  user_ids?: number[];
  calibration_offset_deg?: number;
  weight?: number;
  noise_floor?: number;
  beamwidth?: number;
  ip_address?: string;
  ssh_username?: string;
  ssh_password?: string;
  ssh_key?: string;
}

export interface User {
  id: number;
  username: string;
  email: string;
  role: 'admin' | 'user';
}

export interface BearingData {
  timestamp: number;
  station_id: number;
  latitude: number;
  longitude: number;
  radioBearing: number;
  confidence: number;
  power: number;
  frequency: number;
  doaArray: number[];
  latency: number;
  antenna_type: 'UCA' | 'ULA' | 'Custom';
  heading: number;
  receivedAt?: number;

  // Metadata for station synthesis (playback/offline)
  station_name?: string;
  stationName?: string;
  antennaType?: 'UCA' | 'ULA' | 'Custom';
  calibration_offset_deg?: number;

  // New CSV Fields
  integration_time?: number;
  callsign?: string;
  rx_status?: string[];
  raw_line?: string;
  is_noise?: boolean;
}

export interface TriangulationResult {
  id?: string;
  estimatedLocation: { latitude: number; longitude: number };
  confidence: number;
  stationsUsed: number[];
  heatmapTiles: Array<{ latitude: number; longitude: number; power: number }>;
  frequency: number;
  errorRadius?: number;
  ellipseOrientation?: number;
  bearingMeasurements?: BearingData[];
  bearings?: BearingData[];
  label?: string;
  areaSqMeters?: number;
  enclosingRadiusMeters?: number;
  individualFixes?: Array<{ latitude: number; longitude: number; confidence: number; timestamp: number; stations?: (number | string)[]; qualityMetrics?: { gdop: number; crossAngle: number; residualError: number; }; }>;
  bearingLines?: Array<{ stationId: number; stationLat: number; stationLon: number; bearing: number; }>;
  eventTimestamp?: number;
  qualityMetrics?: {
    gdop: number;           // Geometric Dilution of Precision (lower = better, <2 excellent, >6 poor)
    crossAngle: number;     // Minimum angular separation between LOBs (degrees)
    residualError: number;  // Average bearing residual error (degrees)
  };
}

export interface Transmitter {
  id: string;
  frequency: number;
  location: { latitude: number; longitude: number };
  confidence: number;
  lastSeen: number;
  stationsUsed: number[];
}

export interface BearingUpdate {
  bearings: BearingData[];
  results: TriangulationResult[];
}

// Batch Analysis Types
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
}
export interface BatchLocalizationResultAPI {
  eventTimestamp: number;
  frequency: number;
  estimatedLocation: { latitude: number; longitude: number };
  confidence: number;
  errorRadius: number;
  enclosingRadiusMeters?: number;
  stationsUsed: number[];
  method: string;
  areaSqMeters?: number;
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
  maxDoaPeaks: number;          // Multipath rejection (1-5)
  
  useMinSpectralPurity?: boolean;
  minSpectralPurity: number;    // Peak-to-Average ratio (1-50+)

  useMinPeakPurity?: boolean;
  minPeakPurity: number;

  useMaxBeamWidth?: boolean;
  maxBeamWidth: number;
  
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
  session_name?: string;
  station_name?: string;
  true_latitude?: number;
  true_longitude?: number;
  approx_bearing_error?: number;
}
