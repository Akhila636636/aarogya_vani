import { useEffect, useRef, useState } from "react";

export const prefersReducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

export function withViewTransition(fn) {
  if (typeof document !== "undefined" && typeof document.startViewTransition === "function" && !prefersReducedMotion()) {
    return document.startViewTransition(fn);
  }
  return fn();
}

export function useMinLoading(isLoading, minMs = 200) {
  const [show, setShow] = useState(isLoading);
  const startRef = useRef(isLoading ? Date.now() : 0);

  useEffect(() => {
    if (isLoading) {
      startRef.current = Date.now();
      setShow(true);
      return;
    }
    const elapsed = Date.now() - startRef.current;
    const wait = Math.max(0, minMs - elapsed);
    if (wait === 0) {
      setShow(false);
      return;
    }
    const t = setTimeout(() => setShow(false), wait);
    return () => clearTimeout(t);
  }, [isLoading, minMs]);

  return show;
}
