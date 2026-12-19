import { Client, Connection, WorkflowNotFoundError } from "@temporalio/client";

export type TemporalExecutionState =
  | { readonly kind: "RUNNING" }
  | { readonly kind: "COMPLETED" }
  | {
      readonly kind: "FAILED";
      readonly errorCode: string;
      readonly errorMessage: string;
    }
  | { readonly kind: "NOT_FOUND" }
  | { readonly kind: "UNAVAILABLE" };

export interface TemporalWorkflowInspector {
  describeWorkflow(
    workflowId: string,
    workflowLabel?: string,
  ): Promise<TemporalExecutionState>;
  close(): Promise<void>;
}

function isNotFoundGrpcError(err: unknown): boolean {
  if (err instanceof WorkflowNotFoundError) {
    return true;
  }
  if (typeof err !== "object" || err === null) {
    return false;
  }
  const code = "code" in err ? err.code : undefined;
  if (code === 5) {
    return true;
  }
  const name = "name" in err && typeof err.name === "string" ? err.name : "";
  const message =
    "message" in err && typeof err.message === "string" ? err.message : "";
  return (
    name === "WorkflowNotFoundError" ||
    message.toLowerCase().includes("workflow not found") ||
    message.toLowerCase().includes("workflow execution not found")
  );
}

/**
 * Creates a lazily connected Temporal workflow execution inspector for
 * reconciling durable `order_sync_runs` records against actual Temporal state.
 */
export function createTemporalWorkflowInspector(options: {
  readonly address: string;
  readonly namespace: string;
}): TemporalWorkflowInspector {
  let connectionPromise: Promise<Connection> | null = null;
  let client: Client | null = null;

  const getClient = async (): Promise<Client> => {
    if (client) {
      return client;
    }
    if (!connectionPromise) {
      connectionPromise = Connection.connect({
        address: options.address,
      }).catch((err: unknown) => {
        connectionPromise = null;
        throw err;
      });
    }
    const connection = await connectionPromise;
    client = new Client({
      connection,
      namespace: options.namespace,
    });
    return client;
  };

  return {
    async describeWorkflow(
      workflowId: string,
      workflowLabel = "Order synchronization workflow",
    ): Promise<TemporalExecutionState> {
      try {
        const temporalClient = await getClient();
        const description = await temporalClient.workflow
          .getHandle(workflowId)
          .describe();
        const statusName = description.status.name;

        switch (statusName) {
          case "RUNNING":
          case "CONTINUED_AS_NEW":
            return { kind: "RUNNING" };
          case "COMPLETED":
            return { kind: "COMPLETED" };
          case "FAILED":
            return {
              kind: "FAILED",
              errorCode: "WORKFLOW_FAILED",
              errorMessage: `${workflowLabel} failed.`,
            };
          case "TERMINATED":
            return {
              kind: "FAILED",
              errorCode: "WORKFLOW_TERMINATED",
              errorMessage: `${workflowLabel} was terminated unexpectedly.`,
            };
          case "TIMED_OUT":
            return {
              kind: "FAILED",
              errorCode: "WORKFLOW_TIMED_OUT",
              errorMessage: `${workflowLabel} timed out.`,
            };
          case "CANCELLED":
            return {
              kind: "FAILED",
              errorCode: "WORKFLOW_CANCELLED",
              errorMessage: `${workflowLabel} was cancelled.`,
            };
          default:
            return { kind: "UNAVAILABLE" };
        }
      } catch (err: unknown) {
        if (isNotFoundGrpcError(err)) {
          return { kind: "NOT_FOUND" };
        }
        return { kind: "UNAVAILABLE" };
      }
    },

    async close(): Promise<void> {
      client = null;
      if (connectionPromise) {
        const pending = connectionPromise;
        connectionPromise = null;
        const conn = await pending.catch(() => null);
        if (conn) {
          await conn.close().catch(() => undefined);
        }
      }
    },
  };
}
