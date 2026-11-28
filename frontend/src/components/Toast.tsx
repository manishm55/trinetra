import React, { useEffect, useState } from 'react';
import { CheckCircle, AlertCircle, Info, X } from 'lucide-react';

export type ToastType = 'success' | 'error' | 'info';

interface ToastProps {
  message: string;
  type: ToastType;
  isVisible: boolean;
  onClose: () => void;
}

const Toast: React.FC<ToastProps> = ({ message, type, isVisible, onClose }) => {
  const [shouldRender, setShouldRender] = useState(isVisible);

  useEffect(() => {
    if (isVisible) {
      setShouldRender(true);
      const timer = setTimeout(() => {
        onClose();
      }, 3000);
      return () => clearTimeout(timer);
    } else {
      const timer = setTimeout(() => setShouldRender(false), 400);
      return () => clearTimeout(timer);
    }
  }, [isVisible, onClose]);

  if (!shouldRender) return null;

  const config = {
    success: {
      icon: <CheckCircle className="text-emerald-400" size={18} />,
      bg: 'bg-emerald-500/8',
      border: 'border-emerald-500/20',
      glow: 'shadow-glow-green',
      progressColor: 'bg-emerald-400',
    },
    error: {
      icon: <AlertCircle className="text-red-400" size={18} />,
      bg: 'bg-red-500/8',
      border: 'border-red-500/20',
      glow: 'shadow-glow-red',
      progressColor: 'bg-red-400',
    },
    info: {
      icon: <Info className="text-cyan-400" size={18} />,
      bg: 'bg-cyan-500/8',
      border: 'border-cyan-500/20',
      glow: 'shadow-glow-cyan-sm',
      progressColor: 'bg-cyan-400',
    }
  }[type];

  return (
    <div
      className={`fixed bottom-8 left-1/2 -translate-x-1/2 z-[9999] transition-all duration-400 ${
        isVisible ? 'scale-100 opacity-100 translate-y-0' : 'scale-90 opacity-0 translate-y-4'
      }`}
    >
      <div className={`relative flex items-center gap-3 px-5 py-3 rounded-2xl border backdrop-blur-2xl ${config.bg} ${config.border} ${config.glow} overflow-hidden`}>
        {/* Animated icon */}
        <div className={`shrink-0 ${isVisible ? 'animate-slide-up' : ''}`}>
          {config.icon}
        </div>
        <span className="text-[11px] font-black text-white uppercase tracking-wider whitespace-nowrap">
          {message}
        </span>
        <button
          onClick={onClose}
          className="ml-2 p-1 hover:bg-white/5 rounded-lg transition-colors text-gray-400 hover:text-white"
        >
          <X size={14} />
        </button>

        {/* Progress bar */}
        {isVisible && (
          <div className="absolute bottom-0 left-0 right-0 h-[2px] bg-white/5">
            <div className={`h-full ${config.progressColor} opacity-60 toast-progress rounded-full`} />
          </div>
        )}
      </div>
    </div>
  );
};

export default Toast;
