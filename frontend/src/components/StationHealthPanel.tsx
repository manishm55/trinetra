import React, { useState, useEffect, useCallback, useRef } from 'react';
import { apiUrl } from '../utils/api';
import { Activity, Wifi, WifiOff, AlertTriangle, RefreshCw, ChevronDown, ChevronUp, X } from 'lucide-react';

interface StationHealthPanelProps {
  token: string;
  isOpen: boolean;
  onClose: () => void;
}

const StationHealthPanel: React.FC<StationHealthPanelProps> = ({ token, isOpen, onClose }) => {
  const [healthData, setHealthData] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedStation, setExpandedStation] = useState<number | null>(null);
  const [historyData, setHistoryData] = useState<any[]>([]);
  const [histLoading, setHistLoading] = useState(false);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const fetchHealth = useCallback(async () => {
    try {
      const res = await fetch(apiUrl('/api/stations/health'), {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await res.json();
      if (data.success) setHealthData(data.stations || []);
    } catch (e) {
      console.error('Failed to fetch health:', e);
    } finally {
      setLoading(false);
    }
  }, [token]);

  const fetchHistory = useCallback(async (stationId: number) => {
    setHistLoading(true);
    try {
      const res = await fetch(apiUrl(`/api/stations/${stationId}/health-history?limit=100`), {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await res.json();
      if (data.success) setHistoryData(data.history || []);
    } catch (e) {
      console.error('Failed to fetch health history:', e);
    } finally {
      setHistLoading(false);
    }
  }, [token]);

  useEffect(() => {
    if (!isOpen) {
      if (intervalRef.current) { clearInterval(intervalRef.current); intervalRef.current = null; }
      return;
    }
    setLoading(true);
    fetchHealth();
    intervalRef.current = setInterval(fetchHealth, 5000);
    return () => { if (intervalRef.current) { clearInterval(intervalRef.current); intervalRef.current = null; } };
  }, [isOpen, fetchHealth]);

  useEffect(() => {
    if (expandedStation !== null) fetchHistory(expandedStation);
  }, [expandedStation, fetchHistory]);

  if (!isOpen) return null;

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'online': return <Wifi size={14} className="text-green-400" />;
      case 'degraded': return <AlertTriangle size={14} className="text-yellow-400" />;
      case 'offline': return <WifiOff size={14} className="text-red-400" />;
      default: return <Activity size={14} className="text-gray-500" />;
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'online': return 'border-green-500/30 bg-green-500/5';
      case 'degraded': return 'border-yellow-500/30 bg-yellow-500/5';
      case 'offline': return 'border-red-500/30 bg-red-500/5';
      default: return 'border-gray-600/30 bg-gray-600/5';
    }
  };

  const getStatusBadge = (status: string) => {
    const colors: Record<string, string> = {
      online: 'bg-green-500/20 text-green-400 border-green-500/30',
      degraded: 'bg-yellow-500/20 text-yellow-400 border-yellow-500/30',
      offline: 'bg-red-500/20 text-red-400 border-red-500/30',
      unknown: 'bg-gray-500/20 text-gray-400 border-gray-500/30'
    };
    return colors[status] || colors.unknown;
  };

  const onlineCnt = healthData.filter(s => s.status === 'online').length;
  const degradedCnt = healthData.filter(s => s.status === 'degraded').length;
  const offlineCnt = healthData.filter(s => s.status === 'offline').length;

  const handleManualRefresh = () => {
    setLoading(true);
    fetchHealth();
  };

  return (
    <div className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className="bg-gray-900 border border-gray-700 rounded-2xl shadow-2xl w-full max-w-2xl max-h-[80vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="p-5 border-b border-gray-700 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Activity className="text-cyan-400" size={20} />
            <h2 className="text-sm font-black text-white uppercase tracking-[0.15em]">Station Health Monitor</h2>
            <span className="text-[9px] text-gray-500 bg-white/5 px-2 py-0.5 rounded-full font-mono">Auto 5s</span>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-white transition-colors p-1 rounded-lg hover:bg-white/10">
            <X size={18} />
          </button>
        </div>

        {/* Summary Bar */}
        <div className="px-5 py-3 border-b border-gray-800 flex items-center gap-4">
          <div className="flex items-center gap-1.5">
            <div className="w-2 h-2 rounded-full bg-green-500" />
            <span className="text-[10px] font-bold text-gray-400">{onlineCnt} Online</span>
          </div>
          <div className="flex items-center gap-1.5">
            <div className="w-2 h-2 rounded-full bg-yellow-500" />
            <span className="text-[10px] font-bold text-gray-400">{degradedCnt} Degraded</span>
          </div>
          <div className="flex items-center gap-1.5">
            <div className="w-2 h-2 rounded-full bg-red-500" />
            <span className="text-[10px] font-bold text-gray-400">{offlineCnt} Offline</span>
          </div>
          <button onClick={handleManualRefresh} className="ml-auto text-gray-500 hover:text-white transition-colors p-1.5 rounded-lg hover:bg-white/10">
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>

        {/* Station List */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2 custom-scrollbar">
          {loading && healthData.length === 0 ? (
            <div className="text-center py-12">
              <RefreshCw className="animate-spin mx-auto text-gray-600 mb-2" size={24} />
              <span className="text-[10px] text-gray-600 uppercase tracking-widest">Loading health data...</span>
            </div>
          ) : healthData.length === 0 ? (
            <div className="text-center py-12 text-gray-600 text-xs">No stations configured</div>
          ) : (
            healthData.map(station => {
              const isExpanded = expandedStation === station.station_id;
              return (
                <div key={station.station_id} className={`border rounded-xl overflow-hidden transition-all ${getStatusColor(station.status)}`}>
                  <button
                    className="w-full p-3 flex items-center gap-3 text-left hover:bg-white/[0.02] transition-colors"
                    onClick={() => setExpandedStation(isExpanded ? null : station.station_id)}
                  >
                    {getStatusIcon(station.status)}
                    <div className="flex-1">
                      <div className="text-xs font-bold text-white">{station.station_name || `Station ${station.station_id}`}</div>
                      <div className="text-[9px] text-gray-500 font-mono">
                        {station.timestamp ? `Last check: ${new Date(station.timestamp).toLocaleTimeString()}` : 'Never checked'}
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
                      {station.bearing_rate !== null && (
                        <div className="text-center">
                          <div className="text-[8px] text-gray-600 uppercase">Rate</div>
                          <div className="text-[10px] font-mono text-gray-300">{station.bearing_rate?.toFixed(1)}/s</div>
                        </div>
                      )}
                      {station.latency_ms !== null && (
                        <div className="text-center">
                          <div className="text-[8px] text-gray-600 uppercase">Latency</div>
                          <div className="text-[10px] font-mono text-gray-300">{station.latency_ms?.toFixed(0)}ms</div>
                        </div>
                      )}
                      <span className={`text-[9px] px-2 py-0.5 rounded-full font-bold border uppercase ${getStatusBadge(station.status)}`}>
                        {station.status}
                      </span>
                      {isExpanded ? <ChevronUp size={14} className="text-gray-500" /> : <ChevronDown size={14} className="text-gray-500" />}
                    </div>
                  </button>

                  {isExpanded && (
                    <div className="px-3 pb-3 border-t border-white/5 pt-2">
                      <div className="text-[9px] text-gray-500 font-bold uppercase tracking-wide mb-2">Recent History (last 24h)</div>
                      {histLoading ? (
                        <div className="text-center py-4">
                          <RefreshCw className="animate-spin mx-auto text-gray-600" size={16} />
                        </div>
                      ) : historyData.length === 0 ? (
                        <div className="text-center py-4 text-gray-600 text-[10px]">No history available</div>
                      ) : (
                        <div className="flex gap-0.5 h-8 items-end">
                          {historyData.slice(0, 48).reverse().map((h, i) => {
                            const color = h.status === 'online' ? 'bg-green-500' : h.status === 'degraded' ? 'bg-yellow-500' : 'bg-red-500';
                            const confidence = h.avg_confidence || 0;
                            const height = Math.max(15, Math.min(100, confidence * 2));
                            return (
                              <div
                                key={i}
                                className={`flex-1 rounded-sm ${color} opacity-70 transition-all hover:opacity-100`}
                                style={{ height: `${height}%` }}
                                title={`${new Date(h.timestamp).toLocaleTimeString()} - ${h.status} (conf: ${confidence.toFixed(1)})`}
                              />
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};

export default StationHealthPanel;
