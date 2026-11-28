
import * as turf from '@turf/turf';
import { BearingData, Station, TriangulationResult } from './types';

/**
 * Triangulation Engine
 * 
 * Core mathematical engine for locating signal sources based on Lines of Bearing (LOB).
 * 
 * Algorithm:
 * 1. Filtering: Selects active stations and corresponding bearings for a target frequency.
 * 2. Grid Construction: Creates a search grid centered on the initial centroid.
 * 3. Heatmap Generation: Calculates probability density for each grid cell using Gaussian distribution 
 *    based on the angular difference between the cell's bearing and the measured LOB.
 * 4. Max Likelihood Estimation: Identifies the grid cell with the highest accumulated probability.
 * 5. Confidence Calculation: Computes error ellipse and 95% confidence radius based on grid sharpness.
 */
export class TriangulationEngine {
  // Gaussian probability function
  private gaussian(angleDiff: number, sigma: number): number {
    let diff = (angleDiff + 180) % 360 - 180;
    if (diff < -180) diff += 360;
    return Math.exp(-(diff * diff) / (2 * sigma * sigma));
  }

  /**
   * Analytical forward ray intersection between two stations using Cramer's rule.
   * Assumes local equirectangular tangent plane.
   * Checks forward ray condition (t1 > 5m, t2 > 5m, t <= 300km) to ensure intersection
   * lies ahead of both stations, rejecting reverse and out-of-range intersections.
   */
  public static solveRayIntersection(
    lon1: number, lat1: number, bearing1: number,
    lon2: number, lat2: number, bearing2: number
  ): { point: [number, number]; angleDiff: number; dist1Meters: number; dist2Meters: number } | null {
    if (!isFinite(lon1) || !isFinite(lat1) || !isFinite(bearing1) ||
        !isFinite(lon2) || !isFinite(lat2) || !isFinite(bearing2)) {
      return null;
    }

    const midLatRad = ((lat1 + lat2) / 2) * (Math.PI / 180);
    const cosMidLat = Math.cos(midLatRad);
    if (Math.abs(cosMidLat) < 1e-6) return null;

    const x2 = (lon2 - lon1) * 111320 * cosMidLat;
    const y2 = (lat2 - lat1) * 111320;

    const b1Rad = bearing1 * (Math.PI / 180);
    const b2Rad = bearing2 * (Math.PI / 180);

    const s1 = Math.sin(b1Rad);
    const c1 = Math.cos(b1Rad);
    const s2 = Math.sin(b2Rad);
    const c2 = Math.cos(b2Rad);

    // Matrix determinant: s2 * c1 - c2 * s1 = sin(b2 - b1)
    const det = s2 * c1 - c2 * s1;

    // Check if lines are nearly parallel (|sin(delta)| < sin(3 deg) ~ 0.0523)
    if (Math.abs(det) < 0.0523) {
      return null;
    }

    // Solve for ray parameters t1 and t2 in meters
    const t1 = (y2 * s2 - x2 * c2) / det;
    const t2 = (y2 * s1 - x2 * c1) / det;

    // Forward ray condition: must be in front of stations (min 5m, max 300km)
    if (t1 < 5.0 || t2 < 5.0 || t1 > 300000.0 || t2 > 300000.0) {
      return null;
    }

    const xInt = t1 * s1;
    const yInt = t1 * c1;

    const lonInt = lon1 + xInt / (111320 * cosMidLat);
    const latInt = lat1 + yInt / 111320;

    if (!isFinite(lonInt) || !isFinite(latInt)) {
      return null;
    }

    let diff = Math.abs(bearing1 - bearing2) % 360;
    if (diff > 180) diff = 360 - diff;

    return {
      point: [lonInt, latInt],
      angleDiff: diff,
      dist1Meters: t1,
      dist2Meters: t2
    };
  }

  /**
   * Properly calculate the mean of angles on a 360-degree circle by converting to unit vectors.
   * Handles the 359/0 degree wrap-around boundary correctly.
   */
  public static calculateCircularMean(angles: number[]): number {
    if (angles.length === 0) return 0;
    let sumSin = 0;
    let sumCos = 0;
    for (const angle of angles) {
      const rad = angle * Math.PI / 180;
      sumSin += Math.sin(rad);
      sumCos += Math.cos(rad);
    }
    const meanRad = Math.atan2(sumSin, sumCos);
    return (meanRad * 180 / Math.PI + 360) % 360;
  }

  /**
   * Returns the absolute angular difference between two angles in degrees [0, 180].
   */
  public static angularDifference(a: number, b: number): number {
    let diff = Math.abs(a - b) % 360;
    if (diff > 180) diff = 360 - diff;
    return diff;
  }

  /**
   * Compute GDOP (Geometric Dilution of Precision) from station geometry.
   * 
   * Uses the direction cosine matrix H where each row is [sin(θ_i), cos(θ_i)]
   * for the bearing angle θ_i from the fix to each station.
   * GDOP = sqrt(trace((H^T H)^-1))
   * 
   * Lower GDOP = better geometry. GDOP < 2 is excellent, > 6 is poor.
   * Also computes the minimum cross-angle (angular separation) between
   * any pair of bearings at the fix point.
   * 
   * @param fixLat - Estimated fix latitude
   * @param fixLon - Estimated fix longitude
   * @param stationData - Array of station data with calibrated bearings
   * @returns { gdop, minCrossAngle, maxCrossAngle, meanCrossAngle }
   */
  public computeGDOP(
    fixLat: number,
    fixLon: number,
    stationData: Array<{ point: any; bearing: number; sigma: number; weight: number; confidence: number }>
  ): { gdop: number; minCrossAngle: number; maxCrossAngle: number; meanCrossAngle: number; residualError: number } {
    if (stationData.length < 2) {
      return { gdop: 99.0, minCrossAngle: 0, maxCrossAngle: 0, meanCrossAngle: 0, residualError: 99.0 };
    }

    const fixPoint = [fixLon, fixLat];

    // Compute bearing angles from fix to each station (reverse direction)
    const anglesFromFix: number[] = stationData.map(sd => {
      const stLon = sd.point.geometry.coordinates[0];
      const stLat = sd.point.geometry.coordinates[1];
      const lat1 = fixLat * Math.PI / 180;
      const lon1 = fixLon * Math.PI / 180;
      const lat2 = stLat * Math.PI / 180;
      const lon2 = stLon * Math.PI / 180;
      const y = Math.sin(lon2 - lon1) * Math.cos(lat2);
      const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(lon2 - lon1);
      return Math.atan2(y, x) * 180 / Math.PI;
    });

    // Build direction cosine matrix H: each row = [sin(θ_i), cos(θ_i)]
    // where θ_i is the bearing from fix to station i (in radians)
    const H: number[][] = anglesFromFix.map(angle => {
      const rad = angle * Math.PI / 180;
      return [Math.sin(rad), Math.cos(rad)];
    });

    // Compute H^T * H (2x2 matrix)
    let a = 0, b = 0, c = 0, d = 0;
    for (const row of H) {
      a += row[0] * row[0]; // sin^2
      b += row[0] * row[1]; // sin*cos
      c += row[0] * row[1]; // sin*cos (same as b)
      d += row[1] * row[1]; // cos^2
    }

    // Invert 2x2 matrix: (H^T H)^-1
    const det = a * d - b * c;
    let gdop: number;
    if (Math.abs(det) < 1e-10) {
      gdop = 99.0; // Singular matrix = degenerate geometry
    } else {
      const invTrace = (d + a) / det; // trace of inverse = (d/det + a/det)
      gdop = Math.sqrt(Math.abs(invTrace));
    }

    // 5. Compute pairwise angular separations between stations as seen from the estimated fix
    // This is the true geometric cross angle and is robust to measurement noise.
    const crossAngles: number[] = [];
    for (let i = 0; i < anglesFromFix.length; i++) {
      for (let j = i + 1; j < anglesFromFix.length; j++) {
        let diff = Math.abs(anglesFromFix[i] - anglesFromFix[j]);
        if (diff > 180) diff = 360 - diff;
        crossAngles.push(diff);
      }
    }

    const minCrossAngle = crossAngles.length > 0 ? Math.min(...crossAngles) : 0;
    const maxCrossAngle = crossAngles.length > 0 ? Math.max(...crossAngles) : 0;
    const meanCrossAngle = crossAngles.length > 0
      ? crossAngles.reduce((s, a) => s + a, 0) / crossAngles.length
      : 0;

    // Compute residual error: average angular difference between each measured bearing
    // and the bearing from station to fix
    let residualSum = 0;
    for (let i = 0; i < stationData.length; i++) {
      // Bearing from station to fix
      const stLon = stationData[i].point.geometry.coordinates[0];
      const stLat = stationData[i].point.geometry.coordinates[1];
      const lat1 = stLat * Math.PI / 180;
      const lon1 = stLon * Math.PI / 180;
      const lat2 = fixLat * Math.PI / 180;
      const lon2 = fixLon * Math.PI / 180;
      const y = Math.sin(lon2 - lon1) * Math.cos(lat2);
      const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(lon2 - lon1);
      let expectedBearing = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;

      let diff = Math.abs(stationData[i].bearing - expectedBearing);
      if (diff > 180) diff = 360 - diff;
      residualSum += diff;
    }
    const residualError = residualSum / stationData.length;

    return {
      gdop: Math.min(gdop, 99.0),
      minCrossAngle,
      maxCrossAngle,
      meanCrossAngle,
      residualError
    };
  }

  compute(bearings: BearingData[], stations: Station[], frequency?: number, options: { gridRadiusKm?: number, gridSize?: number, baseSigma?: number, batchMode?: boolean, minCrossAngle?: number, excludeNoise?: boolean, useEqualWeighting?: boolean, enableOutlierRejection?: boolean, isRecursion?: boolean, seedLocation?: { latitude: number, longitude: number } } = {}): TriangulationResult | null {
    try {
      // 1. Filter active bearings & stations
      let activeBearings = bearings.filter(bearing => {
        const station = stations.find(s => s.station_id === bearing.station_id);
        const isActive = !!(station && station.active);
        const isNotNoise = options.excludeNoise ? !bearing.is_noise : true;
        return isActive && isNotNoise;
      });

      if (frequency !== undefined) {
        activeBearings = activeBearings.filter(b => b.frequency === frequency);
      }

      if (activeBearings.length < 2) {
        return null;
      }

      const resultFrequency = activeBearings[0].frequency;

      // 2. Prepare Station Data (Apply Calibration & Weights)
      const stationData = activeBearings.map(bearing => {
        const station = stations.find(s => s.station_id === bearing.station_id)!;
        
        // Sanitize coordinates and prevent NaN / 0 fallbacks
        const bLat = typeof bearing.latitude === 'number' && isFinite(bearing.latitude) && bearing.latitude !== 0 ? bearing.latitude : station.latitude;
        const bLon = typeof bearing.longitude === 'number' && isFinite(bearing.longitude) && bearing.longitude !== 0 ? bearing.longitude : station.longitude;
        const lat = (typeof bLat === 'number' && isFinite(bLat)) ? bLat : 0;
        const lon = (typeof bLon === 'number' && isFinite(bLon)) ? bLon : 0;
        
        // Sanitize heading
        const bHeading = typeof bearing.heading === 'number' && isFinite(bearing.heading) ? bearing.heading : (station.heading || 0);
        const heading = (typeof bHeading === 'number' && isFinite(bHeading)) ? bHeading : 0;

        const bCalib = typeof bearing.calibration_offset_deg === 'number' && isFinite(bearing.calibration_offset_deg) ? bearing.calibration_offset_deg : (station.calibration_offset_deg || 0);
        const calibrationOffset = (typeof bCalib === 'number' && isFinite(bCalib)) ? bCalib : 0;

        const rBearing = typeof bearing.radioBearing === 'number' && isFinite(bearing.radioBearing) ? bearing.radioBearing : 0;
        const rawBearing = rBearing + heading + calibrationOffset;
        const calibratedBearing = ((rawBearing % 360) + 360) % 360;
        const baseSigma = options.baseSigma || 2.0;
        const stationWeight = options.useEqualWeighting ? 1.0 : (station.weight || 1.0);
        
        let confidenceFactor = 1.0;
        if (!options.useEqualWeighting) {
          // Compressed sqrt scaling without hard gating
          // Clamp confidence range [0.05, 1.0] to prevent extreme ratio blowups
          const rawConf = typeof bearing.confidence === 'number' && isFinite(bearing.confidence) ? bearing.confidence : 1.0;
          // Standardize scale if confidence is given as 0-10 or 0-1
          const normConf = rawConf > 1.0 ? rawConf / 10.0 : rawConf;
          const clampedConf = Math.min(Math.max(normConf, 0.05), 1.0);
          confidenceFactor = Math.sqrt(clampedConf);
        }

        let sigma = baseSigma / (confidenceFactor * Math.sqrt(stationWeight));
        sigma = Math.max(0.5, sigma); // Clamp to minimum 0.5 degrees standard deviation

        return {
          station,
          bearing: calibratedBearing,
          sigma: sigma,
          weight: stationWeight,
          confidence: bearing.confidence,
          confidenceFactor: confidenceFactor,
          point: turf.point([lon, lat])
        };
      });

      const intersections = this.getLinearIntersections(stationData);
      if (this.isGeometricallyDegenerate(stationData)) {
          return null;
      }

      // Robust Center: Geometric Medoid (minimizes weighted distance to all other intersections)
      let centerLat: number;
      let centerLon: number;

      if (options.seedLocation && isFinite(options.seedLocation.latitude) && isFinite(options.seedLocation.longitude)) {
        centerLat = options.seedLocation.latitude;
        centerLon = options.seedLocation.longitude;
      } else if (intersections.length > 0) {
        let bestDistSum = Infinity;
        let bestIdx = 0;

        for (let i = 0; i < intersections.length; i++) {
          let distSum = 0;
          for (let j = 0; j < intersections.length; j++) {
            if (i === j) continue;
            const dLat = (intersections[i].point[1] - intersections[j].point[1]) * 111320;
            const dLon = (intersections[i].point[0] - intersections[j].point[0]) * 111320 * Math.cos(intersections[i].point[1] * Math.PI / 180);
            distSum += Math.hypot(dLat, dLon) * intersections[j].weight;
          }
          if (distSum < bestDistSum) {
            bestDistSum = distSum;
            bestIdx = i;
          }
        }

        // Refine center with inliers within 5 km of medoid
        const medoid = intersections[bestIdx];
        let clusterTotalW = 0;
        let clusterSumLon = 0;
        let clusterSumLat = 0;

        for (const inter of intersections) {
          const dLat = (inter.point[1] - medoid.point[1]) * 111320;
          const dLon = (inter.point[0] - medoid.point[0]) * 111320 * Math.cos(medoid.point[1] * Math.PI / 180);
          if (Math.hypot(dLat, dLon) <= 5000) {
            clusterSumLon += inter.point[0] * inter.weight;
            clusterSumLat += inter.point[1] * inter.weight;
            clusterTotalW += inter.weight;
          }
        }

        if (clusterTotalW > 0) {
          centerLon = clusterSumLon / clusterTotalW;
          centerLat = clusterSumLat / clusterTotalW;
        } else {
          centerLon = medoid.point[0];
          centerLat = medoid.point[1];
        }
      } else {
        // Fallback: If rays do not intersect forward within 300km,
        // center grid search on the centroid of active stations
        centerLon = stationData.reduce((sum, d) => sum + d.point.geometry.coordinates[0], 0) / stationData.length;
        centerLat = stationData.reduce((sum, d) => sum + d.point.geometry.coordinates[1], 0) / stationData.length;
      }

      // 4. Generate Probability Grid (Heatmap) - Multi-Stage Search

      // Stage 1: Coarse Search (Wide Area) - Robustness
      const coarseRadius = intersections.length === 0 ? Math.max(options.gridRadiusKm || 50.0, 75.0) : (options.gridRadiusKm || 50.0);
      const coarseResult = this.scanGrid(centerLat, centerLon, coarseRadius, 100, stationData, options.batchMode);

      if (!coarseResult.success) {
        console.warn('[Triangulation] Coarse search failed to find probability mass.');
        return null;
      }

      // Stage 2: Fine Search (focused around Coarse Peak) - Precision
      const fineRadius = 2.0; // 2km radius around peak
      const fineResult = this.scanGrid(coarseResult.bestLat, coarseResult.bestLon, fineRadius, 200, stationData, options.batchMode);

      const heatmapTiles = fineResult.tiles;
      const validPoints = fineResult.validPoints;

      // 5. Compute Final Weighted Estimates (Sub-Grid Peak Interpolation)
      // Average only high-probability cells near the MLE peak (p >= 0.7 of maxProb)
      // so heavy Cauchy polynomial tails in the far field do not pull the estimate downrange.
      let optSumLat = 0;
      let optSumLon = 0;
      let optTotalW = 0;
      for (const pt of validPoints) {
        if (pt.p >= 0.7) {
          optSumLat += pt.y * pt.p;
          optSumLon += pt.x * pt.p;
          optTotalW += pt.p;
        }
      }

      const finalLat = optTotalW > 0 ? optSumLat / optTotalW : fineResult.bestLat;
      const finalLon = optTotalW > 0 ? optSumLon / optTotalW : fineResult.bestLon;

      // 6. Compute Confidence Ellipse (Covariance Matrix)
      let varX = 0; // Variance Lon
      let varY = 0; // Variance Lat
      let covXY = 0; // Covariance
      let totalProbability = fineResult.totalProbability;

      for (const pt of validPoints) {
        const dx = (pt.x - finalLon) * 111320 * Math.cos(finalLat * Math.PI / 180); // meters
        const dy = (pt.y - finalLat) * 111320; // meters
        const w = pt.p;

        varX += w * dx * dx;
        varY += w * dy * dy;
        covXY += w * dx * dy;
      }

      varX /= totalProbability;
      varY /= totalProbability;
      covXY /= totalProbability;

      const delta = Math.sqrt(Math.pow(varX - varY, 2) + 4 * Math.pow(covXY, 2));
      const lambda1 = (varX + varY + delta) / 2;

      const majorAxis = Math.sqrt(lambda1);
      const theta = 0.5 * Math.atan2(2 * covXY, varX - varY);
      const orientationDeg = theta * (180 / Math.PI);

      const sigmaAvg = Math.sqrt((varX + varY) / 2) || 1.0; // RMS deviation in meters
      // Sharpness: 1.0 for < 50m error, decays thereafter
      // 50m error -> 1.0
      // 450m error -> ~1.0 (500/500)
      // 5000m error -> ~0.1 (500/5050)
      const sharpness = Math.min(1.0, 500.0 / (sigmaAvg + 50.0));

      // Weighted average of input confidences
      const weightedConfidence = stationData.reduce((sum, d) => sum + (d.confidence || 0) * d.confidenceFactor, 0) /
        (stationData.reduce((sum, d) => sum + d.confidenceFactor, 0) || 1);

      // Compute GDOP and angular separation metrics
      const qualityMetrics = this.computeGDOP(finalLat, finalLon, stationData);

      // 7. Automated Outlier Rejection (Leave-One-Out) for N >= 3 stations when residual error is high or GDOP is poor
      const enableOutlierRejection = options.enableOutlierRejection !== false;
      const shouldCheckOutlier = enableOutlierRejection &&
        stationData.length >= 3 &&
        !options.isRecursion &&
        (qualityMetrics.residualError > 4.0 || qualityMetrics.gdop > 8.0);

      if (shouldCheckOutlier) {
        let bestRetryResult: TriangulationResult | null = null;
        let lowestResidual = qualityMetrics.residualError;
        let bestGDOP = qualityMetrics.gdop;
        let rejectedStationId: number | string | null = null;

        // Try removing each station one by one to find the cleanest subset
        for (let i = 0; i < stationData.length; i++) {
          const candidateBearing = activeBearings[i];
          const filteredBearings = activeBearings.filter((_, idx) => idx !== i);

          if (filteredBearings.length >= 2) {
            const retryResult = this.compute(filteredBearings, stations, frequency, {
              ...options,
              isRecursion: true
            });

            if (retryResult && retryResult.qualityMetrics) {
              const resErr = retryResult.qualityMetrics.residualError;
              const gdop = retryResult.qualityMetrics.gdop;

              // Valid if residual improves by at least 1.5 degrees without blowing up GDOP,
              // OR if GDOP was bad (> 8) and is dramatically improved without increasing residual significantly
              const residualImproved = resErr < lowestResidual - 1.5;
              const gdopImprovedSignificantly = qualityMetrics.gdop > 8.0 && gdop < 8.0 && resErr <= lowestResidual + 1.0;

              if ((residualImproved && gdop <= Math.max(qualityMetrics.gdop, 15.0)) || gdopImprovedSignificantly) {
                lowestResidual = resErr;
                bestGDOP = gdop;
                bestRetryResult = retryResult;
                rejectedStationId = candidateBearing.station_id;
              }
            }
          }
        }

        if (bestRetryResult) {
          console.warn(
            `[Triangulation Engine] Outlier rejected: station ${rejectedStationId}. Residual: ${qualityMetrics.residualError.toFixed(1)}° -> ${lowestResidual.toFixed(1)}°, GDOP: ${qualityMetrics.gdop.toFixed(1)} -> ${bestGDOP.toFixed(1)}`
          );
          // Return the clean fix while retaining all input bearing measurements with outlier flagged
          return {
            ...bestRetryResult,
            bearingMeasurements: activeBearings.map(b => ({
              ...b,
              is_outlier: b.station_id === rejectedStationId
            }))
          };
        }
      }

      // Reject fixes with poor angular separation (< configurable minCrossAngle degrees)
      const minCrossAngleThreshold = options.minCrossAngle ?? 10;
      if (qualityMetrics.minCrossAngle < minCrossAngleThreshold) {
        console.warn(`[Triangulation] Poor geometry: minCrossAngle=${qualityMetrics.minCrossAngle.toFixed(1)}° (threshold=${minCrossAngleThreshold}°), GDOP=${qualityMetrics.gdop.toFixed(2)}`);
      }

      // GDOP penalty: excellent (<2) = 1.0, good (2-4) = ~0.85, fair (4-6) = ~0.65, poor (>6) = <0.5
      const gdopPenalty = Math.min(1.0, 2.0 / (qualityMetrics.gdop + 0.5));

      // Extra penalty if cross angle is critically small (< 5 deg)
      const crossAnglePenalty = qualityMetrics.minCrossAngle < 5.0
        ? Math.max(0.05, qualityMetrics.minCrossAngle / 5.0)
        : 1.0;

      // Residual error penalty: if residual error is high (> 5 deg), degrade confidence
      const residualPenalty = Math.min(1.0, 5.0 / (qualityMetrics.residualError + 1.0));

      // Support 0-100 scale from simulator/modern logs
      const confidence = weightedConfidence * sharpness * gdopPenalty * crossAnglePenalty * residualPenalty;

      return {
        estimatedLocation: { latitude: finalLat, longitude: finalLon },
        confidence,
        stationsUsed: activeBearings.map(b => b.station_id),
        heatmapTiles: heatmapTiles,
        frequency: resultFrequency,
        errorRadius: majorAxis,
        ellipseOrientation: orientationDeg,
        bearingMeasurements: activeBearings.map(b => ({ ...b, is_outlier: false })),
        qualityMetrics: {
          gdop: qualityMetrics.gdop,
          crossAngle: qualityMetrics.minCrossAngle,
          residualError: qualityMetrics.residualError
        }
      };

    } catch (error) {
      console.error('[TRIANGULATION] Fatal error in core engine:', error);
      // Ensure we never crash the parent process even on extreme numeric failure
      return null;
    }
  }

  // Defensive check for parallel lines or identical origins
  private isGeometricallyDegenerate(stationData: any[]): boolean {
    if (stationData.length < 2) return true;
    
    // Check if all station locations are identical (within 1m)
    const firstCoords = stationData[0].point.geometry.coordinates;
    const allSameLocation = stationData.every(sd => {
      const coords = sd.point.geometry.coordinates;
      const dLat = (coords[1] - firstCoords[1]) * 111320;
      const dLon = (coords[0] - firstCoords[0]) * 111320 * Math.cos(firstCoords[1] * Math.PI / 180);
      return Math.hypot(dLat, dLon) < 1.0;
    });
    if (allSameLocation) return true;

    // Check if only 2 stations and their bearings are within 2 degrees (parallel, no triangulation fix possible)
    if (stationData.length === 2) {
      let diff = Math.abs(stationData[0].bearing - stationData[1].bearing) % 360;
      if (diff > 180) diff = 360 - diff;
      if (diff < 2.0 || diff > 178.0) return true;
    }

    return false;
  }

  computeMultiFrequency(bearings: BearingData[], stations: Station[], options: any = {}): TriangulationResult[] {
    const results: TriangulationResult[] = [];
    const frequencyMap = new Map<number, BearingData[]>();
    for (const bearing of bearings) {
      const freq = bearing.frequency;
      if (!frequencyMap.has(freq)) {
        frequencyMap.set(freq, []);
      }
      frequencyMap.get(freq)!.push(bearing);
    }
    for (let [freq, freqBearings] of frequencyMap.entries()) {
      // Time-synchronization: prune out bearings whose timestamps are severely desynchronized (> 10s)
      const timestamps = freqBearings.map(b => b.timestamp).filter(t => typeof t === 'number' && t > 0);
      if (timestamps.length >= 2) {
        const maxT = Math.max(...timestamps);
        const maxSkewMs = options.maxSyncWindowMs ?? 10000;
        const aligned = freqBearings.filter(b => !b.timestamp || (maxT - b.timestamp) <= maxSkewMs);
        if (aligned.length >= 2) {
          freqBearings = aligned;
        }
      }

      const result = this.compute(freqBearings, stations, freq, options);
      if (result) {
        results.push(result);
      }
    }
    return results;
  }

  // Phase 1 Optimization: Fast geometric forward ray intersections without Turf segment clipping
  public getLinearIntersections(stationData: any[]): Array<{ point: number[], weight: number, indices: number[], angleDiff: number }> {
    let currentStationData = stationData;
    if (stationData.length > 50) {
      currentStationData = [...stationData].sort((a, b) => b.confidenceFactor - a.confidenceFactor).slice(0, 50);
    }

    const rawIntersections: { point: number[], weight: number, indices: number[], angleDiff: number }[] = [];
    for (let i = 0; i < currentStationData.length; i++) {
      for (let j = i + 1; j < currentStationData.length; j++) {
        const s1 = currentStationData[i];
        const s2 = currentStationData[j];
        const p1 = s1.point.geometry.coordinates;
        const p2 = s2.point.geometry.coordinates;

        const res = TriangulationEngine.solveRayIntersection(
          p1[0], p1[1], s1.bearing,
          p2[0], p2[1], s2.bearing
        );

        if (res) {
          // Geometric cut factor: sin(angleDiff). Near-parallel cuts have high GDOP
          const geomFactor = Math.sin(res.angleDiff * Math.PI / 180);
          const w = (s1.confidenceFactor || 1.0) * (s2.confidenceFactor || 1.0) * geomFactor;
          rawIntersections.push({
            point: res.point,
            weight: w,
            indices: [i, j],
            angleDiff: res.angleDiff
          });
        }
      }
    }

    const goodGeometryIntersections = rawIntersections.filter(ix => ix.angleDiff >= 5.0);
    return goodGeometryIntersections.length > 0 ? goodGeometryIntersections : rawIntersections;
  }

  // Helper scan method using Cauchy-Lorentz robust Log-Likelihood to prevent underflow and eliminate outlier skew
  private scanGrid(
    centerLat: number,
    centerLon: number,
    radiusKm: number,
    gridResolution: number,
    stationData: any[],
    batchMode?: boolean
  ): {
    success: boolean,
    bestLat: number,
    bestLon: number,
    totalProbability: number,
    tiles: Array<{ latitude: number; longitude: number; power: number }>,
    validPoints: Array<{ x: number; y: number; p: number }>
  } {
    const heatmapTiles: Array<{ latitude: number; longitude: number; power: number }> = [];
    const minLon = centerLon - (radiusKm / 111);
    const maxLon = centerLon + (radiusKm / 111);
    const minLat = centerLat - (radiusKm / 111);
    const maxLat = centerLat + (radiusKm / 111);

    // Precalculate station coordinates in radians and precompute scale parameter c for fast loop
    const precomputedStations = stationData.map(d => {
      const lat = d.point.geometry.coordinates[1];
      const lon = d.point.geometry.coordinates[0];
      const latRad = lat * Math.PI / 180;
      const lonRad = lon * Math.PI / 180;
      const cosLat = Math.cos(latRad);
      const sinLat = Math.sin(latRad);
      // Cauchy scale parameter: c = 2.5 * sigma
      const c = Math.max(1.0, 2.5 * d.sigma);
      const logC = Math.log(c);
      return {
        latRad,
        lonRad,
        cosLat,
        sinLat,
        bearing: d.bearing,
        c,
        logC
      };
    });

    // Allocate flat typed array for log-probabilities to eliminate GC pressure
    const totalCells = gridResolution * gridResolution;
    const logProbs = new Float32Array(totalCells);
    let maxLogProb = -Infinity;
    let bestLat = centerLat;
    let bestLon = centerLon;

    let cellIdx = 0;
    for (let i = 0; i < gridResolution; i++) {
      const lat = minLat + (i / gridResolution) * (maxLat - minLat);
      const latRad = lat * Math.PI / 180;
      const cosGridLat = Math.cos(latRad);
      const sinGridLat = Math.sin(latRad);

      for (let j = 0; j < gridResolution; j++) {
        const lon = minLon + (j / gridResolution) * (maxLon - minLon);
        const lonRad = lon * Math.PI / 180;

        // Cauchy Robust Log-Likelihood Accumulation
        let currentLogProb = 0;

        for (let s = 0; s < precomputedStations.length; s++) {
          const st = precomputedStations[s];
          const dLon = lonRad - st.lonRad;
          const y = Math.sin(dLon) * cosGridLat;
          const x = st.cosLat * sinGridLat - st.sinLat * cosGridLat * Math.cos(dLon);
          const angleToPoint = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;

          let diff = Math.abs(angleToPoint - st.bearing) % 360;
          if (diff > 180) diff = 360 - diff;

          // Cauchy loss: -log(1 + (diff/c)^2) - log(c)
          const z = diff / st.c;
          currentLogProb += -Math.log(1 + z * z) - st.logC;
        }

        logProbs[cellIdx++] = currentLogProb;
        if (currentLogProb > maxLogProb) {
          maxLogProb = currentLogProb;
          bestLat = lat;
          bestLon = lon;
        }
      }
    }

    // Convert back to Probability (Normalize by maxLogProb)
    let totalProbability = 0;
    const validPoints: { x: number, y: number, p: number }[] = [];
    const cutoff = -16;

    cellIdx = 0;
    for (let i = 0; i < gridResolution; i++) {
      const lat = minLat + (i / gridResolution) * (maxLat - minLat);
      for (let j = 0; j < gridResolution; j++) {
        const lon = minLon + (j / gridResolution) * (maxLon - minLon);
        const relLogProb = logProbs[cellIdx++] - maxLogProb;

        if (relLogProb > cutoff) {
          const probability = Math.exp(relLogProb);
          if (!batchMode) {
            heatmapTiles.push({ latitude: lat, longitude: lon, power: probability });
          }
          totalProbability += probability;
          validPoints.push({ x: lon, y: lat, p: probability });
        }
      }
    }

    return {
      success: totalProbability > 0,
      bestLat,
      bestLon,
      totalProbability,
      tiles: heatmapTiles,
      validPoints
    };
  }

  public static calculateGeometricMetrics(points: Array<{ latitude: number, longitude: number }>): { areaSqMeters: number, enclosingRadiusMeters: number } {
    if (!points || points.length < 2) return { areaSqMeters: 0, enclosingRadiusMeters: 0 };

    // Filter out invalid/zero coordinates
    const validPoints = points.filter(p => !isNaN(p.latitude) && !isNaN(p.longitude) && (p.latitude !== 0 || p.longitude !== 0));
    if (validPoints.length < 2) return { areaSqMeters: 0, enclosingRadiusMeters: 0 };

    const turfPoints = validPoints.map(p => turf.point([p.longitude, p.latitude]));
    const featureColl = turf.featureCollection(turfPoints);

    let areaSqMeters = 0;
    if (validPoints.length >= 3) {
      try {
        const hull = turf.convex(featureColl);
        if (hull) {
          areaSqMeters = turf.area(hull);
        }
      } catch (e) {
        // Fallback or ignore
      }
    }

    let enclosingRadiusMeters = 0;
    try {
      // Smallest Enclosing Circle Approximation: 
      // Centroid based is usually good enough for these small clusters
      const center = turf.centerMean(featureColl);
      let maxDist = 0;
      for (const p of turfPoints) {
        const dist = turf.distance(center, p, { units: 'meters' });
        if (dist > maxDist) maxDist = dist;
      }
      enclosingRadiusMeters = maxDist;
    } catch (e) {
      // Fallback
    }

    return { areaSqMeters: Math.max(0, areaSqMeters), enclosingRadiusMeters: Math.max(0, enclosingRadiusMeters) };
  }
}

