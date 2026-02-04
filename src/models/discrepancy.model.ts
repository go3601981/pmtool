import { Severity } from './enums';

export interface Discrepancy {
  id: string;
  runId: string;
  ticketKey: string;
  jiraStatus: string;
  observedStatus: string;
  severity: Severity;
  reason: string;
  evidenceEventIds: string[];
  createdAt: Date;
  resolved?: boolean;
}
