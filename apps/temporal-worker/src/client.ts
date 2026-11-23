import { Connection, Client } from "@temporalio/client";
import { loadEnv } from "./config/env.js";

export async function createTemporalClient(): Promise<Client> {
  const env = loadEnv();
  const connection = await Connection.connect({
    address: env.TEMPORAL_ADDRESS,
  });

  return new Client({
    connection,
    namespace: env.TEMPORAL_NAMESPACE,
  });
}
