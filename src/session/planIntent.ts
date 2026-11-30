/**
 * One-shot handoffs from other tabs into PLAN. The tab screens stay
 * mounted and keep their own state, so a button in NOW that means
 * "open the create wizard" cannot call into PlanScreen directly.
 * Instead it records an intent here and switches tabs; PlanScreen
 * consumes the intent when it becomes the active tab.
 */
export type PlanIntent =
  | { kind: 'create' }
  | { kind: 'useRoute'; routeId: string };

let pending: PlanIntent | null = null;

export function requestPlanIntent(intent: PlanIntent): void {
  pending = intent;
}

export function consumePlanIntent(): PlanIntent | null {
  const intent = pending;
  pending = null;
  return intent;
}
