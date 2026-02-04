export interface ChatQueryLog {
  id: string;
  runId: string;
  askedAt: Date;
  question: string;
  parsedIntent: string;
  ticketKeys: string[];
  answerJson: string; // A stringified JSON object
}
