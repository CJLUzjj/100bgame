import type { Handler } from '../router.js';

export const handlePing: Handler<'session.ping'> = (_ctx, session, payload, reqId) => {
  const clientTime = typeof payload.clientTime === 'number' ? payload.clientTime : 0;
  session.send('session.pong', { clientTime, serverTime: Date.now() }, reqId);
};
