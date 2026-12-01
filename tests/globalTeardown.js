import { generatePdfReport } from '../scripts/generate-pdf-report.mjs';

/**
 * Runs ONCE after the whole test run finishes. Builds the single PDF report
 * (report/automation-report.pdf) listing every test case with its screenshot
 * and pass/fail status.
 */
export default async function globalTeardown() {
  await generatePdfReport();
}
