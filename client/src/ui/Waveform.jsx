import { useEffect, useRef } from "react";

export default function Waveform({ level = 0, active = false }) {
  const canvasRef = useRef(null);
  const historyRef = useRef(new Array(36).fill(0.06));

  useEffect(() => {
    const arr = historyRef.current;
    arr.shift();
    arr.push(active ? Math.max(0.08, Math.min(1, level * 2.2)) : 0.05);

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const w = canvas.width, h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const barW = Math.floor(w / arr.length) - 3;
    arr.forEach((v, i) => {
      const bh = Math.max(4, Math.round(v * (h - 8)));
      const x = i * (barW + 3) + 2;
      const y = Math.round((h - bh) / 2);
      ctx.fillStyle = active ? "#e59400" : "#cfdadd";
      ctx.beginPath();
      ctx.roundRect(x, y, barW, bh, 3);
      ctx.fill();
    });
  }, [level, active]);

  return (
    <canvas
      ref={canvasRef}
      width={320}
      height={52}
      style={{ width: "100%", maxWidth: 320, height: 52, display: "block", borderRadius: 10, background: "#f6f9fa", border: "1px solid var(--line)" }}
      aria-label={active ? "Live audio waveform" : "Idle audio waveform"}
    />
  );
}
