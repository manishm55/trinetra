import React, { useState } from 'react';
import { Station } from '../types';
import { X, Plus, Trash2, Edit2, Save, RotateCcw, Activity, ExternalLink } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { apiUrl } from '../utils/api';

interface StationManagerProps {
    isOpen: boolean;
    onClose: () => void;
    stations: Station[];
    onUpdate: () => void;
    onQuickTune?: (stationId: number) => void;
}

const StationManager: React.FC<StationManagerProps> = ({ isOpen, onClose, stations, onUpdate, onQuickTune }) => {
    const { token, user } = useAuth();
    const [editingId, setEditingId] = useState<number | null>(null);
    const [isAdding, setIsAdding] = useState(false);
    const [availableUsers, setAvailableUsers] = useState<any[]>([]);
    const [selectedStationIds, setSelectedStationIds] = useState<number[]>([]);
    const [bulkUserId, setBulkUserId] = useState<number | string>('');
    const [isBulkAssigning, setIsBulkAssigning] = useState(false);
    const [isLoadingUsers, setIsLoadingUsers] = useState(false);

    React.useEffect(() => {
        if (isOpen && user?.role === 'admin' && token) {
            setIsLoadingUsers(true);
            fetch(apiUrl('/api/users'), {
                headers: { 'Authorization': `Bearer ${token}` }
            })
                .then(res => res.json())
                .then(data => setAvailableUsers(data))
                .catch(console.error)
                .finally(() => setIsLoadingUsers(false));
        }
    }, [isOpen, user, token]);

    // Form State
    const [formData, setFormData] = useState<Partial<Station>>({});

    if (!isOpen) return null;

    const handleEdit = (station: Station) => {
        setEditingId(station.station_id);
        const adminUser = availableUsers.find(u => u.role === 'admin');
        const currentUsers = (station as any).user_ids || [];

        // Ensure Admin included in loaded data if not already (for safety)
        if (adminUser && !currentUsers.includes(adminUser.id)) {
            currentUsers.push(adminUser.id);
        }

        setFormData({ ...station, user_ids: currentUsers });
        setIsAdding(false);
    };

    const handleAdd = () => {
        setIsAdding(true);
        setEditingId(null);
        // Default to assigning to current user (admin)
        const adminUser = availableUsers.find(u => u.role === 'admin');
        // Fallback to current user if availableUsers not loaded yet
        const initialUserIds = adminUser ? [adminUser.id] : (user?.id ? [user.id] : []);

        setFormData({
            // station_id: Auto-increment
            name: '',
            apikey: '',
            latitude: 0,
            longitude: 0,
            freq: 433000000,
            antenna_type: 'UCA',
            active: true,
            group_id: 1,
            heading: 0,
            calibration_offset_deg: 0,
            weight: 1.0,
            noise_floor: -120,
            beamwidth: 360,
            ip_address: '',
            ssh_username: '',
            ssh_password: '',
            ssh_key: '',
            user_ids: initialUserIds,
        });
    };

    const handleSave = async () => {
        if (!formData.name) {
            alert('Name is required');
            return;
        }

        // Frontend validation for API key
        if (formData.apikey && (formData.apikey.length < 8 || formData.apikey.length > 64)) {
            alert('API Key must be between 8 and 64 characters');
            return;
        }

        try {
            const url = isAdding
                ? apiUrl('/api/stations')
                : apiUrl(`/api/stations/${formData.station_id}`);

            const method = isAdding ? 'POST' : 'PUT';

            const headers: HeadersInit = { 'Content-Type': 'application/json' };
            if (token) {
                headers['Authorization'] = `Bearer ${token}`;
            }

            const res = await fetch(url, {
                method,
                headers,
                body: JSON.stringify(formData)
            });

            if (res.ok) {
                setEditingId(null);
                setIsAdding(false);
                onUpdate(); // Refresh parent data
            } else {
                // Try to get error message from response
                try {
                    const data = await res.json();
                    alert(data.error || 'Failed to save station');
                } catch {
                    alert('Failed to save station');
                }
            }
        } catch (e) {
            console.error(e);
            alert('Error saving station');
        }
    };



    // ... inside render ... 
    // Need to find the input render block


    const handleDelete = async (id: number) => {
        if (!confirm('Are you sure you want to delete this station?')) return;

        try {
            const headers: HeadersInit = {};
            if (token) {
                headers['Authorization'] = `Bearer ${token}`;
            }
            await fetch(apiUrl(`/api/stations/${id}`), {
                method: 'DELETE',
                headers
            });
            onUpdate(); // Refresh parent data
        } catch (e) {
            console.error(e);
        }
    };

    const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
        const { name, value, type } = e.target;
        let val: any = value;
        if (type === 'number') val = parseFloat(value);
        if (type === 'checkbox') val = (e.target as HTMLInputElement).checked;
        if (name === 'user_ids') {
            const selectedIds = Array.from((e.target as HTMLSelectElement).selectedOptions).map(o => parseInt(o.value));

            // Enforce Admin is always selected
            const adminUser = availableUsers.find(u => u.role === 'admin');
            if (adminUser) {
                if (!selectedIds.includes(adminUser.id)) {
                    // Logic: If user tried to deselect admin, add it back.
                    // This forces Admin to stick.
                    selectedIds.push(adminUser.id);
                }
            }
            val = selectedIds;
        }

        setFormData(prev => ({ ...prev, [name]: val }));
    };

    const toggleSelectAll = () => {
        if (selectedStationIds.length === stations.length) {
            setSelectedStationIds([]);
        } else {
            setSelectedStationIds(stations.map(s => s.station_id));
        }
    };

    const toggleSelect = (id: number) => {
        setSelectedStationIds(prev =>
            prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]
        );
    };

    const handleBulkAssign = async () => {
        if (!bulkUserId || selectedStationIds.length === 0) return;

        setIsBulkAssigning(true);
        try {
            const promises = selectedStationIds.map(id => {
                const headers: HeadersInit = { 'Content-Type': 'application/json' };
                if (token) headers['Authorization'] = `Bearer ${token}`;

                // Calculate the new user_ids list for each station
                // We need the current station object to know existing assignments
                const station = stations.find(s => s.station_id === id);
                if (!station) return Promise.resolve();



                // If assigning 'null' (unassign), we can't fully remove admin if logic enforces it
                // But bulk assign usually means "ADD/SET" permissions?
                // The current bulk logic in prev code was:
                // body: JSON.stringify({ user_ids: bulkUserId === 'null' ? [] : [Number(bulkUserId)] })
                // This REPLACES assignments.

                // We must ensure Admin is preserved.
                const adminUser = availableUsers.find(u => u.role === 'admin');
                let newUserIds: number[] = [];

                if (bulkUserId !== 'null') {
                    newUserIds = [Number(bulkUserId)];
                } else {
                    newUserIds = [];
                }

                // Always add Admin
                if (adminUser && !newUserIds.includes(adminUser.id)) {
                    newUserIds.push(adminUser.id);
                }

                return fetch(apiUrl(`/api/stations/${id}`), {
                    method: 'PUT',
                    headers,
                    body: JSON.stringify({ user_ids: newUserIds })
                });
            });

            await Promise.all(promises);
            setSelectedStationIds([]);
            setBulkUserId('');
            onUpdate(); // Refresh parent data
            alert(`Successfully assigned ${selectedStationIds.length} stations.`);
        } catch (e) {
            console.error(e);
            alert('Failed to assign stations.');
        } finally {
            setIsBulkAssigning(false);
        }
    };

    return (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-[5000] backdrop-blur-sm">
            <div className="bg-gray-900 border border-gray-700 rounded-lg w-full max-w-6xl max-h-[90vh] flex flex-col shadow-2xl">
                {/* Header */}
                <div className="p-4 border-b border-gray-700 flex justify-between items-center bg-gray-800 rounded-t-lg">
                    <h2 className="text-xl font-bold flex items-center gap-2 text-white">
                        <RotateCcw className="text-blue-400" /> Station Management
                    </h2>
                    <button onClick={onClose} className="text-gray-400 hover:text-white transition-colors">
                        <X size={24} />
                    </button>
                </div>

                {/* Content */}
                <div className="p-4 overflow-y-auto flex-1">
                    {/* List Header */}
                    <div className="flex justify-between items-center mb-4">
                        <p className="text-gray-400 text-sm">Manage configuration for KrakenSDR stations.</p>
                        <div className="flex items-center gap-4">
                            {user?.role === 'admin' && selectedStationIds.length > 0 && (
                                <div className="flex items-center gap-2 bg-blue-900/40 border border-blue-500/30 px-3 py-1.5 rounded-xl animate-in fade-in slide-in-from-top-2 duration-300">
                                    <span className="text-xs font-bold text-blue-300 uppercase tracking-tighter">
                                        {selectedStationIds.length} Selected
                                    </span>
                                    <select
                                        value={bulkUserId}
                                        onChange={(e) => setBulkUserId(e.target.value)}
                                        className="bg-gray-800 border border-gray-700 text-white text-xs rounded-lg px-2 py-1 outline-none"
                                    >
                                        <option value="">Assign To...</option>
                                        <option value="null">(Unassigned)</option>
                                        {isLoadingUsers ? (
                                            <option disabled>Loading users...</option>
                                        ) : (
                                            availableUsers.map(u => (
                                                <option key={u.id} value={u.id}>{u.username}</option>
                                            ))
                                        )}
                                    </select>
                                    <button
                                        onClick={handleBulkAssign}
                                        disabled={!bulkUserId || isBulkAssigning}
                                        className="bg-blue-600 hover:bg-blue-500 text-white text-[10px] font-bold uppercase px-3 py-1 rounded-lg transition-all disabled:opacity-50"
                                    >
                                        {isBulkAssigning ? '...' : 'Assign'}
                                    </button>
                                    <button
                                        onClick={() => setSelectedStationIds([])}
                                        className="text-gray-400 hover:text-white transition-colors"
                                    >
                                        <X size={14} />
                                    </button>
                                </div>
                            )}
                            {user?.role === 'admin' && (
                                <button
                                    onClick={handleAdd}
                                    disabled={isAdding || editingId !== null}
                                    className="bg-blue-600 hover:bg-blue-500 text-white px-3 py-2 rounded flex items-center gap-2 text-sm disabled:opacity-50 transition-colors"
                                >
                                    <Plus size={16} /> Add Station
                                </button>
                            )}
                        </div>
                    </div>

                    <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse min-w-[1000px]">
                            <thead>
                                <tr className="text-gray-500 text-xs uppercase border-b border-gray-700">
                                    {user?.role === 'admin' && (
                                        <th className="p-2 w-10">
                                            <input
                                                type="checkbox"
                                                checked={stations.length > 0 && selectedStationIds.length === stations.length}
                                                onChange={toggleSelectAll}
                                                className="cursor-pointer"
                                            />
                                        </th>
                                    )}
                                    <th className="p-2">Name / ID</th>
                                    {user?.role === 'admin' && <th className="p-2">Assigned To</th>}
                                    <th className="p-2">API Key</th>
                                    <th className="p-2">IP Address</th>
                                    <th className="p-2">SSH Credentials</th>
                                    <th className="p-2">Location (Lat, Lon)</th>
                                    <th className="p-2">Config (Antenna)</th>
                                    <th className="p-2">Heading</th>
                                    <th className="p-2 text-blue-400">Cal Offset</th>
                                    <th className="p-2 text-blue-400">Weight</th>
                                    <th className="p-2">Status</th>
                                    <th className="p-2 text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-800">
                                {/* Edit/Add Row */}
                                {(isAdding || editingId !== null) && (
                                    <tr className="bg-gray-800/50">
                                        {user?.role === 'admin' && <td></td>}
                                        <td className="p-2 align-top">
                                            <div className="flex flex-col gap-1">
                                                <input
                                                    type="text"
                                                    name="name"
                                                    value={formData.name || ''}
                                                    onChange={handleChange}
                                                    className="bg-gray-900 border border-gray-700 rounded p-1 w-32 text-sm text-white"
                                                    placeholder="Name"
                                                />
                                                {isAdding ? (
                                                    <div className="bg-gray-900/50 border border-gray-700 rounded p-1 w-32 text-xs text-gray-500 italic flex items-center px-2">
                                                        Auto-generated
                                                    </div>
                                                ) : (
                                                    <input
                                                        type="number"
                                                        name="station_id"
                                                        value={formData.station_id}
                                                        disabled={true}
                                                        className="bg-gray-900 border border-gray-700 rounded p-1 w-32 text-xs text-gray-300 opacity-50 cursor-not-allowed"
                                                    />
                                                )}
                                            </div>
                                        </td>
                                        {user?.role === 'admin' && (
                                            <td className="p-2 align-top">
                                                <select
                                                    name="user_ids"
                                                    multiple
                                                    value={(formData.user_ids || []).map(String)}
                                                    onChange={handleChange}
                                                    className="bg-gray-900 border border-gray-700 rounded p-1 w-32 text-sm text-white h-20"
                                                >
                                                    {isLoadingUsers ? (
                                                        <option disabled>Loading...</option>
                                                    ) : (
                                                        availableUsers.map(u => (
                                                            <option key={u.id} value={u.id}>{u.username}</option>
                                                        ))
                                                    )}
                                                </select>
                                                <div className="text-[9px] text-gray-500 mt-1 italic">Hold Ctrl/Cmd to select multiple</div>
                                            </td>
                                        )}
                                        <td className="p-2 align-top">
                                            <input
                                                type="text"
                                                name="apikey"
                                                value={formData.apikey || ''}
                                                onChange={handleChange}
                                                className="bg-gray-900 border border-gray-700 rounded p-1 w-32 text-sm text-white font-mono"
                                                placeholder="API Key"
                                                title="API Key must be between 8 and 64 characters"
                                            />
                                            <div className="text-[9px] text-gray-500 mt-1 italic">8-64 chars</div>

                                        </td>
                                        <td className="p-2 align-top">
                                            <input
                                                type="text"
                                                name="ip_address"
                                                value={formData.ip_address || ''}
                                                onChange={handleChange}
                                                className="bg-gray-900 border border-gray-700 rounded p-1 w-32 text-sm text-white"
                                                placeholder="192.168.1.100"
                                            />
                                        </td>
                                        <td className="p-2 align-top">
                                            <div className="flex flex-col gap-1">
                                                <input
                                                    type="text"
                                                    name="ssh_username"
                                                    value={formData.ssh_username || ''}
                                                    onChange={handleChange}
                                                    className="bg-gray-900 border border-gray-700 rounded p-1 w-32 text-xs text-white"
                                                    placeholder="SSH User"
                                                />
                                                <input
                                                    type="password"
                                                    name="ssh_password"
                                                    value={formData.ssh_password || ''}
                                                    onChange={handleChange}
                                                    className="bg-gray-900 border border-gray-700 rounded p-1 w-32 text-xs text-white"
                                                    placeholder="SSH Password"
                                                />
                                                <textarea
                                                    name="ssh_key"
                                                    value={formData.ssh_key || ''}
                                                    onChange={(e: any) => setFormData(prev => ({ ...prev, ssh_key: e.target.value }))}
                                                    className="bg-gray-900 border border-gray-700 rounded p-1 w-32 text-[10px] text-white h-12 custom-scrollbar"
                                                    placeholder="SSH Key (Optional)"
                                                />
                                            </div>
                                        </td>
                                        <td className="p-2 align-top">
                                            <div className="flex flex-col gap-1">
                                                <input
                                                    type="number"
                                                    name="latitude"
                                                    step="0.000001"
                                                    value={formData.latitude}
                                                    onChange={handleChange}
                                                    className="bg-gray-900 border border-gray-700 rounded p-1 w-32 text-sm text-white"
                                                    placeholder="Lat"
                                                    title="Latitude must be between -90 and 90"
                                                />

                                                <input
                                                    type="number"
                                                    name="longitude"
                                                    step="0.000001"
                                                    value={formData.longitude}
                                                    onChange={handleChange}
                                                    className="bg-gray-900 border border-gray-700 rounded p-1 w-32 text-sm text-white"
                                                    placeholder="Lon"
                                                    title="Longitude must be between -180 and 180"
                                                />
                                                <div className="text-[9px] text-gray-500 mt-0.5 italic">VALID RANGE: -90, -180 to 90, 180</div>

                                            </div>
                                        </td>
                                        <td className="p-2 align-top">
                                            <div className="flex flex-col gap-1">
                                                {/* Frequency hidden as per user request */}
                                                <select
                                                    name="antenna_type"
                                                    value={formData.antenna_type}
                                                    onChange={handleChange}
                                                    className="bg-gray-900 border border-gray-700 rounded p-1 w-28 text-sm text-white"
                                                >
                                                    <option value="UCA">UCA</option>
                                                    <option value="ULA">ULA</option>
                                                </select>
                                            </div>
                                        </td>
                                        <td className="p-2 align-top">
                                            <input
                                                type="number"
                                                name="heading"
                                                value={formData.heading}
                                                onChange={handleChange}
                                                className="bg-gray-900 border border-gray-700 rounded p-1 w-20 text-sm text-white"
                                            />
                                        </td>
                                        <td className="p-2 align-top">
                                            <input
                                                type="number"
                                                name="calibration_offset_deg"
                                                value={formData.calibration_offset_deg || 0}
                                                onChange={handleChange}
                                                className="bg-gray-900 border border-blue-900/50 rounded p-1 w-20 text-sm text-blue-200"
                                            />
                                        </td>
                                        <td className="p-2 align-top">
                                            <input
                                                type="number"
                                                name="weight"
                                                step="0.1"
                                                value={formData.weight || 1.0}
                                                onChange={handleChange}
                                                className="bg-gray-900 border border-blue-900/50 rounded p-1 w-16 text-sm text-blue-200"
                                            />
                                        </td>
                                        <td className="p-2 align-top">
                                            <label className="flex items-center gap-2 cursor-pointer text-white">
                                                <input
                                                    type="checkbox"
                                                    name="active"
                                                    checked={formData.active}
                                                    onChange={handleChange}
                                                /> Active
                                            </label>
                                        </td>
                                        <td className="p-2 text-right align-top">
                                            <div className="flex justify-end gap-2">
                                                <button onClick={handleSave} className="text-green-400 hover:text-green-300 p-1">
                                                    <Save size={18} />
                                                </button>
                                                <button onClick={() => { setIsAdding(false); setEditingId(null); }} className="text-gray-400 hover:text-gray-300 p-1">
                                                    <X size={18} />
                                                </button>
                                            </div>
                                        </td>
                                    </tr>
                                )}

                                {/* Station List */}
                                {stations.map(station => (
                                    <tr key={station.station_id} className={`hover:bg-gray-800/30 transition-colors ${editingId === station.station_id ? 'opacity-50 pointer-events-none' : ''} ${selectedStationIds.includes(station.station_id) ? 'bg-blue-900/10' : ''}`}>
                                        {user?.role === 'admin' && (
                                            <td className="p-2">
                                                <input
                                                    type="checkbox"
                                                    checked={selectedStationIds.includes(station.station_id)}
                                                    onChange={() => toggleSelect(station.station_id)}
                                                    className="cursor-pointer"
                                                />
                                            </td>
                                        )}
                                        <td className="p-2">
                                            <div className="font-medium text-white">{station.name}</div>
                                            <div className="text-xs text-gray-500 font-mono">#{station.station_id}</div>
                                        </td>
                                        {user?.role === 'admin' && (
                                            <td className="p-2 text-sm text-gray-400">
                                                {isLoadingUsers ? (
                                                    <span className="text-xs text-blue-400/50 italic">Loading...</span>
                                                ) : (
                                                    <div className="flex flex-wrap gap-1">
                                                        {(station as any).user_ids ? (station as any).user_ids.map((uid: number) => (
                                                            <span key={uid} className="bg-white/5 px-1.5 rounded text-[10px] border border-white/5">
                                                                {availableUsers.find(u => u.id === uid)?.username || uid}
                                                            </span>
                                                        )) : '-'}
                                                    </div>
                                                )}
                                            </td>
                                        )}
                                        <td className="p-2 text-sm text-gray-400 font-mono">
                                            {station.apikey ? '••••' + station.apikey.slice(-4) : <span className="text-gray-600 italic">None</span>}
                                        </td>
                                        <td className="p-2 text-sm text-gray-300 font-mono">
                                            {station.ip_address ? (
                                                <span className="text-blue-300">{station.ip_address}</span>
                                            ) : (
                                                <span className="text-gray-600 italic">None</span>
                                            )}
                                        </td>
                                        <td className="p-2 text-xs text-gray-400 font-mono">
                                            {station.ssh_username ? (
                                                <div className="flex flex-col">
                                                    <span className="text-blue-400/80">{station.ssh_username}</span>
                                                    <span className="text-gray-600 tracking-tighter">
                                                        {station.ssh_password ? '••••••••' : (station.ssh_key ? '[KEY]' : '[NO PK]')}
                                                    </span>
                                                </div>
                                            ) : (
                                                <span className="text-gray-600 italic text-[10px]">Not Configured</span>
                                            )}
                                        </td>
                                        <td className="p-2 text-gray-400 text-xs">
                                            <div>{station.latitude.toFixed(6)}</div>
                                            <div>{station.longitude.toFixed(6)}</div>
                                        </td>
                                        <td className="p-2 text-gray-400 text-xs">
                                            {/* Freq hidden */}
                                            <div>{station.antenna_type}</div>
                                        </td>
                                        <td className="p-2 text-gray-400 text-sm">{station.heading}°</td>
                                        <td className="p-2 text-blue-300 text-sm font-mono">{station.calibration_offset_deg || 0}°</td>
                                        <td className="p-2 text-blue-300 text-sm font-mono">{station.weight || 1.0}</td>
                                        <td className="p-2">
                                            <span className={`px-2 py-0.5 rounded text-xs ${station.active ? 'bg-green-900 text-green-300' : 'bg-red-900 text-red-300'}`}>
                                                {station.active ? 'Active' : 'Inactive'}
                                            </span>
                                        </td>
                                        <td className="p-2 text-right">
                                            <div className="flex justify-end gap-2">
                                                <button onClick={() => handleEdit(station)} className="text-blue-400 hover:text-blue-300 p-1 transition-colors" title="Edit Metadata">
                                                    <Edit2 size={16} />
                                                </button>
                                                <button
                                                    onClick={() => onQuickTune?.(station.station_id)}
                                                    className="text-amber-400 hover:text-amber-300 p-1 transition-colors"
                                                    title="Quick Tune (Freq/Gain)"
                                                >
                                                    <Activity size={16} />
                                                </button>
                                                {station.ip_address && (
                                                    <a
                                                        href={`http://${station.ip_address}:8082/DOA_value.html`}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        className="text-gray-400 hover:text-white p-1 transition-colors"
                                                        title="View Raw DOA Feed"
                                                    >
                                                        <ExternalLink size={16} />
                                                    </a>
                                                )}
                                                {user?.role === 'admin' && (
                                                    <button onClick={() => handleDelete(station.station_id)} className="text-red-400 hover:text-red-300 p-1 transition-colors" title="Delete Station">
                                                        <Trash2 size={16} />
                                                    </button>
                                                )}
                                            </div>
                                        </td>
                                    </tr>
                                ))}

                                {stations.length === 0 && (
                                    <tr>
                                        <td colSpan={10} className="p-8 text-center text-gray-500">
                                            No stations configured. Click "Add Station" to begin.
                                        </td>
                                    </tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default StationManager;
