import type { ServerMessageType, ServerPayloadMap } from '../../shared/protocol/index.js';
import type { SessionManager } from '../session.js';

export interface Notifier {
  notifyUser: <K extends ServerMessageType>(
    uid: number,
    type: K,
    payload: ServerPayloadMap[K],
  ) => boolean;
  broadcastAuthenticated: <K extends ServerMessageType>(
    type: K,
    payload: ServerPayloadMap[K],
  ) => void;
}

export function createSessionNotifier(sessions: SessionManager): Notifier {
  return {
    notifyUser(uid, type, payload) {
      const s = sessions.getByUid(uid);
      if (!s) return false;
      s.send(type, payload);
      return true;
    },
    broadcastAuthenticated(type, payload) {
      sessions.broadcastAuthenticated(type, payload);
    },
  };
}
