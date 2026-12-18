import { hasApiCredentials } from "./generate.js";

/**
 * Whether an AI feature can run now. Until the provider list lands (step 5) this is the old
 * check: Anthropic API credentials in the environment.
 */
export async function aiReady(): Promise<boolean> {
  return hasApiCredentials();
}
