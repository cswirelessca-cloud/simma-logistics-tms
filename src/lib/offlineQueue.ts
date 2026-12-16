export type OfflineAction =
  | {
      kind: 'load_status';
      payload: { loadId: string; nextStatus: string };
    }
  | {
      kind: 'gps_position';
      payload: Record<string, unknown>;
    }
  | {
      kind: 'trip_expense';
      payload: Record<string, unknown>;
    };

const STORAGE_KEY = 'simma-tms-offline-actions';

export function queueOfflineAction(action: OfflineAction) {
  const actions = getOfflineActions();
  actions.push(action);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(actions));
}

export function getOfflineActions(): OfflineAction[] {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]') as OfflineAction[];
  } catch {
    return [];
  }
}

export function clearOfflineActions() {
  localStorage.removeItem(STORAGE_KEY);
}
