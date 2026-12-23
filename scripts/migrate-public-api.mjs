import { readFile } from "node:fs/promises";
import { Client } from "pg";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL must be set before applying the public API migration.");
  process.exit(1);
}

const migrationUrl = new URL("../database/migrations/20261215_public_api.sql", import.meta.url);
const migration = await readFile(migrationUrl, "utf8");
const client = new Client({ connectionString });

try {
  await client.connect();
  await client.query("BEGIN");
  await client.query(migration);
  await client.query("COMMIT");
  console.info("Dispezo public API migration completed.");
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  console.error("Dispezo public API migration failed:", error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
