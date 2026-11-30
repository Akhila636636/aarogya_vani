export default function Logo({ inverted = false }) {
  const stroke = inverted ? "#ffffff" : "#0b5563";
  const accent = "#e59400";
  const text = inverted ? "#ffffff" : "#0f2b33";
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
      <svg width="36" height="36" viewBox="0 0 36 36" fill="none" aria-hidden="true">
        <path
          d="M6 10C6 7.79 7.79 6 10 6H22C24.21 6 26 7.79 26 10V18C26 20.21 24.21 22 22 22H13L8 27V22H10C7.79 22 6 20.21 6 18V10Z"
          stroke={stroke}
          strokeWidth="2.4"
          strokeLinejoin="round"
        />
        <path d="M12 14V14.01M16 11V17M20 12.5V15.5" stroke={accent} strokeWidth="2.6" strokeLinecap="round" />
        <path d="M29 11C30.5 13 30.5 17 29 19" stroke={stroke} strokeWidth="2.2" strokeLinecap="round" />
      </svg>
      <span style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: "1.25rem", color: text, letterSpacing: "-0.01em" }}>
        DischargeVoice
      </span>
    </span>
  );
}
