export default function LoginIllustration() {
  return (
    <svg viewBox="0 0 420 240" width="100%" style={{ maxWidth: 420, height: "auto", display: "block" }} role="img" aria-label="Doctor and patient speaking with a calm sound wave">
      <rect x="0" y="0" width="420" height="240" rx="18" fill="#f6f9fa" />
      {/* Animated sound wave behind */}
      <g className="wave-anim">
        <path d="M40 120 Q95 75 150 120 T260 120 T380 120" stroke="#0b5563" strokeOpacity="0.22" strokeWidth="4" fill="none" strokeLinecap="round" />
        <path d="M55 120 Q105 90 155 120 T255 120 T365 120" stroke="#e59400" strokeOpacity="0.38" strokeWidth="3" fill="none" strokeLinecap="round" />
      </g>
      {/* Doctor figure (left) */}
      <circle cx="135" cy="92" r="24" fill="#eaf4f6" stroke="#0b5563" strokeWidth="2.5" />
      <path d="M95 190 C95 150 175 150 175 190" fill="#ffffff" stroke="#0b5563" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M123 156 V174 M147 156 V174" stroke="#0b5563" strokeWidth="2.2" strokeLinecap="round" />
      {/* Patient figure (right) */}
      <circle cx="285" cy="96" r="22" fill="#fff6e0" stroke="#e59400" strokeWidth="2.5" />
      <path d="M248 190 C248 154 322 154 322 190" fill="#ffffff" stroke="#e59400" strokeWidth="2.5" strokeLinecap="round" />
      {/* Connection speech arc */}
      <path d="M175 88 Q210 66 245 88" stroke="#0b5563" strokeWidth="2.5" strokeDasharray="5 5" fill="none" strokeLinecap="round" />
    </svg>
  );
}
