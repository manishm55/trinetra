
/**
 * Frontend Triangulation & Geometry Utilities
 * 
 * Ported mathematical functions from the backend to support 
 * client-side quality metrics and historical data recovery.
 */

export interface QualityMetrics {
  gdop: number;
  crossAngle: number;
  residualError: number;
}

/**
 * Analytical forward ray intersection between two stations using Cramer's rule.
 * Tests forward ray condition (t1 > 5m, t2 > 5m, t <= 300km) to ensure intersection
 * lies ahead of both stations, rejecting reverse and out-of-range intersections.
 */
export function solveRayIntersection(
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
 * Calculate GDOP (Geometric Dilution of Precision) from a set of station positions and bearings.
 */
export function calculateGDOP(
  fixLat: number,
  fixLon: number,
  bearings: Array<{ latitude: number; longitude: number; radioBearing: number }>
): QualityMetrics {
  if (!isFinite(fixLat) || !isFinite(fixLon) || !bearings || bearings.length < 2) {
    return { gdop: 99.0, crossAngle: 0, residualError: 99.0 };
  }

  const validBearings = bearings.filter(b => 
    isFinite(b.latitude) && isFinite(b.longitude) && isFinite(b.radioBearing) &&
    (b.latitude !== 0 || b.longitude !== 0)
  );

  if (validBearings.length < 2) {
    return { gdop: 99.0, crossAngle: 0, residualError: 99.0 };
  }

  // 1. Compute bearing angles from fix to each station (reverse direction)
  const anglesFromFix: number[] = validBearings.map(b => {
    const lat1 = fixLat * Math.PI / 180;
    const lon1 = fixLon * Math.PI / 180;
    const lat2 = b.latitude * Math.PI / 180;
    const lon2 = b.longitude * Math.PI / 180;
    
    const y = Math.sin(lon2 - lon1) * Math.cos(lat2);
    const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(lon2 - lon1);
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  });

  // 2. Build direction cosine matrix H: each row = [sin(θ_i), cos(θ_i)]
  const H: number[][] = anglesFromFix.map(angle => {
    const rad = angle * Math.PI / 180;
    return [Math.sin(rad), Math.cos(rad)];
  });

  // 3. Compute H^T * H (2x2 matrix)
  let a = 0, b = 0, d = 0;
  for (const row of H) {
    a += row[0] * row[0]; // sin^2
    b += row[0] * row[1]; // sin*cos
    d += row[1] * row[1]; // cos^2
  }

  // 4. Invert 2x2 matrix: (H^T H)^-1
  const det = a * d - b * b;
  let gdop: number;
  if (Math.abs(det) < 1e-10) {
    gdop = 99.0;
  } else {
    const invTrace = (d + a) / det;
    gdop = Math.sqrt(Math.abs(invTrace));
  }

  // 5. Compute pairwise angular separations between stations as seen from the estimated fix
  // This is the true geometric cross angle (the intersection angle of the LOBs).
  const crossAngles: number[] = [];
  for (let i = 0; i < anglesFromFix.length; i++) {
    for (let j = i + 1; j < anglesFromFix.length; j++) {
      let diff = Math.abs(anglesFromFix[i] - anglesFromFix[j]);
      if (diff > 180) diff = 360 - diff;
      crossAngles.push(diff);
    }
  }

  const minCrossAngle = crossAngles.length > 0 ? Math.min(...crossAngles) : 0;

  // 6. Compute residual error (approximate)
  let residualSum = 0;
  for (let i = 0; i < bearings.length; i++) {
    const lat1 = bearings[i].latitude * Math.PI / 180;
    const lon1 = bearings[i].longitude * Math.PI / 180;
    const lat2 = fixLat * Math.PI / 180;
    const lon2 = fixLon * Math.PI / 180;
    const y = Math.sin(lon2 - lon1) * Math.cos(lat2);
    const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(lon2 - lon1);
    const expectedBearing = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;

    let diff = Math.abs(bearings[i].radioBearing - expectedBearing);
    if (diff > 180) diff = 360 - diff;
    residualSum += diff;
  }
  const residualError = residualSum / bearings.length;

  return {
    gdop: Math.min(gdop, 99.0),
    crossAngle: minCrossAngle,
    residualError
  };
}
