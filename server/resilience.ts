/**
 * Integration point for MGM-257 (automatic retry inside the provider call).
 *
 * MGM-257 owns the definition of a transient provider error and the three fast
 * retries. MGM-273 must not grow a second classification, so until that card
 * lands this stays conservative: nothing is considered transient and the
 * rest/retry loop never engages in production.
 *
 * When MGM-257 lands, re-export its classifier here. The rest mechanism already
 * consumes it through `OrchestratorOptions.isTransientError`.
 */
export type TransientErrorClassifier = (error: string) => boolean

export const isTransientTurnError: TransientErrorClassifier = () => false
