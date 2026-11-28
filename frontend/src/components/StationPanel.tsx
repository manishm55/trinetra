import React, { useState, useEffect, useMemo } from 'react';
import { Station, BearingData } from '../types';
import { Radio, Activity, Clock, Terminal as TerminalIcon } from 'lucide-react';

interface StationPanelProps {
  stations: Station[];
  bearings: BearingData[];
  onOpenTerminal: (station: { id: number; name: string }) => void;
}

const StationPanel: React.FC<StationPanelProps> = ({ stations, bearings, onOpenTerminal }) => {
  // Track selected frequency per station
  const [selectedFreqs, setSelectedFreqs] = useState<Record<number, number>>({});

  // Update default selected frequency when new bearings arrive
  useEffect(() => {
    if (bearings.length === 0) return;

    // Ensure every station with bearings has a selected frequency
    setSelectedFreqs(prev => {
      const next = { ...prev };
      stations.forEach(s => {
        const stationBearings = bearings.filter(b => b.station_id === s.station_id);
        if (stationBearings.length > 0 && !next[s.station_id]) {
          // Default to first frequency available
          next[s.station_id] = stationBearings[0].frequency;
        }
      });
      return next;
    });
  }, [bearings, stations]);

  const getConfidenceColor = (confidence: number): string => {
    if (confidence >= 20) return 'bg-emerald-400';
    if (confidence >= 5) return 'bg-cyan-400';
    if (confidence >= 1.5) return 'bg-amber-400';
    return 'bg-red-400';
  };

  const getConfidenceTextColor = (confidence: number): string => {
    if (confidence >= 20) return 'text-emerald-400';
    if (confidence >= 5) return 'text-cyan-400';
    if (confidence >= 1.5) return 'text-amber-400';
    return 'text-red-400';
  };

  const getConfidenceLabel = (confidence: number): string => {
    if (confidence >= 50) return 'Exceptional ' + confidence.toPrecision(3);
    if (confidence >= 20) return 'Excellent ' + confidence.toPrecision(3);
    if (confidence >= 5) return 'Very Strong ' + confidence.toPrecision(3);
    if (confidence >= 1.5) return 'Good ' + confidence.toPrecision(3);
    if (confidence >= 0.5) return 'Weak ' + confidence.toPrecision(3);
    return 'Noise ' + confidence.toPrecision(3);
  };

  const [compact, setCompact] = useState(false);

  // Allow simple sorting by most active station
  const sortedStations = useMemo(() => {
    return [...stations].sort((a, b) => {
      const aCount = bearings.filter(bear => bear.station_id === a.station_id).length;
      const bCount = bearings.filter(bear => bear.station_id === b.station_id).length;
      return bCount - aCount;
    });
  }, [stations, bearings]);

  return (
    <div className="w-full h-full glass-panel p-4 overflow-y-auto custom-scrollbar">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-3">
          <h2 className="text-xs font-black text-white flex items-center tracking-[0.22em] uppercase header-font">
            <Radio className="mr-2 text-cyan-400 glow-pulse" size={16} />
            Terminal Monitor
          </h2>
          <span className="text-[9px] text-gray-600 font-mono uppercase tracking-[0.2em]">
            REFRESH: 1s
          </span>
        </div>
        <button
          type="button"
          onClick={() => setCompact(prev => !prev)}
          className="text-[9px] font-bold uppercase tracking-[0.2em] text-gray-400 hover:text-cyan-400 px-3 py-1 rounded-full bg-white/5 hover:bg-cyan-500/10 border border-white/10 hover:border-cyan-500/20 transition-all"
        >
          {compact ? 'Detail View' : 'Compact View'}
        </button>
      </div>

      <div className="space-y-4">
        {sortedStations.map((station, stationIdx) => {
          const stationBearings = bearings.filter(b => b.station_id === station.station_id);
          const activeFreqs = Array.from(new Set(stationBearings.map(b => b.frequency))).sort((a, b) => a - b);

          // Determine which bearing to show details for
          const currentFreq = selectedFreqs[station.station_id] || (activeFreqs.length > 0 ? activeFreqs[0] : null);
          const activeBearing = stationBearings.find(b => b.frequency === currentFreq) || null;

          const now = Date.now();
          const lastBearing = stationBearings.reduce((latest, b) => b.timestamp > latest ? b.timestamp : latest, 0);
          const ageSeconds = lastBearing ? Math.round((now - lastBearing) / 1000) : null;
          const isActive = stationBearings.some(b => (now - b.timestamp) < 5000);

          return (
            <div
              key={station.station_id}
              className={`glass-card border-white/5 relative overflow-hidden group animate-slide-up ${compact ? 'p-3' : 'p-5'}`}
              style={{ animationDelay: `${stationIdx * 0.08}s` }}
            >
              {/* Active Indicator Glow */}
              {isActive && (
                <div className="absolute top-0 right-0 w-32 h-32 bg-cyan-500/8 blur-[50px] -mr-12 -mt-12 pointer-events-none" />
              )}

              {/* Station Header */}
              <div className={`flex items-center justify-between ${compact ? 'mb-2' : 'mb-4'}`}>
                <div className="flex flex-col">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-black text-white hover:text-cyan-400 transition-colors cursor-default tracking-wider">{station.name}</span>
                    <div className="relative">
                      <div className={`w-1.5 h-1.5 rounded-full ${isActive ? 'bg-emerald-400' : 'bg-gray-600'}`} />
                      {isActive && (
                        <div className="absolute inset-[-3px] rounded-full border border-emerald-400/40 animate-ping [animation-duration:2s]" />
                      )}
                    </div>
                  </div>
                  <span className="text-[9px] text-gray-500 font-mono tracking-widest font-bold mt-0.5">
                    ID: {station.station_id.toString().padStart(3, '0')} | {station.antenna_type}
                    {ageSeconds !== null && (
                      <> · Last {ageSeconds}s ago</>
                    )}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    onClick={() => onOpenTerminal({ id: station.station_id, name: station.name })}
                    className="p-1.5 bg-white/5 text-gray-500 hover:text-cyan-400 hover:bg-cyan-500/10 rounded-lg transition-all border border-white/5 hover:border-cyan-500/20"
                    title="Open Remote Terminal"
                  >
                    <TerminalIcon size={14} />
                  </button>
                  <div className={`px-2 py-0.5 rounded text-[9px] font-black tracking-widest border ${isActive
                    ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
                    : 'bg-red-500/10 border-red-500/20 text-red-400'
                    }`}>
                    {isActive ? 'ACTIVE' : 'OFFLINE'}
                  </div>
                </div>
              </div>

              {/* Frequency Selector */}
              <div className={`flex flex-wrap gap-1.5 ${compact ? 'mb-2' : 'mb-4'} p-2 bg-black/20 rounded-xl border border-white/5`}>
                {activeFreqs.length > 0 ? (
                  activeFreqs.map(f => (
                    <button
                      key={f}
                      onClick={() => setSelectedFreqs(prev => ({ ...prev, [station.station_id]: f }))}
                      className={`text-[10px] px-2.5 py-1 rounded-lg font-bold transition-all ${currentFreq === f
                        ? 'bg-cyan-600 text-white shadow-glow-cyan-sm translate-y-[-1px]'
                        : 'bg-white/5 text-gray-500 hover:bg-white/10 hover:text-gray-300'
                        }`}
                    >
                      {(f / 1e6).toFixed(3)} MHz
                    </button>
                  ))
                ) : (
                  <span className="text-[10px] text-gray-600 uppercase tracking-widest p-1 data-stream">Searching Spectrum...</span>
                )}
              </div>

              {activeBearing && !compact && (
                <div className="space-y-4 animate-premium-in">
                  {/* Metric Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div className="bg-white/[0.03] border border-white/5 p-2 rounded-xl text-center">
                      <div className="hud-label mb-1">Bearing</div>
                      <div className="text-sm font-mono font-black text-cyan-400 data-readout">{activeBearing.radioBearing.toFixed(1)}°</div>
                    </div>
                    <div className="bg-white/[0.03] border border-white/5 p-2 rounded-xl text-center">
                      <div className="hud-label mb-1">Power</div>
                      <div className="text-sm font-mono font-black text-emerald-400" style={{ textShadow: '0 0 12px rgba(52,211,153,0.5)' }}>{activeBearing.power.toFixed(1)} <span className="text-[10px] text-gray-600">dB</span></div>
                    </div>
                  </div>

                  {/* Confidence Monitor */}
                  <div>
                    <div className="flex items-center justify-between text-[10px] font-bold mb-1.5">
                      <span className="text-gray-500 tracking-widest uppercase">Confidence</span>
                      <span className={`${getConfidenceTextColor(activeBearing.confidence)} tracking-widest`}>
                        {getConfidenceLabel(activeBearing.confidence).toUpperCase()}
                      </span>
                    </div>
                    <div className="w-full bg-black/40 rounded-full h-1 border border-white/5">
                      <div
                        className={`h-1 rounded-full transition-all duration-700 ${getConfidenceColor(activeBearing.confidence)}`}
                        style={{
                          width: `${Math.min(100, (activeBearing.confidence / 50) * 100)}%`,
                          boxShadow: `0 0 12px currentColor, 0 0 4px currentColor`
                        }}
                      />
                    </div>
                  </div>

                  {/* DOA Visualizer */}
                  <div className="bg-black/30 rounded-2xl p-4 border border-white/5 relative overflow-hidden">
                    {/* Subtle glow behind active bars */}
                    <div className="absolute inset-0 bg-gradient-to-t from-cyan-500/[0.02] to-transparent pointer-events-none" />
                    <div className="flex items-end justify-center h-16 gap-[1px] relative z-10">
                      {Array.from({ length: 90 }, (_, i) => {
                        const angle = i * 4;
                        const doaValue = activeBearing.doaArray[angle] || 0;
                        const height = Math.max(4, doaValue * 100);
                        const isMain = Math.abs(angle - activeBearing.radioBearing) < 10;

                        return (
                          <div
                            key={i}
                            className={`w-[2px] rounded-full transition-all duration-500 ${isMain ? 'bg-cyan-400' : 'bg-gray-800'}`}
                            style={{
                              height: `${height}%`,
                              opacity: isMain ? 1 : 0.3,
                              boxShadow: isMain ? '0 0 6px rgba(34, 211, 238, 0.4)' : 'none'
                            }}
                          />
                        );
                      })}
                    </div>
                    <div className="flex justify-between text-[8px] text-gray-700 font-black mt-3 uppercase tracking-widest relative z-10">
                      <span>0°</span>
                      <span>180°</span>
                      <span>360°</span>
                    </div>
                  </div>

                  {/* Tracking Note */}
                  <div className="flex items-center gap-2 bg-cyan-500/5 border border-cyan-500/10 p-2 rounded-xl">
                    <Activity size={12} className="text-cyan-500 glow-pulse" />
                    <span className="text-[9px] font-bold text-gray-500 uppercase tracking-widest">
                      Real-time stream verified
                    </span>
                  </div>
                </div>
              )}

              {(!activeBearing || compact) && (
                <div className="text-center py-6 bg-black/20 rounded-2xl border border-white/5">
                  <div className="inline-block mb-2">
                    <Clock size={20} className="text-gray-700" />
                  </div>
                  <div className="text-[10px] font-black text-gray-600 uppercase tracking-widest header-font">
                    Standby Mode
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

    </div>
  );
};

export default StationPanel;
