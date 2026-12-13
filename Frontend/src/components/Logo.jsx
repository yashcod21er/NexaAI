// The NexaAI "N": two posts in the text colour, the stroke between them in the accent
export default function Logo({ size = 24, withName = false }) {
  return (
    <span className="logo">
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3 3h5v18H3zM16 3h5v18h-5z" fill="currentColor" />
        <path d="M3 3h5.800L21 21h-5.800z" fill="var(--accent)" />
      </svg>
      {withName && <span className="logo__name">NexaAI</span>}
    </span>
  );
}
