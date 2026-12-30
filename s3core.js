// Made from S3Core.h, the file the iPhone app compiles. Edit that one.
window.S3_CORE = `// S3 look engine: the shared maths behind every camera.
// The same file runs in the web filter lab (WebGL) and in the iPhone app (Metal),
// so a look tuned in one place comes out identical in the other.
// Textures are read by the wrapper shader; everything here is plain maths.

struct S3Params {
    float width, height;             // output size in pixels
    float strength;                  // 0...1, the whole look
    float soft;                      // + softer lens, - digital sharpening
    float fringe;                    // red/blue edge fringe
    float glow, glowR, glowG, glowB; // highlight glow and its tint
    float vignette, flash;
    float grain, grainSize, chroma;  // chroma: 0 film grain, 1 digital colour noise
    float leak, dust;
    float seed, grainSeed;           // seed: this shot's leak and dust. grainSeed: moves every frame
    float fisheye;
    float scan, drag, halftone, crease, bleed; float ev, warmth; // camcorder lines, slow-shutter trails, comic dots, folded paper, tape colour
    float stampX, stampY, stampW, stampH, stampOn; // date stamp box, in 0...1 of the picture
};

FN uint s3Hash(uint x, uint y, uint z) {
    uint h = x * 374761393u + y * 668265263u + z * 2246822519u;
    h = (h ^ (h >> 13u)) * 1274126177u;
    h = (h ^ (h >> 16u)) * 2654435769u;
    return h ^ (h >> 15u);
}
FN float s3Rand(float x, float y, float z) {
    return float(s3Hash(uint(int(x) + 40000), uint(int(y) + 40000), uint(int(z) + 40000)) & 65535u) / 65535.0;
}
FN float s3Noise(float2 p, float z) {
    float2 i = floor(p);
    float2 f = p - i;
    f = f * f * (3.0 - 2.0 * f);
    float a = s3Rand(i.x, i.y, z);
    float b = s3Rand(i.x + 1.0, i.y, z);
    float c = s3Rand(i.x, i.y + 1.0, z);
    float d = s3Rand(i.x + 1.0, i.y + 1.0, z);
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
FN float s3Luma(float3 c) { return dot(c, float3(0.299, 0.587, 0.114)); }
FN float3 s3Screen(float3 a, float3 b) { return 1.0 - (1.0 - a) * (1.0 - b); }

// Picture position measured from the centre, where the short side runs -1...1.
FN float2 s3Centre(float2 uv, float w, float h) {
    float s = min(w, h);
    return (uv - 0.5) * 2.0 * float2(w / s, h / s);
}

// Lens. Returns the place to read in the source (xy) and the lens mask (z).
FN float3 s3Lens(float2 uv, float fisheye, float w, float h) {
    if (fisheye < 0.5) { return float3(uv.x, uv.y, 1.0); }
    float2 p = s3Centre(uv, w, h) / 0.97;
    float r = max(length(p), 0.0001);
    float k = 1.12;
    float source = tan(min(r, 1.0) * k) / tan(k);
    float2 q = p / r * source * 0.98;
    float s = min(w, h);
    float2 st = q * 0.5 / float2(w / s, h / s) + 0.5;
    float mask = 1.0 - smoothstep(0.975, 1.0, r);
    mask *= mix(1.0, 0.45, smoothstep(0.72, 1.0, r));
    return float3(st.x, st.y, mask);
}

// How far one step of lens softness reaches: 1/1100 of the short side.
FN float2 s3Step(float w, float h) {
    float s = min(w, h) / 1100.0;
    return float2(s / w, s / h);
}
FN float2 s3Fringe(float2 uv, float amount, float w, float h) {
    float2 p = s3Centre(uv, w, h);
    return (uv - 0.5) * dot(p, p) * amount * 0.0065;
}
FN float3 s3Soften(float3 middle, float3 around, float soft) {
    return clamp(mix(middle, around, soft > 0.0 ? soft : soft * 0.75), 0.0, 1.0);
}

// Exposure in stops and colour temperature, -1 cold to 1 warm. Used when the camera itself cannot set them.
FN float3 s3Meter(float3 c, float ev, float warmth) {
    if (ev == 0.0 && warmth == 0.0) { return c; }
    float3 lin = c * c * exp2(ev) * float3(1.0 + 0.34 * warmth, 1.0 + 0.02 * warmth, 1.0 - 0.34 * warmth);
    lin = lin / (1.0 + max(lin - 0.80, 0.0) * 0.75);
    return sqrt(clamp(lin, 0.0, 1.0));
}

// Light before the film sees it: on-camera flash and lens falloff.
FN float3 s3Light(float3 c, float2 uv, float vignette, float flash, float w, float h) {
    float2 p = s3Centre(uv, w, h);
    float r2 = dot(p, p) / dot(float2(w, h) / min(w, h), float2(w, h) / min(w, h)); // 1 in the corner
    float2 fp = p - float2(0.0, -0.10);
    float beam = exp(-dot(fp, fp) * 0.95);
    float gain = 1.0 - vignette * smoothstep(0.12, 1.05, r2) * 0.82;
    gain *= mix(1.0, 0.70 + 0.72 * beam, flash);
    float3 lin = c * c * gain;
    lin = lin / (1.0 + max(lin - 0.85, 0.0));
    return sqrt(clamp(lin, 0.0, 1.0));
}

// What feeds the glow: only the bright parts.
FN float3 s3Bright(float3 c) {
    float k = smoothstep(0.62, 1.0, max(c.r, max(c.g, c.b)));
    return c * k;
}

// One light leak: a soft tongue of light coming in from an edge.
FN float3 s3LeakOne(float2 uv, float seed, float n) {
    float side = s3Rand(seed, n, 11.0);
    float at = s3Rand(seed, n, 12.0);
    float reach = mix(0.16, 0.46, s3Rand(seed, n, 13.0));
    float spread = mix(0.18, 0.55, s3Rand(seed, n, 14.0));
    float across;
    float along;
    if (side < 0.40) { across = uv.x; along = uv.y; }
    else if (side < 0.80) { across = 1.0 - uv.x; along = uv.y; }
    else { across = uv.y; along = uv.x; }
    along += (across - 0.2) * mix(-0.5, 0.5, s3Rand(seed, n, 15.0));
    float wob = s3Noise(float2(along * 3.0, across * 2.0), seed + n * 7.0) - 0.5;
    float d = across / reach + wob * 0.55;
    float e = (along - at) / spread;
    float k = exp(-max(d, 0.0) * max(d, 0.0) * 1.6 - e * e);
    float3 deep = mix(float3(0.95, 0.16, 0.05), float3(0.86, 0.10, 0.28), s3Rand(seed, n, 16.0));
    float3 hot = float3(1.0, 0.50, 0.12);
    float3 white = float3(1.0, 0.86, 0.58);
    float3 l = mix(deep, hot, smoothstep(0.30, 0.75, k));
    return mix(l, white, smoothstep(0.78, 1.0, k)) * k * (0.6 + 0.8 * k);
}
FN float3 s3Leak(float3 c, float2 uv, float amount, float seed) {
    if (amount <= 0.0) { return c; }
    float3 l = s3LeakOne(uv, seed, 1.0);
    l = s3Screen(l, s3LeakOne(uv, seed, 2.0) * 0.75);
    l = s3Screen(l, s3LeakOne(uv, seed, 3.0) * 0.5 * step(0.5, s3Rand(seed, 3.0, 17.0)));
    return s3Screen(c, clamp(l * amount, 0.0, 1.0));
}

// Dust, hairs and the odd scratch. They sat on the negative, so they print white.
FN float3 s3Dust(float3 c, float2 uv, float amount, float seed, float w, float h) {
    if (amount <= 0.0) { return c; }
    float2 p = s3Centre(uv, w, h) * 7.0;
    float2 cell = floor(p);
    float k = 0.0;
    float r = s3Rand(cell.x, cell.y, seed + 21.0);
    if (r < amount * 0.42) {
        float2 o = float2(s3Rand(cell.x, cell.y, seed + 22.0), s3Rand(cell.x, cell.y, seed + 23.0)) * 0.6 + 0.2;
        float2 q = p - cell - o;
        float an = s3Rand(cell.x, cell.y, seed + 24.0) * 6.2832;
        q = float2(q.x * cos(an) - q.y * sin(an), q.x * sin(an) + q.y * cos(an));
        float kind = s3Rand(cell.x, cell.y, seed + 25.0);
        if (kind < 0.7) {
            float size = mix(0.008, 0.024, kind);
            k = 1.0 - smoothstep(size * 0.4, size, length(q * float2(1.0, 1.7)));
        } else {
            float bend = q.y - (q.x * q.x * 2.5 - 0.02);
            k = (1.0 - smoothstep(0.003, 0.010, abs(bend))) * (1.0 - smoothstep(0.10, 0.17, abs(q.x))) * 0.8;
        }
        k *= mix(0.45, 0.95, s3Rand(cell.x, cell.y, seed + 26.0));
    }
    float x = s3Rand(seed, 31.0, 1.0);
    float on = step(s3Rand(seed, 32.0, 1.0), amount * 1.3);
    float line = abs(uv.x - x - (s3Noise(float2(uv.y * 5.0, 1.0), seed) - 0.5) * 0.004) * w / min(w, h);
    k += on * (1.0 - smoothstep(0.0003, 0.0014, line)) * smoothstep(0.35, 0.7, s3Noise(float2(uv.y * 9.0, 2.0), seed)) * 0.55;
    return s3Screen(c, float3(1.0, 0.97, 0.92) * clamp(k, 0.0, 1.0) * min(amount * 2.2 + 0.25, 1.0));
}

// Grain lives in the mid-tones, like film; digital noise climbs in the shadows.
FN float3 s3Grain(float3 c, float2 uv, float amount, float size, float chroma, float seed, float w, float h) {
    if (amount <= 0.0) { return c; }
    float2 p = s3Centre(uv, w, h) * 520.0 / size + 3000.0;
    float n = s3Noise(p, seed) * 0.62 + s3Noise(p * 0.47 + 57.0, seed + 1.0) * 0.38;
    float3 g = float3(n, n, n);
    if (chroma > 0.0) {
        float3 col = float3(s3Noise(p * 0.8, seed + 2.0), s3Noise(p * 0.8, seed + 3.0), s3Noise(p * 0.8, seed + 4.0));
        g = mix(g, col, chroma);
    }
    float l = s3Luma(c);
    float film = 0.30 + 2.6 * l * (1.0 - l);
    float digital = mix(1.15, 0.25, smoothstep(0.0, 0.9, l));
    return clamp(c + (g - 0.5) * amount * 0.42 * mix(film, digital, chroma), 0.0, 1.0);
}

// Camcorder: 240 faint lines and a slow roll of brightness.
FN float3 s3Scan(float3 c, float2 uv, float amount, float seed) {
    if (amount <= 0.0) { return c; }
    float line = 0.5 + 0.5 * cos(uv.y * 240.0 * 6.2832);
    float roll = s3Noise(float2(uv.y * 7.0, 3.0), seed) - 0.5;
    return clamp(c * (1.0 - amount * 0.26 * line) * (1.0 + amount * 0.16 * roll) + amount * 0.012, 0.0, 1.0);
}

// Comic print: every colour becomes dots that grow with its brightness.
FN float3 s3Halftone(float3 c, float2 uv, float amount, float w, float h) {
    if (amount <= 0.0) { return c; }
    float cells = 84.0;
    float2 p = s3Centre(uv, w, h) * cells * 0.5;
    float2 q = float2(p.x * 0.966 - p.y * 0.259, p.x * 0.259 + p.y * 0.966) * 3.14159;
    float dot2 = cos(q.x) * cos(q.y) * 0.5;
    float edge = clamp(1.7 * cells / min(w, h), 0.03, 0.30);
    float3 ink = smoothstep(float3(0.5 - edge, 0.5 - edge, 0.5 - edge), float3(0.5 + edge, 0.5 + edge, 0.5 + edge), c + dot2);
    ink = ink * (0.55 + 0.45 * c) + c * 0.05;
    return mix(c, clamp(ink, 0.0, 1.0), amount);
}

// A print that lived folded in four: worn white creases, soft shading, tired paper.
FN float3 s3Crease(float3 c, float2 uv, float amount, float seed, float w, float h) {
    if (amount <= 0.0) { return c; }
    float2 a = float2(w, h) / min(w, h);
    float2 mid = float2(0.5 + (s3Rand(seed, 51.0, 1.0) - 0.5) * 0.02, 0.5 + (s3Rand(seed, 52.0, 1.0) - 0.5) * 0.02);
    float2 wob = float2(s3Noise(float2(uv.y * 90.0, 1.0), seed), s3Noise(float2(uv.x * 90.0, 2.0), seed)) - 0.5;
    float2 d = (uv - mid) * a + wob * 0.0018;
    float2 rough = float2(s3Noise(float2(uv.y * 260.0, uv.x * 900.0), seed + 1.0), s3Noise(float2(uv.x * 260.0, uv.y * 900.0), seed + 2.0));
    float2 worn = (1.0 - smoothstep(float2(0.0010, 0.0010), float2(0.0042, 0.0042), abs(d))) * smoothstep(float2(0.12, 0.12), float2(0.55, 0.55), rough);
    float2 shade = exp(-abs(d) * 26.0) * sign(d);
    c = c * (1.0 + (shade.x + shade.y) * 0.13 * amount);
    float paper = s3Noise(uv * a * 140.0, seed + 3.0) * 0.6 + s3Noise(uv * a * 23.0, seed + 4.0) * 0.4 - 0.5;
    c = c * (1.0 + paper * 0.13 * amount) + paper * 0.020 * amount;
    return s3Screen(clamp(c, 0.0, 1.0), float3(0.93, 0.91, 0.87) * clamp(max(worn.x, worn.y) * amount, 0.0, 1.0));
}

// ---- Passes. S3_TEX_ARGS / S3_SRC / S3_LUT / S3_BLOOM / S3_STAMP come from the wrapper. ----

// Pass 1: shrink the picture and keep only its highlights.
FN float3 s3BrightPass(S3_TEX_ARGS float2 uv, float2 texel) {
    float3 sum = float3(0.0, 0.0, 0.0);
    for (int y = 0; y < 4; y++) {
        for (int x = 0; x < 4; x++) {
            sum += s3Bright(S3_SRC(uv + (float2(float(x), float(y)) - 1.5) * 0.25 * texel));
        }
    }
    return sum / 16.0;
}
// Passes 2 and 3: blur that sideways, then up and down.
FN float3 s3BlurPass(S3_TEX_ARGS float2 uv, float2 dir) {
    float3 sum = S3_BLOOM(uv);
    float total = 1.0;
    for (int i = 1; i <= 7; i++) {
        float x = float(i) * 1.5;
        float g = exp(-x * x / 50.0);
        sum += (S3_BLOOM(uv + dir * x) + S3_BLOOM(uv - dir * x)) * g;
        total += 2.0 * g;
    }
    return sum / total;
}

// Orange digicam date, burned in with a little halo.
FN float3 s3Stamp(S3_TEX_ARGS float3 c, float2 uv, S3Params P) {
    float2 q = (uv - float2(P.stampX, P.stampY)) / float2(P.stampW, P.stampH);
    if (P.stampOn < 0.5 || q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) { return c; }
    float2 one = float2(0.012, 0.012 * (P.stampW * P.width) / (P.stampH * P.height));
    float core = 0.0;
    float halo = 0.0;
    for (int i = 0; i < 8; i++) {
        float a = float(i) * 0.7854;
        float2 d = float2(cos(a), sin(a));
        core += S3_STAMP(q + d * one * 0.18);
        halo += S3_STAMP(q + d * one * 0.9) + S3_STAMP(q + d * one * 1.9) * 0.6;
    }
    core = clamp(core / 8.0, 0.0, 1.0);
    halo = clamp(halo / 12.8, 0.0, 1.0);
    c = s3Screen(c, float3(1.0, 0.27, 0.04) * halo * 0.75);
    return mix(c, float3(1.0, 0.60, 0.20), core * 0.94);
}

// Tape: about 500 lines of detail, a hard halo round every edge, and colour that smears sideways.
FN float3 s3Tape(S3_TEX_ARGS float3 c, float2 at, float amount, float w, float h) {
    float2 px = float2(min(w, h) / w, min(w, h) / h) / 480.0;
    float3 near = c * 0.30;
    float3 wide = float3(0.0, 0.0, 0.0);
    for (int i = -3; i <= 3; i++) {
        float x = float(i);
        if (i >= -1 && i <= 1) {
            near += (S3_SRC(at + float2(x * 0.9, 0.55) * px) + S3_SRC(at + float2(x * 0.9, -0.55) * px)) * 0.11667;
        }
        wide += S3_SRC(at + float2(x * 3.0 - 2.5, 0.0) * px) / 7.0;
    }
    float y = s3Luma(near);
    float halo = clamp((y - s3Luma(S3_SRC(at - float2(3.2, 0.0) * px) * 0.5 + S3_SRC(at + float2(3.2, 0.0) * px) * 0.5)) * 0.42, -0.09, 0.09);
    float3 tape = clamp(wide + (y + halo - s3Luma(wide)), 0.0, 1.0);
    return mix(c, tape, amount);
}

// Slow shutter with flash: whatever is lit keeps burning along one path, the flash freezes the rest.
FN float3 s3Drag(S3_TEX_ARGS float3 c, float2 at, float2 uv, float amount, float seed, float w, float h) {
    float turn = mix(-0.45, 0.45, s3Rand(seed, 41.0, 1.0)) + 3.14159 * step(0.5, s3Rand(seed, 42.0, 1.0));
    float s = min(w, h);
    float2 path = float2(cos(turn) * s / w, sin(turn) * s / h) * amount;
    float2 bend = float2(-sin(turn) * s / w, cos(turn) * s / h) * amount * mix(-0.4, 0.4, s3Rand(seed, 43.0, 1.0));
    float start = s3Rand(floor(uv.x * w), floor(uv.y * h), 44.0);
    float3 sum = float3(0.0, 0.0, 0.0);
    float3 peak = float3(0.0, 0.0, 0.0);
    float total = 0.0;
    for (int i = 0; i < 24; i++) {
        float t = (float(i) + start) / 24.0;
        float3 light = S3_SRC(at + path * t + bend * t * t);
        float fall = 1.0 - 0.75 * t;
        light = light * light * fall;
        sum += light;
        peak = max(peak, light);
        total += fall;
    }
    float3 trail = sqrt(mix(sum / total, peak, 0.38));
    float2 p = s3Centre(uv, w, h);
    float frozen = mix(0.42, 0.86, exp(-dot(p, p) * 1.5));
    return clamp(max(mix(trail, c, frozen), trail * 0.90), 0.0, 1.0);
}

// Pass 4: the whole camera, lens to print.
FN float3 s3Compose(S3_TEX_ARGS float2 uv, S3Params P) {
    float k = P.strength;
    float w = P.width;
    float h = P.height;
    float3 lens = s3Lens(uv, P.fisheye, w, h);
    float2 at = float2(lens.x, lens.y);

    // lens: colour fringe towards the edges, softness (or digicam sharpening)
    float2 fr = s3Fringe(at, P.fringe * k + P.fisheye * 0.6, w, h);
    float2 st = s3Step(w, h) * 1.3;
    float2 ra = at + fr;
    float2 ba = at - fr;
    float3 middle = float3(S3_SRC(ra).r, S3_SRC(at).g, S3_SRC(ba).b);
    float3 around = float3(0.0, 0.0, 0.0);
    for (int i = 0; i < 4; i++) {
        float2 o = float2(i == 0 || i == 3 ? 1.0 : -1.0, i < 2 ? 1.0 : -1.0) * st;
        around += float3(S3_SRC(ra + o).r, S3_SRC(at + o).g, S3_SRC(ba + o).b) * 0.25;
    }
    float3 c = s3Soften(middle, around, P.soft * k);
    if (P.bleed * k > 0.0) { c = s3Tape(S3_TEX_PASS c, at, P.bleed * k, w, h); }
    if (P.drag * k > 0.0) { c = s3Drag(S3_TEX_PASS c, at, uv, P.drag * k, P.seed, w, h); }

    // light, then film colour, then highlight glow
    c = s3Meter(c, P.ev, P.warmth);
    c = s3Light(c, uv, P.vignette * k, P.flash * k, w, h);
    c = mix(c, S3_LUT(c), k);
    c = s3Screen(c, clamp(S3_BLOOM(at) * float3(P.glowR, P.glowG, P.glowB) * P.glow * k, 0.0, 1.0));

    c = s3Scan(c, uv, P.scan * k, P.grainSeed);
    c = s3Halftone(c, uv, P.halftone * k, w, h);

    // what happens to the roll
    c = s3Leak(c, uv, P.leak, P.seed);
    c = s3Crease(c, uv, P.crease * k, P.seed, w, h);
    c = c * lens.z;
    c = s3Stamp(S3_TEX_PASS c, uv, P);
    c = s3Dust(c, uv, P.dust, P.seed, w, h);
    return s3Grain(c, uv, P.grain, P.grainSize, P.chroma, P.grainSeed, w, h);
}
`;
