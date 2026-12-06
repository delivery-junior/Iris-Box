import { Bot, Logger, type LogLevel } from "@delivery-junior/node-iris";
import { studio } from "@iris-box/studio-runtime";
import "dotenv/config";
import { studioControllers } from "./studio/generated";

const appName = "{{BOT_NAME}}";

// Controller configuration
const controllers = [...studioControllers /* , 손으로 쓴 컨트롤러 */];

class App {
  private bot: Bot;
  private logger: Logger;

  constructor() {
    if (!process.env.IRIS_URL) {
      throw new Error("Need IRIS_URL environment variable");
    }
    this.logger = new Logger("Bootstrap");
    // Iris-EX 는 토큰이 필요하다
    this.bot = new Bot(appName, process.env.IRIS_URL, {
      token: process.env.IRIS_TOKEN || undefined,
      tlsFingerprint: process.env.IRIS_TLS_FINGERPRINT || undefined,
      saveChatLogs: process.env.SAVE_CHAT_LOGS === "true",
      autoRegisterControllers: false, // Disable auto-registration
      logLevel: (process.env.LOG_LEVEL as LogLevel) || "debug",
      // httpMode: true, //If you want to use webhook mode, uncomment these lines
      // webhookPort: 3000,
      // webhookPath: "/webhook/message",
    });

    // Register controllers manually
    this.bot.registerControllers(controllers);
  }

  public async start() {
    try {
      if (!process.env.IRIS_URL) {
        throw new Error("Need IRIS_URL environment variable");
      }
      this.logger.info(`${this.bot.name} is starting...`);
      await studio.start({ bot: this.bot });
      await this.bot.run();
    } catch (error) {
      this.logger.error(`${this.bot.name} failed to start:`, error);
      process.exit(1);
    }
  }

  public async stop() {
    try {
      this.bot.stop();
    } catch (error) {
      this.logger.error(`${this.bot.name} failed to stop:`, error);
    }
  }
}

export default App;
