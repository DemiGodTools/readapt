import AsyncStorage from "@react-native-async-storage/async-storage";

export const THOUGHT_REACTIONS = ["🔥", "❤️", "💡", "👏"] as const;
export type ThoughtReaction = (typeof THOUGHT_REACTIONS)[number];

// Temporarily disabled for UI testing — set to true to enable permanent local locking
export const PERSIST_THOUGHT_REACTION = false;

const REACTION_KEY_PREFIX = "thought_reaction_";
const VALID_REACTIONS = new Set<string>(THOUGHT_REACTIONS);

// O(1) in-memory cache so repeated renders & tab switches never re-hit disk
const memoryCache = new Map<string, ThoughtReaction | null>();

export function getThoughtReactionKey(thoughtId: string): string {
  return `${REACTION_KEY_PREFIX}${thoughtId}`;
}

/**
 * Synchronously reads from the in-memory cache if already hydrated.
 * Returns undefined if not yet loaded from AsyncStorage.
 */
export function getCachedThoughtReaction(
  thoughtId: string
): ThoughtReaction | null | undefined {
  if (!PERSIST_THOUGHT_REACTION) return null;
  if (!thoughtId) return null;
  return memoryCache.get(thoughtId);
}

/**
 * Loads the persisted reaction for a thought from AsyncStorage and caches it in RAM.
 */
export async function hydrateThoughtReaction(
  thoughtId: string
): Promise<ThoughtReaction | null> {
  if (!PERSIST_THOUGHT_REACTION) return null;
  if (!thoughtId) return null;

  if (memoryCache.has(thoughtId)) {
    return memoryCache.get(thoughtId) ?? null;
  }

  try {
    const stored = await AsyncStorage.getItem(getThoughtReactionKey(thoughtId));
    if (stored && VALID_REACTIONS.has(stored)) {
      const reaction = stored as ThoughtReaction;
      memoryCache.set(thoughtId, reaction);
      return reaction;
    }
    memoryCache.set(thoughtId, null);
    return null;
  } catch {
    return null;
  }
}

/**
 * Locks a one-time reaction in RAM immediately and persists it to AsyncStorage.
 * Existing locked reactions are never overwritten.
 */
export function lockThoughtReaction(
  thoughtId: string,
  reaction: ThoughtReaction
): ThoughtReaction {
  if (!PERSIST_THOUGHT_REACTION) return reaction;
  if (!thoughtId) return reaction;

  const existing = memoryCache.get(thoughtId);
  if (existing) return existing;

  memoryCache.set(thoughtId, reaction);

  AsyncStorage.setItem(getThoughtReactionKey(thoughtId), reaction).catch(() => {
    // RAM cache stays consistent even if disk write fails
  });

  return reaction;
}
