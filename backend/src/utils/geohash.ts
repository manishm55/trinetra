/**
 * Base32 Geohash Utility
 * Provides lightweight geohashing for high-speed spatial indexing in SQLite.
 */

const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';

/**
 * Encodes latitude and longitude into a Base32 geohash string.
 * @param lat Latitude (-90 to 90)
 * @param lon Longitude (-180 to 180)
 * @param precision Character length of the hash (default 6 ~ 610m x 610m)
 */
export const encodeGeohash = (lat: number, lon: number, precision: number = 6): string => {
  let minLat = -90, maxLat = 90;
  let minLon = -180, maxLon = 180;
  let geohash = '';
  let bit = 0;
  let ch = 0;
  let even = true;

  while (geohash.length < precision) {
    let mid;
    if (even) {
      mid = (minLon + maxLon) / 2;
      if (lon > mid) {
        ch |= (1 << (4 - bit));
        minLon = mid;
      } else {
        maxLon = mid;
      }
    } else {
      mid = (minLat + maxLat) / 2;
      if (lat > mid) {
        ch |= (1 << (4 - bit));
        minLat = mid;
      } else {
        maxLat = mid;
      }
    }

    even = !even;
    if (bit < 4) {
      bit++;
    } else {
      geohash += BASE32[ch];
      bit = 0;
      ch = 0;
    }
  }

  return geohash;
};

/**
 * Decodes Geohash to lat/lon bounding box.
 */
export const decodeGeohash = (geohash: string) => {
  let minLat = -90, maxLat = 90;
  let minLon = -180, maxLon = 180;
  let even = true;

  for (let i = 0; i < geohash.length; i++) {
    const c = geohash[i];
    const cd = BASE32.indexOf(c);
    for (let j = 0; j < 5; j++) {
      const mask = 1 << (4 - j);
      if (even) {
        const mid = (minLon + maxLon) / 2;
        if (cd & mask) minLon = mid;
        else maxLon = mid;
      } else {
        const mid = (minLat + maxLat) / 2;
        if (cd & mask) minLat = mid;
        else maxLat = mid;
      }
      even = !even;
    }
  }

  return {
    latitude: (minLat + maxLat) / 2,
    longitude: (minLon + maxLon) / 2,
    error: {
      latitude: (maxLat - minLat) / 2,
      longitude: (maxLon - minLon) / 2
    }
  };
};
