import { getDb, resetDbConnection } from '../server/db';
import { runCentralSchedulerTick } from '../server/scheduler';

async function main() {
  const db = getDb();
  try {
    const summary = await runCentralSchedulerTick(db, { triggerSource: 'cli-cron' });
    console.log(
      `[SATU DPBI CRON] ${summary.wibTime} | checked=${summary.checkedCount} ok=${summary.executedCount} fail=${summary.failedCount}`
    );
    if (summary.failedCount > 0) {
      process.exitCode = 1;
    }
  } finally {
    resetDbConnection();
  }
}

main().catch((err) => {
  console.error('[SATU DPBI CRON ERROR]', err);
  process.exit(1);
});
