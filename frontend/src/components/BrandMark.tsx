/** Product mark: two converging approach paths meeting an amber runway bar. Shared by the site and the console. */
export function BrandMark({ size = 26, className = '' }: { size?: number; className?: string }) {
  return (
    <svg className={`brand-svg ${className}`} width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <path d="M4 6 C 12 8, 15 15, 16 24" stroke="currentColor" strokeWidth="2.4" fill="none" strokeLinecap="round" />
      <path d="M28 6 C 20 8, 17 15, 16 24" stroke="currentColor" strokeWidth="2.4" fill="none" strokeLinecap="round" opacity=".55" />
      <rect x="9" y="25.5" width="14" height="2.6" rx="1.3" fill="#f5b544" />
    </svg>
  );
}
