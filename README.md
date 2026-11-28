# TRINETRA — Tactical Radio Direction Finding (RDF) Platform

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![CI Build](https://github.com/manishm55/trinetra/actions/workflows/ci.yml/badge.svg)](https://github.com/manishm55/trinetra/actions/workflows/ci.yml)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6.svg)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-18%2B-339933.svg)](https://nodejs.org/)
[![React](https://img.shields.io/badge/React-18-61DAFB.svg)](https://react.dev/)

**Trinetra** is a full-stack, real-time Radio Direction Finding (RDF) and RF emitter localization platform built for networked **KrakenSDR** and compatible DOA receivers. It ingests live bearing streams, rejects multipath outliers with **Cauchy Robust MLE**, evaluates geometric quality (**GDOP**, **Cross Angle**, **Residual Error**), and visualizes fixes across live, batch, moving-station, and self-localization workflows.

---

## Key Capabilities

* **Real-Time Robust Triangulation (`TriangulationEngine`)**
  * Multi-stage 2D **Cauchy Robust Maximum Likelihood Estimation (MLE)** with peak-contour sub-grid interpolation.
  * Automatic **leave-one-out station outlier pruning** to isolate multipath/reflected bearings in 3+ station bursts without skewing the fix.
  * Live **GDOP**, **Cross Angle**, **Residual Error**, and covariance **confidence ellipses**.
* **Self-Localization (`SelfLocalization`)**
  * Localize a single receiver against known RF reference transmitters using inverted bearings.
  * **Weighted Circular Medoid + Adaptive Circular MAD** outlier rejection, session recording, ground-truth error tracking, and playback.
* **Batch CSV & Moving Station Localization**
  * Multi-file KrakenSDR CSV upload (`CSVBatchProcessor` + `BatchLocalizationEngine`) with time/frequency alignment, heading calibration, and micro-fix playback.
  * Dedicated moving-receiver localization workflow.
* **7-Metric Signal Quality Shield (`SignalQualityService`)**
  * Configurable filtering on **Confidence**, **RSSI Power**, **Spectral Purity**, **Max DOA Peaks**, **Peak Purity**, **Beam Width**, and **DOA Std Dev**.
* **Interactive Tactical Map (`Map.tsx`)**
  * Leaflet map with satellite/street layers, live Lines of Bearing (LOBs), probability heatmaps, `LOCK VIEW` auto-zoom to selected fixes, `3+ STATIONS ONLY` filter, distance/area measurement tools, and persistent annotations.
* **Operations, Analytics & Hardware Management**
  * **Archive / Log Viewer**: Burst-grouped history with search, filtering, remarks, and CSV/JSON export.
  * **Station Manager & Health Monitor**: Live station status, API keys, and built-in **SSH Remote Terminal** (`TerminalManager`).
  * **Alerts & Multi-User RBAC**: Configurable geofence/signal alerts, JWT authentication, and role-based user management.

---

## Architecture & Project Structure

```text
trinetra/
├── .github/
│   ├── ISSUE_TEMPLATE/         # Bug report & feature request templates
│   ├── workflows/ci.yml        # GitHub Actions build verification
│   └── PULL_REQUEST_TEMPLATE.md
├── backend/
│   ├── src/
│   │   ├── server.ts           # Express REST API & Socket.IO real-time server
│   │   ├── triangulation.ts    # Cauchy MLE, ray intersections, GDOP & outlier pruning
│   │   ├── batch-localization.ts
│   │   ├── csv-batch-processor.ts
│   │   ├── log-parser.ts       # KrakenSDR 377-field CSV stream parser
│   │   ├── database.ts         # SQLite WAL persistence coordinator
│   │   ├── db/                 # Modular DAOs (logs, stations, self_loc, alerts, users, etc.)
│   │   ├── services/           # SignalQualityService
│   │   ├── terminal/           # SSH TerminalManager
│   │   └── workers/            # Worker pool for heavy triangulation tasks
│   ├── cleanup_simulator.js    # Utility to purge simulator records from SQLite
│   └── package.json
├── frontend/
│   ├── src/
│   │   ├── App.tsx             # Main console, view modes, & WebSocket state
│   │   ├── components/         # Map, LogViewer, SelfLocalization, BatchAnalysis, Modals
│   │   ├── contexts/           # AuthContext (JWT)
│   │   └── utils/              # API helpers, polar plot, triangulation utilities
│   └── package.json
├── start-all.bat               # Windows one-click launcher (real data)
├── start-simulation.bat        # Windows launcher with built-in simulator
├── stop-servers.bat            # Windows server stopper
├── setup.sh                    # Linux/macOS setup helper
├── CONTRIBUTING.md
└── LICENSE
```

---

## Quick Start

### Prerequisites
* **Node.js 18+** and **npm**
* Networked **KrakenSDR** stations (or use the built-in simulation mode for testing)

### 1. Clone & Install

```bash
git clone https://github.com/manishm55/trinetra.git
cd trinetra

# Install backend dependencies
cd backend && npm install

# Install frontend dependencies
cd ../frontend && npm install
```

### 2. Run in Development

**Real Data Mode:**
```bash
# Terminal 1 — Backend (http://localhost:3001)
cd backend
npm run dev

# Terminal 2 — Frontend (http://localhost:5173)
cd frontend
npm run dev
```

**Simulation Mode (Built-in Synthetic Stations & Target):**
```bash
# Terminal 1 — Backend with simulator enabled
cd backend
npm run dev:simulation

# Terminal 2 — Frontend
cd frontend
npm run dev
```

**Windows Quick Launchers:**
* `start-real-data.bat` / `start-all.bat` — Starts backend and frontend.
* `start-simulation.bat` — Starts backend in simulation mode + frontend.
* `stop-servers.bat` — Stops running servers.

### 3. Production Build

```bash
cd backend && npm run build
cd ../frontend && npm run build
```

---

## Configuration

| Variable | Location | Description | Default |
| :--- | :--- | :--- | :--- |
| `PORT` | Backend | HTTP & WebSocket server port | `3001` |
| `JWT_SECRET` | Backend | Secret for signing JWT tokens (**required** when `NODE_ENV=production`) | Dev fallback |
| `USE_SIMULATION` | Backend | Enables built-in bearing simulator (`true` / `false`) | `false` |
| `VITE_API_BASE_URL` | Frontend | Optional explicit API base URL (auto-detects host if omitted) | Dynamic |
| `VITE_WS_URL` | Frontend | Optional explicit WebSocket URL | Dynamic |

> **Note:** Local SQLite databases (`*.db`, `*.db-wal`, `*.db-shm`) are created automatically on startup and are excluded from version control via `.gitignore`.

---

## KrakenSDR Log Format

Trinetra parses 377-field KrakenSDR CSV streams (`LogParser` & `CSVBatchProcessor`):

| Field Index | Field | Description |
| :--- | :--- | :--- |
| `0` | Timestamp | UNIX epoch (ms or seconds auto-normalized) |
| `1` | Max DOA Angle | Raw bearing (`0–359°`) |
| `2` | Confidence | Signal quality metric |
| `3` | RSSI Power | Signal strength (dB) |
| `4` | Frequency | Channel frequency (Hz) |
| `5` | Station Name | Receiver identifier |
| `6` | Antenna Type | `UCA`, `ULA`, or `Custom` |
| `7` | Callsign | Operator/node callsign |
| `8–9` | Latitude / Longitude | Receiver coordinates (decimal degrees) |
| `10–12` | GPS / Compass Heading | Heading values and active heading source |
| `13–16` | Latency / Status | Integration time, latency, and RX status flags |
| `17–376` | DOA Array | 360-degree (or 720-point downsampled) azimuth power spectrum |

---

## Contributing

Contributions and bug fixes via GitHub Pull Requests are welcome! Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a PR.

## License

Licensed under the [MIT License](LICENSE).
