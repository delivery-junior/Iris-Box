import { Logger } from "@delivery-junior/node-iris";
import App from "./app";

const logger = new Logger("Main");

async function main() {
  const app = new App();
  const shutdown = (signal: NodeJS.Signals) => {
    logger.info(`Received ${signal}, shutting down...`);
    app
      .stop()
      .then(() => process.exit(0))
      .catch((error) => {
        logger.error("Failed to stop cleanly", error);
        process.exit(1);
      });
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  // 봇 시작
  await app.start();
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`Failed to start:`, error);
    process.exit(1);
  });
}
