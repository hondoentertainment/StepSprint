// Sentry must start before Express is imported, so that it can instrument it.
import { initSentry } from "./sentry";
initSentry();

import app from "./app";
import { config } from "./config";
import { logger } from "./logger";
import { disconnectDatabase } from "./prisma";
import { scheduleFitnessSyncJobs } from "./jobs/fitnessSync";
import { initPush } from "./services/push";
import { startDailyReminderScheduler } from "./services/scheduler";
import { logProductionReadiness } from "./startupReadiness";

logProductionReadiness();
initPush();
startDailyReminderScheduler();
scheduleFitnessSyncJobs();

const server = app.listen(config.port, () => {
  logger.info({ port: config.port }, "StepSprint server listening");
});

function shutdown(signal: string): void {
  logger.info({ signal }, "Shutting down");
  server.close(() => {
    disconnectDatabase()
      .catch((err: unknown) => logger.error({ err }, "Database disconnect failed"))
      .finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.once("SIGTERM", () => shutdown("SIGTERM"));
process.once("SIGINT", () => shutdown("SIGINT"));
