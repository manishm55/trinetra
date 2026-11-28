import React, { useState, useEffect, useRef } from 'react';
import { X, ChevronRight, ChevronLeft } from 'lucide-react';


interface TourStep {
  targetId: string;
  title: string;
  content: string;
  position: 'top' | 'bottom' | 'left' | 'right' | 'center';
}

interface InteractiveTourProps {
  isOpen: boolean;
  onClose: () => void;
}

const TOUR_STEPS: TourStep[] = [
  {
    targetId: 'app-root',
    title: 'Welcome to TRINETRA',
    content: 'TRINETRA — Triangulate-Locate-Dominate. This advanced SIGINT platform enables radio direction finding and emitter localization using the KrakenSDR architecture.',
    position: 'center'
  },
  {
    targetId: 'tactical-map',
    title: 'Tactical Overlay',
    content: 'The primary operational space. Here you visualize real-time Lines of Bearing (LOBs), signal density heatmaps, and estimated emitter locations.',
    position: 'right'
  },
  {
    targetId: 'station-manager-btn',
    title: 'Terminal Management',
    content: 'Configure your network of KrakenSDR stations. Add new nodes, update coordinates, and manage authentication keys for secure log ingestion.',
    position: 'bottom'
  },
  {
    targetId: 'log-history-btn',
    title: 'SIGINT Archives',
    content: 'Access historical mission data. Replay past signal events, analyze temporal patterns, and export raw logs for external forensics.',
    position: 'bottom'
  },
  {
    targetId: 'export-btn',
    title: 'Data Intelligence Export',
    content: 'Extract processed triangulation results and raw bearing data in CSV format for reporting or secondary analysis.',
    position: 'bottom'
  },
  {
    targetId: 'health-monitor-btn',
    title: 'System Health Monitor',
    content: 'Monitor real-time status of all distributed terminals. Track heartbeat, CPU load, and signal quality metrics to ensure mission readiness.',
    position: 'bottom'
  },
  {
    targetId: 'alert-manager-btn',
    title: 'Intelligent Alerting',
    content: 'Configure real-time notifications for specific frequencies, geofence breaches, or signal strength thresholds.',
    position: 'bottom'
  },
  {
    targetId: 'global-config-btn',
    title: 'Global Optimization',
    content: 'Fine-tune the triangulation algorithms, set coordinate precision, and manage system-wide calibration parameters.',
    position: 'bottom'
  },
  {
    targetId: 'live-tab',
    title: 'Live Mission Mode',
    content: 'Real-time signal interception and triangulation. Ideal for tracking active emitters as they transmit.',
    position: 'left'
  },
  {
    targetId: 'batch-tab',
    title: 'Post-Mission Analysis',
    content: 'Ingest and process large volumes of historical logs to reconstruct emission paths and identify stationary targets.',
    position: 'left'
  },
  {
    targetId: 'moving-tab',
    title: 'Mobile Target Tracking',
    content: 'Specialized mode for tracking emitters from a moving receiver, utilizing Doppler and temporal delta analysis.',
    position: 'left'
  },
  {
    targetId: 'self-loc-tab',
    title: 'Self-Localization',
    content: 'Calibrate your own antenna array position by triangulation from known stationary reference signals.',
    position: 'left'
  },
  {
    targetId: 'analytics-tab',
    title: 'Spatial Analytics',
    content: 'Visualize signal density through cumulative heatmaps and perform complex spatial queries on archived data.',
    position: 'left'
  },
  {
    targetId: 'transmitters-tab',
    title: 'Transmitter Fingerprinting',
    content: 'Identify and track multiple unique emitters, maintaining persistence across frequency shifts and temporal gaps.',
    position: 'left'
  },
  {
    targetId: 'view-mode-tabs',
    title: 'Mission Matrix',
    content: 'Rapidly toggle between these specialized operational modules to adapt to changing signal environments.',
    position: 'left'
  }
];


const InteractiveTour: React.FC<InteractiveTourProps> = ({ isOpen, onClose }) => {
  const [currentStep, setCurrentStep] = useState(0);
  const [coords, setCoords] = useState({ top: 0, left: 0, width: 0, height: 0 });
  const tourRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isOpen) {
      updateStep();
      window.addEventListener('resize', updateStep);
    }
    return () => window.removeEventListener('resize', updateStep);
  }, [isOpen, currentStep]);

  const updateStep = () => {
    const step = TOUR_STEPS[currentStep];
    const element = document.getElementById(step.targetId);

    if (element) {
      const rect = element.getBoundingClientRect();
      setCoords({
        top: rect.top,
        left: rect.left,
        width: rect.width,
        height: rect.height
      });
      element.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else if (step.position === 'center') {
      setCoords({ top: window.innerHeight / 2, left: window.innerWidth / 2, width: 0, height: 0 });
    }
  };

  if (!isOpen) return null;

  const step = TOUR_STEPS[currentStep];

  const getPopupStyle = (): React.CSSProperties => {
    if (step.position === 'center') {
      return {
        top: '50%',
        left: '50%',
        transform: 'translate(-50%, -50%)',
      };
    }

    const padding = 20;
    switch (step.position) {
      case 'bottom':
        return { top: coords.top + coords.height + padding, left: coords.left + coords.width / 2, transform: 'translateX(-50%)' };
      case 'top':
        return { top: coords.top - padding, left: coords.left + coords.width / 2, transform: 'translate(-50%, -100%)' };
      case 'left':
        return { top: coords.top + coords.height / 2, left: coords.left - padding, transform: 'translate(-100%, -50%)' };
      case 'right':
        return { top: coords.top + coords.height / 2, left: coords.left + coords.width + padding, transform: 'translate(0, -50%)' };
      default:
        return {};
    }
  };

  return (
    <div className="fixed inset-0 z-[9000] overflow-hidden pointer-events-none">
      {/* Spotlight Overlay */}
      <div
        className="absolute inset-0 bg-black/60 transition-all duration-500"
        style={{
          clipPath: step.position === 'center'
            ? 'none'
            : `polygon(0% 0%, 0% 100%, ${coords.left}px 100%, ${coords.left}px ${coords.top}px, ${coords.left + coords.width}px ${coords.top}px, ${coords.left + coords.width}px ${coords.top + coords.height}px, ${coords.left}px ${coords.top + coords.height}px, ${coords.left}px 100%, 100% 100%, 100% 0%)`
        }}
      />

      {/* Tour Popup */}
      <div
        ref={tourRef}
        className="absolute pointer-events-auto w-80 bg-gray-900 border border-blue-500/30 rounded-2xl shadow-[0_0_50px_rgba(0,0,0,0.5)] p-6 backdrop-blur-xl animate-in fade-in zoom-in duration-300"
        style={getPopupStyle()}
      >
        <div className="flex justify-between items-start mb-4">
          <div className="bg-blue-600/20 text-blue-400 text-[10px] font-bold px-2 py-0.5 rounded uppercase tracking-widest border border-blue-500/20">
            Step {currentStep + 1} of {TOUR_STEPS.length}
          </div>
          <button onClick={onClose} className="text-gray-500 hover:text-white transition-colors">
            <X size={18} />
          </button>
        </div>

        <h3 className="text-xl font-bold text-white mb-2 leading-tight">
          {step.title}
        </h3>
        <p className="text-gray-400 text-sm leading-relaxed mb-6">
          {step.content}
        </p>

        <div className="flex items-center justify-between">
          <div className="flex gap-1">
            {TOUR_STEPS.map((_, i) => (
              <div
                key={i}
                className={`w-1.5 h-1.5 rounded-full transition-all duration-300 ${i === currentStep ? 'w-4 bg-blue-500' : 'bg-gray-700'}`}
              />
            ))}
          </div>

          <div className="flex gap-2">
            {currentStep > 0 && (
              <button
                onClick={() => setCurrentStep(prev => prev - 1)}
                className="p-2 bg-gray-800 hover:bg-gray-700 text-white rounded-xl transition-all"
              >
                <ChevronLeft size={20} />
              </button>
            )}
            <button
              onClick={() => {
                if (currentStep < TOUR_STEPS.length - 1) {
                  setCurrentStep(prev => prev + 1);
                } else {
                  onClose();
                }
              }}
              className="flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl font-bold text-sm transition-all shadow-lg shadow-blue-600/20"
            >
              {currentStep === TOUR_STEPS.length - 1 ? 'Finish' : 'Next'}
              {currentStep < TOUR_STEPS.length - 1 && <ChevronRight size={18} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default InteractiveTour;
