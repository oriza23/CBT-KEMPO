export default function CbtLoginGrid() {
  return (
    <div
      className="pointer-events-none absolute inset-x-0 bottom-0 h-[45%] opacity-[0.35]"
      aria-hidden="true"
    >
      <svg
        className="h-full w-full"
        viewBox="0 0 1440 320"
        preserveAspectRatio="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <pattern
            id="cbt-login-grid"
            width="48"
            height="48"
            patternUnits="userSpaceOnUse"
          >
            <path
              d="M 48 0 L 0 0 0 48"
              fill="none"
              stroke="#94a3b8"
              strokeWidth="0.5"
            />
            <circle cx="24" cy="24" r="1.25" fill="#64748b" opacity="0.45" />
          </pattern>
        </defs>
        <rect width="1440" height="320" fill="url(#cbt-login-grid)" />
        <path
          d="M0,240 C240,180 480,280 720,220 C960,160 1200,260 1440,200 L1440,320 L0,320 Z"
          fill="#e2e8f0"
          opacity="0.4"
        />
      </svg>
    </div>
  );
}