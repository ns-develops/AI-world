// Meddelandebussen som alla agenter pratar via. Allt som skickas här
// strömmas till three.js-världen över Server-Sent Events.
import { EventEmitter } from 'node:events';

export const bus = new EventEmitter();
bus.setMaxListeners(100);

export function emit(event) {
  bus.emit('event', { ...event, ts: Date.now() });
}
