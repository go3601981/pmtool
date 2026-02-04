import { SourceDocType } from './models/enums';
import { EventType } from './models/enums';
import type { Event as AppEvent } from './models/event.model';

export function getBaseConfidence(sourceType: SourceDocType): number {
  switch (sourceType) {
    case 'jira_csv': return 0.75;
    case 'slack_pdf': return 0.70;
    case 'meeting_pdf': return 0.85;
    default: return 0.5;
  }
}

export function getEventMultiplier(eventType: EventType): number {
  switch (eventType) {
    case EventType.DEPLOY_MENTION: return 1.25;
    case EventType.QA_STATUS: return 1.25;
    case EventType.ASSIGNMENT: return 1.10;
    case EventType.JIRA_STATUS_MENTION: return 1.05;
    case EventType.DECISION: return 1.05;
    case EventType.FIX_CLAIM: return 1.0;
    case EventType.STATUS_UPDATE: return 1.0;
    default: return 0.85; // Generic info
  }
}

export function getExtraMultiplier(text: string): number {
  const lowerText = text.toLowerCase();
  let multiplier = 1.0;

  // Hard evidence
  if (/\b(automation|zapier|jira automation|deployed to|hotfix)\b/.test(lowerText)) {
    multiplier *= 1.15;
  }
  // Environment detection
  if (/\b(rc|production|prod|live|billy|edgar|brandon|staging)\b/.test(lowerText)) {
    multiplier *= 1.10;
  }
  // Uncertainty
  if (/\b(i think|maybe|should be|creo que|se supone)\b/.test(lowerText)) {
    multiplier *= 0.70;
  }
  return multiplier;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, max));
}

export function computeConfidenceWeight(sourceType: SourceDocType, eventType: EventType, text: string): number {
  const base = getBaseConfidence(sourceType);
  const eventMultiplier = getEventMultiplier(eventType);
  const extraMultiplier = getExtraMultiplier(text);
  const rawConfidence = base * eventMultiplier * extraMultiplier;
  return clamp(rawConfidence, 0.10, 1.00);
}

export function computeRecencyWeight(eventTimestamp: Date, now: Date): number {
  const hoursDiff = (now.getTime() - eventTimestamp.getTime()) / (1000 * 60 * 60);
  
  if (hoursDiff <= 2) return 1.00;
  if (hoursDiff <= 8) return 0.90;
  if (hoursDiff <= 24) return 0.80;
  
  const daysDiff = hoursDiff / 24;
  if (daysDiff <= 3) return 0.65;
  if (daysDiff <= 7) return 0.50;
  
  return 0.35;
}

export function computeScore(event: AppEvent, now: Date): number {
  const confidence = event.confidenceWeight;
  const recency = computeRecencyWeight(event.timestamp, now);
  return clamp(confidence * recency, 0.0, 1.0);
}
