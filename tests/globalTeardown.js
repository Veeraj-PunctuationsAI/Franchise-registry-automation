import { rmSync } from 'node:fs';
import { generatePdfReport } from '../scripts/generate-pdf-report.mjs';
import { RUN_LOCK } from './globalSetup.js';

/**
 * Runs ONCE after the whole test run finishes. Builds the single PDF report
 * (report/automation-report.pdf) listing every test case with its screenshot
 * and pass/fail status.
 */
export default async function globalTeardown() {
  try {
    await generatePdfReport();
  } finally {
    rmSync(RUN_LOCK, { force: true });
  }
}
