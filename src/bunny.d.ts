// The Bunny runtime's global. @bunny.net/edgescript-sdk ships no types for it.
// Only what this script uses is declared. Source: https://bunny.net/docs/scripting/runtime
declare const Bunny:
  | {
      v1: {
        /** Keeps the copy alive until the promise settles. */
        waitUntil(promise: Promise<unknown>): void;
      };
    }
  | undefined;
