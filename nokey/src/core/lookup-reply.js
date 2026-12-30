// Optional deterministic presentation after the model chooses to reply, never before a site action.
import { Lookup } from "../grounding/lookup.js";

export function lookupReply(options, lookups) {
  if (options.lookupReplies !== "records" || lookups.length !== 1) return null;
  const result = lookups[0];
  if (!result.ok || result.rows.length === 0) return null;
  return Lookup.rowsReply(result) || null;
}
