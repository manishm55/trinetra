import React, { useState, useEffect } from 'react';
import { X, FileText, Activity, Radio, MapPin, Download, TrendingUp, Clock, AlertCircle } from 'lucide-react';
import { apiUrl } from '../utils/api';

interface MissionSummaryData {
    sessionDurationMs: number;
    totalDetections: number;
    peakActivityHour: string | null;
    topFrequencies: Array<{ frequency: number; count: number }>;
    averageConfidence: number;
    confidenceDistribution: {
        low: number;
        medium: number;
        high: number;
    };
    spatialBoundingBox: {
        minLat: number;
        maxLat: number;
        minLon: number;
        maxLon: number;
    } | null;
    spatialConcentration: {
        centroidLat: number;
        centroidLon: number;
        cep95: number;
    } | null;
    temporalIntensity: Array<{
        time: string;
        count: number;
    }>;
    stationParticipation: Array<{
        stationId: number;
        stationName: string;
        hitPercentage: number;
    }>;
}

interface MissionSummaryProps {
    isOpen: boolean;
    onClose: () => void;
    token: string;
    startTime: number;
    endTime: number;
}

const MissionSummary: React.FC<MissionSummaryProps> = ({ isOpen, onClose, token, startTime, endTime }) => {
    const [summary, setSummary] = useState<MissionSummaryData | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (isOpen) {
            fetchSummary();
        }
    }, [isOpen, startTime, endTime, token]);

    const fetchSummary = async () => {
        setLoading(true);
        setError(null);
        try {
            const res = await fetch(apiUrl(`/api/reports/mission-summary?start=${startTime}&end=${endTime}`), {
                headers: { 'Authorization': `Bearer ${token}` }
            });
            if (!res.ok) throw new Error('Failed to fetch mission summary');
            const data = await res.json();
            setSummary(data);
        } catch (err: any) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    };

    if (!isOpen) return null;

    const formatDuration = (ms: number) => {
        if (ms < 0) ms = 0;
        const hours = Math.floor(ms / (1000 * 60 * 60));
        const minutes = Math.floor((ms % (1000 * 60 * 60)) / (1000 * 60));
        return `${hours}h ${minutes}m`;
    };

    const maxIntensity = summary ? Math.max(...summary.temporalIntensity.map(i => i.count), 1) : 1;

    return (
        <div className="fixed inset-0 z-[2100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <div className="relative w-full max-w-3xl bg-gray-900 border border-white/10 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
                {/* Header */}
                <div className="flex items-center justify-between p-6 border-b border-white/5 bg-white/5">
                    <div className="flex items-center gap-3">
                        <div className="p-2 bg-amber-500/20 rounded-lg">
                            <FileText className="text-amber-400" size={20} />
                        </div>
                        <div>
                            <h2 className="text-lg font-bold text-white tracking-tight">Executive Mission Summary</h2>
                            <p className="text-[10px] text-gray-500 font-medium uppercase tracking-[0.2em]">Command Briefing</p>
                        </div>
                    </div>
                    <button onClick={onClose} className="p-2 hover:bg-white/5 rounded-xl text-gray-400 hover:text-white transition-all">
                        <X size={20} />
                    </button>
                </div>

                {/* Content */}
                <div className="flex-1 overflow-y-auto p-6 space-y-8 custom-scrollbar">
                    {loading ? (
                        <div className="flex flex-col items-center justify-center py-20 space-y-4">
                            <Activity className="animate-spin text-amber-500" size={32} />
                            <p className="text-sm text-gray-500 animate-pulse uppercase tracking-[0.2em]">Synthesizing Intelligence...</p>
                        </div>
                    ) : error ? (
                        <div className="flex items-center gap-3 p-4 bg-red-500/10 border border-red-500/20 rounded-xl text-red-400 text-sm">
                            <AlertCircle size={20} />
                            <span>{error}</span>
                        </div>
                    ) : summary ? (
                        <>
                            {/* Key Stats Grid */}
                            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                                <div className="p-4 bg-white/5 border border-white/5 rounded-xl">
                                    <div className="flex items-center gap-2 text-gray-500 mb-1">
                                        <Activity size={14} />
                                        <span className="text-[10px] uppercase font-bold tracking-wider">Total Hits</span>
                                    </div>
                                    <div className="text-xl font-bold text-white">{summary.totalDetections.toLocaleString()}</div>
                                </div>
                                <div className="p-4 bg-white/5 border border-white/5 rounded-xl">
                                    <div className="flex items-center gap-2 text-gray-500 mb-1">
                                        <Clock size={14} />
                                        <span className="text-[10px] uppercase font-bold tracking-wider">Duration</span>
                                    </div>
                                    <div className="text-xl font-bold text-white">{formatDuration(summary.sessionDurationMs)}</div>
                                </div>
                                <div className="p-4 bg-white/5 border border-white/5 rounded-xl">
                                    <div className="flex items-center gap-2 text-gray-500 mb-1">
                                        <TrendingUp size={14} />
                                        <span className="text-[10px] uppercase font-bold tracking-wider">Avg Conf.</span>
                                    </div>
                                    <div className="text-xl font-bold text-white">{summary.averageConfidence.toFixed(1)}%</div>
                                </div>
                                <div className="p-4 bg-white/5 border border-white/5 rounded-xl">
                                    <div className="flex items-center gap-2 text-gray-500 mb-1">
                                        <MapPin size={14} />
                                        <span className="text-[10px] uppercase font-bold tracking-wider">Peak Hour</span>
                                    </div>
                                    <div className="text-xl font-bold text-white">{summary.peakActivityHour || 'N/A'}</div>
                                </div>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                                {/* Left Column: Signal & Participation */}
                                <div className="space-y-8">
                                    {/* Section: Signal Landscape */}
                                    <div className="space-y-4">
                                        <h3 className="text-xs font-black text-gray-400 uppercase tracking-[0.2em] border-l-2 border-amber-500 pl-3">Signal Spectrum Analysis</h3>
                                        <div className="space-y-3">
                                            {summary.topFrequencies.map((f, i) => (
                                                <div key={i} className="flex items-center gap-3">
                                                    <div className="text-[10px] font-mono text-amber-400 w-20">{(f.frequency / 1e6).toFixed(3)} MHz</div>
                                                    <div className="flex-1 h-2 bg-white/5 rounded-full overflow-hidden">
                                                        <div 
                                                            className="h-full bg-gradient-to-r from-amber-600 to-amber-400 transition-all duration-1000"
                                                            style={{ width: `${(f.count / summary.totalDetections) * 100}%` }}
                                                        />
                                                    </div>
                                                    <div className="text-[10px] text-gray-500 font-bold">{f.count}</div>
                                                </div>
                                            ))}
                                        </div>
                                    </div>

                                    {/* Section: Confidence Quality */}
                                    <div className="space-y-4">
                                        <h3 className="text-xs font-black text-gray-400 uppercase tracking-[0.2em] border-l-2 border-blue-500 pl-3">Detection Quality Profile</h3>
                                        <div className="p-4 bg-white/[0.02] border border-white/5 rounded-xl space-y-4">
                                            <div className="flex h-3 rounded-full overflow-hidden bg-white/5">
                                                <div className="bg-emerald-500 h-full" style={{ width: `${(summary.confidenceDistribution.high / summary.totalDetections) * 100}%` }} />
                                                <div className="bg-amber-500 h-full" style={{ width: `${(summary.confidenceDistribution.medium / summary.totalDetections) * 100}%` }} />
                                                <div className="bg-red-500 h-full" style={{ width: `${(summary.confidenceDistribution.low / summary.totalDetections) * 100}%` }} />
                                            </div>
                                            <div className="grid grid-cols-3 gap-2">
                                                <div className="text-center">
                                                    <div className="text-[10px] text-emerald-500 font-bold uppercase mb-1">High Accuracy</div>
                                                    <div className="text-xs text-white font-mono">{((summary.confidenceDistribution.high / summary.totalDetections) * 100).toFixed(0)}%</div>
                                                </div>
                                                <div className="text-center border-x border-white/5">
                                                    <div className="text-[10px] text-amber-500 font-bold uppercase mb-1">Standard</div>
                                                    <div className="text-xs text-white font-mono">{((summary.confidenceDistribution.medium / summary.totalDetections) * 100).toFixed(0)}%</div>
                                                </div>
                                                <div className="text-center">
                                                    <div className="text-[10px] text-red-500 font-bold uppercase mb-1">Low Confidence</div>
                                                    <div className="text-xs text-white font-mono">{((summary.confidenceDistribution.low / summary.totalDetections) * 100).toFixed(0)}%</div>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                {/* Right Column: Trends & Precision */}
                                <div className="space-y-8">
                                    {/* Section: Temporal Intensity */}
                                    <div className="space-y-4">
                                        <h3 className="text-xs font-black text-gray-400 uppercase tracking-[0.2em] border-l-2 border-purple-500 pl-3">Mission Intensity Trend</h3>
                                        <div className="h-24 flex items-end gap-1 px-1">
                                            {summary.temporalIntensity.map((t, i) => (
                                                <div 
                                                    key={i} 
                                                    className="flex-1 bg-purple-500/40 rounded-t-sm hover:bg-purple-500 transition-all cursor-crosshair group relative"
                                                    style={{ height: `${(t.count / maxIntensity) * 100}%` }}
                                                >
                                                    <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 px-2 py-1 bg-gray-800 text-[8px] text-white rounded hidden group-hover:block whitespace-nowrap z-10 border border-white/10 uppercase tracking-tighter">
                                                        {t.time}: {t.count} hits
                                                    </div>
                                                </div>
                                            ))}
                                            {summary.temporalIntensity.length === 0 && (
                                                <div className="w-full h-full flex items-center justify-center text-[10px] text-gray-600 font-medium uppercase italic">Insufficient Trend Data</div>
                                            )}
                                        </div>
                                    </div>

                                    {/* Section: Spatial Concentration */}
                                    <div className="space-y-4">
                                        <h3 className="text-xs font-black text-gray-400 uppercase tracking-[0.2em] border-l-2 border-red-500 pl-3">Targeting Precision (CEP95)</h3>
                                        <div className="p-4 bg-red-500/5 border border-red-500/10 rounded-xl">
                                            <div className="flex items-center justify-between mb-4">
                                                <div>
                                                    <div className="text-[10px] text-gray-500 uppercase font-black tracking-widest mb-1">Focus Radius</div>
                                                    <div className="text-2xl font-bold text-white font-mono">
                                                        {summary.spatialConcentration ? summary.spatialConcentration.cep95.toFixed(0) : '0'}
                                                        <span className="text-xs text-red-400 ml-1">m</span>
                                                    </div>
                                                </div>
                                                <div className="w-12 h-12 rounded-full border-2 border-red-500/30 flex items-center justify-center">
                                                    <div className="w-3 h-3 rounded-full bg-red-500 animate-pulse shadow-[0_0_10px_rgba(239,68,68,0.5)]" />
                                                </div>
                                            </div>
                                            <p className="text-[10px] text-red-200/50 leading-tight">
                                                95% of all signals were localized within this radius of the mission centroid. 
                                                {summary.spatialConcentration && summary.spatialConcentration.cep95 < 100 ? ' High precision fix noted.' : ' Wide area dispersion observed.'}
                                            </p>
                                        </div>
                                    </div>
                                </div>
                            </div>

                            {/* Section: Station Participation */}
                            <div className="space-y-4">
                                <h3 className="text-xs font-black text-gray-400 uppercase tracking-[0.2em] border-l-2 border-emerald-500 pl-3">Sensor Engagement Scorecards</h3>
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                                    {summary.stationParticipation.map((s, i) => (
                                        <div key={i} className="p-3 bg-white/[0.02] border border-white/5 rounded-xl hover:bg-white/[0.04] transition-colors">
                                            <div className="flex items-center justify-between mb-2">
                                                <div className="flex items-center gap-2">
                                                    <Radio size={12} className="text-emerald-400" />
                                                    <span className="text-xs font-bold text-white truncate max-w-[100px]">{s.stationName}</span>
                                                </div>
                                                <span className="text-[10px] font-mono text-emerald-500">{s.hitPercentage.toFixed(1)}%</span>
                                            </div>
                                            <div className="h-1 bg-white/5 rounded-full overflow-hidden">
                                                <div 
                                                    className="h-full bg-emerald-500 transition-all duration-1000"
                                                    style={{ width: `${s.hitPercentage}%` }}
                                                />
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>

                            {/* Conclusion */}
                            <div className="p-6 bg-gradient-to-br from-amber-500/20 to-amber-900/10 border border-amber-500/20 rounded-2xl shadow-xl shadow-amber-900/10">
                                <div className="flex items-start gap-4">
                                    <div className="p-2 bg-amber-500 rounded-xl">
                                        <TrendingUp className="text-black" size={24} />
                                    </div>
                                    <div>
                                        <h4 className="text-xs font-black text-amber-500 uppercase tracking-[0.2em] mb-2">Operational Command Conclusion</h4>
                                        <p className="text-sm text-amber-100/80 leading-relaxed font-medium">
                                            Mission profile indicates <span className="text-white font-bold">{summary.totalDetections > 500 ? 'high-intensity saturated' : 'standard tactical'}</span> activity 
                                            peaking at <span className="text-white font-bold">{summary.peakActivityHour || 'variable'}</span>. Signal stability analysis suggests a 
                                            <span className="text-white font-bold">{summary.spatialConcentration && summary.spatialConcentration.cep95 < 200 ? ' highly localized ' : ' distributed '}</span> 
                                            emitter pattern with an average geolocation confidence of <span className="text-white font-bold">{summary.averageConfidence.toFixed(1)}%</span>. 
                                            {summary.stationParticipation.length >= 3 ? ' Multi-station cross-verification was achieved across the deployment grid.' : ' Limited station triangulation likely affected overall fix quality.'}
                                        </p>
                                    </div>
                                </div>
                            </div>
                        </>
                    ) : null}
                </div>

                {/* Footer */}
                <div className="p-6 border-t border-white/5 flex gap-3">
                    <button 
                         onClick={() => window.print()}
                         className="flex-1 py-3 px-4 bg-white/5 hover:bg-white/10 text-white rounded-xl font-bold uppercase tracking-widest text-[10px] transition-all flex items-center justify-center gap-2"
                    >
                        <Download size={14} /> Export Technical Detail
                    </button>
                    <button 
                        onClick={onClose}
                        className="flex-1 py-3 px-4 bg-amber-600 hover:bg-amber-500 text-white rounded-xl font-bold uppercase tracking-widest text-[10px] transition-all shadow-lg shadow-amber-900/40"
                    >
                        Close Briefing
                    </button>
                </div>
            </div>
        </div>
    );
};

export default MissionSummary;
