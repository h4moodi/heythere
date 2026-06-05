const videoElement = document.querySelector('.input_video');
const bgCanvas = document.getElementById('bgCanvas');
const mainCanvas = document.getElementById('mainCanvas');
const bgCtx = bgCanvas.getContext('2d');
const ctx = mainCanvas.getContext('2d');
let width = window.innerWidth;
let height = window.innerHeight;
let time = 0;
let lastTime = performance.now();

// Hand tracking
let currentHandData = [];
let leftPinchDist = 0.15;
let rightPinchDist = 0.15;
let smoothStemGrowth = 0.6;
let smoothBloomFactor = 0.5;
let lastPinchState = [false, false];
let started = false;

// Text state
let textOpacity = 0;

// Particles
let pollen = [];

// 3 lily clusters, each with multiple stems
const clusters = [
    {
        xRatio: 0.22,
        baseColor: '#d9c4c4', tipColor: '#f5ebeb', glowColor: '#f0dcdc', stemColor: '#3a6b4a',
        stems: [
            { offX: 0, scale: 0.70, bloomOff: 0 },
            { offX: -42, scale: 0.38, bloomOff: -0.40 },
            { offX: 38, scale: 0.34, bloomOff: -0.55 },
        ],
    },
    {
        xRatio: 0.50,
        baseColor: '#c45a7a', tipColor: '#e8a0b4', glowColor: '#e87894', stemColor: '#2d6b3e',
        stems: [
            { offX: 0, scale: 0.95, bloomOff: 0 },
            { offX: -48, scale: 0.48, bloomOff: -0.25 },
            { offX: 44, scale: 0.42, bloomOff: -0.45 },
        ],
    },
    {
        xRatio: 0.78,
        baseColor: '#a83860', tipColor: '#d47a96', glowColor: '#c85078', stemColor: '#2d6b3e',
        stems: [
            { offX: 0, scale: 0.75, bloomOff: 0 },
            { offX: -38, scale: 0.40, bloomOff: -0.35 },
            { offX: 36, scale: 0.36, bloomOff: -0.50 },
        ],
    },
];

// INITIALIZATION
function resize() {
    width = window.innerWidth;
    height = window.innerHeight;
    bgCanvas.width = width;
    bgCanvas.height = height;
    mainCanvas.width = width;
    mainCanvas.height = height;
}
window.addEventListener('resize', resize);
resize();

document.addEventListener('click', startExperience, { once: true });
document.addEventListener('touchstart', startExperience, { once: true });

function startExperience() {
    if (started) return;
    started = true;
    document.getElementById('startOverlay').classList.add('hidden');
    initMediaPipe();
    requestAnimationFrame(renderLoop);
}

// MATH
function getDist(p1, p2) {
    return Math.hypot(p1.x - p2.x, p1.y - p2.y);
}
function clamp(v, mn, mx) {
    return Math.min(Math.max(v, mn), mx);
}
function lerp(a, b, t) {
    return a + (b - a) * t;
}

// ============================================================
// LILY GEOMETRY
// ============================================================

function petalHalfWidth(t, maxW) {
    if (t <= 0 || t >= 1) return 0;
    return maxW * Math.pow(Math.sin(t * Math.PI), 0.6) * (1 - 0.28 * t * t);
}

function genPetal(cx, cy, angle, len, wRatio, bloom) {
    const up = -Math.PI / 2;
    const eff = lerp(up, angle, bloom);
    const maxW = len * wRatio;
    const seg = 22;
    const pts = [];
    for (let i = 0; i <= seg; i++) {
        const t = i / seg, d = t * len, hw = petalHalfWidth(t, maxW), p = eff + Math.PI / 2;
        pts.push({ x: cx + Math.cos(eff) * d + Math.cos(p) * hw, y: cy + Math.sin(eff) * d + Math.sin(p) * hw });
    }
    for (let i = seg; i >= 0; i--) {
        const t = i / seg, d = t * len, hw = petalHalfWidth(t, maxW), p = eff + Math.PI / 2;
        pts.push({ x: cx + Math.cos(eff) * d - Math.cos(p) * hw, y: cy + Math.sin(eff) * d - Math.sin(p) * hw });
    }
    return pts;
}

function drawPetal(pts, base, tip, glow, tx, ty) {
    ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.closePath();
    const g = ctx.createLinearGradient(pts[0].x, pts[0].y, tx, ty);
    g.addColorStop(0, base); g.addColorStop(1, tip);
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = glow; ctx.lineWidth = 1; ctx.shadowBlur = 12; ctx.shadowColor = glow;
    ctx.stroke(); ctx.shadowBlur = 0;
}

function drawStem(x1, y1, x2, y2, color) {
    const dy = y2 - y1;
    ctx.beginPath(); ctx.moveTo(x1, y1);
    ctx.bezierCurveTo(x1 - 18, y1 + dy * 0.33, x2 + 18, y2 - dy * 0.33, x2, y2);
    ctx.strokeStyle = color; ctx.lineWidth = 4; ctx.shadowBlur = 5; ctx.shadowColor = color;
    ctx.stroke(); ctx.shadowBlur = 0;
}

function drawStamens(cx, cy, count, len, bloom) {
    const spread = lerp(0.3, 1.0, bloom);
    for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2 * spread + time * 0.2;
        const ex = cx + Math.cos(a) * len, ey = cy + Math.sin(a) * len - 6 * (1 - bloom);
        ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(ex, ey);
        ctx.strokeStyle = '#a08060'; ctx.lineWidth = 1.2; ctx.stroke();
        ctx.beginPath(); ctx.arc(ex, ey, 2.5, 0, Math.PI * 2);
        ctx.fillStyle = '#e8973a'; ctx.shadowBlur = 8; ctx.shadowColor = '#e8973a';
        ctx.fill(); ctx.shadowBlur = 0;
    }
}

function drawOneLily(rootX, rootY, stemGrowth, bloom, scale, colors) {
    const maxH = height * 0.46 * scale;
    const stemH = maxH * stemGrowth;
    const sway = Math.sin(time * 0.5 + rootX * 0.007) * 10 * stemGrowth;
    const fx = rootX + sway, fy = rootY - stemH;

    drawStem(rootX, rootY, fx, fy, colors.stemColor);

    const stLen = (16 + 20 * bloom) * scale;
    drawStamens(fx, fy, 6, stLen, bloom);

    const petLen = (45 + 85 * Math.pow(bloom, 0.65)) * scale;
    const wRatio = 0.14 + 0.16 * bloom;
    const petalCount = 8;

    for (let i = 0; i < petalCount; i++) {
        const a = (i / petalCount) * Math.PI * 2 - Math.PI / 2;
        const flutter = Math.sin(time * 2.2 + i * 1.5 + rootX) * 0.05;
        const adjA = a + flutter;
        const pts = genPetal(fx, fy, adjA, petLen, wRatio, bloom);

        const up = -Math.PI / 2;
        const eff = lerp(up, adjA, bloom);
        const tx = fx + Math.cos(eff) * petLen, ty = fy + Math.sin(eff) * petLen;

        drawPetal(pts, colors.baseColor, colors.tipColor, colors.glowColor, tx, ty);

        // Subtle centre vein on inner petals
        if (i % 2 === 1) {
            ctx.beginPath(); ctx.moveTo(fx, fy);
            for (let s = 0; s <= 10; s++) {
                const t = s / 10, d = t * petLen * 0.8;
                ctx.lineTo(fx + Math.cos(eff) * d, fy + Math.sin(eff) * d);
            }
            ctx.strokeStyle = 'rgba(255,220,230,0.10)'; ctx.lineWidth = 0.6; ctx.stroke();
        }
    }

    // Core
    const pulse = 0.3 + 0.7 * Math.max(0, 1 - Math.abs(bloom - 0.5) * 2);
    ctx.beginPath(); ctx.arc(fx, fy, 5 * scale, 0, Math.PI * 2);
    ctx.fillStyle = '#fff5f5'; ctx.shadowBlur = 30 * pulse; ctx.shadowColor = colors.glowColor;
    ctx.fill(); ctx.shadowBlur = 0;
}

// ============================================================
// POLLEN PARTICLES
// ============================================================

function spawnPollen(cx, cy, count, color) {
    for (let i = 0; i < count; i++) {
        pollen.push({
            x: cx + (Math.random() - 0.5) * 50,
            y: cy + (Math.random() - 0.5) * 50,
            vx: (Math.random() - 0.5) * 0.6,
            vy: -0.3 - Math.random() * 0.6,
            life: 1,
            size: 1 + Math.random() * 2.5,
            color,
        });
    }
}

function updatePollen() {
    for (let i = pollen.length - 1; i >= 0; i--) {
        const p = pollen[i];
        p.x += p.vx; p.y += p.vy;
        p.life -= 0.006; p.vy -= 0.004;
        if (p.life <= 0 || p.y < -30) { pollen.splice(i, 1); continue; }
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fillStyle = p.color; ctx.globalAlpha = p.life * 0.5;
        ctx.shadowBlur = 8; ctx.shadowColor = p.color;
        ctx.fill(); ctx.shadowBlur = 0; ctx.globalAlpha = 1;
    }
}

// ============================================================
// TEXT
// ============================================================

function renderText() {
    if (textOpacity < 1) textOpacity = Math.min(1, textOpacity + 0.008);
    const yOff = Math.sin(time * 0.6) * 6;
    const y = height * 0.13 + yOff;
    const sz = Math.min(width * 0.075, 52);

    ctx.save();
    // Canvas is flipped by CSS scaleX(-1) for selfie mirror.
    // Un-flip so text reads correctly: translate origin to right edge, then mirror back.
    ctx.translate(width, 0);
    ctx.scale(-1, 1);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.globalAlpha = textOpacity;

    // Deep outer glow
    ctx.shadowBlur = 60;
    ctx.shadowColor = 'rgba(255, 120, 160, 0.5)';
    ctx.font = `${sz}px "Georgia", "Times New Roman", serif`;
    ctx.fillStyle = 'rgba(255, 245, 245, 0.3)';
    ctx.fillText("you're pretty", width / 2, y);

    // Main text
    ctx.shadowBlur = 30;
    ctx.shadowColor = '#ffa0b8';
    ctx.fillStyle = '#fff5f5';
    ctx.fillText("you're pretty", width / 2, y);

    // Sparkle dots around text
    for (let s = 0; s < 6; s++) {
        const sa = time * 0.8 + s * 1.05;
        const sd = sz * 2.4 + Math.sin(time * 0.5 + s) * 8;
        const sx = width / 2 + Math.cos(sa) * sd;
        const sy = y + Math.sin(sa) * sd * 0.3;
        const ss = 1.5 + Math.sin(time * 1.5 + s * 2) * 0.8;
        ctx.beginPath(); ctx.arc(sx, sy, ss, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255, 200, 220, 0.5)';
        ctx.shadowBlur = 15; ctx.shadowColor = '#ffa0b8';
        ctx.fill();
    }
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
    ctx.restore();
}

// ============================================================
// GESTURES
// ============================================================

function updateGestures() {
    const left = currentHandData.find(d => d.handedness === 'Left');
    const right = currentHandData.find(d => d.handedness === 'Right');
    leftPinchDist = left ? getDist(left.landmarks[4], left.landmarks[8]) : 0.1;
    rightPinchDist = right ? getDist(right.landmarks[4], right.landmarks[8]) : 0.1;

    const hands = currentHandData.map(d => d.landmarks);
    const thresh = 0.05;
    let hi = 0;
    for (const h of hands) { lastPinchState[hi] = getDist(h[4], h[8]) < thresh; hi++; }

    const tStem = clamp(rightPinchDist / 0.15, 0.1, 1.0);
    const tBloom = clamp(leftPinchDist / 0.15, 0, 1.0);
    smoothStemGrowth += (tStem - smoothStemGrowth) * 0.06;
    smoothBloomFactor += (tBloom - smoothBloomFactor) * 0.06;
}

// ============================================================
// RENDER LOOP
// ============================================================

function renderLoop(ts) {
    requestAnimationFrame(renderLoop);
    const dt = (ts - lastTime) / 1000;
    lastTime = ts; time += dt;

    updateGestures();

    // --- Background: shifting deep gradient ---
    const ht = time * 0.025;
    const h1 = (340 + Math.sin(ht) * 28) % 360;
    const h2 = (275 + Math.cos(ht * 0.65) * 35) % 360;
    const grad = bgCtx.createRadialGradient(
        width * 0.5, height * 0.35, 0,
        width * 0.5, height * 0.35, Math.max(width, height) * 0.85
    );
    grad.addColorStop(0, `hsla(${h1}, 65%, 18%, 1)`);
    grad.addColorStop(0.5, `hsla(${(h1 + h2) / 2}, 55%, 10%, 1)`);
    grad.addColorStop(1, `hsla(${h2}, 60%, 4%, 1)`);
    bgCtx.fillStyle = grad;
    bgCtx.fillRect(0, 0, width, height);

    // --- Square PIP webcam (bottom-right, above iPhone home bar) ---
    if (videoElement.readyState >= 2) {
        const s = Math.min(width, height) * 0.17;
        const pad = 12;
        const safeBtm = 28;
        const px = width - s - pad, py = height - s - safeBtm;
        bgCtx.save();
        bgCtx.translate(px + s, py);
        bgCtx.scale(-1, 1);
        bgCtx.drawImage(videoElement, 0, 0, s, s);
        bgCtx.restore();
        bgCtx.strokeStyle = 'rgba(255,255,255,0.12)';
        bgCtx.lineWidth = 1; bgCtx.strokeRect(px, py, s, s);
    }

    // --- Main canvas ---
    ctx.clearRect(0, 0, width, height);

    // --- "you're pretty" text ---
    renderText();

    // --- Render all lilies ---
    for (const cl of clusters) {
        const baseX = cl.xRatio * width;
        for (const st of cl.stems) {
            const x = baseX + st.offX;
            const b = Math.max(0, smoothBloomFactor + st.bloomOff);
            const g = Math.max(0.1, smoothStemGrowth + st.bloomOff * 0.5);
            drawOneLily(x, height, g, b, st.scale, cl);

            // Spawn pollen from main stems when blooming
            if (st.bloomOff === 0 && b > 0.3 && Math.random() < b * 0.08) {
                spawnPollen(x, height - height * 0.46 * st.scale * g, 2, cl.glowColor);
            }
        }
    }

    // --- Pollen particles (on main canvas, above flowers) ---
    updatePollen();
}

// ============================================================
// MEDIAPIPE
// ============================================================

function initMediaPipe() {
    const hands = new Hands({
        locateFile: (f) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${f}`,
    });
    hands.setOptions({ maxNumHands: 2, modelComplexity: 1, minDetectionConfidence: 0.7, minTrackingConfidence: 0.7 });
    hands.onResults((r) => {
        currentHandData = r.multiHandLandmarks
            ? r.multiHandLandmarks.map((lm, i) => ({
                  landmarks: lm,
                  handedness: r.multiHandedness ? r.multiHandedness[i].label : 'Unknown',
              }))
            : [];
    });
    new Camera(videoElement, {
        onFrame: async () => { await hands.send({ image: videoElement }); },
        width: 1280, height: 720, facingMode: 'user',
    }).start();
}
