const STEPS = ["Consent", "Record", "Review", "Approve"];

export default function StepProgress({ step = 0 }) {
  const ratio = (step + 1) / STEPS.length;
  return (
    <nav className="step-progress" aria-label="Consultation progress">
      <div className="step-progress__track">
        <div className="step-progress__fill" style={{ transform: `scaleX(${ratio})` }} />
      </div>
      <div className="step-progress__labels">
        {STEPS.map((label, i) => {
          const cls = i === step ? "step-progress__item--active" : i < step ? "step-progress__item--done" : "";
          return (
            <div key={label} className={`step-progress__item ${cls}`.trim()} aria-current={i === step ? "step" : undefined}>
              {i < step ? "✓ " : `${i + 1}. `}{label}
            </div>
          );
        })}
      </div>
    </nav>
  );
}
