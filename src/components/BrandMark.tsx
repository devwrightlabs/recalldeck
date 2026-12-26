export function BrandMark({ size = 36 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect
        x="6"
        y="14"
        width="40"
        height="44"
        rx="10"
        fill="#E0E7FF"
        stroke="#4F46E5"
        strokeWidth="3"
      />
      <rect x="18" y="6" width="40" height="44" rx="10" fill="#4F46E5" />
      <path
        d="M38 17L41.5 25.5L50 29L41.5 32.5L38 41L34.5 32.5L26 29L34.5 25.5L38 17Z"
        fill="#FFFFFF"
      />
    </svg>
  );
}
