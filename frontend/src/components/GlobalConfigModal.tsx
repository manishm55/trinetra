import React, { useState, useEffect, useMemo } from 'react';
import { X, Save, RotateCcw, AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react';
import { Station } from '../types';
import { useAuth } from '../contexts/AuthContext';
import { apiUrl } from '../utils/api';


interface GlobalConfigModalProps {
    isOpen: boolean;
    onClose: () => void;
    stations: Station[];
    initialSelectedStationIds?: number[];
    initialFields?: Partial<KrakenSettings>;
}

interface KrakenSettings {
    center_freq: number;
    uniform_gain: number | string;
    data_interface: string;
    default_ip: string;
    en_remote_control: boolean;
    en_doa: boolean;
    ant_arrangement: string;
    ula_direction: string;
    ant_spacing_meters: number;
    custom_array_x_meters: string;
    custom_array_y_meters: string;
    array_offset: number;
    doa_method: string;
    doa_decorrelation_method: string;
    compass_offset: number;
    doa_fig_type: string;
    en_peak_hold: boolean;
    expected_num_of_sources: number;
    en_system_control: boolean;
    en_beta_features: boolean;
    en_hw_check: number;
    logging_level: number;
    disable_tooltips: number;
    doa_data_format: string;
    station_id: string;
    location_source: string;
    latitude: number;
    longitude: number;
    heading: number;
    krakenpro_key: string;
    mapping_server_url: string;
    rdf_mapper_server: string;
    gps_fixed_heading: boolean;
    gps_min_speed: number;
    gps_min_speed_duration: number;
    spectrum_calculation: string;
    vfo_mode: string;
    vfo_default_squelch_mode: string;
    vfo_default_demod: string;
    vfo_default_iq: string;
    max_demod_timeout: number;
    dsp_decimation: number;
    active_vfos: number;
    output_vfo: number;
    en_optimize_short_bursts: boolean;
    ext_upd_flag: boolean;
    [key: string]: any;
}

interface StationStatus {
    id: number;
    name: string;
    ip: string;
    status: 'idle' | 'pending' | 'success' | 'failed';
    error?: string;
    currentSettings?: Partial<KrakenSettings>;
}

const DEFAULT_SETTINGS: KrakenSettings = {
    center_freq: 410.0,
    uniform_gain: 36.4,
    data_interface: "shmem",
    default_ip: "0.0.0.0",
    en_remote_control: false,
    en_doa: true,
    ant_arrangement: "UCA",
    ula_direction: "Both",
    ant_spacing_meters: 0.3,
    custom_array_x_meters: "0.21,0.06,-0.17,-0.17,0.07",
    custom_array_y_meters: "0.00,-0.20,-0.12,0.12,0.20",
    array_offset: 0,
    doa_method: "MUSIC",
    doa_decorrelation_method: "Off",
    compass_offset: 0,
    doa_fig_type: "Compass",
    en_peak_hold: false,
    expected_num_of_sources: 2,
    en_system_control: false,
    en_beta_features: false,
    en_hw_check: 0,
    logging_level: 5,
    disable_tooltips: 0,
    doa_data_format: "Kraken App",
    station_id: "kraken_quasar",
    location_source: "Static",
    latitude: 22.53724,
    longitude: 75.7626629,
    heading: 0,
    krakenpro_key: "0ae4ca6b3",
    mapping_server_url: "wss://map.krakenrf.com:2096",
    rdf_mapper_server: "http://MY_RDF_MAPPER_SERVER.com/save.php",
    gps_fixed_heading: true,
    gps_min_speed: 2,
    gps_min_speed_duration: 3,
    spectrum_calculation: "All",
    vfo_mode: "Standard",
    vfo_default_squelch_mode: "Auto",
    vfo_default_demod: "None",
    vfo_default_iq: "False",
    max_demod_timeout: 60,
    dsp_decimation: 1,
    active_vfos: 2,
    output_vfo: -1,
    en_optimize_short_bursts: false,
    ext_upd_flag: false,
    ...Object.fromEntries(Array.from({ length: 16 }, (_, i) => [
        [`vfo_bw_${i}`, i < 2 ? 200000 : 12500],
        [`vfo_fir_order_factor_${i}`, 2],
        [`vfo_freq_${i}`, i === 0 ? 409.0 : 410.0],
        [`vfo_squelch_mode_${i}`, "Default"],
        [`vfo_squelch_${i}`, i === 0 ? -100 : -85],
        [`vfo_demod_${i}`, "Default"],
        [`vfo_iq_${i}`, "Default"],
    ]).flat())
};

const GlobalConfigModal: React.FC<GlobalConfigModalProps> = ({ 
    isOpen, 
    onClose, 
    stations,
    initialSelectedStationIds = [],
    initialFields = {}
}) => {
    const { token } = useAuth();
    const [settings, setSettings] = useState<KrakenSettings>({ ...DEFAULT_SETTINGS, ...initialFields });

    const [enabledFields, setEnabledFields] = useState<Record<string, boolean>>({});
    const [selectedStations, setSelectedStations] = useState<number[]>(initialSelectedStationIds);
    const [vfoTabIndex, setVfoTabIndex] = useState(0);
    const [isPushing, setIsPushing] = useState(false);
    const [stationStatuses, setStationStatuses] = useState<StationStatus[]>([]);
    const [summary, setSummary] = useState<string | null>(null);
    const [logs, setLogs] = useState<string[]>([]);

    const addLog = (msg: string) => {
        const timestamp = new Date().toLocaleTimeString();
        setLogs(prev => [...prev.slice(-19), `[${timestamp}] ${msg}`]);
    };

    // Persist settings to localStorage
    useEffect(() => {
        const savedSettings = localStorage.getItem('kraken_global_settings');
        if (savedSettings) {
            try {
                const parsed = JSON.parse(savedSettings);
                setSettings(prev => ({ ...prev, ...parsed }));
            } catch (e) {
                console.error('Failed to load saved settings', e);
            }
        }

        const savedEnabled = localStorage.getItem('kraken_global_enabled_fields');
        if (savedEnabled) {
            try {
                const parsed = JSON.parse(savedEnabled);
                setEnabledFields(prev => ({ ...prev, ...parsed }));
            } catch (e) {
                console.error('Failed to load saved enabled fields', e);
            }
        }
    }, [isOpen]);

    useEffect(() => {
        if (isOpen) {
            localStorage.setItem('kraken_global_settings', JSON.stringify(settings));
            localStorage.setItem('kraken_global_enabled_fields', JSON.stringify(enabledFields));
        }
    }, [settings, enabledFields, isOpen]);

    // Initialize statuses when stations change or modal opens
    useEffect(() => {
        if (isOpen) {
            console.log("GlobalConfigModal opened with stations:", stations.length, "initialIds:", initialSelectedStationIds);
            setStationStatuses(stations.map(s => ({
                id: s.station_id,
                name: s.name,
                ip: s.ip_address || '',
                status: 'idle'
            })));

            // Sync selected stations if initialIds change
            if (initialSelectedStationIds.length > 0) {
                setSelectedStations(initialSelectedStationIds);
            }

            // Auto-enable fields passed via initialFields
            if (Object.keys(initialFields).length > 0) {
                const autoEnable: Record<string, boolean> = {};
                Object.keys(initialFields).forEach(key => {
                    autoEnable[key] = true;
                });
                setEnabledFields(prev => ({ ...prev, ...autoEnable }));
            }
        }
    }, [stations, isOpen, initialSelectedStationIds, initialFields]);

    const getEnabledSettings = () => {
        const enabled: Partial<KrakenSettings> = {};
        Object.keys(enabledFields).forEach(key => {
            if (enabledFields[key]) {
                let val = settings[key as keyof KrakenSettings];
                
                // If the default value was a number, ensure we send a number
                const defaultVal = DEFAULT_SETTINGS[key as keyof KrakenSettings];
                if (typeof defaultVal === 'number' && typeof val === 'string') {
                    if (val === 'Auto') {
                        // Keep 'Auto' as a string
                    } else {
                        val = val === '' ? 0 : parseFloat(val);
                    }
                }

                // Special case for VFO frequencies: MHz to Hz
                if (key.startsWith('vfo_freq_')) {
                    const numericVal = typeof val === 'string' ? parseFloat(val) : (val as number);
                    val = (numericVal || 0) * 1_000_000;
                }
                
                enabled[key as keyof KrakenSettings] = val as any;
            }
        });
        return enabled;
    };

    const jsonPreview = useMemo(() => {
        return JSON.stringify(getEnabledSettings(), null, 2);
    }, [enabledFields, settings]);

    if (!isOpen) return null;

    const toggleField = (field: keyof KrakenSettings) => {
        setEnabledFields(prev => ({ ...prev, [field]: !prev[field] }));
    };

    const toggleSection = (fields: (keyof KrakenSettings)[], value: boolean) => {
        const updates: Record<string, boolean> = {};
        fields.forEach(f => { updates[f] = value; });
        setEnabledFields(prev => ({ ...prev, ...updates }));
    };

    const handleInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
        const { name, value, type } = e.target;
        let val: any = value;
        
        if (type === 'checkbox') val = (e.target as HTMLInputElement).checked;
        
        setSettings(prev => ({ ...prev, [name]: val }));
    };

    const handleStationToggle = (id: number) => {
        setSelectedStations(prev => 
            prev.includes(id) ? prev.filter(sid => sid !== id) : [...prev, id]
        );
    };

    const selectAllStations = () => setSelectedStations(stations.map(s => s.station_id));
    const deselectAllStations = () => setSelectedStations([]);

    const pushUpdates = async () => {
        addLog("Push trigger started");
        try {
            const currentPayload = getEnabledSettings();
            addLog(`Selected: ${selectedStations.length}, Enabled Fields: ${Object.keys(currentPayload).length}`);

            if (selectedStations.length === 0) {
                addLog("ERROR: No stations selected");
                alert('Please select at least one station.');
                return;
            }

            if (Object.keys(currentPayload).length === 0) {
                addLog("ERROR: No fields enabled");
                alert('Please enable at least one field to update.');
                return;
            }

            setIsPushing(true);
            setSummary(null);
            
            const results = await Promise.all(selectedStations.map(async (sid) => {
                const station = stations.find(s => s.station_id === sid);
                addLog(`Processing: ${station?.name || `ID ${sid}`}`);
                
                if (!station || !station.ip_address) {
                    addLog(`ERROR: Station ${sid} has no IP address`);
                    setStationStatuses(prev => prev.map(s => s.id === sid ? { ...s, status: 'failed', error: 'No IP address' } : s));
                    return { id: sid, status: 'failed' as const, error: 'No IP address' };
                }

                setStationStatuses(prev => prev.map(s => s.id === sid ? { ...s, status: 'pending' } : s));

                try {
                    // Use backend proxy for GET
                    addLog(`PROXY GET (Settings) via Backend`);
                    const getRes = await fetch(apiUrl('/api/stations/proxy/get-settings'), {
                        method: 'POST',
                        headers: { 
                            'Content-Type': 'application/json',
                            'Authorization': `Bearer ${token}`
                        },
                        body: JSON.stringify({ targetIp: station.ip_address })
                    });

                    if (!getRes.ok) {
                        const errData = await getRes.json().catch(() => ({}));
                        throw new Error(errData.error || `Proxy GET failed: ${getRes.status}`);
                    }
                    const currentSettings = await getRes.json();
                    addLog(`SUCCESS: Data received from proxy`);

                    // Merge settings and ensure ext_upd_flag is true to trigger GUI refresh
                    const mergedSettings = { ...currentSettings, ...currentPayload, ext_upd_flag: true };
                    
                    // Use backend proxy for UPLOAD
                    addLog(`PROXY POST (Upload) via Backend`);
                    const postRes = await fetch(apiUrl('/api/stations/proxy/upload-settings'), {
                        method: 'POST',
                        headers: { 
                            'Content-Type': 'application/json',
                            'Authorization': `Bearer ${token}`
                        },
                        body: JSON.stringify({ 
                            targetIp: station.ip_address,
                            settings: mergedSettings
                        })
                    });

                    if (!postRes.ok) {
                        const errData = await postRes.json().catch(() => ({}));
                        throw new Error(errData.error || `Proxy POST failed: ${postRes.status}`);
                    }

                    addLog(`SUCCESS: ${station.name} updated via proxy!`);
                    
                    setStationStatuses(prev => prev.map(s => s.id === sid ? { ...s, status: 'success' } : s));
                    return { id: sid, status: 'success' as const };
                } catch (err: any) {
                    addLog(`FAILED: ${station.name} - ${err.message}`);
                    setStationStatuses(prev => prev.map(s => s.id === sid ? { ...s, status: 'failed', error: err.message } : s));
                    return { id: sid, status: 'failed' as const, error: err.message };
                }
            }));


            const successCount = results.filter(r => r.status === 'success').length;
            setSummary(`Batch Complete: ${successCount} Success`);
        } catch (globalErr: any) {
            addLog(`CRITICAL: ${globalErr.message}`);
            setSummary(`Critical Error: ${globalErr.message}`);
        } finally {
            setIsPushing(false);
        }
    };

    return (
        <div className="fixed inset-0 bg-black/90 flex items-center justify-center z-[6000] backdrop-blur-md p-4 overflow-hidden">
            <div className="bg-gray-900 border border-gray-700 rounded-2xl w-full max-w-6xl h-[88vh] flex flex-col shadow-2xl overflow-hidden">
                {/* Header */}
                <div className="p-5 border-b border-gray-800 flex justify-between items-center bg-gray-900/80 shrink-0">
                    <div className="flex items-center gap-4">
                        <div className="p-2.5 bg-blue-600/20 rounded-xl">
                            <RotateCcw className="text-blue-400 w-5 h-5" />
                        </div>
                        <div>
                            <h2 className="text-xl font-black text-white tracking-tight uppercase">Global Station Config</h2>
                            <p className="text-gray-400 text-[10px] font-bold uppercase tracking-widest mt-0.5">Centralized KrakenSDR Management</p>
                        </div>
                    </div>
                    <button onClick={onClose} className="p-2 hover:bg-white/10 rounded-xl text-gray-400 hover:text-white transition-all">
                        <X size={20} />
                    </button>
                </div>

                {/* Main Content Area */}
                <div className="flex-1 min-h-0 p-6 bg-gray-900/30 overflow-hidden">
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 h-full">
                        
                        {/* LEFT COLUMN: Settings Form (8/12 - Scrollable) */}
                        <div className="lg:col-span-8 space-y-6 overflow-y-auto pr-3 custom-scrollbar h-full">

                            {/* 1. RF & HARDWARE SECTION */}
                            <div className="glass-card p-6 bg-black/20 border border-gray-800 rounded-2xl">
                                <div className="flex items-center justify-between mb-6">
                                    <h3 className="text-sm font-black text-blue-400 uppercase tracking-widest">RF & Hardware</h3>
                                    <button 
                                        onClick={() => toggleSection(['center_freq', 'uniform_gain', 'data_interface', 'default_ip', 'en_remote_control', 'en_hw_check'], true)}
                                        className="text-[10px] text-gray-500 hover:text-blue-400 font-bold uppercase tracking-widest"
                                    >
                                        Enable Section
                                    </button>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">Center Frequency (MHz)</label>
                                            <input type="checkbox" checked={enabledFields.center_freq} onChange={() => toggleField('center_freq')} className="w-4 h-4 rounded border-gray-700" />
                                        </div>
                                        <input type="number" name="center_freq" step="any" value={settings.center_freq} onChange={handleInputChange} className={`w-full bg-gray-800 border-2 rounded-xl px-4 py-2.5 text-white font-mono focus:outline-none transition-all ${enabledFields.center_freq ? 'border-blue-500' : 'border-transparent'}`} />
                                    </div>

                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">Uniform Gain (dB)</label>
                                            <input type="checkbox" checked={enabledFields.uniform_gain} onChange={() => toggleField('uniform_gain')} className="w-4 h-4 rounded border-gray-700" />
                                        </div>
                                        <select 
                                            name="uniform_gain" 
                                            value={settings.uniform_gain} 
                                            onChange={handleInputChange} 
                                            className={`w-full bg-gray-800 border-2 rounded-xl px-4 py-2.5 text-white focus:outline-none transition-all ${enabledFields.uniform_gain ? 'border-blue-500' : 'border-transparent opacity-50 grayscale'}`}
                                        >
                                            <option value="Auto">Auto</option>
                                            {[0.0, 0.9, 1.4, 2.7, 3.7, 7.7, 8.7, 12.5, 14.4, 15.7, 16.6, 19.7, 20.7, 22.9, 25.4, 28.0, 29.7, 32.8, 33.8, 36.4, 37.2, 38.6, 40.2, 42.1, 43.4, 43.9, 44.5, 48.0, 49.6].map(val => (
                                                <option key={val} value={val}>{val.toFixed(1)}</option>
                                            ))}
                                        </select>
                                    </div>

                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">Data Interface</label>
                                            <input type="checkbox" checked={enabledFields.data_interface} onChange={() => toggleField('data_interface')} className="w-4 h-4 rounded border-gray-700" />
                                        </div>
                                        <select name="data_interface" value={settings.data_interface ?? 'shmem'} onChange={handleInputChange} className={`w-full bg-gray-800 border-2 rounded-xl px-4 py-2.5 text-white focus:outline-none transition-all ${enabledFields.data_interface ? 'border-blue-500' : 'border-transparent opacity-50 grayscale'}`}>
                                            <option value="shmem">SHMEM</option>
                                            <option value="udp">UDP</option>
                                            <option value="tcp">TCP</option>
                                        </select>
                                    </div>

                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">Default IP</label>
                                            <input type="checkbox" checked={enabledFields.default_ip} onChange={() => toggleField('default_ip')} className="w-4 h-4 rounded border-gray-700" />
                                        </div>
                                        <input type="text" name="default_ip" value={settings.default_ip ?? ''} onChange={handleInputChange} className={`w-full bg-gray-800 border-2 rounded-xl px-4 py-2.5 text-white font-mono focus:outline-none transition-all ${enabledFields.default_ip ? 'border-blue-500' : 'border-transparent opacity-50 grayscale'}`} />
                                    </div>

                                    <div className="flex items-center gap-4">
                                        <label className="flex items-center gap-3 cursor-pointer">
                                            <input type="checkbox" name="en_remote_control" checked={settings.en_remote_control} onChange={handleInputChange} className="w-5 h-5 rounded border-gray-700" />
                                            <span className="text-xs font-bold text-gray-300 uppercase">Remote Control</span>
                                        </label>
                                        <input type="checkbox" checked={enabledFields.en_remote_control} onChange={() => toggleField('en_remote_control')} className="w-3 h-3" />
                                    </div>
                                    <div className="flex items-center gap-4">
                                        <label className="flex items-center gap-3 cursor-pointer">
                                            <input type="checkbox" name="en_hw_check" checked={settings.en_hw_check === 1} onChange={(e) => setSettings(prev => ({ ...prev, en_hw_check: e.target.checked ? 1 : 0 }))} className="w-5 h-5 rounded border-gray-700" />
                                            <span className="text-xs font-bold text-gray-300 uppercase">Hardware Check</span>
                                        </label>
                                        <input type="checkbox" checked={enabledFields.en_hw_check} onChange={() => toggleField('en_hw_check')} className="w-3 h-3" />
                                    </div>
                                </div>
                            </div>

                            {/* 3. VFO CHANNELS (0-15) TABS */}
                            <div className="glass-card p-6 bg-black/20 border border-gray-800 rounded-2xl overflow-hidden">
                                <div className="flex items-center justify-between mb-4">
                                    <h3 className="text-sm font-black text-blue-400 uppercase tracking-widest">Multi-Channel VFO (0-15)</h3>
                                    <span className="text-[10px] text-gray-500 font-bold uppercase">Configure Individual Demodulators</span>
                                </div>

                                {/* VFO Tabs */}
                                <div className="flex gap-1 overflow-x-auto pb-4 custom-scrollbar mb-4 no-scrollbar">
                                    {Array.from({ length: 16 }).map((_, i) => (
                                        <button 
                                            key={i}
                                            onClick={() => setVfoTabIndex(i)}
                                            className={`px-3 py-2 rounded-lg text-[10px] font-black transition-all flex-shrink-0 border-2 ${vfoTabIndex === i ? 'bg-blue-600 text-white border-blue-400 shadow-[0_0_10px_rgba(59,130,246,0.3)]' : 'bg-gray-800 text-gray-500 border-transparent hover:bg-gray-700'}`}
                                        >
                                            VFO {i}
                                        </button>
                                    ))}
                                </div>

                                {/* Active VFO Content */}
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-6 p-5 bg-white/5 rounded-2xl border border-white/5 animate-in fade-in slide-in-from-right-4 duration-300">
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-[10px] font-bold text-gray-500 uppercase tracking-wider">Frequency (MHz)</label>
                                            <input type="checkbox" checked={enabledFields[`vfo_freq_${vfoTabIndex}`]} onChange={() => toggleField(`vfo_freq_${vfoTabIndex}`)} className="w-3 h-3" />
                                        </div>
                                        <input type="number" step="any" name={`vfo_freq_${vfoTabIndex}`} value={settings[`vfo_freq_${vfoTabIndex}`]} onChange={handleInputChange} className="w-full bg-gray-900 border border-gray-700 rounded-xl px-4 py-2 text-xs text-white font-mono" />
                                    </div>
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-[10px] font-bold text-gray-500 uppercase tracking-wider">Bandwidth (Hz)</label>
                                            <input type="checkbox" checked={enabledFields[`vfo_bw_${vfoTabIndex}`]} onChange={() => toggleField(`vfo_bw_${vfoTabIndex}`)} className="w-3 h-3" />
                                        </div>
                                        <input type="number" step="any" name={`vfo_bw_${vfoTabIndex}`} value={settings[`vfo_bw_${vfoTabIndex}`]} onChange={handleInputChange} className="w-full bg-gray-900 border border-gray-700 rounded-xl px-4 py-2 text-xs text-white font-mono" />
                                    </div>
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-[10px] font-bold text-gray-500 uppercase tracking-wider">Squelch (dB)</label>
                                            <input type="checkbox" checked={enabledFields[`vfo_squelch_${vfoTabIndex}`]} onChange={() => toggleField(`vfo_squelch_${vfoTabIndex}`)} className="w-3 h-3" />
                                        </div>
                                        <input type="number" step="any" name={`vfo_squelch_${vfoTabIndex}`} value={settings[`vfo_squelch_${vfoTabIndex}`]} onChange={handleInputChange} className="w-full bg-gray-900 border border-gray-700 rounded-xl px-4 py-2 text-xs text-white font-mono" />
                                    </div>
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-[10px] font-bold text-gray-500 uppercase tracking-wider">Squelch Mode</label>
                                            <input type="checkbox" checked={enabledFields[`vfo_squelch_mode_${vfoTabIndex}`]} onChange={() => toggleField(`vfo_squelch_mode_${vfoTabIndex}`)} className="w-3 h-3" />
                                        </div>
                                        <select name={`vfo_squelch_mode_${vfoTabIndex}`} value={settings[`vfo_squelch_mode_${vfoTabIndex}`]} onChange={handleInputChange} className="w-full bg-gray-900 border border-gray-700 rounded-xl px-4 py-2 text-xs text-white">
                                            <option value="Default">Default</option>
                                            <option value="Auto">Auto</option>
                                            <option value="Manual">Manual</option>
                                        </select>
                                    </div>
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-[10px] font-bold text-gray-500 uppercase tracking-wider">Demod</label>
                                            <input type="checkbox" checked={enabledFields[`vfo_demod_${vfoTabIndex}`]} onChange={() => toggleField(`vfo_demod_${vfoTabIndex}`)} className="w-3 h-3" />
                                        </div>
                                        <select name={`vfo_demod_${vfoTabIndex}`} value={settings[`vfo_demod_${vfoTabIndex}`]} onChange={handleInputChange} className="w-full bg-gray-900 border border-gray-700 rounded-xl px-4 py-2 text-xs text-white">
                                            <option value="Default">Default</option>
                                            <option value="None">None</option>
                                            <option value="AM">AM</option>
                                            <option value="USB">USB</option>
                                            <option value="LSB">LSB</option>
                                            <option value="WFM">WFM</option>
                                            <option value="NFM">NFM</option>
                                        </select>
                                    </div>
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-[10px] font-bold text-gray-500 uppercase tracking-wider">IQ Output</label>
                                            <input type="checkbox" checked={enabledFields[`vfo_iq_${vfoTabIndex}`]} onChange={() => toggleField(`vfo_iq_${vfoTabIndex}`)} className="w-3 h-3" />
                                        </div>
                                        <select name={`vfo_iq_${vfoTabIndex}`} value={settings[`vfo_iq_${vfoTabIndex}`]} onChange={handleInputChange} className="w-full bg-gray-900 border border-gray-700 rounded-xl px-4 py-2 text-xs text-white">
                                            <option value="Default">Default</option>
                                            <option value="True">True</option>
                                            <option value="False">False</option>
                                        </select>
                                    </div>
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-[10px] font-bold text-gray-500 uppercase tracking-wider">FIR Order Factor</label>
                                            <input type="checkbox" checked={enabledFields[`vfo_fir_order_factor_${vfoTabIndex}`]} onChange={() => toggleField(`vfo_fir_order_factor_${vfoTabIndex}`)} className="w-3 h-3" />
                                        </div>
                                        <input type="number" name={`vfo_fir_order_factor_${vfoTabIndex}`} value={settings[`vfo_fir_order_factor_${vfoTabIndex}`]} onChange={handleInputChange} className="w-full bg-gray-900 border border-gray-700 rounded-xl px-4 py-2 text-xs text-white font-mono" />
                                    </div>
                                </div>
                            </div>

                            {/* 2. DOA ADVANCED SECTION */}
                            <div className="glass-card p-6 bg-black/20 border border-gray-800 rounded-2xl">
                                <div className="flex items-center justify-between mb-6">
                                    <h3 className="text-sm font-black text-emerald-400 uppercase tracking-widest">DOA Advanced</h3>
                                    <button 
                                        onClick={() => toggleSection(['en_doa', 'ant_arrangement', 'ula_direction', 'ant_spacing_meters', 'doa_method', 'doa_decorrelation_method', 'compass_offset', 'doa_fig_type', 'en_peak_hold', 'expected_num_of_sources'], true)}
                                        className="text-[10px] text-gray-500 hover:text-emerald-400 font-bold uppercase tracking-widest"
                                    >Enable Section</button>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                    <div className="flex items-center gap-4">
                                        <label className="flex items-center gap-3 cursor-pointer flex-1">
                                            <input type="checkbox" name="en_doa" checked={settings.en_doa} onChange={handleInputChange} className="w-5 h-5 rounded border-gray-700" />
                                            <span className="text-xs font-bold text-emerald-300 uppercase">Enable DOA Engine</span>
                                        </label>
                                        <input type="checkbox" checked={enabledFields.en_doa} onChange={() => toggleField('en_doa')} className="w-3 h-3" />
                                    </div>
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">Array Type</label>
                                            <input type="checkbox" checked={enabledFields.ant_arrangement} onChange={() => toggleField('ant_arrangement')} className="w-4 h-4" />
                                        </div>
                                        <select name="ant_arrangement" value={settings.ant_arrangement} onChange={handleInputChange} className={`w-full bg-gray-800 border-2 rounded-xl px-4 py-2.5 text-white focus:outline-none transition-all ${enabledFields.ant_arrangement ? 'border-emerald-500' : 'border-transparent'}`}>
                                            <option value="UCA">UCA</option>
                                            <option value="ULA">ULA</option>
                                            <option value="Custom">Custom</option>
                                        </select>
                                    </div>
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">ULA Direction</label>
                                            <input type="checkbox" checked={enabledFields.ula_direction} onChange={() => toggleField('ula_direction')} className="w-4 h-4" />
                                        </div>
                                        <select name="ula_direction" value={settings.ula_direction} onChange={handleInputChange} className={`w-full bg-gray-800 border-2 rounded-xl px-4 py-2.5 text-white focus:outline-none transition-all ${enabledFields.ula_direction ? 'border-emerald-500' : 'border-transparent'}`}>
                                            <option value="Both">Both</option>
                                            <option value="Left">Left</option>
                                            <option value="Right">Right</option>
                                        </select>
                                    </div>
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">Ant Spacing (m)</label>
                                            <input type="checkbox" checked={enabledFields.ant_spacing_meters} onChange={() => toggleField('ant_spacing_meters')} className="w-4 h-4" />
                                        </div>
                                        <input type="number" step="any" name="ant_spacing_meters" value={settings.ant_spacing_meters} onChange={handleInputChange} className={`w-full bg-gray-800 border-2 rounded-xl px-4 py-2.5 text-white font-mono ${enabledFields.ant_spacing_meters ? 'border-emerald-500' : 'border-transparent'}`} />
                                    </div>
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">DOA Method</label>
                                            <input type="checkbox" checked={enabledFields.doa_method} onChange={() => toggleField('doa_method')} className="w-4 h-4" />
                                        </div>
                                        <select name="doa_method" value={settings.doa_method} onChange={handleInputChange} className={`w-full bg-gray-800 border-2 rounded-xl px-4 py-2.5 text-white transition-all ${enabledFields.doa_method ? 'border-emerald-500' : 'border-transparent'}`}>
                                            <option value="MUSIC">MUSIC</option>
                                            <option value="Bartlett">Bartlett</option>
                                        </select>
                                    </div>
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">Decorrelation</label>
                                            <input type="checkbox" checked={enabledFields.doa_decorrelation_method} onChange={() => toggleField('doa_decorrelation_method')} className="w-4 h-4" />
                                        </div>
                                        <select name="doa_decorrelation_method" value={settings.doa_decorrelation_method} onChange={handleInputChange} className={`w-full bg-gray-800 border-2 rounded-xl px-4 py-2.5 text-white transition-all ${enabledFields.doa_decorrelation_method ? 'border-emerald-500' : 'border-transparent'}`}>
                                            <option value="Off">Off</option>
                                            <option value="Spatial Smoothing">Spatial Smoothing</option>
                                        </select>
                                    </div>
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">Compass Offset (°)</label>
                                            <input type="checkbox" checked={enabledFields.compass_offset} onChange={() => toggleField('compass_offset')} className="w-4 h-4" />
                                        </div>
                                        <input type="number" step="any" name="compass_offset" value={settings.compass_offset} onChange={handleInputChange} className={`w-full bg-gray-800 border-2 rounded-xl px-4 py-2.5 text-white font-mono ${enabledFields.compass_offset ? 'border-emerald-500' : 'border-transparent'}`} />
                                    </div>
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">DOA Fig Type</label>
                                            <input type="checkbox" checked={enabledFields.doa_fig_type} onChange={() => toggleField('doa_fig_type')} className="w-4 h-4" />
                                        </div>
                                        <select name="doa_fig_type" value={settings.doa_fig_type} onChange={handleInputChange} className={`w-full bg-gray-800 border-2 rounded-xl px-4 py-2.5 text-white transition-all ${enabledFields.doa_fig_type ? 'border-emerald-500' : 'border-transparent'}`}>
                                            <option value="Compass">Compass</option>
                                            <option value="Polar">Polar</option>
                                            <option value="Heatmap">Heatmap</option>
                                        </select>
                                    </div>
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">Expected Sources</label>
                                            <input type="checkbox" checked={enabledFields.expected_num_of_sources} onChange={() => toggleField('expected_num_of_sources')} className="w-4 h-4" />
                                        </div>
                                        <input type="number" step="any" name="expected_num_of_sources" value={settings.expected_num_of_sources} onChange={handleInputChange} className={`w-full bg-gray-800 border-2 rounded-xl px-4 py-2.5 text-white font-mono ${enabledFields.expected_num_of_sources ? 'border-emerald-500' : 'border-transparent'}`} />
                                    </div>

                                    {settings.ant_arrangement === 'Custom' && (
                                        <div className="md:col-span-2 grid grid-cols-1 md:grid-cols-2 gap-6 p-4 bg-emerald-500/5 border border-emerald-500/10 rounded-xl animate-in slide-in-from-top-2 duration-300">
                                            <div className="space-y-2">
                                                <div className="flex items-center justify-between">
                                                    <label className="text-[10px] font-bold text-emerald-400 uppercase tracking-wider">Custom Array X (m)</label>
                                                    <input type="checkbox" checked={enabledFields.custom_array_x_meters} onChange={() => toggleField('custom_array_x_meters')} className="w-3 h-3" />
                                                </div>
                                                <input type="text" name="custom_array_x_meters" value={settings.custom_array_x_meters} onChange={handleInputChange} placeholder="e.g. 0.21,0.06,-0.17..." className="w-full bg-gray-900 border border-gray-700 rounded-xl px-4 py-2 text-xs text-white font-mono" />
                                            </div>
                                            <div className="space-y-2">
                                                <div className="flex items-center justify-between">
                                                    <label className="text-[10px] font-bold text-emerald-400 uppercase tracking-wider">Custom Array Y (m)</label>
                                                    <input type="checkbox" checked={enabledFields.custom_array_y_meters} onChange={() => toggleField('custom_array_y_meters')} className="w-3 h-3" />
                                                </div>
                                                <input type="text" name="custom_array_y_meters" value={settings.custom_array_y_meters} onChange={handleInputChange} placeholder="e.g. 0.00,-0.20,-0.12..." className="w-full bg-gray-900 border border-gray-700 rounded-xl px-4 py-2 text-xs text-white font-mono" />
                                            </div>
                                            <div className="space-y-2">
                                                <div className="flex items-center justify-between">
                                                    <label className="text-[10px] font-bold text-emerald-400 uppercase tracking-wider">Array Offset (°)</label>
                                                    <input type="checkbox" checked={enabledFields.array_offset} onChange={() => toggleField('array_offset')} className="w-3 h-3" />
                                                </div>
                                                <input type="number" step="any" name="array_offset" value={settings.array_offset} onChange={handleInputChange} className="w-full bg-gray-900 border border-gray-700 rounded-xl px-4 py-2 text-xs text-white font-mono" />
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </div>

                            {/* 4. SYSTEM & NETWORK SECTION */}
                            <div className="glass-card p-6 bg-black/20 border border-gray-800 rounded-2xl">
                                <div className="flex items-center justify-between mb-6">
                                    <h3 className="text-sm font-black text-amber-400 uppercase tracking-widest">System & Network</h3>
                                    <button 
                                        onClick={() => toggleSection(['logging_level', 'krakenpro_key', 'mapping_server_url', 'rdf_mapper_server', 'ext_upd_flag'], true)}
                                        className="text-[10px] text-gray-500 hover:text-amber-400 font-bold uppercase tracking-widest"
                                    >enable section</button>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">Logging Level</label>
                                            <input type="checkbox" checked={enabledFields.logging_level} onChange={() => toggleField('logging_level')} className="w-4 h-4 rounded border-gray-700" />
                                        </div>
                                        <select name="logging_level" value={settings.logging_level} onChange={handleInputChange} className={`w-full bg-gray-800 border-2 rounded-xl px-4 py-2.5 text-white transition-all ${enabledFields.logging_level ? 'border-amber-500' : 'border-transparent'}`}>
                                            <option value="1">1 (Critical)</option>
                                            <option value="2">2 (Error)</option>
                                            <option value="3">3 (Warn)</option>
                                            <option value="4">4 (Info)</option>
                                            <option value="5">5 (Debug)</option>
                                        </select>
                                    </div>
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">KrakenPro Key</label>
                                            <input type="checkbox" checked={enabledFields.krakenpro_key} onChange={() => toggleField('krakenpro_key')} className="w-4 h-4 rounded border-gray-700" />
                                        </div>
                                        <input type="text" name="krakenpro_key" value={settings.krakenpro_key} onChange={handleInputChange} className={`w-full bg-gray-800 border-2 rounded-xl px-4 py-2.5 text-white font-mono ${enabledFields.krakenpro_key ? 'border-amber-500' : 'border-transparent'}`} />
                                    </div>
                                    <div className="space-y-2 md:col-span-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">Mapping Server URL</label>
                                            <input type="checkbox" checked={enabledFields.mapping_server_url} onChange={() => toggleField('mapping_server_url')} className="w-4 h-4 rounded border-gray-700" />
                                        </div>
                                        <input type="text" name="mapping_server_url" value={settings.mapping_server_url} onChange={handleInputChange} className={`w-full bg-gray-800 border-2 rounded-xl px-4 py-2.5 text-white font-mono ${enabledFields.mapping_server_url ? 'border-amber-500' : 'border-transparent'}`} />
                                    </div>
                                    <div className="space-y-2 md:col-span-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">RDF Mapper Server</label>
                                            <input type="checkbox" checked={enabledFields.rdf_mapper_server} onChange={() => toggleField('rdf_mapper_server')} className="w-4 h-4 rounded border-gray-700" />
                                        </div>
                                        <input type="text" name="rdf_mapper_server" value={settings.rdf_mapper_server} onChange={handleInputChange} className={`w-full bg-gray-800 border-2 rounded-xl px-4 py-2.5 text-white font-mono ${enabledFields.rdf_mapper_server ? 'border-amber-500' : 'border-transparent'}`} />
                                    </div>
                                    <div className="flex items-center gap-4">
                                        <label className="flex items-center gap-3 cursor-pointer flex-1">
                                            <input type="checkbox" name="ext_upd_flag" checked={settings.ext_upd_flag} onChange={handleInputChange} className="w-5 h-5 rounded border-gray-700" />
                                            <span className="text-xs font-bold text-amber-300 uppercase">External Updates</span>
                                        </label>
                                        <input type="checkbox" checked={enabledFields.ext_upd_flag} onChange={() => toggleField('ext_upd_flag')} className="w-3 h-3" />
                                    </div>
                                </div>
                            </div>

                            {/* 5. GPS & NAVIGATION SECTION */}
                            <div className="glass-card p-6 bg-black/20 border border-gray-800 rounded-2xl">
                                <div className="flex items-center justify-between mb-6">
                                    <h3 className="text-sm font-black text-purple-400 uppercase tracking-widest">GPS & Navigation</h3>
                                    <button 
                                        onClick={() => toggleSection(['location_source', 'latitude', 'longitude', 'heading', 'gps_fixed_heading', 'gps_min_speed'], true)}
                                        className="text-[10px] text-gray-500 hover:text-purple-400 font-bold uppercase tracking-widest"
                                    >enable section</button>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">Location Source</label>
                                            <input type="checkbox" checked={enabledFields.location_source} onChange={() => toggleField('location_source')} className="w-4 h-4" />
                                        </div>
                                        <select name="location_source" value={settings.location_source} onChange={handleInputChange} className={`w-full bg-gray-800 border-2 rounded-xl px-4 py-2.5 text-white transition-all ${enabledFields.location_source ? 'border-purple-500' : 'border-transparent'}`}>
                                            <option value="GPS">GPS</option>
                                            <option value="Static">Static</option>
                                        </select>
                                    </div>
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">Station Name / ID</label>
                                            <input type="checkbox" checked={enabledFields.station_id} onChange={() => toggleField('station_id')} className="w-4 h-4" />
                                        </div>
                                        <input type="text" name="station_id" value={settings.station_id} onChange={handleInputChange} className={`w-full bg-gray-800 border-2 rounded-xl px-4 py-2.5 text-white ${enabledFields.station_id ? 'border-purple-500' : 'border-transparent'}`} />
                                    </div>
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">Latitude</label>
                                            <input type="checkbox" checked={enabledFields.latitude} onChange={() => toggleField('latitude')} className="w-4 h-4" />
                                        </div>
                                        <input type="number" step="any" name="latitude" value={settings.latitude} onChange={handleInputChange} className={`w-full bg-gray-800 border-2 rounded-xl px-4 py-2.5 text-white font-mono ${enabledFields.latitude ? 'border-purple-500' : 'border-transparent'}`} />
                                    </div>
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">Longitude</label>
                                            <input type="checkbox" checked={enabledFields.longitude} onChange={() => toggleField('longitude')} className="w-4 h-4" />
                                        </div>
                                    <input type="number" step="any" name="longitude" value={settings.longitude} onChange={handleInputChange} className={`w-full bg-gray-800 border-2 rounded-xl px-4 py-2.5 text-white font-mono ${enabledFields.longitude ? 'border-purple-500' : 'border-transparent'}`} />
                                    </div>
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">Heading (°)</label>
                                            <input type="checkbox" checked={enabledFields.heading} onChange={() => toggleField('heading')} className="w-4 h-4" />
                                        </div>
                                        <input type="number" step="any" name="heading" value={settings.heading} onChange={handleInputChange} className={`w-full bg-gray-800 border-2 rounded-xl px-4 py-2.5 text-white font-mono ${enabledFields.heading ? 'border-purple-500' : 'border-transparent'}`} />
                                    </div>
                                    <div className="flex items-center gap-4">
                                        <label className="flex items-center gap-3 cursor-pointer flex-1">
                                            <input type="checkbox" name="gps_fixed_heading" checked={settings.gps_fixed_heading} onChange={handleInputChange} className="w-5 h-5 rounded border-gray-700" />
                                            <span className="text-xs font-bold text-purple-300 uppercase">Fixed Heading</span>
                                        </label>
                                        <input type="checkbox" checked={enabledFields.gps_fixed_heading} onChange={() => toggleField('gps_fixed_heading')} className="w-3 h-3" />
                                    </div>
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">Min GPS Speed</label>
                                            <input type="checkbox" checked={enabledFields.gps_min_speed} onChange={() => toggleField('gps_min_speed')} className="w-4 h-4" />
                                        </div>
                                        <input type="number" step="any" name="gps_min_speed" value={settings.gps_min_speed} onChange={handleInputChange} className={`w-full bg-gray-800 border-2 rounded-xl px-4 py-2.5 text-white font-mono ${enabledFields.gps_min_speed ? 'border-purple-500' : 'border-transparent'}`} />
                                    </div>
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">Min Speed Dur. (s)</label>
                                            <input type="checkbox" checked={enabledFields.gps_min_speed_duration} onChange={() => toggleField('gps_min_speed_duration')} className="w-4 h-4" />
                                        </div>
                                        <input type="number" step="any" name="gps_min_speed_duration" value={settings.gps_min_speed_duration} onChange={handleInputChange} className={`w-full bg-gray-800 border-2 rounded-xl px-4 py-2.5 text-white font-mono ${enabledFields.gps_min_speed_duration ? 'border-purple-500' : 'border-transparent'}`} />
                                    </div>
                                </div>
                            </div>
                            {/* 6. VFO & PROCESSING SECTION */}
                            <div className="glass-card p-6 bg-black/20 border border-gray-800 rounded-2xl">
                                <div className="flex items-center justify-between mb-6">
                                    <h3 className="text-sm font-black text-rose-400 uppercase tracking-widest">VFO & Processing</h3>
                                    <button 
                                        onClick={() => toggleSection(['en_system_control', 'en_beta_features', 'doa_data_format', 'en_peak_hold', 'disable_tooltips'], true)}
                                        className="text-[10px] text-gray-500 hover:text-rose-400 font-bold uppercase tracking-widest"
                                    >enable section</button>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                    <div className="flex items-center gap-4">
                                        <label className="flex items-center gap-3 cursor-pointer flex-1">
                                            <input type="checkbox" name="en_system_control" checked={settings.en_system_control} onChange={handleInputChange} className="w-5 h-5 rounded border-gray-700" />
                                            <span className="text-xs font-bold text-rose-300 uppercase">System Control</span>
                                        </label>
                                        <input type="checkbox" checked={enabledFields.en_system_control} onChange={() => toggleField('en_system_control')} className="w-3 h-3" />
                                    </div>
                                    <div className="flex items-center gap-4">
                                        <label className="flex items-center gap-3 cursor-pointer flex-1">
                                            <input type="checkbox" name="en_beta_features" checked={settings.en_beta_features} onChange={handleInputChange} className="w-5 h-5 rounded border-gray-700" />
                                            <span className="text-xs font-bold text-rose-300 uppercase">Beta Features</span>
                                        </label>
                                        <input type="checkbox" checked={enabledFields.en_beta_features} onChange={() => toggleField('en_beta_features')} className="w-3 h-3" />
                                    </div>
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">DOA Data Format</label>
                                            <input type="checkbox" checked={enabledFields.doa_data_format} onChange={() => toggleField('doa_data_format')} className="w-4 h-4" />
                                        </div>
                                        <select name="doa_data_format" value={settings.doa_data_format} onChange={handleInputChange} className={`w-full bg-gray-800 border-2 rounded-xl px-4 py-2.5 text-white transition-all ${enabledFields.doa_data_format ? 'border-rose-500' : 'border-transparent'}`}>
                                            <option value="Kraken App">Kraken App</option>
                                            <option value="JSON">JSON</option>
                                        </select>
                                    </div>
                                    <div className="flex items-center gap-4">
                                        <label className="flex items-center gap-3 cursor-pointer flex-1">
                                            <input type="checkbox" name="en_peak_hold" checked={settings.en_peak_hold} onChange={handleInputChange} className="w-5 h-5 rounded border-gray-700" />
                                            <span className="text-xs font-bold text-rose-300 uppercase">Peak Hold</span>
                                        </label>
                                        <input type="checkbox" checked={enabledFields.en_peak_hold} onChange={() => toggleField('en_peak_hold')} className="w-3 h-3" />
                                    </div>
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">VFO Mode</label>
                                            <input type="checkbox" checked={enabledFields.vfo_mode} onChange={() => toggleField('vfo_mode')} className="w-4 h-4" />
                                        </div>
                                        <select name="vfo_mode" value={settings.vfo_mode} onChange={handleInputChange} className={`w-full bg-gray-800 border-2 rounded-xl px-4 py-2.5 text-white transition-all ${enabledFields.vfo_mode ? 'border-rose-500' : 'border-transparent'}`}>
                                            <option value="Standard">Standard</option>
                                            <option value="Advanced">Advanced</option>
                                        </select>
                                    </div>
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">Max Demod Timeout</label>
                                            <input type="checkbox" checked={enabledFields.max_demod_timeout} onChange={() => toggleField('max_demod_timeout')} className="w-4 h-4" />
                                        </div>
                                        <input type="number" step="any" name="max_demod_timeout" value={settings.max_demod_timeout} onChange={handleInputChange} className={`w-full bg-gray-800 border-2 rounded-xl px-4 py-2.5 text-white font-mono ${enabledFields.max_demod_timeout ? 'border-rose-500' : 'border-transparent'}`} />
                                    </div>
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">DSP Decimation</label>
                                            <input type="checkbox" checked={enabledFields.dsp_decimation} onChange={() => toggleField('dsp_decimation')} className="w-4 h-4" />
                                        </div>
                                        <input type="number" step="any" name="dsp_decimation" value={settings.dsp_decimation} onChange={handleInputChange} className={`w-full bg-gray-800 border-2 rounded-xl px-4 py-2.5 text-white font-mono ${enabledFields.dsp_decimation ? 'border-rose-500' : 'border-transparent'}`} />
                                    </div>
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">Active VFOs</label>
                                            <input type="checkbox" checked={enabledFields.active_vfos} onChange={() => toggleField('active_vfos')} className="w-4 h-4" />
                                        </div>
                                        <input type="number" step="any" name="active_vfos" value={settings.active_vfos} onChange={handleInputChange} className={`w-full bg-gray-800 border-2 rounded-xl px-4 py-2.5 text-white font-mono ${enabledFields.active_vfos ? 'border-rose-500' : 'border-transparent'}`} />
                                    </div>
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">Output VFO</label>
                                            <input type="checkbox" checked={enabledFields.output_vfo} onChange={() => toggleField('output_vfo')} className="w-4 h-4" />
                                        </div>
                                        <input type="number" step="any" name="output_vfo" value={settings.output_vfo} onChange={handleInputChange} className={`w-full bg-gray-800 border-2 rounded-xl px-4 py-2.5 text-white font-mono ${enabledFields.output_vfo ? 'border-rose-500' : 'border-transparent'}`} />
                                    </div>
                                    <div className="flex items-center gap-4">
                                        <label className="flex items-center gap-3 cursor-pointer flex-1">
                                            <input type="checkbox" name="en_optimize_short_bursts" checked={settings.en_optimize_short_bursts} onChange={handleInputChange} className="w-5 h-5 rounded border-gray-700" />
                                            <span className="text-xs font-bold text-rose-300 uppercase">Optimize Bursts</span>
                                        </label>
                                        <input type="checkbox" checked={enabledFields.en_optimize_short_bursts} onChange={() => toggleField('en_optimize_short_bursts')} className="w-3 h-3" />
                                    </div>
                                    <div className="flex items-center gap-4">
                                        <label className="flex items-center gap-3 cursor-pointer flex-1">
                                            <input type="checkbox" name="disable_tooltips" checked={settings.disable_tooltips === 1} onChange={(e) => setSettings(prev => ({ ...prev, disable_tooltips: e.target.checked ? 1 : 0 }))} className="w-5 h-5 rounded border-gray-700" />
                                            <span className="text-xs font-bold text-rose-300 uppercase">Disable Tooltips</span>
                                        </label>
                                        <input type="checkbox" checked={enabledFields.disable_tooltips} onChange={() => toggleField('disable_tooltips')} className="w-3 h-3" />
                                    </div>
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">Spectrum Calc</label>
                                            <input type="checkbox" checked={enabledFields.spectrum_calculation} onChange={() => toggleField('spectrum_calculation')} className="w-4 h-4 rounded border-gray-700" />
                                        </div>
                                        <select name="spectrum_calculation" value={settings.spectrum_calculation} onChange={handleInputChange} className={`w-full bg-gray-800 border-2 rounded-xl px-4 py-2.5 text-white transition-all ${enabledFields.spectrum_calculation ? 'border-rose-500' : 'border-transparent'}`}>
                                            <option value="All">All</option>
                                            <option value="None">None</option>
                                            <option value="Peak">Peak</option>
                                        </select>
                                    </div>
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">Default Squelch Mode</label>
                                            <input type="checkbox" checked={enabledFields.vfo_default_squelch_mode} onChange={() => toggleField('vfo_default_squelch_mode')} className="w-4 h-4 rounded border-gray-700" />
                                        </div>
                                        <select name="vfo_default_squelch_mode" value={settings.vfo_default_squelch_mode} onChange={handleInputChange} className={`w-full bg-gray-800 border-2 rounded-xl px-4 py-2.5 text-white transition-all ${enabledFields.vfo_default_squelch_mode ? 'border-rose-500' : 'border-transparent'}`}>
                                            <option value="Auto">Auto</option>
                                            <option value="Manual">Manual</option>
                                        </select>
                                    </div>
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">Default Demod</label>
                                            <input type="checkbox" checked={enabledFields.vfo_default_demod} onChange={() => toggleField('vfo_default_demod')} className="w-4 h-4 rounded border-gray-700" />
                                        </div>
                                        <select name="vfo_default_demod" value={settings.vfo_default_demod} onChange={handleInputChange} className={`w-full bg-gray-800 border-2 rounded-xl px-4 py-2.5 text-white transition-all ${enabledFields.vfo_default_demod ? 'border-rose-500' : 'border-transparent'}`}>
                                            <option value="None">None</option>
                                            <option value="AM">AM</option>
                                            <option value="USB">USB</option>
                                            <option value="LSB">LSB</option>
                                            <option value="WFM">WFM</option>
                                            <option value="NFM">NFM</option>
                                        </select>
                                    </div>
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-bold text-gray-400 uppercase tracking-wider">Default IQ</label>
                                            <input type="checkbox" checked={enabledFields.vfo_default_iq} onChange={() => toggleField('vfo_default_iq')} className="w-4 h-4 rounded border-gray-700" />
                                        </div>
                                        <select name="vfo_default_iq" value={settings.vfo_default_iq} onChange={handleInputChange} className={`w-full bg-gray-800 border-2 rounded-xl px-4 py-2.5 text-white transition-all ${enabledFields.vfo_default_iq ? 'border-rose-500' : 'border-transparent'}`}>
                                            <option value="True">True</option>
                                            <option value="False">False</option>
                                        </select>
                                    </div>
                                </div>
                            </div>

                            {/* Push Activity Log */}
                            <div className="glass-card p-4 bg-black/40 border border-gray-800 rounded-2xl flex-1 flex flex-col min-h-[150px]">
                                <h3 className="text-[10px] font-black text-gray-500 uppercase tracking-widest mb-2">Push Activity Log</h3>
                                <div className="flex-1 bg-black/60 rounded-lg p-3 font-mono text-[9px] overflow-y-auto custom-scrollbar">
                                    {logs.length === 0 ? (
                                        <span className="text-gray-700 italic text-[10px]">No activity recorded yet.</span>
                                    ) : (
                                        logs.map((log, i) => (
                                            <div key={i} className={`mb-1 ${log.includes('FAILED') || log.includes('ERROR') ? 'text-red-400' : log.includes('SUCCESS') ? 'text-green-400' : 'text-gray-400'}`}>
                                                {log}
                                            </div>
                                        ))
                                    )}
                                </div>
                            </div>
                        </div>

                        {/* RIGHT COLUMN: Target Stations & Execution (4/12 - Scrollable Sidebar) */}
                        <div className="lg:col-span-4 flex flex-col gap-4 h-full overflow-y-auto pr-1 custom-scrollbar">
                            
                            {/* Station Selection */}
                            <div className="glass-card p-4 bg-black/20 border border-gray-800 rounded-2xl flex flex-col shrink-0">
                                <div className="flex items-center justify-between mb-3">
                                    <h3 className="text-xs font-black text-white uppercase tracking-widest">Push Targets</h3>
                                    <div className="flex gap-2">
                                        <button onClick={selectAllStations} className="text-[9px] font-bold text-blue-400 uppercase tracking-tighter">All</button>
                                        <button onClick={deselectAllStations} className="text-[9px] font-bold text-gray-500 uppercase tracking-tighter">None</button>
                                    </div>
                                </div>

                                <div className="max-h-48 overflow-y-auto pr-1 space-y-1 custom-scrollbar">
                                    {stations.map(station => (
                                        <button 
                                            key={station.station_id} 
                                            onClick={() => handleStationToggle(station.station_id)}
                                            className={`w-full flex items-center justify-between px-2 py-1.5 rounded-lg border transition-all text-left ${selectedStations.includes(station.station_id) ? 'bg-blue-600/10 border-blue-500/50' : 'bg-gray-800/20 border-gray-800/40 hover:bg-gray-800/40'}`}
                                        >
                                            <div className="flex items-center gap-2">
                                                <div className={`w-2 h-2 rounded-full ${selectedStations.includes(station.station_id) ? 'bg-blue-500 shadow-[0_0_6px_rgba(59,130,246,0.6)]' : 'bg-gray-700'}`} />
                                                <div>
                                                    <div className="text-[10px] font-black text-white uppercase truncate max-w-[140px] leading-tight">{station.name}</div>
                                                    <div className="text-[8px] font-mono text-gray-500 leading-none mt-0.5">{station.ip_address}</div>
                                                </div>
                                            </div>
                                            {stationStatuses.find(s => s.id === station.station_id)?.status === 'pending' && <Loader2 className="w-2.5 h-2.5 text-blue-400 animate-spin" />}
                                            {stationStatuses.find(s => s.id === station.station_id)?.status === 'success' && <CheckCircle2 className="w-2.5 h-2.5 text-green-500" />}
                                            {stationStatuses.find(s => s.id === station.station_id)?.status === 'failed' && <AlertTriangle className="w-2.5 h-2.5 text-red-500" />}
                                        </button>
                                    ))}
                                </div>

                                {/* Status Progress Summary */}
                                {isPushing && (
                                    <div className="mt-3 p-2 bg-blue-500/10 border border-blue-500/20 rounded-lg flex items-center gap-2">
                                        <Loader2 className="w-3.5 h-3.5 text-blue-400 animate-spin" />
                                        <span className="text-[10px] font-bold text-blue-300 uppercase tracking-widest">Executing Batch...</span>
                                    </div>
                                )}
                                {summary && (
                                    <div className={`mt-3 p-2 border rounded-lg flex items-center gap-2 animate-in slide-in-from-bottom-2 ${summary.includes('failed') ? 'bg-red-500/10 border-red-500/20 text-red-400' : 'bg-green-500/10 border-green-500/20 text-green-400'}`}>
                                        <CheckCircle2 className="w-3.5 h-3.5" />
                                        <span className="text-[10px] font-black uppercase tracking-tight">{summary}</span>
                                    </div>
                                )}
                            </div>

                            {/* JSON Diff Preview */}
                            <div className="glass-card p-4 bg-black/40 border border-gray-800 rounded-2xl flex flex-col shrink-0">
                                <h3 className="text-xs font-black text-gray-400 uppercase tracking-widest mb-3">Payload Preview</h3>
                                <div className="bg-black/60 rounded-xl p-3 border border-gray-800 overflow-hidden max-h-36">
                                    <pre className="text-[9px] font-mono text-emerald-400/80 overflow-x-auto overflow-y-auto max-h-28 custom-scrollbar">
                                        {Object.keys(getEnabledSettings()).length > 0 ? jsonPreview : '// No fields enabled'}
                                    </pre>
                                </div>
                                <div className="mt-3 flex flex-col gap-2">
                                    <button 
                                        disabled={isPushing || selectedStations.length === 0 || Object.keys(getEnabledSettings()).length === 0}
                                        onClick={pushUpdates}
                                        className="w-full bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 disabled:from-gray-700 disabled:to-gray-800 text-white font-black py-3 px-4 rounded-xl shadow-lg shadow-blue-500/20 transition-all flex items-center justify-center gap-2 disabled:cursor-not-allowed group text-xs"
                                    >
                                        {isPushing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4 group-hover:scale-110 transition-transform" />}
                                        <span className="uppercase tracking-[0.15em]">{isPushing ? 'Updating...' : 'Push to Stations'}</span>
                                    </button>

                                    {!isPushing && selectedStations.length === 0 && (
                                        <p className="text-[9px] text-red-400 font-black uppercase tracking-widest text-center animate-pulse">
                                            Select Stations to Update
                                        </p>
                                    )}
                                    {!isPushing && selectedStations.length > 0 && Object.keys(getEnabledSettings()).length === 0 && (
                                        <p className="text-[9px] text-amber-400 font-black uppercase tracking-widest text-center animate-pulse">
                                            Enable Fields to Update (Checkboxes)
                                        </p>
                                    )}
                                </div>
                            </div>

                        </div>
                    </div>
                </div>

                {/* Footer Controls */}
                <div className="p-4 bg-black/80 border-t border-gray-800 flex justify-between items-center rounded-b-2xl shrink-0 z-10">
                    <div className="flex items-center gap-6 text-[10px] font-bold text-gray-500 uppercase tracking-widest">
                        <span>Fields Enabled: {Object.values(enabledFields).filter(Boolean).length}</span>
                        <span>Targets: {selectedStations.length}</span>
                    </div>
                    <div className="flex gap-4">
                        <button onClick={onClose} className="px-6 py-2.5 rounded-xl text-gray-400 hover:text-white font-black uppercase tracking-widest transition-all">Cancel</button>
                        <button className="px-6 py-2.5 bg-white/5 hover:bg-white/10 border border-white/5 rounded-xl text-white font-black uppercase tracking-widest transition-all flex items-center gap-2">
                            <span className="text-xs">Import Local Config</span>
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default GlobalConfigModal;
