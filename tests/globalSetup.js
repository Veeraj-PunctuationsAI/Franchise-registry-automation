import { rmSync, mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

export const RUN_LOCK = 'report/.run-lock';
export const REPORT_VERSION_FILE = 'report-data/report-version.txt';

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Runs ONCE before the whole test run starts. Wipes the `screenshots/` folder and
 * the `report-data/` manifest so every run starts clean and never mixes in stale
 * screenshots or case results from a prior run.
 *
 * Two runs at once would write into the same folders and produce one mixed
 * report, so a second run stops here while the first is still going.
 */
export default function globalSetup() {
  mkdirSync('report', { recursive: true });
  if (existsSync(RUN_LOCK)) {
    const pid = Number(readFileSync(RUN_LOCK, 'utf-8'));
    if (pid && pid !== process.pid && isAlive(pid)) {
      throw new Error(
        `Another test run (process ${pid}) is still in progress. Wait for it to finish, or stop it, before starting a new run.`
      );
    }
  }
  writeFileSync(RUN_LOCK, String(process.pid));

  for (const dir of ['screenshots', 'report-data', 'report-data-api']) {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
  }
  // Kept with the run so `npm run report:pdf` later prints the same version on the cover.
  writeFileSync(REPORT_VERSION_FILE, (process.env.REPORT_VERSION || '1.0').trim());
  console.log('[globalSetup] cleared screenshots/, report-data/ and report-data-api/ for a fresh run');
}
