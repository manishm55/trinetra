import React, { useState, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { X, Cpu, Ruler, Target, Info, Layers } from 'lucide-react';

interface AntennaCalculatorModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialFrequency?: number;
}

const AntennaCalculatorModal: React.FC<AntennaCalculatorModalProps> = ({ isOpen, onClose, initialFrequency = 433.92 }) => {
  const [frequency, setFrequency] = useState<number>(initialFrequency);
  const [multiplier, setMultiplier] = useState<number>(0.35);

  // Constants for UCA physics
  const N = 5;
  const C = 299.792458; // Speed of light in thousands of km/s
  const DENOMINATOR = Math.sqrt(2 * (1 - Math.cos((2 * Math.PI) / N)));

  const handleFrequencyChange = (val: number) => {
    setFrequency(val);
  };

  const handleRadiusChange = (radiusCm: number) => {
    if (radiusCm <= 0) {
      setFrequency(0);
      return;
    }
    // f = (c * multiplier) / (radiusMeters * denominator)
    const radiusMeters = radiusCm / 100;
    const newFreq = (C * multiplier) / (radiusMeters * DENOMINATOR);
    setFrequency(newFreq);
  };

  const results = useMemo(() => {
    if (!frequency || frequency <= 0) return null;

    const wavelength = C / frequency; // wavelength in meters
    const radiusMeters = (wavelength * multiplier) / DENOMINATOR;
    const radiusCm = radiusMeters * 100;

    // Calculate coordinates for 5 antennas at 72 degree increments
    const antennas = Array.from({ length: N }, (_, i) => {
      const angleDeg = i * 72;
      const angleRad = (angleDeg * Math.PI) / 180;
      return {
        id: i,
        angle: angleDeg,
        x: radiusMeters * Math.sin(angleRad),
        y: radiusMeters * Math.cos(angleRad),
      };
    });

    return {
      wavelength,
      radiusMeters,
      radiusCm,
      antennas,
      spacingBetweenElements: radiusMeters * DENOMINATOR,
    };
  }, [frequency, multiplier]);

  if (!isOpen) return null;

  return createPortal(
    <div className="fixed inset-0 z-[100000] flex items-center justify-center bg-black/60 backdrop-blur-md p-4 animate-in fade-in zoom-in-95 duration-300">
      <div className="bg-[#0f172a] border border-white/10 rounded-2xl shadow-[0_0_50px_-12px_rgba(59,130,246,0.3)] w-full max-w-4xl h-fit max-h-[90vh] flex flex-col overflow-hidden ring-1 ring-white/5">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-5 bg-slate-900/80 border-b border-white/5 backdrop-blur-xl">
          <div className="flex items-center space-x-4">
            <div className="p-2.5 bg-blue-500/10 rounded-xl border border-blue-500/20">
              <Cpu className="text-blue-400" size={22} />
            </div>
            <div className="flex flex-col">
              <h3 className="text-xl font-bold text-white leading-tight">Antenna Array Tool</h3>
              <p className="text-[10px] text-slate-500 uppercase tracking-widest font-bold">UCA Calibration Explorer</p>
            </div>
          </div>
          <button 
            onClick={onClose}
            className="p-2.5 hover:bg-white/5 rounded-xl transition-all text-slate-500 hover:text-white"
          >
            <X size={20} />
          </button>
        </div>

        <div className="flex-1 p-8 overflow-y-auto overflow-x-hidden">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-12">
            {/* Controls Side */}
            <div className="space-y-8">
              <div className="grid grid-cols-1 gap-6">
                <div>
                  <label className="text-[10px] font-black text-blue-500/70 uppercase tracking-[0.2em] mb-3 block">Target Frequency (MHz)</label>
                  <div className="relative group">
                    <input 
                      type="number"
                      value={frequency ? Number(frequency.toFixed(4)) : ''}
                      onChange={(e) => handleFrequencyChange(parseFloat(e.target.value) || 0)}
                      className="w-full bg-slate-900 border border-white/10 rounded-xl px-5 py-4 text-white font-mono text-lg focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500/40 transition-all placeholder:text-slate-700"
                      placeholder="e.g., 433.92"
                    />
                    <div className="absolute right-5 top-1/2 -translate-y-1/2 text-slate-600 font-bold text-xs uppercase tracking-widest">MHz</div>
                  </div>
                </div>

                <div>
                  <label className="text-[10px] font-black text-emerald-500/70 uppercase tracking-[0.2em] mb-3 block">Array Radius (cm)</label>
                  <div className="relative group">
                    <input 
                      type="number"
                      value={results ? Number(results.radiusCm.toFixed(2)) : ''}
                      onChange={(e) => handleRadiusChange(parseFloat(e.target.value) || 0)}
                      className="w-full bg-slate-900 border border-emerald-500/10 rounded-xl px-5 py-4 text-white font-mono text-lg focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500/40 transition-all placeholder:text-slate-700"
                      placeholder="e.g., 12.21"
                    />
                    <div className="absolute right-5 top-1/2 -translate-y-1/2 text-slate-600 font-bold text-xs uppercase tracking-widest">CM</div>
                  </div>
                </div>

                <div>
                  <label className="text-[10px] font-black text-blue-500/70 uppercase tracking-[0.2em] mb-4 block">Spacing Multiplier ($\lambda$)</label>
                  <div className="grid grid-cols-4 gap-2">
                    {[0.3, 0.35, 0.45, 0.5].map(val => (
                      <button
                        key={val}
                        onClick={() => setMultiplier(val)}
                        className={`py-2.5 rounded-lg text-xs font-bold transition-all border ${
                          multiplier === val 
                          ? 'bg-blue-600 border-blue-500 text-white shadow-lg shadow-blue-500/20' 
                          : 'bg-slate-900 border-white/10 text-slate-500 hover:text-white hover:border-white/20'
                        }`}
                      >
                        {val} $\lambda$
                      </button>
                    ))}
                  </div>
                  <div className="mt-3 flex items-start gap-2 text-[10px] text-slate-500 leading-relaxed italic">
                    <Info size={14} className="flex-shrink-0 mt-0.5 text-blue-400" />
                    <span>$0.35\lambda$ is the optimal default for most frequencies. $0.5\lambda$ offers max resolution but risks phase ambiguity (ghost bearings).</span>
                  </div>
                </div>
              </div>

              {results && (
                <div className="space-y-4 pt-4">
                  <div className="grid grid-cols-2 gap-4">
                    <div className="bg-slate-900/50 border border-white/5 p-4 rounded-2xl">
                      <div className="text-[9px] text-slate-500 font-black uppercase tracking-widest mb-1 flex items-center justify-between">
                         Wavelength
                         <Ruler size={10} className="text-blue-500" />
                      </div>
                      <div className="text-xl font-mono font-black text-white">{(results.wavelength * 100).toFixed(2)} <span className="text-xs text-slate-600">cm</span></div>
                    </div>
                    <div className="bg-slate-500/5 border border-blue-500/20 p-4 rounded-2xl ring-1 ring-blue-500/10">
                      <div className="text-[9px] text-blue-400 font-black uppercase tracking-widest mb-1 flex items-center justify-between">
                         Ideal Radius
                         <Target size={10} className="text-blue-400" />
                      </div>
                      <div className="text-xl font-mono font-black text-blue-400 drop-shadow-[0_0_8px_rgba(59,130,246,0.3)]">
                        {results.radiusCm.toFixed(2)} <span className="text-xs opacity-50">cm</span>
                      </div>
                    </div>
                  </div>

                  <div className="bg-slate-900/50 border border-white/5 rounded-2xl p-4 overflow-hidden">
                    <table className="w-full text-left">
                      <thead>
                        <tr className="text-[9px] text-slate-600 uppercase font-black tracking-[0.2em] border-b border-white/5">
                          <th className="pb-2">Antenna</th>
                          <th className="pb-2">Angle</th>
                          <th className="pb-2 text-right">X (m)</th>
                          <th className="pb-2 text-right">Y (m)</th>
                        </tr>
                      </thead>
                      <tbody className="text-[11px] font-mono font-bold">
                        {results.antennas.map(ant => (
                          <tr key={ant.id} className="border-b border-white/5 last:border-0">
                            <td className="py-2.5 text-blue-500">Node {ant.id}</td>
                            <td className="py-2.5 text-slate-300">{ant.angle}°</td>
                            <td className="py-2.5 text-right text-slate-400">{ant.x.toFixed(4)}</td>
                            <td className="py-2.5 text-right text-slate-400">{ant.y.toFixed(4)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            {/* Visualization Side */}
            <div className="flex flex-col items-center justify-center space-y-8">
              <div className="relative w-full aspect-square max-w-[340px] bg-slate-900/30 rounded-3xl border border-white/5 flex items-center justify-center overflow-hidden">
                {/* Blueprint / Chart Paper Aesthetic */}
                <svg viewBox="-180 -180 360 360" className="absolute inset-0 w-full h-full opacity-30 pointer-events-none">
                  <defs>
                    <pattern id="grid" width="20" height="20" patternUnits="userSpaceOnUse">
                      <path d="M 20 0 L 0 0 0 20" fill="none" stroke="rgba(59, 130, 246, 0.4)" strokeWidth="0.5"/>
                    </pattern>
                    <pattern id="grid_large" width="100" height="100" patternUnits="userSpaceOnUse">
                      <circle cx="0" cy="0" r="1.5" fill="rgba(59, 130, 246, 0.6)" />
                      <path d="M 100 0 L 0 0 0 100" fill="none" stroke="rgba(59, 130, 246, 0.5)" strokeWidth="1"/>
                    </pattern>
                  </defs>
                  <rect x="-180" y="-180" width="360" height="360" fill="url(#grid)" />
                  <rect x="-180" y="-180" width="360" height="360" fill="url(#grid_large)" />
                </svg>

                {/* SVG Visualization */}
                <svg viewBox="-180 -180 360 360" className="w-full h-full relative z-10 drop-shadow-2xl overflow-visible">
                  {/* Outer Frame (Paper Border) */}
                  <rect x="-160" y="-160" width="320" height="320" rx="4" fill="none" stroke="rgba(59, 130, 246, 0.2)" strokeWidth="1" strokeDasharray="4 4" />

                  {/* Chart Paper Dimensions */}
                  {results && (
                    <g className="dimension-labels opacity-60">
                      {/* Width Label */}
                      <text x="0" y="172" textAnchor="middle" className="fill-blue-400 font-bold text-[8px] uppercase tracking-widest">
                        Total Width: {(results.radiusCm * 2).toFixed(1)} cm
                      </text>
                      {/* Height Label (Vertical) */}
                      <text x="-172" y="0" textAnchor="middle" transform="rotate(-90, -172, 0)" className="fill-blue-400 font-bold text-[8px] uppercase tracking-widest">
                        Total Height: {(results.radiusCm * 2).toFixed(1)} cm
                      </text>
                    </g>
                  )}

                  {/* Orbits & Guides */}
                  <circle 
                    cx="0" cy="0" r="100" 
                    className="fill-none stroke-blue-500/10 stroke-[0.5] stroke-dasharray-2"
                  />

                  {/* Center Origin Marker (0,0) */}
                  <g className="origin-marker">
                    <line x1="-8" y1="0" x2="8" y2="0" className="stroke-blue-400 stroke-[1]" />
                    <line x1="0" y1="-8" x2="0" y2="8" className="stroke-blue-400 stroke-[1]" />
                    <circle cx="0" cy="0" r="2" className="fill-blue-400" />
                    <text x="10" y="4" className="fill-blue-400 font-mono text-[8px] font-bold">(0, 0)</text>
                  </g>

                  {/* Dimension Line (Radius) */}
                  <line 
                    x1="0" y1="0" x2="0" y2="-100" 
                    className="stroke-blue-400/50 stroke-[1.5]"
                  />
                  
                  {/* Front/North Label */}
                  <text 
                    x="0" y="-145" 
                    textAnchor="middle" 
                    className="fill-blue-500 text-[10px] font-black uppercase tracking-widest pointer-events-none"
                  >
                    Vehicle Front
                  </text>
                  <path d="M-4 -138 L0 -144 L4 -138" className="fill-none stroke-blue-500 stroke-[1.5] stroke-linecap-round" />

                  {/* Antennas */}
                  {results?.antennas.map((ant, i) => {
                    const angleRad = (ant.angle * Math.PI) / 180;
                    const x = 100 * Math.sin(angleRad);
                    const y = -100 * Math.cos(angleRad); // SVG Y is down, so negate
                    
                    // Improved label positioning to avoid overlap
                    // We Push labels further out (radius 135 instead of 125)
                    const labelR = 132;
                    const labelX = labelR * Math.sin(angleRad);
                    const labelY = -labelR * Math.cos(angleRad);
                    const textAnchor = Math.abs(x) < 5 ? "middle" : (x > 0 ? "start" : "end");
                    
                    return (
                      <g key={ant.id} className="animate-in fade-in zoom-in duration-500" style={{ animationDelay: `${i * 100}ms` }}>
                        <circle cx={x} cy={y} r="7" className="fill-[#0f172a] stroke-blue-400 stroke-[2] shadow-xl" />
                        <text 
                          x={x} y={y + 3} 
                          textAnchor="middle" 
                          className="fill-white text-[8px] font-black"
                        >
                          {ant.id}
                        </text>

                        {/* Node Coordinates Label */}
                        <g transform={`translate(${labelX}, ${labelY})`}>
                           <text 
                             x="0" y="0" 
                             textAnchor={textAnchor}
                             className="fill-blue-300 font-mono text-[7px] font-bold drop-shadow-md"
                           >
                             {ant.x.toFixed(3)}, {ant.y.toFixed(3)}
                           </text>
                        </g>

                        {/* Gap Line Visualization (Pentagon borders) */}
                        {i < 4 && results.antennas[i+1] && (
                          <line 
                            x1={x} y1={y} 
                            x2={100 * Math.sin((results.antennas[i+1].angle * Math.PI) / 180)} 
                            y2={-100 * Math.cos((results.antennas[i+1].angle * Math.PI) / 180)} 
                            className="stroke-white/10 stroke-[0.5]"
                          />
                        )}
                        {i === 4 && (
                           <line 
                            x1={x} y1={y} 
                            x2={100 * Math.sin(0)} 
                            y2={-100 * Math.cos(0)} 
                            className="stroke-white/10 stroke-[0.5]"
                          />
                        )}
                      </g>
                    );
                  })}
                </svg>

                {/* Legend Overlay */}
                <div className="absolute bottom-5 left-5 right-5 flex justify-between items-center px-4 py-2 bg-slate-900/80 backdrop-blur-md rounded-xl border border-white/5">
                   <div className="flex items-center gap-2">
                      <div className="w-2 h-2 rounded-full bg-blue-500"></div>
                      <span className="text-[8px] text-slate-400 uppercase font-black tracking-widest">Radius: {results?.radiusCm.toFixed(1)}cm</span>
                   </div>
                   <div className="flex items-center gap-2">
                      <div className="w-2 h-2 rounded-full bg-white/20"></div>
                      <span className="text-[8px] text-slate-400 uppercase font-black tracking-widest">Gap: {(results?.spacingBetweenElements ? results.spacingBetweenElements * 100 : 0).toFixed(1)}cm</span>
                   </div>
                </div>
              </div>

              <div className="text-center space-y-4 max-w-sm px-4">
                 <div className="flex items-center justify-center gap-2 text-blue-400">
                    <Layers size={18} />
                    <span className="text-sm font-bold">5-Element Uniform Circular Array</span>
                 </div>
                 <p className="text-xs text-slate-500 leading-relaxed font-medium">
                    Placing your antennas at exactly <span className="text-white">72°</span> increments on a circle with radius <span className="text-white font-bold">{results?.radiusCm.toFixed(2)} cm</span> will automatically satisfy the <span className="text-blue-400">{multiplier} $\lambda$</span> spacing requirement for <span className="text-white">{frequency} MHz</span>.
                 </p>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-8 py-5 bg-slate-900/50 border-t border-white/5 flex items-center justify-between">
          <div className="flex items-center space-x-2">
            <div className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse"></div>
            <span className="text-[9px] text-slate-500 font-black uppercase tracking-widest">Physics-Engine Calibration Utility</span>
          </div>
          <button 
            onClick={onClose}
            className="px-8 py-2.5 bg-white text-black font-black uppercase text-[10px] tracking-[.2em] rounded-xl hover:bg-blue-500 hover:text-white transition-all shadow-xl shadow-blue-500/10 active:scale-95"
          >
            Acknowledge Parameters
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default AntennaCalculatorModal;
