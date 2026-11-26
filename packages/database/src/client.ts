import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema/index";

export function createDb(connectionString: string) {
  const client = postgres(connectionString, {
    max: 20,
    idle_timeout: 30,
    connect_timeout: 10,
  });
  const db = drizzle(client, { schema });
  return Object.assign(db, {
    close: async (timeoutSeconds = 5): Promise<void> => {
      await client.end({ timeout: timeoutSeconds });
    },
  });
}

export type DbClient = ReturnType<typeof createDb>;
export { schema };
