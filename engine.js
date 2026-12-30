// S3 filter engine for the browser. The look maths lives in s3core.js, which is
// the same file the iPhone app compiles. This wrapper only feeds it textures.
class S3Engine {
  constructor(canvas) {
    const gl = this.gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true, antialias: false, alpha: false });
    if (!gl) throw new Error('This browser has no WebGL 2');
    this.canvas = canvas;
    this.luts = {};
    this.max = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), 4096);
    const head = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D; precision highp sampler3D;
#define float2 vec2
#define float3 vec3
#define float4 vec4
#define FN
#define S3_TEX_ARGS
#define S3_TEX_PASS
uniform sampler2D uSrc, uBloom, uStamp; uniform sampler3D uLut; uniform float uLutN;
#define S3_SRC(p) texture(uSrc, p).rgb
#define S3_BLOOM(p) texture(uBloom, p).rgb
#define S3_STAMP(p) texture(uStamp, p).r
#define S3_LUT(c) texture(uLut, (c) * ((uLutN - 1.0) / uLutN) + 0.5 / uLutN).rgb
${window.S3_CORE}
in vec2 uv; out vec4 o; uniform vec2 uStep; uniform S3Params P;
`;
    const vs = `#version 300 es
in vec2 a; out vec2 uv; uniform float uUp;
void main(){ uv = vec2(a.x*.5+.5, .5 + a.y*.5*uUp); gl_Position = vec4(a,0.,1.); }`;
    this.bright = this.program(vs, head + 'void main(){ o = vec4(s3BrightPass(uv, uStep), 1.); }');
    this.blur = this.program(vs, head + 'void main(){ o = vec4(s3BlurPass(uv, uStep), 1.); }');
    this.look = this.program(vs, head + 'void main(){ o = vec4(s3Compose(uv, P), 1.); }');
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.src = this.texture(); this.stamp = this.texture();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  }
  program(vs, fs) {
    const gl = this.gl, p = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh); gl.attachShader(p, sh); (p.parts ??= []).push(sh);
    }
    gl.bindAttribLocation(p, 0, 'a'); gl.linkProgram(p);
    // Asking for the result makes the phone wait, so ask on first use: the programs then compile side by side.
    let at; p.at = n => { if (!at) { if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(p.parts.map(s => gl.getShaderInfoLog(s)).join('') || gl.getProgramInfoLog(p)); at = {}; } return n in at ? at[n] : at[n] = gl.getUniformLocation(p, n); };
    return p;
  }
  texture(kind) {
    const gl = this.gl, T = kind || gl.TEXTURE_2D, t = gl.createTexture();
    gl.bindTexture(T, t);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) if (T !== gl.TEXTURE_2D || k !== gl.TEXTURE_WRAP_R) gl.texParameteri(T, k, gl.CLAMP_TO_EDGE);
    gl.texParameteri(T, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(T, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return t;
  }
  setLUTs(pic, looks) { // every filter's colours in one picture: a band of 25 squares, 25 x 25, per look
    const gl = this.gl, n = 25, c = document.createElement('canvas'); c.width = pic.width; c.height = pic.height;
    const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(pic, 0, 0); const d = x.getImageData(0, 0, c.width, c.height).data;
    for (const l of looks) if (l.row !== undefined) {
      const f = new Uint8Array(n * n * n * 4); let j = 0;
      for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) { const at = ((l.row * n + g) * c.width + b * n) * 4; f.set(d.subarray(at, at + n * 4), j); j += n * 4; }
      this.luts[l.id] = { t: this.texture(gl.TEXTURE_3D), n }; gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, n, n, n, 0, gl.RGBA, gl.UNSIGNED_BYTE, f);
    }
  }
  setLUT(id, bytes, n) { // 16-bit RGB, red fastest
    const gl = this.gl, v = new Uint16Array(bytes), f = new Float32Array(n * n * n * 4);
    for (let i = 0, j = 0; i < v.length; i += 3) { f[j++] = v[i] / 65535; f[j++] = v[i + 1] / 65535; f[j++] = v[i + 2] / 65535; f[j++] = 1; }
    this.luts[id] = { t: this.texture(gl.TEXTURE_3D), n };
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, n, n, n, 0, gl.RGBA, gl.FLOAT, f);
  }
  setSource(pic, w, h) { // pic: a canvas, or a video on its current frame
    const gl = this.gl;
    this.w = w; this.h = h;
    gl.bindTexture(gl.TEXTURE_2D, this.src);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, pic);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    this.glowMap(w, h);
  }
  glowMap(w, h) {
    const gl = this.gl;
    // highlight map: a small fixed-size copy, so the glow is the same at any export size
    const s = 256 / Math.max(w, h), bw = Math.max(8, Math.round(w * s)), bh = Math.max(8, Math.round(h * s));
    if (this.maps && (this.bw !== bw || this.bh !== bh)) { for (const m of this.maps) { gl.deleteTexture(m.t); gl.deleteFramebuffer(m.f); } this.maps = null; }
    this.bw = bw; this.bh = bh;
    this.maps ||= [0, 1].map(() => {
      const t = this.texture(), f = gl.createFramebuffer();
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, bw, bh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      return { t, f };
    });
    const pass = (p, to, bloom, x, y) => {
      gl.useProgram(p); gl.bindFramebuffer(gl.FRAMEBUFFER, to.f); gl.viewport(0, 0, bw, bh);
      this.bind(p, bloom, null); gl.uniform1f(p.at('uUp'), 1); gl.uniform2f(p.at('uStep'), x, y);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const [a, b] = this.maps;
    pass(this.bright, a, this.stamp, 1 / bw, 1 / bh);
    pass(this.blur, b, a.t, 1 / bw, 0);
    pass(this.blur, a, b.t, 0, 1 / bh);
  }
  setStamp(canvas) {
    const gl = this.gl; gl.bindTexture(gl.TEXTURE_2D, this.stamp);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
  }
  bind(p, bloom, lut) {
    const gl = this.gl;
    [[this.src, 'uSrc'], [bloom, 'uBloom'], [this.stamp, 'uStamp']].forEach(([t, n], i) => {
      gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(p.at(n), i);
    });
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_3D, lut); gl.uniform1i(p.at('uLut'), 3);
    gl.activeTexture(gl.TEXTURE0);
  }
  render(id, params, w, h, to) { // to: draw into this off-screen board instead of the canvas
    const gl = this.gl, p = this.look, lut = this.luts[id];
    if (!to && (this.canvas.width !== w || this.canvas.height !== h)) { this.canvas.width = w; this.canvas.height = h; }
    gl.bindFramebuffer(gl.FRAMEBUFFER, to?.f || null); gl.viewport(0, 0, w, h);
    gl.useProgram(p); this.bind(p, this.maps[0].t, lut.t);
    gl.uniform1f(p.at('uLutN'), lut.n); gl.uniform1f(p.at('uUp'), to ? 1 : -1);
    for (const [k, v] of Object.entries({ ...params, width: w, height: h })) gl.uniform1f(p.at('P.' + k), +v);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}

// Date stamp: seven-segment digits like the backs of old compacts, drawn as white on black.
function s3Stamp(text) {
  const c = Object.assign(document.createElement('canvas'), { width: 640, height: 128 }), x = c.getContext('2d');
  x.fillStyle = '#000'; x.fillRect(0, 0, 640, 128); x.strokeStyle = '#fff'; x.lineWidth = 9; x.lineCap = 'round';
  const seg = { a: [6, 0, 34, 0], b: [40, 6, 40, 32], c: [40, 44, 40, 70], d: [6, 76, 34, 76], e: [0, 44, 0, 70], f: [0, 6, 0, 32], g: [6, 38, 34, 38] };
  const on = ['abcdef', 'bc', 'abged', 'abgcd', 'fgbc', 'afgcd', 'afgedc', 'abc', 'abcdefg', 'abcdfg'];
  const wide = [...text].reduce((s, k) => s + (k === ' ' ? 34 : k === "'" ? 26 : 62), 0);
  let at = 640 - 26 - wide;
  for (const k of text) {
    x.setTransform(1, 0, -0.07, 1, at + 8, 26);
    if (k === "'") { x.beginPath(); x.moveTo(8, 0); x.lineTo(5, 16); x.stroke(); at += 26; }
    else if (k === ' ') at += 34;
    else { for (const s of on[+k]) { const [a, b, d, e] = seg[s]; x.beginPath(); x.moveTo(a, b); x.lineTo(d, e); x.stroke(); } at += 62; }
  }
  return c;
}
