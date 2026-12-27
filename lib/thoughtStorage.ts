import AsyncStorage from "@react-native-async-storage/async-storage";

export const THOUGHT_REACTIONS = [
  "🔥",
  "💡",
  "❤️",
  "👏",
  "🤯",
  "✨",
  "🤔",
] as const;
export type ThoughtReaction = (typeof THOUGHT_REACTIONS)[number];

export const PERSIST_THOUGHT_REACTION = true;

const ACTIVE_REACTION_KEY = "@active_thought_reaction_v1";
const VALID_REACTIONS = new Set<string>(THOUGHT_REACTIONS);

interface StoredThoughtReaction {
  thoughtKey: string;
  emoji: string;
  updatedAt: number;
}

// Single O(1) RAM slot: 0ms reads, zero disk hammering, zero flicker
let memoryEntry: StoredThoughtReaction | null | undefined = undefined;
let hydratePromise: Promise<StoredThoughtReaction | null> | null = null;

/**
 * Builds a stable key representing the current thought.
 * Changes whenever the thought _id, updatedAt, or text changes,
 * so a new thought automatically wipes out the previous reaction.
 */
export function buildThoughtKey(thought: any): string {
  if (!thought) return "";
  if (typeof thought === "string") {
    return thought.trim().slice(0, 120);
  }
  const id = String(thought._id || thought.id || "").trim();
  const text = String(thought.text || thought.quote || thought.content || "").trim();
  const updated = String(thought.updatedAt || thought.date || "").trim();
  if (!id && !text) return "";
  if (id && updated) return `${id}|${updated}`;
  if (id && text) return `${id}|${text.slice(0, 60)}`;
  return id || text.slice(0, 120);
}

/**
 * Synchronously reads the saved reaction if already hydrated in RAM.
 * Returns `undefined` when AsyncStorage hasn't loaded yet,
 * `null` when no reaction exists or the stored reaction is for a different thought.
 */
export function getCachedThoughtReaction(
  thoughtKey: string
): string | null | undefined {
  if (!PERSIST_THOUGHT_REACTION) return null;
  if (!thoughtKey) return null;
  if (memoryEntry === undefined) return undefined;
  if (!memoryEntry) return null;
  return memoryEntry.thoughtKey === thoughtKey ? memoryEntry.emoji : null;
}

/**
 * Hydrates the single stored reaction entry from AsyncStorage (deduplicated).
 * If a new `thoughtKey` is provided and differs from storage, automatically
 * wipes the old reaction from RAM and disk.
 */
export async function hydrateThoughtReaction(
  thoughtKey: string
): Promise<string | null> {
  if (!PERSIST_THOUGHT_REACTION || !thoughtKey) return null;

  if (memoryEntry === undefined) {
    if (!hydratePromise) {
      hydratePromise = AsyncStorage.getItem(ACTIVE_REACTION_KEY)
        .then((raw) => {
          if (!raw) {
            memoryEntry = null;
            return null;
          }
          try {
            const parsed = JSON.parse(raw) as Partial<StoredThoughtReaction>;
            if (
              parsed &&
              typeof parsed.thoughtKey === "string" &&
              typeof parsed.emoji === "string" &&
              VALID_REACTIONS.has(parsed.emoji)
            ) {
              memoryEntry = {
                thoughtKey: parsed.thoughtKey,
                emoji: parsed.emoji,
                updatedAt: Number(parsed.updatedAt) || Date.now(),
              };
              return memoryEntry;
            }
          } catch {}
          memoryEntry = null;
          return null;
        })
        .catch(() => {
          memoryEntry = null;
          return null;
        })
        .finally(() => {
          hydratePromise = null;
        });
    }
    await hydratePromise;
  }

  if (!memoryEntry) return null;

  // New thought arrived -> automatically wipe out the old reaction
  if (memoryEntry.thoughtKey !== thoughtKey) {
    memoryEntry = null;
    AsyncStorage.removeItem(ACTIVE_REACTION_KEY).catch(() => {});
    return null;
  }

  return memoryEntry.emoji;
}

/**
 * Saves or updates the user's reaction for the current thought.
 * Updates RAM synchronously (0ms UI, no flicker) and writes a single compact
 * key to AsyncStorage. Users can change their reaction freely anytime.
 */
export function saveThoughtReaction(
  thoughtKey: string,
  emoji: string
): string {
  if (!PERSIST_THOUGHT_REACTION || !thoughtKey || !emoji) return emoji;
  if (!VALID_REACTIONS.has(emoji)) return emoji;

  // Skip redundant disk write if already identical
  if (
    memoryEntry &&
    memoryEntry.thoughtKey === thoughtKey &&
    memoryEntry.emoji === emoji
  ) {
    return emoji;
  }

  const entry: StoredThoughtReaction = {
    thoughtKey,
    emoji,
    updatedAt: Date.now(),
  };
  memoryEntry = entry;

  AsyncStorage.setItem(ACTIVE_REACTION_KEY, JSON.stringify(entry)).catch(() => {
    // RAM stays consistent even if disk write fails
  });

  return emoji;
}

// Backward-compatible alias (no longer locks out updates)
export const lockThoughtReaction = saveThoughtReaction;
