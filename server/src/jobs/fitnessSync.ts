import cron from "node-cron";
import { config } from "../config";
import { logger } from "../logger";
import { syncAllFitnessConnections } from "../services/fitness/syncService";

export function scheduleFitnessSyncJobs(): void {
  const ok = cron.validate(config.fitnessSyncCron);
  if (!ok) {
    logger.warn({ cron: config.fitnessSyncCron }, "Invalid FITNESS_SYNC_CRON, fitness sync disabled");
    return;
  }
  cron.schedule(
    config.fitnessSyncCron,
    () => {
      syncAllFitnessConnections().catch((err) => logger.error({ err }, "Fitness sync job failed"));
    },
    { timezone: config.fitnessSyncTz }
  );
  logger.info({ cron: config.fitnessSyncCron, tz: config.fitnessSyncTz }, "Fitness sync scheduled");
}
