// The flat shapes behind a screen; src/shapes.css places and colours them
export default function Shapes({ layout }) {
  return (
    <div className={`shapes shapes--${layout}`} aria-hidden="true">
      <svg className="shape shape--n" viewBox="0 0 100 100">
        <path d="M0 0h27v100H0zM73 0h27v100H73z" fill="var(--shape-n)" />
        <path d="M0 0h31l69 100H69z" fill="var(--shape-n2)" />
      </svg>
      <svg className="shape shape--a" viewBox="0 0 150 118">
        <path d="M24 0h102a24 24 0 0 1 24 24v46a24 24 0 0 1-24 24H36L0 118V24A24 24 0 0 1 24 0z" fill="var(--shape-a)" />
        <path d="M30 32h90M30 56h56" stroke="var(--shape-line)" strokeWidth="8" strokeLinecap="round" />
      </svg>
      <svg className="shape shape--b" viewBox="0 0 150 118">
        <path d="M126 0H24A24 24 0 0 0 0 24v46a24 24 0 0 0 24 24h90l36 24V24A24 24 0 0 0 126 0z" fill="var(--shape-b)" />
        <path d="M43 47h.1M75 47h.1M107 47h.1" stroke="var(--shape-line)" strokeWidth="15" strokeLinecap="round" />
      </svg>
      <svg className="shape shape--c" viewBox="0 0 10 10">
        <circle cx="5" cy="5" r="5" fill="var(--shape-c)" />
      </svg>
      <svg className="shape shape--d" viewBox="0 0 10 10">
        <circle cx="5" cy="5" r="5" fill="var(--shape-c)" />
      </svg>
    </div>
  );
}
