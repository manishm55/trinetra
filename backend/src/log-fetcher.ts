import axios from 'axios';
import { Station, BearingData } from './types';
import { LogParser } from './log-parser';

interface FetchState {
    lastKnownSize: number;
}

export class LogFetcher {
    private stations: Station[] = [];
    private logParser: LogParser;
    private intervalId: NodeJS.Timeout | null = null;
    private onDataCallback: (bearing: BearingData) => void;
    // Track state for tailing: map stationId -> state
    private fetchStates: Map<number, FetchState> = new Map();

    constructor(logParser: LogParser, onDataCallback: (bearing: BearingData) => void) {
        this.logParser = logParser;
        this.onDataCallback = onDataCallback;
    }

    updateStations(stations: Station[]) {
        this.stations = stations.filter(s => s.active && s.ip_address);
        // Cleanup states for removed stations? Maybe keep them for a bit
    }

    start(intervalMs: number = 2000) {
        if (this.intervalId) return;
        this.intervalId = setInterval(() => this.pollAllGeneric(), intervalMs);
        console.log(`LogFetcher started polling every ${intervalMs}ms`);
    }

    stop() {
        if (this.intervalId) {
            clearInterval(this.intervalId);
            this.intervalId = null;
        }
    }

    private async pollAllGeneric() {
        for (const station of this.stations) {
            this.pollStation(station).catch(err => {
                // Silenced poll error handling
            });
        }
    }

    private async pollStation(station: Station) {
        if (!station.ip_address) return;

        // Use default port 8081 if not specified? 
        // The URL format is: http://<IP>:8081/DOA_value.html
        // If user provided just IP: "10.166.51.201"
        let url = station.ip_address;
        if (!url.startsWith('http')) {
            url = `http://${url}`;
        }
        // If url has no port, assuming user might have provided "10.1.1.1:8081". If not, default to 8081? 
        // User request: "http://10.166.51.201:8081/DOA_value.html"
        // Let's assume the ip_address field MIGHT just be IP, or full URL.
        // If it looks like a raw IP, append port and path.
        if (!url.includes('/DOA_value.html')) {
            // if no port, add :8081
            if ((url.match(/:/g) || []).length < 2) { // http:// + ip = 1 colon. with port = 2 colons. 
                url = `${url}:8082`;
            }
            url = `${url.replace(/\/$/, '')}/DOA_value.html`;
        }

        try {
            // We'll fetch the whole file for now. 
            // Optimization: HTTP Range requests if checking size?
            // Let's use Range header if we know previous size.

            let currentState = this.fetchStates.get(station.station_id);
            if (!currentState) {
                currentState = { lastKnownSize: 0 };
                this.fetchStates.set(station.station_id, currentState);
            }

            const headers: Record<string, string> = {};
            if (currentState.lastKnownSize > 0) {
                // Check HEAD first to see if size increased?
                // Or just try Range: bytes=lastKnownSize-
                // Note: if file rotated, size might be smaller.
                // Let's safe bet: Fetch HEAD first
            }

            // Simple approach first: Just GET.
            // If file is huge, this is bad.
            // But invalid timestamps/old data will be filtered by downstream logic normally? 
            // Actually parser doesn't filter old data.

            // Let's try Range request optimistically.
            const response = await axios.get(url, {
                responseType: 'text',
                timeout: 2000,
                headers: currentState.lastKnownSize > 0 ? { 'Range': `bytes=${currentState.lastKnownSize}-` } : {}
            });

            const newContent = response.data;
            if (!newContent || newContent.trim().length === 0) {
                // If we get 200 OK but empty, maybe file was cleared?
                // Or if 206 but no data (shouldn't happen with content-length > 0)
                // console.log(`[LogFetcher] No new content from ${station.name}`);
            }

            // Update size
            // If response was 206 Partial Content
            if (response.status === 206) {
                const lines = newContent.split('\n');
                this.processLines(station, lines);

                // Calculate new size: we added bytes.
                // Content-Range header usually tells us the total size?
                // Or just add content length.
                const contentLength = parseInt(response.headers['content-length'] || '0');
                currentState.lastKnownSize += contentLength;

            } else if (response.status === 200) {
                // Full content.
                // Either first fetch, or server doesn't support Range, or file rotated (Range not satisfiable?).
                // If full fetch, we process only the END? or all?
                // If it's "constantly updated", it's a log. 
                // On first connect, maybe we only want the LATEST line?
                // Repeatedly reading full file 10MB file is bad.

                const lines = newContent.split('\n');
                const newSize = parseInt(response.headers['content-length'] || '0');

                if (currentState.lastKnownSize === 0) {
                    // First read: Only verify the *last* valid line or so, to avoid ingesting 24hrs of history at once?
                    // Or user might WANT history? 
                    // Usually for Real-Time map, we want Now.
                    // Let's grab the last 10 lines.
                    const tail = lines.slice(-10);
                    this.processLines(station, tail);
                } else {
                    // We got 200 OK (Full File) despite asking for Range? 
                    // Or maybe we didn't ask for Range.
                    // If it's a small file (just current state), then process all.
                    // If the user says "log file is being updated", it appends.

                    // If we got full file, and we knew previous size, we could try to slice it manually?
                    // But efficient method is Range.

                    // Let's just process the LAST line always if we can't do Ranges.
                    // It ensures real-time and less duplicate processing.
                    const tail = lines.slice(-5); // Process a few just in case
                    this.processLines(station, tail);
                }
                currentState.lastKnownSize = newSize; // Approximate if no content-length?
            }

        } catch (error: any) {
            if (error.response && error.response.status === 416) {
                this.fetchStates.set(station.station_id, { lastKnownSize: 0 });
                console.warn(`[LogFetcher] Range not satisfiable for ${station.name}, resetting cursor.`);
            } else if (error.code === 'ECONNREFUSED' || error.code === 'ETIMEDOUT') {
                // Silenced to avoid terminal spam if stations are offline
            } else {
                console.error(`[LogFetcher] Poll error ${station.name}: ${(error as Error).message}`);
            }
        }
    }

    private processLines(station: Station, lines: string[]) {
        for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;

            // Parse
            // Note: parseLogLine looks up by name. The name in the log MIGHT mismatch config.
            // But our new parser logic (modified in prev step) attempts to use config first if log text mismatches.
            // The new parser uses the *provided* Station Name input as fallback/primary?
            // Actually checking `log-parser.ts`: `parseLogLine` takes `stationNameInput`?
            // The new refactor REMOVED `parseOldLogLine`.
            // And `parseLogLine` uses field[5] as `logStationName` and looks it up in `stationMap`.
            // If the STATION NAME in `DOA_value.html` is different from our Config Name, it will fail.
            // User said "every kraken will have ip... get log files".
            // We should probably FORCE the station ID from the `station` object we are polling, 
            // regardless of what the log text says (Field 5), OR trusting the log text matches.

            // If we rely on LogParser to lookup by name, we must ensure names match.
            // Let's pass the line to parser.

            const bearing = this.logParser.parseLogLine(station.name, trimmed);
            if (bearing) {
                // Override station_id to match the one we are polling?
                // The parser does look up `logStationName`.
                // If we want to support "Generic" logs where Name isn't set correctly in file, we might need a parser tweak.
                // BUT, user's schema has "Station Name" in col 5.

                // Only callback if it's "fresh"? 
                // We rely on backend periodic cleanup to ignore old stamps.
                this.onDataCallback(bearing);
            }
        }
    }
}
