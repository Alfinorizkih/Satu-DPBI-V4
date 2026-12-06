import { getDb, resetDbConnection } from '../server/db';
import { runEmailSchedulerTick } from '../server/email';

async function main(): Promise<void> {
  const workerId = `cpanel-cron-${process.pid}`;
  const db = getDb();
  try {
    const summary = await runEmailSchedulerTick(db, { workerId });
    console.log(
      JSON.stringify({
        ok: true,
        workerId,
        timezone: 'Asia/Jakarta',
        ...summary,
      })
    );
  } finally {
    resetDbConnection();
  }
}

main().catch((err) => {
  console.error(
    JSON.stringify({
      ok: false,
      error: err instanceof Error ? err.message : 'Cron email worker gagal dijalankan.',
    })
  );
  process.exit(1);
});
