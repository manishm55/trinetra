import { Client } from 'ssh2';
import { Server as SocketServer, Socket } from 'socket.io';
import { Station } from '../types';
import { Database } from '../database';

export class TerminalManager {
    private io: SocketServer;
    private db: Database;
    private activeSessions: Map<string, Client> = new Map();

    constructor(io: SocketServer, db: Database) {
        this.io = io;
        this.db = db;
    }

    public init() {
        console.log('[TERMINAL] Initializing TerminalManager namespace: /terminal');
        // Namespace for terminals
        const terminalNamespace = this.io.of('/terminal');

        terminalNamespace.on('connection', (socket: Socket) => {
            console.log(`[TERMINAL] Socket connected to namespace: ${socket.id} (Total sessions: ${this.activeSessions.size + 1})`);

            socket.on('join', async ({ stationId }: { stationId: number }) => {
                console.log(`[TERMINAL] Join request for station: ${stationId} from socket: ${socket.id}`);
                try {
                    const station = await this.db.getStation(stationId);
                    if (!station) {
                        console.error(`[TERMINAL] Station ${stationId} not found`);
                        socket.emit('error', 'Station not found');
                        return;
                    }

                    if (!station.ip_address || !station.ssh_username) {
                        console.error(`[TERMINAL] Station ${stationId} missing credentials: IP=${station.ip_address}, user=${station.ssh_username}`);
                        socket.emit('error', 'Station has no SSH credentials or IP address');
                        return;
                    }

                    console.log(`[TERMINAL] Setting up SSH for ${station.name} (${station.ip_address})`);
                    this.setupSSHSession(socket, station);
                } catch (error) {
                    console.error('[TERMINAL] Error joining session:', error);
                    socket.emit('error', 'Internal server error');
                }
            });

            socket.on('disconnect', (reason) => {
                console.log(`[TERMINAL] Socket disconnected: ${socket.id}, reason: ${reason}`);
                const session = this.activeSessions.get(socket.id);
                if (session) {
                    console.log(`[TERMINAL] Ending SSH session for socket: ${socket.id}`);
                    session.end();
                    this.activeSessions.delete(socket.id);
                }
            });
        });
    }

    private setupSSHSession(socket: Socket, station: Station) {
        const conn = new Client();
        this.activeSessions.set(socket.id, conn);

        conn.on('ready', () => {
            socket.emit('status', 'SSH Connection ready');
            
            conn.shell((err, stream) => {
                if (err) {
                    socket.emit('error', 'SSH Shell error: ' + err.message);
                    return;
                }

                // Forward data from SSH to Socket
                stream.on('data', (data: Buffer) => {
                    socket.emit('data', data.toString());
                });

                stream.on('close', () => {
                    socket.emit('status', 'SSH Session closed');
                    conn.end();
                });

                // Forward data from Socket to SSH
                socket.on('input', (data: string) => {
                    stream.write(data);
                });

                socket.on('resize', ({ cols, rows }: { cols: number, rows: number }) => {
                    stream.setWindow(rows, cols, 0, 0);
                });
            });
        }).on('error', (err) => {
            socket.emit('error', 'SSH Connection error: ' + err.message);
            this.activeSessions.delete(socket.id);
        }).on('close', () => {
            socket.emit('status', 'SSH Connection closed');
            this.activeSessions.delete(socket.id);
        }).connect({
            host: station.ip_address,
            port: 22,
            username: station.ssh_username,
            password: station.ssh_password,
            privateKey: station.ssh_key,
            readyTimeout: 15000
        });
    }
}
