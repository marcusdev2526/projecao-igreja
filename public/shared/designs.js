// Designs animados: camadas de movimento empilhadas (como num programa de VJ) que formam o fundo do tema.
// Cada camada é um gerador (shader WebGL ou desenho em canvas) com cores, mistura (blend), opacidade,
// velocidade, escala e intensidade. O tempo vem do relógio do computador, então várias telas/recortes
// abertos ao mesmo tempo mostram o mesmo movimento, sincronizado.

export const PALETTES = [
  ['fogo', 'Fogo', ['#1a0000', '#b3121b', '#ff6a00', '#ffd36b']],
  ['prata', 'Prata', ['#0b0b0d', '#4a4a50', '#bdbdc4', '#ffffff']],
  ['dourado', 'Dourado', ['#120a02', '#7a4a0c', '#e0a640', '#fff0c2']],
  ['azul', 'Azul', ['#020716', '#0b2a6e', '#3d7bff', '#d6e4ff']],
  ['carmesim', 'Carmesim', ['#100003', '#6e0a1c', '#e0344a', '#ffd0d6']],
  ['roxo', 'Roxo', ['#09021a', '#35106b', '#9b5cff', '#eadcff']],
  ['esperanca', 'Esperança', ['#021210', '#0b5a4a', '#25c39a', '#e2fff6']],
  ['por-do-sol', 'Pôr do sol', ['#140326', '#8a1d5c', '#ff6b4a', '#ffd28a']],
  ['noite', 'Noite', ['#000000', '#0a0f1f', '#22314f', '#8fa6d6']],
];
export const BLENDS = [
  ['normal', 'Normal'], ['screen', 'Clarear'], ['multiply', 'Multiplicar'], ['overlay', 'Sobrepor'],
  ['soft-light', 'Luz suave'], ['lighten', 'Mais claro'], ['color-dodge', 'Brilho forte'], ['difference', 'Diferença'],
];
export const GENERATORS = [
  ['fluido', 'Fluido (fogo / líquido)'],
  ['raios', 'Raios de luz'],
  ['tunel', 'Túnel de arcos'],
  ['aurora', 'Aurora'],
  ['seda', 'Seda / ondas'],
  ['gradiente', 'Degradê animado'],
  ['cruz', 'Cruz de luz'],
  ['nomes', 'Nomes de Deus (texto)'],
  ['bokeh', 'Luzes desfocadas'],
  ['particulas', 'Partículas subindo'],
  ['estrelas', 'Estrelas'],
  ['vinheta', 'Vinheta (bordas escuras)'],
];
export const NAMES_DEFAULT = 'Emanuel, Príncipe da Paz, Cordeiro de Deus, Redentor, Jeová Rafá, Elohim, Yahweh, Alfa e Ômega, Rei dos Reis, Senhor dos Senhores, Maravilhoso Conselheiro, Bom Pastor, Luz do Mundo, Pão da Vida, Eu Sou, Messias, Santo, Rocha Eterna, Provedor, Libertador, Amigo Fiel, Salvador, El Shaddai, Adonai, Jeová Jireh, Jeová Nissi, Leão de Judá';
export const NAME_SHAPES = [['arco', 'Arco (portal)'], ['cruz', 'Cruz'], ['parede', 'Parede de nomes']];

const DEF_POS = { raios: [50, -6], tunel: [50, 40], cruz: [50, 48], nomes: [50, 44] };
let uid = 0;
export function newLayer(type = 'fluido', colors) {
  const [x, y] = DEF_POS[type] || [50, 50];
  return {
    id: 'L' + Date.now().toString(36) + (uid++).toString(36),
    type,
    colors: (colors || PALETTES[0][2]).slice(),
    blend: ['bokeh', 'particulas', 'estrelas', 'raios'].includes(type) ? 'screen' : 'normal',
    opacity: 100, speed: 100, scale: 100, intensity: 100, x, y, hidden: false,
    ...(type === 'nomes' ? { shape: 'arco', names: NAMES_DEFAULT } : {}),
  };
}
export const genName = (t) => GENERATORS.find((g) => g[0] === t)?.[1] || t;

// ---------------------------------------------------------------- modelos prontos
const P = Object.fromEntries(PALETTES.map((p) => [p[0], p[2]]));
const L = (type, pal, o = {}) => ({ ...newLayer(type, P[pal]), ...o });
export const PRESETS = [
  ['Fogo do Espírito', () => [L('fluido', 'fogo', { speed: 90 }), L('particulas', 'fogo', { opacity: 80 }), L('vinheta', 'noite', { opacity: 70 })]],
  ['Glória (raios dourados)', () => [L('gradiente', 'dourado', { intensity: 60 }), L('raios', 'dourado', { blend: 'screen', opacity: 85 }), L('vinheta', 'noite', { opacity: 60 })]],
  ['Nomes de Deus · portal', () => [L('tunel', 'prata', { speed: 45, intensity: 35 }), L('nomes', 'prata', { colors: ['#0b0b0d', '#1c1c20', '#2b2b31', '#ffffff'], opacity: 85 }), L('vinheta', 'noite', { opacity: 55 })]],
  ['Nomes de Deus · cruz', () => [L('gradiente', 'noite', { intensity: 50 }), L('nomes', 'carmesim', { shape: 'cruz', blend: 'screen' }), L('cruz', 'carmesim', { blend: 'screen', opacity: 55, intensity: 70 })]],
  ['Aurora azul', () => [L('aurora', 'azul'), L('estrelas', 'azul', { opacity: 70 })]],
  ['Seda carmesim', () => [L('seda', 'carmesim', { speed: 70 }), L('bokeh', 'carmesim', { opacity: 55 })]],
  ['Cruz de luz', () => [L('gradiente', 'noite', { intensity: 40 }), L('raios', 'prata', { opacity: 35, y: 48, blend: 'screen' }), L('cruz', 'dourado', { blend: 'screen' })]],
  ['Pôr do sol', () => [L('fluido', 'por-do-sol', { scale: 70, speed: 60 }), L('raios', 'por-do-sol', { blend: 'soft-light', opacity: 70 })]],
  ['Noite estrelada', () => [L('gradiente', 'noite'), L('estrelas', 'prata'), L('bokeh', 'azul', { opacity: 40 })]],
  ['Esperança', () => [L('seda', 'esperanca', { speed: 60 }), L('raios', 'esperanca', { blend: 'overlay', opacity: 60 })]],
  ['Túnel roxo', () => [L('tunel', 'roxo', { speed: 80 }), L('particulas', 'roxo', { opacity: 60 })]],
  ['Líquido prata', () => [L('fluido', 'prata', { scale: 140, speed: 70 }), L('vinheta', 'noite', { opacity: 65 })]],
];

// "Criar pela descrição": entende palavras em português e monta as camadas
const WORDS = [
  [/fogo|chama|brasa|incend|labared/, { gen: 'fluido', pal: 'fogo' }],
  [/liquid|lava|plasma|fluid|tinta/, { gen: 'fluido' }],
  [/raio|feixe|gl[oó]ria|sol nascente|luz do c[eé]u|resplend/, { gen: 'raios' }],
  [/portal|t[uú]nel|arco|porta/, { gen: 'tunel' }],
  [/aurora|c[eé]u boreal/, { gen: 'aurora' }],
  [/seda|onda|tecido|mar|[aá]gua/, { gen: 'seda' }],
  [/nome|names|yahweh|emanuel|tipograf|palavra/, { gen: 'nomes' }],
  [/cruz|calv[aá]rio|cruci/, { gen: 'cruz', shape: 'cruz' }],
  [/bokeh|desfoc|luzinha|luzes/, { gen: 'bokeh' }],
  [/part[ií]cula|fa[ií]sca|poeira|brilho subindo/, { gen: 'particulas' }],
  [/estrela|noite|gal[aá]xia|universo|c[eé]u estrelado/, { gen: 'estrelas', pal: 'noite' }],
  [/degrad|gradiente|suave|calmo|minimal/, { gen: 'gradiente' }],
];
const PAL_WORDS = [
  [/vermelh|carmesim|sangue|rubi/, 'carmesim'], [/fogo|laranja|chama/, 'fogo'], [/prata|cinza|branc|silver|neutro/, 'prata'],
  [/dourad|ouro|amarel|gold/, 'dourado'], [/azul|marinho|navy|c[eé]u/, 'azul'], [/roxo|lil[aá]s|violeta|real|majest/, 'roxo'],
  [/verde|esperan|natureza/, 'esperanca'], [/p[oô]r do sol|rosa|entardecer|coral/, 'por-do-sol'], [/escur|preto|noite/, 'noite'],
];
export function designFromText(text) {
  const t = String(text || '').toLowerCase();
  let pal = PAL_WORDS.find(([re]) => re.test(t))?.[1];
  const gens = [];
  let shape;
  for (const [re, o] of WORDS) if (re.test(t)) { if (!gens.includes(o.gen)) gens.push(o.gen); pal ||= o.pal; if (o.shape) shape = o.shape; }
  pal ||= 'azul';
  if (!gens.length) gens.push('fluido');
  const fast = /r[aá]pid|energ|celebra|festa|agita/.test(t);
  const slow = /lent|calm|suave|ora[cç][aã]o|adora[cç][aã]o|reflex/.test(t);
  const speed = fast ? 150 : slow ? 55 : 100;
  const ORDER = ['gradiente', 'fluido', 'aurora', 'seda', 'tunel', 'raios', 'cruz', 'nomes', 'bokeh', 'particulas', 'estrelas'];
  gens.sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
  const layers = gens.slice(0, 4).map((g, i) => {
    const o = { speed };
    if (i > 0 && !['nomes'].includes(g)) o.blend = 'screen';
    if (g === 'nomes') { o.shape = shape === 'cruz' ? 'cruz' : /parede|muro|linha/.test(t) ? 'parede' : 'arco'; o.blend = i > 0 ? (['prata', 'dourado'].includes(pal) && gens[0] === 'tunel' ? 'multiply' : 'screen') : 'normal'; }
    if (g === 'cruz' && gens.includes('nomes')) o.opacity = 55;
    return L(g, pal, o);
  });
  // só texto ou só partículas: põe um fundo embaixo
  if (['nomes', 'bokeh', 'particulas', 'estrelas', 'cruz', 'raios'].includes(layers[0].type)) layers.unshift(L('gradiente', pal === 'prata' ? 'noite' : pal, { intensity: 55, speed }));
  if (!/claro|clean|limpo/.test(t)) layers.push(L('vinheta', 'noite', { opacity: 55 }));
  return layers;
}
export function randomDesign() {
  const pals = PALETTES.map((p) => p[0]);
  const pal = pals[(Math.random() * pals.length) | 0];
  const base = ['fluido', 'aurora', 'seda', 'tunel', 'gradiente'][(Math.random() * 5) | 0];
  const top = ['raios', 'bokeh', 'particulas', 'estrelas', 'nomes', 'cruz'][(Math.random() * 6) | 0];
  const layers = [L(base, pal, { speed: 60 + ((Math.random() * 80) | 0), scale: 70 + ((Math.random() * 80) | 0) }), L(top, pal, { blend: 'screen', opacity: 60 + ((Math.random() * 40) | 0) })];
  if (Math.random() < 0.6) layers.push(L('vinheta', 'noite', { opacity: 50 }));
  return layers;
}

// ---------------------------------------------------------------- WebGL compartilhado
const COMMON = `precision highp float;
uniform vec2 R; uniform float T; uniform vec3 C0, C1, C2, C3; uniform float S, I; uniform vec2 P;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(h(i), h(i+vec2(1.0,0.0)), f.x), mix(h(i+vec2(0.0,1.0)), h(i+vec2(1.0)), f.x), f.y); }
float fbm(vec2 p){ float v = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { v += a*n(p); p = p*2.03 + vec2(1.7, 9.2); a *= 0.5; } return v; }
vec3 pal(float t){ t = clamp(t, 0.0, 1.0);
  if (t < 0.33) return mix(C0, C1, t/0.33); if (t < 0.66) return mix(C1, C2, (t-0.33)/0.33); return mix(C2, C3, (t-0.66)/0.34); }
`;
const FRAG = {
  fluido: `void main(){ vec2 uv = gl_FragCoord.xy / R.y * (2.0 / S); float t = T * 0.11;
    vec2 q = vec2(fbm(uv + t*0.3), fbm(uv + vec2(5.2, 1.3) - t*0.25));
    vec2 r = vec2(fbm(uv + 3.0*q + vec2(1.7, 9.2) + t*0.5), fbm(uv + 3.0*q + vec2(8.3, 2.8) - t*0.4));
    float f = fbm(uv + 3.2*r); f = smoothstep(0.18, 0.92 - 0.25*(I-1.0), f);
    gl_FragColor = vec4(pal(f), 1.0); }`,
  raios: `void main(){ vec2 uv = gl_FragCoord.xy / R; vec2 d = (uv - P) * vec2(R.x/R.y, 1.0);
    float r = length(d); float a = atan(d.y, d.x) + r*0.35*sin(T*0.07);
    float N = floor(22.0 * S) + 6.0;
    float s1 = pow(sin(a*N + T*0.22)*0.5 + 0.5, 3.0); float s2 = pow(sin(a*N*0.5 - T*0.15 + 1.3)*0.5 + 0.5, 2.0);
    float v = mix(s1, s2, 0.45) * smoothstep(2.2, 0.0, r); float glow = exp(-r*2.4);
    float f = clamp(v*0.85*I + glow*0.95, 0.0, 1.0); gl_FragColor = vec4(pal(f), 1.0); }`,
  tunel: `void main(){ vec2 p = (gl_FragCoord.xy - P*R) / R.y; p.x *= 1.25;
    float d = p.y < 0.0 ? abs(p.x) : length(p); d = max(d, 0.002);
    float z = log(d)*4.0/S - T*0.18; float fz = fract(z);
    float ring = smoothstep(0.0, 0.12, fz) * smoothstep(1.0, 0.55, fz);
    float door = smoothstep(0.13, 0.09, d);
    float f = clamp(ring*0.5*I*smoothstep(0.08, 0.3, d) + door + exp(-d*3.0)*0.55 + 0.08, 0.0, 1.0);
    gl_FragColor = vec4(pal(f), 1.0); }`,
  aurora: `void main(){ vec2 uv = gl_FragCoord.xy / R; float t = T*0.1; float x = uv.x * R.x / R.y * 1.3 / S; float v = 0.0;
    for (int i = 0; i < 3; i++) { float fi = float(i);
      float y = 0.42 + 0.13*fi + 0.12*sin(x*1.8 + t*(1.0 + fi*0.35) + fi*2.0) + 0.07*(fbm(vec2(x*2.0, t + fi)) - 0.5);
      v += exp(-pow((uv.y - y)*(7.0 - fi), 2.0)) * (0.55 + 0.6*fbm(vec2(x*7.0, t*2.0 + fi*3.0))); }
    float f = clamp(v*0.42*I + uv.y*0.06, 0.0, 1.0); f = f*f*(3.0-2.0*f)*0.95; gl_FragColor = vec4(pal(f), 1.0); }`,
  seda: `void main(){ vec2 uv = gl_FragCoord.xy / R.y / S; float t = T*0.13;
    for (int i = 0; i < 4; i++) { float fi = float(i); uv.y += 0.07*sin(uv.x*2.1 + t*(1.0 + fi*0.2) + fi*1.7); uv.x += 0.04*cos(uv.y*1.7 - t*0.8 + fi); }
    float w = sin(uv.y*8.0 + sin(uv.x*1.6 + t)*2.2)*0.5 + 0.5; float g = fbm(uv*1.8 + t*0.2);
    float f = clamp(pow(mix(w, g, 0.35), 1.4)*I, 0.0, 1.0); gl_FragColor = vec4(pal(f), 1.0); }`,
  gradiente: `void main(){ vec2 uv = gl_FragCoord.xy / R; vec2 q = uv * vec2(R.x/R.y, 1.0) * 1.2 / S; float t = T*0.05;
    float f = fbm(q + vec2(t, -t*0.7)) * 0.75 + 0.25*sin(q.x*1.3 + t*2.0 + sin(q.y*1.7 - t)) * 0.5 + 0.1;
    f = clamp(f*I, 0.0, 1.0); gl_FragColor = vec4(pal(f*0.85), 1.0); }`,
  cruz: `float box(vec2 p, vec2 b){ vec2 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }
    void main(){ vec2 p = (gl_FragCoord.xy - P*R) / R.y / S;
    float d = min(box(p - vec2(0.0, -0.05), vec2(0.035, 0.32)), box(p - vec2(0.0, 0.1), vec2(0.18, 0.033)));
    float pulse = 0.85 + 0.15*sin(T*0.8);
    float core = smoothstep(0.006, 0.0, d); float glow = exp(-max(d, 0.0)*18.0)*pulse; float halo = exp(-length(p)*2.6)*0.35;
    float a = atan(p.y, p.x); float rays = pow(sin(a*16.0 + T*0.2)*0.5 + 0.5, 6.0) * exp(-length(p)*3.0) * 0.4;
    float f = clamp(core + glow*0.8*I + halo + rays*I, 0.0, 1.0); gl_FragColor = vec4(pal(f), 1.0); }`,
};
let GL;
function getGL() {
  if (GL !== undefined) return GL;
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl', { preserveDrawingBuffer: true, antialias: false, alpha: false, powerPreference: 'high-performance' });
    if (!gl) return (GL = null);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
    GL = { c, gl, progs: {} };
    c.addEventListener('webglcontextlost', (e) => { e.preventDefault(); GL = undefined; });
  } catch { GL = null; }
  return GL;
}
function prog(name) {
  const g = getGL();
  if (!g) return null;
  if (g.progs[name] !== undefined) return g.progs[name];
  const { gl } = g;
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.warn(name, gl.getShaderInfoLog(s)); return null; } return s; };
  const vs = sh(gl.VERTEX_SHADER, 'attribute vec2 a; void main(){ gl_Position = vec4(a, 0.0, 1.0); }');
  const fs = sh(gl.FRAGMENT_SHADER, COMMON + FRAG[name]);
  if (!vs || !fs) return (g.progs[name] = null);
  const p = gl.createProgram();
  gl.attachShader(p, vs); gl.attachShader(p, fs); gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return (g.progs[name] = null);
  const u = {};
  ['R', 'T', 'C0', 'C1', 'C2', 'C3', 'S', 'I', 'P'].forEach((k) => (u[k] = gl.getUniformLocation(p, k)));
  return (g.progs[name] = { p, u, a: gl.getAttribLocation(p, 'a') });
}
const rgb = (hex) => { const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim()); const v = m ? parseInt(m[1], 16) : 0; return [(v >> 16 & 255) / 255, (v >> 8 & 255) / 255, (v & 255) / 255]; };
function drawShader(ctx, L, t) {
  const pr = prog(L.type);
  const W = ctx.canvas.width, H = ctx.canvas.height;
  if (!pr) { // sem WebGL: degradê simples com as cores
    const g = ctx.createLinearGradient(0, H, W, 0);
    (L.colors || []).forEach((c, i, a) => g.addColorStop(i / Math.max(1, a.length - 1), c));
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); return;
  }
  const { c, gl } = GL;
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
  gl.viewport(0, 0, W, H);
  gl.useProgram(pr.p);
  gl.enableVertexAttribArray(pr.a);
  gl.vertexAttribPointer(pr.a, 2, gl.FLOAT, false, 0, 0);
  const u = pr.u;
  gl.uniform2f(u.R, W, H);
  gl.uniform1f(u.T, t);
  const cs = L.colors || [];
  ['C0', 'C1', 'C2', 'C3'].forEach((k, i) => gl.uniform3fv(u[k], rgb(cs[i] || cs[cs.length - 1])));
  gl.uniform1f(u.S, Math.max(0.2, (+L.scale || 100) / 100));
  gl.uniform1f(u.I, Math.max(0.1, (+L.intensity || 100) / 100));
  gl.uniform2f(u.P, (+(L.x ?? 50)) / 100, 1 - (+(L.y ?? 50)) / 100);
  gl.drawArrays(gl.TRIANGLES, 0, 6);
  ctx.drawImage(c, 0, 0);
}

// ---------------------------------------------------------------- desenhos em canvas (2D)
const seeded = (seed) => () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
const mod = (a, b) => ((a % b) + b) % b;
function hexA(hex, a) { const [r, g, b] = rgb(hex); return `rgba(${(r * 255) | 0},${(g * 255) | 0},${(b * 255) | 0},${a})`; }

function drawBokeh(ctx, L, t) {
  const W = ctx.canvas.width, H = ctx.canvas.height, k = H / 1080;
  const rnd = seeded(11), cs = L.colors, n = Math.round(22 * (+L.intensity || 100) / 100);
  ctx.clearRect(0, 0, W, H);
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < n; i++) {
    const x = mod(rnd() * W + Math.sin(t * 0.05 + i) * 80 * k + t * 6 * k * (rnd() - 0.5), W + 400 * k) - 200 * k;
    const y = mod(rnd() * H - t * (4 + rnd() * 8) * k, H + 400 * k) - 200 * k;
    const r = (40 + rnd() * 170) * k * (+L.scale || 100) / 100;
    const c = cs[1 + ((rnd() * 3) | 0)] || '#fff';
    const a = (0.12 + rnd() * 0.28) * (0.7 + 0.3 * Math.sin(t * 0.4 + i * 1.7));
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, hexA(c, a)); g.addColorStop(0.7, hexA(c, a * 0.8)); g.addColorStop(1, hexA(c, 0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
}
function drawParticles(ctx, L, t) {
  const W = ctx.canvas.width, H = ctx.canvas.height, k = H / 1080;
  const rnd = seeded(23), cs = L.colors, n = Math.round(90 * (+L.intensity || 100) / 100);
  ctx.clearRect(0, 0, W, H);
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < n; i++) {
    const v = 25 + rnd() * 70, life = (H + 100 * k) / (v * k);
    const ph = mod(t + rnd() * life, life) / life; // 0..1
    const x = rnd() * W + Math.sin(t * (0.3 + rnd() * 0.5) + i) * 40 * k;
    const y = H + 40 * k - ph * (H + 100 * k);
    const s = (1.5 + rnd() * 4) * k * (+L.scale || 100) / 100;
    const a = Math.sin(ph * Math.PI) * (0.5 + 0.5 * Math.sin(t * 3 + i));
    const c = cs[2 + (i % 2)] || '#fff';
    const g = ctx.createRadialGradient(x, y, 0, x, y, s * 4);
    g.addColorStop(0, hexA(c, a)); g.addColorStop(1, hexA(c, 0));
    ctx.fillStyle = g; ctx.fillRect(x - s * 4, y - s * 4, s * 8, s * 8);
  }
  ctx.globalCompositeOperation = 'source-over';
}
function drawStars(ctx, L, t) {
  const W = ctx.canvas.width, H = ctx.canvas.height, k = H / 1080;
  const rnd = seeded(5), cs = L.colors, n = Math.round(220 * (+L.intensity || 100) / 100);
  ctx.clearRect(0, 0, W, H);
  for (let i = 0; i < n; i++) {
    const x = mod(rnd() * W + t * 3 * k * rnd(), W), y = rnd() * H, s = (0.6 + rnd() * 2.2) * k * (+L.scale || 100) / 100;
    const a = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(t * (0.8 + rnd() * 2.5) + i * 3.1));
    ctx.fillStyle = hexA(cs[3] || '#fff', a);
    ctx.beginPath(); ctx.arc(x, y, s, 0, Math.PI * 2); ctx.fill();
  }
}
function drawVignette(ctx, L) {
  const W = ctx.canvas.width, H = ctx.canvas.height, s = (+L.scale || 100) / 100;
  ctx.clearRect(0, 0, W, H);
  const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.25 * s, W / 2, H / 2, Math.hypot(W, H) * 0.55);
  g.addColorStop(0, hexA(L.colors[0] || '#000', 0)); g.addColorStop(1, hexA(L.colors[0] || '#000', Math.min(1, (+L.intensity || 100) / 100)));
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
}

// Nomes de Deus: o texto é desenhado uma vez (pesado) e depois só anima (zoom lento + brilho passando)
function namesList(L) { return String(L.names || NAMES_DEFAULT).split(/[,\n;]+/).map((s) => s.trim().toUpperCase()).filter(Boolean); }
function textAlong(ctx, pts, text, fs) {
  // escreve o texto repetido ao longo de uma linha (lista de pontos), seguindo a direção dela
  const segs = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) { const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); segs.push([total, l, i]); total += l; }
  let s = fs * 0.2, j = 0;
  const at = (d) => {
    while (j < segs.length - 1 && segs[j][0] + segs[j][1] < d) j++;
    while (j > 0 && segs[j][0] > d) j--;
    const [s0, l, i] = segs[j];
    const f = l ? (d - s0) / l : 0, a = pts[i - 1], b = pts[i];
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, Math.atan2(b[1] - a[1], b[0] - a[0])];
  };
  let k = 0;
  while (s < total) {
    const ch = text[k++ % text.length];
    const w = ctx.measureText(ch).width + fs * 0.06;
    if (s + w > total) break;
    const [x, y, ang] = at(s + w / 2);
    ctx.save(); ctx.translate(x, y); ctx.rotate(ang); ctx.fillText(ch, 0, 0); ctx.restore();
    s += w;
  }
}
function renderNames(L, W, H) {
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  const names = namesList(L);
  const seq = (i) => { const r = []; for (let k = 0; k < names.length; k++) r.push(names[(k + i * 5) % names.length]); return r.join('   ·   ') + '   ·   '; };
  const cx = W * (+(L.x ?? 50)) / 100, cy = H * (+(L.y ?? 44)) / 100;
  const sc = (+L.scale || 100) / 100;
  const [c0, c1, c2, c3] = L.colors;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const font = (fs) => `${fs.toFixed(1)}px Anton, "Arial Narrow", Impact, sans-serif`;
  if (L.shape === 'parede') {
    const fs = 54 * (H / 1080) * sc, rows = Math.ceil(H / (fs * 1.25)) + 1;
    // desenha cada linha num canvas largo (2x) para rolar sem emenda
    const strip = document.createElement('canvas'); strip.width = W * 2; strip.height = rows * fs * 1.25;
    const sx = strip.getContext('2d'); sx.textBaseline = 'middle'; sx.font = font(fs);
    for (let r = 0; r < rows; r++) {
      const txt = seq(r), y = (r + 0.5) * fs * 1.25;
      sx.fillStyle = r % 3 === 1 ? c3 : hexA(c2, 0.55);
      let x = 0; const tw = sx.measureText(txt).width;
      while (x < W * 2) { sx.fillText(txt, x, y); x += tw; }
    }
    return { strip, rows, rowH: fs * 1.25 };
  }
  let paths = [];
  if (L.shape === 'cruz') {
    // contorno da cruz, várias vezes para fora (como linhas de texto)
    for (let i = 0; i < 7; i++) {
      const g = i * 44 * (H / 1080) * sc, u = H / 1080 * sc;
      const hw = 70 * u + g, top = cy - 330 * u - g, bot = cy + 420 * u + g, ay = cy - 150 * u - g, by = cy - 50 * u + g, aw = 280 * u + g;
      const pts = [[cx - hw, bot], [cx - hw, by], [cx - aw, by], [cx - aw, ay], [cx - hw, ay], [cx - hw, top], [cx + hw, top], [cx + hw, ay], [cx + aw, ay], [cx + aw, by], [cx + hw, by], [cx + hw, bot], [cx - hw, bot]];
      paths.push({ pts, fs: (28 + i * 3) * (H / 1080) * sc, a: 1 - i * 0.11 });
    }
  } else {
    // portal em arco: pernas retas + meia-lua em cima, anéis cada vez maiores
    let a = 150 * (H / 1080) * sc;
    for (let i = 0; i < 16 && a < Math.max(W, H) * 1.1; i++) {
      const pts = [[cx - a, H + 40]];
      for (let s = 0; s <= 64; s++) { const ang = Math.PI + (s / 64) * Math.PI; pts.push([cx + Math.cos(ang) * a, cy + Math.sin(ang) * a]); }
      pts.push([cx + a, H + 40]);
      const fs = a * 0.14;
      paths.push({ pts, fs, a: Math.min(1, 0.35 + i * 0.09) });
      a *= 1 + 0.155 * 1.1;
    }
  }
  paths.forEach((p, i) => {
    ctx.font = font(p.fs);
    ctx.fillStyle = hexA(i % 4 === 1 ? c3 : c2, p.a);
    textAlong(ctx, p.pts, seq(i), p.fs);
  });
  return { img: c };
}
function drawNames(ctx, L, t, cache) {
  const W = ctx.canvas.width, H = ctx.canvas.height;
  const key = JSON.stringify([L.shape, L.names, L.colors, L.scale, L.x, L.y, W, H]);
  if (cache.key !== key) { cache.key = key; cache.r = renderNames(L, W, H); }
  const r = cache.r;
  ctx.clearRect(0, 0, W, H);
  if (r.strip) {
    for (let i = 0; i < r.rows; i++) {
      const off = mod(t * (18 + (i % 3) * 7) * (i % 2 ? -1 : 1) * (H / 1080), W);
      ctx.drawImage(r.strip, off, i * r.rowH, W, r.rowH, 0, i * r.rowH, W, r.rowH);
    }
  } else {
    const cx = W * (+(L.x ?? 50)) / 100, cy = H * (+(L.y ?? 44)) / 100;
    const z = 1 + 0.035 * (0.5 + 0.5 * Math.sin(t * 0.12));
    ctx.save(); ctx.translate(cx, cy); ctx.scale(z, z); ctx.translate(-cx, -cy); ctx.drawImage(r.img, 0, 0); ctx.restore();
  }
  // brilho passando por cima do texto
  const I = (+L.intensity || 100) / 100;
  ctx.globalCompositeOperation = 'source-atop';
  const p = mod(t * 0.08, 1.6) - 0.3;
  const g = ctx.createLinearGradient(W * (p - 0.25), 0, W * (p + 0.25), H * 0.3);
  g.addColorStop(0, hexA(L.colors[3], 0)); g.addColorStop(0.5, hexA(L.colors[3], 0.75 * I)); g.addColorStop(1, hexA(L.colors[3], 0));
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  ctx.globalCompositeOperation = 'source-over';
}

const DRAW2D = { bokeh: drawBokeh, particulas: drawParticles, estrelas: drawStars, vinheta: drawVignette, nomes: drawNames };
// resolução de cada tipo (fração da tela): shaders suaves podem ser menores (fica leve e não perde nada)
const QUALITY = { fluido: 0.4, aurora: 0.4, seda: 0.45, gradiente: 0.3, tunel: 0.55, raios: 0.55, cruz: 0.5, nomes: 0.8, bokeh: 0.5, particulas: 0.6, estrelas: 0.7, vinheta: 0.25 };

// ---------------------------------------------------------------- montar no palco
const running = new Set();
let raf = 0, lastFrame = 0;
const clock = () => (Date.now() / 1000) % 7200;
function loop(now) {
  raf = 0;
  if (!running.size) return;
  raf = requestAnimationFrame(loop);
  if (now - lastFrame < 31) return; // ~30 quadros por segundo: suave e leve
  lastFrame = now;
  const t = clock();
  for (const d of running) d.frame(t);
}
export function mountDesign(host, layers, { live = true } = {}) {
  host.classList.add('design-bg');
  const items = [];
  let destroyed = false;
  function build() {
    host.innerHTML = '';
    items.length = 0;
    (layers || []).forEach((L) => {
      if (!L || L.hidden || (!FRAG[L.type] && !DRAW2D[L.type])) return;
      const cv = document.createElement('canvas');
      cv.className = 'dz-layer';
      cv.style.mixBlendMode = L.blend || 'normal';
      cv.style.opacity = String(Math.max(0, Math.min(100, +(L.opacity ?? 100))) / 100);
      host.appendChild(cv);
      items.push({ L, cv, ctx: cv.getContext('2d'), cache: {} });
    });
    size();
  }
  // escala real na tela (prévias pequenas do painel desenham bem menos pixels)
  let shown = 1, nFrame = 0;
  const shownK = () => { const W = host.clientWidth || 1920; const r = host.getBoundingClientRect().width; return r ? Math.max(0.2, Math.min(1, (r / W) * (devicePixelRatio || 1))) : 1; };
  function size() {
    const W = host.clientWidth || 1920, H = host.clientHeight || 1080;
    shown = shownK();
    items.forEach((it) => {
      const q = (live ? QUALITY[it.L.type] || 0.5 : Math.min(0.3, QUALITY[it.L.type] || 0.3)) * Math.max(shown, it.L.type === 'nomes' ? 0.45 : 0.3);
      const w = Math.max(64, Math.round(W * q)), h = Math.max(36, Math.round(H * q));
      if (it.cv.width !== w || it.cv.height !== h) { it.cv.width = w; it.cv.height = h; it.cache = {}; }
    });
  }
  const api = {
    frame(t) {
      if (destroyed) return;
      if (live && ++nFrame % 60 === 0 && Math.abs(shownK() - shown) > 0.12) size();
      for (const it of items) {
        const sp = (+it.L.speed || 100) / 100;
        const tt = t * sp;
        try { if (FRAG[it.L.type]) drawShader(it.ctx, it.L, tt); else DRAW2D[it.L.type](it.ctx, it.L, tt, it.cache); } catch (e) { console.warn('design', e); }
      }
    },
    update(next) { layers = next; build(); api.frame(live ? clock() : 40); },
    destroy() { destroyed = true; running.delete(api); ro?.disconnect(); host.innerHTML = ''; },
  };
  let ro = null;
  try { ro = new ResizeObserver(() => { size(); api.frame(live ? clock() : 40); }); ro.observe(host); } catch {}
  build();
  if (live) { running.add(api); if (!raf) raf = requestAnimationFrame(loop); }
  // fontes chegando depois: redesenha o texto
  try { Promise.all([document.fonts?.load?.('40px Anton'), document.fonts?.ready]).then(() => { items.forEach((it) => (it.cache = {})); api.frame(live ? clock() : 40); }); } catch {}
  api.frame(live ? clock() : 40);
  return api;
}
