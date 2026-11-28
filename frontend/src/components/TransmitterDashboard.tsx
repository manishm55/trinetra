import React, { useState, useEffect, useCallback } from 'react';
import { apiUrl } from '../utils/api';
import { Radio, Clock, TrendingUp, Crosshair, ChevronDown, ChevronUp, RefreshCw } from 'lucide-react';

interface TransmitterDashboardProps {
  token: string;
  onSelectTransmitter?: (freq: number, location: { latitude: number; longitude: number }) => void;
  onTrailsLoaded?: (trails: any[]) => void;
}

const FREQ_BANDS = [
  { label: 'All', min: 0, max: 300e9 },
  { label: 'HF', min: 3e6, max: 30e6 },
  { label: 'VHF', min: 30e6, max: 300e6 },
  { label: 'UHF', min: 300e6, max: 3e9 },
  { label: 'SHF', min: 3e9, max: 30e9 },
];

const TransmitterDashboard: React.FC<TransmitterDashboardProps> = ({ token, onSelectTransmitter, onTrailsLoaded }) => {
  const [transmitters, setTransmitters] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedBand, setSelectedBand] = useState(0);
  const [minConfidence, setMinConfidence] = useState(0);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [trails, setTrails] = useState<any[]>([]);
  const [trailsLoading, setTrailsLoading] = useState(false);
  const [timeRange, setTimeRange] = useState<'1h' | '6h' | '24h' | '7d'>('1h');

  const headers = { 'Authorization': `Bearer ${token}` };
  const band = FREQ_BANDS[selectedBand];

  const fetchTransmitters = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (minConfidence > 0) params.set('minConfidence', String(minConfidence));
      if (selectedBand > 0) {
        params.set('freqMin', String(band.min));
        params.set('freqMax', String(band.max));
      }
      const res = await fetch(apiUrl(`/api/transmitters/active?${params}`), { headers });
      const data = await res.json();
      if (data.success) setTransmitters(data.transmitters || []);
    } catch (e) {
      console.error('Failed to fetch transmitters:', e);
    } finally {
      setLoading(false);
    }
  }, [token, selectedBand, minConfidence]);

  const fetchTrails = useCallback(async () => {
    setTrailsLoading(true);
    try {
      const rangeMs = { '1h': 3600000, '6h': 21600000, '24h': 86400000, '7d': 604800000 }[timeRange];
      const params = new URLSearchParams({
        startTime: String(Date.now() - rangeMs),
        endTime: String(Date.now()),
        limit: '3000'
      });
      if (selectedBand > 0) {
        params.set('freqMin', String(band.min));
        params.set('freqMax', String(band.max));
      }
      const res = await fetch(apiUrl(`/api/analytics/transmitter-history?${params}`), { headers });
      const data = await res.json();
      if (data.success) {
        setTrails(data.trails || []);
        if (onTrailsLoaded) onTrailsLoaded(data.trails || []);
      }
    } catch (e) {
      console.error('Failed to fetch trails:', e);
    } finally {
      setTrailsLoading(false);
    }
  }, [token, timeRange, selectedBand]);

  useEffect(() => {
    fetchTransmitters();
    const interval = setInterval(fetchTransmitters, 5000);
    return () => clearInterval(interval);
  }, [fetchTransmitters]);

  useEffect(() => { fetchTrails(); }, [fetchTrails]);

  const getConfidenceColor = (c: number) => {
    if (c >= 20) return 'text-emerald-400';
    if (c >= 5) return 'text-amber-400';
    return 'text-red-400';
  };

  const getConfidenceBg = (c: number) => {
    if (c >= 20) return 'bg-emerald-500';
    if (c >= 5) return 'bg-amber-500';
    return 'bg-red-500';
  };

  const getFreqColor = (freq: number) => {
    const hue = (freq / 1e6 * 37) % 360;
    return `hsl(${hue}, 70%, 60%)`;
  };

  return (
    <div className="w-full h-full flex flex-col overflow-hidden">
      {/* Header */}
      <div className="p-4 border-b border-white/10">
        <div className="flex items-center gap-2 mb-3">
          <Crosshair className="text-cyan-400 glow-pulse" size={16} />
          <h2 className="text-xs font-black text-white tracking-[0.2em] uppercase header-font">Transmitter Tracking</h2>
          <span className="ml-auto text-[9px] font-mono text-gray-500 bg-white/5 px-2 py-0.5 rounded-full">
            {transmitters.length} active
          </span>
        </div>

        {/* Band Filter */}
        <div className="flex flex-wrap gap-1 mb-3">
          {FREQ_BANDS.map((b, i) => (
            <button
              key={b.label}
              onClick={() => setSelectedBand(i)}
              className={`text-[10px] px-2.5 py-1 rounded-lg font-bold transition-all ${
                selectedBand === i
                  ? 'bg-cyan-600 text-white shadow-lg shadow-cyan-900/40'
                  : 'bg-white/5 text-gray-500 hover:bg-white/10 hover:text-gray-300'
              }`}
            >
              {b.label}
            </button>
          ))}
        </div>

        {/* Confidence Slider */}
        <div className="flex flex-col gap-1.5 min-w-[120px]">
          <span className="text-[9px] text-gray-500 font-bold uppercase tracking-widest pl-1">Min Conf</span>
          <div className="flex items-center gap-3 bg-black/30 border border-white/5 px-3 py-1.5 rounded-xl">
            <input
              type="range" min={0} max={200} value={minConfidence}
              onChange={(e) => setMinConfidence(Number(e.target.value))}
              className="flex-1 accent-cyan-500 h-1 bg-white/10 rounded-full appearance-none cursor-pointer"
            />
            <span className="text-[10px] text-cyan-400 font-mono w-8 text-right">{minConfidence}</span>
          </div>
        </div>
      </div>

      {/* Trail Time Range */}
      <div className="px-4 py-2 border-b border-white/5 flex items-center gap-2">
        <Clock size={12} className="text-gray-500" />
        <span className="text-[9px] text-gray-500 font-bold uppercase tracking-wider">Trail:</span>
        {(['1h', '6h', '24h', '7d'] as const).map(r => (
          <button
            key={r}
            onClick={() => setTimeRange(r)}
            className={`text-[10px] px-2 py-0.5 rounded font-bold transition-all ${
              timeRange === r ? 'bg-purple-600/50 text-purple-300' : 'bg-white/5 text-gray-500 hover:bg-white/10'
            }`}
          >
            {r}
          </button>
        ))}
        <button onClick={fetchTrails} className="ml-auto text-gray-500 hover:text-white transition-colors">
          <RefreshCw size={12} className={trailsLoading ? 'animate-spin' : ''} />
        </button>
      </div>

      {/* Transmitter List */}
      <div className="flex-1 overflow-y-auto custom-scrollbar p-4 space-y-2">
        {loading ? (
          <div className="text-center py-12">
            <RefreshCw className="animate-spin mx-auto text-gray-600 mb-2" size={24} />
            <span className="text-[10px] text-gray-600 uppercase tracking-widest">Scanning Spectrum...</span>
          </div>
        ) : transmitters.length === 0 ? (
          <div className="text-center py-12">
            <Radio className="mx-auto text-gray-700 mb-3" size={32} />
            <p className="text-xs text-gray-600 font-bold uppercase tracking-wider">No Active Transmitters</p>
            <p className="text-[10px] text-gray-700 mt-1">Waiting for bearings from 2+ stations</p>
          </div>
        ) : (
          transmitters.map((tx, idx) => {
            const txId = `${tx.frequency}-${idx}`;
            const isExpanded = expandedId === txId;
            // Find the most recent trail for this frequency
            const trail = trails
              .filter(t => t.frequency === tx.frequency)
              .sort((a, b) => b.lastSeen - a.lastSeen)[0];

            return (
              <div
                key={txId}
                className="glass-card mb-2"
              >
                <button
                  className="w-full p-3 flex items-center gap-3 text-left"
                  onClick={() => {
                    setExpandedId(isExpanded ? null : txId);
                    if (onSelectTransmitter) onSelectTransmitter(tx.frequency, tx.estimatedLocation);
                  }}
                >
                  {/* Freq indicator */}
                  <div
                    className="w-2 h-2 rounded-full shrink-0 glow-pulse"
                    style={{ backgroundColor: getFreqColor(tx.frequency), boxShadow: `0 0 12px ${getFreqColor(tx.frequency)}` }}
                  />

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-mono font-black text-white">{tx.frequencyMHz} <span className="text-gray-500 text-[10px]">MHz</span></span>
                      {transmitters.filter(t => t.frequency === tx.frequency).length > 1 && (
                        <span className="text-[8px] bg-blue-500/20 text-blue-400 px-1 py-0.5 rounded uppercase font-black">E-{idx + 1}</span>
                      )}
                      <span className={`text-[9px] font-bold ${getConfidenceColor(tx.confidence)}`}>
                        {tx.confidence.toFixed(1)}
                      </span>
                    </div>
                    <div className="text-[9px] text-gray-500 font-mono">
                      {tx.stationCount} stations · {tx.errorRadius.toFixed(0)}m
                    </div>
                  </div>

                  <div className="flex flex-col items-end gap-1">
                    <div className={`w-12 h-1 rounded-full ${getConfidenceBg(tx.confidence)} opacity-60`} />
                    <span className="text-[8px] text-gray-600">
                      {Math.round((Date.now() - tx.lastSeen) / 1000)}s ago
                    </span>
                  </div>

                  {isExpanded ? <ChevronUp size={14} className="text-gray-500" /> : <ChevronDown size={14} className="text-gray-500" />}
                </button>

                {isExpanded && (
                  <div className="px-3 pb-3 border-t border-white/5 pt-2 space-y-2 animate-in fade-in slide-in-from-top-1">
                    <div className="grid grid-cols-2 gap-2">
                      <div className="bg-white/5 border border-white/5 p-2 rounded-xl text-center">
                        <div className="text-[8px] text-gray-500 font-bold uppercase tracking-widest mb-1">Latitude</div>
                        <div className="text-xs font-mono text-cyan-400 drop-shadow-[0_0_8px_rgba(34,211,238,0.8)] neon-text">{tx.estimatedLocation.latitude.toFixed(5)}</div>
                      </div>
                      <div className="bg-white/5 border border-white/5 p-2 rounded-xl text-center">
                        <div className="text-[8px] text-gray-500 font-bold uppercase tracking-widest mb-1">Longitude</div>
                        <div className="text-xs font-mono text-cyan-400 drop-shadow-[0_0_8px_rgba(34,211,238,0.8)] neon-text">{tx.estimatedLocation.longitude.toFixed(5)}</div>
                      </div>
                      <div className="bg-white/5 border border-white/5 p-2 rounded-xl text-center">
                        <div className="text-[8px] text-gray-500 font-bold uppercase tracking-widest mb-1">Confidence</div>
                        <div className={`text-xs font-mono font-bold ${getConfidenceColor(tx.confidence)}`}>
                          {tx.confidence.toFixed(2)}
                        </div>
                      </div>
                      <div className="bg-white/5 border border-white/5 p-2 rounded-xl text-center">
                        <div className="text-[8px] text-gray-500 font-bold uppercase tracking-widest mb-1">Error</div>
                        <div className="text-xs font-mono text-orange-400 drop-shadow-[0_0_8px_rgba(251,146,60,0.8)]">{tx.errorRadius.toFixed(0)}m</div>
                      </div>
                    </div>

                    {trail && trail.points.length > 0 && (
                      <div className="bg-black/20 p-2 rounded-lg flex items-center gap-2">
                        <TrendingUp size={12} className="text-purple-400" />
                        <span className="text-[9px] text-gray-400">
                          <span className="font-bold text-purple-400">{trail.points.length}</span> historical positions in {timeRange}
                        </span>
                      </div>
                    )}

                    <div className="flex flex-wrap gap-1">
                      {tx.stationsUsed.map((sid: number) => (
                        <span key={sid} className="text-[8px] bg-white/5 text-gray-400 px-1.5 py-0.5 rounded font-mono">
                          STA-{sid}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};

export default TransmitterDashboard;
