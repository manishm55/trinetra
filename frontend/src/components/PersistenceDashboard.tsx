import React, { useState, useEffect } from 'react';
import { X, Activity, Shield, Car, Radio, AlertCircle, RefreshCw, BarChart3, MapPin, Calendar, Clock } from 'lucide-react';
import { apiUrl } from '../utils/api';

interface SignalProfile {
    frequency: number;
    totalHits: number;
    daysActive: number;
    firstSeen: number;
    lastSeen: number;
    centroidLat: number;
    centroidLon: number;
    spatialSpreadMeters: number;
    persistenceScore: number;
    category: 'infrastructure' | 'patrol' | 'transient' | 'unknown';
}

interface PersistenceDashboardProps {
    isOpen: boolean;
    onClose: () => void;
    token: string;
}

const PersistenceDashboard: React.FC<PersistenceDashboardProps> = ({ isOpen, onClose, token }) => {
    const [profiles, setProfiles] = useState<SignalProfile[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [filter, setFilter] = useState<'all' | 'infrastructure' | 'patrol' | 'transient'>('all');

    useEffect(() => {
        if (isOpen) {
            fetchProfiles();
        }
    }, [isOpen]);

    const fetchProfiles = async () => {
        setLoading(true);
        setError(null);
        try {
            const res = await fetch(apiUrl('/api/analytics/persistence-profile'), {
                headers: { 'Authorization': `Bearer ${token}` }
            });
            if (!res.ok) throw new Error('Failed to load persistence data');
            const data = await res.json();
            setProfiles(data);
        } catch (err: any) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    };

    if (!isOpen) return null;

    const filteredProfiles = profiles.filter(p => filter === 'all' || p.category === filter);

    const getCategoryStyles = (category: string) => {
        switch (category) {
            case 'infrastructure': return { icon: <Shield size={14} />, color: 'text-blue-400', bg: 'bg-blue-500/10', border: 'border-blue-500/20', label: 'Fixed Infrastructure' };
            case 'patrol': return { icon: <Car size={14} />, color: 'text-amber-400', bg: 'bg-amber-500/10', border: 'border-amber-500/20', label: 'Mobile Patrol' };
            case 'transient': return { icon: <Radio size={14} />, color: 'text-emerald-400', bg: 'bg-emerald-500/10', border: 'border-emerald-500/20', label: 'Transient Signal' };
            default: return { icon: <Activity size={14} />, color: 'text-gray-400', bg: 'bg-white/5', border: 'border-white/10', label: 'Unclassified' };
        }
    };

    const formatDate = (timestamp: number) => {
        return new Date(timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    };

    return (
        <div className="fixed inset-0 z-[2200] flex items-center justify-center p-4 bg-black/70 backdrop-blur-md">
            <div className="relative w-full max-w-4xl bg-gray-950 border border-white/10 rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
                {/* Header */}
                <div className="flex items-center justify-between p-6 border-b border-white/5 bg-gradient-to-r from-gray-900 to-gray-950">
                    <div className="flex items-center gap-4">
                        <div className="p-3 bg-purple-500/20 rounded-2xl ring-1 ring-purple-500/30">
                            <BarChart3 className="text-purple-400" size={24} />
                        </div>
                        <div>
                            <h2 className="text-xl font-black text-white tracking-tight uppercase">Signal Persistence Profiler</h2>
                            <p className="text-[11px] text-gray-500 font-bold uppercase tracking-[0.3em]">AI-Driven Target Classification</p>
                        </div>
                    </div>
                    <div className="flex items-center gap-4">
                        <div className="flex bg-black/40 p-1 rounded-xl border border-white/5">
                            {(['all', 'infrastructure', 'patrol', 'transient'] as const).map(f => (
                                <button
                                    key={f}
                                    onClick={() => setFilter(f)}
                                    className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all ${filter === f ? 'bg-purple-600 text-white shadow-lg shadow-purple-900/40' : 'text-gray-500 hover:text-gray-300'}`}
                                >
                                    {f}
                                </button>
                            ))}
                        </div>
                        <button onClick={fetchProfiles} className="p-2.5 hover:bg-white/5 rounded-xl text-gray-400 hover:text-white transition-all ring-1 ring-white/5">
                            <RefreshCw size={18} className={loading ? 'animate-spin' : ''} />
                        </button>
                        <button onClick={onClose} className="p-2.5 hover:bg-red-500/20 rounded-xl text-gray-400 hover:text-red-400 transition-all ring-1 ring-white/5">
                            <X size={18} />
                        </button>
                    </div>
                </div>

                {/* Body */}
                <div className="flex-1 overflow-y-auto p-6 space-y-6 custom-scrollbar bg-black/20">
                    {loading ? (
                        <div className="flex flex-col items-center justify-center py-32 space-y-6">
                            <div className="relative">
                                <Activity className="animate-spin text-purple-500" size={48} />
                                <div className="absolute inset-0 animate-ping bg-purple-500/20 rounded-full" />
                            </div>
                            <p className="text-sm text-gray-500 animate-pulse font-black uppercase tracking-[0.4em]">Analyzing Recurrence Patterns...</p>
                        </div>
                    ) : error ? (
                        <div className="p-8 bg-red-500/5 border border-red-500/10 rounded-3xl flex flex-col items-center text-center space-y-4">
                            <AlertCircle className="text-red-400" size={48} />
                            <div className="space-y-1">
                                <h3 className="text-lg font-bold text-white">Analysis Interrupted</h3>
                                <p className="text-sm text-red-400/70">{error}</p>
                            </div>
                            <button onClick={fetchProfiles} className="px-6 py-2.5 bg-red-500/20 hover:bg-red-500/30 text-red-400 rounded-xl text-xs font-bold uppercase tracking-widest transition-all">Retry Computation</button>
                        </div>
                    ) : filteredProfiles.length === 0 ? (
                        <div className="flex flex-col items-center justify-center py-32 space-y-4 opacity-40">
                            <Radio size={48} className="text-gray-600" />
                            <p className="text-sm text-gray-500 font-bold uppercase tracking-widest">No matching signal profiles identified</p>
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                            {filteredProfiles.map((p, i) => {
                                const styles = getCategoryStyles(p.category);
                                return (
                                    <div key={i} className="group relative bg-gray-900/40 border border-white/5 rounded-3xl p-5 hover:bg-white/[0.04] transition-all duration-300 hover:scale-[1.02] hover:border-purple-500/30">
                                        {/* Score Indicator */}
                                        <div className="absolute top-4 right-4 flex items-center gap-1.5 px-2 py-1 bg-black/40 rounded-lg border border-white/5">
                                            <div className="w-1.5 h-1.5 rounded-full bg-purple-500" />
                                            <span className="text-[10px] font-mono font-bold text-purple-400">{p.persistenceScore.toFixed(0)}%</span>
                                        </div>

                                        <div className="space-y-4">
                                            <div className="flex items-center gap-3">
                                                <div className={`p-2.5 ${styles.bg} ${styles.color} rounded-xl border ${styles.border}`}>
                                                    {styles.icon}
                                                </div>
                                                <div>
                                                    <div className="text-lg font-mono font-bold text-white">{(p.frequency / 1e6).toFixed(3)} <span className="text-[10px] text-gray-500">MHz</span></div>
                                                    <div className={`text-[9px] font-black uppercase tracking-widest ${styles.color}`}>{styles.label}</div>
                                                </div>
                                            </div>

                                            <div className="grid grid-cols-2 gap-3 pt-2">
                                                <div className="p-3 bg-black/30 rounded-2xl border border-white/5">
                                                    <div className="flex items-center gap-2 text-gray-500 mb-1">
                                                        <Activity size={10} />
                                                        <span className="text-[8px] uppercase font-bold tracking-wider">Total Hits</span>
                                                    </div>
                                                    <div className="text-sm font-bold text-white">{p.totalHits.toLocaleString()}</div>
                                                </div>
                                                <div className="p-3 bg-black/30 rounded-2xl border border-white/5">
                                                    <div className="flex items-center gap-2 text-gray-500 mb-1">
                                                        <Calendar size={10} />
                                                        <span className="text-[8px] uppercase font-bold tracking-wider">Days Active</span>
                                                    </div>
                                                    <div className="text-sm font-bold text-white">{p.daysActive} <span className="text-[9px] text-gray-500">D</span></div>
                                                </div>
                                            </div>

                                            <div className="space-y-2">
                                                <div className="flex items-center justify-between text-[9px] uppercase tracking-tighter">
                                                    <span className="text-gray-500 font-bold">Spatial Variance</span>
                                                    <span className="text-gray-300 font-mono italic">{p.spatialSpreadMeters.toFixed(1)}m</span>
                                                </div>
                                                <div className="h-1 bg-white/5 rounded-full overflow-hidden">
                                                    <div 
                                                        className={`h-full transition-all duration-1000 ${p.spatialSpreadMeters < 100 ? 'bg-blue-500' : p.spatialSpreadMeters < 500 ? 'bg-amber-500' : 'bg-red-500'}`}
                                                        style={{ width: `${Math.min(100, (p.spatialSpreadMeters / 1000) * 100)}%` }}
                                                    />
                                                </div>
                                            </div>

                                            <div className="pt-2 border-t border-white/5 flex items-center justify-between">
                                                <div className="flex items-center gap-1.5 text-gray-500">
                                                    <Clock size={10} />
                                                    <span className="text-[8px] font-medium">Last active {formatDate(p.lastSeen)}</span>
                                                </div>
                                                <div className="flex items-center gap-1.5 text-gray-500">
                                                    <MapPin size={10} />
                                                    <span className="text-[8px] font-mono">{p.centroidLat.toFixed(4)}, {p.centroidLon.toFixed(4)}</span>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>

                {/* Footer */}
                <div className="p-6 border-t border-white/5 bg-gray-950/50 flex items-center justify-between">
                    <div className="flex items-center gap-6 text-[10px] text-gray-500 font-bold uppercase tracking-widest">
                        <div className="flex items-center gap-2">
                            <div className="w-2 h-2 rounded-full bg-blue-500" /> Infrastructure (Static)
                        </div>
                        <div className="flex items-center gap-2">
                            <div className="w-2 h-2 rounded-full bg-amber-500" /> Patrol (Mobile)
                        </div>
                        <div className="flex items-center gap-2">
                            <div className="w-2 h-2 rounded-full bg-emerald-500" /> Transient (Occasional)
                        </div>
                    </div>
                    <button 
                        onClick={onClose}
                        className="px-8 py-3 bg-purple-600 hover:bg-purple-500 text-white rounded-2xl font-black uppercase tracking-[0.2em] text-xs transition-all shadow-xl shadow-purple-900/20 active:scale-95"
                    >
                        Dismiss Matrix
                    </button>
                </div>
            </div>
        </div>
    );
};

export default PersistenceDashboard;
