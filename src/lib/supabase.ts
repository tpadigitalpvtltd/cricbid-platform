import { firestoreClient, isFirestoreConfigured } from './firestoreDb';

export const isSupabaseConfigured = isFirestoreConfigured();

export function isSupabaseHealthy(): boolean {
  return isFirestoreConfigured();
}

export function tripSupabaseCircuitBreaker(): void {
  // No-op for Google Cloud Firestore (always-on, never auto-pauses)
}

// Unified database client backed by Google Cloud Firestore (Free Spark Plan)
export const supabase = firestoreClient;

/**
 * Executes a Promise with a safe timeout (default 8000ms for serverless cold starts).
 * If the promise does not settle within the timeout, it resolves with fallbackVal or throws.
 */
export async function withTimeout<T>(
  promise: PromiseLike<T>,
  ms = 8000,
  fallbackVal?: T
): Promise<T> {
  const effectiveMs = Math.max(ms, 4000);
  let timer: NodeJS.Timeout;
  const timeoutPromise = new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      if (fallbackVal !== undefined) {
        resolve(fallbackVal);
      } else {
        reject(new Error(`Database operation timeout after ${effectiveMs}ms`));
      }
    }, effectiveMs);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } catch (err) {
    if (fallbackVal !== undefined) return fallbackVal;
    throw err;
  } finally {
    clearTimeout(timer!);
  }
}
