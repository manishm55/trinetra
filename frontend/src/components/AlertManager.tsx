import React, { useState, useEffect, useCallback } from 'react';
import { apiUrl } from '../utils/api';
import { Bell, Plus, Trash2, X, MapPin, Radio, TrendingUp, Check, ToggleLeft, ToggleRight, AlertCircle, Eye } from 'lucide-react';
import FixDetailModal from './FixDetailModal';

interface AlertManagerProps {
  token: string;
  isOpen: boolean;
  onClose: () => void;
  onSelectRealtimeLog?: (log: any) => void;
}

const AlertManager: React.FC<AlertManagerProps> = ({ token, isOpen, onClose, onSelectRealtimeLog }) => {
  const [rules, setRules] = useState<any[]>([]);
  const [events, setEvents] = useState<any[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [tab, setTab] = useState<'rules' | 'events'>('rules');
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [selectedFix, setSelectedFix] = useState<any>(null);
  const [isDetailOpen, setIsDetailOpen] = useState(false);

  // Create form state
  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState<'geofence' | 'frequency' | 'confidence'>('geofence');
  const [geoLat, setGeoLat] = useState('');
  const [geoLon, setGeoLon] = useState('');
  const [geoRadius, setGeoRadius] = useState('1000');
  const [freqMin, setFreqMin] = useState('');
  const [freqMax, setFreqMax] = useState('');
  const [confThreshold, setConfThreshold] = useState('50');
  const [confDirection, setConfDirection] = useState<'above' | 'below'>('above');

  const headers = { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' };

  const fetchRules = useCallback(async () => {
    try {
      const res = await fetch(apiUrl('/api/alerts/rules'), { headers });
      const data = await res.json();
      if (data.success) setRules(data.rules || []);
    } catch (e) { console.error(e); }
  }, [token]);

  const fetchEvents = useCallback(async () => {
    try {
      const res = await fetch(apiUrl('/api/alerts/events?limit=100'), { headers });
      const data = await res.json();
      if (data.success) {
        setEvents(data.events || []);
        setUnreadCount(data.unreadCount || 0);
      }
    } catch (e) { console.error(e); }
  }, [token]);

  useEffect(() => {
    if (!isOpen) return;
    fetchRules();
    fetchEvents();
  }, [isOpen, fetchRules, fetchEvents]);

  const createRule = async () => {
    let config: any = {};
    if (newType === 'geofence') {
      config = { lat: parseFloat(geoLat), lon: parseFloat(geoLon), radius: parseFloat(geoRadius) };
      if (isNaN(config.lat) || isNaN(config.lon) || isNaN(config.radius)) return;
    } else if (newType === 'frequency') {
      config = { freqMin: parseFloat(freqMin) * 1e6, freqMax: parseFloat(freqMax) * 1e6 };
      if (isNaN(config.freqMin) || isNaN(config.freqMax)) return;
    } else if (newType === 'confidence') {
      config = { threshold: parseFloat(confThreshold), direction: confDirection };
      if (isNaN(config.threshold)) return;
    }

    try {
      await fetch(apiUrl('/api/alerts/rules'), {
        method: 'POST', headers,
        body: JSON.stringify({ name: newName, type: newType, config })
      });
      setShowCreateForm(false);
      setNewName('');
      fetchRules();
    } catch (e) { console.error(e); }
  };

  const toggleRule = async (id: number, currentEnabled: number) => {
    try {
      await fetch(apiUrl(`/api/alerts/rules/${id}`), {
        method: 'PUT', headers,
        body: JSON.stringify({ enabled: !currentEnabled })
      });
      fetchRules();
    } catch (e) { console.error(e); }
  };

  const deleteRule = async (id: number) => {
    try {
      await fetch(apiUrl(`/api/alerts/rules/${id}`), { method: 'DELETE', headers });
      fetchRules();
    } catch (e) { console.error(e); }
  };

  const acknowledgeEvent = async (id: number) => {
    try {
      await fetch(apiUrl(`/api/alerts/events/${id}/acknowledge`), { method: 'PATCH', headers });
      fetchEvents();
    } catch (e) { console.error(e); }
  };

  if (!isOpen) return null;

  const getTypeIcon = (type: string) => {
    switch (type) {
      case 'geofence': return <MapPin size={12} className="text-blue-400" />;
      case 'frequency': return <Radio size={12} className="text-purple-400" />;
      case 'confidence': return <TrendingUp size={12} className="text-orange-400" />;
      default: return <AlertCircle size={12} className="text-gray-400" />;
    }
  };

  const getTypeColor = (type: string) => {
    switch (type) {
      case 'geofence': return 'border-blue-500/30 bg-blue-500/5';
      case 'frequency': return 'border-purple-500/30 bg-purple-500/5';
      case 'confidence': return 'border-orange-500/30 bg-orange-500/5';
      default: return 'border-gray-500/30 bg-gray-500/5';
    }
  };

  return (
    <div className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className="bg-gray-900 border border-gray-700 rounded-2xl shadow-2xl w-full max-w-2xl max-h-[80vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="p-5 border-b border-gray-700 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Bell className="text-amber-400" size={20} />
            <h2 className="text-sm font-black text-white uppercase tracking-[0.15em]">Alert Manager</h2>
            {unreadCount > 0 && (
              <span className="bg-red-500 text-white text-[9px] font-bold px-1.5 py-0.5 rounded-full min-w-[18px] text-center">
                {unreadCount}
              </span>
            )}
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-white transition-colors p-1 rounded-lg hover:bg-white/10">
            <X size={18} />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-gray-800">
          <button
            onClick={() => setTab('rules')}
            className={`flex-1 py-2.5 text-xs font-bold uppercase tracking-wider transition-colors ${
              tab === 'rules' ? 'text-white border-b-2 border-cyan-500 bg-gray-800/50' : 'text-gray-500 hover:text-gray-300'
            }`}
          >
            Rules ({rules.length})
          </button>
          <button
            onClick={() => setTab('events')}
            className={`flex-1 py-2.5 text-xs font-bold uppercase tracking-wider transition-colors flex items-center justify-center gap-1.5 ${
              tab === 'events' ? 'text-white border-b-2 border-amber-500 bg-gray-800/50' : 'text-gray-500 hover:text-gray-300'
            }`}
          >
            Events
            {unreadCount > 0 && (
              <span className="bg-red-500 text-white text-[8px] font-bold px-1.5 py-0.5 rounded-full">{unreadCount}</span>
            )}
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 custom-scrollbar">
          {tab === 'rules' && (
            <div className="space-y-2">
              <button
                onClick={() => setShowCreateForm(!showCreateForm)}
                className="w-full p-3 border-2 border-dashed border-white/10 rounded-xl text-gray-400 hover:text-white hover:border-cyan-500/30 transition-all flex items-center justify-center gap-2 text-xs font-bold"
              >
                <Plus size={14} /> Create Alert Rule
              </button>

              {showCreateForm && (
                <div className="bg-gray-800/50 border border-gray-700 rounded-xl p-4 space-y-3 animate-in fade-in">
                  <input
                    type="text" placeholder="Rule name..." value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    className="w-full bg-black/30 border border-white/10 rounded-lg px-3 py-2 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-cyan-500/50"
                  />

                  <div className="flex gap-1.5">
                    {(['geofence', 'frequency', 'confidence'] as const).map(t => (
                      <button
                        key={t}
                        onClick={() => setNewType(t)}
                        className={`flex-1 py-1.5 text-[10px] font-bold uppercase tracking-wider rounded-lg transition-colors flex items-center justify-center gap-1 ${
                          newType === t ? 'bg-cyan-600 text-white' : 'bg-white/5 text-gray-500 hover:bg-white/10'
                        }`}
                      >
                        {getTypeIcon(t)} {t}
                      </button>
                    ))}
                  </div>

                  {newType === 'geofence' && (
                    <div className="grid grid-cols-3 gap-2">
                      <input type="number" step="any" placeholder="Latitude" value={geoLat} onChange={(e) => setGeoLat(e.target.value)} className="bg-black/30 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-cyan-500/50" />
                      <input type="number" step="any" placeholder="Longitude" value={geoLon} onChange={(e) => setGeoLon(e.target.value)} className="bg-black/30 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-cyan-500/50" />
                      <input type="number" placeholder="Radius (m)" value={geoRadius} onChange={(e) => setGeoRadius(e.target.value)} className="bg-black/30 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-cyan-500/50" />
                    </div>
                  )}

                  {newType === 'frequency' && (
                    <div className="grid grid-cols-2 gap-2">
                      <input type="number" step="any" placeholder="Min MHz" value={freqMin} onChange={(e) => setFreqMin(e.target.value)} className="bg-black/30 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-cyan-500/50" />
                      <input type="number" step="any" placeholder="Max MHz" value={freqMax} onChange={(e) => setFreqMax(e.target.value)} className="bg-black/30 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-cyan-500/50" />
                    </div>
                  )}

                  {newType === 'confidence' && (
                    <div className="flex gap-2 items-center">
                      <select value={confDirection} onChange={(e) => setConfDirection(e.target.value as any)} className="bg-black/30 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none">
                        <option value="above">Above</option>
                        <option value="below">Below</option>
                      </select>
                      <input type="number" placeholder="Threshold" value={confThreshold} onChange={(e) => setConfThreshold(e.target.value)} className="flex-1 bg-black/30 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-cyan-500/50" />
                    </div>
                  )}

                  <div className="flex gap-2 justify-end">
                    <button onClick={() => setShowCreateForm(false)} className="px-3 py-1.5 text-xs text-gray-400 hover:text-white rounded-lg bg-white/5 hover:bg-white/10 transition-colors">Cancel</button>
                    <button onClick={createRule} disabled={!newName} className="px-3 py-1.5 text-xs text-white rounded-lg bg-cyan-600 hover:bg-cyan-500 transition-colors disabled:opacity-50 font-bold">Create Rule</button>
                  </div>
                </div>
              )}

              {rules.map(rule => (
                <div key={rule.id} className={`border rounded-xl p-3 transition-all ${getTypeColor(rule.type)}`}>
                  <div className="flex items-center gap-3">
                    {getTypeIcon(rule.type)}
                    <div className="flex-1">
                      <div className="text-xs font-bold text-white flex items-center gap-2">
                        {rule.name}
                        {!rule.enabled && <span className="text-[8px] text-gray-500 bg-gray-700 px-1.5 rounded">DISABLED</span>}
                      </div>
                      <div className="text-[9px] text-gray-500 font-mono mt-0.5">
                        {rule.type === 'geofence' && `${rule.config.lat?.toFixed(4)}, ${rule.config.lon?.toFixed(4)} · r=${rule.config.radius}m`}
                        {rule.type === 'frequency' && `${(rule.config.freqMin / 1e6).toFixed(3)} – ${(rule.config.freqMax / 1e6).toFixed(3)} MHz`}
                        {rule.type === 'confidence' && `${rule.config.direction} ${rule.config.threshold}`}
                      </div>
                    </div>
                    <button onClick={() => toggleRule(rule.id, rule.enabled)} className="text-gray-400 hover:text-white transition-colors p-1">
                      {rule.enabled ? <ToggleRight size={18} className="text-green-400" /> : <ToggleLeft size={18} className="text-gray-500" />}
                    </button>
                    <button onClick={() => deleteRule(rule.id)} className="text-gray-500 hover:text-red-400 transition-colors p-1">
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {tab === 'events' && (
            <div className="space-y-2">
              {events.length === 0 ? (
                <div className="text-center py-12 text-gray-600 text-xs font-bold uppercase tracking-wider">No alerts triggered yet</div>
              ) : (
                events.map(event => {
                  const handleViewDetail = () => {
                    // Build a fix object from the joined log data (or fallback to data_json)
                    let lat = event.log_latitude;
                    let lon = event.log_longitude;
                    let conf = event.log_confidence;
                    let freq = event.log_frequency;
                    let ts = event.log_timestamp;
                    if (lat == null && event.data_json) {
                      try {
                        const d = JSON.parse(event.data_json);
                        lat = d.location?.latitude;
                        lon = d.location?.longitude;
                        conf = d.confidence;
                        freq = d.frequency;
                        ts = d.timestamp;
                      } catch { /* ignore */ }
                    }
                    if (lat == null || lon == null) return;

                    setSelectedFix({
                      id: event.localization_log_id || event.id,
                      timestamp: ts || event.timestamp,
                      latitude: lat,
                      longitude: lon,
                      confidence: conf || 0,
                      frequency: freq || 0,
                      stations_used: event.station_names ? event.station_names.split(',') : [],
                    });
                    setIsDetailOpen(true);
                  };

                  return (
                  <div key={event.id} className={`border rounded-xl p-3 transition-all ${event.acknowledged ? 'border-white/5 bg-white/[0.02]' : 'border-amber-500/20 bg-amber-500/[0.03]'}`}>
                    <div className="flex items-start gap-2">
                      {!event.acknowledged && <div className="w-2 h-2 rounded-full bg-amber-500 mt-1 shrink-0 shadow-lg shadow-amber-500/50" />}
                      <div className="flex-1 cursor-pointer" onClick={handleViewDetail}>
                        <div className="flex items-center gap-2 mb-1">
                          {getTypeIcon(event.rule_type)}
                          <span className="text-[10px] font-bold text-gray-300">{event.rule_name}</span>
                          <span className="text-[8px] text-gray-600 ml-auto">{new Date(event.timestamp).toLocaleString()}</span>
                        </div>
                        <p className="text-[10px] text-gray-400">{event.message}</p>
                        {(event.log_latitude != null || event.data_json) && (
                          <div className="flex items-center gap-2 mt-1.5">
                            <MapPin size={10} className="text-blue-400" />
                            <span className="text-[9px] font-mono text-blue-300">
                              {(event.log_latitude ?? 0).toFixed(5)}, {(event.log_longitude ?? 0).toFixed(5)}
                            </span>
                            {(event.log_frequency || 0) > 0 && (
                              <span className="text-[9px] font-mono text-purple-300 ml-1">
                                {((event.log_frequency || 0) / 1e6).toFixed(3)} MHz
                              </span>
                            )}
                            <span className="text-[8px] text-cyan-400 ml-auto flex items-center gap-0.5 hover:text-cyan-300">
                              <Eye size={10} /> View
                            </span>
                          </div>
                        )}
                      </div>
                      {!event.acknowledged && (
                        <button
                          onClick={(e) => { e.stopPropagation(); acknowledgeEvent(event.id); }}
                          className="text-gray-500 hover:text-green-400 transition-colors p-1 shrink-0"
                          title="Acknowledge"
                        >
                          <Check size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>
      <FixDetailModal
        token={token}
        isOpen={isDetailOpen}
        onClose={() => setIsDetailOpen(false)}
        onPlotOnMap={(fix) => {
          if (onSelectRealtimeLog) onSelectRealtimeLog(fix);
          setIsDetailOpen(false);
          onClose(); // Also close alert manager to show the map
        }}
        fix={selectedFix}
      />
    </div>
  );
};

export default AlertManager;
