/**
 * API keys are encrypted with Electron's safeStorage, which only an Electron process can use.
 * Core asks for them through a resolver the running process installs: the window's main
 * process reads secrets.json itself; the plain-Node MCP child asks its Electron parent.
 */
type Resolver = (name: string) => Promise<string | undefined>;

let resolver: Resolver = async () => undefined;

export function setSecretResolver(fn: Resolver) {
  resolver = fn;
}

export function getSecret(name: string): Promise<string | undefined> {
  return resolver(name);
}
