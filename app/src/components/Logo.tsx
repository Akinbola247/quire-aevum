// Quire mark: a gathered quire of sheets (three offset rings, like page edges seen from the fore-edge)
// whose front sheet has a folded corner that becomes the tail of the Q.
export function QuireMark({ size = 36, title = 'Quire' }: { size?: number; title?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label={title}>
      <title>{title}</title>
      <g fill="none" strokeLinecap="round">
        <circle cx="25" cy="29" r="19" stroke="var(--ink, #1c1a16)" strokeOpacity=".22" strokeWidth="2.2" />
        <circle cx="28" cy="29" r="19" stroke="var(--ink, #1c1a16)" strokeOpacity=".45" strokeWidth="2.2" />
        <circle cx="31" cy="29" r="19" stroke="var(--ink, #1c1a16)" strokeWidth="4.2" />
      </g>
      {/* folded corner = Q tail */}
      <path d="M38 40 L56 58 L44 58 Z" fill="var(--accent, #1f4d3a)" />
      <path d="M38 40 L44 58" stroke="var(--paper, #f3eee3)" strokeWidth="1.6" />
    </svg>
  );
}

export function Wordmark() {
  return (
    <span className="brand" aria-label="Quire">
      <QuireMark size={38} />
      <span>
        <span className="word">Quire</span>
        <small>Accounts payable desk</small>
      </span>
    </span>
  );
}

/** SVG filter that gives rubber stamps an inked, slightly broken edge. Mounted once. */
export function StampFilter() {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
      <filter id="ink-rough">
        <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="7" result="n" />
        <feDisplacementMap in="SourceGraphic" in2="n" scale="1.6" xChannelSelector="R" yChannelSelector="G" result="d" />
        <feComponentTransfer in="n" result="mask">
          <feFuncA type="discrete" tableValues="1 1 1 0.55 1 1 1 1" />
        </feComponentTransfer>
        <feComposite in="d" in2="mask" operator="in" />
      </filter>
    </svg>
  );
}
