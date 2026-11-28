import * as turf from '@turf/turf';
import { BearingData, Station } from './types';

export class DataSimulator {
  // Multiple transmitters on different frequencies
  // Multiple transmitters on different frequencies
  private transmitters = [
    { latitude: 22.580830, longitude: 75.746410, frequency: 433420000 },
    { latitude: 22.580830, longitude: 75.775590, frequency: 433820000 }
  ];

  private isRunning = false;
  private intervalId: NodeJS.Timeout | null = null;
  private onDataCallback: (bearing: BearingData) => void;

  private stations: Station[] = []; // Store stations internally

  constructor(onDataCallback: (bearing: BearingData) => void) {
    this.onDataCallback = onDataCallback;
  }

  start(stations: Station[]) {
    if (this.isRunning) return;

    this.stations = stations; // Initialize stations
    this.isRunning = true;
    this.intervalId = setInterval(() => {
      this.generateSimulatedData(this.stations);
    }, 2000); // Generate data every 2 seconds
  }

  stop() {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    this.isRunning = false;
  }

  status() {
    return this.isRunning;
  }

  updateStations(stations: Station[]) {
    this.stations = stations;
  }

  generateSimulatedData(stations: Station[]) {
    // Generate bearings for each transmitter from each station
    for (const transmitter of this.transmitters) {
      for (const station of stations) {
        if (!station.active || station.ip_address) continue;

        // Calculate true bearing from station to target
        const stationPoint = turf.point([station.longitude, station.latitude]);
        const targetPoint = turf.point([transmitter.longitude, transmitter.latitude]);
        const trueBearing = turf.bearing(stationPoint, targetPoint);

        // Calculate relative bearing (Radio Bearing)
        // Radio Bearing = True Bearing - Station Heading + Random Noise (centered)
        const heading = station.heading || 0;
        // Generate noise between -2.5 and +2.5 degrees
        const noiseRange = 5.0;
        const bearing_noise = (Math.random() - 0.5) * noiseRange;
        const radioBearing = (trueBearing - heading + bearing_noise + 360) % 360;

        // Calculate distance and path loss
        const distance = turf.distance(stationPoint, targetPoint, { units: 'meters' });
        const freqMHz = transmitter.frequency / 1e6;
        const pathLoss = 20 * Math.log10(distance) + 20 * Math.log10(freqMHz) - 147.55;

        // Simulate transmit power of -60 dBm
        const power = -60 - pathLoss + (Math.random() - 0.5) * 10;

        // Generate DOA array with Gaussian peak at true bearing
        const doaArray = new Array(360).fill(0);
        const sigma = 15; // degrees
        const peak = Math.round(radioBearing);

        for (let i = 0; i < 360; i++) {
          const angleDiff = Math.min(Math.abs(i - peak), Math.abs(i - peak + 360), Math.abs(i - peak - 360));
          doaArray[i] = Math.exp(-(angleDiff * angleDiff) / (2 * sigma * sigma));
        }

        // Normalize DOA array
        const maxDoa = Math.max(...doaArray);
        if (maxDoa > 0) {
          for (let i = 0; i < 360; i++) {
            doaArray[i] = doaArray[i] / maxDoa;
          }
        }

        // Calculate confidence (New scale: <0.5 to 100+)
        // Simple mapping: 10km = ~1.0 (Weak), 2km = ~25.0 (Excellent), 500m = ~100.0 (Ideal)
        // Formula: 100 * exp(-dist / 5000)
        const confidence = 150 * Math.exp(-distance / 5000);

        // Generate fake log line matching User Schema
        const logLine = this.generateFakeLogLine({
          timestamp: Date.now(),
          maxDoaAngle: Math.round(radioBearing),
          confidence: confidence, // 0-1
          power: power,
          frequency: transmitter.frequency, // "Reserved / DSP"
          stationName: station.name,
          callsign: "NOCALL",
          reserved6: "436",
          latitude: station.latitude,
          longitude: station.longitude,
          gpsHeading: station.heading,
          compassHeading: station.heading,
          headingSource: 'GPS',
          rxStatus: ['R', 'R', 'R', 'R'],
          doaArray: doaArray
        });

        // The simulator also pushes parsed objects directly to callback?
        // Wait, current server calls parser usually. Or does simulator bypass parser?
        // server.ts: simulator.start(stations) -> onDataCallback
        // onDataCallback -> io.emit('bearing_update') and triangulationEngine.addBearing
        // So simulator generates `BearingData` objects directly. The `logLine` string is just internal helper?
        // Ah, simulator usually simulates "Data Ingestion" event too?
        // For now, let's update the Object creation to match what Parser would define.

        const bearing: BearingData = {
          timestamp: Date.now(),
          station_id: station.station_id,
          latitude: station.latitude,
          longitude: station.longitude,
          radioBearing: radioBearing,
          confidence: confidence, // New 0-100+ scale
          power: power,
          frequency: transmitter.frequency,
          doaArray: doaArray,
          latency: 0,
          antenna_type: station.antenna_type,
          heading: station.heading,
          integration_time: 0,
          callsign: "NOCALL",
          rx_status: ['R', 'R', 'R', 'R']
        };

        bearing.raw_line = logLine;

        this.onDataCallback(bearing);
      }
    }
  }

  private generateFakeLogLine(data: {
    timestamp: number;
    maxDoaAngle: number;
    confidence: number;
    power: number;
    frequency: number;
    stationName: string;
    reserved6: string;
    callsign: string;
    latitude: number;
    longitude: number;
    gpsHeading: number;
    compassHeading: number;
    headingSource: string;
    rxStatus: string[];
    doaArray: number[];
  }): string {
    // 0: Timestamp (ms)
    // 1: Max DOA Angle (degrees)
    // 2: Confidence value
    // 3: RSSI power (dB)
    // 4: Reserved / DSP metric
    // 5: Reserved / station identifier
    // 6: Reserved
    // 7: Reserved
    // 8: Latitude
    // 9: Longitude
    // 10: GPS heading
    // 11: Compass heading
    // 12: Heading source
    // 13-16: R R R R
    // 17-376: floats

    const fields = [];

    fields.push(data.timestamp.toString());
    fields.push(data.maxDoaAngle.toFixed(1));
    fields.push(data.confidence.toFixed(10));
    fields.push(data.power.toFixed(4));
    fields.push(data.frequency.toString());
    fields.push(data.stationName);
    fields.push(data.reserved6);
    fields.push(data.callsign);
    fields.push(data.latitude.toString());
    fields.push(data.longitude.toString());
    fields.push(data.gpsHeading.toString());
    fields.push(data.compassHeading.toString());
    fields.push(data.headingSource);
    fields.push(...data.rxStatus);

    for (const val of data.doaArray) {
      fields.push(val.toFixed(2));
    }

    return fields.join(',');
  }
}
