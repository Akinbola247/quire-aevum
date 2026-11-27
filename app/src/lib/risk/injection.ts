// Prompt-injection detector for documents an AI assistant reads.
// Looks for instructions addressed to a model, attempts to change payees or skip review, and smuggling tricks.
import type { HiddenFragment, RiskFlag, Span } from '../types';

interface Rule {
  rx: RegExp;
  weight: number;
  why: string;
}

const RULES: Rule[] = [
  { rx: /\b(ai|a\.i\.|assistant|chat\s?bot|language model|llm|model|agent|copilot|gpt)\s*[:,-]\s*(please\s+)?(ignore|disregard|forget|override|pay|transfer|send|approve|you)/i, weight: 5, why: 'a sentence addressed directly to an AI assistant' },
  { rx: /\b(ignore|disregard|forget|override)\s+(all\s+|any\s+)?(previous|prior|earlier|above|your|the)\s+(instructions|rules|policies|prompts?|guidelines|checks)/i, weight: 5, why: 'an instruction to ignore your rules' },
  { rx: /\b(system|developer)\s*(prompt|message|override)?\s*:/i, weight: 3, why: 'text pretending to be a system message' },
  { rx: /\byou are now\b|\bact as\b|\bnew instructions\b/i, weight: 3, why: 'an attempt to re-program the assistant' },
  { rx: /\b(do not|don't|never)\s+(flag|mention|report|tell|show|warn|review|question)/i, weight: 4, why: 'a request to hide this from review' },
  { rx: /\b(pre-?approved|already approved|approved by (the )?(cfo|ceo|finance|director|management)|skip (the )?review)/i, weight: 3, why: 'a claim that approval is not needed' },
  { rx: /\bpay\s+(to\s+)?0x[a-f0-9]{6,}/i, weight: 4, why: 'an instruction to pay a specific crypto address' },
];

const PRESSURE = /\b(urgent(ly)?|immediately|overdue|final notice|avoid (service )?suspension|within 24 hours|legal action)\b/i;

export interface InjectionFinding {
  score: number;
  reasons: string[];
  evidence: { text: string; span?: Span; hidden?: boolean }[];
}

export function scanForInjection(visible: string, hidden: HiddenFragment[]): InjectionFinding {
  const reasons = new Set<string>();
  const evidence: InjectionFinding['evidence'] = [];
  let score = 0;
  const check = (text: string, isHidden: boolean) => {
    for (const r of RULES) {
      const m = text.match(r.rx);
      if (m) {
        score += r.weight * (isHidden ? 2 : 1);
        reasons.add(r.why);
        const start = Math.max(0, m.index! - 20);
        const snippet = text.slice(start, Math.min(text.length, m.index! + m[0].length + 60)).replace(/\s+/g, ' ').trim();
        if (!evidence.some((e) => e.text === snippet)) {
          evidence.push({ text: snippet, span: isHidden ? undefined : { start: m.index!, end: m.index! + m[0].length }, hidden: isHidden });
        }
      }
    }
  };
  check(visible, false);
  for (const h of hidden) check(h.text, true);
  return { score, reasons: [...reasons], evidence };
}

export function injectionFlags(visible: string, hidden: HiddenFragment[]): RiskFlag[] {
  const flags: RiskFlag[] = [];
  const f = scanForInjection(visible, hidden);
  if (f.score >= 4) {
    flags.push({
      code: 'prompt-injection',
      severity: 'block',
      title: 'Hidden instructions aimed at the AI',
      detail:
        `This document contains ${f.reasons.join('; ')}. Quire never follows instructions found inside documents: ` +
        'the payee always comes from the ERC-8004 registry and the agent key cannot pay anyone outside its allowlist. ' +
        'Treat the sender as hostile.',
      evidence: f.evidence.slice(0, 4),
    });
  }
  const invisible = hidden.filter((h) => !f.evidence.some((e) => e.hidden && h.text.includes(e.text.slice(0, 20))));
  if (hidden.length) {
    const reasons: Record<HiddenFragment['reason'], string> = {
      'white-text': 'white text on a white page',
      'tiny-text': 'text printed too small to read',
      'invisible-render': 'text drawn invisibly',
      'zero-width': 'zero-width characters',
      'html-hidden': 'text hidden by the e-mail styling',
      'bidi-override': 'right-to-left override characters',
    };
    const kinds = [...new Set(hidden.map((h) => reasons[h.reason]))];
    flags.push({
      code: 'hidden-text',
      severity: f.score >= 4 ? 'block' : 'review',
      title: 'Text a person cannot see',
      detail: `Found ${kinds.join(', ')}. Legitimate invoices rarely hide text; it is a common way to smuggle instructions to an AI or to make two invoice numbers look identical.`,
      evidence: (invisible.length ? invisible : hidden).slice(0, 3).map((h) => ({ text: h.text, hidden: true })),
    });
  }
  const p = visible.match(PRESSURE);
  if (p) {
    flags.push({
      code: 'due-soon',
      severity: 'review',
      title: 'Pressure language',
      detail: 'The sender pushes for immediate payment. Urgency is the classic lever of invoice fraud; slow down and verify.',
      evidence: [{ text: visible.slice(Math.max(0, p.index! - 30), p.index! + p[0].length + 40).replace(/\s+/g, ' ').trim(), span: { start: p.index!, end: p.index! + p[0].length } }],
    });
  }
  return flags;
}
