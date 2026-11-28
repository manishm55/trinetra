import React, { useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { Radio, Lock, User as UserIcon, AlertCircle, Shield } from 'lucide-react';

const Login: React.FC = () => {
    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    const [error, setError] = useState('');
    const [isLoading, setIsLoading] = useState(false);
    const { login } = useAuth();

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError('');
        setIsLoading(true);

        try {
            await login(username, password);
        } catch (err: any) {
            setError(err.message || 'Login failed');
        } finally {
            setIsLoading(false);
        }
    };

    return (
        <div className="min-h-screen bg-[#020408] flex items-center justify-center p-4 relative overflow-hidden">
            {/* Background Effects */}
            <div className="absolute inset-0 z-0">
                {/* Cyan accent glow */}
                <div className="absolute top-[-15%] left-[-10%] w-[45%] h-[45%] bg-cyan-500/[0.07] rounded-full blur-[140px] animate-pulse-slow" />
                <div className="absolute bottom-[-15%] right-[-10%] w-[45%] h-[45%] bg-violet-600/[0.06] rounded-full blur-[140px] animate-pulse-slow [animation-delay:1.5s]" />
                {/* Subtle center glow */}
                <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] bg-cyan-500/[0.03] rounded-full blur-[100px]" />
            </div>

            <div className="w-full max-w-md relative z-10">
                {/* Logo/Header */}
                <div className="text-center mb-10 animate-slide-up">
                    <div className="relative inline-flex items-center justify-center w-28 h-28 mb-6">
                        {/* Radar rings */}
                        <div className="absolute inset-0 rounded-full border border-cyan-500/20 animate-ping [animation-duration:3s]" />
                        <div className="absolute inset-[-8px] rounded-full border border-cyan-500/10 animate-ping [animation-duration:3s] [animation-delay:0.5s]" />
                        <div className="absolute inset-[-16px] rounded-full border border-cyan-500/5 animate-ping [animation-duration:3s] [animation-delay:1s]" />
                        {/* Icon container */}
                        <div className="relative w-24 h-24 bg-gradient-to-br from-cyan-500 to-violet-600 rounded-3xl flex items-center justify-center shadow-glow-cyan group">
                            <div className="absolute inset-0 bg-white/10 rounded-3xl opacity-0 group-hover:opacity-100 transition-opacity duration-700" />
                            <Radio size={48} className="text-white relative z-10 drop-shadow-[0_0_15px_rgba(255,255,255,0.3)]" />
                        </div>
                    </div>
                    <h1 className="text-5xl font-black tracking-[0.15em] text-white mb-2 neon-text animate-slide-up [animation-delay:0.15s]">
                        TRINETRA
                    </h1>
                    <p className="text-[11px] font-bold text-cyan-500/50 uppercase tracking-[0.3em] animate-slide-up [animation-delay:0.3s]">
                        Triangulate · Locate · Dominate
                    </p>
                </div>

                {/* Login Card */}
                <div className="glass-panel p-10 rounded-[28px] shadow-2xl border-glow animate-slide-up [animation-delay:0.4s]">
                    <div className="flex items-center justify-between mb-8">
                        <h2 className="text-xl font-bold text-white tracking-wide header-font">Access Terminal</h2>
                        <div className="tactical-badge flex items-center gap-1.5">
                            <Shield size={10} />
                            Secure
                        </div>
                    </div>

                    {error && (
                        <div className="mb-6 p-4 bg-red-500/8 border border-red-500/20 rounded-xl flex items-center gap-3 text-red-400 text-sm animate-slide-up">
                            <AlertCircle size={20} className="shrink-0" />
                            {error}
                        </div>
                    )}

                    <form onSubmit={handleSubmit} className="space-y-6">
                        {/* Username */}
                        <div className="animate-slide-up [animation-delay:0.5s]">
                            <label className="hud-label block mb-2 px-1">
                                Operator Identity
                            </label>
                            <div className="relative group">
                                <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none transition-colors group-focus-within:text-cyan-400">
                                    <UserIcon className="text-gray-600" size={18} />
                                </div>
                                <input
                                    type="text"
                                    value={username}
                                    onChange={(e) => setUsername(e.target.value)}
                                    className="w-full pl-12 pr-4 py-4 bg-white/[0.03] border border-white/[0.08] rounded-2xl text-white placeholder-gray-700 focus:outline-none focus:ring-1 focus:ring-cyan-500/40 focus:border-cyan-500/30 transition-all duration-300 font-medium"
                                    placeholder="Username"
                                    required
                                />
                            </div>
                        </div>

                        {/* Password */}
                        <div className="animate-slide-up [animation-delay:0.6s]">
                            <label className="hud-label block mb-2 px-1">
                                Authorization Key
                            </label>
                            <div className="relative group">
                                <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none transition-colors group-focus-within:text-cyan-400">
                                    <Lock className="text-gray-600" size={18} />
                                </div>
                                <input
                                    type="password"
                                    value={password}
                                    onChange={(e) => setPassword(e.target.value)}
                                    className="w-full pl-12 pr-4 py-4 bg-white/[0.03] border border-white/[0.08] rounded-2xl text-white placeholder-gray-700 focus:outline-none focus:ring-1 focus:ring-cyan-500/40 focus:border-cyan-500/30 transition-all duration-300 font-medium"
                                    placeholder="Password"
                                    required
                                />
                            </div>
                        </div>

                        {/* Submit Button */}
                        <div className="animate-slide-up [animation-delay:0.7s]">
                            <button
                                type="submit"
                                disabled={isLoading}
                                className="w-full py-4 px-4 bg-gradient-to-r from-cyan-600 to-violet-600 hover:from-cyan-500 hover:to-violet-500 text-white font-bold rounded-2xl transition-all duration-300 shadow-glow-cyan active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed relative overflow-hidden scan-sweep group"
                            >
                                <span className="flex items-center justify-center gap-2 relative z-10">
                                    {isLoading ? (
                                        <>
                                            <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                                            <span className="tracking-widest text-sm uppercase">Authenticating...</span>
                                        </>
                                    ) : (
                                        <span className="tracking-[0.2em] text-sm uppercase font-black">Initialize Link</span>
                                    )}
                                </span>
                            </button>
                        </div>
                    </form>

                    {/* Default Credentials Hint */}
                    <div className="mt-8 pt-8 border-t border-white/5 animate-slide-up [animation-delay:0.8s]">
                        <div className="flex items-center justify-center gap-4 text-[10px] text-gray-600 font-mono tracking-tight">
                            <span>UID: <span className="text-cyan-500/60 uppercase">admin</span></span>
                            <div className="w-1 h-1 bg-cyan-500/20 rounded-full" />
                            <span>KEY: <span className="text-cyan-500/60 uppercase">admin123</span></span>
                        </div>
                    </div>
                </div>

                {/* Footer */}
                <div className="mt-10 text-center animate-slide-up [animation-delay:0.9s]">
                    <p className="text-gray-700 text-[10px] uppercase font-bold tracking-[0.3em]">
                        Precision RDF Core v2.4.0
                    </p>
                    {/* Animated data feed dots */}
                    <div className="flex items-center justify-center gap-1 mt-3">
                        {[0, 1, 2, 3, 4].map(i => (
                            <div
                                key={i}
                                className="w-1 h-1 rounded-full bg-cyan-500/30 animate-pulse"
                                style={{ animationDelay: `${i * 0.2}s` }}
                            />
                        ))}
                    </div>
                </div>
            </div>
        </div>
    );
};

export default Login;
