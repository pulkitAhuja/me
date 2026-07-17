// Mobile side navigation
const sideNav = document.getElementById("sideNav");
const showNav = () => sideNav.classList.remove("translate-x-full");
const hideNav = () => sideNav.classList.add("translate-x-full");

document.getElementById("openNav").addEventListener("click", showNav);
document.getElementById("closeNav").addEventListener("click", hideNav);
document.querySelectorAll("#sideNav a").forEach((link) => link.addEventListener("click", hideNav));
document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") hideNav();
});

// Pulse the social icons whenever a Contact link is clicked
const contact = document.getElementById("contact");
document.querySelectorAll('a[href="#contact"]').forEach((link) =>
    link.addEventListener("click", () => {
        contact.classList.add("animate-pulse");
        setTimeout(() => contact.classList.remove("animate-pulse"), 6000);
    })
);

// Hero role text — matrix-style scramble/decode effect
const phrases = [
    "AI Engineer.",
    "Agent Builder.",
    "Full-Stack Dev.",
    "Designer.",
    "Innovator.",
];
const scrambleEl = document.getElementById("scramble");

if (scrambleEl && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    const glyphs = "!<>-_\\/[]{}=+*^?#________";

    class TextScramble {
        constructor(el) {
            this.el = el;
            this.update = this.update.bind(this);
        }
        setText(newText) {
            const oldText = this.el.textContent;
            const length = Math.max(oldText.length, newText.length);
            const done = new Promise((resolve) => (this.resolve = resolve));
            this.queue = [];
            for (let i = 0; i < length; i++) {
                const from = oldText[i] || "";
                const to = newText[i] || "";
                const start = Math.floor(Math.random() * 40);
                const end = start + Math.floor(Math.random() * 40);
                this.queue.push({ from, to, start, end, char: "" });
            }
            cancelAnimationFrame(this.frameRequest);
            this.frame = 0;
            this.update();
            return done;
        }
        update() {
            let output = "";
            let complete = 0;
            for (const item of this.queue) {
                if (this.frame >= item.end) {
                    complete++;
                    output += item.to;
                } else if (this.frame >= item.start) {
                    if (!item.char || Math.random() < 0.28) {
                        item.char = glyphs[Math.floor(Math.random() * glyphs.length)];
                    }
                    output += `<span class="dud">${item.char}</span>`;
                } else {
                    output += item.from;
                }
            }
            this.el.innerHTML = output;
            if (complete === this.queue.length) {
                this.resolve();
            } else {
                this.frameRequest = requestAnimationFrame(this.update);
                this.frame++;
            }
        }
    }

    const fx = new TextScramble(scrambleEl);
    let index = 0;
    const cycle = () => {
        fx.setText(phrases[index]).then(() => setTimeout(cycle, 2200));
        index = (index + 1) % phrases.length;
    };
    cycle();
}

// Futuristic background — a drifting particle / neural-network mesh on a full-viewport canvas
(function () {
    const canvas = document.getElementById("bg-canvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const ACCENT = "249, 115, 22"; // orange-500
    const LIGHT = "148, 163, 184"; // slate — cool, "futuristic" tint
    const LINK_DIST = 132; // px within which two nodes connect
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let w = 0, h = 0, dpr = 1, nodes = [], raf = null;
    const mouse = { x: null, y: null };

    function resize() {
        dpr = Math.min(window.devicePixelRatio || 1, 2);
        w = window.innerWidth;
        h = window.innerHeight;
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function seed() {
        const count = Math.min(120, Math.max(36, Math.round((w * h) / 15000)));
        nodes = [];
        for (let i = 0; i < count; i++) {
            nodes.push({
                x: Math.random() * w,
                y: Math.random() * h,
                vx: (Math.random() - 0.5) * 0.32,
                vy: (Math.random() - 0.5) * 0.32,
                r: Math.random() * 1.4 + 0.7,
                accent: Math.random() < 0.22,
            });
        }
    }

    function draw() {
        ctx.clearRect(0, 0, w, h);

        for (const p of nodes) {
            p.x += p.vx;
            p.y += p.vy;
            if (p.x <= 0 || p.x >= w) p.vx *= -1;
            if (p.y <= 0 || p.y >= h) p.vy *= -1;

            if (mouse.x !== null) {
                const dx = p.x - mouse.x, dy = p.y - mouse.y;
                const dist = Math.hypot(dx, dy);
                if (dist < 150 && dist > 0.001) {
                    const push = ((150 - dist) / 150) * 0.7;
                    p.x += (dx / dist) * push;
                    p.y += (dy / dist) * push;
                }
            }
        }

        for (let i = 0; i < nodes.length; i++) {
            for (let j = i + 1; j < nodes.length; j++) {
                const a = nodes[i], b = nodes[j];
                const dist = Math.hypot(a.x - b.x, a.y - b.y);
                if (dist < LINK_DIST) {
                    const alpha = (1 - dist / LINK_DIST) * 0.35;
                    ctx.strokeStyle = `rgba(${a.accent || b.accent ? ACCENT : LIGHT}, ${alpha})`;
                    ctx.lineWidth = 1;
                    ctx.beginPath();
                    ctx.moveTo(a.x, a.y);
                    ctx.lineTo(b.x, b.y);
                    ctx.stroke();
                }
            }
        }

        for (const p of nodes) {
            ctx.beginPath();
            ctx.fillStyle = `rgba(${p.accent ? ACCENT : LIGHT}, ${p.accent ? 0.85 : 0.6})`;
            ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
            ctx.fill();
        }
    }

    function loop() {
        draw();
        raf = requestAnimationFrame(loop);
    }
    function start() { if (!raf && !reduce) loop(); }
    function stop() { if (raf) { cancelAnimationFrame(raf); raf = null; } }

    resize();
    seed();
    draw(); // paint an initial frame (also the static frame for reduced-motion)
    start();

    let resizeTimer;
    window.addEventListener("resize", () => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => { resize(); seed(); draw(); }, 150);
    });
    window.addEventListener("pointermove", (e) => { mouse.x = e.clientX; mouse.y = e.clientY; });
    window.addEventListener("pointerleave", () => { mouse.x = mouse.y = null; });
    document.addEventListener("visibilitychange", () => (document.hidden ? stop() : start()));
})();
