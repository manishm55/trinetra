import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X, Shield, Activity, Zap, BarChart3, Info, Layers, Waves } from 'lucide-react';
import { NoiseFilterConfig, BearingData } from '../types';

interface NoiseFilterModalProps {
  isOpen: boolean;
  onClose: () => void;
  config: NoiseFilterConfig;
  onSave: (newConfig: NoiseFilterConfig) => void;
  currentBearings: BearingData[];
}

const NoiseFilterModal: React.FC<NoiseFilterModalProps> = ({ 
  isOpen, 
  onClose, 
  config, 
  onSave,
  currentBearings 
}) => {
  const [localConfig, setLocalConfig] = useState<NoiseFilterConfig>(config);
  const [filteredCount, setFilteredCount] = useState(0);

  useEffect(() => {
    setLocalConfig(config);
  }, [config]);

  useEffect(() => {
    // Preview the filter effect on current UI bearings
      const filterCount = currentBearings.filter(b => {
        if (!localConfig.enabled) return false;
        
        // 1. Confidence
        if ((localConfig.useMinConfidence ?? true) && (b.confidence || 0) < localConfig.minConfidence) return true;
        
        // 2. Power
        if ((localConfig.useMinPower ?? true) && (b.power || 0) < localConfig.minPower) return true;

        if (b.doaArray && b.doaArray.length > 0) {
          // 3a. Peak Factor (Spectral Purity)
          const peak = Math.max(...b.doaArray);
          const avg = b.doaArray.reduce((acc, v) => acc + v, 0) / b.doaArray.length;
          const peakFactor = avg === 0 ? 0 : peak / avg;
          if ((localConfig.useMinSpectralPurity ?? true) && peakFactor < localConfig.minSpectralPurity) return true;

          // 3b. Max Peaks
          if (localConfig.useMaxDoaPeaks ?? true) {
            let peaks = 0;
            let inPeak = false;
            b.doaArray.forEach(v => {
              if (v > 0.7) {
                if (!inPeak) { peaks++; inPeak = true; }
              } else { inPeak = false; }
            });
            if (peaks > localConfig.maxDoaPeaks) return true;
          }

          // 3c. Peak Purity (Lobe separation)
          if (localConfig.useMinPeakPurity ?? true) {
            const peakIdx = b.doaArray.indexOf(peak);
            const masked = [...b.doaArray];
            for (let i = -15; i <= 15; i++) {
                const idx = (peakIdx + i + b.doaArray.length) % b.doaArray.length;
                masked[idx] = 0;
            }
            const secondPeak = Math.max(...masked);
            const purity = secondPeak === 0 ? 999 : peak / secondPeak;
            if (purity < (localConfig.minPeakPurity || 1.2)) return true;
          }

          // 3d. Beam Width
          if (localConfig.useMaxBeamWidth ?? true) {
            const width = b.doaArray.filter(v => v >= peak * 0.5).length;
            if (width > (localConfig.maxBeamWidth || 40)) return true;
          }

          // 3e. Variation (Std)
          if (localConfig.useMinDoaStd ?? true) {
            const meanValue = b.doaArray.reduce((acc, v) => acc + v, 0) / b.doaArray.length;
            const variance = b.doaArray.reduce((acc, v) => acc + Math.pow(v - meanValue, 2), 0) / b.doaArray.length;
            const std = Math.sqrt(variance);
            if (std < localConfig.minDoaStd) return true;
          }
        }
        return false;
      }).length;

      setFilteredCount(filterCount);
    }, [localConfig, currentBearings]);

  if (!isOpen) return null;

  return createPortal(
    <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/90 backdrop-blur-xl p-4 md:p-12 transition-all">
      <div className="bg-[#0a0a0a] border border-white/10 w-full max-w-5xl h-full max-h-[85vh] rounded-[2.5rem] overflow-hidden shadow-2xl flex flex-col animate-in fade-in zoom-in duration-300">
        
        {/* Header */}
        <div className="p-8 border-b border-white/5 flex items-center justify-between bg-gradient-to-r from-blue-500/10 via-transparent to-transparent">
          <div className="flex items-center gap-6">
            <div className="w-16 h-16 bg-blue-500/10 rounded-3xl flex items-center justify-center border border-blue-500/20 shadow-inner">
              <Shield className="text-blue-400 w-8 h-8" />
            </div>
            <div>
              <h2 className="text-xl font-black text-white uppercase tracking-tighter">Signal Quality Guard</h2>
              <p className="text-[10px] text-gray-400 uppercase font-bold tracking-[.2em]">Multi-Feature Noise Classifier</p>
            </div>
          </div>
          <button onClick={onClose} className="p-2 hover:bg-white/5 rounded-xl transition-colors">
            <X className="text-gray-400 w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-8 space-y-8 max-h-[70vh] overflow-y-auto custom-scrollbar">
          
          {/* Global Toggle */}
          <div className="flex items-center justify-between p-4 bg-white/5 rounded-2xl border border-white/5">
            <div className="flex items-center gap-3">
              <Activity className={`${localConfig.enabled ? 'text-green-400' : 'text-gray-500'} w-5 h-5`} />
              <div>
                <span className="text-sm font-bold text-white uppercase">Enable Quality Filter</span>
                <p className="text-[10px] text-gray-500 uppercase font-medium">Automatic noise exclusion</p>
              </div>
            </div>
            <button 
              onClick={() => setLocalConfig({...localConfig, enabled: !localConfig.enabled})}
              className={`w-14 h-7 rounded-full transition-all relative ${localConfig.enabled ? 'bg-blue-600' : 'bg-gray-700'}`}
            >
              <div className={`absolute top-1 w-5 h-5 bg-white rounded-full transition-all ${localConfig.enabled ? 'left-8' : 'left-1'}`} />
            </button>
          </div>

          <div className={localConfig.enabled ? 'space-y-8 opacity-100' : 'space-y-8 opacity-30 pointer-events-none'}>
            
            {/* Confidence Threshold */}
            <div className={`space-y-3 transition-opacity ${localConfig.useMinConfidence === false ? 'opacity-40' : 'opacity-100'}`}>
              <div className="flex justify-between items-end">
                <div className="flex items-center gap-2">
                  <Zap className="text-yellow-400 w-4 h-4" />
                  <span className="text-xs font-black text-gray-300 uppercase tracking-widest">Min Confidence (Absolute)</span>
                  <div className="px-1.5 py-0.5 rounded bg-blue-500/10 border border-blue-500/20 text-[8px] font-black text-blue-400 uppercase tracking-tighter">Recommended: 3.0</div>
                  <button 
                    onClick={() => setLocalConfig({...localConfig, useMinConfidence: !(localConfig.useMinConfidence ?? true)})}
                    className={`ml-2 px-1.5 py-0.5 rounded text-[8px] font-black uppercase transition-colors ${(localConfig.useMinConfidence ?? true) ? 'bg-blue-500 text-white' : 'bg-gray-800 text-gray-500'}`}
                  >
                    {(localConfig.useMinConfidence ?? true) ? 'ON' : 'OFF'}
                  </button>
                </div>
                <span className="text-lg font-black text-blue-400">{localConfig.minConfidence}</span>
              </div>
              <input 
                type="range" min="0" max="15" step="0.1"
                disabled={localConfig.useMinConfidence === false}
                value={localConfig.minConfidence} 
                onChange={(e) => setLocalConfig({...localConfig, minConfidence: parseFloat(e.target.value)})}
                className="w-full h-1.5 bg-white/10 rounded-lg appearance-none cursor-pointer accent-blue-500"
              />
              <p className="text-[10px] text-gray-500 font-medium leading-relaxed italic">
                Signals below 3.0 are likely noise or low-quality multi-path interference.
              </p>
            </div>

            {/* Absolute Power Threshold */}
            <div className={`space-y-3 transition-opacity ${localConfig.useMinPower === false ? 'opacity-40' : 'opacity-100'}`}>
              <div className="flex justify-between items-end">
                <div className="flex items-center gap-2">
                  <BarChart3 className="text-orange-400 w-4 h-4" />
                  <span className="text-xs font-black text-gray-300 uppercase tracking-widest">Minimum Power (dB)</span>
                  <div className="px-1.5 py-0.5 rounded bg-blue-500/10 border border-blue-500/20 text-[8px] font-black text-blue-400 uppercase tracking-tighter">Recommended: -65</div>
                  <button 
                    onClick={() => setLocalConfig({...localConfig, useMinPower: !(localConfig.useMinPower ?? true)})}
                    className={`ml-2 px-1.5 py-0.5 rounded text-[8px] font-black uppercase transition-colors ${(localConfig.useMinPower ?? true) ? 'bg-blue-500 text-white' : 'bg-gray-800 text-gray-500'}`}
                  >
                    {(localConfig.useMinPower ?? true) ? 'ON' : 'OFF'}
                  </button>
                </div>
                <span className="text-lg font-black text-blue-400">{localConfig.minPower} dB</span>
              </div>
              <input 
                type="range" min="-140" max="0" 
                disabled={localConfig.useMinPower === false}
                value={localConfig.minPower} 
                onChange={(e) => setLocalConfig({...localConfig, minPower: parseInt(e.target.value)})}
                className="w-full h-1.5 bg-white/10 rounded-lg appearance-none cursor-pointer accent-blue-500"
              />
              <p className="text-[10px] text-gray-500 font-medium leading-relaxed italic">
                Exclude signals weaker than -65dB. Typical noise floors settle around -70 to -80dB.
              </p>
            </div>

            {/* Peak Factor (Spectral Purity) */}
            <div className={`space-y-3 transition-opacity ${localConfig.useMinSpectralPurity === false ? 'opacity-40' : 'opacity-100'}`}>
              <div className="flex justify-between items-end">
                <div className="flex items-center gap-2">
                  <Waves className="text-cyan-400 w-4 h-4" />
                  <span className="text-xs font-black text-gray-300 uppercase tracking-widest">Peak Factor (max/avg)</span>
                  <div className="px-1.5 py-0.5 rounded bg-blue-500/10 border border-blue-500/20 text-[8px] font-black text-blue-400 uppercase tracking-tighter">Recommended: 3.0</div>
                  <button 
                    onClick={() => setLocalConfig({...localConfig, useMinSpectralPurity: !(localConfig.useMinSpectralPurity ?? true)})}
                    className={`ml-2 px-1.5 py-0.5 rounded text-[8px] font-black uppercase transition-colors ${(localConfig.useMinSpectralPurity ?? true) ? 'bg-blue-500 text-white' : 'bg-gray-800 text-gray-500'}`}
                  >
                    {(localConfig.useMinSpectralPurity ?? true) ? 'ON' : 'OFF'}
                  </button>
                </div>
                <span className="text-lg font-black text-blue-400">{localConfig.minSpectralPurity.toFixed(1)}x</span>
              </div>
              <input 
                type="range" min="1" max="15" step="0.1"
                disabled={localConfig.useMinSpectralPurity === false}
                value={localConfig.minSpectralPurity} 
                onChange={(e) => setLocalConfig({...localConfig, minSpectralPurity: parseFloat(e.target.value)})}
                className="w-full h-1.5 bg-white/10 rounded-lg appearance-none cursor-pointer accent-blue-500"
              />
              <p className="text-[10px] text-gray-500 font-medium leading-relaxed italic">
                Sharpness of the DOA peak. Clean signals are typically between 3.0 and 4.2.
              </p>
            </div>

            {/* Peak Purity Threshold */}
            <div className={`space-y-3 transition-opacity ${localConfig.useMinPeakPurity === false ? 'opacity-40' : 'opacity-100'}`}>
              <div className="flex justify-between items-end">
                <div className="flex items-center gap-2">
                  <Activity className="text-emerald-400 w-4 h-4" />
                  <span className="text-xs font-black text-gray-300 uppercase tracking-widest">Peak Purity (1st/2nd)</span>
                  <div className="px-1.5 py-0.5 rounded bg-blue-500/10 border border-blue-500/20 text-[8px] font-black text-blue-400 uppercase tracking-tighter">Recommended: 1.2</div>
                  <button 
                    onClick={() => setLocalConfig({...localConfig, useMinPeakPurity: !(localConfig.useMinPeakPurity ?? true)})}
                    className={`ml-2 px-1.5 py-0.5 rounded text-[8px] font-black uppercase transition-colors ${(localConfig.useMinPeakPurity ?? true) ? 'bg-blue-500 text-white' : 'bg-gray-800 text-gray-500'}`}
                  >
                    {(localConfig.useMinPeakPurity ?? true) ? 'ON' : 'OFF'}
                  </button>
                </div>
                <span className="text-lg font-black text-blue-400">{(localConfig.minPeakPurity || 1.2).toFixed(1)}x</span>
              </div>
              <input 
                type="range" min="1" max="5" step="0.1"
                disabled={localConfig.useMinPeakPurity === false}
                value={localConfig.minPeakPurity || 1.2} 
                onChange={(e) => setLocalConfig({...localConfig, minPeakPurity: parseFloat(e.target.value)})}
                className="w-full h-1.5 bg-white/10 rounded-lg appearance-none cursor-pointer accent-blue-500"
              />
              <p className="text-[10px] text-gray-500 font-medium leading-relaxed italic">
                1.2x provides safe separation between primary lobe and reflections.
              </p>
            </div>

            {/* Beam Width Threshold */}
            <div className={`space-y-3 transition-opacity ${localConfig.useMaxBeamWidth === false ? 'opacity-40' : 'opacity-100'}`}>
              <div className="flex justify-between items-end">
                <div className="flex items-center gap-2">
                  <Waves className="text-indigo-400 w-4 h-4" />
                  <span className="text-xs font-black text-gray-300 uppercase tracking-widest">Max Beam Width (Deg)</span>
                  <div className="px-1.5 py-0.5 rounded bg-blue-500/10 border border-blue-500/20 text-[8px] font-black text-blue-400 uppercase tracking-tighter">Recommended: 45</div>
                  <button 
                    onClick={() => setLocalConfig({...localConfig, useMaxBeamWidth: !(localConfig.useMaxBeamWidth ?? true)})}
                    className={`ml-2 px-1.5 py-0.5 rounded text-[8px] font-black uppercase transition-colors ${(localConfig.useMaxBeamWidth ?? true) ? 'bg-blue-500 text-white' : 'bg-gray-800 text-gray-500'}`}
                  >
                    {(localConfig.useMaxBeamWidth ?? true) ? 'ON' : 'OFF'}
                  </button>
                </div>
                <span className="text-lg font-black text-blue-400">{(localConfig.maxBeamWidth || 45)}&deg;</span>
              </div>
              <input 
                type="range" min="5" max="90" step="1"
                disabled={localConfig.useMaxBeamWidth === false}
                value={localConfig.maxBeamWidth || 45} 
                onChange={(e) => setLocalConfig({...localConfig, maxBeamWidth: parseInt(e.target.value)})}
                className="w-full h-1.5 bg-white/10 rounded-lg appearance-none cursor-pointer accent-blue-500"
              />
              <p className="text-[10px] text-gray-500 font-medium leading-relaxed italic">
                Real signals are sharp. Peaks wider than 45 degrees are likely interference.
              </p>
            </div>

            {/* Max Sharp Peaks (Original Multipath check) */}
            <div className={`space-y-3 transition-opacity ${localConfig.useMaxDoaPeaks === false ? 'opacity-40' : 'opacity-100'}`}>
              <div className="flex justify-between items-end">
                <div className="flex items-center gap-2">
                  <Layers className="text-pink-400 w-4 h-4" />
                  <span className="text-xs font-black text-gray-300 uppercase tracking-widest">Max Sharp Peaks</span>
                  <div className="px-1.5 py-0.5 rounded bg-blue-500/10 border border-blue-500/20 text-[8px] font-black text-blue-400 uppercase tracking-tighter">Recommended: 2</div>
                  <button 
                    onClick={() => setLocalConfig({...localConfig, useMaxDoaPeaks: !(localConfig.useMaxDoaPeaks ?? true)})}
                    className={`ml-2 px-1.5 py-0.5 rounded text-[8px] font-black uppercase transition-colors ${(localConfig.useMaxDoaPeaks ?? true) ? 'bg-blue-500 text-white' : 'bg-gray-800 text-gray-500'}`}
                  >
                    {(localConfig.useMaxDoaPeaks ?? true) ? 'ON' : 'OFF'}
                  </button>
                </div>
                <span className="text-lg font-black text-blue-400">{localConfig.maxDoaPeaks}</span>
              </div>
              <input 
                type="range" min="1" max="5" step="1"
                disabled={localConfig.useMaxDoaPeaks === false}
                value={localConfig.maxDoaPeaks} 
                onChange={(e) => setLocalConfig({...localConfig, maxDoaPeaks: parseInt(e.target.value)})}
                className="w-full h-1.5 bg-white/10 rounded-lg appearance-none cursor-pointer accent-blue-500"
              />
              <p className="text-[10px] text-gray-500 font-medium leading-relaxed italic">
                Signals with {'>'} 2 sharp peaks are almost certainly strong multipath reflections.
              </p>
            </div>

            {/* Triangulation Toggle */}
            <div className="flex items-center justify-between p-4 border border-white/5 bg-white/2 rounded-2xl">
              <div>
                <span className="text-xs font-bold text-white uppercase">Exclude Noise from Fixes</span>
                <p className="text-[10px] text-gray-500 font-medium">Ignore noisy bearings in triangulation</p>
              </div>
              <button 
                onClick={() => setLocalConfig({...localConfig, excludeFromTriangulation: !localConfig.excludeFromTriangulation})}
                className={`w-10 h-5 rounded-full transition-all relative ${localConfig.excludeFromTriangulation ? 'bg-red-500' : 'bg-gray-700'}`}
              >
                <div className={`absolute top-0.5 w-4 h-4 bg-white rounded-full transition-all ${localConfig.excludeFromTriangulation ? 'left-5.5' : 'left-0.5'}`} />
              </button>
            </div>
          </div>

          {/* Stats Preview */}
          <div className="p-4 bg-blue-500/5 rounded-2xl border border-blue-500/10 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <Info className="text-blue-400 w-4 h-4" />
              <span className="text-[10px] font-bold text-gray-300 uppercase tracking-wider">Preview Impact</span>
            </div>
            <div className="text-right">
              <span className="text-xs font-black text-blue-400 uppercase">{filteredCount} Bearings</span>
              <p className="text-[9px] text-gray-500 font-medium uppercase">Tagged as noise in current view</p>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="p-6 bg-[#0c0c0c] border-t border-white/5 flex gap-3">
          <button 
            onClick={onClose}
            className="flex-1 px-6 py-3 border border-white/10 rounded-2xl text-[10px] font-black uppercase tracking-widest text-gray-400 hover:bg-white/5 transition-all"
          >
            Discard
          </button>
          <button 
            onClick={() => onSave(localConfig)}
            className="flex-1 px-6 py-4 bg-gradient-to-r from-blue-600 to-blue-500 text-white rounded-2xl text-[10px] font-black uppercase tracking-widest shadow-xl shadow-blue-500/20 hover:scale-[1.02] active:scale-95 transition-all"
          >
            Apply Configuration
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default NoiseFilterModal;
