import React, { useState, useEffect } from 'react';
import { Clock, MapPin, Radio, Zap, Activity, ChevronLeft, Loader2, List, Target } from 'lucide-react';
import { apiUrl } from '../utils/api';
import { calculateGDOP } from '../utils/triangulation_utils';

interface FixDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  onPlotOnMap?: (fix: any) => void;
  token?: string;
  fix: {
    id: number | string;
    timestamp?: number;
    eventTimestamp?: number;
    latitude: number;
    longitude: number;
    confidence: number;
    frequency?: number;
    error_radius?: number;
    ellipse_angle?: number;
    remark?: string;
    stations_used?: (number | string | { id: number; name: string })[];
    bearingLines?: any[];
    isSelfLoc?: boolean;
    qualityMetrics?: any;
    label?: string;
  } | null;
}

const FixDetailModal: React.FC<FixDetailModalProps> = ({ isOpen, onClose, onPlotOnMap, fix, token }) => {
  const [detailedFix, setDetailedFix] = useState<any | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const id = fix?.id;
    const isNumericId = typeof id === 'number' || (typeof id === 'string' && /^\d+$/.test(id));
    if (isOpen && id && token && isNumericId) {
      setIsLoading(true);
      setError(null);
      fetch(apiUrl(`/api/logs/${fix.id}`), {
        headers: { 'Authorization': `Bearer ${token}` }
      })
        .then(async res => {
          if (!res.ok) {
            if (res.status === 403) throw new Error('ACCESS_DENIED');
            throw new Error('FAILED_TO_FETCH');
          }
          return res.json();
        })
        .then(data => {
          setDetailedFix(data);
          setIsLoading(false);
        })
        .catch(err => {
          console.error('Failed to fetch fix details:', err);
          setIsLoading(false);
          setDetailedFix(null);
          setError(err.message === 'ACCESS_DENIED' ? 'Access Denied: You do not have permission to view ground-truth data for this fix.' : 'Communication Failure: Unable to retrieve high-fidelity reports.');
        });
    } else if (!isOpen) {
      setDetailedFix(null);
      setError(null);
    }
  }, [isOpen, fix?.id, token]);

  if (!isOpen || !fix) return null;

  const displayFix: any = detailedFix ? { 
    ...detailedFix, 
    ...fix, 
    bearings: detailedFix.bearings || fix.bearingLines || (fix as any).bearingMeasurements,
    label: (fix as any).label || detailedFix.label,
    isSelfLoc: fix.isSelfLoc || (fix as any).label === 'S-LOC FIX' || (detailedFix as any).label === 'S-LOC FIX'
  } : fix;
  const formatDate = (ts: number) => {
    return new Date(ts).toLocaleString();
  };

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-md flex items-start sm:items-center justify-center z-[6000] p-2 sm:p-6 overflow-y-auto custom-scrollbar">
      <div className="glass-panel w-full max-w-lg my-auto max-h-[calc(100dvh-2rem)] sm:max-h-[90vh] rounded-[1.5rem] sm:rounded-[2rem] overflow-hidden border-white/5 shadow-[0_0_100px_rgba(0,0,0,0.5)] animate-in fade-in zoom-in duration-300 flex flex-col">
        {/* Header */}
        <div className="p-6 border-b border-white/5 flex justify-between items-center bg-white/5 relative overflow-hidden">
          <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-blue-600 via-violet-600 to-emerald-600 opacity-50" />
          
          <button
            onClick={onClose}
            className="flex items-center gap-2 p-2 px-4 bg-white/10 border border-white/10 rounded-xl text-white hover:text-blue-400 hover:bg-blue-500/10 transition-all group relative z-10"
          >
            <ChevronLeft size={18} className="group-hover:-translate-x-0.5 transition-transform" />
            <span className="text-[11px] font-black uppercase tracking-widest">Back</span>
          </button>
          
          <div className="flex flex-col items-end relative z-10">
            <h2 className="text-sm font-black text-white uppercase tracking-widest leading-none">Fix Details</h2>
            <p className="text-[8px] text-gray-500 font-bold uppercase tracking-widest mt-1">
              {isLoading ? 'Decrypting Secure Data...' : error ? 'Access Restricted' : 'Intelligence Report'}
            </p>
          </div>
        </div>

        {/* Content */}
        <div className="p-6 space-y-6 overflow-y-auto flex-1 custom-scrollbar">
          {error && (
            <div className="p-4 bg-red-500/10 border border-red-500/20 rounded-2xl flex flex-col gap-2 animate-pulse">
               <div className="flex items-center gap-2 text-red-400">
                  <Activity size={16} />
                  <span className="text-[10px] font-black uppercase tracking-widest">Security Alert</span>
               </div>
               <p className="text-xs text-red-300 font-bold leading-relaxed">{error}</p>
            </div>
          )}

          <div className="flex justify-center -mt-2 mb-2">
             <button
                onClick={() => {
                   if (onPlotOnMap) onPlotOnMap(displayFix);
                }}
                className="w-full flex items-center justify-center gap-3 p-4 bg-blue-600 hover:bg-blue-500 text-white rounded-2xl transition-all shadow-xl shadow-blue-600/20 active:scale-[0.98] group"
             >
                <div className="p-2 bg-white/20 rounded-xl group-hover:rotate-12 transition-transform">
                   <MapPin size={20} />
                </div>
                <div className="flex flex-col items-start translate-x-[-2px]">
                   <span className="text-[10px] font-black uppercase tracking-[0.2em] leading-tight">Tactical Overlay</span>
                   <span className="text-[13px] font-black uppercase tracking-widest leading-none">Plot Fix on Map</span>
                </div>
             </button>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="glass-card p-3 border-white/5 flex flex-col gap-1">
              <span className="text-[9px] font-black text-gray-500 uppercase tracking-widest flex items-center gap-1.5">
                <Clock className="w-3 h-3" /> Timestamp
              </span>
              <span className="text-xs font-bold text-gray-300">{formatDate(displayFix.eventTimestamp || displayFix.timestamp || 0)}</span>
            </div>
            <div className="glass-card p-3 border-white/5 flex flex-col gap-1">
              <span className="text-[9px] font-black text-gray-500 uppercase tracking-widest flex items-center gap-1.5">
                <Zap className="w-3 h-3" /> Confidence
              </span>
              <span className={`text-xs font-black ${displayFix.confidence >= 20 ? 'text-emerald-400' : displayFix.confidence >= 5 ? 'text-amber-400' : 'text-red-400'}`}>
                {displayFix.confidence?.toFixed?.(1) || '0.0'}
              </span>
            </div>
          </div>

          <div className="glass-card p-4 border-white/5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[9px] font-black text-gray-500 uppercase tracking-widest flex items-center gap-1.5">
                <MapPin className="w-3 h-3 text-blue-400" /> Location Matrix
              </span>
              {isLoading && <Loader2 size={12} className="animate-spin text-blue-400" />}
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <span className="text-[8px] font-bold text-gray-600 uppercase block mb-1">Latitude</span>
                <span className="text-sm font-mono font-bold text-white">{(displayFix.latitude ?? displayFix.estimatedLocation?.latitude)?.toFixed?.(6) || '0.000000'}°</span>
              </div>
              <div>
                <span className="text-[8px] font-bold text-gray-600 uppercase block mb-1">Longitude</span>
                <span className="text-sm font-mono font-bold text-white">{(displayFix.longitude ?? displayFix.estimatedLocation?.longitude)?.toFixed?.(6) || '0.000000'}°</span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="glass-card p-3 border-white/5 flex flex-col gap-1">
              <span className="text-[9px] font-black text-gray-500 uppercase tracking-widest flex items-center gap-1.5">
                <Radio className="w-3 h-3 text-emerald-400" /> Frequency
              </span>
              <span className="text-xs font-bold text-gray-300">
                {displayFix.frequency ? `${(displayFix.frequency / 1e6).toFixed(3)} MHz` : 'Unknown'}
              </span>
            </div>
            <div className="glass-card p-3 border-white/5 flex flex-col gap-1">
              <span className="text-[9px] font-black text-gray-500 uppercase tracking-widest flex items-center gap-1.5">
                <Activity className="w-3 h-3 text-violet-400" /> Error Radius
              </span>
              <span className="text-xs font-bold text-gray-300">
                {displayFix.error_radius ? `${displayFix.error_radius.toFixed(1)} m` : '0.0 m'}
              </span>
            </div>
          </div>

          {/* GDOP Quality Metrics */}
          {(() => {
            let qm = displayFix.qualityMetrics || { 
              gdop: displayFix.gdop || 0, 
              crossAngle: displayFix.cross_angle || 0, 
              residualError: displayFix.residual_error || 0 
            };
            
            // Recovery Logic: If quality metrics are zero or missing but bearings are available, calculate them on-the-fly
            const bearingSource = displayFix.bearings || displayFix.bearingMeasurements || displayFix.bearingLines || [];
            if ((!qm || qm.gdop === 0) && bearingSource.length >= 2) {
              try {
                const recovered = calculateGDOP(
                  displayFix.latitude,
                  displayFix.longitude,
                  bearingSource.map((b: any) => ({
                    latitude: b.latitude || b.station_lat || b.stationLat || 0,
                    longitude: b.longitude || b.station_lon || b.stationLon || 0,
                    radioBearing: b.radioBearing || b.bearing || 0
                  }))
                );
                qm = recovered;
              } catch (e) {
                console.error('Failed to recover GDOP metrics:', e);
              }
            }

            if (!qm || qm.gdop === 0) return null;
            
            const gdopValue = qm.gdop || 0;
            const crossAngle = qm.crossAngle || 0;
            const residualError = qm.residualError || 0;
            
            const gdopRating = gdopValue < 2 ? { label: 'Excellent', color: 'text-emerald-400', bg: 'bg-emerald-500/10 border-emerald-500/20' }
              : gdopValue < 4 ? { label: 'Good', color: 'text-blue-400', bg: 'bg-blue-500/10 border-blue-500/20' }
              : gdopValue < 6 ? { label: 'Fair', color: 'text-amber-400', bg: 'bg-amber-500/10 border-amber-500/20' }
              : { label: 'Poor', color: 'text-red-400', bg: 'bg-red-500/10 border-red-500/20' };
            
            const angleRating = crossAngle >= 60 ? { label: 'Ideal', color: 'text-emerald-400' }
              : crossAngle >= 30 ? { label: 'Good', color: 'text-blue-400' }
              : crossAngle >= 15 ? { label: 'Marginal', color: 'text-amber-400' }
              : { label: 'Poor', color: 'text-red-400' };
            
            return (
              <div className={`glass-card p-4 border ${gdopRating.bg} space-y-3`}>
                <div className="flex items-center justify-between">
                  <span className="text-[9px] font-black text-gray-500 uppercase tracking-widest flex items-center gap-1.5">
                    <Activity className="w-3 h-3 text-cyan-400" /> Geometry Quality (GDOP)
                  </span>
                  <span className={`text-[8px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full ${gdopRating.bg} ${gdopRating.color}`}>
                    {gdopRating.label}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div className="flex flex-col items-center gap-1">
                    <span className={`text-lg font-black font-mono ${gdopRating.color}`}>{gdopValue.toFixed(2)}</span>
                    <span className="text-[7px] font-bold text-gray-500 uppercase tracking-widest">GDOP</span>
                  </div>
                  <div className="flex flex-col items-center gap-1">
                    <span className={`text-lg font-black font-mono ${angleRating.color}`}>{crossAngle.toFixed(1)}°</span>
                    <span className="text-[7px] font-bold text-gray-500 uppercase tracking-widest">Cross Angle</span>
                  </div>
                  <div className="flex flex-col items-center gap-1">
                    <span className="text-lg font-black font-mono text-gray-300">{residualError.toFixed(1)}°</span>
                    <span className="text-[7px] font-bold text-gray-500 uppercase tracking-widest">Residual</span>
                  </div>
                </div>
                <p className="text-[8px] text-gray-500 leading-tight italic">
                  {gdopValue < 2 ? 'Optimal station geometry — high-confidence fix.' 
                   : gdopValue < 4 ? 'Good geometry — reliable localization.'
                   : gdopValue < 6 ? 'Marginal geometry — consider adding stations or improving angles.'
                   : 'Poor geometry — near-parallel bearings. Fix may be unreliable.'}
                  {crossAngle < 15 ? ' ⚠ Minimum bearing separation below 15° threshold.' : ''}
                </p>
              </div>
            );
          })()}

          <div className="glass-card p-4 border-white/5 space-y-2">
            <span className="text-[9px] font-black text-gray-500 uppercase tracking-widest">Remark / Memo</span>
            <div className="bg-black/20 border border-white/5 rounded-xl p-3 min-h-[60px]">
              <p className="text-[11px] text-gray-400 leading-relaxed italic">
                {displayFix.remark || 'No remarks recorded for this identification.'}
              </p>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="text-[9px] font-black text-gray-500 uppercase tracking-widest flex items-center gap-1.5">
                <List className="w-3 h-3" /> Ground-Truth Linkage:
              </span>
              {isLoading && <Loader2 size={12} className="animate-spin text-blue-400" />}
            </div>
            <div className="flex flex-wrap gap-1.5 min-h-[40px] items-center">
              {isLoading ? (
                <div className="flex items-center gap-2 text-[8px] text-blue-400 font-bold uppercase animate-pulse">
                   Querying Station Repository...
                </div>
              ) : (displayFix.isSelfLoc || fix.isSelfLoc || (displayFix.label === 'S-LOC FIX')) && (displayFix.bearingLines || displayFix.bearingMeasurements) ? (
                // --- Self-Localization Reference Sources ---
                (() => {
                  const sources = (displayFix.bearingLines || displayFix.bearingMeasurements || []);
                  let refNames: string[] = [];
                  if (displayFix.participating_refs) {
                    try {
                      const parsed = typeof displayFix.participating_refs === 'string' 
                        ? JSON.parse(displayFix.participating_refs) 
                        : displayFix.participating_refs;
                      if (Array.isArray(parsed)) refNames = parsed;
                    } catch (e) {}
                  }

                  return sources.map((line: any, idx: number) => (
                  <div key={idx} className="flex flex-col gap-1 p-2 bg-emerald-500/10 border border-emerald-500/20 rounded-xl">
                    <div className="flex items-center gap-1.5 mb-1">
                      <Target className="w-2.5 h-2.5 text-emerald-400" />
                      <span className="text-[8px] font-black text-emerald-300 uppercase leading-none">
                        {line.name || line.station_name || line.stationName || refNames[idx] || `Ref ${idx + 1}`}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-[7px] font-bold text-gray-500">
                        {((typeof line.radioBearing === 'number' ? line.radioBearing : (line.bearing || 0)) % 360).toFixed(1)}°
                      </span>
                      {line.confidence !== undefined && (
                        <span className="text-[7px] font-bold text-emerald-600/50">
                          {line.confidence.toFixed(0)}c
                        </span>
                      )}
                    </div>
                  </div>
                ));
              })()
              ) : displayFix.bearings && displayFix.bearings.length > 0 ? (
                // --- Standard Hardware Bearings ---
                displayFix.bearings.map((bearing: any, idx: number) => {
                  const isUsed = Array.isArray(displayFix.stations_used) && displayFix.stations_used.length > 0 
                    ? displayFix.stations_used.includes(bearing.station_id)
                    : !bearing.is_outlier;

                  return (
                    <div 
                      key={bearing.id || idx} 
                      className={`flex flex-col gap-1 p-2.5 rounded-xl transition-all ${
                        isUsed 
                          ? 'bg-blue-500/10 border border-blue-500/30' 
                          : 'bg-red-500/10 border border-red-500/40 border-dashed opacity-85'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className={`text-[9px] font-black uppercase leading-none ${isUsed ? 'text-blue-300' : 'text-red-400'}`}>
                          {bearing.station_name}
                        </span>
                        <span className={`text-[7px] font-black px-1.5 py-0.5 rounded ${
                          isUsed ? 'bg-emerald-500/20 text-emerald-300' : 'bg-red-500/20 text-red-300 font-mono'
                        }`}>
                          {isUsed ? 'USED' : 'OUTLIER REJECTED'}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className={`text-[8px] font-mono font-bold ${isUsed ? 'text-gray-300' : 'text-red-300 line-through'}`}>
                          {bearing.radioBearing.toFixed(1)}°
                        </span>
                        <span className="text-[7px] font-bold text-gray-500">
                          ({bearing.confidence.toFixed(1)}c)
                        </span>
                      </div>
                    </div>
                  );
                })
              ) : displayFix.stations_used && displayFix.stations_used.filter((s: any) => s !== null && s !== undefined && s !== "" && s !== "undefined" && s !== "null").length > 0 ? (
                displayFix.stations_used
                  .filter((s: any) => s !== null && s !== undefined && s !== "" && s !== "undefined" && s !== "null")
                  .map((station: any, idx: number) => (
                    <span key={typeof station === 'object' ? station.id : idx} className="bg-blue-500/10 border border-blue-500/20 text-blue-300 text-[8px] font-bold px-2 py-1 rounded-lg">
                      {typeof station === 'object' ? station.name : (typeof station === 'string' ? station : `ID-${station}`)}
                    </span>
                  ))
              ) : (
                <span className="text-[8px] text-gray-600 font-bold uppercase">None Recorded</span>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default FixDetailModal;
