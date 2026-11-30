import Logo from "./Logo.jsx";
import LoginIllustration from "./LoginIllustration.jsx";
import Waveform from "./Waveform.jsx";
import StepProgress from "./StepProgress.jsx";

export { Logo, LoginIllustration, Waveform, StepProgress };

export function Button({ variant = "default", className = "", children, ...props }) {
  const vClass = variant === "default" ? "" : `ui-btn--${variant}`;
  return (
    <button className={`ui-btn ${vClass} ${className}`.trim()} {...props}>
      {children}
    </button>
  );
}

export function Card({ className = "", children, ...props }) {
  return (
    <div className={`ui-card ${className}`.trim()} {...props}>
      {children}
    </div>
  );
}

export function Field({ id, label, error, className = "", ...props }) {
  return (
    <div className={`ui-field ${error ? "ui-field--error" : ""} ${className}`.trim()}>
      <input id={id} className="ui-field__input" placeholder=" " aria-invalid={!!error} {...props} />
      <label htmlFor={id} className="ui-field__label">{label}</label>
      {error && <div className="ui-field__error" role="alert">{error}</div>}
    </div>
  );
}

export function Chip({ children, className = "" }) {
  return <span className={`ui-chip ${className}`.trim()}>{children}</span>;
}

export function Badge({ tone = "neutral", children, className = "" }) {
  return <span className={`ui-badge ui-badge--${tone} ${className}`.trim()}>{children}</span>;
}

export function Banner({ tone = "info", children, className = "", ...props }) {
  return <div className={`ui-banner ui-banner--${tone} ${className}`.trim()} {...props}>{children}</div>;
}

export function Skeleton({ width = "100%", height = 20, className = "" }) {
  return <div className={`ui-skeleton ${className}`.trim()} style={{ width, height }} aria-hidden="true" />;
}

export function EmptyState({ title, description, action }) {
  return (
    <div className="ui-empty">
      <h3>{title}</h3>
      {description && <p className="m">{description}</p>}
      {action}
    </div>
  );
}
