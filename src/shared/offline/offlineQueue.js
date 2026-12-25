import { storage } from '../storage/index.js';

export class OfflineQueueManager {
  constructor(storageKey, options = {}) {
    this.storageKey = storageKey;
    this.dlqKey = `${storageKey}:dlq`;
    this.maxRetries = Math.max(1, Number(options.maxRetries || 5));
    this.baseDelayMs = Math.max(250, Number(options.baseDelayMs || 2000));
  }

  async getQueue() {
    const queue = await storage.getItem(this.storageKey, []);
    return Array.isArray(queue) ? queue : [];
  }

  async getDeadLetterQueue() {
    const dlq = await storage.getItem(this.dlqKey, []);
    return Array.isArray(dlq) ? dlq : [];
  }

  async enqueue(action) {
    const current = await this.getQueue();
    const updated = [
      ...current,
      {
        ...action,
        retryCount: Number(action?.retryCount || 0),
        nextAttemptAt: Number(action?.nextAttemptAt || 0),
        status: action?.status || 'pending',
        timestamp: Date.now(),
      },
    ];
    await storage.setItem(this.storageKey, updated);
    return updated;
  }

  async saveQueue(queue) {
    await storage.setItem(this.storageKey, queue);
  }

  async clearQueue() {
    await storage.removeItem(this.storageKey);
  }

  async moveToDeadLetter(item, errorMessage) {
    const dlq = await this.getDeadLetterQueue();
    const deadItem = {
      ...item,
      status: 'dead_letter',
      lastError: errorMessage || item?.lastError || 'Max retries exceeded',
      deadLetteredAt: Date.now(),
    };
    await storage.setItem(this.dlqKey, [...dlq, deadItem]);
  }

  async retryDeadLetterItem(predicate) {
    const dlq = await this.getDeadLetterQueue();
    const nextDlq = [];
    const requeued = [];
    for (const item of dlq) {
      if (typeof predicate === 'function' ? predicate(item) : true) {
        requeued.push({
          ...item,
          status: 'pending',
          retryCount: 0,
          nextAttemptAt: 0,
        });
      } else {
        nextDlq.push(item);
      }
    }
    await storage.setItem(this.dlqKey, nextDlq);
    if (requeued.length > 0) {
      const current = await this.getQueue();
      await this.saveQueue([...current, ...requeued]);
    }
    return requeued.length;
  }

  async dismissDeadLetterItem(predicate) {
    const dlq = await this.getDeadLetterQueue();
    const nextDlq = typeof predicate === 'function' ? dlq.filter((item) => !predicate(item)) : [];
    await storage.setItem(this.dlqKey, nextDlq);
    return dlq.length - nextDlq.length;
  }

  async processQueue(executor) {
    const queue = await this.getQueue();
    if (queue.length === 0) return [];

    console.log(`[OfflineQueue] Processing ${queue.length} actions for ${this.storageKey}...`);
    const now = Date.now();
    const remaining = [];

    for (const item of queue) {
      if (Number(item.nextAttemptAt || 0) > now) {
        remaining.push(item);
        continue;
      }

      try {
        const success = await executor(item);
        if (!success) {
          const nextRetries = Number(item.retryCount || 0) + 1;
          if (nextRetries >= this.maxRetries) {
            await this.moveToDeadLetter(item, 'Executor returned false after max retries');
          } else {
            const backoffMs = Math.min(60_000, this.baseDelayMs * Math.pow(2, nextRetries - 1));
            remaining.push({
              ...item,
              status: 'failed',
              retryCount: nextRetries,
              nextAttemptAt: Date.now() + backoffMs,
            });
          }
        }
      } catch (e) {
        const errMsg = e?.message || 'Unknown sync failure';
        console.log('[OfflineQueue] Retry failed:', errMsg);
        const nextRetries = Number(item.retryCount || 0) + 1;
        if (nextRetries >= this.maxRetries) {
          await this.moveToDeadLetter(item, errMsg);
        } else {
          const backoffMs = Math.min(60_000, this.baseDelayMs * Math.pow(2, nextRetries - 1));
          remaining.push({
            ...item,
            status: 'failed',
            retryCount: nextRetries,
            lastError: errMsg,
            nextAttemptAt: Date.now() + backoffMs,
          });
        }
      }
    }

    await this.saveQueue(remaining);
    return remaining;
  }
}
