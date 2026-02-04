import { Environment, EventType } from './models/enums';

export const TICKET_KEY_REGEX = /\b(BUG|WISH|DEV|PROJ)-\d+\b/gi;

export function detectEnvironment(text: string): Environment | undefined {
  const lowerText = text.toLowerCase();
  if (/\b(production|prod|live)\b/.test(lowerText)) return Environment.PRODUCTION;
  if (/\b(rc)\b/.test(lowerText)) return Environment.RC;
  if (/\b(billy)\b/.test(lowerText)) return Environment.BILLY;
  if (/\b(edgar)\b/.test(lowerText)) return Environment.EDGAR;
  if (/\b(brandon)\b/.test(lowerText)) return Environment.BRANDON;
  if (/\b(staging)\b/.test(lowerText)) return Environment.STAGING;
  if (/\b(dev)\b/.test(lowerText)) return Environment.DEVELOPMENT;
  return undefined;
}

export const DICTIONARIES: Record<string, {type: EventType, phrases: string[]}> = {
    DEPLOY_MENTION: {
        type: EventType.DEPLOY_MENTION,
        phrases: ['deployed', 'hotfix', 'released to', 'in rc', 'in production', 'going to billy/edgar', 'pushed to'],
    },
    QA_STATUS_NEGATIVE: {
        type: EventType.QA_STATUS,
        phrases: ['failed qa', 'not ready to test', 'blocked', "didn't pass", 'no pasó qa', 'no está listo para testear', 'testing is blocked'],
    },
    QA_STATUS_POSITIVE: {
        type: EventType.QA_STATUS,
        phrases: ['qa passed', 'ready for testing', 'approved by qa', 'pasó qa', 'listo para testear'],
    },
    QA_STATUS_NEUTRAL: { // For can't reproduce
        type: EventType.QA_STATUS,
        phrases: ["can't reproduce", "no reproduce", "cannot reproduce"],
    },
    FIX_CLAIM_SOFT: {
        type: EventType.FIX_CLAIM,
        phrases: ['fix for', 'fixed the issue', 'should be fixed', 'is fixed', 'arreglado', 'solucionado'],
    },
    DECISION: {
        type: EventType.DECISION,
        phrases: ['decision', 'we decided', 'agreed', 'se decidió', 'priority', 'next step'],
    },
    ASSIGNMENT: {
        type: EventType.ASSIGNMENT,
        phrases: ['assigned to', 'i will', 'carlos to', 'action item', 'asignado a'],
    }
};
