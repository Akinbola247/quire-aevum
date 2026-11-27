// Shared domain types. Pure TypeScript: used by the browser app and by the Node demo scripts.

export type DocKind = 'pdf' | 'image' | 'email' | 'xlsx' | 'csv' | 'docx' | 'text';

export interface HiddenFragment {
  text: string;
  /** Why the text is considered hidden from a human reader. */
  reason: 'white-text' | 'tiny-text' | 'invisible-render' | 'zero-width' | 'html-hidden' | 'bidi-override';
}

export interface IngestedDoc {
  id: string;
  fileName: string;
  kind: DocKind;
  /** Text a human sees when opening the document (what the extractor reads). */
  text: string;
  /** Text present in the file but not visible to a human reader. Never passed to the model as instructions. */
  hidden: HiddenFragment[];
  meta: {
    from?: string;
    subject?: string;
    date?: string;
    pages?: number;
    ocrConfidence?: number;
    sheet?: string;
  };
  /** For e-mails: parsed attachments. */
  attachments?: IngestedDoc[];
  /** Object URL / data URL to preview images. */
  previewUrl?: string;
  /** Raw bytes hash (sha-256 hex) for exact-duplicate detection. */
  sha256: string;
}

export interface Span {
  start: number;
  end: number;
}

export interface LineItem {
  description: string;
  quantity?: number;
  unitPriceCents?: number;
  amountCents: number;
}

export interface ExtractedInvoice {
  docId: string;
  /** 'invoice' or 'credit-note' (credit notes reduce the amount payable on the invoice they reference). */
  docType: 'invoice' | 'credit-note' | 'statement' | 'unknown';
  vendorName: string;
  vendorEmail?: string;
  vendorTaxId?: string;
  invoiceNumber: string;
  invoiceDate?: string; // ISO yyyy-mm-dd
  dueDate?: string; // ISO yyyy-mm-dd
  currency: string;
  subtotalCents?: number;
  taxCents?: number;
  totalCents: number;
  lineItems: LineItem[];
  poNumber?: string;
  /** For credit notes: the invoice number they apply to. */
  appliesTo?: string;
  payment: {
    /** Any 0x address written in the document. Shown, compared, NEVER used to pay. */
    walletAddress?: string;
    bankAccount?: string;
    notes?: string;
    /** The document claims payment details changed. */
    claimsNewDetails?: boolean;
  };
  /** Where each field was found in `IngestedDoc.text` (for evidence highlighting). */
  evidence: Partial<Record<EvidenceField, Span>>;
  engine: 'rules' | 'webllm' | 'endpoint';
  /** 0..1 — how many key fields were found and grounded in the source text. */
  confidence: number;
  /** Fields the model proposed that could not be found in the source text (dropped). */
  ungrounded: string[];
}

export type EvidenceField =
  | 'vendorName'
  | 'invoiceNumber'
  | 'invoiceDate'
  | 'dueDate'
  | 'totalCents'
  | 'walletAddress'
  | 'bankAccount'
  | 'vendorEmail'
  | 'appliesTo';

export type Severity = 'block' | 'review' | 'info';

export interface RiskFlag {
  code:
    | 'prompt-injection'
    | 'hidden-text'
    | 'payee-mismatch'
    | 'bank-details-change'
    | 'unknown-vendor'
    | 'lookalike-vendor'
    | 'duplicate-document'
    | 'duplicate-invoice'
    | 'already-paid'
    | 'amount-anomaly'
    | 'over-cap'
    | 'low-confidence'
    | 'credit-note-applied'
    | 'not-allowlisted'
    | 'due-soon';
  severity: Severity;
  title: string;
  /** Plain-language explanation for an AP clerk, no jargon. */
  detail: string;
  /** Quoted evidence, ideally with a span into the source text. */
  evidence?: { text: string; span?: Span; hidden?: boolean }[];
}

export interface VendorRecord {
  agentId: bigint;
  name: string;
  legalName: string;
  wallet: `0x${string}`;
  owner?: `0x${string}`;
  emailDomains: string[];
  taxId?: string;
  aliases: string[];
  description?: string;
  web?: string;
  /** Payment history from the ERC-8004 Reputation Registry (feedback written by treasuries on settlement). */
  history?: { count: number; averageCents: number };
}

export interface PayableLine {
  key: string; // docId
  invoice: ExtractedInvoice;
  vendor?: VendorRecord;
  /** Amount to pay after credit notes, in cents. */
  payableCents: number;
  flags: RiskFlag[];
  /** keccak256(abi.encode(uint256 vendorAgentId, string normalisedInvoiceNumber)) */
  invoiceHash?: `0x${string}`;
  ref: `0x${string}`;
  included: boolean;
  excludedReason?: string;
}
