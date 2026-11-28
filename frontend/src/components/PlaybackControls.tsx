import React from 'react';
import { Play, Pause, X, Clock, SkipBack, SkipForward, Repeat } from 'lucide-react';

interface PlaybackControlsProps {
    isVisible: boolean;
    onClose: () => void;
    onTogglePause: () => void;
    onSeek: (index: number) => void;
    onSpeedChange: (speed: number) => void;
    currentIndex: number;
    totalCount: number;
    isPaused: boolean;
    speed: number;
    currentTimestamp: number;
    isLooping: boolean;
    onToggleLoop: () => void;
}

const PlaybackControls: React.FC<PlaybackControlsProps> = ({
    isVisible,
    onClose,
    onTogglePause,
    onSeek,
    onSpeedChange,
    currentIndex,
    totalCount,
    isPaused,
    speed,
    currentTimestamp,
    isLooping,
    onToggleLoop,
}) => {
    if (!isVisible) return null;

    const speeds = [1, 2, 5, 10, 15, 20];

    return (
        <div className="absolute bottom-6 left-1/2 -translate-x-1/2 z-[1001] w-full max-w-2xl px-4 animate-in slide-in-from-bottom-4 duration-500">
            <div className="glass-panel border-white/10 shadow-2xl rounded-3xl p-6 bg-[#0a0a0f]/80 backdrop-blur-xl relative overflow-hidden group">
                {/* Progress Bar Background Accent */}
                <div
                    className="absolute bottom-0 left-0 h-1 bg-gradient-to-r from-blue-600 to-violet-600 transition-all duration-300 opacity-50"
                    style={{ width: `${((currentIndex + 1) / totalCount) * 100}%` }}
                />

                <div className="flex flex-col gap-6">
                    {/* Header & Status */}
                    <div className="flex items-center justify-between">
                        <div className="flex items-center gap-4">
                            <div className="p-2 bg-blue-500/10 rounded-xl">
                                <Clock className="text-blue-400" size={18} />
                            </div>
                            <div>
                                <h3 className="text-xs font-black text-white uppercase tracking-[0.2em]">Historical Playback</h3>
                                <p className="text-[10px] text-gray-500 font-bold uppercase tracking-widest mt-0.5">
                                    {new Date(currentTimestamp).toLocaleString()}
                                </p>
                            </div>
                        </div>
                        <div className="flex items-center gap-3">
                            <div className="px-3 py-1 bg-white/5 border border-white/5 rounded-full">
                                <span className="text-[10px] font-mono font-black text-gray-400">
                                    {currentIndex + 1} / {totalCount}
                                </span>
                            </div>
                            <button
                                onClick={onToggleLoop}
                                className={`p-2 rounded-xl transition-all ${isLooping ? 'bg-blue-500/20 text-blue-400' : 'text-gray-500 hover:text-gray-300'}`}
                                title={isLooping ? "Disable Loop" : "Enable Loop"}
                            >
                                <Repeat size={18} className={isLooping ? 'animate-spin-slow' : ''} />
                            </button>
                            <button
                                onClick={onClose}
                                className="p-2 hover:bg-red-500/10 text-gray-500 hover:text-red-400 rounded-xl transition-all"
                            >
                                <X size={18} />
                            </button>
                        </div>
                    </div>

                    {/* Scrub Bar */}
                    <div className="relative group/slider">
                        <input
                            type="range"
                            min="0"
                            max={totalCount - 1}
                            value={currentIndex}
                            onChange={(e) => onSeek(parseInt(e.target.value))}
                            className="w-full h-1.5 bg-white/5 rounded-lg appearance-none cursor-pointer accent-blue-500 hover:accent-blue-400"
                        />
                    </div>

                    {/* Controls */}
                    <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                            {speeds.map((s) => (
                                <button
                                    key={s}
                                    onClick={() => onSpeedChange(s)}
                                    className={`px-3 py-1.5 rounded-xl text-[10px] font-black transition-all ${speed === s
                                        ? 'bg-blue-600 text-white shadow-lg shadow-blue-900/40'
                                        : 'bg-white/5 text-gray-500 hover:text-gray-300 hover:bg-white/10'
                                        }`}
                                >
                                    {s}x
                                </button>
                            ))}
                        </div>

                        <div className="flex items-center gap-4">
                            <button
                                onClick={() => onSeek(Math.max(0, currentIndex - 1))}
                                className="p-2 text-gray-400 hover:text-white transition-colors"
                                title="Previous Frame"
                            >
                                <SkipBack size={20} />
                            </button>

                            <button
                                onClick={onTogglePause}
                                className="w-12 h-12 bg-white text-gray-900 rounded-2xl flex items-center justify-center hover:scale-105 active:scale-95 transition-all shadow-xl"
                            >
                                {isPaused ? <Play size={24} fill="currentColor" /> : <Pause size={24} fill="currentColor" />}
                            </button>

                            <button
                                onClick={() => onSeek(Math.min(totalCount - 1, currentIndex + 1))}
                                className="p-2 text-gray-400 hover:text-white transition-colors"
                                title="Next Frame"
                            >
                                <SkipForward size={20} />
                            </button>
                        </div>

                        <div className="w-32 flex justify-end">
                            <div className="flex items-center gap-2 px-3 py-1.5 bg-emerald-500/10 border border-emerald-500/20 rounded-xl">
                                <div className={`w-1.5 h-1.5 rounded-full bg-emerald-500 ${!isPaused ? 'animate-pulse' : ''}`} />
                                <span className="text-[10px] font-black text-emerald-400 uppercase tracking-tighter">
                                    {isPaused ? 'Paused' : 'Playing'}
                                </span>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default PlaybackControls;
