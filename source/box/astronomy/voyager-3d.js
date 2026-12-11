/* ============================================================================
 * source/box/astronomy/voyager-3d.js
 * 天文馆 · 真 WebGL / Three.js 3D 太阳系星海渲染引擎（纯静态自托管，零外部依赖）
 * ========================================================================== */
(function () {
  'use strict';

  var WORLD_R = 100;
  var RAD = Math.PI / 180;
  var DAY = 86400000;

  function cl(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function easeCubic(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
  function seeded(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* ── 程序化 Canvas 纹理：太阳辉光、星尘光点、八大行星地表与云带、土星冰环 ── */
  function makeGlowTexture(stops, spikes) {
    var c = document.createElement('canvas');
    c.width = c.height = 256;
    var ctx = c.getContext('2d');
    var cx = 128, cy = 128;
    var g = ctx.createRadialGradient(cx, cy, 0, cx, cy, 128);
    for (var i = 0; i < stops.length; i++) g.addColorStop(stops[i][0], stops[i][1]);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
    if (spikes) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      var gh = ctx.createLinearGradient(0, cy, 256, cy);
      gh.addColorStop(0, 'rgba(255,232,175,0)');
      gh.addColorStop(0.45, 'rgba(255,244,210,0.42)');
      gh.addColorStop(0.5, 'rgba(255,254,242,0.88)');
      gh.addColorStop(0.55, 'rgba(255,244,210,0.42)');
      gh.addColorStop(1, 'rgba(255,232,175,0)');
      ctx.fillStyle = gh;
      ctx.fillRect(0, cy - 1.6, 256, 3.2);
      var gv = ctx.createLinearGradient(cx, 0, cx, 256);
      gv.addColorStop(0, 'rgba(255,232,175,0)');
      gv.addColorStop(0.45, 'rgba(255,244,210,0.38)');
      gv.addColorStop(0.5, 'rgba(255,254,242,0.82)');
      gv.addColorStop(0.55, 'rgba(255,244,210,0.38)');
      gv.addColorStop(1, 'rgba(255,232,175,0)');
      ctx.fillStyle = gv;
      ctx.fillRect(cx - 1.5, 0, 3.0, 256);
      ctx.restore();
    }
    return c;
  }

  function makePlanetCanvas(key) {
    var w = 512, h = 256;
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    var ctx = c.getContext('2d');
    var rnd = seeded(key.split('').reduce(function (s, ch) { return s * 131 + ch.charCodeAt(0); }, 77));

    function bands(list, wobble) {
      for (var y = 0; y < h; y++) {
        var v = y / h;
        var col = list[list.length - 1][1];
        for (var i = 0; i < list.length - 1; i++) {
          if (v >= list[i][0] && v <= list[i + 1][0]) {
            var f = (v - list[i][0]) / Math.max(1e-4, list[i + 1][0] - list[i][0]);
            var a = list[i][1], b = list[i + 1][1];
            col = [
              Math.round(a[0] + (b[0] - a[0]) * f),
              Math.round(a[1] + (b[1] - a[1]) * f),
              Math.round(a[2] + (b[2] - a[2]) * f)
            ];
            break;
          }
        }
        ctx.fillStyle = 'rgb(' + col[0] + ',' + col[1] + ',' + col[2] + ')';
        ctx.fillRect(0, y, w, 1);
      }
      if (wobble) {
        for (var k = 0; k < wobble; k++) {
          var yy = rnd() * h, hh = 2 + rnd() * 9;
          var alpha = 0.08 + rnd() * 0.14;
          ctx.fillStyle = rnd() < 0.5 ? 'rgba(255,245,225,' + alpha + ')' : 'rgba(65,35,20,' + alpha + ')';
          ctx.beginPath();
          ctx.moveTo(0, yy);
          for (var x = 0; x <= w; x += 24) {
            ctx.lineTo(x, yy + Math.sin(x / w * Math.PI * 4 + k) * (1.5 + rnd() * 3.5));
          }
          ctx.lineTo(w, yy + hh);
          ctx.lineTo(0, yy + hh);
          ctx.closePath();
          ctx.fill();
        }
      }
    }

    if (key === 'mercury') {
      bands([[0, [152, 146, 138]], [0.5, [178, 170, 159]], [1, [142, 136, 128]]], 0);
      for (var m = 0; m < 95; m++) {
        var mx = rnd() * w, my = rnd() * h, mr = 2 + rnd() * 14;
        ctx.fillStyle = 'rgba(72,66,60,' + (0.14 + rnd() * 0.24) + ')';
        ctx.beginPath(); ctx.arc(mx, my, mr, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = 'rgba(235,228,218,' + (0.12 + rnd() * 0.15) + ')';
        ctx.lineWidth = 1; ctx.stroke();
      }
    } else if (key === 'venus') {
      bands([
        [0, [214, 174, 112]], [0.22, [238, 206, 148]], [0.5, [248, 224, 172]],
        [0.78, [226, 186, 126]], [1, [196, 152, 92]]
      ], 26);
    } else if (key === 'earth') {
      var og = ctx.createLinearGradient(0, 0, 0, h);
      og.addColorStop(0, '#1c4f92'); og.addColorStop(0.5, '#0e3c7c'); og.addColorStop(1, '#184a8a');
      ctx.fillStyle = og; ctx.fillRect(0, 0, w, h);
      // 柔和程序化大陆群
      for (var ci = 0; ci < 22; ci++) {
        var cx = rnd() * w, cy = 28 + rnd() * (h - 56), cr = 18 + rnd() * 44;
        for (var sub = 0; sub < 7; sub++) {
          var sx = (cx + (rnd() - 0.5) * cr * 1.4 + w) % w;
          var sy = cl(cy + (rnd() - 0.5) * cr * 0.75, 18, h - 18);
          var sr = cr * (0.28 + rnd() * 0.55);
          var warm = Math.abs(sy - h * 0.5) < h * 0.18 && rnd() < 0.45;
          ctx.fillStyle = warm ? 'rgba(176,154,104,0.85)' : 'rgba(54,128,88,0.88)';
          ctx.beginPath(); ctx.ellipse(sx, sy, sr * 1.2, sr * 0.72, rnd() * Math.PI, 0, Math.PI * 2); ctx.fill();
        }
      }
      // 南北极冰盖
      var p1 = ctx.createLinearGradient(0, 0, 0, 26);
      p1.addColorStop(0, 'rgba(240,248,255,0.96)'); p1.addColorStop(1, 'rgba(240,248,255,0)');
      ctx.fillStyle = p1; ctx.fillRect(0, 0, w, 26);
      var p2 = ctx.createLinearGradient(0, h - 28, 0, h);
      p2.addColorStop(0, 'rgba(240,248,255,0)'); p2.addColorStop(1, 'rgba(240,248,255,0.96)');
      ctx.fillStyle = p2; ctx.fillRect(0, h - 28, w, 28);
    } else if (key === 'mars') {
      bands([
        [0, [214, 128, 86]], [0.3, [196, 98, 56]], [0.55, [176, 82, 44]],
        [0.8, [206, 112, 68]], [1, [188, 96, 56]]
      ], 10);
      for (var mr2 = 0; mr2 < 36; mr2++) {
        ctx.fillStyle = rnd() < 0.6 ? 'rgba(92,38,22,0.28)' : 'rgba(242,168,122,0.22)';
        ctx.beginPath();
        ctx.ellipse(rnd() * w, 20 + rnd() * (h - 40), 12 + rnd() * 38, 6 + rnd() * 20, rnd() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = 'rgba(245,238,232,0.82)'; ctx.fillRect(0, 0, w, 10); ctx.fillRect(0, h - 10, w, 10);
    } else if (key === 'jupiter') {
      bands([
        [0.00, [146, 124, 104]], [0.12, [196, 168, 134]], [0.22, [174, 114, 78]],
        [0.32, [238, 222, 194]], [0.42, [196, 128, 82]], [0.50, [242, 228, 202]],
        [0.58, [186, 108, 68]], [0.68, [232, 212, 184]], [0.78, [174, 132, 98]],
        [0.90, [188, 164, 136]], [1.00, [132, 116, 100]]
      ], 34);
      // 大红斑
      ctx.save();
      var gsx = w * 0.62, gsy = h * 0.61;
      var grs = ctx.createRadialGradient(gsx, gsy, 3, gsx, gsy, 28);
      grs.addColorStop(0, 'rgba(218,92,52,0.95)');
      grs.addColorStop(0.55, 'rgba(196,78,44,0.82)');
      grs.addColorStop(1, 'rgba(232,192,154,0)');
      ctx.fillStyle = grs;
      ctx.beginPath(); ctx.ellipse(gsx, gsy, 28, 15, 0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    } else if (key === 'saturn') {
      bands([
        [0.00, [168, 148, 112]], [0.16, [218, 196, 148]], [0.34, [242, 224, 178]],
        [0.50, [232, 210, 162]], [0.66, [244, 226, 182]], [0.84, [208, 184, 136]],
        [1.00, [156, 138, 104]]
      ], 18);
    } else if (key === 'uranus') {
      bands([
        [0, [152, 224, 226]], [0.35, [178, 238, 238]], [0.65, [142, 216, 220]], [1, [120, 198, 206]]
      ], 8);
    } else {
      bands([
        [0, [34, 72, 174]], [0.28, [52, 102, 218]], [0.5, [42, 88, 206]],
        [0.72, [68, 122, 236]], [1, [28, 62, 158]]
      ], 16);
      for (var ns = 0; ns < 10; ns++) {
        ctx.fillStyle = 'rgba(190,224,255,0.30)';
        ctx.fillRect(rnd() * w, 30 + rnd() * (h - 60), 28 + rnd() * 58, 2 + rnd() * 3);
      }
    }
    return c;
  }

  function makeEarthCloudsCanvas() {
    var w = 512, h = 256;
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    var ctx = c.getContext('2d');
    var rnd = seeded(19900214);
    for (var i = 0; i < 90; i++) {
      var x = rnd() * w, y = 16 + rnd() * (h - 32);
      var rx = 16 + rnd() * 52, ry = 4 + rnd() * 14;
      var g = ctx.createRadialGradient(x, y, 1, x, y, rx);
      g.addColorStop(0, 'rgba(255,255,255,' + (0.28 + rnd() * 0.34) + ')');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.ellipse(x, y, rx, ry, (rnd() - 0.5) * 0.35, 0, Math.PI * 2); ctx.fill();
    }
    return c;
  }

  function makeSaturnRingCanvas() {
    var w = 512, h = 4;
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    var ctx = c.getContext('2d');
    for (var x = 0; x < w; x++) {
      var u = x / (w - 1); // 0 = 内缘, 1 = 外缘
      var a = 0;
      var r = 236, g = 214, b = 168;
      if (u < 0.08) { a = 0; }
      else if (u < 0.24) { a = (u - 0.08) / 0.16 * 0.28; r = 195; g = 178; b = 148; } // C 环
      else if (u < 0.62) {
        a = 0.68 + 0.24 * Math.sin(u * 95) * 0.5 + 0.14 * Math.cos(u * 210);
        r = 246; g = 226; b = 184; // 亮 B 环
      } else if (u < 0.69) {
        a = 0.06; // 卡西尼环缝
      } else if (u < 0.94) {
        a = 0.54 + 0.16 * Math.sin(u * 130);
        if (u > 0.87 && u < 0.89) a = 0.12; // 恩克环缝
        r = 228; g = 206; b = 164; // A 环
      } else {
        a = Math.max(0, (1 - u) / 0.06 * 0.34);
      }
      ctx.fillStyle = 'rgba(' + r + ',' + g + ',' + b + ',' + cl(a, 0, 0.94).toFixed(3) + ')';
      ctx.fillRect(x, 0, 1, h);
    }
    return c;
  }

  /* ── 主入口：动态加载本地自托管 Three.js 并初始化 3D 太阳系 ── */
  window.initVoyager3D = async function initVoyager3D(host) {
    var THREE = await import('./lib/three.module.min.js');
    var container = host.container;
    var isMob = function () { return window.innerWidth <= 900; };

    /* ── 1) Renderer / Scene / Camera ── */
    var renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance'
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMob() ? 1.75 : 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.16;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    var canvas = renderer.domElement;
    canvas.id = 'glChart';
    canvas.className = 'gl-canvas';
    container.insertBefore(canvas, container.firstChild);

    var scene = new THREE.Scene();
    scene.background = new THREE.Color(0x03050b);

    var W = Math.max(260, container.clientWidth || 800);
    var H = Math.max(240, container.clientHeight || 600);
    renderer.setSize(W, H, false);

    var camera = new THREE.PerspectiveCamera(42, W / H, 0.25, 3200);

    // 灯光：太阳真实点光源 + 冷星际环境补光 + 特写模式柔和星光补光（防止转到夜半球过暗）
    var sunLight = new THREE.PointLight(0xfff1d6, 3.6, 0, 0);
    sunLight.position.set(0, 0, 0);
    scene.add(sunLight);
    scene.add(new THREE.AmbientLight(0x283a5c, 0.62));
    scene.add(new THREE.HemisphereLight(0x5274a8, 0x0d1220, 0.36));
    var focusFillLight = new THREE.PointLight(0xc2d8ff, 0, 0, 0);
    scene.add(focusFillLight);

    /* ── 2) 宇宙深空天穹（自定义 GLSL 银河与星云着色器） ── */
    var skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: { uTime: { value: 0 } },
      vertexShader: [
        'varying vec3 vDir;',
        'void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }'
      ].join('\n'),
      fragmentShader: [
        'varying vec3 vDir;',
        'uniform float uTime;',
        'float hash(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }',
        'float noise(vec3 x){',
        '  vec3 i = floor(x), f = fract(x); f = f*f*(3.0-2.0*f);',
        '  return mix(mix(mix(hash(i+vec3(0,0,0)),hash(i+vec3(1,0,0)),f.x),',
        '                 mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),',
        '             mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),',
        '                 mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);',
        '}',
        'float fbm(vec3 p){ float v=0.0,a=0.5; for(int i=0;i<4;i++){ v+=a*noise(p); p*=2.08; a*=0.5; } return v; }',
        'void main(){',
        '  vec3 d = normalize(vDir);',
        '  vec3 base = mix(vec3(0.012, 0.019, 0.042), vec3(0.022, 0.036, 0.072), smoothstep(-0.6, 0.85, d.y));',
        '  vec3 mwAxis = normalize(vec3(0.26, 0.84, 0.48));',
        '  float lat = abs(dot(d, mwAxis));',
        '  float band = exp(-pow(lat * 3.6, 1.35));',
        '  float n1 = fbm(d * 4.2 + vec3(0.0, uTime * 0.002, 0.0));',
        '  float n2 = fbm(d * 8.8 + vec3(4.2, 1.7, 2.9));',
        '  float rift = smoothstep(0.40, 0.70, n2);',
        '  float core = pow(max(0.0, dot(d, normalize(vec3(0.45, 0.12, -0.88)))), 2.6);',
        '  vec3 mwCol = mix(vec3(0.09, 0.21, 0.42), vec3(0.24, 0.16, 0.42), n1);',
        '  mwCol = mix(mwCol, vec3(0.46, 0.32, 0.20), core * 0.62);',
        '  vec3 col = base + mwCol * band * (0.62 + 0.92 * n1) * (1.0 - 0.38 * rift);',
        '  float neb = pow(fbm(d * 3.0 + vec3(7.1, 2.4, 1.3)), 2.6);',
        '  col += vec3(0.05, 0.19, 0.24) * neb * 0.85;',
        '  gl_FragColor = vec4(col, 1.0);',
        '}'
      ].join('\n')
    });
    scene.add(new THREE.Mesh(new THREE.SphereGeometry(1500, 32, 24), skyMat));

    /* ── 3) 3,200 颗 3D 色温闪烁恒星海（沿银河带富集） ── */
    var starCount = isMob() ? 1800 : 3200;
    var starGeo = new THREE.BufferGeometry();
    var starPos = new Float32Array(starCount * 3);
    var starCol = new Float32Array(starCount * 3);
    var starSize = new Float32Array(starCount);
    var starPhase = new Float32Array(starCount);
    var sRnd = seeded(19770905);
    var palette = [
      new THREE.Color(0xc2dfff),
      new THREE.Color(0xeef5ff),
      new THREE.Color(0xffffff),
      new THREE.Color(0xfff1d2),
      new THREE.Color(0xffc992)
    ];
    var mwU = new THREE.Vector3(0.32, 0.86, 0.40).normalize();
    var mwT1 = new THREE.Vector3(1, 0, 0).cross(mwU).normalize();
    var mwT2 = mwU.clone().cross(mwT1).normalize();
    var tmpV = new THREE.Vector3();
    for (var si = 0; si < starCount; si++) {
      var dist = 540 + sRnd() * 780;
      if (sRnd() < 0.42) {
        var ang = sRnd() * Math.PI * 2;
        var lat = (sRnd() + sRnd() + sRnd() - 1.5) * 0.24;
        tmpV.copy(mwT1).multiplyScalar(Math.cos(ang))
          .addScaledVector(mwT2, Math.sin(ang))
          .addScaledVector(mwU, lat)
          .normalize().multiplyScalar(dist);
      } else {
        var u = sRnd() * 2 - 1, phi = sRnd() * Math.PI * 2;
        var sr = Math.sqrt(Math.max(0, 1 - u * u));
        tmpV.set(sr * Math.cos(phi), u, sr * Math.sin(phi)).multiplyScalar(dist);
      }
      starPos[si * 3] = tmpV.x; starPos[si * 3 + 1] = tmpV.y; starPos[si * 3 + 2] = tmpV.z;
      var bright = sRnd() < 0.075;
      var c0 = palette[bright ? (sRnd() < 0.5 ? 0 : 3) : Math.floor(sRnd() * palette.length)];
      starCol[si * 3] = c0.r; starCol[si * 3 + 1] = c0.g; starCol[si * 3 + 2] = c0.b;
      starSize[si] = bright ? (4.6 + sRnd() * 4.2) : (1.5 + sRnd() * 2.4);
      starPhase[si] = sRnd() * Math.PI * 2;
    }
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    starGeo.setAttribute('color', new THREE.BufferAttribute(starCol, 3));
    starGeo.setAttribute('aSize', new THREE.BufferAttribute(starSize, 1));
    starGeo.setAttribute('aPhase', new THREE.BufferAttribute(starPhase, 1));
    var starMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uDpr: { value: renderer.getPixelRatio() }, uReduce: { value: 0 } },
      vertexShader: [
        'attribute float aSize; attribute float aPhase; attribute vec3 color;',
        'varying vec3 vColor; varying float vTw;',
        'uniform float uTime; uniform float uDpr; uniform float uReduce;',
        'void main(){',
        '  vColor = color;',
        '  vTw = mix(0.76 + 0.24 * sin(uTime * 1.4 + aPhase * 3.0), 1.0, uReduce);',
        '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
        '  gl_PointSize = clamp(aSize * uDpr * (520.0 / max(120.0, -mv.z)), 1.0, 14.0);',
        '  gl_Position = projectionMatrix * mv;',
        '}'
      ].join('\n'),
      fragmentShader: [
        'varying vec3 vColor; varying float vTw;',
        'void main(){',
        '  vec2 p = gl_PointCoord - 0.5;',
        '  float d2 = dot(p, p);',
        '  if(d2 > 0.25) discard;',
        '  float core = exp(-d2 * 36.0);',
        '  float halo = exp(-d2 * 10.0) * 0.42;',
        '  gl_FragColor = vec4(vColor, (core + halo) * vTw);',
        '}'
      ].join('\n')
    });
    scene.add(new THREE.Points(starGeo, starMat));

    /* ── 4) 炽烈动态太阳（GLSL 等离子体光球 + 体积日冕 + 光学十字星芒） ── */
    var sunGroup = new THREE.Group();
    scene.add(sunGroup);

    var sunMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      vertexShader: [
        'varying vec3 vNorm; varying vec3 vPos; varying vec3 vView;',
        'void main(){',
        '  vPos = normalize(position);',
        '  vNorm = normalize(normalMatrix * normal);',
        '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
        '  vView = normalize(-mv.xyz);',
        '  gl_Position = projectionMatrix * mv;',
        '}'
      ].join('\n'),
      fragmentShader: [
        'varying vec3 vNorm; varying vec3 vPos; varying vec3 vView;',
        'uniform float uTime;',
        'float hash(vec3 p){ p=fract(p*0.3183099+0.1); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }',
        'float noise(vec3 x){',
        '  vec3 i=floor(x), f=fract(x); f=f*f*(3.0-2.0*f);',
        '  return mix(mix(mix(hash(i+vec3(0,0,0)),hash(i+vec3(1,0,0)),f.x),',
        '                 mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),',
        '             mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),',
        '                 mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);',
        '}',
        'float fbm(vec3 p){ float v=0.0,a=0.5; for(int i=0;i<4;i++){ v+=a*noise(p); p*=2.15; a*=0.5; } return v; }',
        'void main(){',
        '  float n = fbm(vPos * 5.2 + vec3(uTime * 0.12, -uTime * 0.08, uTime * 0.06));',
        '  float n2 = fbm(vPos * 10.5 - vec3(uTime * 0.16, uTime * 0.10, 0.0));',
        '  float heat = clamp(n * 0.65 + n2 * 0.45, 0.0, 1.0);',
        '  float rim = 1.0 - max(0.0, dot(vNorm, vView));',
        '  vec3 col = mix(vec3(0.95, 0.42, 0.08), vec3(1.0, 0.78, 0.28), heat);',
        '  col = mix(col, vec3(1.0, 0.99, 0.90), smoothstep(0.55, 0.95, heat) * (1.0 - rim * 0.4));',
        '  col += vec3(1.0, 0.62, 0.18) * pow(rim, 2.2) * 0.85;',
        '  gl_FragColor = vec4(col * 1.25, 1.0);',
        '}'
      ].join('\n')
    });
    var sunMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 36, 28), sunMat);
    sunGroup.add(sunMesh);

    var sunInnerTex = new THREE.CanvasTexture(makeGlowTexture([
      [0, 'rgba(255,254,242,1)'], [0.18, 'rgba(255,232,162,0.88)'],
      [0.45, 'rgba(255,176,72,0.34)'], [0.75, 'rgba(242,126,38,0.08)'], [1, 'rgba(242,126,38,0)']
    ], true));
    var sunInnerSprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: sunInnerTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false
    }));
    sunGroup.add(sunInnerSprite);

    var sunOuterTex = new THREE.CanvasTexture(makeGlowTexture([
      [0, 'rgba(255,204,116,0.38)'], [0.35, 'rgba(245,156,64,0.14)'],
      [0.7, 'rgba(220,120,40,0.03)'], [1, 'rgba(0,0,0,0)']
    ], false));
    var sunOuterSprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: sunOuterTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false
    }));
    sunGroup.add(sunOuterSprite);

    /* ── 5) 3D 日球层太阳风气泡（121 AU Fresnel 半透明发光球壳 + 边界环） ── */
    var helioMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(0x39c5bb) }, uOpacity: { value: 0.26 } },
      vertexShader: [
        'varying vec3 vN; varying vec3 vV; varying vec3 vLocal;',
        'void main(){',
        '  vLocal = normalize(position);',
        '  vN = normalize(normalMatrix * normal);',
        '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
        '  vV = normalize(-mv.xyz);',
        '  gl_Position = projectionMatrix * mv;',
        '}'
      ].join('\n'),
      fragmentShader: [
        'varying vec3 vN; varying vec3 vV; varying vec3 vLocal;',
        'uniform float uTime; uniform vec3 uColor; uniform float uOpacity;',
        'void main(){',
        '  float fres = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 3.1);',
        '  float latWave = 0.80 + 0.20 * sin(vLocal.y * 14.0 - uTime * 0.65);',
        '  float eq = exp(-abs(vLocal.y) * 24.0) * 0.18;',
        '  float a = (fres * latWave + eq) * uOpacity;',
        '  vec3 col = mix(uColor, vec3(0.74, 0.99, 0.97), fres * 0.72);',
        '  gl_FragColor = vec4(col, a);',
        '}'
      ].join('\n')
    });
    var helioMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 56, 40), helioMat);
    scene.add(helioMesh);

    /* ── 6) 3D 立体小行星带 & 柯伊伯带柔光微尘粒子 ── */
    var dustTex = new THREE.CanvasTexture(makeGlowTexture([
      [0, 'rgba(255,255,255,1)'], [0.35, 'rgba(255,255,255,0.68)'],
      [0.72, 'rgba(255,255,255,0.16)'], [1, 'rgba(255,255,255,0)']
    ], false));
    function makeBelt(count, seed, minAu, maxAu, spreadY, colorHex, sizePx, opacity) {
      var rnd = seeded(seed);
      var raw = [];
      var geo = new THREE.BufferGeometry();
      var pos = new Float32Array(count * 3);
      var col = new Float32Array(count * 3);
      var baseC = new THREE.Color(colorHex);
      var hiC = baseC.clone().lerp(new THREE.Color(0xffffff), 0.45);
      for (var i = 0; i < count; i++) {
        var u = (rnd() + rnd()) * 0.5;
        var au = minAu + u * (maxAu - minAu);
        var lam = rnd() * Math.PI * 2;
        var yFac = (rnd() - 0.5) * spreadY;
        raw.push({ au: au, lam: lam, yFac: yFac });
        var cc = rnd() < 0.28 ? hiC : baseC;
        col[i * 3] = cc.r; col[i * 3 + 1] = cc.g; col[i * 3 + 2] = cc.b;
      }
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      var mat = new THREE.PointsMaterial({
        map: dustTex, size: sizePx, sizeAttenuation: true, vertexColors: true,
        transparent: true, opacity: opacity, blending: THREE.AdditiveBlending, depthWrite: false
      });
      var pts = new THREE.Points(geo, mat);
      scene.add(pts);
      return { pts: pts, geo: geo, pos: pos, raw: raw };
    }
    var astBelt = makeBelt(isMob() ? 650 : 1250, 197701, 2.15, 3.35, 0.08, 0xe8cfa4, 1.55, 0.34);
    var kuiperBelt = makeBelt(isMob() ? 950 : 1900, 200601, 30.2, 49.8, 0.13, 0x7cbde8, 1.85, 0.32);

    /* ── 7) 3D 黄道面参考环 + 360° 精密天文罗盘环 ── */
    var ringGroup = new THREE.Group();
    scene.add(ringGroup);
    var refRings = [];
    function makeCirclePts(r, segs) {
      var pts = [];
      for (var i = 0; i <= segs; i++) {
        var a = (i / segs) * Math.PI * 2;
        pts.push(new THREE.Vector3(Math.cos(a) * r, 0, -Math.sin(a) * r));
      }
      return pts;
    }
    host.RING_SET.forEach(function (au) {
      var isHel = (au === 121);
      var geo = new THREE.BufferGeometry().setFromPoints(makeCirclePts(1, 128));
      var mat = isHel
        ? new THREE.LineDashedMaterial({ color: 0x5be6dc, transparent: true, opacity: 0.68, dashSize: 0.04, gapSize: 0.025 })
        : new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.095 });
      var line = new THREE.Line(geo, mat);
      if (isHel) line.computeLineDistances();
      ringGroup.add(line);
      refRings.push({ au: au, line: line, isHel: isHel });
    });

    // 360° 精密黄经罗盘外环（固定在 WORLD_R * 1.045）
    var compassGroup = new THREE.Group();
    scene.add(compassGroup);
    var compR = WORLD_R * 1.045;
    compassGroup.add(new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(makeCirclePts(compR, 180)),
      new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.08 })
    ));
    var minorTickPts = [], majorTickPts = [];
    for (var deg = 0; deg < 360; deg += 5) {
      var a = deg * RAD, ca = Math.cos(a), sa = Math.sin(a);
      var maj = (deg % 30 === 0), med = (deg % 15 === 0);
      var r0 = compR - (maj ? 3.2 : (med ? 2.0 : 1.1)), r1 = compR + (maj ? 1.2 : 0);
      var arr = maj ? majorTickPts : minorTickPts;
      arr.push(new THREE.Vector3(ca * r0, 0, -sa * r0), new THREE.Vector3(ca * r1, 0, -sa * r1));
    }
    compassGroup.add(new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(minorTickPts),
      new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.13 })
    ));
    compassGroup.add(new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(majorTickPts),
      new THREE.LineBasicMaterial({ color: 0xf2b94b, transparent: true, opacity: 0.34 })
    ));
    // 45° 辐射微线
    var spokePts = [];
    for (var sa2 = 0; sa2 < 360; sa2 += 45) {
      var ra = sa2 * RAD;
      spokePts.push(new THREE.Vector3(Math.cos(ra) * 8, 0, -Math.sin(ra) * 8), new THREE.Vector3(Math.cos(ra) * WORLD_R * 1.02, 0, -Math.sin(ra) * WORLD_R * 1.02));
    }
    compassGroup.add(new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(spokePts),
      new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.035 })
    ));

    /* ── 8) 八大行星（3D 立体程序化材质 + 地球云层/大气 Fresnel + 土星卡西尼宽光环） ── */
    var PLANET_R = { mercury: 1.15, venus: 1.7, earth: 1.9, mars: 1.45, jupiter: 4.1, saturn: 3.55, uranus: 2.45, neptune: 2.35 };
    var ATMO_COL = { venus: 0xf5d494, earth: 0x4ba8ff, mars: 0xe88e64, jupiter: 0xe6be8a, saturn: 0xe8d09a, uranus: 0x8ae8ec, neptune: 0x4a82ff };
    var planetObjs = {};
    var orbitLines = {};
    var pickables = [];

    function makeAtmosphere(colorHex, power, intensity) {
      return new THREE.Mesh(
        new THREE.SphereGeometry(1.13, 32, 24),
        new THREE.ShaderMaterial({
          transparent: true, depthWrite: false, side: THREE.BackSide, blending: THREE.AdditiveBlending,
          uniforms: { uCol: { value: new THREE.Color(colorHex) }, uPow: { value: power }, uInt: { value: intensity } },
          vertexShader: [
            'varying vec3 vN; varying vec3 vV;',
            'void main(){ vN = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(position, 1.0); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }'
          ].join('\n'),
          fragmentShader: [
            'varying vec3 vN; varying vec3 vV; uniform vec3 uCol; uniform float uPow; uniform float uInt;',
            'void main(){ float f = pow(max(0.0, 0.72 - dot(normalize(vN), normalize(vV))), uPow); gl_FragColor = vec4(uCol, f * uInt); }'
          ].join('\n')
        })
      );
    }

    var saturnRingTex = new THREE.CanvasTexture(makeSaturnRingCanvas());
    saturnRingTex.colorSpace = THREE.SRGBColorSpace;
    var earthCloudTex = new THREE.CanvasTexture(makeEarthCloudsCanvas());
    earthCloudTex.colorSpace = THREE.SRGBColorSpace;

    host.PL.forEach(function (p) {
      var g = new THREE.Group();
      scene.add(g);
      var tex = new THREE.CanvasTexture(makePlanetCanvas(p.k));
      tex.colorSpace = THREE.SRGBColorSpace;
      var mat = new THREE.MeshStandardMaterial({
        map: tex,
        roughness: p.k === 'earth' ? 0.56 : 0.78,
        metalness: 0.05,
        emissive: new THREE.Color(p.c2),
        emissiveIntensity: 0.14
      });
      var mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 36, 26), mat);
      var tiltRad = (parseFloat(p.tilt) || 0) * RAD;
      if (tiltRad > Math.PI * 0.6) tiltRad = (180 - parseFloat(p.tilt)) * RAD;
      var spinGroup = new THREE.Group();
      spinGroup.rotation.z = tiltRad;
      spinGroup.add(mesh);
      g.add(spinGroup);

      var clouds = null;
      if (p.k === 'earth') {
        clouds = new THREE.Mesh(
          new THREE.SphereGeometry(1.022, 32, 24),
          new THREE.MeshStandardMaterial({ map: earthCloudTex, transparent: true, opacity: 0.72, depthWrite: false, roughness: 0.9 })
        );
        spinGroup.add(clouds);
      }
      if (ATMO_COL[p.k]) {
        g.add(makeAtmosphere(ATMO_COL[p.k], p.k === 'earth' ? 2.4 : 3.0, p.k === 'earth' ? 0.95 : 0.52));
      }
      if (p.k === 'saturn') {
        var rGeo = new THREE.RingGeometry(1.34, 2.52, 96, 1);
        var rPos = rGeo.attributes.position, rUv = rGeo.attributes.uv;
        for (var ri = 0; ri < rPos.count; ri++) {
          var vx = rPos.getX(ri), vy = rPos.getY(ri);
          var rr = Math.sqrt(vx * vx + vy * vy);
          rUv.setXY(ri, (rr - 1.34) / (2.52 - 1.34), 0.5);
        }
        var rMesh = new THREE.Mesh(rGeo, new THREE.MeshBasicMaterial({
          map: saturnRingTex, side: THREE.DoubleSide, transparent: true, opacity: 0.92, depthWrite: false
        }));
        rMesh.rotation.x = -Math.PI / 2;
        spinGroup.add(rMesh);
      } else if (p.k === 'uranus') {
        var urGeo = new THREE.RingGeometry(1.42, 1.66, 64);
        var urMesh = new THREE.Mesh(urGeo, new THREE.MeshBasicMaterial({
          color: 0xbaf2f0, side: THREE.DoubleSide, transparent: true, opacity: 0.28, depthWrite: false
        }));
        urMesh.rotation.x = -Math.PI / 2;
        spinGroup.add(urMesh);
      }

      var moons = [];
      function addMoon(orbitR, sizeR, colHex, speed, phase, tiltX) {
        var pivot = new THREE.Group();
        pivot.rotation.y = phase;
        if (tiltX) pivot.rotation.x = tiltX;
        var mMesh = new THREE.Mesh(
          new THREE.SphereGeometry(sizeR, 14, 10),
          new THREE.MeshStandardMaterial({ color: colHex, roughness: 0.72, metalness: 0.06, emissive: colHex, emissiveIntensity: 0.22 })
        );
        mMesh.position.set(orbitR, 0, 0);
        pivot.add(mMesh);
        var oRing = new THREE.Mesh(
          new THREE.RingGeometry(orbitR - 0.016, orbitR + 0.016, 64),
          new THREE.MeshBasicMaterial({ color: 0xbad6ff, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false })
        );
        oRing.rotation.x = -Math.PI / 2;
        pivot.add(oRing);
        spinGroup.add(pivot);
        moons.push({ pivot: pivot, speed: speed, ringMat: oRing.material });
      }
      if (p.k === 'earth') {
        addMoon(2.18, 0.24, 0xd8dce4, 0.82, 0.9, 0.09);
      } else if (p.k === 'jupiter') {
        addMoon(1.58, 0.088, 0xf4d47c, 1.55, 0.4, 0.01);  // 木卫一 Io
        addMoon(1.96, 0.080, 0xdce8f4, 1.08, 2.1, 0.02);  // 木卫二 Europa
        addMoon(2.42, 0.112, 0xc8bca8, 0.68, 4.0, -0.01); // 木卫三 Ganymede
        addMoon(2.94, 0.098, 0xa2988c, 0.42, 5.4, 0.02);  // 木卫四 Callisto
      } else if (p.k === 'saturn') {
        addMoon(3.02, 0.095, 0xe8bc70, 0.52, 1.8, 0.01);  // 土卫六 Titan
      }

      // 隐形点击球体（放大命中热区，方便在全景视图里点选）
      var hit = new THREE.Mesh(new THREE.SphereGeometry(2.4, 12, 10), new THREE.MeshBasicMaterial({ visible: false }));
      hit.userData = { kind: 'body', k: p.k };
      g.add(hit);
      pickables.push(hit);

      // 行星轨道线
      var oGeo = new THREE.BufferGeometry();
      oGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(97 * 3), 3));
      var oMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.16 });
      var oLine = new THREE.Line(oGeo, oMat);
      scene.add(oLine);
      orbitLines[p.k] = { line: oLine, geo: oGeo, mat: oMat };

      planetObjs[p.k] = { group: g, mesh: mesh, clouds: clouds, moons: moons, baseR: PLANET_R[p.k] || 1.8, worldPos: new THREE.Vector3(), vis: true };
    });

    // 太阳点击热区
    var sunHit = new THREE.Mesh(new THREE.SphereGeometry(6.5, 14, 12), new THREE.MeshBasicMaterial({ visible: false }));
    sunHit.userData = { kind: 'body', k: 'sun' };
    sunGroup.add(sunHit);
    pickables.push(sunHit);

    /* ── 9) 五艘 3D 探测器微缩本体 + 发光信标 + 发光航迹 + 流动光粒 + 垂足 ── */
    var probeBeaconTex = new THREE.CanvasTexture(makeGlowTexture([
      [0, 'rgba(255,255,255,1)'], [0.22, 'rgba(255,255,255,0.85)'],
      [0.55, 'rgba(255,255,255,0.22)'], [1, 'rgba(255,255,255,0)']
    ], false));

    function buildSpacecraftModel(pr) {
      var model = new THREE.Group();
      var whiteMat = new THREE.MeshStandardMaterial({ color: 0xf4f6f9, roughness: 0.35, metalness: 0.2, emissive: 0x303640, emissiveIntensity: 0.25 });
      var goldMat = new THREE.MeshStandardMaterial({ color: 0xf2b94b, roughness: 0.28, metalness: 0.78, emissive: 0x5c3c0a, emissiveIntensity: 0.28 });
      var darkMat = new THREE.MeshStandardMaterial({ color: 0x3b4250, roughness: 0.55, metalness: 0.65 });

      // 3.7m 标志性抛物面高增益天线大锅（沿 +Z 朝向地球/太阳）
      var dishPts = [];
      for (var i = 0; i <= 10; i++) {
        var f = i / 10;
        dishPts.push(new THREE.Vector2(f * 1.15, f * f * 0.38));
      }
      var dish = new THREE.Mesh(new THREE.LatheGeometry(dishPts, 24), whiteMat);
      dish.rotation.x = Math.PI / 2;
      dish.position.z = 0.22;
      model.add(dish);

      // 馈源三脚支架
      var feed = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 0.22, 12), darkMat);
      feed.rotation.x = Math.PI / 2;
      feed.position.z = 0.92;
      model.add(feed);
      for (var st = 0; st < 3; st++) {
        var sa = (st / 3) * Math.PI * 2;
        var strut = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.78, 6), whiteMat);
        strut.position.set(Math.cos(sa) * 0.42, Math.sin(sa) * 0.42, 0.62);
        strut.lookAt(0, 0, 0.94);
        strut.rotateX(Math.PI / 2);
        model.add(strut);
      }

      // 十边形金色主体仪器舱
      var bus = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.58, 0.48, 10), goldMat);
      bus.rotation.x = Math.PI / 2;
      bus.position.z = -0.14;
      model.add(bus);

      // 旅行者 1 & 2 号专属：侧面金唱片
      if (pr.k === 'v1' || pr.k === 'v2') {
        var rec = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.03, 18), new THREE.MeshStandardMaterial({
          color: 0xffd778, roughness: 0.2, metalness: 0.95, emissive: 0x805a14, emissiveIntensity: 0.4
        }));
        rec.rotation.z = Math.PI / 2;
        rec.position.set(0.58, 0.02, -0.14);
        model.add(rec);
      }

      // 13m 细长磁强计桁架 + RTG 核电池臂 + 鞭状天线
      var magBoom = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.045, 3.1, 6), darkMat);
      magBoom.rotation.z = Math.PI / 2;
      magBoom.position.set(1.65, -0.15, -0.2);
      model.add(magBoom);

      var rtgBoom = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.085, 1.35, 8), darkMat);
      rtgBoom.rotation.z = Math.PI / 2.6;
      rtgBoom.position.set(-0.95, -0.45, -0.25);
      model.add(rtgBoom);

      var whip1 = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 2.2, 5), whiteMat);
      whip1.rotation.z = -0.55;
      whip1.position.set(-0.75, 0.95, -0.18);
      model.add(whip1);

      var whip2 = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 2.2, 5), whiteMat);
      whip2.rotation.z = -2.55;
      whip2.position.set(-0.75, -0.95, -0.18);
      model.add(whip2);

      return model;
    }

    var probeObjs = {};
    var trailPickables = [];
    var SPARK_PER_PROBE = 7;

    // 3D 航迹悬停时光游标（命中流光航迹时亮起发光环与光核）
    var trailCursor = new THREE.Group();
    trailCursor.visible = false;
    var trailCursorCore = new THREE.Mesh(
      new THREE.SphereGeometry(0.85, 14, 10),
      new THREE.MeshBasicMaterial({ color: 0xffffff })
    );
    var trailCursorRing = new THREE.Mesh(
      new THREE.RingGeometry(1.45, 1.95, 28),
      new THREE.MeshBasicMaterial({ color: 0xf2b94b, transparent: true, opacity: 0.92, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    trailCursor.add(trailCursorCore);
    trailCursor.add(trailCursorRing);
    scene.add(trailCursor);

    host.PROBES.forEach(function (pr) {
      var col = new THREE.Color(pr.col);
      var group = new THREE.Group();
      scene.add(group);

      var craft = buildSpacecraftModel(pr);
      craft.scale.setScalar(0.85);
      group.add(craft);

      // 远景发光信标精灵（确保全景视野里一眼清晰可见）
      var beaconMat = new THREE.SpriteMaterial({
        map: probeBeaconTex, color: col, transparent: true, opacity: 0.95,
        blending: THREE.AdditiveBlending, depthWrite: false
      });
      var beacon = new THREE.Sprite(beaconMat);
      beacon.scale.setScalar(5.8);
      group.add(beacon);

      // 活跃探测器的 3D 呼吸脉冲环
      var pulseMesh = new THREE.Mesh(
        new THREE.RingGeometry(0.75, 0.95, 32),
        new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.55, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false })
      );
      group.add(pulseMesh);

      var hit = new THREE.Mesh(new THREE.SphereGeometry(4.2, 12, 10), new THREE.MeshBasicMaterial({ visible: false }));
      hit.userData = { kind: 'body', k: pr.k };
      group.add(hit);
      pickables.push(hit);

      // 3D 发光流光管状航迹 + 隐形加粗射线拾取管（支持悬停读历史日期与点击跳转）
      var tGeo = new THREE.BufferGeometry();
      var tMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.92, blending: THREE.AdditiveBlending, depthWrite: false });
      var tLine = new THREE.Mesh(tGeo, tMat);
      tLine.visible = false;
      scene.add(tLine);
      var tHitGeo = new THREE.BufferGeometry();
      var tHitMesh = new THREE.Mesh(tHitGeo, new THREE.MeshBasicMaterial({ visible: false }));
      tHitMesh.visible = false;
      tHitMesh.userData = { kind: 'trail', k: pr.k };
      scene.add(tHitMesh);
      trailPickables.push(tHitMesh);

      // 沿轨流动的微光能量粒
      var spGeo = new THREE.BufferGeometry();
      spGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SPARK_PER_PROBE * 3), 3));
      var spMat = new THREE.PointsMaterial({
        map: probeBeaconTex, color: col, size: 3.6, sizeAttenuation: true,
        transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false
      });
      var sparks = new THREE.Points(spGeo, spMat);
      scene.add(sparks);

      // 3D 黄道面垂足投影虚线 + 落点发光锚环
      var dGeo = new THREE.BufferGeometry();
      dGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
      var dMat = new THREE.LineDashedMaterial({ color: col, transparent: true, opacity: 0.55, dashSize: 1.5, gapSize: 1.4 });
      var dLine = new THREE.Line(dGeo, dMat);
      scene.add(dLine);
      var footRing = new THREE.Mesh(
        new THREE.RingGeometry(0.85, 1.25, 28),
        new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.65, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false })
      );
      footRing.rotation.x = -Math.PI / 2;
      scene.add(footRing);

      probeObjs[pr.k] = {
        pr: pr, col: col, group: group, craft: craft, beacon: beacon, beaconMat: beaconMat,
        pulse: pulseMesh, trail: tLine, trailGeo: tGeo, trailMat: tMat, trailHit: tHitMesh, trailHitGeo: tHitGeo,
        trailPts: [], trailMeta: [],
        sparks: sparks, sparkGeo: spGeo, sparkMat: spMat,
        dropLine: dLine, dropGeo: dGeo, dropMat: dMat, footRing: footRing,
        worldPos: new THREE.Vector3(), footPos: new THREE.Vector3(), vis: true, lost: false
      };
    });

    /* ── 10) 3D 引力弹弓历史飞掠菱形信标 ── */
    var flybyObjs = [];
    var fbGeo = new THREE.OctahedronGeometry(1.15, 0);
    host.FLYBYS.forEach(function (fb) {
      var pr = probeObjs[fb.k]; if (!pr) return;
      var mesh = new THREE.Mesh(fbGeo, new THREE.MeshBasicMaterial({
        color: pr.col, transparent: true, opacity: 0.92, wireframe: false
      }));
      var hit = new THREE.Mesh(new THREE.SphereGeometry(2.6, 8, 8), new THREE.MeshBasicMaterial({ visible: false }));
      hit.userData = { kind: 'flyby', pr: pr.pr, fb: fb };
      mesh.add(hit);
      mesh.visible = false;
      scene.add(mesh);
      pickables.push(hit);
      flybyObjs.push({ fb: fb, pr: pr.pr, mesh: mesh });
    });

    /* ── 11) 3D 对比空间测距连线（A ↔ B） ── */
    var cmpGeo = new THREE.BufferGeometry();
    cmpGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    var cmpMat = new THREE.LineDashedMaterial({ color: 0xf9dca2, transparent: true, opacity: 0.85, dashSize: 2.2, gapSize: 1.6 });
    var cmpLine = new THREE.Line(cmpGeo, cmpMat);
    cmpLine.visible = false;
    scene.add(cmpLine);

    /* ── 12) 3D 「▶ 光走一趟」光速脉冲 + 地球深空网 3D 扩散波纹 + 抵达双回波 ── */
    var beamGroup = new THREE.Group();
    beamGroup.visible = false;
    scene.add(beamGroup);
    var beamPathGeo = new THREE.BufferGeometry();
    var beamPathLine = new THREE.Line(beamPathGeo, new THREE.LineDashedMaterial({
      color: 0x78e8de, transparent: true, opacity: 0.55, dashSize: 2.0, gapSize: 1.6
    }));
    beamGroup.add(beamPathLine);
    var beamTailGeo = new THREE.BufferGeometry();
    var beamTailLine = new THREE.Line(beamTailGeo, new THREE.LineBasicMaterial({
      color: 0xd8fffc, transparent: true, opacity: 0.96, blending: THREE.AdditiveBlending
    }));
    beamGroup.add(beamTailLine);
    var beamHead = new THREE.Sprite(new THREE.SpriteMaterial({
      map: probeBeaconTex, color: 0x98fff6, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false
    }));
    beamHead.scale.setScalar(9.5);
    beamGroup.add(beamHead);

    function makeRippleRing(colorHex) {
      var m = new THREE.Mesh(
        new THREE.RingGeometry(0.86, 1.0, 48),
        new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 0, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false })
      );
      m.rotation.x = -Math.PI / 2;
      beamGroup.add(m);
      return m;
    }
    var beamWave1 = makeRippleRing(0x78f0e6);
    var beamWave2 = makeRippleRing(0x78f0e6);
    var beamEcho1 = makeRippleRing(0x98fff6);
    var beamEcho2 = makeRippleRing(0xf9dca2);

    /* ── 13) 屏幕空间清晰文字 HUD 覆盖层（零模糊字体，完美支持中文 + 避让 + 标尺） ── */
    var NS = 'http://www.w3.org/2000/svg';
    function S(tag, attrs, parent) {
      var n = document.createElementNS(NS, tag);
      if (attrs) { for (var k in attrs) { if (attrs[k] != null) n.setAttribute(k, attrs[k]); } }
      if (parent) parent.appendChild(n);
      return n;
    }
    var hudSvg = S('svg', { id: 'hudSvg', 'class': 'hud-svg', 'aria-hidden': 'true' }, container);
    var hudLabelsG = S('g', {}, hudSvg);
    var hudDropsG = S('g', {}, hudSvg);
    var hudReticleG = S('g', { opacity: '0' }, hudSvg);
    var hudRetSpin = S('g', { 'class': 'reticle-spin' }, hudReticleG);
    var hudRetPath = S('path', {
      d: 'M 10 -15 A 18 18 0 0 1 15 -10 M 15 10 A 18 18 0 0 1 10 15 M -10 15 A 18 18 0 0 1 -15 10 M -15 -10 A 18 18 0 0 1 -10 -15',
      fill: 'none', stroke: '#f9dca2', 'stroke-width': '1.15', 'stroke-linecap': 'round'
    }, hudRetSpin);
    var hudRetTicks = S('path', {
      d: 'M 0 -22 L 0 -17.5 M 0 17.5 L 0 22 M -22 0 L -17.5 0 M 17.5 0 L 22 0',
      stroke: '#f9dca2', 'stroke-width': '.9'
    }, hudRetSpin);

    var hudCmpG = S('g', { opacity: '0' }, hudSvg);
    var hudCmpRect = S('rect', { rx: '8', ry: '8', fill: 'rgba(7,10,16,.92)', stroke: 'rgba(242,185,75,.55)', 'stroke-width': '.9' }, hudCmpG);
    var hudCmpTxt = S('text', { 'class': 'cmp-pill-txt', 'font-size': '9.8', fill: '#f9dca2', 'text-anchor': 'middle', 'letter-spacing': '.05em' }, hudCmpG);

    var hudBeamTxt = S('text', { 'class': 'cmp-pill-txt', 'font-size': '10', fill: '#d6fffb', opacity: '0', 'letter-spacing': '.06em' }, hudSvg);
    var hudRulerG = S('g', {}, hudSvg);

    var hudLabels = {};
    function mkHudLabel(k) {
      var t1 = S('text', { 'class': 'plab', 'font-size': '11.5', fill: 'rgba(255,255,255,.88)' }, hudLabelsG);
      var t2 = S('text', { 'class': 'plab2', 'font-size': '9', fill: 'rgba(255,255,255,.56)' }, hudLabelsG);
      hudLabels[k] = { t1: t1, t2: t2 };
    }
    mkHudLabel('sun');
    host.PL.forEach(function (p) { mkHudLabel(p.k); });
    host.PROBES.forEach(function (pr) { mkHudLabel(pr.k); });

    var hudDropLabels = {};
    host.PROBES.forEach(function (pr) {
      hudDropLabels[pr.k] = S('text', { 'class': 'drop-lab', 'font-size': '8.8', fill: pr.col, opacity: '0', 'letter-spacing': '.04em' }, hudDropsG);
    });
    var hudCardinals = [];
    [{ deg: 0, lb: '0° 春分点', gold: true }, { deg: 90, lb: '90°' }, { deg: 180, lb: '180°' }, { deg: 270, lb: '270°' }].forEach(function (cd) {
      var tx = S('text', { 'class': 'compass-lab', 'font-size': '8.5', fill: cd.gold ? 'rgba(242,185,75,.68)' : 'rgba(255,255,255,.32)', 'text-anchor': 'middle', 'letter-spacing': '.08em' }, hudDropsG);
      tx.textContent = cd.lb;
      hudCardinals.push({ deg: cd.deg, el: tx });
    });
    var hudHelioLab = S('text', { 'class': 'ringlab', 'font-size': '9', fill: 'rgba(115,238,228,.86)', 'letter-spacing': '.08em', 'text-anchor': 'middle' }, hudDropsG);
    hudHelioLab.textContent = '日球层顶 121 AU';

    var hudConsts = [];
    host.CONST_HEADS.forEach(function (ch) {
      var pr = probeObjs[ch.k]; if (!pr) return;
      var lam = host.probeHeadingLam(pr.pr);
      var t1 = S('text', { 'class': 'const-lab', 'font-size': '9.5', fill: pr.pr.col, opacity: '0', 'letter-spacing': '.06em' }, hudDropsG);
      t1.textContent = '↗ ' + ch.txt;
      var t2 = S('text', { 'class': 'compass-lab', 'font-size': '7.8', fill: 'rgba(255,255,255,.36)', opacity: '0', 'letter-spacing': '.14em' }, hudDropsG);
      t2.textContent = ch.en;
      hudConsts.push({ k: ch.k, lam: lam, always: ch.always, t1: t1, t2: t2 });
    });

    /* ── 14) 3D 坐标换算工具 ── */
    function eclToWorld(au, lamDeg, betDeg, out) {
      var curT = host.getCurT();
      var rr = WORLD_R * curT(au);
      var lr = lamDeg * RAD, br = (betDeg || 0) * RAD;
      out.set(rr * Math.cos(lr), rr * Math.sin(br), -rr * Math.sin(lr));
      return out;
    }
    function xyzAuToWorld(x, y, z, out) {
      var au = Math.sqrt(x * x + y * y + z * z);
      if (au < 1e-9) { out.set(0, 0, 0); return out; }
      var lam = (Math.atan2(y, x) / RAD + 360) % 360;
      var bet = Math.asin(cl(z / au, -1, 1)) / RAD;
      return eclToWorld(au, lam, bet, out);
    }

    function bodyWorldPos(k, out) {
      if (k === 'sun') { out.set(0, 0, 0); return { ok: true, col: '#f7d9a0', sph: { r: 0, lam: 0, bet: 0 }, rad: 4.5 }; }
      if (planetObjs[k]) {
        var po = planetObjs[k];
        out.copy(po.worldPos);
        var pData = host.PL.filter(function (x) { return x.k === k; })[0];
        var pp = host.kepler(pData, host.state.t);
        return { ok: po.vis, col: pData.c1, sph: { r: pp.r, lam: pp.lam, bet: 0 }, rad: po.baseR };
      }
      if (probeObjs[k]) {
        var pro = probeObjs[k];
        out.copy(pro.worldPos);
        var st = host.probeState(pro.pr, host.state.t);
        return { ok: pro.vis, col: pro.pr.col, sph: st, rad: 1.5 };
      }
      return { ok: false, col: '#fff', sph: { r: 0, lam: 0, bet: 0 }, rad: 2 };
    }

    /* ── 15) 电影级 3D 轨道相机 + 惯性 + 飞近观察 (Camera Fly-To) ── */
    function heroDist(mult) {
      var asp = Math.max(0.55, W / Math.max(1, H));
      var halfV = Math.tan(21 * RAD);
      var fitY = 114 / halfV;
      var fitX = 114 / (halfV * Math.min(1.18, asp));
      return Math.max(fitY, fitX) * (mult || 1);
    }
    var cam = {
      theta: -1.35,           // 电影级开机方位角：旅行者 1 号右上扬起、2 号右下俯冲、先驱者 10 号左侧平衡
      phi: 1.06,              // 极角（0.04 = 俯视, 1.06 = 29° 立体大片视角, 1.44 = 侧视）
      dist: heroDist(1.0),
      targetDist: heroDist(1.0),
      target: new THREE.Vector3(0, 0, 0),
      vTheta: 0, vPhi: 0,
      autoSpin: !host.isReduceMotion(),
      focusKey: null,         // 当前「飞近观察」锁定的天体 key
      tween: null
    };

    function applyCamera() {
      var sinP = Math.sin(cam.phi), cosP = Math.cos(cam.phi);
      camera.position.set(
        cam.target.x + cam.dist * sinP * Math.sin(cam.theta),
        cam.target.y + cam.dist * cosP,
        cam.target.z + cam.dist * sinP * Math.cos(cam.theta)
      );
      camera.lookAt(cam.target);
    }
    applyCamera();

    function tweenCamera(opts, dur, instant) {
      var toTarget = opts.target ? opts.target.clone() : new THREE.Vector3(0, 0, 0);
      var toTheta = opts.theta !== undefined ? opts.theta : cam.theta;
      var toPhi = opts.phi !== undefined ? opts.phi : cam.phi;
      var toDist = opts.dist !== undefined ? opts.dist : cam.dist;
      // 选最短方位角旋转路径
      var dTh = ((toTheta - cam.theta + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      toTheta = cam.theta + dTh;
      if (instant || host.isReduceMotion()) {
        cam.tween = null;
        cam.target.copy(toTarget); cam.theta = toTheta; cam.phi = toPhi; cam.dist = toDist; cam.targetDist = toDist;
        applyCamera();
        return;
      }
      cam.targetDist = toDist;
      cam.tween = {
        fromTarget: cam.target.clone(), toTarget: toTarget,
        fromTheta: cam.theta, toTheta: toTheta,
        fromPhi: cam.phi, toPhi: toPhi,
        fromDist: cam.dist, toDist: toDist,
        arcLift: opts.arcLift || 0,
        t0: performance.now(), dur: dur || 820
      };
    }

    function setViewPreset(view, instant) {
      cam.focusKey = null;
      cam.vTheta = 0; cam.vPhi = 0;
      var toPhi = 1.06, toTheta = -1.35, toDist = heroDist(1.0);
      var toTarget = new THREE.Vector3(0, 0, 0);
      if (view === 'top') {
        cam.autoSpin = false;
        toTheta = 0.56; toPhi = 0.04; toDist = heroDist(1.06);
      } else if (view === 'side') {
        cam.autoSpin = false;
        toTheta = -1.35; toPhi = 1.44; toDist = heroDist(1.02); toTarget.set(0, 2, 0);
      } else {
        cam.autoSpin = !host.isReduceMotion();
      }
      tweenCamera({ target: toTarget, theta: toTheta, phi: toPhi, dist: toDist }, 780, instant);
      if (host.onViewChange) host.onViewChange(Math.round((Math.PI / 2 - toPhi) / RAD), false, '', null);
    }

    function focusBody(k) {
      var pos = new THREE.Vector3();
      var info = bodyWorldPos(k, pos);
      if (!info.ok) return;
      var prevKey = cam.focusKey;
      var travel = cam.target.distanceTo(pos);
      cam.focusKey = k;
      trailCursor.visible = false;
      cam.vTheta = 0; cam.vPhi = 0;
      cam.autoSpin = !host.isReduceMotion();
      var baseFocusDist = k === 'sun' ? 22 : (k === 'saturn' ? info.rad * 6.4 : (k === 'jupiter' ? info.rad * 6.2 : (k === 'earth' ? Math.max(10.6, info.rad * 5.4) : (probeObjs[k] ? 10.5 : Math.max(9.0, info.rad * 4.5)))));
      var focusDist = baseFocusDist / Math.min(1, Math.max(0.58, camera.aspect));
      var toPhi = (k === 'saturn' || k === 'jupiter') ? 1.10 : 1.18;
      // 镜头切到行星 3/4 受光昼侧，让行星云带、大红斑、海洋与土星光环清晰饱满且带戏剧性晨昏线
      var sunDirTheta = (k === 'sun') ? cam.theta : (probeObjs[k] ? (Math.atan2(pos.x, pos.z) + 0.72) : (Math.atan2(-pos.x, -pos.z) + 0.62));
      // 星际跃迁抛物线弧度：从一个特写跳往另一颗天体时拉高俯冲飞越星海
      var arcLift = (prevKey && prevKey !== k && travel > 10) ? Math.min(92, travel * 0.44) : 0;
      tweenCamera({ target: pos, theta: sunDirTheta, phi: toPhi, dist: focusDist, arcLift: arcLift }, arcLift > 0 ? 1120 : 920, false);
      var nm = k === 'sun' ? '太阳' : (probeObjs[k] ? probeObjs[k].pr.nm : (host.PL.filter(function (x) { return x.k === k; })[0] || {}).nm || k);
      if (host.onViewChange) host.onViewChange(Math.round((Math.PI / 2 - toPhi) / RAD), true, nm, k);
    }

    function exitFocus(instant) {
      if (!cam.focusKey) return;
      cam.focusKey = null;
      setViewPreset(host.state.view || 'v3d', instant);
    }

    function setStoryPose(stopIdx) {
      cam.focusKey = null;
      cam.vTheta = 0; cam.vPhi = 0;
      if (stopIdx === 0) {
        cam.autoSpin = false;
        tweenCamera({ target: new THREE.Vector3(-8, 0, -6), theta: 0.45, phi: 0.56, dist: isMob() ? 168 : 132 }, 950, false);
      } else if (stopIdx === 1) {
        cam.autoSpin = !host.isReduceMotion();
        tweenCamera({ target: new THREE.Vector3(0, -2, 0), theta: 0.92, phi: 1.24, dist: isMob() ? 220 : 172 }, 1050, false);
      } else {
        // 第 3 站：站在旅行者 1 号身旁，越过太阳系回望那粒暗淡蓝点
        var v1p = new THREE.Vector3();
        var st = host.probeState(probeObjs.v1.pr, host.state.t);
        eclToWorld(st.r, st.lam, st.bet, v1p);
        var th = Math.atan2(v1p.x, v1p.z);
        cam.autoSpin = false;
        tweenCamera({ target: new THREE.Vector3(0, 0, 0), theta: th, phi: 1.06, dist: isMob() ? 185 : 148 }, 1050, false);
      }
    }

    /* ── 16) 同步所有 3D 天体、轨线、星尘带与日球层 ── */
    var lastFrameKey = '';
    var lastTrailKey = '';
    function rebuildBeltsAndRings() {
      var curT = host.getCurT();
      var frame = host.state.frame;
      var f = host.FRAMES[frame];

      // 太阳缩放（真实比例模式下略缩小，避免盖住内太阳系）
      var sunR = frame === 'real' ? 1.85 : (frame === 'edge' ? 2.4 : 4.5);
      sunMesh.scale.setScalar(sunR);
      sunInnerSprite.scale.setScalar(sunR * 6.2);
      sunOuterSprite.scale.setScalar(sunR * 15.5);

      // 参考环
      refRings.forEach(function (o) {
        var r = WORLD_R * curT(o.au);
        var on = f.rings.indexOf(o.au) >= 0 && r > 1.2;
        o.line.visible = on;
        if (on) {
          o.line.scale.set(r, 1, r);
          if (o.isHel) o.line.computeLineDistances();
        }
      });

      // 日球层 3D 气泡（121 AU）
      var r121 = WORLD_R * curT(121);
      var helOn = f.rings.indexOf(121) >= 0 && r121 > 6;
      helioMesh.visible = helOn;
      if (helOn) helioMesh.scale.setScalar(r121);

      // 小行星带与柯伊伯带 3D 粒子重投影
      var astOn = (frame === 'panorama' || frame === 'inner');
      astBelt.pts.visible = astOn;
      if (astOn) {
        for (var i = 0; i < astBelt.raw.length; i++) {
          var item = astBelt.raw[i], rA = WORLD_R * curT(item.au);
          astBelt.pos[i * 3] = Math.cos(item.lam) * rA;
          astBelt.pos[i * 3 + 1] = item.yFac * rA;
          astBelt.pos[i * 3 + 2] = -Math.sin(item.lam) * rA;
        }
        astBelt.geo.attributes.position.needsUpdate = true;
      }
      var kuiOn = (frame === 'panorama' || frame === 'edge');
      kuiperBelt.pts.visible = kuiOn;
      if (kuiOn) {
        for (var j = 0; j < kuiperBelt.raw.length; j++) {
          var kItem = kuiperBelt.raw[j], rK = WORLD_R * curT(kItem.au);
          kuiperBelt.pos[j * 3] = Math.cos(kItem.lam) * rK;
          kuiperBelt.pos[j * 3 + 1] = kItem.yFac * rK;
          kuiperBelt.pos[j * 3 + 2] = -Math.sin(kItem.lam) * rK;
        }
        kuiperBelt.geo.attributes.position.needsUpdate = true;
      }

      // 八大行星轨道线
      host.PL.forEach(function (p) {
        var o = orbitLines[p.k];
        var vis = f.vis(p.a);
        o.line.visible = vis;
        if (!vis) return;
        var arr = o.geo.attributes.position.array;
        var vTmp = new THREE.Vector3();
        for (var n = 0; n <= 96; n++) {
          var nu = (n / 96) * Math.PI * 2;
          var r = p.a * (1 - p.e * p.e) / (1 + p.e * Math.cos(nu));
          var lam = ((nu / RAD + p.w) % 360 + 360) % 360;
          eclToWorld(r, lam, 0, vTmp);
          arr[n * 3] = vTmp.x; arr[n * 3 + 1] = vTmp.y; arr[n * 3 + 2] = vTmp.z;
        }
        o.geo.attributes.position.needsUpdate = true;
      });
    }

    // Fritsch-Carlson 保形三次埃尔米特导数（按真实时间间隔求切线，消除 2 天飞掠点与 182 天巡航点混排产生的棱角，且绝不向太阳内侧过冲）
    function pchipSlopes(xs, ys) {
      var n = xs.length, m = new Array(n);
      for (var z = 0; z < n; z++) m[z] = 0;
      if (n < 2) return m;
      var h = new Array(n - 1), d = new Array(n - 1);
      for (var i = 0; i < n - 1; i++) {
        h[i] = Math.max(1e-6, xs[i + 1] - xs[i]);
        d[i] = (ys[i + 1] - ys[i]) / h[i];
      }
      if (n === 2) { m[0] = d[0]; m[1] = d[0]; return m; }
      for (var j = 1; j < n - 1; j++) {
        if (d[j - 1] * d[j] <= 0) m[j] = 0;
        else {
          var w1 = 2 * h[j] + h[j - 1], w2 = h[j] + 2 * h[j - 1];
          m[j] = (w1 + w2) / (w1 / d[j - 1] + w2 / d[j]);
        }
      }
      var m0 = ((2 * h[0] + h[1]) * d[0] - h[0] * d[1]) / (h[0] + h[1]);
      if (m0 * d[0] <= 0) m0 = 0;
      else if (d[0] * d[1] <= 0 && Math.abs(m0) > Math.abs(3 * d[0])) m0 = 3 * d[0];
      m[0] = m0;
      var mn = ((2 * h[n - 2] + h[n - 3]) * d[n - 2] - h[n - 2] * d[n - 3]) / (h[n - 2] + h[n - 3]);
      if (mn * d[n - 2] <= 0) mn = 0;
      else if (d[n - 2] * d[n - 3] <= 0 && Math.abs(mn) > Math.abs(3 * d[n - 2])) mn = 3 * d[n - 2];
      m[n - 1] = mn;
      return m;
    }
    function evalHermite(y0, y1, m0, m1, h, u) {
      var u2 = u * u, u3 = u2 * u;
      return (2 * u3 - 3 * u2 + 1) * y0 + (u3 - 2 * u2 + u) * h * m0 + (-2 * u3 + 3 * u2) * y1 + (u3 - u2) * h * m1;
    }

    function rebuildProbeTrails() {
      var t = host.state.t, f = host.FRAMES[host.state.frame], curT = host.getCurT();
      var vTmp = new THREE.Vector3(), vA = new THREE.Vector3(), vB = new THREE.Vector3();
      host.PROBES.forEach(function (pr) {
        var po = probeObjs[pr.k];
        if (t < pr.launch) { po.trail.visible = false; po.trailHit.visible = false; po.sparks.visible = false; po.trailPts = []; po.trailMeta = []; return; }
        var track = host.probeTrack(pr);
        var xs = [], rs = [], ls = [], bs = [];
        var tBase = track[0][0], prevL = null;
        for (var i = 0; i < track.length; i++) {
          if (track[i][0] > t) break;
          var x = track[i][1], y = track[i][2], z = track[i][3];
          var r = Math.sqrt(x * x + y * y + z * z);
          if (r < 1e-9) continue;
          var lam = Math.atan2(y, x) / RAD;
          if (prevL !== null) lam = prevL + (((lam - prevL + 540) % 360) - 180);
          prevL = lam;
          var bet = Math.asin(cl(z / r, -1, 1)) / RAD;
          xs.push((track[i][0] - tBase) / DAY);
          rs.push(r); ls.push(lam); bs.push(bet);
        }
        var st = host.probeState(pr, t);
        if (!st.off) {
          var tEndDay = (t - tBase) / DAY;
          if (!xs.length || tEndDay > xs[xs.length - 1] + 1e-4) {
            var lamEnd = st.lam;
            if (prevL !== null) lamEnd = prevL + (((lamEnd - prevL + 540) % 360) - 180);
            xs.push(tEndDay); rs.push(st.r); ls.push(lamEnd); bs.push(st.bet);
          }
        }
        if (xs.length < 2) { po.trail.visible = false; po.trailHit.visible = false; po.sparks.visible = false; po.trailPts = []; po.trailMeta = []; return; }

        // 1) 真实时间参数 PCHIP 球坐标加密采样（消除内太阳系 110° 跨步折角与 2 天飞掠簇抖动）
        var mr = pchipSlopes(xs, rs), ml = pchipSlopes(xs, ls), mb = pchipSlopes(xs, bs);
        var denseP = [], denseM = [];
        var edgeMode = (host.state.frame === 'edge');
        for (var k = 0; k < xs.length - 1; k++) {
          var h = xs[k + 1] - xs[k];
          eclToWorld(rs[k], ls[k], bs[k], vA);
          eclToWorld(rs[k + 1], ls[k + 1], bs[k + 1], vB);
          var wDist = vA.distanceTo(vB);
          var dLam = Math.abs(ls[k + 1] - ls[k]);
          var steps = Math.max(1, Math.min(28, Math.ceil(Math.max(wDist / 1.25, dLam / 3.0))));
          for (var s = 0; s < steps; s++) {
            var u = s / steps;
            var rr = Math.max(0.05, evalHermite(rs[k], rs[k + 1], mr[k], mr[k + 1], h, u));
            var ll = evalHermite(ls[k], ls[k + 1], ml[k], ml[k + 1], h, u);
            var bb = evalHermite(bs[k], bs[k + 1], mb[k], mb[k + 1], h, u);
            var trVal = curT(rr);
            if (trVal > 1.02) { k = xs.length; break; }
            if (edgeMode && rr < 21.5) continue;
            eclToWorld(rr, ll, bb, vTmp);
            denseP.push(vTmp.clone());
            denseM.push({ t: tBase + (xs[k] + h * u) * DAY, r: rr });
          }
        }
        var lastR = rs[rs.length - 1];
        if (curT(lastR) <= 1.02 && (!edgeMode || lastR >= 21.5)) {
          eclToWorld(lastR, ls[ls.length - 1], bs[bs.length - 1], vTmp);
          denseP.push(vTmp.clone());
          denseM.push({ t: tBase + xs[xs.length - 1] * DAY, r: lastR });
        }
        if (denseP.length < 2) { po.trail.visible = false; po.trailHit.visible = false; po.sparks.visible = false; po.trailPts = []; po.trailMeta = []; return; }

        // 2) 世界空间等弧长重采样 + 轻柔引力弹弓拐角圆润化（保证 TubeGeometry 段长完全均匀，丝滑无棱角）
        var cum = [0];
        for (var ci = 1; ci < denseP.length; ci++) cum.push(cum[ci - 1] + denseP[ci].distanceTo(denseP[ci - 1]));
        var totalLen = cum[cum.length - 1];
        if (totalLen < 0.05) { po.trail.visible = false; po.trailHit.visible = false; po.sparks.visible = false; po.trailPts = []; po.trailMeta = []; return; }
        var segs = Math.max(36, Math.min(220, Math.ceil(totalLen / 0.95)));
        var uPts = [], uMeta = [];
        var idx = 0;
        for (var ui = 0; ui <= segs; ui++) {
          var targetS = (ui / segs) * totalLen;
          while (idx < cum.length - 2 && cum[idx + 1] < targetS) idx++;
          var segL = Math.max(1e-9, cum[idx + 1] - cum[idx]);
          var frac = cl((targetS - cum[idx]) / segL, 0, 1);
          uPts.push(new THREE.Vector3().lerpVectors(denseP[idx], denseP[idx + 1], frac));
          uMeta.push({
            t: denseM[idx].t + (denseM[idx + 1].t - denseM[idx].t) * frac,
            r: denseM[idx].r + (denseM[idx + 1].r - denseM[idx].r) * frac
          });
        }
        // 3 轮温和邻域平滑（仅圆润 2 天急转引力弹弓角点，端点严格锚定，巡航段零偏移）
        for (var pass = 0; pass < 3; pass++) {
          var copy = uPts.map(function (v) { return v.clone(); });
          for (var si = 1; si < uPts.length - 1; si++) {
            uPts[si].set(
              copy[si - 1].x * 0.24 + copy[si].x * 0.52 + copy[si + 1].x * 0.24,
              copy[si - 1].y * 0.24 + copy[si].y * 0.52 + copy[si + 1].y * 0.24,
              copy[si - 1].z * 0.24 + copy[si].z * 0.52 + copy[si + 1].z * 0.24
            );
          }
        }

        // 3) 用等弧长丝滑点列生成高细分圆润流光管与精准射线拾取管
        var curve = new THREE.CatmullRomCurve3(uPts, false, 'centripetal', 0.5);
        po.trailPts = uPts;
        po.trailMeta = uMeta;

        var hot = (host.state.sel === pr.k || host.state.hover === pr.k || host.state.cmp === pr.k);
        var lost = host.probeLost(pr, t);
        var rad = hot ? 0.42 : (lost ? 0.22 : 0.28);
        var radialSegs = 8;
        var tubeGeo = new THREE.TubeGeometry(curve, segs, rad, radialSegs, false);
        var vCount = tubeGeo.attributes.position.count;
        var colArr = new Float32Array(vCount * 3);
        var ringStride = radialSegs + 1;
        for (var vi = 0; vi < vCount; vi++) {
          var segIdx = Math.floor(vi / ringStride);
          var uCol = segIdx / Math.max(1, segs);
          var intensity = (hot ? 0.16 : 0.07) + Math.pow(uCol, 1.55) * (hot ? 1.05 : 0.58);
          if (lost) intensity *= 0.52;
          colArr[vi * 3] = Math.min(1, po.col.r * intensity);
          colArr[vi * 3 + 1] = Math.min(1, po.col.g * intensity);
          colArr[vi * 3 + 2] = Math.min(1, po.col.b * intensity);
        }
        tubeGeo.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
        if (po.trailGeo) po.trailGeo.dispose();
        po.trailGeo = tubeGeo;
        po.trail.geometry = tubeGeo;
        po.trail.visible = true;

        var hitTubeGeo = new THREE.TubeGeometry(curve, Math.min(110, segs), 1.65, 6, false);
        if (po.trailHitGeo) po.trailHitGeo.dispose();
        po.trailHitGeo = hitTubeGeo;
        po.trailHit.geometry = hitTubeGeo;
        po.trailHit.visible = true;
        po.sparks.visible = !lost && po.trailPts.length > 4;
      });
    }

    function syncScene(forceTrails) {
      var st = host.state, t = st.t, f = host.FRAMES[st.frame];
      var fKey = st.frame + '|' + (st.morph ? performance.now() : '0');
      if (st.morph || lastFrameKey !== fKey) {
        if (!st.morph) lastFrameKey = fKey;
        rebuildBeltsAndRings();
      }

      // 同步主题色到日球层气泡
      var cssTheme = getComputedStyle(document.documentElement).getPropertyValue('--theme-color').trim();
      if (cssTheme) { try { helioMat.uniforms.uColor.value.set(cssTheme); } catch (e) {} }

      // 更新行星位置与大小
      var scaleFac = st.frame === 'real' ? 0.52 : (st.frame === 'inner' ? 1.18 : 1.0);
      host.PL.forEach(function (p) {
        var po = planetObjs[p.k];
        var pp = host.kepler(p, t);
        var on = f.vis(pp.r);
        po.vis = on;
        po.group.visible = on;
        if (!on) return;
        eclToWorld(pp.r, pp.lam, 0, po.worldPos);
        po.group.position.copy(po.worldPos);
        var hot = (st.sel === p.k || st.hover === p.k);
        var rScale = po.baseR * scaleFac * (hot && !cam.focusKey ? 1.16 : 1.0);
        po.group.scale.setScalar(rScale);

        var ol = orbitLines[p.k];
        if (ol) {
          ol.mat.color.setHex(st.sel === p.k ? 0xf2b94b : 0xffffff);
          ol.mat.opacity = st.sel === p.k ? 0.52 : (st.hover === p.k ? 0.36 : 0.14);
        }
      });

      // 更新 5 艘探测器位置、天线指向与垂足线
      var dropVis = (st.view !== 'top' || cam.phi > 0.28);
      host.PROBES.forEach(function (pr) {
        var po = probeObjs[pr.k];
        var pst = host.probeState(pr, t);
        var on = t >= pr.launch && !pst.off && f.vis(pst.r);
        var lost = host.probeLost(pr, t);
        po.vis = on; po.lost = lost;
        po.group.visible = on;
        if (!on) {
          po.dropLine.visible = false; po.footRing.visible = false;
          return;
        }
        eclToWorld(pst.r, pst.lam, pst.bet, po.worldPos);
        po.footPos.set(po.worldPos.x, 0, po.worldPos.z);
        po.group.position.copy(po.worldPos);
        // 天线大锅始终对准内太阳系（地球/太阳方向）
        po.craft.lookAt(0, 0, 0);
        po.pulse.visible = !lost && !cam.focusKey;

        // 3D 黄道面垂足投影线
        var showDrop = dropVis && Math.abs(po.worldPos.y) > 2.2;
        po.dropLine.visible = showDrop;
        po.footRing.visible = showDrop;
        if (showDrop) {
          var da = po.dropGeo.attributes.position.array;
          da[0] = po.worldPos.x; da[1] = po.worldPos.y; da[2] = po.worldPos.z;
          da[3] = po.footPos.x;  da[4] = 0;            da[5] = po.footPos.z;
          po.dropGeo.attributes.position.needsUpdate = true;
          po.dropLine.computeLineDistances();
          var hot = (st.sel === pr.k || st.hover === pr.k || st.cmp === pr.k);
          po.dropMat.opacity = hot ? 0.85 : 0.36;
          po.footRing.position.copy(po.footPos);
          po.footRing.material.opacity = hot ? 0.8 : 0.38;
        }
      });

      // 轨迹更新（按天或取景变化节流重建，播放流畅不卡顿）
      var tKey = st.frame + '|' + Math.round(t / (DAY * 12)) + '|' + st.sel + '|' + st.hover + '|' + st.cmp + '|' + (st.morph ? 'm' : '');
      if (forceTrails || st.morph || lastTrailKey !== tKey) {
        if (!st.morph) lastTrailKey = tKey;
        rebuildProbeTrails();
      }

      // 引力弹弓历史飞掠菱形节点
      var focusProbeK = probeObjs[st.hover] ? st.hover : (probeObjs[st.sel] ? st.sel : null);
      var fbPos = new THREE.Vector3();
      flybyObjs.forEach(function (item) {
        var on = (focusProbeK === item.fb.k && t >= item.fb.d && st.frame !== 'real');
        if (!on) { item.mesh.visible = false; return; }
        var stF = host.probeState(item.pr, item.fb.d);
        if (stF.off || !f.vis(stF.r)) { item.mesh.visible = false; return; }
        eclToWorld(stF.r, stF.lam, stF.bet, fbPos);
        if (fbPos.distanceTo(probeObjs[item.fb.k].worldPos) < 4.5) { item.mesh.visible = false; return; }
        item.mesh.position.copy(fbPos);
        item.mesh.visible = true;
      });

      // 对比连线 A ↔ B
      if (st.cmp) {
        var pA = new THREE.Vector3(), pB = new THREE.Vector3();
        var iA = bodyWorldPos(st.sel, pA), iB = bodyWorldPos(st.cmp, pB);
        if (iA.ok && iB.ok) {
          var ca = cmpGeo.attributes.position.array;
          ca[0] = pA.x; ca[1] = pA.y; ca[2] = pA.z;
          ca[3] = pB.x; ca[4] = pB.y; ca[5] = pB.z;
          cmpGeo.attributes.position.needsUpdate = true;
          cmpLine.computeLineDistances();
          cmpLine.visible = true;
        } else { cmpLine.visible = false; }
      } else { cmpLine.visible = false; }
    }

    /* ── 17) 3D 光速信号脉冲动画 ── */
    var activeBeam = null;
    function startBeam(bData) {
      activeBeam = bData;
      beamGroup.visible = true;
      beamEcho1.material.opacity = 0;
      beamEcho2.material.opacity = 0;
      hudBeamTxt.setAttribute('opacity', '1');
    }
    function cancelBeam() {
      activeBeam = null;
      beamGroup.visible = false;
      hudBeamTxt.setAttribute('opacity', '0');
    }
    var _bStart = new THREE.Vector3(), _bEnd = new THREE.Vector3(), _bHead = new THREE.Vector3();
    function tickBeam3D(now) {
      if (!activeBeam) return;
      var b = activeBeam;
      xyzAuToWorld(b.E[0], b.E[1], b.E[2], _bStart);
      xyzAuToWorld(b.T[0], b.T[1], b.T[2], _bEnd);
      var k = cl((now - b.t0) / (b.dur * 1000), 0, 1);
      var N = Math.max(12, Math.round(64 * k));
      var pts = [];
      for (var i = 0; i <= N; i++) {
        var u = k * (i / N);
        pts.push(new THREE.Vector3().lerpVectors(_bStart, _bEnd, u));
      }
      beamPathGeo.setFromPoints(pts);
      beamPathLine.computeLineDistances();
      var tailStart = Math.max(0, Math.floor(pts.length * 0.72));
      beamTailGeo.setFromPoints(pts.slice(tailStart));
      _bHead.copy(pts[pts.length - 1]);
      beamHead.position.copy(_bHead);

      if (b.phase === 'fly') {
        var w1 = ((now - b.t0) % 1050) / 1050;
        var w2 = (((now - b.t0) + 525) % 1050) / 1050;
        beamWave1.position.copy(_bStart); beamWave1.scale.setScalar(2 + w1 * 16); beamWave1.material.opacity = 0.65 * (1 - w1);
        beamWave2.position.copy(_bStart); beamWave2.scale.setScalar(2 + w2 * 16); beamWave2.material.opacity = 0.45 * (1 - w2);
        hudBeamTxt.textContent = '光已走 ' + host.beamTime(b.ms * k);
        if (k >= 1) {
          b.phase = 'arrive'; b.t1 = now;
          hudBeamTxt.textContent = '到达 · 用了 ' + host.beamTime(b.ms);
        }
      } else {
        beamWave1.material.opacity = 0; beamWave2.material.opacity = 0;
        var a1 = cl((now - b.t1) / 1700, 0, 1);
        var a2 = cl((now - b.t1 - 240) / 1460, 0, 1);
        beamEcho1.position.copy(_bEnd); beamEcho1.scale.setScalar(2 + a1 * 22); beamEcho1.material.opacity = 0.85 * (1 - a1);
        beamEcho2.position.copy(_bEnd); beamEcho2.scale.setScalar(2 + a2 * 15); beamEcho2.material.opacity = a2 > 0 ? 0.7 * (1 - a2) : 0;
        if (a1 >= 1) {
          cancelBeam();
          if (host.onBeamDone) host.onBeamDone();
        }
      }
    }

    /* ── 18) 屏幕投影清晰 HUD 标签 + 旋转准星 + 对比胶囊 + 底部标尺 ── */
    var projV = new THREE.Vector3();
    function project2D(v3) {
      projV.copy(v3).project(camera);
      if (projV.z > 1 || projV.z < -1) return null;
      return [(projV.x * 0.5 + 0.5) * W, (-projV.y * 0.5 + 0.5) * H, projV.z];
    }
    function labW(s, fs) {
      var w = 0;
      for (var i = 0; i < s.length; i++) w += s.charCodeAt(i) > 255 ? fs : fs * 0.55;
      return w;
    }

    var rulerKey3D = '';
    function renderHudRuler() {
      var st = host.state, f = host.FRAMES[st.frame], curT = host.getCurT();
      var key = st.frame + '|' + Math.round(st.t / 3600000) + '|' + W + 'x' + H;
      if (!st.morph && rulerKey3D === key) return;
      if (!st.morph) rulerKey3D = key;
      hudRulerG.innerHTML = '';
      var ry = H - 24, x0 = 28, x1 = W - 28;
      S('line', { x1: x0, y1: ry, x2: x1, y2: ry, stroke: 'rgba(255,255,255,.16)', 'stroke-width': '1' }, hudRulerG);
      var lb = S('text', { 'font-size': '9', fill: 'rgba(255,255,255,.46)', 'letter-spacing': '.1em', x: x0, y: ry - 20 }, hudRulerG);
      lb.textContent = '距离 / AU';
      function xOf(au) { return x0 + (x1 - x0) * cl(curT(au), 0, 1); }
      if (st.frame !== 'inner') {
        S('line', { x1: xOf(121).toFixed(1), y1: ry, x2: x1, y2: ry, stroke: 'rgba(85,222,212,.42)', 'stroke-width': '1.6' }, hudRulerG);
      }
      var lastX = -999;
      f.ticks.forEach(function (au) {
        var x = xOf(au), isH = (au === 121);
        S('line', { x1: x, y1: ry - (isH ? 5 : 3), x2: x, y2: ry + (isH ? 5 : 3), stroke: isH ? 'rgba(95,232,222,.88)' : 'rgba(255,255,255,.2)', 'stroke-width': isH ? '1.1' : '.8' }, hudRulerG);
        if (x - lastX > 46) {
          var tt = S('text', { 'font-size': '9', fill: isH ? 'rgba(115,238,228,.9)' : 'rgba(255,255,255,.5)', 'text-anchor': 'middle', x: x.toFixed(1), y: ry + 14 }, hudRulerG);
          tt.textContent = au === 0 ? '0' : String(au);
          lastX = x;
        }
      });
      host.PL.forEach(function (p) {
        var pp = host.kepler(p, st.t);
        if (!f.vis(pp.r)) return;
        S('circle', { cx: xOf(pp.r).toFixed(1), cy: ry, r: '2.1', fill: p.c1, 'fill-opacity': '.55' }, hudRulerG);
      });
      var pm = [];
      host.PROBES.forEach(function (pr) {
        if (st.t < pr.launch) return;
        var pst = host.probeState(pr, st.t);
        if (pst.off || !f.vis(pst.r)) return;
        var x = xOf(pst.r);
        S('circle', { cx: x.toFixed(1), cy: ry, r: '3.4', fill: pr.col }, hudRulerG);
        if (host.probeLost(pr, st.t)) S('circle', { cx: x.toFixed(1), cy: ry, r: '6', fill: 'none', stroke: pr.col, 'stroke-width': '.7', 'stroke-opacity': '.5' }, hudRulerG);
        pm.push({ x: x, pr: pr, r: pst.r });
      });
      pm.sort(function (a, b) { return b.x - a.x; });
      var narrow = W < 620, lastRx = 1e9, lvl = 0, oi = 0;
      pm.forEach(function (o) {
        var tx = Math.min(o.x, x1);
        if (narrow) lvl = oi++;
        else if (tx > lastRx - 72) lvl++;
        else { lvl = 0; lastRx = tx; }
        if (!narrow && lvl > 3) return;
        var near = narrow || tx > x1 - 92;
        var tt = S('text', {
          'font-size': narrow ? '8.4' : '9', fill: o.pr.col, 'letter-spacing': '.04em',
          x: (near ? x1 : tx).toFixed(1), y: (ry - 10 - lvl * (narrow ? 11.5 : 12.5)).toFixed(1),
          'text-anchor': near ? 'end' : 'middle', opacity: '.92'
        }, hudRulerG);
        tt.textContent = o.pr.short + ' ' + o.r.toFixed(0);
      });
    }

    function updateHudOverlay() {
      var st = host.state, f = host.FRAMES[st.frame], curT = host.getCurT();
      var nar = W < 540, closeUp = !!cam.focusKey;
      var placed = [];
      function fits(b) {
        for (var i = 0; i < placed.length; i++) {
          var p = placed[i];
          if (b.x < p.x + p.w && b.x + b.w > p.x && b.y < p.y + p.h && b.y + b.h > p.y) return false;
        }
        return true;
      }

      // 对比胶囊（置于最高层并登记避让框）
      if (st.cmp && cmpLine.visible) {
        var pA = new THREE.Vector3(), pB = new THREE.Vector3();
        var iA = bodyWorldPos(st.sel, pA), iB = bodyWorldPos(st.cmp, pB);
        var mid2 = project2D(pA.clone().add(pB).multiplyScalar(0.5));
        if (mid2 && iA.ok && iB.ok) {
          var dAB = host.dist3(iA.sph, iB.sph);
          var cTxt = 'Δ ' + host.fmt(dAB, 2) + ' AU · 光行 ' + host.ltime(dAB);
          var cw = labW(cTxt, 9.8) + 18, ch = 20;
          var mx = cl(mid2[0], cw / 2 + 10, W - cw / 2 - 10);
          var my = cl(mid2[1], 44, H - 64);
          hudCmpRect.setAttribute('x', (mx - cw / 2).toFixed(1));
          hudCmpRect.setAttribute('y', (my - ch / 2).toFixed(1));
          hudCmpRect.setAttribute('width', cw.toFixed(1));
          hudCmpRect.setAttribute('height', ch);
          hudCmpTxt.setAttribute('x', mx.toFixed(1));
          hudCmpTxt.setAttribute('y', (my + 3.4).toFixed(1));
          hudCmpTxt.textContent = cTxt;
          hudCmpG.setAttribute('opacity', '1');
          placed.push({ x: mx - cw / 2 - 4, y: my - ch / 2 - 4, w: cw + 8, h: ch + 8 });
        } else hudCmpG.setAttribute('opacity', '0');
      } else hudCmpG.setAttribute('opacity', '0');

      // 光束飞行文字
      if (activeBeam) {
        var bh2 = project2D(_bHead);
        if (bh2) {
          hudBeamTxt.setAttribute('x', cl(bh2[0] + 12, 14, W - 120).toFixed(1));
          hudBeamTxt.setAttribute('y', cl(bh2[1] - 10, 26, H - 54).toFixed(1));
          hudBeamTxt.setAttribute('opacity', '1');
        } else hudBeamTxt.setAttribute('opacity', '0');
      } else hudBeamTxt.setAttribute('opacity', '0');

      // 日球层顶 121 AU 标注（立体/侧视置于北极顶冠，俯视置于黄道外缘，避免压太阳）
      var helPt = null;
      if (helioMesh.visible && !closeUp) {
        var r121 = WORLD_R * curT(121);
        helPt = project2D(cam.phi < 0.45 ? new THREE.Vector3(-r121 * 0.71, 0, -r121 * 0.71) : new THREE.Vector3(0, r121 * 0.96, 0));
      }
      if (helPt && helPt[0] > 48 && helPt[0] < W - 48 && helPt[1] > 28 && helPt[1] < H - 58) {
        hudHelioLab.setAttribute('x', helPt[0].toFixed(1));
        hudHelioLab.setAttribute('y', (helPt[1] - 6).toFixed(1));
        hudHelioLab.setAttribute('opacity', '0.88');
        placed.push({ x: helPt[0] - 48, y: helPt[1] - 16, w: 96, h: 16 });
      } else hudHelioLab.setAttribute('opacity', '0');

      // 360° 罗盘方位角标签（全景时显示）
      var showCard = !closeUp && W >= 480 && cam.dist > 110 && cam.dist < 460;
      hudCardinals.forEach(function (cd) {
        if (!showCard) { cd.el.setAttribute('opacity', '0'); return; }
        var a = cd.deg * RAD, p2 = project2D(new THREE.Vector3(Math.cos(a) * (compR + 8), 0, -Math.sin(a) * (compR + 8)));
        if (p2 && p2[0] > 26 && p2[0] < W - 26 && p2[1] > 32 && p2[1] < H - 56) {
          cd.el.setAttribute('x', p2[0].toFixed(1)); cd.el.setAttribute('y', p2[1].toFixed(1));
          cd.el.setAttribute('opacity', '1');
        } else cd.el.setAttribute('opacity', '0');
      });

      // 深空星座远航方向标（桌面宽屏全景显示）
      var showConst = !closeUp && W >= 660 && cam.dist > 125 && (st.frame === 'panorama' || st.frame === 'edge');
      hudConsts.forEach(function (ch) {
        var act = (st.sel === ch.k || st.hover === ch.k);
        if (!showConst || (!ch.always && !act)) {
          ch.t1.setAttribute('opacity', '0'); ch.t2.setAttribute('opacity', '0'); return;
        }
        var a = ch.lam * RAD;
        var p2 = project2D(new THREE.Vector3(Math.cos(a) * (compR + 18), 0, -Math.sin(a) * (compR + 18)));
        if (!p2 || p2[0] < 48 || p2[0] > W - 56 || p2[1] < 36 || p2[1] > H - 64) {
          ch.t1.setAttribute('opacity', '0'); ch.t2.setAttribute('opacity', '0'); return;
        }
        var anc = p2[0] > W * 0.56 ? 'start' : (p2[0] < W * 0.44 ? 'end' : 'middle');
        var cw2 = labW(ch.t1.textContent, 9.5) + 8;
        var bx = anc === 'start' ? p2[0] : (anc === 'end' ? p2[0] - cw2 : p2[0] - cw2 / 2);
        var box = { x: bx - 3, y: p2[1] - 11, w: cw2 + 6, h: 24 };
        if (bx < 10 || bx + cw2 > W - 10) { ch.t1.setAttribute('opacity', '0'); ch.t2.setAttribute('opacity', '0'); return; }
        ch.t1.setAttribute('x', p2[0].toFixed(1)); ch.t1.setAttribute('y', p2[1].toFixed(1)); ch.t1.setAttribute('text-anchor', anc);
        ch.t2.setAttribute('x', p2[0].toFixed(1)); ch.t2.setAttribute('y', (p2[1] + 10.5).toFixed(1)); ch.t2.setAttribute('text-anchor', anc);
        var al = act ? '0.92' : '0.48';
        ch.t1.setAttribute('opacity', al); ch.t2.setAttribute('opacity', al);
        placed.push(box);
      });

      // 3D 垂足高度数字标签（+99 AU / -90 AU）
      host.PROBES.forEach(function (pr) {
        var po = probeObjs[pr.k], dl = hudDropLabels[pr.k];
        var hot = (st.sel === pr.k || st.hover === pr.k || st.cmp === pr.k);
        if (!po.dropLine.visible || !hot || closeUp) { dl.setAttribute('opacity', '0'); return; }
        var mid3 = po.worldPos.clone().add(po.footPos).multiplyScalar(0.5);
        var m2 = project2D(mid3);
        var pst = host.probeState(pr, st.t);
        var zAU = pst.r * Math.sin(pst.bet * RAD);
        if (m2 && Math.abs(zAU) >= 1) {
          var rightEdge = m2[0] > W - 56;
          dl.setAttribute('text-anchor', rightEdge ? 'end' : 'start');
          dl.setAttribute('x', (rightEdge ? m2[0] - 7 : m2[0] + 7).toFixed(1));
          dl.setAttribute('y', (m2[1] + 3).toFixed(1));
          dl.textContent = (zAU >= 0 ? '+' : '−') + host.fmt(Math.abs(zAU), 0) + ' AU';
          dl.setAttribute('opacity', '0.92');
        } else dl.setAttribute('opacity', '0');
      });

      // 选中天体四象限精密旋转准星（特写模式下自动淡出以免遮住行星/飞船模型）
      var selW = new THREE.Vector3();
      var selI = bodyWorldPos(st.sel, selW);
      var sel2 = selI.ok ? project2D(selW) : null;
      if (sel2 && !closeUp && sel2[0] > 0 && sel2[0] < W && sel2[1] > 0 && sel2[1] < H) {
        var scR = st.sel === 'sun' ? 1.15 : (probeObjs[st.sel] ? 0.88 : 0.94);
        hudReticleG.setAttribute('transform', 'translate(' + sel2[0].toFixed(1) + ',' + sel2[1].toFixed(1) + ') scale(' + scR + ')');
        hudRetPath.setAttribute('stroke', selI.col);
        hudRetTicks.setAttribute('stroke', selI.col);
        hudReticleG.setAttribute('opacity', '0.78');
      } else {
        hudReticleG.setAttribute('opacity', '0');
      }

      // 天体标签（按优先级 + 碰撞避让）
      var sideEdge = cam.phi > 1.30 && !closeUp;
      var items = [];
      var s2 = project2D(new THREE.Vector3(0, 0, 0));
      if (s2) items.push({ k: 'sun', pri: 9, x: s2[0], y: s2[1], label: '太阳', sub: '' });
      host.PL.forEach(function (p) {
        var po = planetObjs[p.k], nn = hudLabels[p.k];
        if (!po.vis) { nn.t1.setAttribute('opacity', '0'); nn.t2.setAttribute('opacity', '0'); return; }
        var p2 = project2D(po.worldPos);
        if (!p2) { nn.t1.setAttribute('opacity', '0'); nn.t2.setAttribute('opacity', '0'); return; }
        var pri = ({ earth: 10, jupiter: 8, saturn: 8, mars: 6.2, venus: 6, mercury: 5.8, neptune: 6, uranus: 6 })[p.k] || 5;
        items.push({ k: p.k, pri: pri, x: p2[0], y: p2[1], label: p.nm, sub: '' });
      });
      host.PROBES.forEach(function (pr, idx) {
        var po = probeObjs[pr.k], nn = hudLabels[pr.k];
        if (!po.vis) { nn.t1.setAttribute('opacity', '0'); nn.t2.setAttribute('opacity', '0'); return; }
        var p2 = project2D(po.worldPos);
        if (!p2) { nn.t1.setAttribute('opacity', '0'); nn.t2.setAttribute('opacity', '0'); return; }
        var pst = host.probeState(pr, st.t);
        items.push({
          k: pr.k, pri: 12 - idx * 0.2, x: p2[0], y: p2[1], label: pr.nm,
          sub: po.lost ? ('失联于 ' + host.dstr(pr.lost).slice(0, 4)) : (host.fmt(pst.r, 2) + ' AU')
        });
      });

      items.sort(function (a, b) { return b.pri - a.pri; });
      items.forEach(function (it) {
        var nn = hudLabels[it.k];
        if (closeUp && it.k !== cam.focusKey) {
          nn.t1.setAttribute('opacity', '0'); nn.t2.setAttribute('opacity', '0'); return;
        }
        var force = (st.sel === it.k || st.hover === it.k || st.cmp === it.k || it.k === 'sun');
        var quiet = (st.frame === 'real') ? ['mercury', 'venus', 'mars', 'uranus'] : (sideEdge && st.frame === 'panorama' ? ['mercury', 'venus', 'mars'] : (st.frame === 'panorama' ? ['mercury', 'venus'] : []));
        if (quiet.indexOf(it.k) >= 0 && !force && !closeUp) {
          nn.t1.setAttribute('opacity', '0'); nn.t2.setAttribute('opacity', '0'); return;
        }
        var fs1 = nar ? 10.2 : 11.5;
        nn.t1.setAttribute('font-size', String(fs1));
        nn.t2.setAttribute('font-size', nar ? '8.5' : '9');
        var sub = (nar && !force) ? '' : it.sub;
        var lw = Math.max(labW(it.label, fs1), sub ? labW(sub, nar ? 8.5 : 9) : 0) + 6, lh = sub ? (nar ? 22 : 26) : 15;
        var off = it.k === 'sun' ? 24 : (nar ? 15 : 19);
        var closeY = cl(it.y + Math.min(148, H * 0.29), 52, H - 68);
        var cands = closeUp ? [[W * 0.5, closeY, 'middle']] : (it.k === 'sun' ? [[it.x, it.y + off, 'middle'], [it.x, it.y - off, 'middle']] : [
          [it.x + off, it.y + 4, 'start'],
          [it.x - off, it.y + 4, 'end'],
          [it.x, it.y - off, 'middle'],
          [it.x, it.y + off + 4, 'middle']
        ]);
        var chosen = null;
        for (var ci = 0; ci < cands.length; ci++) {
          var lx = cands[ci][0], ly = cands[ci][1], ax = cands[ci][2];
          var bx = ax === 'start' ? lx : (ax === 'end' ? lx - lw : lx - lw / 2);
          var box = { x: bx, y: ly - lh / 2, w: lw, h: lh };
          var inB = (box.x > 6 && box.x + box.w < W - 6 && box.y > 26 && box.y + box.h < H - 48);
          if (!inB) continue;
          if (fits(box) || (force && ci === cands.length - 1)) { chosen = { lx: lx, ly: ly, ax: ax, box: box }; break; }
        }
        if (!chosen) { nn.t1.setAttribute('opacity', '0'); nn.t2.setAttribute('opacity', '0'); return; }
        placed.push({ x: chosen.box.x - 4, y: chosen.box.y - 3, w: chosen.box.w + 8, h: chosen.box.h + 6 });
        nn.t1.setAttribute('x', chosen.lx.toFixed(1)); nn.t1.setAttribute('y', (chosen.ly - (sub ? 6 : 0)).toFixed(1));
        nn.t1.setAttribute('text-anchor', chosen.ax); nn.t1.textContent = it.label;
        nn.t1.setAttribute('opacity', (st.sel === it.k || st.hover === it.k) ? '1' : '.86');
        nn.t2.setAttribute('x', chosen.lx.toFixed(1)); nn.t2.setAttribute('y', (chosen.ly + 7).toFixed(1));
        nn.t2.setAttribute('text-anchor', chosen.ax); nn.t2.textContent = sub;
        nn.t2.setAttribute('opacity', sub ? '.62' : '0');
      });

      hudRulerG.setAttribute('opacity', closeUp ? '0' : '1');
      if (!closeUp) renderHudRuler();
    }

    /* ── 19) 指针、触控手势与 Raycaster 拾取（天体 + 飞掠节点 + 3D 航迹时光游标） ── */
    var raycaster = new THREE.Raycaster();
    var ndc = new THREE.Vector2();
    var down = false, pid = -1, moved = false, sx = 0, sy = 0, lx = 0, ly = 0;
    var activePointers = new Map();
    var pinchPrev = 0;

    function pickAt(clientX, clientY, includeTrails) {
      var rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(ndc, camera);
      var hits = raycaster.intersectObjects(pickables, false);
      for (var i = 0; i < hits.length; i++) {
        var obj = hits[i].object;
        if (!obj.parent || !obj.parent.visible) continue;
        return obj.userData;
      }
      if (includeTrails && !cam.focusKey) {
        var thits = raycaster.intersectObjects(trailPickables, false);
        for (var j = 0; j < thits.length; j++) {
          var tobj = thits[j].object;
          if (!tobj.visible) continue;
          var po = probeObjs[tobj.userData.k];
          if (!po || !po.trailPts.length || !po.trailMeta.length) continue;
          var pt3 = thits[j].point;
          var bestIdx = 0, bestD = 1e18;
          for (var qi = 0; qi < po.trailPts.length; qi++) {
            var dSq = po.trailPts[qi].distanceToSquared(pt3);
            if (dSq < bestD) { bestD = dSq; bestIdx = qi; }
          }
          var meta = po.trailMeta[bestIdx] || po.trailMeta[po.trailMeta.length - 1];
          return { kind: 'trail', pr: po.pr, col: po.col, t: meta.t, r: meta.r, pos: po.trailPts[bestIdx] };
        }
      }
      return null;
    }

    canvas.addEventListener('pointerdown', function (e) {
      if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (activePointers.size === 2) {
        var arr = Array.from(activePointers.values());
        pinchPrev = Math.hypot(arr[0].x - arr[1].x, arr[0].y - arr[1].y);
        down = false;
        return;
      }
      down = true; moved = false; pid = e.pointerId;
      sx = lx = e.clientX; sy = ly = e.clientY;
      cam.vTheta = 0; cam.vPhi = 0;
      cam.tween = null; cam.autoSpin = false;
      trailCursor.visible = false;
      try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    });

    canvas.addEventListener('pointermove', function (e) {
      if (activePointers.has(e.pointerId)) {
        activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }
      if (activePointers.size === 2) {
        var arr = Array.from(activePointers.values());
        var d2 = Math.hypot(arr[0].x - arr[1].x, arr[0].y - arr[1].y);
        if (pinchPrev > 8) {
          cam.targetDist = cl(cam.targetDist * (pinchPrev / Math.max(8, d2)), 4.5, 580);
          cam.tween = null;
        }
        pinchPrev = d2;
        return;
      }
      if (down && e.pointerId === pid) {
        var dx = e.clientX - lx, dy = e.clientY - ly;
        lx = e.clientX; ly = e.clientY;
        if (!moved && Math.abs(e.clientX - sx) + Math.abs(e.clientY - sy) > 4) {
          moved = true;
          canvas.classList.add('dragging');
          trailCursor.visible = false;
          if (host.onHoverOut) host.onHoverOut();
        }
        if (moved) {
          var sens = isMob() ? 0.0075 : 0.0056;
          cam.theta -= dx * sens;
          cam.phi = cl(cam.phi - dy * sens, 0.04, Math.PI - 0.08);
          cam.vTheta = -dx * sens * 0.45;
          cam.vPhi = -dy * sens * 0.45;
          if (host.onViewChange && !cam.focusKey) {
            host.onViewChange(Math.round((Math.PI / 2 - cam.phi) / RAD), false, '', null);
          }
        }
        return;
      }
      // 桌面悬浮高亮拾取（天体 > 飞掠节点 > 3D 流光航迹）
      if (e.pointerType === 'mouse' && !down) {
        var hit = pickAt(e.clientX, e.clientY, true);
        if (hit && hit.kind === 'body') {
          trailCursor.visible = false;
          canvas.style.cursor = 'pointer';
          if (host.onHover) host.onHover(hit.k, e.clientX, e.clientY);
        } else if (hit && hit.kind === 'flyby') {
          trailCursor.visible = false;
          canvas.style.cursor = 'pointer';
          if (host.onFlybyHover) host.onFlybyHover(hit.pr, hit.fb, e.clientX, e.clientY);
        } else if (hit && hit.kind === 'trail') {
          trailCursor.visible = true;
          trailCursor.position.copy(hit.pos);
          trailCursorRing.material.color.copy(hit.col);
          canvas.style.cursor = 'crosshair';
          if (host.onTrailHover) host.onTrailHover(hit.pr, hit.t, hit.r, e.clientX, e.clientY);
        } else {
          trailCursor.visible = false;
          canvas.style.cursor = 'grab';
          if (host.onHoverOut) host.onHoverOut();
        }
      }
    });

    function endPointer(e) {
      activePointers.delete(e.pointerId);
      if (activePointers.size < 2) pinchPrev = 0;
      if (down && e.pointerId === pid) {
        down = false;
        canvas.classList.remove('dragging');
        try { canvas.releasePointerCapture(e.pointerId); } catch (err) {}
        if (!moved) {
          var hit = pickAt(e.clientX, e.clientY, true);
          if (hit && hit.kind === 'body') {
            if (host.onSelect) host.onSelect(hit.k);
          } else if (hit && hit.kind === 'flyby') {
            if (host.onSetTime) host.onSetTime(hit.fb.d);
          } else if (hit && hit.kind === 'trail') {
            trailCursor.visible = false;
            if (host.onSetTime) host.onSetTime(hit.t);
          } else {
            if (cam.focusKey) exitFocus(false);
            else if (host.onBlankClick) host.onBlankClick();
          }
        }
      }
    }
    canvas.addEventListener('pointerup', endPointer);
    canvas.addEventListener('pointercancel', endPointer);
    canvas.addEventListener('pointerleave', function () {
      trailCursor.visible = false;
      if (!down && host.onHoverOut) host.onHoverOut();
    });

    canvas.addEventListener('wheel', function (e) {
      e.preventDefault();
      cam.tween = null;
      var k = e.deltaY > 0 ? 1.09 : 0.91;
      cam.targetDist = cl(cam.targetDist * k, 4.5, 580);
      if (cam.focusKey && cam.targetDist > 110) {
        cam.focusKey = null;
        tweenCamera({ target: new THREE.Vector3(0, 0, 0), dist: cam.targetDist }, 550, false);
        if (host.onViewChange) host.onViewChange(Math.round((Math.PI / 2 - cam.phi) / RAD), false, '', null);
      }
    }, { passive: false });

    canvas.addEventListener('dblclick', function (e) {
      var hit = pickAt(e.clientX, e.clientY, false);
      if (hit && hit.kind === 'body') {
        if (host.onSelect) host.onSelect(hit.k);
        focusBody(hit.k);
      } else {
        exitFocus(false);
        setViewPreset(host.state.view || 'v3d', false);
      }
    });

    /* ── 20) 主渲染循环（滚入展厅或切后台自动暂停省电） ── */
    var visible = true, rafId = 0, lastT = 0;
    function frame(now) {
      rafId = 0;
      if (!visible || document.hidden) { lastT = 0; return; }
      var dt = lastT ? Math.min(0.05, (now - lastT) / 1000) : 0.016;
      lastT = now;
      var tSec = now * 0.001;
      var reduce = host.isReduceMotion();

      // 驱动着色器时间与星尘/行星/卫星微自转与绕转
      skyMat.uniforms.uTime.value = tSec;
      starMat.uniforms.uTime.value = tSec;
      starMat.uniforms.uReduce.value = reduce ? 1 : 0;
      sunMat.uniforms.uTime.value = tSec;
      helioMat.uniforms.uTime.value = tSec;

      if (!reduce) {
        astBelt.pts.rotation.y += dt * 0.016;
        kuiperBelt.pts.rotation.y += dt * 0.006;
        host.PL.forEach(function (p) {
          var po = planetObjs[p.k];
          if (!po.vis) return;
          po.mesh.rotation.y += dt * (p.k === 'jupiter' || p.k === 'saturn' ? 0.36 : 0.20);
          if (po.clouds) po.clouds.rotation.y += dt * 0.26;
          if (po.moons && po.moons.length) {
            var isFocP = (cam.focusKey === p.k);
            for (var mi = 0; mi < po.moons.length; mi++) {
              po.moons[mi].pivot.rotation.y += dt * po.moons[mi].speed;
              po.moons[mi].ringMat.opacity = isFocP ? 0.24 : 0;
            }
          }
        });
        flybyObjs.forEach(function (fb) {
          if (fb.mesh.visible) fb.mesh.rotation.y += dt * 1.4;
        });
      }
      if (trailCursor.visible) {
        trailCursorRing.lookAt(camera.position);
        var tcScale = cl(camera.position.distanceTo(trailCursor.position) * 0.0065, 0.7, 2.2);
        trailCursor.scale.setScalar(tcScale);
      }

      // 探测器脉冲环 & 流动能量光粒 & 远近信标自适应缩放
      var planetFocus = !!(cam.focusKey && (planetObjs[cam.focusKey] || cam.focusKey === 'sun'));
      host.PROBES.forEach(function (pr, idx) {
        var po = probeObjs[pr.k];
        if (!po.vis) return;
        po.trailMat.opacity = planetFocus ? 0.14 : 0.92;
        var dCam = camera.position.distanceTo(po.worldPos);
        // 越靠近飞船，发光信标自动淡隐，露出精致 3D 旅行者号本体！
        var beaconFade = cl((dCam - 10) / 30, 0.14, 1.0);
        po.beaconMat.opacity = (po.lost ? 0.55 : 0.95) * beaconFade;
        po.beacon.scale.setScalar(cl(dCam * 0.032, 1.8, 10.5));
        po.craft.scale.setScalar(cam.focusKey === pr.k ? 1.05 : cl(dCam * 0.0075, 0.8, 1.85));

        if (po.pulse.visible && !reduce) {
          var ph = (tSec * 0.42 + idx * 0.19) % 1;
          po.pulse.lookAt(camera.position);
          po.pulse.scale.setScalar(1.2 + ph * (dCam * 0.038));
          po.pulse.material.opacity = (1 - ph) * 0.62 * beaconFade;
        }
        // 沿轨流动微光粒子
        if (po.sparks.visible && po.trailPts.length > 3 && !reduce) {
          var spArr = po.sparkGeo.attributes.position.array;
          var nPts = po.trailPts.length - 1;
          for (var s = 0; s < SPARK_PER_PROBE; s++) {
            var u = (tSec * 0.14 + s / SPARK_PER_PROBE + idx * 0.13) % 1;
            var fi = u * nPts, i0 = Math.floor(fi), i1 = Math.min(nPts, i0 + 1), fr = fi - i0;
            var A = po.trailPts[i0], B = po.trailPts[i1];
            spArr[s * 3] = A.x + (B.x - A.x) * fr;
            spArr[s * 3 + 1] = A.y + (B.y - A.y) * fr;
            spArr[s * 3 + 2] = A.z + (B.z - A.z) * fr;
          }
          po.sparkGeo.attributes.position.needsUpdate = true;
          po.sparkMat.opacity = planetFocus ? 0.12 : (host.state.sel === pr.k ? 0.92 : 0.45);
        }
      });

      // 相机过渡（含星际跃迁抛物线弧度）/ 阻尼平滑缩放 / 惯性 / 缓慢宇宙巡航
      if (cam.tween) {
        var tw = cam.tween;
        var k = cl((now - tw.t0) / tw.dur, 0, 1);
        var e = easeCubic(k);
        if (cam.focusKey) {
          var liveTgt = new THREE.Vector3();
          var liveI = bodyWorldPos(cam.focusKey, liveTgt);
          if (liveI.ok) tw.toTarget.copy(liveTgt);
        }
        cam.target.lerpVectors(tw.fromTarget, tw.toTarget, e);
        cam.theta = tw.fromTheta + (tw.toTheta - tw.fromTheta) * e;
        cam.phi = tw.fromPhi + (tw.toPhi - tw.fromPhi) * e;
        var baseD = tw.fromDist + (tw.toDist - tw.fromDist) * e;
        cam.dist = baseD + (tw.arcLift ? Math.sin(k * Math.PI) * tw.arcLift : 0);
        cam.targetDist = tw.toDist;
        if (k >= 1) cam.tween = null;
      } else {
        if (Math.abs(cam.targetDist - cam.dist) > 0.02) {
          cam.dist += (cam.targetDist - cam.dist) * Math.min(1, dt * 11);
        } else {
          cam.dist = cam.targetDist;
        }
        if (cam.focusKey) {
          var fPos = new THREE.Vector3();
          if (bodyWorldPos(cam.focusKey, fPos).ok) cam.target.lerp(fPos, 0.16);
        }
        if (Math.abs(cam.vTheta) > 0.0001 || Math.abs(cam.vPhi) > 0.0001) {
          cam.theta += cam.vTheta;
          cam.phi = cl(cam.phi + cam.vPhi, 0.04, Math.PI - 0.08);
          cam.vTheta *= 0.92; cam.vPhi *= 0.92;
        } else if (cam.autoSpin && !down && !reduce && !host.state.hover) {
          cam.theta += dt * (cam.focusKey ? 0.028 : 0.042);
        }
      }

      if (host.state.play || host.state.morph) syncScene(false);
      if (activeBeam) tickBeam3D(now);

      applyCamera();
      focusFillLight.position.copy(camera.position);
      focusFillLight.intensity += ((cam.focusKey && cam.focusKey !== 'sun' ? 0.58 : 0) - focusFillLight.intensity) * Math.min(1, dt * 6);
      renderer.render(scene, camera);
      updateHudOverlay();

      rafId = requestAnimationFrame(frame);
    }

    function ensureLoop() {
      if (!rafId && visible && !document.hidden) rafId = requestAnimationFrame(frame);
    }

    function resize() {
      W = Math.max(260, container.clientWidth || 800);
      H = Math.max(240, container.clientHeight || 600);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMob() ? 1.75 : 2));
      renderer.setSize(W, H, false);
      camera.aspect = W / H;
      camera.updateProjectionMatrix();
      starMat.uniforms.uDpr.value = renderer.getPixelRatio();
      hudSvg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
      hudSvg.setAttribute('width', W);
      hudSvg.setAttribute('height', H);
      rulerKey3D = '';
      renderHudRuler();
    }

    canvas.addEventListener('webglcontextlost', function (e) {
      e.preventDefault();
      visible = false;
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    });
    canvas.addEventListener('webglcontextrestored', function () {
      visible = true; syncScene(true); ensureLoop();
    });
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && visible) { lastT = 0; ensureLoop(); }
    });

    resize();
    syncScene(true);
    applyCamera();
    renderer.render(scene, camera);
    updateHudOverlay();
    ensureLoop();

    return {
      sync: function (forceTrails) { syncScene(!!forceTrails); },
      setViewPreset: setViewPreset,
      focusBody: focusBody,
      exitFocus: exitFocus,
      isFocused: function () { return cam.focusKey; },
      startBeam: startBeam,
      cancelBeam: cancelBeam,
      setStoryPose: setStoryPose,
      resize: resize,
      setVisible: function (v) { visible = !!v; if (visible) { lastT = 0; ensureLoop(); } }
    };
  };
})();
