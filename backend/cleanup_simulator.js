/**
 * ============================================================
 *  TRINETRA — Simulator Data Cleanup Script
 * ============================================================
 *  Removes all localization logs and measurements linked to
 *  simulator stations 3826, 3827, 3828 from the SQLite database.
 *
 *  Usage:
 *    node cleanup_simulator.js              (uses default 'kraken.db')
 *    node cleanup_simulator.js path/to/db   (custom db path)
 *    set DB_PATH=path/to/db && node cleanup_simulator.js
 *
 *  What it deletes:
 *    1. localization_logs where participating_stations contains 3826/3827/3828
 *    2. measurements where station_id IN (3826, 3827, 3828)
 *    3. Orphaned localization_measurements rows (cascade cleanup)
 *    4. alert_events referencing deleted localization_logs
 *    5. station_health_logs for these station IDs
 *    6. self_loc_sessions, self_loc_measurements, and self_loc_logs for these station IDs
 * ============================================================
 */

const sqlite3 = require('sqlite3').verbose();
const path = require('path');

// --- Configuration ---
const SIMULATOR_STATION_IDS = [3826, 3827, 3828];
const DB_PATH = process.argv[2] || process.env.DB_PATH || path.join(__dirname, 'kraken.db');

// --- Helpers ---
function run(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve(this); // `this.changes` has row count
    });
  });
}

function get(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
}

function all(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows || []);
    });
  });
}

// --- Main ---
async function main() {
  console.log('='.repeat(60));
  console.log('  TRINETRA — Simulator Data Cleanup');
  console.log('='.repeat(60));
  console.log(`  Database : ${DB_PATH}`);
  console.log(`  Stations : ${SIMULATOR_STATION_IDS.join(', ')}`);
  console.log('='.repeat(60));

  const db = new sqlite3.Database(DB_PATH, sqlite3.OPEN_READWRITE, (err) => {
    if (err) {
      console.error(`\n❌ Cannot open database: ${err.message}`);
      console.error(`   Make sure the file exists at: ${DB_PATH}`);
      process.exit(1);
    }
  });

  try {
    // Enable foreign keys and WAL
    await run(db, 'PRAGMA foreign_keys = ON');
    await run(db, 'PRAGMA journal_mode = WAL');

    // --- Pre-cleanup counts ---
    const beforeLogs = await get(db, 'SELECT COUNT(*) as cnt FROM localization_logs');
    const beforeMeasurements = await get(db, 'SELECT COUNT(*) as cnt FROM measurements');
    console.log(`\n📊 Before cleanup:`);
    console.log(`   Total localization_logs   : ${beforeLogs.cnt}`);
    console.log(`   Total measurements        : ${beforeMeasurements.cnt}`);

    // --- Step 1: Find localization_logs with simulator stations ---
    // participating_stations is stored as a JSON string like "[3826,3827]" or "3826,3827"
    const stationPatterns = SIMULATOR_STATION_IDS.map(id => `participating_stations LIKE '%${id}%'`).join(' OR ');
    const affectedLogs = await all(db,
      `SELECT id FROM localization_logs WHERE ${stationPatterns}`
    );
    const logIds = affectedLogs.map(r => r.id);
    console.log(`\n🔍 Found ${logIds.length} localization_logs referencing simulator stations`);

    // --- Step 2: Delete in correct order (foreign key safe) ---
    await run(db, 'BEGIN TRANSACTION');

    const chunkArray = (arr, size) => {
      const chunks = [];
      for (let i = 0; i < arr.length; i += size) {
        chunks.push(arr.slice(i, i + size));
      }
      return chunks;
    };

    if (logIds.length > 0) {
      const logChunks = chunkArray(logIds, 900);
      let totalAlerts = 0;
      let totalJunctions = 0;
      let totalLogs = 0;

      for (const chunk of logChunks) {
        const placeholders = chunk.map(() => '?').join(',');
        
        // 2a. Delete alert_events referencing these logs
        const alertResult = await run(db,
          `DELETE FROM alert_events WHERE localization_log_id IN (${placeholders})`,
          chunk
        );
        totalAlerts += alertResult.changes;

        // 2b. Delete localization_measurements junction rows
        const junctionResult = await run(db,
          `DELETE FROM localization_measurements WHERE localization_id IN (${placeholders})`,
          chunk
        );
        totalJunctions += junctionResult.changes;

        // 2c. Delete the localization_logs themselves
        const logsResult = await run(db,
          `DELETE FROM localization_logs WHERE id IN (${placeholders})`,
          chunk
        );
        totalLogs += logsResult.changes;
      }
      
      console.log(`   🗑️  Deleted ${totalAlerts} alert_events`);
      console.log(`   🗑️  Deleted ${totalJunctions} localization_measurements`);
      console.log(`   🗑️  Deleted ${totalLogs} localization_logs`);
    }

    // 2d. Delete measurements from simulator stations
    const placeholdersStn = SIMULATOR_STATION_IDS.map(() => '?').join(',');
    const measResult = await run(db,
      `DELETE FROM measurements WHERE station_id IN (${placeholdersStn})`,
      SIMULATOR_STATION_IDS
    );
    console.log(`   🗑️  Deleted ${measResult.changes} measurements from simulator stations`);

    // 2e. Clean up orphaned localization_measurements (measurements that no longer exist)
    const orphanResult = await run(db,
      `DELETE FROM localization_measurements WHERE measurement_id NOT IN (SELECT id FROM measurements)`
    );
    console.log(`   🗑️  Deleted ${orphanResult.changes} orphaned localization_measurements`);

    // 2f. Delete station_health_logs for simulator stations
    const healthResult = await run(db,
      `DELETE FROM station_health_logs WHERE station_id IN (${placeholdersStn})`,
      SIMULATOR_STATION_IDS
    );
    console.log(`   🗑️  Deleted ${healthResult.changes} station_health_logs`);

    // 2g. Delete self-localization data
    // We count first to show accurate numbers since it cascades
    const slocSessions = await all(db, `SELECT id FROM self_loc_sessions WHERE station_id IN (${placeholdersStn})`, SIMULATOR_STATION_IDS);
    const sessionIds = slocSessions.map(s => s.id);

    if (sessionIds.length > 0) {
      const placeholdersSess = sessionIds.map(() => '?').join(',');
      
      const slocMeasCount = await get(db, `SELECT COUNT(*) as cnt FROM self_loc_measurements WHERE session_id IN (${placeholdersSess})`, sessionIds);
      const slocLogCount = await get(db, `SELECT COUNT(*) as cnt FROM self_loc_logs WHERE session_id IN (${placeholdersSess})`, sessionIds);

      const slocSessResult = await run(db, `DELETE FROM self_loc_sessions WHERE id IN (${placeholdersSess})`, sessionIds);
      
      console.log(`   🗑️  Deleted ${slocSessResult.changes} self_localization sessions`);
      console.log(`   🗑️  Deleted ${slocMeasCount.cnt} self_localization measurements`);
      console.log(`   🗑️  Deleted ${slocLogCount.cnt} self_localization logs`);
    } else {
      console.log(`   🗑️  Deleted 0 self_localization sessions`);
    }

    await run(db, 'COMMIT');

    // --- Database Optimization ---
    console.log(`\n🧹 Optimizing database (VACUUM)...`);
    const startTime = Date.now();
    await run(db, 'VACUUM');
    const endTime = Date.now();
    console.log(`   ✨ Optimization complete in ${((endTime - startTime) / 1000).toFixed(2)}s`);

    // --- Post-cleanup counts ---
    const afterLogs = await get(db, 'SELECT COUNT(*) as cnt FROM localization_logs');
    const afterMeasurements = await get(db, 'SELECT COUNT(*) as cnt FROM measurements');
    console.log(`\n📊 After cleanup:`);
    console.log(`   Total localization_logs   : ${afterLogs.cnt}`);
    console.log(`   Total measurements        : ${afterMeasurements.cnt}`);

    // Summary
    console.log(`\n✅ Cleanup complete!`);
    console.log(`   Removed ${beforeLogs.cnt - afterLogs.cnt} logs and ${beforeMeasurements.cnt - afterMeasurements.cnt} measurements`);
    console.log('='.repeat(60));

  } catch (err) {
    console.error(`\n❌ Error: ${err.message}`);
    try { await run(db, 'ROLLBACK'); } catch (_) {}
    process.exit(1);
  } finally {
    db.close();
  }
}

main();
