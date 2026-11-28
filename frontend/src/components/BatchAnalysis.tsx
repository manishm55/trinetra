import React, { useState, useCallback, useRef, useEffect } from 'react';
import { Upload, X, Play, Download, ChevronDown, ChevronUp, MapPin, AlertCircle, CheckCircle, FileText, Settings, Filter, History, Edit2, Check, Activity, RefreshCw } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { apiUrl } from '../utils/api';



// Types matching backend
interface BatchStationMetadata {
    filename: string;
    stationName: string;
    latitude?: number;
    longitude?: number;
    heading?: number;
}

interface BatchAnalysisConfig {
    timeToleranceMs: number;
    freqToleranceHz: number;
    minConfidence: number;
    minStations: number;
    method: 'geometric' | 'least-squares' | 'both';
    averageBearings: boolean;
    minCrossAngle: number;
    syncWindowMs: number;
}

interface FileUploadInfo {
    filename: string;
    rows: number;
    valid: boolean;
    error?: string;
    extractedMetadata?: {
        stationName?: string;
        latitude?: number;
        longitude?: number;
        heading?: number;
    }
}

interface LocalizationResult {
    eventTimestamp: number;
    frequency: number;
    estimatedLocation: { latitude: number; longitude: number };
    confidence: number;
    heatmapTiles: Array<{ latitude: number; longitude: number; power: number }>;
    errorRadius: number;
    stationsUsed: number[];
    method: string;
    areaSqMeters?: number;
    enclosingRadiusMeters?: number;
    qualityMetrics: {
        gdop: number;
        residualError: number;
        crossAngle: number;
    };
    bearingLines: Array<{
        stationId: number;
        stationLat: number;
        stationLon: number;
        bearing: number;
    }>;
    individualFixes: Array<{
        timestamp: number;
        latitude: number;
        longitude: number;
        confidence: number;
        stations: string[];
        bearingLines: Array<{
            stationId: number;
            stationLat: number;
            stationLon: number;
            bearing: number;
        }>;
    }>;
    label?: string;
    stationNames: string[];
    measurements: Array<{
        timestamp: number;
        station_id: number;
        stationName: string;
        latitude: number;
        longitude: number;
        radioBearing: number;
        confidence: number;
        frequency: number;
        power: number;
    }>;
}

interface AnalysisResponse {
    analysisId: string;
    status: string;
    results: LocalizationResult[];
    stats: {
        totalMeasurements: number;
        validMeasurements: number;
        alignedEvents: number;
        uniqueFrequencies: number;
        uniqueStations: number;
        timeRange: { start: number; end: number };
    };
    errors: string[];
}

interface BatchHistoryItem {
    analysisId: string;
    timestamp: number;
    fileCount: number;
    resultCount: number;
    status: 'complete' | 'processing' | 'error';
    name?: string; // Custom name for cataloguing
}

interface BatchAnalysisProps {
    onResultSelect?: (result: LocalizationResult) => void;
    onResultsLoaded?: (results: LocalizationResult[]) => void;
    onStartPlayback?: (results: LocalizationResult[]) => void;
    initialAnalysisId?: string | null;
}

// Removed hardcoded API_URL in favor of apiUrl utility


/**
 * BatchAnalysis Component
 * 
 * Provides a complete workflow for offline/batch processing of KrakenRF log files.
 * 
 * Workflow Stages:
 * 1. Upload: User selects and uploads multiple CSV/Log files.
 * 2. Configure: User provides metadata (Lat/Lon) for each station file.
 * 3. Analyze: Backend processes the files using time-alignment and triangulation.
 * 4. Results: Displays a list of computed fixes, maps them, and allows export.
 * 
 * Features:
 * - Drag & Drop file upload
 * - Automatic station metadata extraction (if present in logs)
 * - Master Fix re-triangulation (High Fidelity)
 * - GeoJSON/CSV Export
 */
const BatchAnalysis: React.FC<BatchAnalysisProps> = ({ onResultSelect, onResultsLoaded, onStartPlayback, initialAnalysisId }) => {
    const { token } = useAuth();

    // State
    const [step, setStep] = useState<'upload' | 'configure' | 'results' | 'history'>('upload');
    const [uploadId, setUploadId] = useState<string | null>(null);
    const [files, setFiles] = useState<FileUploadInfo[]>([]);
    const [stationMetadata, setStationMetadata] = useState<BatchStationMetadata[]>([]);
    const [isUploading, setIsUploading] = useState(false);
    const [isAnalyzing, setIsAnalyzing] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [history, setHistory] = useState<BatchHistoryItem[]>([]);

    const [config, setConfig] = useState<BatchAnalysisConfig>({
        timeToleranceMs: 100,
        freqToleranceHz: 1000,
        minConfidence: 1,
        minStations: 2,
        method: 'geometric',
        averageBearings: false,
        minCrossAngle: 5,
        syncWindowMs: 1000,
    });

    const [analysisResult, setAnalysisResult] = useState<AnalysisResponse | null>(null);
    const [selectedResult, setSelectedResult] = useState<number | null>(null);
    const [selectedFixId, setSelectedFixId] = useState<string | null>(null);
    const [showConfig, setShowConfig] = useState(false);

    // State for editing history item names
    const [editingHistoryId, setEditingHistoryId] = useState<string | null>(null);
    const [editingHistoryName, setEditingHistoryName] = useState('');
    const [calculatingFixes, setCalculatingFixes] = useState<Set<string>>(new Set());

    const fileInputRef = useRef<HTMLInputElement>(null);

    // Fetch history
    const fetchHistory = useCallback(async () => {
        try {
            const response = await fetch(apiUrl('/api/batch-history'), {
                headers: { 'Authorization': `Bearer ${token}` }
            });
            if (response.ok) {
                const data = await response.json();
                setHistory(data);
            }
        } catch (err) {
            console.error('Failed to fetch history', err);
        }
    }, [token]);

    useEffect(() => {
        if (token) fetchHistory();
    }, [token, fetchHistory]);

    // Load initial analysis if provided
    useEffect(() => {
        if (initialAnalysisId) {
            loadHistoryItem(initialAnalysisId);
        }
    }, [initialAnalysisId]);

    // Load history item
    const loadHistoryItem = async (analysisId: string) => {
        try {
            const response = await fetch(apiUrl(`/api/batch-results/${analysisId}`), {
                headers: { 'Authorization': `Bearer ${token}` }
            });
            if (!response.ok) throw new Error('Failed to load analysis');

            const data: AnalysisResponse = await response.json();
            const resultsWithIds = data.results.map((r, rIdx) => ({
                ...r,
                id: `batch-${rIdx}-${r.eventTimestamp}`
            }));
            const updatedData = { ...data, results: resultsWithIds };
            setAnalysisResult(updatedData);
            setStep('results');
            if (onResultsLoaded) onResultsLoaded(resultsWithIds);
        } catch (err) {
            setError('Could not load analysis results');
        }
    };

    // Rename a history item
    const renameHistoryItem = async (analysisId: string, newName: string) => {
        try {
            const response = await fetch(apiUrl(`/api/batch-history/${analysisId}/rename`), {
                method: 'PATCH',
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ name: newName })
            });
            if (response.ok) {
                // Update local history
                setHistory(prev => prev.map(h =>
                    h.analysisId === analysisId ? { ...h, name: newName } : h
                ));
            }
        } catch (err) {
            console.error('Failed to rename history item', err);
        } finally {
            setEditingHistoryId(null);
            setEditingHistoryName('');
        }
    };

    // Handle file selection
    const handleFileSelect = useCallback(async (selectedFiles: FileList | null) => {
        if (!selectedFiles || selectedFiles.length === 0) return;

        setIsUploading(true);
        setError(null);

        try {
            const formData = new FormData();
            Array.from(selectedFiles).forEach(file => {
                formData.append('files', file);
            });

            const response = await fetch(apiUrl('/api/batch-upload'), {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${token}`,
                },
                body: formData,
            });

            if (!response.ok) {
                throw new Error('Upload failed');
            }

            const data = await response.json();
            setUploadId(data.uploadId);
            setFiles(data.files);

            // Initialize station metadata from auto-extracted data
            const metadata: BatchStationMetadata[] = data.files
                .filter((f: FileUploadInfo) => f.valid)
                .map((f: FileUploadInfo) => ({
                    filename: f.filename,
                    stationName: f.extractedMetadata?.stationName || f.filename.replace(/\.(txt|csv|log)$/i, ''),
                    latitude: f.extractedMetadata?.latitude,
                    longitude: f.extractedMetadata?.longitude,
                    heading: f.extractedMetadata?.heading || 0,
                }));
            setStationMetadata(metadata);

            if (metadata.length > 0) {
                setStep('configure');
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Upload failed');
        } finally {
            setIsUploading(false);
        }
    }, [token]);

    // Handle drag and drop
    const handleDrop = useCallback((e: React.DragEvent) => {
        e.preventDefault();
        handleFileSelect(e.dataTransfer.files);
    }, [handleFileSelect]);

    // Update station metadata
    const updateMetadata = (index: number, field: keyof BatchStationMetadata, value: string | number) => {
        setStationMetadata(prev => {
            const updated = [...prev];
            if (field === 'stationName') {
                updated[index] = { ...updated[index], [field]: value as string };
            } else {
                const numVal = value === '' ? undefined : Number(value);
                updated[index] = { ...updated[index], [field]: numVal };
            }
            return updated;
        });
    };

    // Run analysis
    const runAnalysis = async () => {
        if (!uploadId) return;

        // Validate metadata
        const invalidStations = stationMetadata.filter(
            m => m.latitude === undefined || m.longitude === undefined
        );
        if (invalidStations.length > 0) {
            setError('Please provide latitude and longitude for all stations');
            return;
        }

        setIsAnalyzing(true);
        setError(null);

        try {
            const response = await fetch(apiUrl('/api/batch-analyze'), {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    uploadId,
                    config,
                    stationMetadata,
                }),
            });

            if (!response.ok) {
                const err = await response.json();
                throw new Error(err.error || 'Analysis failed');
            }

            const data: AnalysisResponse = await response.json();
            const resultsWithIds = data.results.map((r, rIdx) => ({
                ...r,
                id: `batch-${rIdx}-${r.eventTimestamp}`
            }));
            const updatedData = { ...data, results: resultsWithIds };
            setAnalysisResult(updatedData);
            setStep('results');

            if (onResultsLoaded) {
                onResultsLoaded(resultsWithIds);
            }
            fetchHistory();
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Analysis failed');
        } finally {
            setIsAnalyzing(false);
        }
    };

    // Export results
    const exportResults = async (format: 'csv' | 'geojson') => {
        if (!analysisResult) return;

        try {
            const response = await fetch(
                apiUrl(`/api/batch-export/${analysisResult.analysisId}?format=${format}`),
                {
                    headers: {
                        'Authorization': `Bearer ${token}`,
                    },
                }
            );

            if (!response.ok) throw new Error('Export failed');

            const blob = await response.blob();
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `batch_results.${format}`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
        } catch (err) {
            setError(`Export failed: ${err instanceof Error ? err.message : 'Unknown error'}`);
        }
    };

    const handleAggregateMasterFix = async (index: number) => {
        if (!onResultSelect || !analysisResult || !token) return;

        const resultKey = `parent-${index}`;
        setCalculatingFixes(prev => new Set(prev).add(resultKey));

        try {
            const resData = analysisResult.results[index];
            const allBearings = resData.measurements;

            let finalLat = resData.estimatedLocation.latitude;
            let finalLon = resData.estimatedLocation.longitude;
            let finalConf = resData.confidence;

            if (allBearings.length > 0) {
                const res = await fetch(apiUrl('/api/triangulate'), {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${token}`
                    },
                    body: JSON.stringify({ bearings: allBearings })
                });

                if (res.ok) {
                    const result = await res.json();
                    if (result && result.estimatedLocation) {
                        finalLat = result.estimatedLocation.latitude;
                        finalLon = result.estimatedLocation.longitude;
                        finalConf = result.confidence;
                    }
                }
            }

            const masterResult: LocalizationResult = {
                ...resData,
                estimatedLocation: { latitude: finalLat, longitude: finalLon },
                confidence: finalConf,
                method: 'aggregate-hf',
                label: `HF Master Fix ${index + 1}`
            };

            onResultSelect(masterResult as any);
        } catch (err) {
            console.error('Master re-triangulation failed', err);
        } finally {
            setCalculatingFixes(prev => {
                const next = new Set(prev);
                next.delete(resultKey);
                return next;
            });
        }
    };

    const handleResultClick = (index: number) => {
        if (selectedResult === index && selectedFixId === `parent-${index}`) {
            setSelectedResult(null);
            setSelectedFixId(null);
            if (onResultSelect) {
                onResultSelect({ clearSelection: true } as any);
            }
        } else {
            setSelectedResult(index);
            setSelectedFixId(`parent-${index}`);
            if (onResultSelect && analysisResult) {
                const res = analysisResult.results[index];
                onResultSelect({ ...res, label: `${index + 1}` } as any);
            }
        }
    };

    const handleIndividualFixClick = async (fix: any, parentIndex: number, fixIndex: number) => {
        if (!onResultSelect || !analysisResult || !token) return;

        const fixId = `${parentIndex}-${fixIndex}`;
        setSelectedFixId(fixId);
        setCalculatingFixes(prev => new Set(prev).add(fixId));

        try {
            const parentResult = analysisResult.results[parentIndex];
            
            // Use the specific bearing lines from the backend for this individual fix
            // to ensure 100% time-sync accuracy and prevent measurement leakage.
            const relevantMeasurements = fix.bearingLines || [];
            
            let finalLat = fix.latitude;
            let finalLon = fix.longitude;
            let finalConf = fix.confidence;

            const tempResult: LocalizationResult = {
                eventTimestamp: fix.timestamp,
                frequency: parentResult.frequency,
                estimatedLocation: { latitude: finalLat, longitude: finalLon },
                confidence: finalConf,
                heatmapTiles: [],
                errorRadius: (fix as any).errorRadius || 0,
                enclosingRadiusMeters: (fix as any).enclosingRadiusMeters || 0,
                areaSqMeters: (fix as any).areaSqMeters || 0,
                stationsUsed: [],
                method: 'individual-sync',
                qualityMetrics: fix.qualityMetrics || { gdop: 0, residualError: 0, crossAngle: 0 },
                bearingLines: relevantMeasurements,
                individualFixes: [],
                stationNames: fix.stations,
                measurements: (fix as any).measurements || []
            };

            onResultSelect({ ...tempResult, label: `${parentIndex + 1}.${fixIndex + 1} HF` } as any);
        } catch (err) {
            console.error('Individual re-triangulation failed', err);
        } finally {
            setCalculatingFixes(prev => {
                const next = new Set(prev);
                next.delete(fixId);
                return next;
            });
        }
    };
    // Reset to start
    const reset = () => {
        setStep('upload');
        setUploadId(null);
        setFiles([]);
        setStationMetadata([]);
        setAnalysisResult(null);
        setSelectedResult(null);
        setSelectedFixId(null);
        setError(null);
    };

    return (
        <div className="glass-panel p-5 text-gray-100 h-full overflow-y-auto custom-scrollbar rounded-none border-0 relative">
            {/* Full Panel Loading Overlay */}
            {(isAnalyzing || isUploading) && (
                <div className="absolute inset-0 z-[5000] bg-black/40 backdrop-blur-md flex flex-col items-center justify-center animate-in fade-in duration-300">
                    <div className="flex flex-col items-center">
                        <div className="w-16 h-16 bg-blue-600/10 rounded-full flex items-center justify-center border border-blue-500/20 mb-4 animate-pulse">
                            <Activity className="w-8 h-8 text-blue-500 animate-spin" />
                        </div>
                        <div className="text-[10px] font-black text-blue-400 uppercase tracking-[0.3em] animate-pulse">
                            {isAnalyzing ? 'Processing Signal Matrix' : 'Transferring Core Data'}
                        </div>
                    </div>
                </div>
            )}
            <div className="flex items-center justify-between mb-6 px-1">
                <div className="flex items-center gap-4">
                    <div className="p-2 bg-blue-500/10 rounded-xl border border-blue-500/20">
                        <Upload className="w-5 h-5 text-blue-400" />
                    </div>
                    <h2 className="text-xs font-black tracking-[0.3em] uppercase text-white">
                        Batch Processor
                    </h2>
                    <button
                        onClick={() => { setStep('history'); fetchHistory(); }}
                        className={`p-1.5 rounded-lg hover:bg-white/10 transition-colors ${step === 'history' ? 'bg-white/10 text-blue-400' : 'text-gray-500'}`}
                        title="Analysis History"
                    >
                        <History className="w-4 h-4" />
                    </button>
                </div>
                {step !== 'upload' && step !== 'history' && (
                    <button
                        onClick={reset}
                        className="text-[10px] font-black uppercase tracking-widest text-gray-500 hover:text-white flex items-center gap-2 transition-colors"
                    >
                        <X className="w-4 h-4" /> Cancel
                    </button>
                )}
            </div>

            {/* Simple stepper */}
            {step !== 'history' && (
                <div className="flex items-center justify-between mb-4 px-1 text-[9px] font-black uppercase tracking-[0.2em] text-gray-500">
                    <div className="flex items-center gap-2">
                        <div className={`w-6 h-1.5 rounded-full ${step === 'upload' ? 'bg-blue-500' : 'bg-blue-900'}`} />
                        <span className={step === 'upload' ? 'text-blue-400' : ''}>Ingest</span>
                    </div>
                    <div className="flex items-center gap-2">
                        <div className={`w-6 h-1.5 rounded-full ${step === 'configure' ? 'bg-blue-500' : 'bg-blue-900'}`} />
                        <span className={step === 'configure' ? 'text-blue-400' : ''}>Configure</span>
                    </div>
                    <div className="flex items-center gap-2">
                        <div className={`w-6 h-1.5 rounded-full ${step === 'results' ? 'bg-blue-500' : 'bg-blue-900'}`} />
                        <span className={step === 'results' ? 'text-blue-400' : ''}>Results</span>
                    </div>
                </div>
            )}

            {/* Error Display */}
            {error && (
                <div className="bg-red-500/10 border border-red-500/20 rounded-2xl p-4 mb-6 flex items-start gap-3 animate-shake">
                    <AlertCircle className="w-5 h-5 text-red-500 flex-shrink-0 mt-0.5" />
                    <div className="text-xs font-medium text-red-400 leading-relaxed uppercase tracking-tighter">{error}</div>
                </div>
            )}

            {/* History View */}
            {step === 'history' && (
                <div className="space-y-6 animate-in fade-in slide-in-from-bottom-2 duration-500">
                    <div className="flex items-center justify-between px-1">
                        <h3 className="text-[10px] font-black text-gray-400 uppercase tracking-[0.2em]">Stored Archives</h3>
                        <span className="text-[10px] font-mono text-blue-500/50">{history.length} ITEMS</span>
                    </div>
                    <div className="space-y-3">
                        {history.length === 0 ? (
                            <div className="glass-card p-10 text-center border-dashed">
                                <History className="w-8 h-8 text-gray-700 mx-auto mb-3 opacity-20" />
                                <div className="text-xs font-bold text-gray-600 uppercase tracking-widest">No archives found</div>
                            </div>
                        ) : (
                            history.map(item => (
                                <div
                                    key={item.analysisId}
                                    className="glass-card p-4 border-white/5 hover:bg-white/10 transition-all cursor-default group"
                                >
                                    <div className="flex justify-between items-start mb-3">
                                        {editingHistoryId === item.analysisId ? (
                                            <div className="flex items-center gap-2 flex-1 mr-4">
                                                <input
                                                    type="text"
                                                    value={editingHistoryName}
                                                    onChange={(e) => setEditingHistoryName(e.target.value)}
                                                    onKeyDown={(e) => {
                                                        if (e.key === 'Enter') renameHistoryItem(item.analysisId, editingHistoryName);
                                                        if (e.key === 'Escape') { setEditingHistoryId(null); setEditingHistoryName(''); }
                                                    }}
                                                    onClick={(e) => e.stopPropagation()}
                                                    className="flex-1 bg-black/40 border border-blue-500/30 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:ring-1 focus:ring-blue-500/50"
                                                    autoFocus
                                                    placeholder="Archive Name"
                                                />
                                                <button
                                                    onClick={(e) => { e.stopPropagation(); renameHistoryItem(item.analysisId, editingHistoryName); }}
                                                    className="p-1.5 hover:bg-green-500/20 rounded text-green-400"
                                                >
                                                    <Check className="w-4 h-4" />
                                                </button>
                                            </div>
                                        ) : (
                                            <div className="flex items-center gap-3 flex-1 min-w-0">
                                                <div
                                                    className="font-black text-xs text-blue-100 cursor-pointer hover:text-blue-400 transition-colors uppercase tracking-tight truncate flex-1"
                                                    onClick={() => loadHistoryItem(item.analysisId)}
                                                >
                                                    {item.name || <span className="text-gray-600 font-mono text-[10px] tracking-tighter">{item.analysisId}</span>}
                                                </div>
                                                <button
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        setEditingHistoryId(item.analysisId);
                                                        setEditingHistoryName(item.name || '');
                                                    }}
                                                    className="p-1 opacity-0 group-hover:opacity-100 hover:bg-white/5 rounded text-gray-500 hover:text-blue-400 transition-all"
                                                >
                                                    <Edit2 className="w-3.5 h-3.5" />
                                                </button>
                                            </div>
                                        )}
                                        <div className="text-[9px] font-bold text-gray-600 uppercase tracking-tighter whitespace-nowrap mt-1">
                                            {new Date(item.timestamp).toLocaleDateString()}
                                        </div>
                                    </div>
                                    <div
                                        className="flex items-center gap-6 cursor-pointer"
                                        onClick={() => loadHistoryItem(item.analysisId)}
                                    >
                                        <span className="flex items-center gap-2 text-[10px] font-black text-gray-500 uppercase tracking-widest">
                                            <FileText className="w-3 h-3 text-blue-500/50" />
                                            {item.fileCount} Segments
                                        </span>
                                        <span className="flex items-center gap-2 text-[10px] font-black text-gray-500 uppercase tracking-widest">
                                            <MapPin className="w-3 h-3 text-emerald-500/50" />
                                            {item.resultCount} Identifications
                                        </span>
                                    </div>
                                </div>
                            ))
                        )}
                    </div>
                    <button
                        onClick={reset}
                        className="w-full py-4 glass-card border-white/5 hover:bg-white/10 text-[10px] font-black uppercase tracking-[0.3em] text-gray-400 hover:text-white transition-all"
                    >
                        Initialize New Sequence
                    </button>
                </div>
            )}

            {/* Step 1: Upload */}
            {step === 'upload' && (
                <div className="animate-in fade-in slide-in-from-bottom-2 duration-500">
                    <div
                        onDrop={handleDrop}
                        onDragOver={(e) => e.preventDefault()}
                        onClick={() => fileInputRef.current?.click()}
                        className={`glass-card p-12 text-center cursor-pointer transition-all duration-500 group relative overflow-hidden
              ${isUploading ? 'bg-blue-500/10 border-blue-500/30' : 'border-white/5 hover:bg-white/5 hover:border-white/10'}`}
                    >
                        {/* Pulse effect when uploading */}
                        {isUploading && (
                            <div className="absolute inset-0 bg-blue-500/5 animate-pulse" />
                        )}

                        <input
                            ref={fileInputRef}
                            type="file"
                            multiple
                            accept=".txt,.csv,.log"
                            onChange={(e) => handleFileSelect(e.target.files)}
                            className="hidden"
                        />
                        <div className="relative z-10">
                            <div className="w-20 h-20 bg-white/5 rounded-[2rem] flex items-center justify-center mx-auto mb-6 group-hover:scale-110 transition-transform duration-500">
                                <Upload className={`w-8 h-8 transition-colors duration-500 ${isUploading ? 'text-blue-400' : 'text-gray-600 group-hover:text-blue-400'}`} />
                            </div>
                            <div className="text-xs font-black text-gray-300 mb-2 uppercase tracking-[0.2em]">
                                {isUploading ? 'Transferring Core Data...' : 'Ingest Log Assets'}
                            </div>
                            <div className="text-[10px] text-gray-600 uppercase font-bold tracking-widest">
                                Drag and Drop or Browse Filesystem
                            </div>
                        </div>
                    </div>

                    <div className="mt-8 px-2">
                        <div className="text-[10px] font-black text-gray-500 uppercase tracking-[0.2em] mb-4">Protocol:</div>
                        <div className="space-y-4">
                            {[
                                { icon: FileText, text: 'Collect logs from distributed terminals' },
                                { icon: Settings, text: 'Calibrate precision/tolerance metrics' },
                                { icon: Play, text: 'Execute triangulation algorithms' }
                            ].map((item, i) => (
                                <div key={i} className="flex items-center gap-4 group">
                                    <div className="w-8 h-8 rounded-lg bg-white/5 flex items-center justify-center text-gray-600 group-hover:text-blue-400 transition-colors">
                                        <item.icon size={14} />
                                    </div>
                                    <span className="text-[10px] font-bold text-gray-600 uppercase tracking-widest group-hover:text-gray-400 transition-colors">
                                        {item.text}
                                    </span>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            )}

            {/* Step 2: Configure */}
            {step === 'configure' && (
                <div className="space-y-6 animate-in fade-in slide-in-from-bottom-2 duration-500">
                    <div className="flex items-center justify-between px-1">
                        <h3 className="text-[10px] font-black text-gray-400 uppercase tracking-[0.2em]">Configuration</h3>
                        <div className="flex items-center gap-2">
                            <span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse" />
                            <span className="text-[10px] font-mono text-blue-500/50 uppercase">Ready</span>
                        </div>
                    </div>

                    {/* Files Summary */}
                    <div className="glass-card p-4 border-white/5">
                        <div className="text-[10px] font-black text-gray-500 mb-4 flex items-center gap-2 uppercase tracking-widest">
                            <FileText className="w-4 h-4 text-blue-500/50" />
                            Ingested Segments ({files.filter(f => f.valid).length})
                        </div>
                        <div className="grid grid-cols-1 gap-2">
                            {files.map((f, i) => (
                                <div key={i} className="flex items-center justify-between p-2 bg-white/5 rounded-xl border border-white/5 group hover:bg-white/10 transition-colors">
                                    <div className="flex items-center gap-3">
                                        {f.valid ? (
                                            <CheckCircle className="w-3.5 h-3.5 text-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.3)]" />
                                        ) : (
                                            <AlertCircle className="w-3.5 h-3.5 text-red-500" />
                                        )}
                                        <span className={`text-[11px] font-bold tracking-tight ${f.valid ? 'text-gray-300' : 'text-red-400'}`}>
                                            {f.filename}
                                        </span>
                                    </div>
                                    <span className="text-[9px] font-mono text-gray-600 group-hover:text-gray-400">{f.rows} ROWS</span>
                                </div>
                            ))}
                        </div>
                    </div>

                    {/* Station Metadata */}
                    <div className="glass-card p-4 border-white/5">
                        <div className="text-[10px] font-black text-gray-500 mb-4 flex items-center gap-2 uppercase tracking-widest">
                            <MapPin className="w-4 h-4 text-emerald-500/50" />
                            Terminal Localization (Required)
                        </div>
                        <div className="space-y-3">
                            {stationMetadata.map((meta, i) => (
                                <div key={i} className="p-4 bg-black/40 rounded-2xl border border-white/5 space-y-4">
                                    <div className="flex items-center justify-between">
                                        <div className="text-[10px] font-black text-blue-400/70 uppercase tracking-tighter">
                                            {meta.filename}
                                        </div>
                                        <div className="w-2 h-2 rounded-full bg-emerald-500/20 border border-emerald-500/40" />
                                    </div>
                                    <div className="grid grid-cols-3 gap-3">
                                        <div className="col-span-3">
                                            <input
                                                type="text"
                                                value={meta.stationName}
                                                onChange={(e) => updateMetadata(i, 'stationName', e.target.value)}
                                                placeholder="TERMINAL NAME"
                                                className="w-full bg-white/5 border border-white/5 rounded-xl px-3 py-2 text-xs font-bold text-white focus:outline-none focus:ring-1 focus:ring-blue-500/50 uppercase tracking-widest placeholder:text-gray-700"
                                            />
                                        </div>
                                        <input
                                            type="number"
                                            value={meta.latitude ?? ''}
                                            onChange={(e) => updateMetadata(i, 'latitude', e.target.value)}
                                            placeholder="LATITUDE"
                                            step="any"
                                            className="bg-white/5 border border-white/5 rounded-xl px-3 py-2 text-[10px] font-mono font-bold text-gray-300 focus:outline-none focus:ring-1 focus:ring-blue-500/50"
                                        />
                                        <input
                                            type="number"
                                            value={meta.longitude ?? ''}
                                            onChange={(e) => updateMetadata(i, 'longitude', e.target.value)}
                                            placeholder="LONGITUDE"
                                            step="any"
                                            className="bg-white/5 border border-white/5 rounded-xl px-3 py-2 text-[10px] font-mono font-bold text-gray-300 focus:outline-none focus:ring-1 focus:ring-blue-500/50"
                                        />
                                        <input
                                            type="number"
                                            value={meta.heading ?? 0}
                                            onChange={(e) => updateMetadata(i, 'heading', e.target.value)}
                                            placeholder="HEADING"
                                            step="any"
                                            className="bg-white/5 border border-white/5 rounded-xl px-3 py-2 text-[10px] font-mono font-bold text-gray-300 focus:outline-none focus:ring-1 focus:ring-blue-500/50"
                                        />
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>

                    {/* Analysis Config */}
                    <div className="glass-card p-4 border-white/5">
                        <button
                            onClick={() => setShowConfig(!showConfig)}
                            className="w-full text-[11px] font-black text-gray-500 flex items-center justify-between uppercase tracking-[0.2em] group"
                        >
                            <span className="flex items-center gap-3 transition-colors group-hover:text-blue-400">
                                <Settings className="w-4 h-4 opacity-50" />
                                Algorithmic CALIBRATION
                            </span>
                            {showConfig ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                        </button>

                        {showConfig && (
                            <div className="mt-6 space-y-6 animate-in slide-in-from-top-2 duration-300">
                                <div className="grid grid-cols-2 gap-4">
                                    <div className="space-y-1.5">
                                        <label className="text-[9px] font-black text-gray-600 uppercase tracking-widest px-1">Time Windows (ms)</label>
                                        <input
                                            type="number"
                                            value={config.timeToleranceMs}
                                            onChange={(e) => setConfig({ ...config, timeToleranceMs: Number(e.target.value) })}
                                            className="w-full bg-black/40 border border-white/5 rounded-xl px-3 py-2 text-xs font-mono font-bold text-blue-400 focus:outline-none focus:ring-1 focus:ring-blue-500/30"
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <label className="text-[9px] font-black text-gray-600 uppercase tracking-widest px-1">Spectral Tol (Hz)</label>
                                        <input
                                            type="number"
                                            value={config.freqToleranceHz}
                                            onChange={(e) => setConfig({ ...config, freqToleranceHz: Number(e.target.value) })}
                                            className="w-full bg-black/40 border border-white/5 rounded-xl px-3 py-2 text-xs font-mono font-bold text-blue-400 focus:outline-none focus:ring-1 focus:ring-blue-500/30"
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <label className="text-[9px] font-black text-gray-600 uppercase tracking-widest px-1">Minimum Confidence</label>
                                        <input
                                            type="number"
                                            value={config.minConfidence}
                                            min={0}
                                            max={10}
                                            onChange={(e) => setConfig({ ...config, minConfidence: Number(e.target.value) })}
                                            className="w-full bg-black/40 border border-white/5 rounded-xl px-3 py-2 text-xs font-mono font-bold text-emerald-400 focus:outline-none focus:ring-1 focus:ring-emerald-500/30"
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <label className="text-[9px] font-black text-gray-600 uppercase tracking-widest px-1">Required Stations</label>
                                        <input
                                            type="number"
                                            value={config.minStations}
                                            min={2}
                                            onChange={(e) => setConfig({ ...config, minStations: Number(e.target.value) })}
                                            className="w-full bg-black/40 border border-white/5 rounded-xl px-3 py-2 text-xs font-mono font-bold text-emerald-400 focus:outline-none focus:ring-1 focus:ring-emerald-500/30"
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <label className="text-[9px] font-black text-gray-600 uppercase tracking-widest px-1">Min Cross Angle (deg)</label>
                                        <input
                                            type="number"
                                            value={config.minCrossAngle}
                                            min={1}
                                            max={90}
                                            onChange={(e) => setConfig({ ...config, minCrossAngle: Number(e.target.value) })}
                                            className="w-full bg-black/40 border border-white/5 rounded-xl px-3 py-2 text-xs font-mono font-bold text-orange-400 focus:outline-none focus:ring-1 focus:ring-orange-500/30"
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <label className="text-[9px] font-black text-gray-600 uppercase tracking-widest px-1">Sync Window (ms)</label>
                                        <input
                                            type="number"
                                            value={config.syncWindowMs}
                                            min={10}
                                            max={10000}
                                            onChange={(e) => setConfig({ ...config, syncWindowMs: Number(e.target.value) })}
                                            className="w-full bg-black/40 border border-white/5 rounded-xl px-3 py-2 text-xs font-mono font-bold text-blue-400 focus:outline-none focus:ring-1 focus:ring-blue-500/30"
                                        />
                                    </div>
                                </div>
                                <div className="space-y-1.5">
                                    <label className="text-[9px] font-black text-gray-600 uppercase tracking-widest px-1">Triangulation Matrix</label>
                                    <select
                                        value={config.method}
                                        onChange={(e) => setConfig({ ...config, method: e.target.value as any })}
                                        className="w-full bg-black/40 border border-white/5 rounded-xl px-3 py-2 text-xs font-bold text-white focus:outline-none focus:ring-1 focus:ring-blue-500/30 uppercase tracking-widest"
                                    >
                                        <option value="geometric">Geometric Intersection</option>
                                        <option value="least-squares">Least Squares Optimization</option>
                                        <option value="both">Hybrid (Max Precision)</option>
                                    </select>
                                </div>
                                <label className="flex items-center gap-3 p-3 bg-white/5 border border-white/5 rounded-xl cursor-pointer hover:bg-white/10 transition-colors group">
                                    <input
                                        type="checkbox"
                                        checked={config.averageBearings}
                                        onChange={(e) => setConfig({ ...config, averageBearings: e.target.checked })}
                                        className="w-4 h-4 rounded-lg bg-black/40 border-white/10 text-blue-500 focus:ring-offset-0 focus:ring-0"
                                    />
                                    <span className="text-[10px] font-bold text-gray-500 group-hover:text-gray-300 uppercase tracking-widest">
                                        Enable Temporal Signal Averaging
                                    </span>
                                </label>
                            </div>
                        )}
                    </div>

                    {/* Run Button */}
                    <button
                        onClick={runAnalysis}
                        disabled={isAnalyzing || stationMetadata.some(m => m.latitude === undefined || m.longitude === undefined)}
                        className={`w-full py-5 rounded-[2rem] font-black flex items-center justify-center gap-3 transition-all duration-500 shadow-2xl overflow-hidden relative group
              ${isAnalyzing || stationMetadata.some(m => m.latitude === undefined)
                                ? 'bg-gray-800 text-gray-600 cursor-not-allowed border-white/5'
                                : 'bg-gradient-to-r from-blue-600 to-violet-600 text-white hover:scale-[1.02] active:scale-[0.98]'}`}
                    >
                        {/* Shimmer effect */}
                        {!isAnalyzing && (
                            <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/10 to-transparent -translate-x-full group-hover:animate-shimmer" />
                        )}

                        {isAnalyzing ? (
                            <div className="flex items-center gap-3">
                                <Activity className="w-5 h-5 animate-spin" />
                                <span className="uppercase tracking-widest">Processing Signal Matrix...</span>
                            </div>
                        ) : (
                            <>
                                <Activity className="w-5 h-5" />
                                <span className="uppercase tracking-widest">Initiate Analysis Sequence</span>
                            </>
                        )}
                    </button>
                    {stationMetadata.some(m => m.latitude === undefined || m.longitude === undefined) && (
                        <p className="mt-2 text-[10px] text-amber-400 font-bold uppercase tracking-[0.18em]">
                            Provide latitude and longitude for all terminals to enable analysis.
                        </p>
                    )}
                </div>
            )}

            {/* Step 3: Results */}
            {step === 'results' && analysisResult && (
                <div className="space-y-6 animate-in fade-in slide-in-from-bottom-2 duration-500">
                    {/* Stats Summary */}
                    <div className="grid grid-cols-3 gap-3">
                        {[
                            { label: 'Events', value: analysisResult.stats.alignedEvents, color: 'text-blue-400' },
                            { label: 'Locations', value: analysisResult.results.length, color: 'text-emerald-400' },
                            { label: 'Freqs', value: analysisResult.stats.uniqueFrequencies, color: 'text-violet-400' }
                        ].map((stat, i) => (
                            <div key={i} className="glass-card p-4 border-white/5 text-center">
                                <div className={`text-xl font-black mb-1 ${stat.color} tracking-tighter`}>{stat.value}</div>
                                <div className="text-[8px] font-black text-gray-600 uppercase tracking-[0.2em]">{stat.label}</div>
                            </div>
                        ))}
                    </div>

                    {/* Export Buttons */}
                    <div className="flex gap-3">
                        <button
                            onClick={() => exportResults('csv')}
                            className="flex-1 py-3 glass-card border-white/5 hover:bg-white/10 flex items-center justify-center gap-2 text-[10px] font-black uppercase tracking-widest text-gray-400 hover:text-white transition-all"
                        >
                            <Download className="w-3.5 h-3.5 text-blue-500/50" /> CSV
                        </button>
                        <button
                            onClick={() => exportResults('geojson')}
                            className="flex-1 py-3 glass-card border-white/5 hover:bg-white/10 flex items-center justify-center gap-2 text-[10px] font-black uppercase tracking-widest text-gray-400 hover:text-white transition-all"
                        >
                            <Download className="w-3.5 h-3.5 text-emerald-500/50" /> GeoJSON
                        </button>
                    </div>

                    {/* Results Table */}
                    <div className="glass-card border-white/5 overflow-hidden flex flex-col">
                        <div className="text-[10px] font-black text-gray-500 p-4 border-b border-white/5 flex flex-wrap items-center justify-between gap-3 uppercase tracking-[0.2em] bg-white/5">
                            <div className="flex flex-wrap items-center gap-3">
                                <div className="flex items-center gap-2 whitespace-nowrap">
                                    <Filter className="w-4 h-4 opacity-50 flex-shrink-0" />
                                    <span>Computed Results</span>
                                </div>
                                {analysisResult.results.length > 0 && onStartPlayback && (
                                    <button
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            onStartPlayback(analysisResult.results);
                                        }}
                                        className="px-3 py-1 bg-blue-500/20 hover:bg-blue-500/30 text-blue-400 rounded-full flex items-center gap-2 border border-blue-500/20 transition-all text-[9px] font-black active:scale-95 whitespace-nowrap"
                                    >
                                        <Play className="w-3 h-3 fill-current flex-shrink-0" />
                                        Play Sequence
                                    </button>
                                )}
                            </div>
                            <span className="text-blue-500/50 font-mono tracking-tighter whitespace-nowrap">{analysisResult.results.length} ENTRIES</span>
                        </div>
                        <div className="overflow-x-auto custom-scrollbar">
                            <table className="w-full text-left border-collapse">
                                <thead>
                                    <tr className="text-[9px] font-black text-gray-600 uppercase tracking-widest bg-black/40">
                                        <th className="p-3 w-8"></th>
                                        <th className="p-3">#</th>
                                        <th className="p-3">Identified At</th>
                                        <th className="p-3">Freq (MHz)</th>
                                        <th className="p-3">Conf</th>
                                        <th className="p-3">Terminals</th>
                                        <th className="p-3 text-right">Area (m²)</th>
                                        <th className="p-3 text-right">Radius (m)</th>
                                        <th className="p-3 text-right">Error (m)</th>
                                        <th className="p-3 text-right">Actions</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-white/5">
                                    {analysisResult.results.map((r, i) => (
                                        <React.Fragment key={i}>
                                            <tr
                                                onClick={() => handleResultClick(i)}
                                                className={`cursor-pointer transition-all duration-300 group
                                                    ${selectedFixId === `parent-${i}` ? 'bg-blue-500/20 border-l-2 border-blue-500' : selectedResult === i ? 'bg-blue-500/10' : 'hover:bg-white/5'}`}
                                            >
                                                <td className="p-3">
                                                    <ChevronDown className={`w-3.5 h-3.5 text-gray-700 transition-transform duration-300 ${selectedResult === i ? 'rotate-180 text-blue-400' : 'group-hover:text-gray-500'}`} />
                                                </td>
                                                <td className="p-3 text-[10px] font-mono text-gray-600 font-bold">{i + 1}</td>
                                                <td className="p-3">
                                                    <div className="text-[11px] font-bold text-gray-300 tracking-tight">
                                                        {new Date(r.eventTimestamp).toLocaleTimeString()}
                                                    </div>
                                                    <div className="text-[9px] font-bold text-gray-600 uppercase tracking-tighter">
                                                        {new Date(r.eventTimestamp).toLocaleDateString()}
                                                    </div>
                                                </td>
                                                <td className="p-3 text-[10px] font-mono font-black text-blue-400/80">
                                                    {(r.frequency / 1e6).toFixed(3)}
                                                </td>
                                                <td className="p-3">
                                                    <div className={`text-[10px] font-black px-2 py-0.5 rounded-lg border text-center
                                                        ${r.confidence >= 7 ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400' :
                                                            r.confidence >= 4 ? 'bg-amber-500/10 border-amber-500/20 text-amber-400' :
                                                                'bg-red-500/10 border-red-500/20 text-red-400'}`}>
                                                        {r.confidence.toFixed(1)}
                                                    </div>
                                                </td>
                                                <td className="p-3">
                                                    <div className="flex gap-1 flex-wrap max-w-[120px]">
                                                        {(r.stationNames || []).slice(0, 2).map((name, idx) => (
                                                            <span key={idx} className="text-[9px] font-bold bg-white/5 border border-white/5 px-1.5 py-0.5 rounded text-gray-500">
                                                                {name}
                                                            </span>
                                                        ))}
                                                        {(r.stationNames || []).length > 2 && (
                                                            <span className="text-[9px] font-black text-blue-500/50">+{(r.stationNames || []).length - 2}</span>
                                                        )}
                                                    </div>
                                                </td>
                                                <td className="p-3 text-right text-[10px] font-mono font-bold text-gray-400">
                                                    {r.areaSqMeters !== undefined && r.areaSqMeters > 0 ? r.areaSqMeters.toLocaleString(undefined, { maximumFractionDigits: 0 }) : '-'}
                                                </td>
                                                <td className="p-3 text-right text-[10px] font-mono font-bold text-gray-500">
                                                    {r.enclosingRadiusMeters !== undefined && r.enclosingRadiusMeters > 0 ? r.enclosingRadiusMeters.toFixed(0) : '-'}
                                                </td>
                                                <td className="p-3 text-right text-[10px] font-mono font-bold text-gray-500">
                                                    {r.errorRadius.toFixed(0)}m
                                                </td>
                                                <td className="p-3 text-right">
                                                    <button
                                                        onClick={(e) => { e.stopPropagation(); handleAggregateMasterFix(i); }}
                                                        disabled={calculatingFixes.has(`parent-${i}`)}
                                                        className="p-1.5 bg-white/5 border border-white/5 rounded-lg text-blue-400 hover:bg-blue-500/20 transition-all disabled:opacity-50"
                                                        title="High-Fidelity Re-triangulate"
                                                    >
                                                        {calculatingFixes.has(`parent-${i}`) ? <RefreshCw size={14} className="animate-spin" /> : <MapPin size={14} />}
                                                    </button>
                                                </td>
                                            </tr>
                                            {selectedResult === i && (
                                                <tr className="bg-black/40">
                                                    <td colSpan={7} className="p-0 border-b border-blue-500/20">
                                                        <div className="p-6 animate-in fade-in slide-in-from-top-2 duration-500">
                                                            <div className="flex items-center justify-between mb-4 px-1">
                                                                <h4 className="text-[10px] font-black text-gray-400 uppercase tracking-[0.2em]">Detailed Snapshot Sequence</h4>
                                                                <span className="text-[9px] font-mono text-blue-500/50">{(r.individualFixes || []).length} FIXES</span>
                                                            </div>
                                                            <div className="glass-card border-white/5 overflow-hidden">
                                                                <table className="w-full text-left">
                                                                    <thead className="bg-white/5">
                                                                        <tr className="text-[8px] font-black text-gray-600 uppercase tracking-widest">
                                                                            <th className="p-3">Sequence Time</th>
                                                                            <th className="p-3">Coordinate Matrix</th>
                                                                            <th className="p-3">Confidence</th>
                                                                            <th className="p-3">Valid Terminals</th>
                                                                            <th className="p-3 text-right">Actions</th>
                                                                        </tr>
                                                                    </thead>
                                                                    <tbody className="divide-y divide-white/5">
                                                                        {[...(r.individualFixes || [])]
                                                                            .sort((a, b) => a.timestamp - b.timestamp)
                                                                            .map((fix, idx, sortedArr) => (
                                                                                <tr
                                                                                    key={idx}
                                                                                    onClick={(e) => { e.stopPropagation(); handleIndividualFixClick(fix, i, idx); }}
                                                                                    className={`hover:bg-white/5 cursor-pointer transition-colors group ${selectedFixId === `${i}-${idx}` ? 'bg-blue-500/25 border-l-2 border-blue-500' : ''}`}
                                                                                >
                                                                                    <td className="p-3">
                                                                                        <div className="text-[10px] font-mono font-bold text-gray-300 group-hover:text-blue-400">
                                                                                            {new Date(fix.timestamp).toLocaleTimeString()}
                                                                                        </div>
                                                                                        <div className="text-[8px] font-black text-amber-500/50 tracking-tighter mt-0.5">
                                                                                            T+{((fix.timestamp - sortedArr[0].timestamp) / 1000).toFixed(2)}s
                                                                                        </div>
                                                                                    </td>
                                                                                    <td className="p-3">
                                                                                        <div className="text-[10px] font-mono font-bold text-gray-500">
                                                                                            {fix.latitude.toFixed(6)}, {fix.longitude.toFixed(6)}
                                                                                        </div>
                                                                                    </td>
                                                                                    <td className="p-3">
                                                                                        <span className={`text-[9px] font-black tracking-widest ${fix.confidence >= 7 ? 'text-emerald-500/70' : 'text-amber-500/70'}`}>
                                                                                            {fix.confidence.toFixed(1)}
                                                                                        </span>
                                                                                    </td>
                                                                                    <td className="p-3">
                                                                                        <div className="flex gap-1 flex-wrap overflow-hidden max-w-[150px]">
                                                                                            {(fix.stations || []).map((name: string, sIdx: number) => (
                                                                                                <span key={sIdx} className="text-[8px] font-bold bg-white/5 border border-white/5 px-1.5 py-0.5 rounded text-gray-400 whitespace-nowrap">
                                                                                                    {name}
                                                                                                </span>
                                                                                            ))}
                                                                                            {(fix.stations || []).length === 0 && <span className="text-[8px] font-bold text-gray-700">None</span>}
                                                                                        </div>
                                                                                    </td>
                                                                                    <td className="p-3 text-right">
                                                                                        <button
                                                                                            onClick={(e) => { e.stopPropagation(); handleIndividualFixClick(fix, i, idx); }}
                                                                                            disabled={calculatingFixes.has(`${i}-${idx}`)}
                                                                                            className="p-1.5 text-blue-500/50 hover:text-blue-400 hover:bg-white/5 rounded-lg transition-all disabled:opacity-50"
                                                                                            title="Plot Capture"
                                                                                        >
                                                                                            {calculatingFixes.has(`${i}-${idx}`) ? <RefreshCw size={12} className="animate-spin" /> : <MapPin size={12} />}
                                                                                        </button>
                                                                                    </td>
                                                                                </tr>
                                                                            ))}
                                                                    </tbody>
                                                                </table>
                                                            </div>
                                                            {/* Result Metadata Grid */}
                                                            <div className="grid grid-cols-4 gap-4 mt-6 px-1">
                                                                {[
                                                                    { label: 'Method', value: r.method, icon: Settings },
                                                                    { label: 'GDOP', value: r.qualityMetrics.gdop.toFixed(2), icon: Activity },
                                                                    { label: 'Cross Angle', value: `${r.qualityMetrics.crossAngle.toFixed(1)}°`, icon: MapPin },
                                                                    { label: 'Residual', value: `${r.qualityMetrics.residualError.toFixed(1)}°`, icon: AlertCircle }
                                                                ].map((metric, mIdx) => (
                                                                    <div key={mIdx}>
                                                                        <div className="text-[8px] font-black text-gray-600 uppercase tracking-widest mb-1 flex items-center gap-2">
                                                                            <metric.icon size={10} className="opacity-30" />
                                                                            {metric.label}
                                                                        </div>
                                                                        <div className="text-[10px] font-bold text-gray-400 tracking-tight uppercase">{metric.value}</div>
                                                                    </div>
                                                                ))}
                                                            </div>
                                                        </div>
                                                    </td>
                                                </tr>
                                            )}
                                        </React.Fragment>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default BatchAnalysis;
