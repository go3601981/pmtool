export interface Chunk {
  id: string;
  runId: string;
  sourceDocId: string;
  pageOrRowRange: string;
  text: string; // Raw text content
  createdAt: Date;
  tokensEstimate: number;
}
