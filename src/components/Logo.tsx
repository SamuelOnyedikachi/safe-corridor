export function Logo({ className = "", compactOnMobile = false }: { className?: string; light?: boolean; compactOnMobile?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-2 font-semibold ${className}`}>
      <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden>
        <rect width="32" height="32" rx="8" fill="#0B1426" />
        <path d="M6 24 C 12 18, 13 12, 26 8" stroke="#22314D" strokeWidth="7" fill="none" strokeLinecap="round" />
        <path d="M6 24 C 12 18, 13 12, 26 8" stroke="#1FA45B" strokeWidth="2.4" fill="none" strokeLinecap="round" />
        <path d="M19 13 l5 -2 -2 5 -1 -2z" fill="#F4F6F8" />
      </svg>
      <span className={`text-snow ${compactOnMobile ? "hidden md:inline" : ""}`}>Safe Corridor</span>
    </span>
  );
}
