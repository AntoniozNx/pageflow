// Lightweight UI Sound Feedback & Subtle Visual Celebration Helper for PageFlow
(function () {
  const DocSound = (() => {
    let ctx = null;
    let enabled = true;

    function ensureCtx() {
      if (!ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) ctx = new AudioCtx();
      }
      if (ctx && ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      return ctx;
    }

    function tone(freq, dur = 0.08, gain = 0.06, type = 'sine', delay = 0) {
      if (!enabled) return;
      try {
        const c = ensureCtx();
        if (!c) return;
        const t0 = c.currentTime + delay;
        const osc = c.createOscillator();
        const g = c.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, t0);
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        osc.connect(g);
        g.connect(c.destination);
        osc.start(t0);
        osc.stop(t0 + dur + 0.015);
      } catch (_) {}
    }

    return {
      setEnabled: val => { enabled = val !== false; },
      isEnabled: () => enabled,
      playClick: () => tone(580, 0.04, 0.035, 'triangle'),
      playSuccess: () => {
        tone(523.25, 0.09, 0.06, 'triangle', 0);
        tone(659.25, 0.09, 0.06, 'triangle', 0.07);
        tone(783.99, 0.16, 0.07, 'sine', 0.14);
      }
    };
  })();

  const DocFX = (() => {
    let fxCanvas = null;
    let fxCtx = null;
    let particles = [];
    let animId = null;

    function ensureCanvas() {
      if (!fxCanvas) {
        fxCanvas = document.createElement('canvas');
        fxCanvas.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:9500;';
        document.body.appendChild(fxCanvas);
        fxCtx = fxCanvas.getContext('2d');
        const resize = () => {
          fxCanvas.width = window.innerWidth;
          fxCanvas.height = window.innerHeight;
        };
        resize();
        window.addEventListener('resize', resize);
      }
    }

    function burstConfetti(originEl) {
      ensureCanvas();
      let cx = window.innerWidth * 0.5;
      let cy = window.innerHeight * 0.4;
      if (originEl && originEl.getBoundingClientRect) {
        const r = originEl.getBoundingClientRect();
        cx = r.left + r.width / 2;
        cy = r.top + r.height / 2;
      }

      const palette = ['#06b6d4', '#10b981', '#3b82f6', '#8b5cf6', '#f59e0b'];
      for (let i = 0; i < 36; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 3 + Math.random() * 7;
        particles.push({
          x: cx,
          y: cy,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 2.5,
          size: 4 + Math.random() * 5,
          color: palette[i % palette.length],
          rot: Math.random() * Math.PI,
          vrot: (Math.random() - 0.5) * 0.22,
          life: 1,
          decay: 0.018 + Math.random() * 0.01
        });
      }

      if (!animId) {
        const tick = () => {
          fxCtx.clearRect(0, 0, fxCanvas.width, fxCanvas.height);
          particles = particles.filter(p => p.life > 0);
          for (const p of particles) {
            p.x += p.vx;
            p.y += p.vy;
            p.vy += 0.2;
            p.rot += p.vrot;
            p.life -= p.decay;
            fxCtx.save();
            fxCtx.globalAlpha = Math.max(0, p.life);
            fxCtx.translate(p.x, p.y);
            fxCtx.rotate(p.rot);
            fxCtx.fillStyle = p.color;
            fxCtx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.65);
            fxCtx.restore();
          }
          if (particles.length > 0) {
            animId = requestAnimationFrame(tick);
          } else {
            animId = null;
            fxCtx.clearRect(0, 0, fxCanvas.width, fxCanvas.height);
          }
        };
        animId = requestAnimationFrame(tick);
      }
    }

    return { burstConfetti };
  })();

  window.DocSound = DocSound;
  window.DocFX = DocFX;
})();
