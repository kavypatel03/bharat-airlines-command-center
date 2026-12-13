import type { Response } from 'express';

export type SimEventType =
  | 'sim.tick'
  | 'booking.created'
  | 'booking.updated'
  | 'flight.updated'
  | 'turnaround.updated'
  | 'agent.inbox'
  | 'agent.activity'
  | 'finance.updated'
  | 'operations.alert'
  | 'legal.blocked';

interface SseClient {
  id: string;
  channel: 'md' | 'public';
  res: Response;
}

class SseEventBus {
  private clients: Map<string, SseClient> = new Map();

  addClient(id: string, channel: 'md' | 'public', res: Response): void {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    this.clients.set(id, { id, channel, res });

    res.write(`event: connected\ndata: ${JSON.stringify({ id, channel, ts: new Date().toISOString() })}\n\n`);

    res.on('close', () => {
      this.clients.delete(id);
    });
  }

  emit(event: SimEventType, payload: unknown, targetChannel: 'all' | 'md' | 'public' = 'all'): void {
    const serialized = `event: ${event}\ndata: ${JSON.stringify({ event, payload, ts: new Date().toISOString() })}\n\n`;
    for (const [id, client] of this.clients.entries()) {
      if (targetChannel === 'all' || client.channel === targetChannel) {
        try {
          client.res.write(serialized);
        } catch {
          this.clients.delete(id);
        }
      }
    }
  }

  getClientCount(): number {
    return this.clients.size;
  }
}

export const sseBus = new SseEventBus();
