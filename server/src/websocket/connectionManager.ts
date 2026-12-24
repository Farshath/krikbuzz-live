import type { BallEventDTO } from '../types/cricket';
import { serializeBallMessage, serializeSystemMessage } from './messageSerializer';
import {
  MAX_BUFFERED_BYTES,
  MAX_LIVE_BUFFER_SIZE,
  WS_CLOSE_SLOW_CLIENT,
  type ClientConnection,
} from './websocket.types';

export interface SendBallResult {
  sent: boolean;
  gapDetected: boolean;
  slowClosed: boolean;
}

/**
 * Manages safe, ordered, backpressure-aware sends for individual WebSocket clients.
 */
export function sendRawWithBackpressure(
  connection: ClientConnection,
  payload: string,
  maxBufferedBytes = MAX_BUFFERED_BYTES,
): boolean {
  if (connection.closed || connection.ws.readyState !== connection.ws.OPEN) {
    return false;
  }

  if (connection.ws.bufferedAmount > maxBufferedBytes) {
    connection.closed = true;
    connection.mode = 'CLOSED';
    connection.liveBuffer = [];
    connection.ws.close(WS_CLOSE_SLOW_CLIENT, 'Slow client; reconnect with last processed seq');
    return false;
  }

  connection.ws.send(payload);
  return true;
}

export function sendSystemNotice(
  connection: ClientConnection,
  payload: Record<string, unknown>,
): boolean {
  return sendRawWithBackpressure(connection, serializeSystemMessage(payload));
}

/**
 * Sends a ball delivery ONLY if it strictly advances the client's sequence cursor.
 * - Duplicates (seq <= lastSentSeq) are silently skipped.
 * - Gaps (seq > lastSentSeq + 1) are NOT skipped; caller must recover missing seqs first.
 */
export function sendOrderedBall(
  connection: ClientConnection,
  ball: BallEventDTO,
  preSerializedPayload?: string,
  maxBufferedBytes = MAX_BUFFERED_BYTES,
): SendBallResult {
  if (connection.closed || connection.ws.readyState !== connection.ws.OPEN) {
    return { sent: false, gapDetected: false, slowClosed: false };
  }

  if (ball.seq <= connection.lastSentSeq) {
    return { sent: false, gapDetected: false, slowClosed: false };
  }

  if (connection.lastSentSeq > 0 && ball.seq > connection.lastSentSeq + 1) {
    return { sent: false, gapDetected: true, slowClosed: false };
  }

  const payload = preSerializedPayload ?? serializeBallMessage(ball);
  const ok = sendRawWithBackpressure(connection, payload, maxBufferedBytes);
  if (!ok) {
    return { sent: false, gapDetected: false, slowClosed: true };
  }

  connection.lastSentSeq = ball.seq;
  return { sent: true, gapDetected: false, slowClosed: false };
}

/**
 * Appends a live ball committed while the client is replaying historical data.
 * Closes the client cleanly if the buffer overflows so it can reconnect and replay from DB.
 */
export function bufferLiveBall(
  connection: ClientConnection,
  ball: BallEventDTO,
  maxBufferSize = MAX_LIVE_BUFFER_SIZE,
): boolean {
  if (connection.closed) {
    return false;
  }

  if (connection.liveBuffer.length >= maxBufferSize) {
    connection.closed = true;
    connection.mode = 'CLOSED';
    connection.liveBuffer = [];
    connection.ws.close(WS_CLOSE_SLOW_CLIENT, 'Replay buffer overflow; reconnect with last seq');
    return false;
  }

  connection.liveBuffer.push(ball);
  return true;
}
