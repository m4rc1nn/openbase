import { proxyActivities } from "@temporalio/workflow";
import type * as activities from "../activities/index.js";

const { exampleEchoActivity } = proxyActivities<typeof activities>({
  startToCloseTimeout: "10 seconds",
  retry: {
    initialInterval: "1 second",
    maximumInterval: "10 seconds",
    maximumAttempts: 3,
    backoffCoefficient: 2,
  },
});

export interface EchoWorkflowInput {
  message: string;
}

export interface EchoWorkflowResult {
  echo: string;
  processedAt: string;
}

export async function exampleEchoWorkflow(
  input: EchoWorkflowInput,
): Promise<EchoWorkflowResult> {
  const echo = await exampleEchoActivity(input.message);
  return {
    echo,
    processedAt: new Date().toISOString(),
  };
}
