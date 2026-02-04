import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';

import type { SourceDoc } from './models/source-doc.model';
import type { Chunk } from './models/chunk.model';
import { Environment, EventType, Severity, SourceDocType } from './models/enums';
import type { Ticket } from './models/ticket.model';
import type { Event as AppEvent } from './models/event.model';
import type { Discrepancy } from './models/discrepancy.model';
import type { ChatQueryLog } from './models/chat-query-log.model';
import * as scoring from './scoring';
import * as dictionary from './dictionary';

// Combined interface for managing file state in the UI
interface ProcessableDoc {
  sourceDoc: SourceDoc;
  file: File;
  status: 'pending' | 'processing' | 'processed';
  chunks: Chunk[];
}

@Component({
  selector: 'app-root',
  templateUrl: './app.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, FormsModule],
})
export class AppComponent {
  runSelectionMode = signal<'new' | 'existing'>('new');
  weekStart = signal(new Date().toISOString().split('T')[0]);
  weekEnd = signal(new Date(new Date().setDate(new Date().getDate() + 6)).toISOString().split('T')[0]);
  existingRunId = signal('');
  
  docs = signal<ProcessableDoc[]>([]);
  tickets = signal<Ticket[]>([]);
  events = signal<AppEvent[]>([]);
  discrepancies = signal<Discrepancy[]>([]);
  chatQueryLogs = signal<ChatQueryLog[]>([]);
  
  processingState = signal<'idle' | 'processing' | 'done'>('idle');
  slackEventExtractionState = signal<'idle' | 'processing' | 'done'>('idle');
  meetingEventExtractionState = signal<'idle' | 'processing' | 'done'>('idle');
  statusComputationState = signal<'idle' | 'processing' | 'done'>('idle');
  discrepancyComputationState = signal<'idle' | 'processing' | 'done'>('idle');

  selectedDoc = signal<ProcessableDoc | null>(null);
  selectedTicket = signal<Ticket | null>(null);

  // Chat state
  isChatOpen = signal(false);
  chatHistory = signal<{ sender: 'user' | 'ai'; content: any; }[]>([]);
  chatInput = signal('');
  isChatProcessing = signal(false);

  // Agenda State
  weeklyAgenda = signal<any | null>(null);
  isAgendaModalOpen = signal(false);
  
  // Filters for Ticket Detail View
  eventTypeFilter = signal<string>('all');
  environmentFilter = signal<string>('all');

  // Expose enums to template
  EventTypeEnum = EventType;
  EnvironmentEnum = Environment;
  objectKeys = Object.keys;

  isReadyToProcess = computed(() => this.docs().length > 0 && this.processingState() !== 'processing');
  isReadyToExtractSlack = computed(() => this.processingState() === 'done' && this.slackEventExtractionState() !== 'processing');
  isReadyToExtractMeetings = computed(() => this.processingState() === 'done' && this.meetingEventExtractionState() !== 'processing');
  isReadyToComputeStatus = computed(() => (this.slackEventExtractionState() === 'done' || this.meetingEventExtractionState() === 'done') && this.statusComputationState() !== 'processing');
  isReadyToFindDiscrepancies = computed(() => this.statusComputationState() === 'done' && this.discrepancyComputationState() !== 'processing');

  private processedChunks = computed(() => this.docs().filter(d => d.status === 'processed').flatMap(d => d.chunks));

  totalChunks = computed(() => this.processedChunks().length);
  totalChars = computed(() => this.processedChunks().reduce((sum, chunk) => sum + chunk.text.length, 0));

  ticketStatusCounts = computed(() => {
    const counts = new Map<string, number>();
    for (const ticket of this.tickets()) {
      counts.set(ticket.jiraStatus, (counts.get(ticket.jiraStatus) || 0) + 1);
    }
    return Array.from(counts.entries()).map(([status, count]) => ({ status, count })).sort((a, b) => b.count - a.count);
  });

  eventCounts = computed(() => {
    const counts = new Map<string, number>();
    for (const event of this.events()) {
      counts.set(event.eventType, (counts.get(event.eventType) || 0) + 1);
    }
    return Array.from(counts.entries()).map(([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count);
  });

  ticketsWithObservedStatus = computed(() => this.tickets().filter(t => t.lastObservedStatus).length);

  discrepancyCounts = computed(() => {
    const counts = { [Severity.HIGH]: 0, [Severity.MEDIUM]: 0, [Severity.LOW]: 0, [Severity.CRITICAL]: 0 };
    for (const d of this.discrepancies()) {
      counts[d.severity]++;
    }
    return Object.entries(counts)
      .map(([severity, count]) => ({ severity, count }))
      .filter(item => item.count > 0);
  });

  // Data for Ticket Detail view
  relatedDiscrepancies = computed(() => {
      const ticket = this.selectedTicket();
      if (!ticket) return [];
      return this.discrepancies().filter(d => d.ticketKey === ticket.key);
  });

  relatedEvents = computed(() => {
      const ticket = this.selectedTicket();
      if (!ticket) return [];
      return this.events()
        .filter(e => e.ticketKeys.some(key => key.toUpperCase() === ticket.key.toUpperCase()))
        .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());
  });

  filteredRelatedEvents = computed(() => {
    let events = this.relatedEvents();
    const eventType = this.eventTypeFilter();
    const environment = this.environmentFilter();

    if (eventType !== 'all') {
      events = events.filter(e => e.eventType === eventType);
    }
    if (environment !== 'all') {
      events = events.filter(e => e.environment === environment);
    }
    return events;
  });

  onFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    if (!input.files) return;

    const files = Array.from(input.files);
    const runId = this.runSelectionMode() === 'new' ? `RUN-${new Date(this.weekStart()).toISOString().slice(0, 10)}` : this.existingRunId();
    if (!runId && this.runSelectionMode() === 'existing') {
        alert('Please provide an existing Run ID');
        return;
    }

    const newDocs: ProcessableDoc[] = files.map((file, index) => {
      const sourceDocId = `doc-${Date.now()}-${index}`;
      const docType = this.getFileType(file.name);
      const sourceDoc: SourceDoc = { id: sourceDocId, runId, filename: file.name, type: docType, uploadedAt: new Date(), weekStart: new Date(this.weekStart()), weekEnd: new Date(this.weekEnd()), hash: `mock-hash-${Date.now()}-${index}` };
      const placeholderChunk: Chunk = { id: `chunk-placeholder-${sourceDocId}`, runId, sourceDocId, pageOrRowRange: 'N/A', text: 'Awaiting processing...', createdAt: new Date(), tokensEstimate: 0 };
      return { sourceDoc, file, status: 'pending', chunks: [placeholderChunk] };
    });

    this.docs.update(existingDocs => [...existingDocs, ...newDocs]);
    this.processingState.set('idle');
  }

  private getFileType(filename: string): SourceDocType {
    const extension = filename.split('.').pop()?.toLowerCase();
    if (extension === 'csv') return 'jira_csv';
    if (extension === 'pdf') {
        if(filename.toLowerCase().includes('slack')) return 'slack_pdf';
        return 'meeting_pdf';
    }
    return 'slack_pdf';
  }

  async processRun(): Promise<void> {
    if (!this.isReadyToProcess()) return;
    this.processingState.set('processing');
    this.selectedDoc.set(null);
    this.selectedTicket.set(null);
    this.tickets.set([]);
    this.events.set([]);
    this.discrepancies.set([]);
    this.slackEventExtractionState.set('idle');
    this.meetingEventExtractionState.set('idle');
    this.statusComputationState.set('idle');
    this.discrepancyComputationState.set('idle');
    this.docs.update(docs => docs.map(doc => ({ ...doc, status: 'processing' })));
    let allNewTickets: Ticket[] = [];
    for (const doc of this.docs()) {
      await new Promise(resolve => setTimeout(resolve, 500));
      const { chunks, tickets } = this.simulateParsing(doc);
      allNewTickets.push(...tickets);
      this.docs.update(docs => docs.map(d => d.sourceDoc.id === doc.sourceDoc.id ? { ...d, status: 'processed', chunks: chunks } : d ));
    }
    this.tickets.set(allNewTickets);
    this.processingState.set('done');
  }
  
  private simulateParsing(doc: ProcessableDoc): { chunks: Chunk[], tickets: Ticket[] } {
    const { sourceDoc } = doc;
    const newChunks: Chunk[] = [];
    const newTickets: Ticket[] = [];

    if (sourceDoc.type === 'jira_csv') {
      const csvContent = `Key,Title,Status,FixVersion\nPROJ-101,"Fix critical login bug",Done,v1.2.0\nPROJ-102,"Implement new dashboard feature",In Progress,\nPROJ-103,"Update user documentation",To Do,v1.3.0\nDEV-123,"Performance degradation on API",In Review,\nDEV-445,"UI glitch on mobile",To Do,\nWISH-990,"New export feature",To Do,`;
      const rows = csvContent.split('\n');
      for (let i = 1; i < rows.length; i++) {
        const rowString = rows[i];
        if(!rowString) continue;
        const rowData = rowString.split(',');
        const key = rowData[0]; const title = rowData[1]?.replace(/"/g, '') || 'N/A'; const jiraStatus = rowData[2] || 'N/A'; const jiraFixVersion = rowData[3] || undefined;
        newTickets.push({ key, type: title.toLowerCase().includes('bug') ? 'BUG' : 'DEV', title, jiraStatus, jiraFixVersion, runId: sourceDoc.runId });
        newChunks.push({ id: `chunk-${sourceDoc.id}-${i}`, runId: sourceDoc.runId, sourceDocId: sourceDoc.id, pageOrRowRange: `row:${i + 1}`, text: rowString, createdAt: new Date(), tokensEstimate: Math.round(rowString.length / 4) });
      }
    } else if (sourceDoc.type === 'slack_pdf') {
      const slackText = `[22:41] Alice: Hey team, the fix for DEV-123 has been deployed to Production. It was a tricky one!\nBob: Great news! What about WISH-456?\nAlice: That one was transitioned to 'In Review' by Carol. Also, in the sync we all agreed and se decidió to postpone the feature from BUG-789.\n[1d ago] Charlie: QA found an issue, testing is blocked for DEV-123. Can't reproduce on staging though. Billy is checking the release.`;
      newChunks.push({ id: `chunk-${sourceDoc.id}-1`, runId: sourceDoc.runId, sourceDocId: sourceDoc.id, pageOrRowRange: `page:1`, text: slackText, createdAt: new Date(), tokensEstimate: Math.round(slackText.length / 4) });
    } else { // meeting_pdf
      const meetingText = `Scott: Okay, let's start. First up is DEV-445. It failed QA last week.\nCarlos: Yes, that's a blocker for the release. I will take a look at it today. The next step is to fix it.\nEvan: For WISH-990, we decided the priority is high. This is assigned to me. Also, the fix for PROJ-101 is now deployed in Production. Carlos to verify.`;
      newChunks.push({ id: `chunk-${sourceDoc.id}-1`, runId: sourceDoc.runId, sourceDocId: sourceDoc.id, pageOrRowRange: `page:1`, text: meetingText, createdAt: new Date(), tokensEstimate: Math.round(meetingText.length / 4) });
    }
    return { chunks: newChunks, tickets: newTickets };
  }
  
  async extractEventsSlack(): Promise<void> {
    if (!this.isReadyToExtractSlack()) return;
    this.slackEventExtractionState.set('processing');
    const newEvents: AppEvent[] = [];
    const slackDocs = this.docs().filter(d => d.sourceDoc.type === 'slack_pdf' && d.status === 'processed');
    for (const doc of slackDocs) {
      for (const chunk of doc.chunks) {
        const lines = chunk.text.split('\n');
        for (const line of lines) {
          this.processLineForEvents(line, chunk, doc.sourceDoc, newEvents);
        }
      }
    }
    this.events.update(currentEvents => [...currentEvents, ...newEvents]);
    await new Promise(resolve => setTimeout(resolve, 500));
    this.slackEventExtractionState.set('done');
  }

  async extractEventsMeetings(): Promise<void> {
    if (!this.isReadyToExtractMeetings()) return;
    this.meetingEventExtractionState.set('processing');
    const newEvents: AppEvent[] = [];
    const meetingDocs = this.docs().filter(d => d.sourceDoc.type === 'meeting_pdf' && d.status === 'processed');
    for (const doc of meetingDocs) {
        for (const chunk of doc.chunks) {
            const lines = chunk.text.split('\n');
            let currentActor: string | undefined = undefined;
            for (const line of lines) {
                const speakerMatch = line.match(/^([A-Za-z]+):\s+/);
                if (speakerMatch && speakerMatch[1]) {
                    currentActor = speakerMatch[1];
                }
                this.processLineForEvents(line, chunk, doc.sourceDoc, newEvents, currentActor);
            }
        }
    }
    this.events.update(currentEvents => [...currentEvents, ...newEvents]);
    await new Promise(resolve => setTimeout(resolve, 500));
    this.meetingEventExtractionState.set('done');
  }

  async computeObservedStatuses(): Promise<void> {
    if (!this.isReadyToComputeStatus()) return;
    this.statusComputationState.set('processing');
    const now = new Date();

    const updatedTickets = this.tickets().map(ticket => {
        const relevantEvents = this.events().filter(e => e.ticketKeys.includes(ticket.key.toUpperCase()));
        if (relevantEvents.length === 0) return ticket;
        
        const candidates = relevantEvents
            .map(event => ({
                event,
                score: scoring.computeScore(event, now),
                status: this.determineObservedStatusFromEvent(event)
            }))
            .filter(c => c.status !== null);

        if (candidates.length === 0) return ticket;
        
        const statusPriority = (status: string | null) => {
            if (status?.includes('Failed QA')) return 3;
            if (status?.includes('Deployed')) return 2;
            if (status?.includes('QA Passed')) return 1;
            return 0;
        }

        candidates.sort((a, b) => {
            const priorityA = statusPriority(a.status);
            const priorityB = statusPriority(b.status);
            if(priorityA !== priorityB) return priorityB - priorityA;
            return b.score - a.score;
        });

        const winner = candidates[0];
        
        const evidenceCandidates = relevantEvents
            .map(event => ({ event, score: scoring.computeScore(event, now) }))
            .sort((a,b) => b.score - a.score);

        const evidenceEventIds = evidenceCandidates.slice(0, 3).map(c => c.event.id);
        
        return {
            ...ticket,
            lastObservedStatus: winner.status,
            lastObservedAt: winner.event.timestamp,
            lastObservedConfidence: winner.score,
            lastEvidenceEventIds: evidenceEventIds
        };
    });

    this.tickets.set(updatedTickets);
    await new Promise(resolve => setTimeout(resolve, 500));
    this.statusComputationState.set('done');
  }

  async computeDiscrepancies(): Promise<void> {
    if (!this.isReadyToFindDiscrepancies()) return;
    this.discrepancyComputationState.set('processing');
    const newDiscrepancies: Discrepancy[] = [];
    const ticketsToCheck = this.tickets().filter(t => t.lastObservedStatus);
    const runId = this.docs()[0]?.sourceDoc.runId || 'unknown-run';

    for (const ticket of ticketsToCheck) {
        if (!ticket.lastObservedStatus) continue;
        const jiraStatus = ticket.jiraStatus.toLowerCase();
        const observedStatus = ticket.lastObservedStatus;

        let discrepancy: Omit<Discrepancy, 'id' | 'createdAt'> | null = null;
        
        if (observedStatus.includes('Failed QA / Blocked') && ['ready for testing', 'done', 'released'].includes(jiraStatus)) {
            discrepancy = { runId, ticketKey: ticket.key, jiraStatus: ticket.jiraStatus, observedStatus, severity: Severity.HIGH, reason: `Ticket is in a 'ready' state in JIRA but was observed as blocked or failed QA.`, evidenceEventIds: ticket.lastEvidenceEventIds || [] };
        }
        else if (observedStatus.includes('Deployed to Production') && !['released', 'done'].includes(jiraStatus)) {
            discrepancy = { runId, ticketKey: ticket.key, jiraStatus: ticket.jiraStatus, observedStatus, severity: Severity.HIGH, reason: `Ticket was observed as deployed to production, but JIRA status is not 'Done' or 'Released'.`, evidenceEventIds: ticket.lastEvidenceEventIds || [] };
        }
        else if (observedStatus.includes('Deployed to RC') && ['to do', 'under review'].includes(jiraStatus)) {
            discrepancy = { runId, ticketKey: ticket.key, jiraStatus: ticket.jiraStatus, observedStatus, severity: Severity.MEDIUM, reason: `Ticket was observed in RC, but JIRA status is still early in the workflow.`, evidenceEventIds: ticket.lastEvidenceEventIds || [] };
        }

        if (discrepancy) {
            newDiscrepancies.push({ ...discrepancy, id: `disc-${Date.now()}-${Math.random()}`, createdAt: new Date() });
        }
    }
    
    this.discrepancies.set(newDiscrepancies);
    await new Promise(resolve => setTimeout(resolve, 500));
    this.discrepancyComputationState.set('done');
  }

  private determineObservedStatusFromEvent(event: AppEvent): string | null {
    const summary = event.summary.toLowerCase();

    if (summary.includes('qapolarity=negative')) {
        return "Failed QA / Blocked";
    }
    if (summary.includes('qapolarity=positive')) {
        return `QA Passed${event.environment ? ` (${event.environment})` : ''}`;
    }
    if (event.eventType === EventType.DEPLOY_MENTION) {
        return `Deployed to ${event.environment || 'Unknown'}`;
    }
    if (event.eventType === EventType.FIX_CLAIM) {
        return "Claimed fixed (needs QA/deploy confirmation)";
    }
    return null;
  }

  private processLineForEvents(line: string, chunk: Chunk, sourceDoc: SourceDoc, eventCollection: AppEvent[], currentActor?: string) {
    const ticketKeysInLine = [...line.matchAll(dictionary.TICKET_KEY_REGEX)].map(m => m[0].toUpperCase());
    if (ticketKeysInLine.length === 0) return;

    const actorMatch = line.match(/^\s*(?:\[.*?\]\s*)?([A-Za-z]+):\s*/);
    const actor = currentActor || (actorMatch ? actorMatch[1] : undefined);

    for (const key in dictionary.DICTIONARIES) {
        const rule = dictionary.DICTIONARIES[key];
        for (const phrase of rule.phrases) {
            if (line.toLowerCase().includes(phrase)) {
                const { timestamp, timestampApprox } = this.extractTimestamp(line, sourceDoc.uploadedAt);
                const rawQuote = this.getQuote(line, phrase);
                const confidenceText = rawQuote + " " + line;
                
                const confidenceWeight = scoring.computeConfidenceWeight(sourceDoc.type, rule.type, confidenceText);
                
                let summary = `${rule.type} detected with phrase: "${phrase}"`;

                if (rule.type === EventType.QA_STATUS) {
                    if (key === 'QA_STATUS_NEGATIVE') {
                        summary += "; qaPolarity=negative";
                    } else if (key === 'QA_STATUS_POSITIVE') {
                        summary += "; qaPolarity=positive";
                    } else if (key === 'QA_STATUS_NEUTRAL') {
                        summary += "; qaPolarity=neutral";
                    }
                }
                
                const newEvent: AppEvent = {
                    id: `event-${Date.now()}-${Math.random()}`,
                    runId: sourceDoc.runId,
                    timestamp,
                    timestampApprox,
                    sourceDocId: sourceDoc.id,
                    chunkId: chunk.id,
                    eventType: rule.type,
                    actor,
                    ticketKeys: ticketKeysInLine,
                    environment: dictionary.detectEnvironment(line),
                    summary: summary,
                    rawQuote: rawQuote,
                    confidenceWeight: confidenceWeight,
                    extractedAt: new Date()
                };
                eventCollection.push(newEvent);
            }
        }
    }
  }

  private extractTimestamp(text: string, fallbackDate: Date): { timestamp: Date, timestampApprox: boolean } {
    const timeMatch = text.match(/(\d{2}):(\d{2})/);
    if (timeMatch) {
      const newDate = new Date(fallbackDate);
      newDate.setHours(parseInt(timeMatch[1], 10), parseInt(timeMatch[2], 10), 0, 0);
      return { timestamp: newDate, timestampApprox: false };
    }
    return { timestamp: fallbackDate, timestampApprox: true };
  }

  private getQuote(text: string, keyword: string, wordCount: number = 25): string {
    const words = text.split(/\s+/);
    const keywordIndex = words.findIndex(w => w.toLowerCase().includes(keyword.toLowerCase()));
    if (keywordIndex === -1) return text.substring(0, 25 * 5);
    const start = Math.max(0, keywordIndex - Math.floor(wordCount / 2));
    const end = Math.min(words.length, start + wordCount);
    return words.slice(start, end).join(' ');
  }

  getDocFilename(docId: string): string {
    const doc = this.docs().find(d => d.sourceDoc.id === docId);
    return doc ? doc.sourceDoc.filename : 'Unknown';
  }

  getTicketByKey(key: string): Ticket | undefined {
    return this.tickets().find(t => t.key === key);
  }

  getEventsByIds(ids: string[]): {event: AppEvent, score: number}[] {
    if (!ids) return [];
    const now = new Date();
    return ids.map(id => {
        const event = this.events().find(e => e.id === id);
        return event ? { event, score: scoring.computeScore(event, now) } : null;
    }).filter((x): x is { event: AppEvent; score: number; } => x !== null);
  }

  viewTicketDetails(ticket: Ticket): void {
    this.selectedTicket.set(ticket);
    this.selectedDoc.set(null);
  }

  clearSelectedTicket(): void {
    this.selectedTicket.set(null);
  }

  selectDoc(doc: ProcessableDoc): void { 
    if (doc.status === 'processed') { 
      this.selectedDoc.set(this.selectedDoc()?.sourceDoc.id === doc.sourceDoc.id ? null : doc); 
      this.selectedTicket.set(null);
    } 
  }

  async handleChatSubmit(): Promise<void> {
    const question = this.chatInput().trim();
    if (!question || this.isChatProcessing()) return;

    this.isChatProcessing.set(true);
    this.chatHistory.update(h => [...h, { sender: 'user', content: { text: question } }]);
    this.chatInput.set('');

    await new Promise(resolve => setTimeout(resolve, 500));

    const parsedIntent = this.parseIntent(question);
    const response = this.generateChatResponse(parsedIntent);
    
    this.chatHistory.update(h => [...h, { sender: 'ai', content: response }]);

    const runId = this.docs()[0]?.sourceDoc.runId || 'chat-run';
    const logEntry: ChatQueryLog = {
      id: `log-${Date.now()}`,
      runId,
      askedAt: new Date(),
      question,
      parsedIntent: parsedIntent.intent,
      ticketKeys: parsedIntent.ticketKey ? [parsedIntent.ticketKey] : [],
      answerJson: JSON.stringify(response)
    };
    this.chatQueryLogs.update(l => [...l, logEntry]);
    
    this.isChatProcessing.set(false);
  }

  private parseIntent(question: string): { intent: string, ticketKey?: string } {
    const lowerQ = question.toLowerCase();
    const ticketKeyMatch = question.match(/(BUG|WISH|DEV|PROJ)-\d+/i);
    if (ticketKeyMatch) {
      return { intent: 'ticket_status', ticketKey: ticketKeyMatch[0].toUpperCase() };
    }
    if (lowerQ.includes('agenda') || lowerQ.includes('weekly meeting') || lowerQ.includes('miércoles')) {
      return { intent: 'weekly_agenda' };
    }
    if (lowerQ.includes('latest decisions') || lowerQ.includes('decisiones')) {
      return { intent: 'decisions_summary' };
    }
    if (lowerQ.includes('assigned to me') || lowerQ.includes('asignaron')) {
      return { intent: 'my_assignments' };
    }
    return { intent: 'unknown' };
  }

  private generateChatResponse(parsed: { intent: string; ticketKey?: string }): any {
    const noEvidenceResponse = {
      answer: "No hay evidencia en las fuentes cargadas para responder a esta pregunta.",
      evidence: []
    };

    switch (parsed.intent) {
      case 'ticket_status':
        if (!parsed.ticketKey) return noEvidenceResponse;
        const ticket = this.getTicketByKey(parsed.ticketKey);
        if (!ticket) return { answer: `No se encontró el ticket ${parsed.ticketKey}.`, evidence: [] };
        
        const discrepancy = this.discrepancies().find(d => d.ticketKey === ticket.key);
        const evidenceEvents = this.getEventsByIds(ticket.lastEvidenceEventIds || []).map(e => e.event);

        if (evidenceEvents.length === 0 && !ticket.lastObservedStatus) {
            return noEvidenceResponse;
        }

        return {
          answer: `Aquí está el resumen del estado para ${ticket.key}.`,
          observedStatus: ticket.lastObservedStatus || 'Not observed',
          jiraStatus: ticket.jiraStatus,
          discrepancy: discrepancy ? { severity: discrepancy.severity, reason: discrepancy.reason } : undefined,
          evidence: evidenceEvents.slice(0, 5).map(e => ({
            sourceDocId: e.sourceDocId,
            eventId: e.id,
            timestamp: e.timestamp,
            quote: e.rawQuote
          }))
        };

      case 'decisions_summary':
        const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
        const decisions = this.events()
          .filter(e => e.eventType === EventType.DECISION && e.timestamp >= sevenDaysAgo)
          .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());
        
        if (decisions.length === 0) return noEvidenceResponse;
        
        let answer = 'Estas son las decisiones clave de los últimos 7 días:\n';
        decisions.forEach(d => {
            answer += `- ${d.summary} (via ${d.actor || 'Unknown'})\n`;
        });

        return {
          answer: answer,
          evidence: decisions.slice(0, 5).map(e => ({
            sourceDocId: e.sourceDocId, eventId: e.id, timestamp: e.timestamp, quote: e.rawQuote
          }))
        };

      case 'my_assignments':
        const assignments = this.events().filter(e => 
            e.eventType === EventType.ASSIGNMENT &&
            (e.actor?.toLowerCase() === 'carlos' || e.rawQuote.toLowerCase().includes('carlos'))
        );
        if (assignments.length === 0) return noEvidenceResponse;
        
        return {
          answer: "He encontrado las siguientes asignaciones para 'Carlos':",
          nextActions: assignments.map(a => a.summary),
          evidence: assignments.map(e => ({
            sourceDocId: e.sourceDocId, eventId: e.id, timestamp: e.timestamp, quote: e.rawQuote
          }))
        };
      
      case 'weekly_agenda':
        this.generateWeeklyAgenda();
        return {
          answer: "He generado la agenda semanal. Puedes verla en el panel principal.",
          evidence: []
        };

      default:
        return {
          answer: "No entendí la pregunta. Por favor, intenta preguntar sobre el estado de un ticket, decisiones recientes o tareas asignadas.",
          evidence: []
        };
    }
  }

  generateWeeklyAgenda(): void {
    const sevenDaysAgo = new Date(new Date(this.weekEnd()).setDate(new Date(this.weekEnd()).getDate() - 7));
    const recentEvents = this.events().filter(e => e.timestamp >= sevenDaysAgo);

    const deploys = recentEvents
      .filter(e => e.eventType === EventType.DEPLOY_MENTION)
      .reduce((acc, event) => {
        const env = event.environment || 'UNKNOWN';
        if (!acc[env]) acc[env] = [];
        acc[env].push({
          ticketKey: event.ticketKeys[0] || 'N/A',
          summary: event.summary,
          evidence: { quote: event.rawQuote, sourceDocId: event.sourceDocId, timestamp: event.timestamp }
        });
        return acc;
      }, {} as Record<string, any[]>);

    const topDiscrepancies = this.discrepancies()
      .filter(d => d.severity === Severity.HIGH)
      .map(d => {
        const evidenceEvent = this.events().find(e => d.evidenceEventIds.includes(e.id));
        return {
          ticketKey: d.ticketKey,
          reason: d.reason,
          severity: d.severity,
          evidence: evidenceEvent ? { quote: evidenceEvent.rawQuote, sourceDocId: evidenceEvent.sourceDocId, timestamp: evidenceEvent.timestamp } : { quote: 'No specific event quote found.', sourceDocId: 'N/A', timestamp: d.createdAt }
        };
      });

    const ticketEventCounts = new Map<string, number>();
    this.events().forEach(event => {
      event.ticketKeys.forEach(key => {
        ticketEventCounts.set(key, (ticketEventCounts.get(key) || 0) + 1);
      });
    });
    const frequentTickets = Array.from(ticketEventCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([key, count]) => {
        const ticket = this.getTicketByKey(key);
        const latestEvent = this.events()
          .filter(e => e.ticketKeys.includes(key))
          .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime())[0];
        return {
          ticketKey: key,
          title: ticket?.title || 'Unknown Title',
          eventCount: count,
          evidence: latestEvent ? { quote: latestEvent.rawQuote, sourceDocId: latestEvent.sourceDocId, timestamp: latestEvent.timestamp } : { quote: 'No event evidence found.', sourceDocId: 'N/A' }
        };
      });

    const decisions = this.events()
      .filter(e => e.eventType === EventType.DECISION)
      .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime())
      .slice(0, 10)
      .map(event => ({
        summary: event.summary,
        actor: event.actor || 'Unknown',
        evidence: { quote: event.rawQuote, sourceDocId: event.sourceDocId, timestamp: event.timestamp }
      }));

    const risksAndBlocks = this.events()
      .filter(e => e.eventType === EventType.QA_STATUS && this.determineObservedStatusFromEvent(e) === 'Failed QA / Blocked')
      .map(event => ({
        ticketKey: event.ticketKeys[0] || 'N/A',
        summary: event.summary,
        evidence: { quote: event.rawQuote, sourceDocId: event.sourceDocId, timestamp: event.timestamp }
      }));

    const assignments = this.events()
      .filter(e => e.eventType === EventType.ASSIGNMENT && (e.actor?.toLowerCase() === 'carlos' || e.rawQuote.toLowerCase().includes('carlos')))
      .map(event => ({
        type: 'ASSIGNMENT',
        summary: event.summary,
        evidence: { quote: event.rawQuote, sourceDocId: event.sourceDocId, timestamp: event.timestamp }
      }));
    const discrepancyFollowUps = topDiscrepancies.map(d => {
      return {
        type: 'DISCREPANCY_FOLLOW_UP',
        ticketKey: d.ticketKey,
        reason: d.reason,
        evidence: d.evidence
      };
    });
    const actionsForCarlos = [...assignments, ...discrepancyFollowUps];

    const agenda = {
      deploys,
      topDiscrepancies,
      frequentTickets,
      decisions,
      risksAndBlocks,
      actionsForCarlos
    };

    this.weeklyAgenda.set(agenda);
    this.isAgendaModalOpen.set(true);
  }


  onWeekStartChange(event: Event) { this.weekStart.set((event.target as HTMLInputElement).value); }
  onWeekEndChange(event: Event) { this.weekEnd.set((event.target as HTMLInputElement).value); }
  onExistingRunIdChange(event: Event) { this.existingRunId.set((event.target as HTMLInputElement).value); }
  onEventTypeFilterChange(event: Event) { this.eventTypeFilter.set((event.target as HTMLSelectElement).value); }
  onEnvironmentFilterChange(event: Event) { this.environmentFilter.set((event.target as HTMLSelectElement).value); }

  reset() {
    this.docs.set([]);
    this.tickets.set([]);
    this.events.set([]);
    this.discrepancies.set([]);
    this.chatQueryLogs.set([]);
    this.chatHistory.set([]);
    this.processingState.set('idle');
    this.slackEventExtractionState.set('idle');
    this.meetingEventExtractionState.set('idle');
    this.statusComputationState.set('idle');
    this.discrepancyComputationState.set('idle');
    this.selectedDoc.set(null);
    this.selectedTicket.set(null);
    this.isChatOpen.set(false);
    this.weeklyAgenda.set(null);
    this.isAgendaModalOpen.set(false);
  }
}