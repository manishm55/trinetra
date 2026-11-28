import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Terminal } from 'xterm';
import { FitAddon } from 'xterm-addon-fit';
import { io, Socket } from 'socket.io-client';
import { X, Terminal as TerminalIcon, AlertCircle, CheckCircle2 } from 'lucide-react';
import { WS_URL } from '../utils/api';
import 'xterm/css/xterm.css';

interface RemoteTerminalProps {
  stationId: number;
  stationName: string;
  onClose: () => void;
}

const RemoteTerminal: React.FC<RemoteTerminalProps> = ({ stationId, stationName, onClose }) => {
  const terminalRef = useRef<HTMLDivElement>(null);
  const xtermRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const socketRef = useRef<Socket | null>(null);
  const [containerReady, setContainerReady] = useState(false);
  const [status, setStatus] = useState<string>('Connecting...');
  const [error, setError] = useState<string | null>(null);
  const [isConnected, setIsConnected] = useState(false);

  // Check for container size before initializing xterm
  useEffect(() => {
    const checkSize = () => {
      if (terminalRef.current && terminalRef.current.offsetHeight > 0) {
        setContainerReady(true);
      } else {
        requestAnimationFrame(checkSize);
      }
    };
    const timer = setTimeout(checkSize, 50); // Small initial delay
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!containerReady || !terminalRef.current) return;

    console.log('[TERMINAL] Container ready, initializing xterm...');

    // Initialize xterm
    const term = new Terminal({
      cursorBlink: true,
      theme: {
        background: '#0f172a',
        foreground: '#f8fafc',
        cursor: '#3b82f6',
        selectionBackground: 'rgba(59, 130, 246, 0.3)',
      },
      fontSize: 14,
      scrollback: 1000,
      fontFamily: 'JetBrains Mono, Menlo, Monaco, "Courier New", monospace',
    });

    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);

    try {
      term.open(terminalRef.current);
      fitAddon.fit();
      console.log('[TERMINAL] xterm opened and fitted successfully');
    } catch (e) {
      console.error('[TERMINAL] Failed to open xterm:', e);
      setError('Terminal render failed. Please try again.');
      return;
    }

    xtermRef.current = term;
    fitAddonRef.current = fitAddon;

    // Handle resizing
    const resizeObserver = new ResizeObserver(() => {
      if (terminalRef.current && terminalRef.current.offsetHeight > 0) {
        try {
          fitAddon.fit();
          if (socketRef.current?.connected) {
            socketRef.current.emit('resize', {
              cols: term.cols,
              rows: term.rows
            });
          }
        } catch (e) {
          console.debug('[TERMINAL] Fit error suppressed:', e);
        }
      }
    });
    resizeObserver.observe(terminalRef.current);

    // Initialize Socket.io
    const socket = io(`${WS_URL}/terminal`, {
      transports: ['websocket', 'polling'],
      reconnectionAttempts: 10,
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      console.log('[TERMINAL] Socket connected, ID:', socket.id);
      setStatus('Socket connected, joining session...');
      socket.emit('join', { stationId });
    });

    socket.on('connect_error', (err) => {
      console.error('[TERMINAL] Connection error:', err);
      setError(`Connection failed: ${err.message}`);
    });

    socket.on('data', (data: string) => {
      term.write(data);
    });

    socket.on('status', (msg: string) => {
      console.log('[TERMINAL] Status update:', msg);
      setStatus(msg);
      if (msg.toLowerCase().includes('ready')) {
        setIsConnected(true);
        term.focus();
        socket.emit('resize', {
          cols: term.cols,
          rows: term.rows
        });
      }
    });

    socket.on('error', (err: string) => {
      console.error('[TERMINAL] Server error:', err);
      setError(err);
      setStatus('Error');
      term.write(`\r\n\x1b[31m[ERROR] ${err}\x1b[0m\r\n`);
    });

    socket.on('disconnect', (reason) => {
      console.log('[TERMINAL] Socket disconnected:', reason);
      setStatus('Disconnected');
      setIsConnected(false);
    });

    const onDataDisposable = term.onData((data) => {
      if (socket.connected) {
        socket.emit('input', data);
      }
    });

    return () => {
      console.log('[TERMINAL] Cleaning up session...');
      resizeObserver.disconnect();
      onDataDisposable.dispose();
      socket.disconnect();
      term.dispose();
      socketRef.current = null;
      xtermRef.current = null;
    };
  }, [containerReady, stationId]);

  return createPortal(
    <div className="fixed inset-0 z-[99999] flex items-center justify-center bg-black/60 backdrop-blur-md p-4 animate-in fade-in zoom-in-95 duration-300">
      <div className="bg-[#0f172a] border border-white/10 rounded-2xl shadow-[0_0_50px_-12px_rgba(59,130,246,0.3)] w-full max-w-5xl h-[80vh] flex flex-col overflow-hidden ring-1 ring-white/5">
        {/* Modern Modal Header */}
        <div className="flex items-center justify-between px-6 py-5 bg-slate-900/80 border-b border-white/5 backdrop-blur-xl">
          <div className="flex items-center space-x-4">
            <div className="p-2.5 bg-blue-500/10 rounded-xl border border-blue-500/20 shadow-inner">
              <TerminalIcon className="text-blue-400" size={22} />
            </div>
            <div className="flex flex-col">
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-black text-blue-500/70 uppercase tracking-[0.2em]">Remote Access Node</span>
                <span className="w-1.5 h-1.5 rounded-full bg-blue-500/50" />
                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">ID: {stationId.toString().padStart(3, '0')}</span>
              </div>
              <h3 className="text-xl font-bold text-white flex items-center leading-tight">
                Secure Session: <span className="text-blue-400 ml-2 tracking-tight group-hover:text-blue-300 transition-colors">{stationName}</span>
              </h3>
            </div>
          </div>
          
          <div className="flex items-center gap-6">
            <div className="hidden md:flex flex-col items-end">
              <div className="flex items-center gap-2 mb-1">
                {error ? (
                  <div className="px-2 py-0.5 rounded-full bg-red-500/10 border border-red-500/20 flex items-center">
                    <AlertCircle size={10} className="text-red-400 mr-1.5" />
                    <span className="text-[9px] font-bold text-red-400 uppercase tracking-tighter">Connection Fault</span>
                  </div>
                ) : isConnected ? (
                  <div className="px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/20 flex items-center">
                    <CheckCircle2 size={10} className="text-emerald-400 mr-1.5 shadow-[0_0_8px_rgba(52,211,153,0.5)]" />
                    <span className="text-[9px] font-bold text-emerald-400 uppercase tracking-tighter">Encrypted Tunnel</span>
                  </div>
                ) : (
                  <div className="px-2 py-0.5 rounded-full bg-blue-500/10 border border-blue-500/20 flex items-center">
                    <div className="w-1.5 h-1.5 bg-blue-400 rounded-full animate-pulse mr-1.5" />
                    <span className="text-[9px] font-bold text-blue-400 uppercase tracking-tighter">Handshaking</span>
                  </div>
                )}
              </div>
              <span className="text-[10px] font-mono text-slate-500 tracking-tight uppercase">
                {status || 'Waiting for stream...'}
              </span>
            </div>
            
            <button 
              onClick={onClose}
              className="p-2.5 hover:bg-white/5 rounded-xl transition-all text-slate-500 hover:text-white border border-transparent hover:border-white/10 active:scale-95"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Terminal Body */}
        <div className="flex-1 p-4 bg-[#0f172a] overflow-hidden relative group">
          <div 
            ref={terminalRef} 
            className="w-full h-full"
          />
          {!isConnected && !error && (
            <div className="absolute inset-0 flex items-center justify-center bg-slate-900/50 backdrop-blur-[1px]">
               <div className="flex flex-col items-center space-y-4">
                  <div className="w-12 h-12 border-4 border-blue-500 border-t-transparent rounded-full animate-spin"></div>
                  <span className="text-slate-400 font-medium">Establishing Secure Connection...</span>
               </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3 bg-slate-800/30 border-t border-slate-700/50 text-[10px] text-slate-500 flex justify-between items-center">
          <div className="flex items-center space-x-4">
            <span>Protocol: <span className="text-slate-300">SSH-2.0</span></span>
            <span>Auth: <span className="text-slate-300">Password/Key</span></span>
          </div>
          <div className="flex items-center space-x-2 italic">
            <span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse"></span>
            <span>Real-time WebSocket stream active</span>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default RemoteTerminal;
