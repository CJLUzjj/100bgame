import assert from 'node:assert/strict';
import test from 'node:test';
import { sanitizeMailAttachments, MailStore } from '../server/mail/mailStore.js';
import type { MailClaimDoc, MailDoc, MongoDatabase } from '../server/db/mongo.js';
import type { Notifier } from '../server/infra/notifier.js';
import type { Player } from '../server/player/player.js';
import type { PlayerStore } from '../server/player/playerStore.js';

function createMemoryMailEnv() {
  const mailDocs: MailDoc[] = [];
  const claimDocs: MailClaimDoc[] = [];
  const notifications: Array<{ kind: 'user' | 'all'; uid?: number; type: string }> = [];

  const matchesFilter = (doc: Record<string, unknown>, filter: Record<string, unknown>): boolean => {
    for (const [k, v] of Object.entries(filter)) {
      if (k === '$and' && Array.isArray(v)) {
        if (!v.every((sub) => matchesFilter(doc, sub as Record<string, unknown>))) return false;
        continue;
      }
      if (k === '$or' && Array.isArray(v)) {
        if (!v.some((sub) => matchesFilter(doc, sub as Record<string, unknown>))) return false;
        continue;
      }
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        const op = v as Record<string, unknown>;
        const val = doc[k];
        if ('$gt' in op && !(typeof val === 'number' && val > (op.$gt as number))) return false;
        if ('$in' in op && Array.isArray(op.$in) && !op.$in.includes(val)) return false;
        if ('$exists' in op) {
          const exists = doc[k] !== undefined;
          if (exists !== Boolean(op.$exists)) return false;
        }
        continue;
      }
      if (doc[k] !== v) return false;
    }
    return true;
  };

  const makeCollection = <T extends Record<string, unknown>>(rows: T[], uniqueKeys?: string[]) => ({
    async insertOne(doc: T) {
      if (uniqueKeys) {
        for (const existing of rows) {
          if (uniqueKeys.every((k) => existing[k] === doc[k])) {
            const err = new Error('E11000 duplicate key error') as Error & { code: number };
            err.code = 11000;
            throw err;
          }
        }
      }
      rows.push({ ...doc });
    },
    async findOne(filter: Record<string, unknown>) {
      return rows.find((r) => matchesFilter(r, filter)) ?? null;
    },
    find(filter: Record<string, unknown>, options?: { sort?: Record<string, number>; limit?: number }) {
      let matched = rows.filter((r) => matchesFilter(r, filter));
      if (options?.sort) {
        const [[field, dir]] = Object.entries(options.sort);
        matched = [...matched].sort((a, b) => ((a[field] as number) - (b[field] as number)) * dir);
      }
      if (typeof options?.limit === 'number') {
        matched = matched.slice(0, options.limit);
      }
      return {
        sort(spec: Record<string, number>) {
          const [[field, dir]] = Object.entries(spec);
          matched = [...matched].sort((a, b) => ((a[field] as number) - (b[field] as number)) * dir);
          return this;
        },
        limit(n: number) {
          matched = matched.slice(0, n);
          return this;
        },
        async toArray() {
          return matched.map((r) => ({ ...r }));
        },
      };
    },
    async updateOne(
      filter: Record<string, unknown>,
      update: {
        $set?: Record<string, unknown>;
        $setOnInsert?: Record<string, unknown>;
        $min?: Record<string, number>;
      },
      opts?: { upsert?: boolean },
    ) {
      let row = rows.find((r) => matchesFilter(r, filter));
      if (!row && opts?.upsert) {
        row = { ...(update.$setOnInsert ?? {}), ...(update.$set ?? {}), ...(update.$min ?? {}) } as T;
        rows.push(row);
        return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
      }
      if (!row) return { matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };
      if (update.$set) Object.assign(row, update.$set);
      if (update.$min) {
        for (const [k, v] of Object.entries(update.$min)) {
          if (typeof row[k] !== 'number' || v < (row[k] as number)) {
            (row as Record<string, unknown>)[k] = v;
          }
        }
      }
      return { matchedCount: 1, modifiedCount: 1, upsertedCount: 0 };
    },
    async findOneAndUpdate(
      filter: Record<string, unknown>,
      update: {
        $set?: Record<string, unknown>;
        $setOnInsert?: Record<string, unknown>;
        $min?: Record<string, number>;
      },
      opts?: { upsert?: boolean; returnDocument?: 'before' | 'after' },
    ) {
      let row = rows.find((r) => matchesFilter(r, filter));
      if (!row) {
        if (!opts?.upsert) return null;
        const candidate = {
          ...(update.$setOnInsert ?? {}),
          ...(update.$set ?? {}),
          ...(update.$min ?? {}),
        } as T;
        if (uniqueKeys) {
          for (const existing of rows) {
            if (uniqueKeys.every((k) => existing[k] === candidate[k])) {
              const err = new Error('E11000 duplicate key error') as Error & { code: number };
              err.code = 11000;
              throw err;
            }
          }
        }
        rows.push(candidate);
        return opts.returnDocument === 'after' ? { ...candidate } : null;
      }
      const before = { ...row };
      if (update.$set) Object.assign(row, update.$set);
      if (update.$min) {
        for (const [k, v] of Object.entries(update.$min)) {
          if (typeof row[k] !== 'number' || v < (row[k] as number)) {
            (row as Record<string, unknown>)[k] = v;
          }
        }
      }
      return opts?.returnDocument === 'after' ? { ...row } : before;
    },
  });

  const db = {
    accounts: makeCollection([{ uid: 10001 }], ['uid']),
    players: makeCollection([{ uid: 10001 }], ['uid']),
    mails: makeCollection(mailDocs as unknown as Record<string, unknown>[], ['mailId']),
    mailClaims: makeCollection(claimDocs as unknown as Record<string, unknown>[], ['mailId', 'uid']),
  } as unknown as MongoDatabase;

  const mockPlayer = {
    uid: 10001,
    rev: 1,
    updatedAt: 1000,
    data: {
      packs: { 'base:1': 1 },
      chests: 0,
      currentPack: 'base:1',
    },
    mutateSave(fn: (save: Record<string, unknown>) => void): void {
      fn(this.data);
      this.rev += 1;
      this.updatedAt = Date.now();
    },
  } as unknown as Player;

  const players = {
    async findByUid(uid: number) {
      return uid === 10001 ? mockPlayer : null;
    },
    async flushPlayer() {},
  } as unknown as PlayerStore;

  const notifier: Notifier = {
    notifyUser(uid, type) {
      notifications.push({ kind: 'user', uid, type });
      return true;
    },
    broadcastAuthenticated(type) {
      notifications.push({ kind: 'all', type });
      return 1;
    },
  };

  return { store: new MailStore(db, players, notifier), mockPlayer, notifications };
}

test('sanitizeMailAttachments validates pack keys and chest counts', () => {
  const ok = sanitizeMailAttachments([
    { kind: 'pack', packKey: 'base:1', count: 2 },
    { kind: 'chest', count: 3 },
  ]);
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.items.length, 2);
    assert.equal(ok.items[0].kind, 'pack');
    assert.equal(ok.items[1].kind, 'chest');
  }

  const badPack = sanitizeMailAttachments([{ kind: 'pack', packKey: 'nonexistent:1', count: 1 }]);
  assert.equal(badPack.ok, false);

  const badCount = sanitizeMailAttachments([{ kind: 'chest', count: 0 }]);
  assert.equal(badCount.ok, false);
});

test('MailStore sends, lists, claims atomically, and deletes user & global mails', async () => {
  const { store, mockPlayer, notifications } = createMemoryMailEnv();

  const userRes = await store.sendMail({
    scope: 'user',
    targetUid: 10001,
    title: '补偿邮件',
    content: '请查收卡包',
    attachments: [{ kind: 'pack', packKey: 'gold:1', count: 2 }],
  });
  assert.equal(userRes.ok, true);

  const globalRes = await store.sendMail({
    scope: 'global',
    title: '全服福利',
    content: '全服发放宝箱',
    attachments: [{ kind: 'chest', count: 3 }],
  });
  assert.equal(globalRes.ok, true);
  assert.equal(notifications.length, 2);
  assert.equal(notifications[0].kind, 'user');
  assert.equal(notifications[1].kind, 'all');

  const listed = await store.listMails(10001);
  assert.equal(listed.mails.length, 2);
  assert.equal(listed.unreadCount, 2);

  if (!userRes.ok || !globalRes.ok) throw new Error('expected ok');

  // Claim single mail
  const claim1 = await store.claimMail(mockPlayer, userRes.mail.mailId);
  assert.equal(claim1.ok, true);
  if (claim1.ok) {
    assert.equal(claim1.packs['gold:1'], 2);
    assert.equal(claim1.unreadCount, 1);
  }

  // Duplicate claim is rejected
  const dup = await store.claimMail(mockPlayer, userRes.mail.mailId);
  assert.equal(dup.ok, false);
  if (!dup.ok) assert.equal(dup.code, 'MAIL_CLAIMED');

  // Claim all remaining
  const claimAll = await store.claimAllMails(mockPlayer);
  assert.deepEqual(claimAll.claimedIds, [globalRes.mail.mailId]);
  assert.equal(claimAll.chests, 3);
  assert.equal(claimAll.unreadCount, 0);

  // Delete claimed mail
  const del = await store.deleteMail(10001, userRes.mail.mailId);
  assert.equal(del.ok, true);
  const afterDel = await store.listMails(10001);
  assert.equal(afterDel.mails.length, 1);
});
