/**
 * Desktop-only API routes (providers, searches, MCP connections, data folder). Each returns a
 * Response when it handles the request, or null to let router.ts carry on.
 */
export async function extraRoutes(_req: Request, _url: URL, _parts: string[]): Promise<Response | null> {
  return null;
}
