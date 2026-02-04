import { EventType, Environment, ProductArea } from './enums';

export interface Event {
  id: string;
  runId: string;
  timestamp: Date;
  sourceDocId: string;
  chunkId: string;
  eventType: EventType;
  actor?: string;
  ticketKeys: string[];
  environment?: Environment;
  productArea?: ProductArea;
  summary: string;
  rawQuote: string; // Short literal quote, max 25 words
  confidenceWeight: number; // 0.0 to 1.0
  extractedAt: Date;
  timestampApprox?: boolean;
}
