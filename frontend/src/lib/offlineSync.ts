import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from './api';
import { listPendingBills, removePendingBill, savePendingBill, type PendingOfflineBill } from './offlineDb';

export function useOnlineSync(onSynced?: (count: number) => void) {
  const [isOnline, setIsOnline] = useState<boolean>(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const [pendingBills, setPendingBills] = useState<PendingOfflineBill[]>([]);
  const [syncing, setSyncing] = useState(false);
  const syncingRef = useRef(false);

  const refreshQueue = useCallback(async () => {
    const items = await listPendingBills().catch(() => []);
    setPendingBills(items);
    return items;
  }, []);

  const syncNow = useCallback(async () => {
    if (syncingRef.current || !navigator.onLine) return { synced: 0, conflicts: 0 };
    syncingRef.current = true;
    setSyncing(true);
    let synced = 0;
    let conflicts = 0;

    try {
      const queue = await listPendingBills();
      for (const bill of queue) {
        try {
          await savePendingBill({ ...bill, syncStatus: 'SYNCING' });
          await api.post('/pos/checkout', bill.payload);
          await removePendingBill(bill.idempotencyKey);
          synced++;
        } catch (err) {
          if (err instanceof ApiError && (err.status === 409 || err.status === 400 || err.status === 402)) {
            await savePendingBill({
              ...bill,
              syncStatus: 'CONFLICT',
              errorMessage: err.message,
            });
            conflicts++;
          } else {
            await savePendingBill({
              ...bill,
              syncStatus: 'FAILED',
              errorMessage: err instanceof Error ? err.message : 'Network error during sync.',
            });
            break; // stop if network dropped again
          }
        }
      }
      await refreshQueue();
      if (synced > 0) onSynced?.(synced);
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
    return { synced, conflicts };
  }, [refreshQueue, onSynced]);

  useEffect(() => {
    refreshQueue();
    const handleOnline = () => {
      setIsOnline(true);
      syncNow();
    };
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [refreshQueue, syncNow]);

  return {
    isOnline,
    pendingBills,
    pendingCount: pendingBills.length,
    syncing,
    refreshQueue,
    syncNow,
  };
}
