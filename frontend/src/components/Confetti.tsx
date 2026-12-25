// One burst of confetti, drawn on a canvas that fills its positioned parent.
// Nothing at all for anyone whose system asks for reduced motion.

import { useEffect, useRef } from 'preact/hooks';

const COLORS = ['#c1272d', '#1b8a4b', '#1f5fa8', '#d9b44a', '#f2ead8']; // the tile palette
const PIECES = 260;
const GRAVITY = 900; // px/s²
const DRAG = 0.9; // share of speed lost per second
const LIFETIME_S = 7;

interface Piece {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  angle: number;
  spin: number;
}

// Two cannons in the lower corners, aimed up and inwards.
function launch(width: number, height: number): Piece[] {
  return Array.from({ length: PIECES }, (_, i) => {
    const fromLeft = i % 2 === 0;
    const angle = (Math.PI / 180) * (50 + Math.random() * 35);
    const speed = Math.sqrt(height) * (28 + Math.random() * 32);
    return {
      x: fromLeft ? 0 : width,
      y: height * 0.85,
      vx: Math.cos(angle) * speed * (fromLeft ? 1 : -1),
      vy: -Math.sin(angle) * speed,
      size: 7 + Math.random() * 8,
      color: COLORS[i % COLORS.length]!,
      angle: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * 12,
    };
  });
}

export function Confetti() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const { clientWidth: width, clientHeight: height } = canvas;
    canvas.width = width;
    canvas.height = height;
    const pieces = launch(width, height);
    const start = performance.now();
    let last = start;
    let frame = 0;

    function draw(now: number): void {
      // A background tab stops drawing; don't leap ahead when it returns.
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      ctx!.clearRect(0, 0, width, height);
      for (const p of pieces) {
        p.vy += GRAVITY * dt;
        p.vx *= 1 - DRAG * dt;
        p.vy *= 1 - DRAG * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.angle += p.spin * dt;
        ctx!.save();
        ctx!.translate(p.x, p.y);
        ctx!.rotate(p.angle);
        ctx!.fillStyle = p.color;
        // Squashing the height as it spins reads as a tumbling paper strip.
        const tumble = Math.abs(Math.cos(p.angle * 1.7));
        ctx!.fillRect(-p.size / 2, (-p.size * tumble) / 2, p.size, p.size * tumble);
        ctx!.restore();
      }
      const falling = pieces.some((p) => p.y < height + p.size);
      if (falling && now - start < LIFETIME_S * 1000) frame = requestAnimationFrame(draw);
      else ctx!.clearRect(0, 0, width, height);
    }
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, []);

  return <canvas class="confetti" ref={canvasRef} aria-hidden="true" />;
}
