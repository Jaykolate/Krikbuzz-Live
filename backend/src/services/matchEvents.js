import { EventEmitter } from 'node:events';

// Shared event bus for match updates (balls, cycle resets, commentary, chat).
export const matchEvents = new EventEmitter();
matchEvents.setMaxListeners(50);
