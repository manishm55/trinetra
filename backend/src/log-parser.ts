import { BearingData, Station } from './types';

export class LogParser {
  private stationNameToId: Map<string, number> = new Map();
  private stationMap: Map<string, Station> = new Map();
  private stations: Station[] = [];

  constructor(stations: Station[]) {
    this.updateStations(stations);
  }

  updateStations(stations: Station[]) {
    this.stations = stations;
    this.stationNameToId = new Map(stations.map(s => [s.name.toLowerCase(), s.station_id]));
    this.stationMap = new Map(stations.map(s => [s.name.toLowerCase(), s]));
  }

  parseLogLine(stationNameInput: string | null, logLine: string): BearingData | null {
    // New Format Only
    try {
      const fields = logLine.split(',');

      // Schema based on User Request:
      // 0: Timestamp (ms)
      // 1: Max DOA Angle (degrees)
      // 2: Confidence value (0.0 - 1.0 likely)
      // 3: RSSI power (dB)
      // 4: Reserved / DSP metric (freq Hz in example: 93500000)
      // 5: Reserved / station identifier (Station Name e.g. UCA)
      // 6: Reserved (e.g. 436)
      // 7: Reserved (e.g. NOCALL)
      // 8: Latitude
      // 9: Longitude
      // 10: GPS Heading
      // 11: Compass Heading
      // 12: Heading Source
      // 13-16: Rx status (R, R, R, R)
      // 17+: Azimuth Power Array

      if (fields.length < 18) {
        console.error(`Invalid new log line: expected at least 18 fields, got ${fields.length}`);
        return null;
      }

      const rawTimestamp = parseFloat(fields[0]);
      if (isNaN(rawTimestamp)) {
        return null;
      }
      
      // Heuristic: If timestamp is < 10^11, it's likely seconds. Convert to ms.
      // 10^11 is in the year 5138 if ms, or year 1973 if s.
      const timestamp = rawTimestamp < 100000000000 ? Math.round(rawTimestamp * 1000) : Math.round(rawTimestamp);

      const rawRadioBearing = parseFloat(fields[1]); // Max DOA Angle (degrees)
      const radioBearing = isFinite(rawRadioBearing) ? ((rawRadioBearing % 360) + 360) % 360 : 0;
      const confidenceRaw = parseFloat(fields[2]); // 0.0-1.0
      const confidence = isFinite(confidenceRaw) ? Math.max(0, confidenceRaw) : 0.1;

      const rawPower = parseFloat(fields[3]);
      const power = isFinite(rawPower) ? rawPower : -100;

      const rawFreq = parseInt(fields[4]); // "Reserved" but contains freq in Hz
      const frequency = isFinite(rawFreq) ? rawFreq : 0;

      const logStationName = fields[5]?.trim(); // Station Name
      const antennaTypeRaw = fields[6]?.trim();

      const rawLat = parseFloat(fields[8]);
      const rawLon = parseFloat(fields[9]);
      const latitude = isFinite(rawLat) ? rawLat : 0;
      const longitude = isFinite(rawLon) ? rawLon : 0;

      const gpsHeading = parseFloat(fields[10]);
      const compassHeading = parseFloat(fields[11]);
      const headingSource = fields[12];
      let heading = 0;
      if (headingSource === 'Compass' && isFinite(compassHeading)) {
        heading = compassHeading;
      } else if (isFinite(gpsHeading)) {
        heading = gpsHeading;
      } else if (isFinite(compassHeading)) {
        heading = compassHeading;
      }

      const integration_time = parseInt(fields[13]) || 0;
      const latency = parseInt(fields[14]) || 0;
      const callsign = fields[7]?.trim() || 'NOCALL';

      const rxStatus: string[] = [];
      for (let i = 13; i <= 16; i++) {
        const val = fields[i]?.trim();
        if (val) rxStatus.push(val);
      }

      // Parse DOA Array
      const rawDoaArray: number[] = [];
      // Starts at index 17
      for (let i = 17; i < fields.length; i++) {
        const val = parseFloat(fields[i]);
        if (!isNaN(val)) rawDoaArray.push(val);
      }

      if (rawDoaArray.length === 0 && fields.length > 20) {
        console.warn(`[LogParser] DOA Array empty despite long line. Fields[17]='${fields[17]}', Raw='${logLine.substring(0, 50)}...'`);
      }

      // Handle DOA Array
      let doaArray = rawDoaArray;
      if (doaArray.length === 720) {
        const downsampled = [];
        for (let i = 0; i < 360; i++) {
          downsampled.push(doaArray[i * 2]);
        }
        doaArray = downsampled;
      }

      // Normalize DOA Array to 0.0-1.0 range
      const maxVal = Math.max(...doaArray, 0.000001); // Avoid division by zero
      doaArray = doaArray.map(v => v / maxVal);

      // Station ID lookup
      // Prioritize the input station name (from config/API) over the log's internal name
      let stationNameForLookup = (stationNameInput || logStationName)?.toLowerCase();

      let stationId: number | undefined;
      let finalStationName: string | undefined = logStationName;
      let antennaType: 'UCA' | 'ULA' | 'Custom' = 'UCA';

      const configStation = stationNameForLookup ? this.stationMap.get(stationNameForLookup) : undefined;

      if (configStation) {
        stationId = configStation.station_id;
        finalStationName = configStation.name;
        antennaType = configStation.antenna_type;

        // Optional: Warn if log name mismatches but we are proceeding
        if (logStationName && logStationName.toLowerCase() !== configStation.name.toLowerCase()) {
          // console.warn(`Note: Log station name '${logStationName}' mismatches config name '${configStation.name}'. Using config.`);
        }
      } else {
        // Try the log name as fallback if input was null or invalid
        if (logStationName && (!stationNameForLookup || logStationName.toLowerCase() !== stationNameForLookup)) {
          const fallbackStation = this.stationMap.get(logStationName.toLowerCase());
          if (fallbackStation) {
            stationId = fallbackStation.station_id;
            finalStationName = fallbackStation.name;
            antennaType = fallbackStation.antenna_type;
          }
        }

        if (!stationId) {
          console.warn(`[LogParser] Unknown station: Input='${stationNameInput}', LogNameField='${logStationName}'. Check if station name matches config.`);
          return null;
        }
      }

      return {
        timestamp,
        station_id: stationId!,
        latitude,
        longitude,
        radioBearing, // Already in degrees
        confidence,
        power,
        frequency,
        doaArray,
        latency,
        antenna_type: antennaType,
        heading,
        integration_time,
        callsign,
        station_name: finalStationName,
        rx_status: rxStatus,
        raw_line: logLine
      };

    } catch (error) {
      console.error('Error parsing log line:', error);
      return null;
    }
  }
}
