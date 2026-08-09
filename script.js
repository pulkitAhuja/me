const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

/* ---------------------------------------------------------------------------
   Spring — Apple's model: a damping ratio (how much it overshoots) and a
   response (roughly, seconds to reach the target). Not a duration: the settle
   time emerges from the physics.

   Integrated by hand rather than expressed as a CSS transition so it is
   interruptible: re-targeting mid-flight keeps the current value *and* the
   current velocity, so a gesture can grab a moving panel and reverse it with no
   jump and no velocity "brick wall".
   --------------------------------------------------------------------------- */
function createSpring(onUpdate, onRest) {
    let value = 0, velocity = 0, target = 0, damping = 1, omega = 0;
    let frame = 0, last = 0;

    function step(now) {
        const dt = Math.min((now - last) / 1000, 1 / 30);
        last = now;

        // Sub-step so the integration stays stable on slow frames.
        const count = Math.max(1, Math.ceil(dt * 240));
        const h = dt / count;
        for (let i = 0; i < count; i++) {
            const accel = -(omega * omega) * (value - target) - 2 * damping * omega * velocity;
            velocity += accel * h;
            value += velocity * h;
        }

        if (Math.abs(value - target) < 0.15 && Math.abs(velocity) < 0.15) {
            value = target;
            velocity = 0;
            frame = 0;
            onUpdate(value);
            if (onRest) onRest(value);
            return;
        }

        onUpdate(value);
        frame = requestAnimationFrame(step);
    }

    return {
        get value() { return value; },
        // Take the live on-screen value; the caller now owns it (a grab).
        stop() {
            cancelAnimationFrame(frame);
            frame = 0;
            velocity = 0;
            return value;
        },
        set(next) {
            cancelAnimationFrame(frame);
            frame = 0;
            value = next;
            velocity = 0;
            onUpdate(value);
            if (onRest) onRest(value);
        },
        to(next, { damping: d = 1, response = 0.4, velocity: handoff } = {}) {
            target = next;
            damping = d;
            omega = (2 * Math.PI) / response;
            if (handoff !== undefined) velocity = handoff;   // seam-free gesture handoff
            if (!frame) {
                last = performance.now();
                frame = requestAnimationFrame(step);
            }
        },
    };
}

// Where a flick would come to rest — the exponential-decay projection Apple
// ships in the Designing Fluid Interfaces sample, not the v²/2a textbook form.
const projectMomentum = (velocity, decelerationRate = 0.998) =>
    (velocity / 1000) * decelerationRate / (1 - decelerationRate);

// Progressive resistance past a boundary: the further out, the less it follows.
const rubberband = (overshoot, dimension, constant = 0.55) =>
    (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));

/* ---------------------------------------------------------------------------
   Mobile navigation — a drawer you can actually grab.

   Closed sits at x = width, open at x = 0. A drag tracks the finger 1:1 from
   wherever it was grabbed, rubber-bands when pulled past open, and on release
   projects its own momentum to pick a side, then hands the release velocity to
   the spring so there is no visible seam between dragging and animating.
   --------------------------------------------------------------------------- */
(function () {
    const panel = document.getElementById("sideNav");
    const scrim = document.getElementById("navScrim");
    const openBtn = document.getElementById("openNav");
    const closeBtn = document.getElementById("closeNav");
    if (!panel || !scrim || !openBtn || !closeBtn) return;

    let width = 256;
    let isOpen = false;
    let started = false;
    let renderedX = 0;
    let restorePoint = null;

    const spring = createSpring(render, onRest);

    function render(x) {
        renderedX = x;
        panel.style.transform = "translate3d(" + x + "px, 0, 0)";
        // Scrim tracks the drag continuously — feedback during the gesture, not
        // just at the end.
        scrim.style.opacity = String(1 - Math.min(Math.max(x / width, 0), 1));
    }

    function onRest(x) {
        if (x < width / 2) return;
        scrim.classList.remove("is-active");
        panel.setAttribute("inert", "");
        restorePoint = null;
    }

    function openNav() {
        if (isOpen) return;
        isOpen = true;
        width = panel.offsetWidth || width;
        // The spring only learns the resting position once the panel has a
        // measurable width — it is display:none above the lg breakpoint.
        if (!started) {
            started = true;
            spring.set(width);
        }
        // Where focus goes back to on close — the trigger, unless something
        // more specific had it.
        restorePoint = document.activeElement instanceof HTMLElement
            && document.activeElement !== document.body
            ? document.activeElement
            : openBtn;
        panel.removeAttribute("inert");
        scrim.classList.add("is-active");
        openBtn.setAttribute("aria-expanded", "true");

        if (reduceMotion.matches) spring.set(0);
        // No bounce: nothing physical preceded this, it came from a tap.
        else spring.to(0, { damping: 1, response: 0.4 });

        closeBtn.focus({ preventScroll: true });
    }

    function closeNav(velocity) {
        if (!isOpen) return;
        isOpen = false;
        openBtn.setAttribute("aria-expanded", "false");
        // Focus must leave before `inert` lands on the panel at rest. If it was
        // never in the panel, leave it where the user put it.
        if (panel.contains(document.activeElement)) {
            (restorePoint || openBtn).focus({ preventScroll: true });
        }
        restorePoint = null;

        if (reduceMotion.matches) spring.set(width);
        else spring.to(width, { damping: velocity ? 0.8 : 1, response: 0.3, velocity });
    }

    openBtn.addEventListener("click", openNav);
    closeBtn.addEventListener("click", () => closeNav());
    scrim.addEventListener("click", () => closeNav());
    panel.querySelectorAll("a").forEach((link) => link.addEventListener("click", () => closeNav()));
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && isOpen) closeNav();
    });

    /* --- Drag ------------------------------------------------------------ */
    let pointerId = null;
    let grabX = 0, grabValue = 0, dragging = false, suppressClick = false;
    let samples = [];

    panel.addEventListener("pointerdown", (event) => {
        if (event.button !== 0 || pointerId !== null || reduceMotion.matches) return;
        pointerId = event.pointerId;
        // A new gesture starts clean: the previous gesture's click, if there
        // was one, has already fired by now.
        suppressClick = false;
        grabX = event.clientX;
        // Start from the live on-screen value, so grabbing mid-animation is seamless.
        grabValue = spring.stop();
        dragging = false;
        samples = [{ x: event.clientX, t: event.timeStamp }];
    });

    panel.addEventListener("pointermove", (event) => {
        if (event.pointerId !== pointerId) return;
        const dx = event.clientX - grabX;

        // ~10px of hysteresis before committing to a drag, so taps stay taps.
        if (!dragging) {
            if (Math.abs(dx) < 10) return;
            dragging = true;
            // Capture keeps tracking alive once the finger leaves the panel.
            try { panel.setPointerCapture(pointerId); } catch (_) { /* no live pointer */ }
            panel.classList.add("is-dragging");
        }

        samples.push({ x: event.clientX, t: event.timeStamp });
        if (samples.length > 6) samples.shift();

        // Respect the grab offset; resist rather than hard-stop past open.
        const x = grabValue + dx;
        render(x < 0 ? -rubberband(-x, width) : x);
    });

    function endDrag(event) {
        if (event.pointerId !== pointerId) return;
        pointerId = null;
        if (!dragging) return;
        dragging = false;
        panel.classList.remove("is-dragging");
        // Swallow only the click this drag is about to synthesise. The click
        // dispatches before the next macrotask, so releasing the flag here
        // keeps a later keyboard Enter (which fires no pointer events) working.
        suppressClick = true;
        setTimeout(() => { suppressClick = false; }, 0);

        // Velocity over the tail of the gesture, in px/s.
        const first = samples[0];
        const last = samples[samples.length - 1];
        const elapsed = (last.t - first.t) / 1000;
        const velocity = elapsed > 0 ? (last.x - first.x) / elapsed : 0;

        // Snap to whichever side the flick is actually heading for — the
        // projected resting point, not the release point.
        if (renderedX + projectMomentum(velocity) > width / 2) closeNav(velocity);
        else {
            isOpen = true;
            spring.to(0, { damping: 0.8, response: 0.3, velocity });
        }
    }

    panel.addEventListener("pointerup", endDrag);
    panel.addEventListener("pointercancel", endDrag);
    // A drag that ends on a link must not also navigate.
    panel.addEventListener("click", (event) => {
        if (!suppressClick) return;
        suppressClick = false;
        event.preventDefault();
        event.stopPropagation();
    }, true);

    window.addEventListener("resize", () => {
        width = panel.offsetWidth || width;
        if (!isOpen) spring.set(width);
    });
})();

/* ---------------------------------------------------------------------------
   Scroll edge — the header only materializes into glass once content is
   actually running underneath it, and separates with a soft fade rather than a
   1px rule.
   --------------------------------------------------------------------------- */
(function () {
    const header = document.querySelector(".glass-nav");
    if (!header) return;
    let queued = false;
    const sync = () => {
        queued = false;
        header.classList.toggle("is-scrolled", window.scrollY > 8);
    };
    addEventListener("scroll", () => {
        if (queued) return;
        queued = true;
        requestAnimationFrame(sync);
    }, { passive: true });
    sync();
})();

/* ---------------------------------------------------------------------------
   Jumping to Contact lands on the social icons — one short, staggered pop that
   confirms arrival. Feedback earns its place by being brief; a six-second pulse
   just trains you to ignore it.
   --------------------------------------------------------------------------- */
(function () {
    const contact = document.getElementById("contact");
    if (!contact || typeof gsap === "undefined") return;
    document.querySelectorAll('a[href="#contact"]').forEach((link) =>
        link.addEventListener("click", () => {
            if (reduceMotion.matches) return;
            gsap.fromTo(
                contact.querySelectorAll("a"),
                { scale: 1 },
                {
                    scale: 1.22, duration: 0.42, ease: "back.out(3)", stagger: 0.04,
                    yoyo: true, repeat: 1, overwrite: true,
                    // Hand the transform back to CSS, or the leftover inline
                    // style would outrank `.press:active` from here on.
                    clearProps: "transform",
                }
            );
        })
    );
})();

// Hero role text — matrix-style scramble/decode effect
const phrases = [
    "AI Engineer.",
    "Agent Builder.",
    "Full-Stack Dev.",
    "Designer.",
    "Innovator.",
];
const scrambleEl = document.getElementById("scramble");

if (scrambleEl && !reduceMotion.matches) {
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

// Futuristic background — a synthwave scene (perspective grid, twinkling
// starfield and a soft horizon glow) on a full-viewport canvas. GSAP drives the
// frame loop via its ticker and smooths the vanishing-point parallax (quickTo).
// Kept low-opacity in CSS so it recedes behind the content.
(function () {
    const canvas = document.getElementById("synth-canvas");
    if (!canvas || typeof gsap === "undefined") return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reduce = reduceMotion.matches;
    let w = 0, h = 0, dpr = 1, stars = [];
    const parallax = { x: 0 }; // eased horizontal offset of the vanishing point

    function resize() {
        dpr = Math.min(window.devicePixelRatio || 1, 2);
        w = window.innerWidth;
        h = window.innerHeight;
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function seedStars() {
        stars = Array.from({ length: 120 }, () => ({
            x: Math.random(), y: Math.random(), r: Math.random() * 1.3 + 0.3,
            tw: Math.random() * 6.28, sp: 0.5 + Math.random() * 1.6,
        }));
    }

    function draw(t) {
        const hy = h * 0.72;                   // horizon sits low, clear of the hero
        const vp = w / 2 + parallax.x;         // vanishing point (parallax offset)
        ctx.clearRect(0, 0, w, h);

        // Starfield — twinkling points in the sky above the horizon
        for (const st of stars) {
            const a = 0.25 + 0.55 * Math.abs(Math.sin(t * st.sp + st.tw));
            ctx.fillStyle = "rgba(226, 232, 240, " + (a * 0.6) + ")";
            ctx.fillRect(st.x * w, st.y * (hy - 20), st.r, st.r);
        }

        // Horizon haze where the floor meets the sky
        const hg = ctx.createLinearGradient(0, hy - 70, 0, hy + 3);
        hg.addColorStop(0, "rgba(249, 115, 22, 0)");
        hg.addColorStop(1, "rgba(249, 115, 22, 0.28)");
        ctx.fillStyle = hg; ctx.fillRect(0, hy - 70, w, 73);

        // Perspective grid floor — converging verticals + scrolling horizontals
        ctx.lineWidth = 1;
        ctx.strokeStyle = "rgba(249, 115, 22, 0.3)";
        for (let i = -15; i <= 15; i++) {
            const x = vp + i * (w / 15);
            ctx.beginPath(); ctx.moveTo(vp + (x - vp) * 0.04, hy); ctx.lineTo(x, h); ctx.stroke();
        }
        const off = (t * 0.4) % 1;
        for (let i = 0; i < 20; i++) {
            const f = (i + off) / 20;
            const yy = hy + (h - hy) * (f * f);
            ctx.strokeStyle = "rgba(249, 115, 22, " + (0.05 + 0.3 * f) + ")";
            ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(w, yy); ctx.stroke();
        }
    }

    resize();
    seedStars();
    draw(0); // initial paint (also the static frame for reduced-motion)
    if (reduce) return;

    // GSAP: smoothed vanishing-point parallax toward the cursor.
    const setPara = gsap.quickTo(parallax, "x", { duration: 1.1, ease: "power3" });
    window.addEventListener("pointermove", (e) => setPara((e.clientX / window.innerWidth - 0.5) * 60));

    // Drive the render loop with GSAP's ticker; pause it when the tab is hidden.
    const render = () => draw(gsap.ticker.time);
    gsap.ticker.add(render);

    let resizeTimer;
    window.addEventListener("resize", () => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => { resize(); seedStars(); }, 150);
    });
    document.addEventListener("visibilitychange", () => {
        if (document.hidden) gsap.ticker.remove(render);
        else gsap.ticker.add(render);
    });
})();
