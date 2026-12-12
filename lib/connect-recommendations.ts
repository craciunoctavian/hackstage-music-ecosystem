import "server-only"
import type { ConnectCandidate } from "./connect"

/** DNA integration contract (server only):
 * - accountId is the verified caller's UUID, not a client-selected account.
 * - Return ordered public Connect listing IDs with evidence-based, plain-text reasons.
 * - No scores, percentages, private project text, URLs, or unapproved media.
 * - Use a trusted in-process provider, never a client/env-selected URL.
 * The route intersects these candidates with the caller-authorized, visible directory;
 * searchConnect re-applies current facets, saves, dismissals, blocks and beat clearance.
 * No live DNA provider is configured; an empty list means ordinary factual discovery.
 */
export async function getDnaCandidates(accountId: string): Promise<ConnectCandidate[]> {
  void accountId
  return []
}
