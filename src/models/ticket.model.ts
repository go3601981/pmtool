import { TicketType } from './enums';

export interface Ticket {
  key: string;
  type: TicketType;
  title: string;
  jiraStatus: string;
  jiraFixVersion?: string;
  jiraUpdatedAt?: Date;
  runId: string;
  lastObservedStatus?: string;
  lastObservedAt?: Date;
  lastObservedConfidence?: number;
  lastEvidenceEventIds?: string[];
}
