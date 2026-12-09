import path from "node:path";
import { config } from "./config";

/** Where local-mode media and the mail outbox live. Never used when STORAGE=s3 and MAIL_MODE!=outbox. */
export function dataDir(...parts: string[]): string {
  const base = config.DATA_DIR || (process.env.VERCEL === "1" ? path.join("/tmp", "open-lms-data") : path.join(process.cwd(), "data"));
  return path.join(base, ...parts);
}
