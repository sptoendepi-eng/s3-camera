// S3 tape engine: a real VHS signal path, not an overlay.
// Three steps, in the order a camcorder and a VCR do them:
//   1. s3TapeIn    camera head: exposure, blown whites, then split into brightness (Y) and colour (I, Q)
//   2. s3TapeDeck  the tape: each part gets its own narrow bandwidth, late colour, tape noise, interlaced fields
//   3. s3TapeOut   playback: wobbly line timing, sharpening, dropouts, head switching, then back to RGB
// Written in the same dialect as s3core.js, so it can move to the iPhone app's Metal wrapper.
// The tape is a grid of 1152 samples by 768 lines on a wide picture.
window.S3_TAPE = `
struct S3Tape {
    float cols, rows;      // samples per line, lines per picture
    float tick, seed;      // field number, this shot's seed
    float cut;             // brightness bandwidth, in cycles per sample
    float blurC, lateC;    // colour smear (samples) and how late colour arrives (samples)
    float noise, noiseC;   // tape noise in brightness and colour
    float hue;             // colour phase wander per line
    float edge;            // playback sharpening
    float wobble, tear;    // line timing, height of the torn strip (share of the picture)
    float drop;            // chance of a dropout
    float lift, sat;       // black level, colour amount
    float glow, flash, vignette, smear;
    float weave;           // how much of the other field stays: 0 for a still, up to 1
};

FN float3 s3ToYIQ(float3 c) {
    return float3(dot(c, float3(0.299, 0.587, 0.114)), dot(c, float3(0.5959, -0.2746, -0.3213)), dot(c, float3(0.2115, -0.5227, 0.3112)));
}
FN float3 s3ToRGB(float3 y) {
    return float3(y.x + 0.956 * y.y + 0.619 * y.z, y.x - 0.272 * y.y - 0.647 * y.z, y.x - 1.106 * y.y + 1.703 * y.z);
}
// Y sits in 0.1...0.9 so noise and halos have headroom; I and Q are centred on a half.
FN float3 s3Pack(float3 y) { return float3(y.x * 0.8 + 0.1, y.y * 0.75 + 0.5, y.z * 0.75 + 0.5); }
FN float3 s3Unpack(float3 p) { return float3((p.x - 0.1) / 0.8, (p.y - 0.5) / 0.75, (p.z - 0.5) / 0.75); }

// 1. Camera head.
FN float3 s3TapeIn(S3_TEX_ARGS float2 uv, S3Tape T) {
    float2 px = float2(1.0 / T.cols, 1.0 / T.rows);
    float3 c = float3(0.0, 0.0, 0.0);
    for (int i = -1; i <= 1; i++) { c += S3_SRC(uv + float2(0.0, float(i) * 0.33 * px.y)) / 3.0; }
    c = s3Light(c, uv, T.vignette, T.flash, T.cols, T.rows * (T.cols > T.rows ? 0.84375 : 1.0));
    // old sensors spill very bright spots into a faint column
    float3 col = float3(0.0, 0.0, 0.0);
    for (int i = 0; i < 12; i++) { col += S3_BLOOM(float2(uv.x, (float(i) + 0.5) / 12.0)) / 12.0; }
    c = s3Screen(c, clamp(S3_BLOOM(uv) * T.glow + max(col - 0.03, 0.0) * T.smear, 0.0, 1.0));
    // short range: whites clip early, blacks never reach black
    c = c * 1.09;
    c = c - max(c - 0.90, 0.0) * 0.45;
    c = T.lift + clamp(c, 0.0, 1.0) * (1.0 - T.lift);
    float3 y = s3ToYIQ(c);
    return s3Pack(float3(y.x, y.y * T.sat * 1.05, y.z * T.sat));
}

// 2. The tape.
FN float3 s3TapeDeck(S3_TEX_ARGS float2 uv, S3Tape T) {
    float2 px = float2(1.0 / T.cols, 1.0 / T.rows);
    float x = floor(uv.x * T.cols);
    float line = floor(uv.y * T.rows);
    float2 at = (float2(x, line) + 0.5) * px;
    // brightness: windowed low-pass, with the noise going in before the filter, as it does on tape
    float y = 0.0;
    float sum = 0.0;
    for (int i = -5; i <= 5; i++) {
        float n = float(i);
        float a = 6.28318 * T.cut * n;
        float k = (i == 0 ? 1.0 : sin(a) / a) * (0.5 + 0.5 * cos(3.14159 * n / 6.0));
        float s = s3Unpack(S3_SRC(at + float2(n * px.x, 0.0))).x;
        s += (s3Rand(x + n, line, T.tick * 3.0 + T.seed) - 0.5) * T.noise * 5.2;
        y += s * k;
        sum += k;
    }
    y = y / sum + (s3Noise(float2(x * 0.02, line * 0.9), T.tick + T.seed) - 0.5) * T.noise * 0.7;
    // colour: about a sixth of the detail, arriving late, dragged down from the lines above
    float2 q = float2(0.0, 0.0);
    float qs = 0.0;
    for (int i = -7; i <= 7; i++) {
        float n = float(i) * T.blurC * 0.36;
        float k = exp(-n * n / (2.0 * T.blurC * T.blurC));
        float2 p = at + float2((n - T.lateC) * px.x, 0.0);
        float3 a = s3Unpack(S3_SRC(p));
        float3 b = s3Unpack(S3_SRC(p - float2(0.0, px.y)));
        float3 d = s3Unpack(S3_SRC(p - float2(0.0, 2.0 * px.y)));
        q += (float2(a.y, a.z) * 0.45 + float2(b.y, b.z) * 0.35 + float2(d.y, d.z) * 0.20) * k;
        qs += k;
    }
    q = q / qs;
    float turn = ((s3Noise(float2(line * 0.13, 5.0), T.tick * 0.5 + T.seed) - 0.5) * 1.4 + (s3Rand(line, 9.0, T.tick + T.seed) - 0.5) * 0.6) * T.hue;
    q = float2(q.x * cos(turn) - q.y * sin(turn), q.x * sin(turn) + q.y * cos(turn));
    float2 speck = float2(s3Noise(float2(x / 13.0, line * 0.7), T.tick * 2.0 + T.seed + 300.0), s3Noise(float2(x / 13.0, line * 0.7), T.tick * 2.0 + T.seed + 600.0)) - 0.5;
    q += speck * T.noiseC;
    // dot crawl: colour edges leak a fine crawling pattern into the brightness
    float3 raw = s3Unpack(S3_SRC(at));
    float2 leak = float2(raw.y, raw.z) - q;
    float carrier = 6.28318 * (0.2652 * x + 0.5 * line + 0.5 * T.tick);
    y += (leak.x * cos(carrier) + leak.y * sin(carrier)) * 0.13;
    float3 now = s3Pack(float3(y, q.x, q.y));
    // interlace: every other line still holds the field before
    float odd = mod(line + T.tick, 2.0);
    return mix(now, S3_PREV(at), odd * T.weave);
}

// One tape line at a horizontal place, sharpened the way a VCR does it.
FN float3 s3TapeLine(S3_TEX_ARGS float u, float line, S3Tape T) {
    float2 px = float2(1.0 / T.cols, 1.0 / T.rows);
    float t = T.tick;
    float off = (s3Noise(float2(line * 0.03, t * 0.21), T.seed + 71.0) - 0.5) * 2.0 + (s3Rand(line, t, T.seed + 72.0) - 0.5) * 0.45;
    off += exp(-line / 6.0) * 5.0 * (s3Noise(float2(t * 0.11, 2.0), T.seed + 73.0) - 0.35);
    off *= T.wobble;
    // the last few lines are where one head hands over to the other
    float strip = max(T.tear * T.rows, 0.001);
    float torn = clamp((line - (T.rows - strip) + (s3Rand(t, 4.0, T.seed) - 0.5) * 2.0) / strip, 0.0, 1.0);
    off += torn * (14.0 + 46.0 * s3Noise(float2(line * 0.35, t * 0.3), T.seed + 74.0));
    float2 at = float2(u + off * px.x, (line + 0.5) * px.y);
    float3 m = s3Unpack(S3_SRC(at));
    float l1 = s3Unpack(S3_SRC(at - float2(2.7 * px.x, 0.0))).x;
    float r1 = s3Unpack(S3_SRC(at + float2(2.7 * px.x, 0.0))).x;
    float l2 = s3Unpack(S3_SRC(at - float2(5.6 * px.x, 0.0))).x;
    float halo = (m.x - 0.5 * (l1 + r1)) * T.edge + (l1 - l2) * -0.16 * T.edge;
    m.x += clamp(halo, -0.16, 0.16);
    if (torn > 0.0) {
        m.x += (s3Rand(floor(u * T.cols * 0.5), line, t + 75.0) - 0.5) * 0.55 * torn;
        m.y *= 1.0 - 0.8 * torn;
        m.z *= 1.0 - 0.8 * torn;
    }
    // dropouts: a flake off the tape, the same place for three fields
    for (int i = 0; i < 3; i++) {
        float slot = floor(t / 3.0 + float(i) * 0.37) + float(i) * 101.0;
        if (s3Rand(slot, 81.0, T.seed) < T.drop) {
            float where = floor(s3Rand(slot, 82.0, T.seed) * T.rows * 0.94);
            float start = s3Rand(slot, 83.0, T.seed) * 0.8;
            float len = mix(0.03, 0.20, s3Rand(slot, 84.0, T.seed));
            float d = (u - start) / len;
            if (abs(line - where) < 1.0 + step(0.7, s3Rand(slot, 85.0, T.seed)) && d > 0.0 && d < 1.0) {
                float bit = s3Rand(floor(u * T.cols / 3.0), line, slot);
                m = mix(m, float3(0.62 + 0.4 * bit, 0.0, 0.0), (1.0 - d) * step(0.25, bit) * 0.9);
            }
        }
    }
    return m;
}

// 3. Playback.
FN float3 s3TapeOut(S3_TEX_ARGS float2 uv, S3Tape T) {
    float v = uv.y * T.rows - 0.5;
    float line = floor(v);
    float f = v - line;
    float3 a = s3TapeLine(S3_TEX_PASS uv.x, clamp(line, 0.0, T.rows - 1.0), T);
    float3 b = s3TapeLine(S3_TEX_PASS uv.x, clamp(line + 1.0, 0.0, T.rows - 1.0), T);
    float3 y = mix(a, b, smoothstep(0.10, 0.90, f));
    y.x = y.x * (1.0 - 0.035 * (0.5 + 0.5 * cos(6.28318 * uv.y * T.rows * 0.5)));
    return clamp(s3ToRGB(y), 0.0, 1.0);
}
`;

// The browser wrapper: adds the tape to S3Engine without touching the shared look code.
class S3TapeEngine extends S3Engine {
  constructor(canvas) {
    super(canvas);
    const gl = this.gl;
    const head = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
#define float2 vec2
#define float3 vec3
#define FN
#define S3_TEX_ARGS
#define S3_TEX_PASS
uniform sampler2D uSrc, uBloom, uPrev; uniform vec2 uStep;
#define S3_SRC(p) texture(uSrc, p).rgb
#define S3_BLOOM(p) texture(uBloom, p).rgb
#define S3_PREV(p) texture(uPrev, p).rgb
#define S3_STAMP(p) 0.0
#define S3_LUT(c) (c)
${window.S3_CORE}
${window.S3_TAPE}
in vec2 uv; out vec4 o; uniform S3Tape T;
`, vs = `#version 300 es
in vec2 a; out vec2 uv; uniform float uUp;
void main(){ uv = vec2(a.x*.5+.5, .5 + a.y*.5*uUp); gl_Position = vec4(a,0.,1.); }`;
    this.tin = this.program(vs, head + 'void main(){ o = vec4(s3TapeIn(uv, T), 1.); }');
    this.deck = this.program(vs, head + 'void main(){ o = vec4(s3TapeDeck(uv, T), 1.); }');
    this.tout = this.program(vs, head + 'void main(){ o = vec4(s3TapeOut(uv, T), 1.); }');
  }
  board(name, w, h) { // an off-screen picture, kept between frames
    const gl = this.gl, b = (this.boards ??= {})[name];
    if (b && b.w === w && b.h === h) return b;
    if (b) { gl.deleteTexture(b.t); gl.deleteFramebuffer(b.f); }
    const t = this.texture(), f = gl.createFramebuffer();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    return this.boards[name] = { t, f, w, h };
  }
  pass(p, to, src, T, prev) { // to: a board, or [w, h] for the screen
    const gl = this.gl, w = to.w ?? to[0], h = to.h ?? to[1];
    if (!to.f && (this.canvas.width !== w || this.canvas.height !== h)) { this.canvas.width = w; this.canvas.height = h; }
    gl.bindFramebuffer(gl.FRAMEBUFFER, to.f || null); gl.viewport(0, 0, w, h); gl.useProgram(p);
    [[src, 'uSrc'], [this.maps[0].t, 'uBloom'], [prev || src, 'uPrev']].forEach(([t, n], i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(p.at(n), i); });
    gl.activeTexture(gl.TEXTURE0); gl.uniform1f(p.at('uUp'), to.f ? 1 : -1);
    for (const [k, v] of Object.entries(T)) gl.uniform1f(p.at('T.' + k), +v);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  // Lays one field on the tape. replay() then plays that same field at any size, so the
  // saved photo is the frame the viewfinder showed and not a second attempt at it.
  record(tape, { tall, tick, seed, video, flash }, look) {
    const cols = tall ? 648 : 1152, rows = tall ? 1365 : 768; // 1.6 times finer than a real tape, so the picture stays good
    const T = this.T = { cut: .30, blurC: 7, lateC: 3, noise: .010, noiseC: .05, hue: .07, edge: .5, wobble: .8, tear: .008, drop: .006, lift: .035, sat: .95, glow: .35, flash: 0, vignette: .10, smear: .4, ...tape, cols, rows, tick, seed, weave: video ? (tape.weave ?? .25) : 0 };
    if (flash) T.flash = Math.min(1, T.flash + .35);
    let src = this.src;
    if (look) { const b = this.board('look', tall ? 900 : 1600, tall ? 1600 : 900); this.render(look.id, look.params, b.w, b.h, b); src = b.t; Object.assign(T, { glow: 0, smear: 0, flash: 0, vignette: 0 }); }
    const a = this.board('in', cols, rows); this.pass(this.tin, a, src, T);
    this.flipped = !this.flipped;
    const to = this.board(this.flipped ? 'fieldA' : 'fieldB', cols, rows), old = this.board(this.flipped ? 'fieldB' : 'fieldA', cols, rows);
    this.pass(this.deck, to, a.t, T, old.t); this.field = to;
  }
  replay(w, h) { this.pass(this.tout, [w, h], this.field.t, this.T); }
}
