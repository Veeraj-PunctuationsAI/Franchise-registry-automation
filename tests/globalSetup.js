import { rmSync, mkdirSync } from 'node:fs';

/**
 * Runs ONCE before the whole test run starts. Wipes the `screenshots/` folder and
 * the `report-data/` manifest so every run starts clean and never mixes in stale
 * screenshots or case results from a prior run.
 */
export default function globalSetup() {
  for (const dir of ['screenshots', 'report-data', 'report-data-api']) {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
  }
  console.log('[globalSetup] cleared screenshots/, report-data/ and report-data-api/ for a fresh run');
}
