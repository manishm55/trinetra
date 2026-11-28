import React, { useState, useEffect } from 'react';
import { X, Download, Calendar, Clock, AlertCircle, Activity, Radio, FileText, Database, Layout } from 'lucide-react';
import { apiUrl } from '../utils/api';
import MissionSummary from './MissionSummary';

interface ExportModalProps {
    isOpen: boolean;
    onClose: () => void;
    token: string;
}

type ExportMode = 'processed' | 'raw' | 'summary';

interface MeasurementStation {
    station_id: number;
    station_name: string;
}

const ExportModal: React.FC<ExportModalProps> = ({ isOpen, onClose, token }) => {
    const [preset, setPreset] = useState<string>('today');
    const [customStart, setCustomStart] = useState<string>('');
    const [customEnd, setCustomEnd] = useState<string>('');
    const [isExporting, setIsExporting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [exportMode, setExportMode] = useState<ExportMode>('processed');
    const [selectedStation, setSelectedStation] = useState<string>('all');
    const [stations, setStations] = useState<MeasurementStation[]>([]);
    const [loadingStations, setLoadingStations] = useState(false);
    const [isSummaryOpen, setIsSummaryOpen] = useState(false);

    const getTimestamps = () => {
        let startTs: number;
        let endTs: number = Date.now();

        if (preset === 'custom') {
            startTs = new Date(customStart).getTime();
            endTs = customEnd ? new Date(customEnd).getTime() : Date.now();
        } else {
            const now = new Date();
            if (preset === 'today') {
                startTs = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
            } else if (preset === 'yesterday') {
                startTs = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime();
                endTs = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
            } else if (preset === 'last7days') {
                startTs = Date.now() - 7 * 24 * 60 * 60 * 1000;
            } else if (preset === 'last30days') {
                startTs = Date.now() - 30 * 24 * 60 * 60 * 1000;
            } else {
                startTs = Date.now() - 24 * 60 * 60 * 1000;
            }
        }
        return { startTs, endTs };
    };

    // Fetch stations when switching to raw mode
    useEffect(() => {
        if (isOpen && exportMode === 'raw') {
            setLoadingStations(true);
            fetch(apiUrl('/api/export/measurement-stations'), {
                headers: { 'Authorization': `Bearer ${token}` }
            })
                .then(res => res.json())
                .then(data => {
                    setStations(data || []);
                    setLoadingStations(false);
                })
                .catch(() => {
                    setStations([]);
                    setLoadingStations(false);
                });
        }
    }, [isOpen, exportMode, token]);

    const { startTs, endTs } = React.useMemo(() => getTimestamps(), [isOpen, preset, customStart, customEnd, exportMode]);

    if (!isOpen && !isSummaryOpen) return null;

    const handleExport = async () => {
        if (exportMode === 'summary') {
            setIsSummaryOpen(true);
            onClose(); // Close the export selector to avoid overlapping modals
            return;
        }

        setIsExporting(true);
        setError(null);

        try {
            let url: string;
            const { startTs, endTs } = getTimestamps();

            if (exportMode === 'processed') {
                url = apiUrl(`/api/export/measurements?start=${startTs}&end=${endTs}`);
            } else {
                // Raw station data export
                let params = `start=${startTs}&end=${endTs}&format=txt`;
                if (selectedStation !== 'all') {
                    params += `&station_id=${selectedStation}`;
                }
                url = apiUrl(`/api/export/raw-measurements?${params}`);
            }

            console.log(`Initiating export to: ${url}`);
            const response = await fetch(url, {
                headers: {
                    'Authorization': `Bearer ${token}`
                }
            });

            if (!response.ok) {
                const errData = await response.json().catch(() => ({ error: 'Failed to generate export' }));
                throw new Error(errData.error || 'Failed to generate export');
            }

            const blob = await response.blob();
            const downloadUrl = window.URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = downloadUrl;

            const contentDisposition = response.headers.get('Content-Disposition');
            let filename = exportMode === 'raw'
                ? `raw_export_${new Date().toISOString().split('T')[0]}.txt`
                : `kraken_export_${new Date().toISOString().split('T')[0]}.csv`;
            if (contentDisposition && contentDisposition.indexOf('filename=') !== -1) {
                const matches = /filename="?(.+?)"?$/.exec(contentDisposition);
                if (matches && matches[1]) {
                    filename = matches[1].replace(/['"]/g, '');
                }
            }

            link.setAttribute('download', filename);
            document.body.appendChild(link);
            link.click();

            // Cleanup
            window.URL.revokeObjectURL(downloadUrl);
            link.remove();
            onClose();
        } catch (err: any) {
            console.error('Export error:', err);
            setError(err.message || 'Export failed');
        } finally {
            setIsExporting(false);
        }
    };

    const presets = [
        { id: 'today', label: 'Today', description: 'From 00:00 until now' },
        { id: 'yesterday', label: 'Yesterday', description: 'Full 24h of previous day' },
        { id: 'last7days', label: 'Last 7 Days', description: 'Past week of measurements' },
        { id: 'last30days', label: 'Last 30 Days', description: 'Full historical month' },
        { id: 'custom', label: 'Custom Range', description: 'Specific date and time window' },
    ];


    return (
        <>
            {isOpen && (
                <div className="fixed inset-0 z-[2000] flex items-center justify-center p-4">
                    <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />

                    <div className="relative w-full max-w-xl bg-gray-900 border border-white/10 rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200">
                        {/* Header */}
                        <div className="flex items-center justify-between p-6 border-b border-white/5 bg-white/5">
                            <div className="flex items-center gap-3">
                                <div className="p-2 bg-blue-500/20 rounded-lg">
                                    <Download className="text-blue-400" size={20} />
                                </div>
                                <div>
                                    <h2 className="text-lg font-bold text-white tracking-tight">Intelligence Export</h2>
                                    <p className="text-xs text-gray-500 font-medium uppercase tracking-widest">
                                        Select format and time range
                                    </p>
                                </div>
                            </div>
                            <button onClick={onClose} className="p-2 hover:bg-white/5 rounded-xl text-gray-400 hover:text-white transition-all">
                                <X size={20} />
                            </button>
                        </div>

                        {/* Body */}
                        <div className="p-6 space-y-6 max-h-[65vh] overflow-y-auto">
                            {/* Export Mode Toggle */}
                            <div className="grid grid-cols-3 gap-2">
                                <button
                                    onClick={() => setExportMode('processed')}
                                    className={`flex flex-col items-center gap-2 p-3 rounded-xl border transition-all ${exportMode === 'processed'
                                        ? 'bg-blue-600/10 border-blue-500/50 ring-1 ring-blue-500/50'
                                        : 'bg-white/5 border-white/5 hover:border-white/10 hover:bg-white/[0.07]'
                                        }`}
                                >
                                    <Database size={16} className={exportMode === 'processed' ? 'text-blue-400' : 'text-gray-500'} />
                                    <div className="text-center">
                                        <div className="text-[10px] font-bold text-gray-200">CSV</div>
                                    </div>
                                </button>
                                <button
                                    onClick={() => setExportMode('raw')}
                                    className={`flex flex-col items-center gap-2 p-3 rounded-xl border transition-all ${exportMode === 'raw'
                                        ? 'bg-emerald-600/10 border-emerald-500/50 ring-1 ring-emerald-500/50'
                                        : 'bg-white/5 border-white/5 hover:border-white/10 hover:bg-white/[0.07]'
                                        }`}
                                >
                                    <FileText size={16} className={exportMode === 'raw' ? 'text-emerald-400' : 'text-gray-500'} />
                                    <div className="text-center">
                                        <div className="text-[10px] font-bold text-gray-200">RAW</div>
                                    </div>
                                </button>
                                <button
                                    onClick={() => setExportMode('summary')}
                                    className={`flex flex-col items-center gap-2 p-3 rounded-xl border transition-all ${exportMode === 'summary'
                                        ? 'bg-amber-600/10 border-amber-500/50 ring-1 ring-amber-500/50'
                                        : 'bg-white/5 border-white/5 hover:border-white/10 hover:bg-white/[0.07]'
                                        }`}
                                >
                                    <Layout size={16} className={exportMode === 'summary' ? 'text-amber-400' : 'text-gray-500'} />
                                    <div className="text-center">
                                        <div className="text-[10px] font-bold text-gray-200">BRIEF</div>
                                    </div>
                                </button>
                            </div>

                            {/* Info Box */}
                            <div className="p-3 bg-white/5 border border-white/5 rounded-xl text-[11px] text-gray-500 leading-relaxed">
                                {exportMode === 'processed' && "Exports a structured CSV with individual triangulation fixes and metadata."}
                                {exportMode === 'raw' && "Exports raw 'DOA_value' lines for external forensics or re-triangulation."}
                                {exportMode === 'summary' && "Generates a high-level Executive Briefing summarizing mission hits and sensor health."}
                            </div>

                            {/* Station Selector (Raw mode only) */}
                            {exportMode === 'raw' && (
                                <div className="p-4 bg-white/5 border border-white/5 rounded-xl space-y-3 animate-in fade-in">
                                    <div className="flex items-center gap-2">
                                        <Radio size={14} className="text-emerald-400" />
                                        <label className="text-[10px] font-black text-gray-500 uppercase tracking-widest">Select Station</label>
                                    </div>
                                    {loadingStations ? (
                                        <div className="flex items-center gap-2 text-xs text-gray-500">
                                            <Activity className="animate-spin" size={14} />
                                            Loading stations...
                                        </div>
                                    ) : stations.length === 0 ? (
                                        <div className="text-xs text-gray-500">No stations with measurement data found.</div>
                                    ) : (
                                        <select
                                            value={selectedStation}
                                            onChange={(e) => setSelectedStation(e.target.value)}
                                            className="w-full bg-black/40 border border-white/5 rounded-lg py-2.5 px-3 text-sm text-white 
                                                       focus:outline-none focus:border-emerald-500/50 appearance-none cursor-pointer"
                                        >
                                            <option value="all">All Stations</option>
                                            {stations.map(s => (
                                                <option key={s.station_id} value={s.station_id}>
                                                    {s.station_name} (ID: {s.station_id})
                                                </option>
                                            ))}
                                        </select>
                                    )}
                                </div>
                            )}

                            {/* Time Range Presets */}
                            <div className="space-y-2">
                                <label className="text-[10px] font-black text-gray-500 uppercase tracking-widest px-1">Time Window</label>
                                <div className="grid grid-cols-1 gap-2">
                                    {presets.map((p) => (
                                        <label
                                            key={p.id}
                                            className={`flex items-center justify-between p-3 rounded-xl border cursor-pointer transition-all ${preset === p.id
                                                ? 'bg-white/10 border-white/20'
                                                : 'bg-white/5 border-white/5 hover:bg-white/[0.07]'
                                                }`}
                                        >
                                            <div className="flex items-center gap-3">
                                                <div className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${preset === p.id
                                                    ? 'border-blue-500 bg-blue-500'
                                                    : 'border-gray-600'
                                                    }`}>
                                                    {preset === p.id && <div className="w-1.5 h-1.5 bg-white rounded-full" />}
                                                </div>
                                                <div>
                                                    <div className="text-xs font-bold text-gray-200">{p.label}</div>
                                                    <div className="text-[10px] text-gray-500">{p.description}</div>
                                                </div>
                                            </div>
                                            <input
                                                type="radio"
                                                name="exportPreset"
                                                className="hidden"
                                                checked={preset === p.id}
                                                onChange={() => setPreset(p.id)}
                                            />
                                        </label>
                                    ))}
                                </div>
                            </div>

                            {preset === 'custom' && (
                                <div className="grid grid-cols-2 gap-4 p-4 bg-white/5 border border-white/5 rounded-xl animate-in slide-in-from-top-2">
                                    <div className="space-y-2">
                                        <label className="text-[10px] font-black text-gray-500 uppercase tracking-widest px-1">Start Date</label>
                                        <div className="relative">
                                            <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" size={14} />
                                            <input
                                                type="datetime-local"
                                                value={customStart}
                                                onChange={(e) => setCustomStart(e.target.value)}
                                                className="w-full bg-black/40 border border-white/5 rounded-lg py-2 pl-9 pr-3 text-[10px] text-white focus:outline-none focus:border-blue-500/50"
                                            />
                                        </div>
                                    </div>
                                    <div className="space-y-2">
                                        <label className="text-[10px] font-black text-gray-500 uppercase tracking-widest px-1">End Date</label>
                                        <div className="relative">
                                            <Clock className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" size={14} />
                                            <input
                                                type="datetime-local"
                                                value={customEnd}
                                                onChange={(e) => setCustomEnd(e.target.value)}
                                                className="w-full bg-black/40 border border-white/5 rounded-lg py-2 pl-9 pr-3 text-[10px] text-white focus:outline-none focus:border-blue-500/50"
                                            />
                                        </div>
                                    </div>
                                </div>
                            )}

                            {error && (
                                <div className="p-3 bg-red-500/10 border border-red-500/20 rounded-xl flex items-center gap-3 text-red-400 text-xs">
                                    <AlertCircle size={16} />
                                    <span>{error}</span>
                                </div>
                            )}
                        </div>

                        {/* Footer */}
                        <div className="p-6 pt-0">
                            <button
                                onClick={handleExport}
                                disabled={isExporting}
                                className={`w-full py-4 rounded-xl flex items-center justify-center gap-3 font-bold uppercase tracking-[0.2em] text-sm transition-all shadow-lg ${isExporting
                                    ? 'bg-blue-600/50 text-white/50 cursor-not-allowed'
                                    : exportMode === 'summary'
                                        ? 'bg-gradient-to-r from-amber-600 to-amber-500 hover:from-amber-500 hover:to-amber-400 text-white shadow-amber-500/20 hover:shadow-amber-500/40 active:scale-[0.98]'
                                        : 'bg-gradient-to-r from-blue-600 to-blue-500 hover:from-blue-500 hover:to-blue-400 text-white shadow-blue-500/20 hover:shadow-blue-500/40 active:scale-[0.98]'
                                    }`}
                            >
                                {isExporting ? <Activity className="animate-spin" size={18} /> : 
                                 exportMode === 'summary' ? <Layout size={18} /> : <Download size={18} />}
                                {isExporting ? 'Processing Intelligence...' : 
                                 exportMode === 'summary' ? 'Generate Briefing' : 'Initiate Export'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            <MissionSummary 
                isOpen={isSummaryOpen}
                onClose={() => setIsSummaryOpen(false)}
                token={token}
                startTime={startTs}
                endTime={endTs}
            />
        </>
    );
};

export default ExportModal;
