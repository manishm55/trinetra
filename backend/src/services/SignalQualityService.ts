import { BearingData, NoiseFilterConfig, Station } from '../types';

/**
 * Signal Quality Service
 * 
 * Classifies signal measurements as 'Good' or 'Noise' based on multiple features:
 * 1. Confidence Score (from KrakenSDR)
 * 2. Power Margin (Relative to station noise floor)
 * 3. DOA Peak-to-Average / Variance (Spectral purity)
 * 4. Temporal Jitter (Advanced/Phase 2)
 */
export class SignalQualityService {
  /**
   * Classifies a bearing measurement.
   * Returns true if the measurement is considered NOISE.
   */
  public static isNoise(bearing: BearingData, station: Station | undefined, config: NoiseFilterConfig): boolean {
    if (!config.enabled) return false;

    // 1. Confidence Check
    if ((config.useMinConfidence ?? true) && bearing.confidence < config.minConfidence) {
      return true;
    }

    // 2. Absolute Power Check
    if ((config.useMinPower ?? true) && bearing.power < config.minPower) {
      return true;
    }

    // 3. DOA Spectral Analysis
    if (bearing.doaArray && bearing.doaArray.length > 0) {
      // 3a. Variation Check (StdDev)
      const std = this.calculateStd(bearing.doaArray);
      if ((config.useMinDoaStd ?? true) && std < config.minDoaStd) {
        return true;
      }

      // 3b. Spectral Purity (Peak-to-Average Ratio)
      const purity = this.calculateSpectralPurity(bearing.doaArray);
      if ((config.useMinSpectralPurity ?? true) && purity < (config.minSpectralPurity || 0)) {
        return true;
      }

      // 3c. Multipath Check (Count of significant sharp peaks)
      const peaks = this.countSignificantPeaks(bearing.doaArray);
      if ((config.useMaxDoaPeaks ?? true) && peaks > (config.maxDoaPeaks || 99)) {
        return true;
      }

      // 3d. Peak Purity (Main peak vs second lobe)
      const peakPurity = this.calculatePeakPurity(bearing.doaArray);
      if ((config.useMinPeakPurity ?? false) && peakPurity < (config.minPeakPurity || 0)) {
        return true;
      }

      // 3e. Beam Width (How sharp the main lobe is)
      const beamWidth = this.calculateBeamWidth(bearing.doaArray);
      if ((config.useMaxBeamWidth ?? false) && beamWidth > (config.maxBeamWidth || 360)) {
        return true;
      }
    }

    return false;
  }

  /**
   * Calculates Peak-to-Average ratio of the DOA spectrum.
   */
  private static calculateSpectralPurity(arr: number[]): number {
    if (arr.length === 0) return 0;
    const max = Math.max(...arr);
    const avg = arr.reduce((a, b) => a + b, 0) / arr.length;
    return avg === 0 ? 0 : max / avg;
  }

  /**
   * Calculates Peak Purity (Ratio of main peak to second highest lobe).
   */
  private static calculatePeakPurity(arr: number[]): number {
    if (arr.length < 10) return 1.0;
    const maxVal = Math.max(...arr);
    const maxIdx = arr.indexOf(maxVal);

    // Mask out +/- 15 degrees around the primary peak to ignore the same lobe
    const masked = [...arr];
    const maskRange = 15;
    for (let i = -maskRange; i <= maskRange; i++) {
        const idx = (maxIdx + i + arr.length) % arr.length;
        masked[idx] = 0;
    }

    const secondPeak = Math.max(...masked);
    return secondPeak === 0 ? 999.0 : maxVal / secondPeak;
  }

  /**
   * Calculates Beam Width (Number of bins within 50% of peak).
   */
  private static calculateBeamWidth(arr: number[]): number {
    if (arr.length === 0) return 360;
    const maxVal = Math.max(...arr);
    const threshold = maxVal * 0.5;
    return arr.filter(v => v >= threshold).length;
  }

  /**
   * Counts significant peaks in the DOA spectrum (multipath indicator).
   * A peak is defined as a value > 0.7.
   */
  private static countSignificantPeaks(arr: number[]): number {
    let peaks = 0;
    let inPeak = false;
    for (const val of arr) {
      if (val > 0.7) {
        if (!inPeak) {
          peaks++;
          inPeak = true;
        }
      } else {
        inPeak = false;
      }
    }
    return peaks;
  }

  /**
   * Calculates Standard Deviation of a numeric array.
   */
  private static calculateStd(arr: number[]): number {
    if (arr.length === 0) return 0;
    const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
    const variance = arr.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / arr.length;
    return Math.sqrt(variance);
  }
}
