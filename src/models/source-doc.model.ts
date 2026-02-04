import { SourceDocType } from './enums';

export interface SourceDoc {
  id: string;
  runId: string;
  filename: string;
  type: SourceDocType;
  uploadedAt: Date;
  weekStart: Date;
  weekEnd: Date;
  hash: string;
}
