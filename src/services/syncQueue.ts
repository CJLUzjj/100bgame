import { GameClient, GameClientError } from '../net/gameClient';

export interface RevSyncQueue {
  getExpectedRev: () => number;
  setExpectedRev: (rev: number) => void;
  bumpExpectedRev: (rev: number) => void;
  enqueue: <T>(fn: () => Promise<T>) => Promise<T>;
  runAuthorityCall: <T extends { rev: number }>(
    call: (baseRev: number) => Promise<T>,
  ) => Promise<T>;
}

export function createRevSyncQueue(client: GameClient): RevSyncQueue {
  let expectedRev = 0;
  let revQueue: Promise<unknown> = Promise.resolve();

  function enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = revQueue.then(fn, fn);
    revQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  function bumpExpectedRev(rev: number): void {
    expectedRev = Math.max(expectedRev, rev);
  }

  function runAuthorityCall<T extends { rev: number }>(
    call: (baseRev: number) => Promise<T>,
  ): Promise<T> {
    return enqueue(async () => {
      try {
        const res = await call(expectedRev);
        bumpExpectedRev(res.rev);
        return res;
      } catch (err) {
        if (err instanceof GameClientError && err.code === 'VERSION_CONFLICT') {
          const p = await client.pullAuthoritySave();
          expectedRev = p.rev;
          const retried = await call(expectedRev);
          bumpExpectedRev(retried.rev);
          return retried;
        }
        throw err;
      }
    });
  }

  return {
    getExpectedRev: () => expectedRev,
    setExpectedRev: (rev) => {
      expectedRev = rev;
    },
    bumpExpectedRev,
    enqueue,
    runAuthorityCall,
  };
}
