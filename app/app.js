/*
 * 메타버스 한의원
 * 햇볕 드는 마당이 있는 한옥 한의원을 걸어 다니며 둘러보는 3D 화면이에요.
 * 바깥 라이브러리 없이 WebGL 로 직접 그려요.
 *
 * 좌표: x 는 동쪽(+), z 는 남쪽(+), y 는 위(+). 단위는 대략 1m 예요.
 * 안채(북쪽): 진료실 · 대청(접수 · 대기) · 치료실
 * 서쪽 채: 탕전실
 * 남쪽 담장 가운데에 대문이 있어요.
 */
'use strict';

(function () {
  /* ======================================================================
   * 1. 작은 도구
   * ==================================================================== */

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;

  function angleLerp(a, b, t) {
    let d = (b - a) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    return a + d * t;
  }

  // 같은 결과가 나오는 난수(나무 잎, 기와 색 흔들림 등에 써요)
  let seed = 20261201;
  function rand() {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  }
  const rr = (a, b) => a + rand() * (b - a);

  function shade(c, k) {
    return [c[0] * k, c[1] * k, c[2] * k];
  }

  /* ======================================================================
   * 2. 행렬 (열 우선 4x4)
   * ==================================================================== */

  const M = {
    ident() {
      const m = new Float32Array(16);
      m[0] = m[5] = m[10] = m[15] = 1;
      return m;
    },
    mul(a, b) {
      const o = new Float32Array(16);
      for (let c = 0; c < 4; c++) {
        for (let r = 0; r < 4; r++) {
          o[c * 4 + r] =
            a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
        }
      }
      return o;
    },
    chain() {
      let m = arguments[0];
      for (let i = 1; i < arguments.length; i++) m = M.mul(m, arguments[i]);
      return m;
    },
    T(x, y, z) {
      const m = M.ident();
      m[12] = x; m[13] = y; m[14] = z;
      return m;
    },
    S(x, y, z) {
      const m = M.ident();
      m[0] = x; m[5] = y; m[10] = z;
      return m;
    },
    RX(a) {
      const m = M.ident(), c = Math.cos(a), s = Math.sin(a);
      m[5] = c; m[6] = s; m[9] = -s; m[10] = c;
      return m;
    },
    RY(a) {
      const m = M.ident(), c = Math.cos(a), s = Math.sin(a);
      m[0] = c; m[2] = -s; m[8] = s; m[10] = c;
      return m;
    },
    RZ(a) {
      const m = M.ident(), c = Math.cos(a), s = Math.sin(a);
      m[0] = c; m[1] = s; m[4] = -s; m[5] = c;
      return m;
    },
    persp(fovy, aspect, near, far) {
      const f = 1 / Math.tan(fovy / 2), m = new Float32Array(16);
      m[0] = f / aspect; m[5] = f;
      m[10] = (far + near) / (near - far); m[11] = -1;
      m[14] = (2 * far * near) / (near - far);
      return m;
    },
    ortho(l, r, b, t, n, f) {
      const m = M.ident();
      m[0] = 2 / (r - l); m[5] = 2 / (t - b); m[10] = -2 / (f - n);
      m[12] = -(r + l) / (r - l); m[13] = -(t + b) / (t - b); m[14] = -(f + n) / (f - n);
      return m;
    },
    lookAt(e, c, u) {
      let zx = e[0] - c[0], zy = e[1] - c[1], zz = e[2] - c[2];
      let l = Math.hypot(zx, zy, zz); zx /= l; zy /= l; zz /= l;
      let xx = u[1] * zz - u[2] * zy, xy = u[2] * zx - u[0] * zz, xz = u[0] * zy - u[1] * zx;
      l = Math.hypot(xx, xy, xz); xx /= l; xy /= l; xz /= l;
      const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
      const m = new Float32Array(16);
      m[0] = xx; m[1] = yx; m[2] = zx;
      m[4] = xy; m[5] = yy; m[6] = zy;
      m[8] = xz; m[9] = yz; m[10] = zz;
      m[12] = -(xx * e[0] + xy * e[1] + xz * e[2]);
      m[13] = -(yx * e[0] + yy * e[1] + yz * e[2]);
      m[14] = -(zx * e[0] + zy * e[1] + zz * e[2]);
      m[15] = 1;
      return m;
    },
    point(m, x, y, z) {
      return [
        m[0] * x + m[4] * y + m[8] * z + m[12],
        m[1] * x + m[5] * y + m[9] * z + m[13],
        m[2] * x + m[6] * y + m[10] * z + m[14],
      ];
    },
    // 법선용: 위쪽 3x3 의 여인수 행렬(역행렬의 전치와 방향이 같아요)
    normalMat(m) {
      const a = m[0], b = m[4], c = m[8];
      const d = m[1], e = m[5], f = m[9];
      const g = m[2], h = m[6], i = m[10];
      return [
        e * i - f * h, -(d * i - f * g), d * h - e * g,
        -(b * i - c * h), a * i - c * g, -(a * h - b * g),
        b * f - c * e, -(a * f - c * d), a * e - b * d,
      ];
    },
  };

  /* ======================================================================
   * 3. 기본 도형 (크기 1, 가운데가 원점)
   * ==================================================================== */

  function geoCube() {
    const pos = [], nor = [], idx = [];
    const faces = [
      [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
      [[-1, 0, 0], [0, 1, 0], [0, 0, 1]],
      [[0, 1, 0], [1, 0, 0], [0, 0, 1]],
      [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
      [[0, 0, 1], [1, 0, 0], [0, 1, 0]],
      [[0, 0, -1], [1, 0, 0], [0, 1, 0]],
    ];
    faces.forEach(function (f) {
      const n = f[0], u = f[1], v = f[2];
      const base = pos.length / 3;
      [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(function (q) {
        pos.push(
          0.5 * (n[0] + u[0] * q[0] + v[0] * q[1]),
          0.5 * (n[1] + u[1] * q[0] + v[1] * q[1]),
          0.5 * (n[2] + u[2] * q[0] + v[2] * q[1])
        );
        nor.push(n[0], n[1], n[2]);
      });
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    });
    return { pos, nor, idx };
  }

  function geoCylinder(seg) {
    const pos = [], nor = [], idx = [];
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
      pos.push(c * 0.5, -0.5, s * 0.5, c * 0.5, 0.5, s * 0.5);
      nor.push(c, 0, s, c, 0, s);
      if (i < seg) {
        const k = i * 2;
        idx.push(k, k + 1, k + 3, k, k + 3, k + 2);
      }
    }
    [0.5, -0.5].forEach(function (y) {
      const center = pos.length / 3;
      pos.push(0, y, 0); nor.push(0, Math.sign(y), 0);
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * Math.PI * 2;
        pos.push(Math.cos(a) * 0.5, y, Math.sin(a) * 0.5);
        nor.push(0, Math.sign(y), 0);
        if (i < seg) idx.push(center, center + 1 + i, center + 2 + i);
      }
    });
    return { pos, nor, idx };
  }

  function geoSphere(lat, lon) {
    const pos = [], nor = [], idx = [];
    for (let i = 0; i <= lat; i++) {
      const th = (i / lat) * Math.PI, st = Math.sin(th), ct = Math.cos(th);
      for (let j = 0; j <= lon; j++) {
        const ph = (j / lon) * Math.PI * 2;
        const x = Math.cos(ph) * st, y = ct, z = Math.sin(ph) * st;
        pos.push(x * 0.5, y * 0.5, z * 0.5);
        nor.push(x, y, z);
      }
    }
    for (let i = 0; i < lat; i++) {
      for (let j = 0; j < lon; j++) {
        const a = i * (lon + 1) + j, b = a + lon + 1;
        idx.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
    return { pos, nor, idx };
  }

  const GEO = {
    cube: geoCube(),
    cyl: geoCylinder(14),
    ball: geoSphere(10, 14),
  };

  /* ======================================================================
   * 4. 바닥 높이와 막힌 곳 (걷기용)
   * ==================================================================== */

  const floors = []; // { x0, x1, z0, z1, h }
  const blocks = []; // { x0, x1, z0, z1 }

  function addFloor(x0, x1, z0, z1, h) {
    floors.push({ x0, x1, z0, z1, h });
  }
  function addBlock(x0, x1, z0, z1) {
    blocks.push({ x0: Math.min(x0, x1), x1: Math.max(x0, x1), z0: Math.min(z0, z1), z1: Math.max(z0, z1) });
  }
  function heightAt(x, z) {
    let h = 0;
    for (const f of floors) {
      if (x >= f.x0 && x <= f.x1 && z >= f.z0 && z <= f.z1 && f.h > h) h = f.h;
    }
    return h;
  }
  function blockedAt(x, z, r) {
    for (const b of blocks) {
      if (x + r > b.x0 && x - r < b.x1 && z + r > b.z0 && z - r < b.z1) return true;
    }
    return false;
  }

  /* ======================================================================
   * 5. 고정된 장면을 한 덩어리로 굽기
   * ==================================================================== */

  function Batch() {
    this.chunks = [];
    this.newChunk();
  }
  Batch.prototype.newChunk = function () {
    this.cur = { pos: [], nor: [], col: [], idx: [] };
    this.chunks.push(this.cur);
  };
  // geo 를 행렬 m 으로 옮겨 넣어요. color 는 [r,g,b], geo.col 이 있으면 그걸 써요.
  Batch.prototype.add = function (geo, m, color, jitter) {
    const n = geo.pos.length / 3;
    if (this.cur.pos.length / 3 + n > 60000) this.newChunk();
    const c = this.cur, base = c.pos.length / 3, nm = M.normalMat(m);
    const k = jitter ? 1 + (rand() - 0.5) * jitter : 1;
    for (let i = 0; i < n; i++) {
      const x = geo.pos[i * 3], y = geo.pos[i * 3 + 1], z = geo.pos[i * 3 + 2];
      const p = M.point(m, x, y, z);
      c.pos.push(p[0], p[1], p[2]);
      const nx = geo.nor[i * 3], ny = geo.nor[i * 3 + 1], nz = geo.nor[i * 3 + 2];
      let tx = nm[0] * nx + nm[3] * ny + nm[6] * nz;
      let ty = nm[1] * nx + nm[4] * ny + nm[7] * nz;
      let tz = nm[2] * nx + nm[5] * ny + nm[8] * nz;
      const l = Math.hypot(tx, ty, tz) || 1;
      c.nor.push(tx / l, ty / l, tz / l);
      if (geo.col) c.col.push(geo.col[i * 3] * k, geo.col[i * 3 + 1] * k, geo.col[i * 3 + 2] * k);
      else c.col.push(color[0] * k, color[1] * k, color[2] * k);
    }
    for (let i = 0; i < geo.idx.length; i++) c.idx.push(base + geo.idx[i]);
  };

  // 자주 쓰는 모양 넣기
  function box(b, cx, cy, cz, sx, sy, sz, color, jitter, rotY) {
    const m = rotY ? M.chain(M.T(cx, cy, cz), M.RY(rotY), M.S(sx, sy, sz)) : M.chain(M.T(cx, cy, cz), M.S(sx, sy, sz));
    b.add(GEO.cube, m, color, jitter);
  }
  // 바닥 높이 y0 에서 y1 까지 서 있는 상자
  function boxUp(b, x0, x1, z0, z1, y0, y1, color, jitter) {
    box(b, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, Math.abs(x1 - x0), y1 - y0, Math.abs(z1 - z0), color, jitter);
  }
  function cyl(b, cx, cy, cz, r, h, color, jitter) {
    b.add(GEO.cyl, M.chain(M.T(cx, cy, cz), M.S(r * 2, h, r * 2)), color, jitter);
  }
  function ball(b, cx, cy, cz, sx, sy, sz, color, jitter) {
    b.add(GEO.ball, M.chain(M.T(cx, cy, cz), M.S(sx, sy, sz)), color, jitter);
  }

  /* ======================================================================
   * 6. 색
   * ==================================================================== */

  const C = {
    bronze: [0.6, 0.48, 0.3],
    grass: [0.47, 0.6, 0.33],
    grass2: [0.42, 0.55, 0.3],
    sand: [0.82, 0.75, 0.6],
    stone: [0.66, 0.64, 0.6],
    stoneDark: [0.5, 0.49, 0.47],
    plaster: [0.94, 0.91, 0.84],
    hanji: [0.97, 0.95, 0.89],
    wood: [0.56, 0.38, 0.24],
    woodDark: [0.4, 0.27, 0.17],
    woodLight: [0.7, 0.52, 0.34],
    maru: [0.72, 0.53, 0.35],
    jangpan: [0.86, 0.72, 0.47],
    earthFloor: [0.72, 0.66, 0.58],
    tile: [0.32, 0.33, 0.35],
    tileLight: [0.38, 0.39, 0.41],
    ridge: [0.25, 0.26, 0.28],
    leaf: [0.38, 0.54, 0.29],
    leaf2: [0.45, 0.6, 0.31],
    pine: [0.24, 0.4, 0.25],
    bark: [0.38, 0.28, 0.2],
    persimmon: [0.96, 0.52, 0.14],
    jar: [0.26, 0.17, 0.12],
    white: [0.95, 0.95, 0.93],
    linen: [0.91, 0.87, 0.79],
    sage: [0.6, 0.71, 0.62],
    steel: [0.74, 0.76, 0.79],
    clay: [0.5, 0.33, 0.23],
    brick: [0.6, 0.38, 0.28],
    dark: [0.16, 0.16, 0.18],
    hill: [0.45, 0.58, 0.5],
    hill2: [0.52, 0.64, 0.6],
    flowerPink: [0.93, 0.56, 0.66],
    flowerYellow: [0.97, 0.83, 0.32],
    flowerPurple: [0.66, 0.52, 0.8],
    book: [[0.55, 0.22, 0.2], [0.24, 0.36, 0.5], [0.3, 0.45, 0.33], [0.72, 0.6, 0.35], [0.45, 0.32, 0.5]],
  };

  /* ======================================================================
   * 7. 한옥 지붕 (처마 끝이 살짝 올라간 맞배 모양)
   * ==================================================================== */

  // axis 'x' 면 용마루가 x 방향, 'z' 면 z 방향이에요.
  function geoRoof(o) {
    const pos = [], nor = [], col = [], idx = [];
    const W = o.W, D = o.D, H = o.H, lift = o.lift || 0;
    const cols = Math.max(4, Math.round(W / 0.32));
    const rows = 6;
    const thick = o.thick || 0.18;

    function place(u, v, y) {
      // u: 용마루 방향 위치, v: 앞뒤 방향 위치
      return o.axis === 'x' ? [o.cx + u, y, o.cz + v] : [o.cx + v, y, o.cz + u];
    }
    function tri(a, b, c, color) {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l; ny /= l; nz /= l;
      const base = pos.length / 3;
      [a, b, c].forEach(function (p) {
        pos.push(p[0], p[1], p[2]);
        nor.push(nx, ny, nz);
        col.push(color[0], color[1], color[2]);
      });
      idx.push(base, base + 1, base + 2);
    }
    function quad(a, b, c, d, color, up) {
      // up 이 참이면 법선이 위를 보도록 순서를 맞춰요
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      const ny = uz * vx - ux * vz;
      if ((ny >= 0) === up) {
        tri(a, b, c, color); tri(a, c, d, color);
      } else {
        tri(a, c, b, color); tri(a, d, c, color);
      }
    }
    const liftAt = (u) => lift * Math.pow(Math.abs(u) / (W / 2), 2.4);

    [1, -1].forEach(function (side) {
      for (let i = 0; i < cols; i++) {
        const u0 = -W / 2 + (W * i) / cols, u1 = -W / 2 + (W * (i + 1)) / cols;
        const tone = i % 2 === 0 ? C.tile : C.tileLight;
        const toneK = 1 + (rand() - 0.5) * 0.06;
        const tc = shade(tone, toneK);
        for (let j = 0; j < rows; j++) {
          const s0 = j / rows, s1 = (j + 1) / rows;
          // 위쪽이 살짝 오목하게 휘어요
          const ys = (s) => o.base + H * (s * s * 0.35 + s * 0.65);
          const p = (u, s) => place(u, side * (D / 2) * (1 - s), ys(s) + liftAt(u) * (1 - s) * (1 - s));
          quad(p(u0, s0), p(u1, s0), p(u1, s1), p(u0, s1), tc, true);
          // 밑면(처마 안쪽 나무)
          const q = (u, s) => {
            const t = p(u, s);
            t[1] -= thick;
            return t;
          };
          quad(q(u0, s0), q(u1, s0), q(u1, s1), q(u0, s1), C.wood, false);
        }
        // 처마 끝 단면
        const e0 = place(u0, side * (D / 2), o.base + liftAt(u0));
        const e1 = place(u1, side * (D / 2), o.base + liftAt(u1));
        const f0 = [e0[0], e0[1] - thick, e0[2]], f1 = [e1[0], e1[1] - thick, e1[2]];
        tri(e0, e1, f1, C.woodLight); tri(e0, f1, f0, C.woodLight);
      }
    });
    // 양 끝 박공(세모 벽)
    [-1, 1].forEach(function (end) {
      const u = end * (W / 2) * 0.985;
      const ridge = place(u, 0, o.base + H - 0.02);
      const a = place(u, D / 2 - 0.35, o.base + 0.2 + liftAt(u) * 0.3);
      const b = place(u, -D / 2 + 0.35, o.base + 0.2 + liftAt(u) * 0.3);
      tri(a, b, ridge, C.woodLight);
    });
    return { pos, nor, col, idx };
  }

  function addRoof(b, o) {
    b.add(geoRoof(o), M.ident(), C.tile);
    // 용마루
    const len = o.W * 0.98;
    if (o.axis === 'x') {
      box(b, o.cx, o.base + o.H + 0.08, o.cz, len, 0.32, 0.38, C.ridge);
      box(b, o.cx, o.base + o.H + 0.26, o.cz, len * 0.995, 0.08, 0.26, C.plaster);
      [-1, 1].forEach(function (s) {
        box(b, o.cx + s * len / 2, o.base + o.H + 0.3, o.cz, 0.35, 0.55, 0.42, C.ridge);
      });
    } else {
      box(b, o.cx, o.base + o.H + 0.08, o.cz, 0.38, 0.32, len, C.ridge);
      box(b, o.cx, o.base + o.H + 0.26, o.cz, 0.26, 0.08, len * 0.995, C.plaster);
      [-1, 1].forEach(function (s) {
        box(b, o.cx, o.base + o.H + 0.3, o.cz + s * len / 2, 0.42, 0.55, 0.35, C.ridge);
      });
    }
  }

  /* ======================================================================
   * 8. 벽 만들기
   * ==================================================================== */

  // z 위치에서 x0~x1 로 뻗는 벽. gaps 는 문 자리 [[a,b], ...]
  function wallX(b, z, x0, x1, y0, y1, o) {
    o = o || {};
    const th = o.th || 0.18;
    const gaps = (o.gaps || []).slice().sort((p, q) => p[0] - q[0]);
    let cur = x0;
    const segs = [];
    gaps.forEach(function (g) {
      if (g[0] > cur) segs.push([cur, g[0]]);
      cur = g[1];
    });
    if (cur < x1) segs.push([cur, x1]);
    segs.forEach(function (s) {
      wallPiece(b, 'x', z, s[0], s[1], y0, y1, th, o);
      addBlock(s[0], s[1], z - th / 2 - 0.05, z + th / 2 + 0.05);
    });
    // 문 위 인방
    gaps.forEach(function (g) {
      boxUp(b, g[0], g[1], z - th / 2, z + th / 2, y1 - 0.55, y1, o.lattice ? C.hanji : C.plaster);
      boxUp(b, g[0], g[1], z - th / 2 - 0.03, z + th / 2 + 0.03, y1 - 0.62, y1 - 0.52, C.wood);
    });
  }

  function wallZ(b, x, z0, z1, y0, y1, o) {
    o = o || {};
    const th = o.th || 0.18;
    const gaps = (o.gaps || []).slice().sort((p, q) => p[0] - q[0]);
    let cur = z0;
    const segs = [];
    gaps.forEach(function (g) {
      if (g[0] > cur) segs.push([cur, g[0]]);
      cur = g[1];
    });
    if (cur < z1) segs.push([cur, z1]);
    segs.forEach(function (s) {
      wallPiece(b, 'z', x, s[0], s[1], y0, y1, th, o);
      addBlock(x - th / 2 - 0.05, x + th / 2 + 0.05, s[0], s[1]);
    });
    gaps.forEach(function (g) {
      boxUp(b, x - th / 2, x + th / 2, g[0], g[1], y1 - 0.55, y1, o.lattice ? C.hanji : C.plaster);
      boxUp(b, x - th / 2 - 0.03, x + th / 2 + 0.03, g[0], g[1], y1 - 0.62, y1 - 0.52, C.wood);
    });
  }

  // 벽 한 조각: 아래 나무 판 + 위 회벽(또는 창호) + 나무 틀
  function wallPiece(b, axis, at, a0, a1, y0, y1, th, o) {
    const len = a1 - a0;
    if (len <= 0.01) return;
    const mk = (s0, s1, yb, yt, t, color) => {
      if (axis === 'x') boxUp(b, s0, s1, at - t / 2, at + t / 2, yb, yt, color);
      else boxUp(b, at - t / 2, at + t / 2, s0, s1, yb, yt, color);
    };
    const panelTop = y0 + 0.75;
    mk(a0, a1, y0, panelTop, th, C.woodLight);
    mk(a0, a1, panelTop, y1, th, o.lattice ? C.hanji : C.plaster);
    // 틀
    mk(a0, a1, panelTop - 0.04, panelTop + 0.06, th + 0.05, C.wood);
    mk(a0, a1, y1 - 0.16, y1, th + 0.06, C.wood);
    mk(a0, a1, y0, y0 + 0.08, th + 0.05, C.woodDark);
    // 기둥
    [a0, a1].forEach(function (p) {
      const px = axis === 'x' ? p : at, pz = axis === 'x' ? at : p;
      cyl(b, px, (y0 + y1) / 2, pz, 0.12, y1 - y0, C.wood);
    });
    // 창살 (창호 벽일 때 양쪽 면에)
    if (o.lattice) {
      const yb = panelTop + 0.15, yt = y1 - 0.25;
      [-1, 1].forEach(function (sd) {
        const off = sd * (th / 2 + 0.012);
        for (let s = a0 + 0.18; s < a1 - 0.1; s += 0.26) {
          if (axis === 'x') boxUp(b, s - 0.015, s + 0.015, at + off - 0.01, at + off + 0.01, yb, yt, C.wood);
          else boxUp(b, at + off - 0.01, at + off + 0.01, s - 0.015, s + 0.015, yb, yt, C.wood);
        }
        for (let y = yb; y <= yt + 0.01; y += (yt - yb) / 4) {
          if (axis === 'x') boxUp(b, a0, a1, at + off - 0.01, at + off + 0.01, y - 0.015, y + 0.015, C.wood);
          else boxUp(b, at + off - 0.01, at + off + 0.01, a0, a1, y - 0.015, y + 0.015, C.wood);
        }
      });
    }
  }

  /* ======================================================================
   * 9. 장면 만들기
   * ==================================================================== */

  const WORLD = new Batch();
  const ROOFS = []; // { batch, x0, x1, z0, z1, alpha }
  const steamSources = [];
  const tags = []; // 방 이름표 { text, pos, kind }

  const FLOOR = 0.6; // 건물 마루 높이
  const WALL_TOP = 3.4;

  function buildWorld() {
    const b = WORLD;

    /* ---- 땅 ---- */
    box(b, 0, -0.1, 0, 220, 0.2, 220, C.grass);
    // 풀밭 무늬
    for (let i = 0; i < 160; i++) {
      const x = rr(-60, 60), z = rr(-60, 60);
      if (Math.abs(x) < 13 && z > -13 && z < 11) continue;
      box(b, x, 0.005, z, rr(1, 4), 0.01, rr(1, 4), rand() < 0.5 ? C.grass2 : shade(C.grass, 1.06), 0, rr(0, 3));
    }
    // 담장 안 마사토 마당
    boxUp(b, -12, 12, -12, 10, 0, 0.03, C.sand);
    // 먼 산
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2 + rr(-0.1, 0.1), r = rr(75, 95);
      ball(b, Math.cos(a) * r, -4, Math.sin(a) * r, rr(40, 60), rr(18, 30), rr(30, 45), rand() < 0.5 ? C.hill : C.hill2);
    }

    /* ---- 담장과 대문 ---- */
    function fence(axis, at, a0, a1) {
      const h0 = 0.95, h1 = 1.75;
      if (axis === 'x') {
        boxUp(b, a0, a1, at - 0.25, at + 0.25, 0, h0, C.stone, 0.05);
        // 돌 줄눈 느낌
        for (let s = a0; s < a1 - 0.1; s += 0.55) {
          boxUp(b, s, Math.min(a1, s + 0.5), at - 0.27, at + 0.27, rr(0.1, 0.3), rr(0.5, 0.8), C.stoneDark, 0.1);
        }
        boxUp(b, a0, a1, at - 0.22, at + 0.22, h0, h1, C.plaster);
        addRoof(b, { axis: 'x', cx: (a0 + a1) / 2, cz: at, W: a1 - a0 + 0.2, D: 0.95, H: 0.28, base: h1, thick: 0.1 });
        addBlock(a0, a1, at - 0.3, at + 0.3);
      } else {
        boxUp(b, at - 0.25, at + 0.25, a0, a1, 0, h0, C.stone, 0.05);
        for (let s = a0; s < a1 - 0.1; s += 0.55) {
          boxUp(b, at - 0.27, at + 0.27, s, Math.min(a1, s + 0.5), rr(0.1, 0.3), rr(0.5, 0.8), C.stoneDark, 0.1);
        }
        boxUp(b, at - 0.22, at + 0.22, a0, a1, h0, h1, C.plaster);
        addRoof(b, { axis: 'z', cx: at, cz: (a0 + a1) / 2, W: a1 - a0 + 0.2, D: 0.95, H: 0.28, base: h1, thick: 0.1 });
        addBlock(at - 0.3, at + 0.3, a0, a1);
      }
    }
    fence('x', -12, -12, 12);
    fence('z', -12, -12, 10);
    fence('z', 12, -12, 10);
    fence('x', 10, -12, -1.6);
    fence('x', 10, 1.6, 12);
    // 대문
    [-1.5, 1.5].forEach(function (x) {
      cyl(b, x, 1.4, 10, 0.16, 2.8, C.wood);
      addBlock(x - 0.2, x + 0.2, 9.8, 10.2);
    });
    boxUp(b, -1.6, 1.6, 9.85, 10.15, 2.55, 2.75, C.wood);
    boxUp(b, -1.5, 1.5, 9.9, 10.1, 0, 0.12, C.stoneDark);
    addRoof(b, { axis: 'x', cx: 0, cz: 10, W: 4.4, D: 2.2, H: 0.75, base: 2.8, lift: 0.18, thick: 0.12 });
    // 열린 대문짝
    box(b, -1.85, 1.35, 10.55, 0.08, 2.3, 0.75, C.woodDark, 0, 0.0);
    box(b, 1.85, 1.35, 10.55, 0.08, 2.3, 0.75, C.woodDark, 0, 0.0);

    /* ---- 디딤돌 길 ---- */
    for (let z = 9.2, i = 0; z > -3.5; z -= 0.95, i++) {
      cyl(b, (i % 2 ? 0.15 : -0.15), 0.05, z, rr(0.3, 0.36), 0.06, C.stone, 0.08);
    }

    /* ---- 안채 (북쪽) ---- */
    const NX0 = -10.6, NX1 = 10.6, NZ0 = -10.6, NZ1 = -4.9;
    boxUp(b, -11, 11, -11, -4.5, 0, 0.5, C.stone, 0.03);
    // 기단 돌 줄
    for (let x = -11; x < 11; x += 0.9) boxUp(b, x, x + 0.86, -4.53, -4.47, 0.08, 0.42, C.stoneDark, 0.1);
    addFloor(-11, 11, -11, -4.5, 0.5);
    addFloor(NX0, NX1, NZ0, NZ1, FLOOR);
    // 마루와 장판
    boxUp(b, NX0, NX1, NZ0, NZ1, 0.5, FLOOR, C.maru);
    for (let x = NX0; x < NX1; x += 0.42) {
      boxUp(b, x + 0.01, x + 0.41, -6.0, NZ1, FLOOR, FLOOR + 0.012, shade(C.maru, rr(0.94, 1.06)));
    }
    boxUp(b, -10.5, -4, -10.5, -6, FLOOR, FLOOR + 0.015, C.jangpan);
    boxUp(b, 3, 10.5, -10.5, -6, FLOOR, FLOOR + 0.015, C.jangpan);
    for (let z = -10.5; z < -6; z += 0.42) {
      boxUp(b, -4, 3, z + 0.01, z + 0.41, FLOOR, FLOOR + 0.012, shade(C.maru, rr(0.94, 1.06)));
    }
    // 벽
    wallX(b, -10.5, -10.5, 10.5, FLOOR, WALL_TOP);
    wallZ(b, -10.5, -10.5, -6, FLOOR, WALL_TOP);
    wallZ(b, 10.5, -10.5, -6, FLOOR, WALL_TOP);
    wallZ(b, -4, -10.5, -6, FLOOR, WALL_TOP, { th: 0.14 });
    wallZ(b, 3, -10.5, -6, FLOOR, WALL_TOP, { th: 0.14 });
    wallX(b, -6, -10.5, -4, FLOOR, WALL_TOP, { lattice: true, gaps: [[-6.4, -5.0]] });
    wallX(b, -6, 3, 10.5, FLOOR, WALL_TOP, { lattice: true, gaps: [[5.6, 7.0]] });
    // 툇마루 기둥과 도리
    for (let x = -10.5; x <= 10.51; x += 2.1) {
      cyl(b, x, (FLOOR + WALL_TOP) / 2, -5.05, 0.13, WALL_TOP - FLOOR, C.wood);
      cyl(b, x, 0.25, -5.05, 0.2, 0.5, C.stoneDark);
      addBlock(x - 0.14, x + 0.14, -5.19, -4.91);
    }
    // 도리와 처마 밑 판은 지붕과 함께 흐려지게 지붕 묶음에 넣어요
    const northRoof = ROOF('north', -12, 12, -12, -3.8);
    boxUp(northRoof, -10.7, 10.7, -5.17, -4.93, WALL_TOP - 0.2, WALL_TOP, C.wood);
    boxUp(northRoof, -10.7, 10.7, -6.1, -4.93, WALL_TOP - 0.05, WALL_TOP + 0.04, C.woodDark);
    // 댓돌(계단)
    [[-1.3, 1.3], [-7.0, -5.4], [5.4, 7.2]].forEach(function (s) {
      boxUp(b, s[0], s[1], -4.5, -3.85, 0, 0.28, C.stone, 0.05);
      addFloor(s[0], s[1], -4.5, -3.85, 0.28);
    });
    // 처마 밑 약초 다발
    [-9.2, -8.4, 8.5, 9.3].forEach(function (x) {
      boxUp(b, x - 0.01, x + 0.01, -5.0, -4.98, 2.6, WALL_TOP - 0.2, C.woodDark);
      ball(b, x, 2.45, -4.99, 0.24, 0.42, 0.24, [0.55, 0.52, 0.32], 0.1);
    });
    // 처마 끝 풍경
    [-11.55, 11.55].forEach(function (x) {
      boxUp(b, x - 0.01, x + 0.01, -3.96, -3.94, 2.95, 3.55, C.woodDark);
      cyl(b, x, 2.88, -3.95, 0.085, 0.16, C.bronze);
      ball(b, x, 2.97, -3.95, 0.17, 0.08, 0.17, C.bronze);
      box(b, x, 2.62, -3.95, 0.03, 0.2, 0.12, C.bronze);
    });
    addRoof(northRoof, { axis: 'x', cx: 0, cz: -7.85, W: 24.2, D: 8.4, H: 2.4, base: WALL_TOP + 0.05, lift: 0.45 });

    /* ---- 진료실 ---- */
    tags.push({ text: '진료실', pos: [-7.2, 2.7, -8.2], kind: 'room' });
    // 책상
    boxUp(b, -8.3, -6.7, -9.55, -8.85, FLOOR + 0.72, FLOOR + 0.78, C.woodDark);
    boxUp(b, -8.25, -8.1, -9.5, -8.9, FLOOR, FLOOR + 0.72, C.woodDark);
    boxUp(b, -6.9, -6.75, -9.5, -8.9, FLOOR, FLOOR + 0.72, C.woodDark);
    boxUp(b, -8.1, -6.9, -9.45, -9.4, FLOOR + 0.3, FLOOR + 0.72, C.woodDark);
    addBlock(-8.3, -6.7, -9.55, -8.85);
    // 책상 위: 맥 베개, 노트, 찻잔
    box(b, -7.5, FLOOR + 0.83, -9.05, 0.28, 0.09, 0.14, C.sage);
    box(b, -7.95, FLOOR + 0.8, -9.25, 0.32, 0.02, 0.24, C.white);
    cyl(b, -6.95, FLOOR + 0.83, -9.2, 0.05, 0.09, C.white);
    // 의자 둘
    function chair(x, z, rot) {
      const m = M.chain(M.T(x, FLOOR, z), M.RY(rot));
      const part = (cx, cy, cz, sx, sy, sz, color) => b.add(GEO.cube, M.chain(m, M.T(cx, cy, cz), M.S(sx, sy, sz)), color);
      part(0, 0.45, 0, 0.48, 0.06, 0.46, C.wood);
      part(0, 0.8, -0.21, 0.48, 0.5, 0.05, C.wood);
      [[-0.2, -0.19], [0.2, -0.19], [-0.2, 0.19], [0.2, 0.19]].forEach(function (p) {
        part(p[0], 0.22, p[1], 0.05, 0.45, 0.05, C.woodDark);
      });
    }
    chair(-7.5, -9.95, 0);
    chair(-7.5, -8.35, Math.PI);
    // 책장
    boxUp(b, -10.35, -10.0, -10.3, -8.2, FLOOR, FLOOR + 2.1, C.woodDark);
    for (let y = FLOOR + 0.1; y < FLOOR + 2.0; y += 0.5) {
      boxUp(b, -10.36, -10.0, -10.3, -8.2, y, y + 0.04, C.wood);
      for (let z = -10.25; z < -8.3; z += 0.13) {
        const hgt = rr(0.28, 0.4);
        boxUp(b, -10.3, -10.06, z, z + 0.1, y + 0.04, y + 0.04 + hgt, C.book[Math.floor(rand() * 5)]);
      }
    }
    addBlock(-10.4, -9.95, -10.35, -8.15);
    // 병풍
    for (let i = 0; i < 6; i++) {
      box(b, -9.4 + i * 0.42, FLOOR + 0.8, -10.3 + (i % 2) * 0.08, 0.4, 1.6, 0.04, i % 2 ? C.hanji : shade(C.hanji, 0.96));
      boxUp(b, -9.6 + i * 0.42, -9.2 + i * 0.42, -10.32 + (i % 2) * 0.08, -10.28 + (i % 2) * 0.08, FLOOR + 1.58, FLOOR + 1.62, C.woodDark);
    }
    // 화분
    pot(b, -4.5, FLOOR, -10.0, 0.9);

    /* ---- 대청: 접수 · 대기 ---- */
    tags.push({ text: '접수 · 대기', pos: [-0.5, 2.7, -8.6], kind: 'room' });
    boxUp(b, -1.5, 1.5, -9.35, -8.85, FLOOR, FLOOR + 1.05, C.wood);
    boxUp(b, -1.6, 1.6, -9.45, -8.75, FLOOR + 1.05, FLOOR + 1.12, C.woodLight);
    for (let x = -1.35; x < 1.4; x += 0.45) boxUp(b, x, x + 0.03, -8.84, -8.82, FLOOR + 0.1, FLOOR + 0.98, C.woodDark);
    addBlock(-1.6, 1.6, -9.45, -8.75);
    box(b, 0.7, FLOOR + 1.3, -9.2, 0.45, 0.32, 0.04, C.dark);
    box(b, 0.7, FLOOR + 1.14, -9.15, 0.12, 0.06, 0.12, C.dark);
    cyl(b, -1.1, FLOOR + 1.2, -9.1, 0.08, 0.14, C.clay);
    ball(b, -1.1, FLOOR + 1.38, -9.1, 0.26, 0.24, 0.26, C.leaf2);
    // 뒷벽 약장
    boxUp(b, -3.6, -2.0, -10.45, -10.05, FLOOR, FLOOR + 1.9, C.woodDark);
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 4; c++) {
        boxUp(b, -3.55 + c * 0.39, -3.2 + c * 0.39, -10.05, -10.02, FLOOR + 0.1 + r * 0.36, FLOOR + 0.42 + r * 0.36, C.wood);
        cyl(b, -3.375 + c * 0.39, FLOOR + 0.26 + r * 0.36, -10.0, 0.025, 0.03, [0.82, 0.68, 0.35]);
      }
    }
    addBlock(-3.65, -1.95, -10.5, -10.0);
    // 대기 의자
    function bench(x0, x1, z) {
      boxUp(b, x0, x1, z - 0.22, z + 0.22, FLOOR + 0.4, FLOOR + 0.47, C.woodLight);
      [x0 + 0.1, x1 - 0.1].forEach(function (x) {
        boxUp(b, x - 0.04, x + 0.04, z - 0.18, z + 0.18, FLOOR, FLOOR + 0.4, C.woodDark);
      });
      addBlock(x0, x1, z - 0.22, z + 0.22);
    }
    bench(-3.6, -1.9, -7.2);
    bench(1.1, 2.7, -7.2);
    pot(b, 2.6, FLOOR, -10.1, 1.1);

    /* ---- 치료실 ---- */
    tags.push({ text: '치료실', pos: [6.8, 2.7, -8.0], kind: 'room' });
    [4.6, 6.9, 9.2].forEach(function (x) {
      boxUp(b, x - 0.45, x + 0.45, -10.35, -8.35, FLOOR, FLOOR + 0.55, C.wood);
      boxUp(b, x - 0.42, x + 0.42, -10.3, -8.4, FLOOR + 0.55, FLOOR + 0.68, C.white);
      boxUp(b, x - 0.3, x + 0.3, -10.28, -9.95, FLOOR + 0.68, FLOOR + 0.76, C.linen);
      addBlock(x - 0.45, x + 0.45, -10.35, -8.35);
    });
    [5.75, 8.05].forEach(function (x) {
      boxUp(b, x - 0.03, x + 0.03, -10.4, -8.5, FLOOR, FLOOR + 1.8, C.linen);
      boxUp(b, x - 0.04, x + 0.04, -10.4, -8.45, FLOOR + 1.8, FLOOR + 1.85, C.steel);
      addBlock(x - 0.05, x + 0.05, -10.4, -8.5);
    });
    // 바퀴 달린 작은 수레
    boxUp(b, 4.0, 4.5, -7.6, -7.2, FLOOR + 0.75, FLOOR + 0.8, C.steel);
    boxUp(b, 4.0, 4.5, -7.6, -7.2, FLOOR + 0.35, FLOOR + 0.38, C.steel);
    [[4.03, -7.57], [4.47, -7.57], [4.03, -7.23], [4.47, -7.23]].forEach(function (p) {
      boxUp(b, p[0] - 0.015, p[0] + 0.015, p[1] - 0.015, p[1] + 0.015, FLOOR, FLOOR + 0.75, C.steel);
    });
    box(b, 4.25, FLOOR + 0.83, -7.4, 0.24, 0.05, 0.16, C.white);
    addBlock(3.95, 4.55, -7.65, -7.15);
    pot(b, 10.0, FLOOR, -6.5, 1.0);

    /* ---- 서쪽 채: 탕전실 ---- */
    boxUp(b, -11, -6, -4.5, 5.2, 0, 0.5, C.stone, 0.03);
    for (let z = -4.5; z < 5.2; z += 0.9) boxUp(b, -6.03, -5.97, z, z + 0.86, 0.08, 0.42, C.stoneDark, 0.1);
    addFloor(-11, -6, -4.5, 5.2, 0.5);
    addFloor(-10.6, -6.4, -4.5, 4.8, FLOOR);
    boxUp(b, -10.6, -6.4, -4.5, 4.8, 0.5, FLOOR, C.maru);
    boxUp(b, -10.5, -7.5, -4.4, 4.5, FLOOR, FLOOR + 0.015, C.earthFloor);
    for (let z = -4.5; z < 4.8; z += 0.42) {
      boxUp(b, -7.5, -6.4, z + 0.01, z + 0.41, FLOOR, FLOOR + 0.012, shade(C.maru, rr(0.94, 1.06)));
    }
    wallZ(b, -10.5, -4.4, 4.5, FLOOR, WALL_TOP);
    wallX(b, -4.4, -10.5, -7.5, FLOOR, WALL_TOP);
    wallX(b, 4.5, -10.5, -7.5, FLOOR, WALL_TOP);
    wallZ(b, -7.5, -4.4, 4.5, FLOOR, WALL_TOP, { lattice: true, gaps: [[0.0, 1.4]] });
    for (let z = -4.4; z <= 4.81; z += 1.84) {
      cyl(b, -6.45, (FLOOR + WALL_TOP) / 2, z, 0.13, WALL_TOP - FLOOR, C.wood);
      addBlock(-6.59, -6.31, z - 0.14, z + 0.14);
    }
    boxUp(b, -6.57, -6.33, -4.5, 4.9, WALL_TOP - 0.2, WALL_TOP, C.wood);
    boxUp(b, -6.0, -5.3, -0.2, 1.6, 0, 0.28, C.stone, 0.05);
    addFloor(-6.0, -5.3, -0.2, 1.6, 0.28);
    addRoof(ROOF('west', -12, -5.4, -4.5, 6.0), { axis: 'z', cx: -8.5, cz: 0.2, W: 10.6, D: 6.6, H: 2.0, base: WALL_TOP + 0.05, lift: 0.35 });
    tags.push({ text: '탕전실', pos: [-9.0, 2.7, 0.4], kind: 'room' });
    // 화덕과 약탕기
    [-3.0, -1.4, 2.6].forEach(function (z, i) {
      boxUp(b, -10.4, -9.5, z - 0.45, z + 0.45, FLOOR, FLOOR + 0.65, C.brick, 0.06);
      boxUp(b, -9.52, -9.48, z - 0.18, z + 0.18, FLOOR + 0.1, FLOOR + 0.35, [0.95, 0.5, 0.18]);
      addBlock(-10.45, -9.45, z - 0.5, z + 0.5);
      if (i < 2) {
        ball(b, -9.95, FLOOR + 0.92, z, 0.6, 0.55, 0.6, C.clay);
        cyl(b, -9.95, FLOOR + 1.2, z, 0.16, 0.08, shade(C.clay, 0.85));
        steamSources.push([-9.95, FLOOR + 1.28, z]);
      } else {
        cyl(b, -9.95, FLOOR + 1.1, z, 0.33, 0.9, C.steel);
        cyl(b, -9.95, FLOOR + 1.6, z, 0.2, 0.1, shade(C.steel, 0.9));
        steamSources.push([-9.95, FLOOR + 1.7, z]);
      }
    });
    // 작업대와 약재 자루, 선반
    boxUp(b, -9.0, -8.0, -3.6, -2.2, FLOOR + 0.8, FLOOR + 0.86, C.woodLight);
    [[-8.95, -3.55], [-8.05, -3.55], [-8.95, -2.25], [-8.05, -2.25]].forEach(function (p) {
      boxUp(b, p[0] - 0.03, p[0] + 0.03, p[1] - 0.03, p[1] + 0.03, FLOOR, FLOOR + 0.8, C.woodDark);
    });
    addBlock(-9.05, -7.95, -3.65, -2.15);
    cyl(b, -8.6, FLOOR + 0.92, -3.1, 0.14, 0.04, C.steel);
    for (let i = 0; i < 5; i++) {
      ball(b, -8.7 + (i % 3) * 0.3, FLOOR + 0.97, -2.6 + Math.floor(i / 3) * 0.25, 0.2, 0.18, 0.2, [[0.62, 0.45, 0.25], [0.7, 0.6, 0.3], [0.45, 0.3, 0.2]][i % 3]);
    }
    boxUp(b, -10.4, -7.8, 3.95, 4.4, FLOOR, FLOOR + 1.9, C.woodDark);
    for (let y = FLOOR + 0.15; y < FLOOR + 1.85; y += 0.45) {
      boxUp(b, -10.4, -7.8, 3.9, 4.4, y, y + 0.04, C.wood);
      for (let x = -10.3; x < -7.9; x += 0.32) {
        boxUp(b, x, x + 0.26, 4.0, 4.3, y + 0.04, y + 0.3, [[0.85, 0.78, 0.62], [0.72, 0.55, 0.38], [0.9, 0.88, 0.8]][Math.floor(rand() * 3)]);
      }
    }
    addBlock(-10.45, -7.75, 3.85, 4.45);
    for (let i = 0; i < 4; i++) {
      ball(b, -10.1 + i * 0.5, FLOOR + 0.3, 3.4, 0.45, 0.6, 0.42, [0.83, 0.76, 0.6], 0.08);
    }
    addBlock(-10.4, -8.3, 3.15, 3.65);

    /* ---- 마당 동쪽: 감나무 · 평상 · 장독대 · 석등 ---- */
    tree(b, 8.6, -1.6);
    addBlock(8.35, 8.85, -1.85, -1.35);
    // 평상
    boxUp(b, 6.0, 8.0, 1.4, 2.8, 0.38, 0.46, C.woodLight);
    for (let x = 6.05; x < 8.0; x += 0.2) boxUp(b, x, x + 0.16, 1.4, 2.8, 0.46, 0.47, shade(C.woodLight, rr(0.92, 1.05)));
    [[6.1, 1.5], [7.9, 1.5], [6.1, 2.7], [7.9, 2.7]].forEach(function (p) {
      boxUp(b, p[0] - 0.06, p[0] + 0.06, p[1] - 0.06, p[1] + 0.06, 0, 0.38, C.woodDark);
    });
    addFloor(6.0, 8.0, 1.4, 2.8, 0.47);
    box(b, 7.4, 0.5, 2.2, 0.6, 0.06, 0.4, C.woodDark);
    cyl(b, 7.25, 0.57, 2.2, 0.05, 0.07, C.white);
    cyl(b, 7.5, 0.57, 2.25, 0.05, 0.07, C.white);
    box(b, 6.5, 0.5, 2.42, 0.55, 0.06, 0.5, [0.72, 0.36, 0.3]);
    // 장독대
    boxUp(b, 7.4, 11.4, 4.2, 7.8, 0, 0.32, C.stone, 0.06);
    for (let x = 7.4; x < 11.4; x += 0.6) boxUp(b, x, x + 0.56, 4.17, 4.23, 0.05, 0.28, C.stoneDark, 0.1);
    addFloor(7.4, 11.4, 4.2, 7.8, 0.32);
    [[8.2, 5.0, 0.9], [9.2, 5.0, 1.0], [10.3, 5.1, 0.8], [8.5, 6.1, 1.15], [9.7, 6.2, 1.05], [10.7, 6.3, 0.7], [8.3, 7.1, 0.75], [9.3, 7.1, 0.85], [10.4, 7.2, 1.0]].forEach(function (j) {
      const s = j[2];
      ball(b, j[0], 0.32 + 0.38 * s, j[1], 0.72 * s, 0.8 * s, 0.72 * s, C.jar, 0.12);
      cyl(b, j[0], 0.32 + 0.76 * s, j[1], 0.26 * s, 0.06, shade(C.jar, 1.2));
      ball(b, j[0], 0.36 + 0.78 * s, j[1], 0.36 * s, 0.1 * s, 0.36 * s, shade(C.jar, 1.15));
      addBlock(j[0] - 0.36 * s, j[0] + 0.36 * s, j[1] - 0.36 * s, j[1] + 0.36 * s);
    });
    // 석등
    stoneLantern(b, 4.6, 2.8);
    // 남쪽 화단
    boxUp(b, -11.4, -3.0, 8.6, 9.6, 0, 0.18, [0.48, 0.36, 0.26]);
    boxUp(b, 3.0, 11.4, 8.6, 9.6, 0, 0.18, [0.48, 0.36, 0.26]);
    addBlock(-11.4, -3.0, 8.6, 9.6);
    addBlock(3.0, 11.4, 8.6, 9.6);
    for (let i = 0; i < 70; i++) {
      const left = i % 2 === 0;
      const x = left ? rr(-11.2, -3.2) : rr(3.2, 11.2), z = rr(8.75, 9.45);
      ball(b, x, 0.32, z, 0.2, 0.26, 0.2, C.leaf2, 0.15);
      ball(b, x, 0.47, z, 0.12, 0.1, 0.12, [C.flowerPink, C.flowerYellow, C.flowerPurple][Math.floor(rand() * 3)]);
    }
    // 소나무 (담장 밖 서남쪽, 담장 안 서쪽 마당)
    pine(b, -9.2, 7.0, 1.0);
    addBlock(-9.45, -8.95, 6.75, 7.25);
    pine(b, -15.5, 5.0, 1.3);
    pine(b, 16.0, -6.0, 1.4);
    pine(b, -4.0, -15.5, 1.2);
    // 마당 잔디 조금
    for (let i = 0; i < 26; i++) {
      const x = rr(-5.5, 5.5), z = rr(2.5, 8);
      if (Math.abs(x) < 0.8) continue;
      b.add(GEO.cyl, M.chain(M.T(x, 0.04, z), M.S(rr(0.25, 0.5), 0.02, rr(0.25, 0.5))), rand() < 0.5 ? C.grass2 : C.grass, 0.1);
      ball(b, x, 0.07, z, rr(0.18, 0.32), 0.1, rr(0.18, 0.32), C.leaf2, 0.15);
    }
  }

  function ROOF(name, x0, x1, z0, z1) {
    const r = { name, batch: new Batch(), x0, x1, z0, z1, alpha: 1 };
    ROOFS.push(r);
    return r.batch;
  }

  function pot(b, x, y, z, s) {
    cyl(b, x, y + 0.2 * s, z, 0.18 * s, 0.4 * s, C.clay);
    for (let i = 0; i < 5; i++) {
      ball(b, x + rr(-0.15, 0.15) * s, y + (0.55 + rr(0, 0.35)) * s, z + rr(-0.15, 0.15) * s, 0.35 * s, 0.4 * s, 0.35 * s, rand() < 0.5 ? C.leaf : C.leaf2);
    }
    addBlock(x - 0.2 * s, x + 0.2 * s, z - 0.2 * s, z + 0.2 * s);
  }

  function tree(b, x, z) {
    b.add(GEO.cyl, M.chain(M.T(x, 1.2, z), M.RZ(0.08), M.S(0.42, 2.4, 0.42)), C.bark);
    const limbs = [[0.7, 0.4, -0.5], [-0.6, 0.6, 0.6], [0.2, 0.5, 0.8], [-0.3, 0.7, -0.7]];
    limbs.forEach(function (l) {
      const len = 1.5;
      const ang = Math.atan2(Math.hypot(l[0], l[2]), l[1]);
      const yaw = Math.atan2(l[0], l[2]);
      b.add(GEO.cyl, M.chain(M.T(x + 0.1, 2.3, z), M.RY(yaw), M.RX(ang), M.T(0, len / 2, 0), M.S(0.18, len, 0.18)), C.bark);
    });
    const canopy = [];
    for (let i = 0; i < 9; i++) {
      const a = rr(0, Math.PI * 2), r = rr(0.2, 1.6);
      const cx = x + Math.cos(a) * r, cz = z + Math.sin(a) * r, cy = rr(3.1, 4.3);
      const s = rr(1.4, 2.1);
      ball(b, cx, cy, cz, s, s * 0.8, s, rand() < 0.5 ? C.leaf : C.leaf2, 0.08);
      canopy.push([cx, cy, cz, s]);
    }
    for (let i = 0; i < 26; i++) {
      const c = canopy[i % canopy.length];
      const a = rr(0, Math.PI * 2), e = rr(-0.6, 0.5);
      const r = c[3] * 0.5;
      ball(b, c[0] + Math.cos(a) * Math.cos(e) * r, c[1] + Math.sin(e) * r * 0.8, c[2] + Math.sin(a) * Math.cos(e) * r, 0.17, 0.16, 0.17, C.persimmon);
    }
  }

  function pine(b, x, z, s) {
    b.add(GEO.cyl, M.chain(M.T(x, 1.0 * s, z), M.RZ(0.12), M.S(0.36 * s, 2.0 * s, 0.36 * s)), C.bark);
    b.add(GEO.cyl, M.chain(M.T(x - 0.2 * s, 2.6 * s, z), M.RZ(-0.25), M.S(0.28 * s, 1.6 * s, 0.28 * s)), C.bark);
    [[0, 3.2, 0, 2.6], [0.8, 2.7, 0.3, 1.8], [-0.9, 3.6, -0.2, 2.0], [0.2, 4.1, 0.1, 1.6]].forEach(function (p) {
      ball(b, x + p[0] * s, p[1] * s, z + p[2] * s, p[3] * s, 0.7 * s, p[3] * 0.85 * s, C.pine, 0.1);
    });
  }

  function stoneLantern(b, x, z) {
    boxUp(b, x - 0.35, x + 0.35, z - 0.35, z + 0.35, 0, 0.2, C.stone);
    cyl(b, x, 0.6, z, 0.12, 0.8, C.stone);
    boxUp(b, x - 0.3, x + 0.3, z - 0.3, z + 0.3, 1.0, 1.1, C.stone);
    boxUp(b, x - 0.22, x + 0.22, z - 0.22, z + 0.22, 1.1, 1.45, shade(C.stone, 0.9));
    boxUp(b, x - 0.12, x + 0.12, z - 0.23, z + 0.23, 1.18, 1.38, [0.98, 0.9, 0.6]);
    b.add(GEO.cyl, M.chain(M.T(x, 1.55, z), M.S(0.8, 0.2, 0.8)), C.stone);
    ball(b, x, 1.72, z, 0.2, 0.22, 0.2, C.stone);
    addBlock(x - 0.36, x + 0.36, z - 0.36, z + 0.36);
  }

  /* ======================================================================
   * 10. 사람 (플레이어 · NPC · 환자)
   * ==================================================================== */

  const SKIN = [0.96, 0.8, 0.67];

  function Person(look) {
    this.look = look;
    this.x = 0; this.z = 0; this.y = 0;
    this.yaw = 0;
    this.walk = 0;     // 걷는 정도 0~1
    this.phase = 0;    // 걸음 주기
    this.sit = 0;      // 앉은 정도 0~1
    this.work = 0;     // 손 움직임 정도 0~1
    this.lie = false;
    this.lieY = 0;
  }

  // 한 사람을 이루는 부분 목록을 돌려줘요 [geo, matrix, color]
  Person.prototype.parts = function (time) {
    const L = this.look, out = [];
    let root;
    if (this.lie) {
      root = M.chain(M.T(this.x, this.lieY, this.z), M.RY(this.yaw), M.RX(-Math.PI / 2));
    } else {
      root = M.chain(M.T(this.x, this.y - this.sit * 0.24, this.z), M.RY(this.yaw));
    }
    const sw = Math.sin(this.phase) * 0.7 * this.walk;
    const hip = M.chain(root, M.T(0, 0.74, 0));
    const breath = 1 + Math.sin(time * 1.6) * 0.012;

    [-1, 1].forEach(function (s) {
      const thighA = -this.sit * Math.PI / 2 + s * sw;
      const kneeA = this.sit * Math.PI / 2 + Math.max(0, -s * Math.sin(this.phase)) * 0.6 * this.walk;
      const thigh = M.chain(hip, M.T(s * 0.1, 0, 0), M.RX(thighA));
      out.push([GEO.cube, M.chain(thigh, M.T(0, -0.19, 0), M.S(0.15, 0.38, 0.16)), L.pants]);
      const knee = M.chain(thigh, M.T(0, -0.37, 0), M.RX(kneeA));
      out.push([GEO.cube, M.chain(knee, M.T(0, -0.18, 0), M.S(0.13, 0.36, 0.14)), L.pants]);
      out.push([GEO.cube, M.chain(knee, M.T(0, -0.36, 0.04), M.S(0.14, 0.07, 0.24)), L.shoes || C.dark]);
    }, this);

    out.push([GEO.cube, M.chain(hip, M.T(0, 0.28, 0), M.S(0.42, 0.56 * breath, 0.25)), L.top]);
    if (L.coat) {
      out.push([GEO.cube, M.chain(hip, M.T(0, 0.02, 0), M.S(0.45, 0.32, 0.27)), L.top]);
      out.push([GEO.cube, M.chain(hip, M.T(0, 0.46, 0.13), M.S(0.12, 0.14, 0.02)), [0.3, 0.45, 0.55]]);
    }
    if (L.sash) out.push([GEO.cube, M.chain(hip, M.T(0, 0.05, 0), M.S(0.44, 0.07, 0.27)), L.sash]);

    const shoulder = M.chain(hip, M.T(0, 0.52, 0));
    [-1, 1].forEach(function (s) {
      let a = -s * sw * 0.8;
      if (this.sit > 0.5) a = -0.6;
      if (this.work > 0) a = lerp(a, -1.1 + Math.sin(time * 5 + s) * 0.18 * (s > 0 ? 1 : 0.3), this.work);
      if (this.lie) a = 0;
      const arm = M.chain(shoulder, M.T(s * 0.27, 0, 0), M.RX(a), M.RZ(s * 0.07));
      out.push([GEO.cube, M.chain(arm, M.T(0, -0.26, 0), M.S(0.11, 0.52, 0.12)), L.sleeve || L.top]);
      out.push([GEO.ball, M.chain(arm, M.T(0, -0.56, 0), M.S(0.11, 0.11, 0.11)), SKIN]);
    }, this);

    out.push([GEO.ball, M.chain(hip, M.T(0, 0.75, 0), M.S(0.32, 0.34, 0.32)), SKIN]);
    out.push([GEO.ball, M.chain(hip, M.T(0, 0.81, -0.03), M.S(0.34, 0.3, 0.34)), L.hair]);
    if (L.bun) out.push([GEO.ball, M.chain(hip, M.T(0, 0.82, -0.19), M.S(0.16, 0.16, 0.16)), L.hair]);
    if (L.cap) out.push([GEO.cube, M.chain(hip, M.T(0, 0.93, 0.0), M.S(0.3, 0.08, 0.3)), L.cap]);
    [-1, 1].forEach(function (s) {
      out.push([GEO.cube, M.chain(hip, M.T(s * 0.065, 0.76, 0.155), M.S(0.035, 0.05, 0.02)), C.dark]);
    });
    return out;
  };

  const LOOKS = {
    player: { top: [0.82, 0.66, 0.44], pants: [0.4, 0.36, 0.33], hair: [0.17, 0.13, 0.1], sash: [0.58, 0.42, 0.28], shoes: [0.88, 0.86, 0.8] },
    doctor: { top: C.white, pants: [0.28, 0.3, 0.35], hair: [0.14, 0.12, 0.11], coat: true },
    nurse: { top: [0.55, 0.76, 0.74], pants: [0.55, 0.76, 0.74], hair: [0.2, 0.14, 0.1], bun: true, shoes: C.white },
    patientA: { top: [0.64, 0.7, 0.8], pants: [0.64, 0.7, 0.8], hair: [0.3, 0.28, 0.27] },
    patientB: { top: [0.64, 0.7, 0.8], pants: [0.64, 0.7, 0.8], hair: [0.12, 0.1, 0.09] },
    visitor: { top: [0.78, 0.5, 0.45], pants: [0.3, 0.3, 0.36], hair: [0.25, 0.18, 0.12] },
  };

  /* ---- NPC 길 ---- */
  // [x, z, 멈춤(초), 바라볼 방향(라디안, 없으면 null), 할 일]
  const DOCTOR_PATH = [
    [-7.5, -9.95, 9, 0, 'sit'],
    [-6.2, -9.95, 0], [-6.2, -7.2, 0], [-5.7, -6.4, 0], [-5.7, -5.5, 0],
    [0.0, -5.5, 0], [6.3, -5.5, 0], [6.3, -6.5, 0], [6.1, -8.0, 0],
    [6.1, -9.3, 8, Math.PI / 2, 'work'],
    [6.1, -8.0, 0], [6.3, -6.5, 0], [6.3, -5.5, 0], [0.0, -5.5, 0],
    [-5.7, -5.5, 0], [-5.7, -6.4, 0], [-6.2, -7.2, 0], [-6.2, -9.95, 0],
  ];
  const NURSE_PATH = [
    [0.0, -9.95, 7, 0, 'stand'],
    [1.9, -9.95, 0], [1.9, -7.4, 0], [1.9, -5.5, 0], [0.6, -4.6, 0], [0.6, -3.5, 0],
    [-3.8, -1.5, 0], [-5.2, 0.7, 0], [-6.9, 0.7, 0], [-8.4, 0.7, 0],
    [-8.4, -1.2, 7, -Math.PI / 2, 'work'],
    [-8.4, 0.7, 0], [-6.9, 0.7, 0], [-5.2, 0.7, 0], [-1.2, -2.8, 0], [0.6, -3.5, 0], [0.6, -4.6, 0],
    [2.5, -5.5, 0], [6.5, -5.5, 0], [6.5, -6.5, 0], [8.4, -8.0, 0],
    [8.4, -9.3, 6, Math.PI / 2, 'work'],
    [8.4, -8.0, 0], [6.5, -6.5, 0], [6.5, -5.5, 0], [1.9, -5.5, 0], [1.9, -7.4, 0], [1.9, -9.95, 0],
  ];

  function Npc(look, path, name, speed) {
    Person.call(this, look);
    this.path = path;
    this.i = 0;
    this.wait = path[0][2];
    this.name = name;
    this.speed = speed;
    this.x = path[0][0];
    this.z = path[0][1];
    this.y = heightAt(this.x, this.z);
    this.action = path[0][4] || '';
    if (path[0][3] != null) this.yaw = path[0][3];
  }
  Npc.prototype = Object.create(Person.prototype);
  Npc.prototype.update = function (dt) {
    const p = this.path[this.i];
    const k = 1 - Math.exp(-dt * 6);
    if (this.wait > 0) {
      this.wait -= dt;
      this.walk = lerp(this.walk, 0, k);
      if (p[3] != null) this.yaw = angleLerp(this.yaw, p[3], k);
      this.sit = lerp(this.sit, this.action === 'sit' ? 1 : 0, k);
      this.work = lerp(this.work, this.action === 'work' ? 1 : 0, k);
      this.y = lerp(this.y, heightAt(this.x, this.z), k);
      return;
    }
    // 일어나고 나서 걸어요
    if (this.sit > 0.05 || this.work > 0.05) {
      this.sit = lerp(this.sit, 0, k);
      this.work = lerp(this.work, 0, k);
      return;
    }
    const next = this.path[(this.i + 1) % this.path.length];
    const dx = next[0] - this.x, dz = next[1] - this.z;
    const d = Math.hypot(dx, dz);
    const step = this.speed * dt;
    if (d <= step) {
      this.x = next[0]; this.z = next[1];
      this.i = (this.i + 1) % this.path.length;
      this.wait = next[2];
      this.action = next[4] || '';
    } else {
      this.x += (dx / d) * step;
      this.z += (dz / d) * step;
      this.yaw = angleLerp(this.yaw, Math.atan2(dx, dz), 1 - Math.exp(-dt * 10));
    }
    this.walk = lerp(this.walk, 1, k);
    this.phase += dt * this.speed * 5.2;
    this.y = lerp(this.y, heightAt(this.x, this.z), 1 - Math.exp(-dt * 14));
  };

  /* ======================================================================
   * 11. WebGL 준비
   * ==================================================================== */

  const stage = document.getElementById('stage');
  const canvas = document.getElementById('scene');
  const labelLayer = document.getElementById('labels');
  const gl = canvas.getContext('webgl', { antialias: true, alpha: false }) || canvas.getContext('experimental-webgl');

  if (!gl) {
    document.getElementById('nogl').hidden = false;
    document.getElementById('joy').hidden = true;
    document.getElementById('hint').hidden = true;
    return;
  }

  const VS_MAIN = [
    'attribute vec3 aPos;',
    'attribute vec3 aNor;',
    'attribute vec3 aCol;',
    'uniform mat4 uVP;',
    'uniform mat4 uModel;',
    'uniform mat4 uLightVP;',
    'varying vec3 vN;',
    'varying vec3 vW;',
    'varying vec3 vC;',
    'varying vec4 vL;',
    'void main() {',
    '  vec4 w = uModel * vec4(aPos, 1.0);',
    '  vW = w.xyz;',
    '  vN = (uModel * vec4(aNor, 0.0)).xyz;',
    '  vC = aCol;',
    '  vL = uLightVP * w;',
    '  gl_Position = uVP * w;',
    '}',
  ].join('\n');

  const FS_MAIN = [
    '#ifdef GL_FRAGMENT_PRECISION_HIGH',
    'precision highp float;',
    '#else',
    'precision mediump float;',
    '#endif',
    'varying vec3 vN;',
    'varying vec3 vW;',
    'varying vec3 vC;',
    'varying vec4 vL;',
    'uniform vec3 uTint;',
    'uniform float uAlpha;',
    'uniform vec3 uSunDir;',
    'uniform vec3 uSunCol;',
    'uniform vec3 uSky;',
    'uniform vec3 uGround;',
    'uniform vec3 uEye;',
    'uniform vec3 uFog;',
    'uniform sampler2D uShadow;',
    'uniform float uTexel;',
    'float unpackDepth(vec4 c) {',
    '  return dot(c, vec4(1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0));',
    '}',
    'float shadowAt(float ndl) {',
    '  vec3 p = vL.xyz / vL.w * 0.5 + 0.5;',
    '  if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0 || p.z > 1.0) return 1.0;',
    '  float bias = 0.0012 + 0.0025 * (1.0 - ndl);',
    '  float s = 0.0;',
    '  for (int i = -1; i <= 1; i++) {',
    '    for (int j = -1; j <= 1; j++) {',
    '      float d = unpackDepth(texture2D(uShadow, p.xy + vec2(float(i), float(j)) * uTexel));',
    '      s += (p.z - bias > d) ? 0.0 : 1.0;',
    '    }',
    '  }',
    '  return s / 9.0;',
    '}',
    'void main() {',
    '  vec3 n = normalize(vN);',
    '  vec3 base = vC * uTint;',
    '  float ndl = max(dot(n, uSunDir), 0.0);',
    '  float sh = ndl > 0.0 ? shadowAt(ndl) : 0.0;',
    '  vec3 hemi = mix(uGround, uSky, n.y * 0.5 + 0.5);',
    '  vec3 col = base * (hemi + uSunCol * ndl * sh);',
    '  float d = length(vW - uEye);',
    '  float f = clamp((d - 35.0) / 90.0, 0.0, 0.85);',
    '  col = mix(col, uFog, f);',
    '  gl_FragColor = vec4(col, uAlpha);',
    '}',
  ].join('\n');

  const VS_DEPTH = [
    'attribute vec3 aPos;',
    'uniform mat4 uLightVP;',
    'uniform mat4 uModel;',
    'varying float vD;',
    'void main() {',
    '  gl_Position = uLightVP * uModel * vec4(aPos, 1.0);',
    '  vD = gl_Position.z * 0.5 + 0.5;',
    '}',
  ].join('\n');

  const FS_DEPTH = [
    '#ifdef GL_FRAGMENT_PRECISION_HIGH',
    'precision highp float;',
    '#else',
    'precision mediump float;',
    '#endif',
    'varying float vD;',
    'void main() {',
    '  vec4 e = fract(vec4(1.0, 255.0, 65025.0, 16581375.0) * vD);',
    '  e -= e.yzww * vec4(1.0 / 255.0, 1.0 / 255.0, 1.0 / 255.0, 0.0);',
    '  gl_FragColor = e;',
    '}',
  ].join('\n');

  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  function program(vs, fs) {
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, 'aPos');
    gl.bindAttribLocation(p, 1, 'aNor');
    gl.bindAttribLocation(p, 2, 'aCol');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(p, i);
      u[info.name] = gl.getUniformLocation(p, info.name);
    }
    return { p, u };
  }

  const PM = program(VS_MAIN, FS_MAIN);
  const PD = program(VS_DEPTH, FS_DEPTH);

  function upload(chunk) {
    const mk = (arr, target, Type) => {
      const buf = gl.createBuffer();
      gl.bindBuffer(target, buf);
      gl.bufferData(target, new Type(arr), gl.STATIC_DRAW);
      return buf;
    };
    return {
      pos: mk(chunk.pos, gl.ARRAY_BUFFER, Float32Array),
      nor: mk(chunk.nor, gl.ARRAY_BUFFER, Float32Array),
      col: mk(chunk.col, gl.ARRAY_BUFFER, Float32Array),
      idx: mk(chunk.idx, gl.ELEMENT_ARRAY_BUFFER, Uint16Array),
      count: chunk.idx.length,
    };
  }
  function uploadBatch(batch) {
    return batch.chunks.filter((c) => c.idx.length).map(upload);
  }
  // 하나뿐인 도형은 흰색으로 올리고 uTint 로 색을 입혀요
  function uploadGeo(geo) {
    const col = [];
    for (let i = 0; i < geo.pos.length; i++) col.push(1);
    return upload({ pos: geo.pos, nor: geo.nor, col, idx: geo.idx });
  }

  /* ---- 그림자 지도 ---- */
  const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  const SHADOW = maxTex >= 4096 && !/Mobi|Android/i.test(navigator.userAgent) ? 4096 : 2048;
  const shadowTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, shadowTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, SHADOW, SHADOW, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const shadowFB = gl.createFramebuffer();
  const shadowRB = gl.createRenderbuffer();
  gl.bindRenderbuffer(gl.RENDERBUFFER, shadowRB);
  gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, SHADOW, SHADOW);
  gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFB);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, shadowTex, 0);
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, shadowRB);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);

  /* ---- 햇볕 ---- */
  const SUN = (function () {
    const v = [0.5, 0.78, 0.62];
    const l = Math.hypot(v[0], v[1], v[2]);
    return [v[0] / l, v[1] / l, v[2] / l];
  })();
  const LIGHT_CENTER = [0, 0, -1.5];
  const LIGHT_VP = M.mul(
    M.ortho(-21, 21, -21, 21, 1, 110),
    M.lookAt([LIGHT_CENTER[0] + SUN[0] * 50, LIGHT_CENTER[1] + SUN[1] * 50, LIGHT_CENTER[2] + SUN[2] * 50], LIGHT_CENTER, [0, 1, 0])
  );
  const SKY = [0.79, 0.87, 0.94];

  /* ======================================================================
   * 12. 장면 올리기
   * ==================================================================== */

  buildWorld();
  const worldMeshes = uploadBatch(WORLD);
  ROOFS.forEach(function (r) {
    r.meshes = uploadBatch(r.batch);
    r.batch = null;
  });
  const UNIT = { cube: uploadGeo(GEO.cube), ball: uploadGeo(GEO.ball), cyl: uploadGeo(GEO.cyl) };
  const unitOf = (geo) => (geo === GEO.cube ? UNIT.cube : geo === GEO.ball ? UNIT.ball : UNIT.cyl);

  // 사람들
  const player = new Person(LOOKS.player);
  const START = { x: 0, z: 2.4, yaw: Math.PI };
  function resetPlayer() {
    player.x = START.x; player.z = START.z; player.yaw = START.yaw;
    player.y = heightAt(player.x, player.z);
    cam.yaw = 0; cam.pitch = 0.6; cam.dist = 8;
  }

  const doctor = new Npc(LOOKS.doctor, DOCTOR_PATH, '원장', 1.15);
  const nurse = new Npc(LOOKS.nurse, NURSE_PATH, '간호조무사', 1.3);
  nurse.i = 0;

  const statics = [];
  function lying(look, x, z) {
    const p = new Person(look);
    p.lie = true; p.x = x; p.z = z; p.yaw = 0; p.lieY = FLOOR + 0.82;
    statics.push(p);
  }
  // 침상 위 환자 (머리가 베개 쪽 북쪽을 향해요)
  lying(LOOKS.patientA, 6.9, -8.45);
  lying(LOOKS.patientB, 9.2, -8.45);
  // 대기 의자에 앉은 손님
  (function () {
    const p = new Person(LOOKS.visitor);
    p.x = -2.75; p.z = -7.05; p.y = FLOOR + 0.2; p.sit = 1; p.yaw = 0;
    statics.push(p);
  })();
  // 덮은 이불 (환자 위)
  const blankets = [[6.9, -9.45], [9.2, -9.45]];

  /* ---- 앉는 자리 · 눕는 자리 ---- */
  // sit: top 은 앉는 면 높이, lie: top 은 눕는 면 높이. a 는 다가가 서는 곳이에요.
  const SPOTS = [
    { kind: 'sit', x: -7.5, z: -8.3, yaw: Math.PI, top: FLOOR + 0.48, a: [-7.5, -7.75] },   // 진료실 손님 의자
    { kind: 'sit', x: -3.3, z: -7.3, yaw: 0, top: FLOOR + 0.47, a: [-3.3, -6.6] },         // 대기 의자
    { kind: 'sit', x: 1.5, z: -7.3, yaw: 0, top: FLOOR + 0.47, a: [1.5, -6.6] },
    { kind: 'sit', x: 2.3, z: -7.3, yaw: 0, top: FLOOR + 0.47, a: [2.3, -6.6] },
    { kind: 'sit', x: 6.5, z: 2.55, yaw: 0, top: 0.47, a: [6.5, 3.3] },                     // 평상 끝
    { kind: 'sit', x: 7.5, z: 2.55, yaw: 0, top: 0.47, a: [7.5, 3.3] },
    { kind: 'lie', x: 4.6, z: -8.45, yaw: 0, top: FLOOR + 0.68, a: [4.95, -7.95] },          // 치료실 빈 침상
    { kind: 'lie', x: 6.15, z: 1.68, yaw: -Math.PI / 2, top: 0.47, a: [5.6, 1.7] },          // 평상
    { kind: 'lie', x: -3.3, z: -5.45, yaw: -Math.PI / 2, top: FLOOR, a: [-2.3, -5.6] },     // 툇마루
  ];
  SPOTS.forEach(function (sp) {
    sp.base = heightAt(sp.a[0], sp.a[1]);
    if (sp.kind === 'sit') {
      sp.tagPos = [sp.x, sp.top + 0.55, sp.z];
    } else {
      // 몸은 발끝에서 머리 쪽으로 1.7 정도 뻗어요
      const hx = -Math.sin(sp.yaw), hz = -Math.cos(sp.yaw);
      sp.tagPos = [sp.x + hx * 0.85, sp.top + 0.45, sp.z + hz * 0.85];
    }
  });

  /* ---- 길찾기 (0.25m 칸) ---- */
  const NAV = (function () {
    const X0 = -20, Z0 = -20, N = 160, S = 0.25, R = 0.27, STEP = 0.36;
    const ok = new Uint8Array(N * N), hgt = new Float32Array(N * N);
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const x = X0 + (i + 0.5) * S, z = Z0 + (j + 0.5) * S, c = j * N + i;
        hgt[c] = heightAt(x, z);
        ok[c] = blockedAt(x, z, R) ? 0 : 1;
      }
    }
    const cellOf = (x, z) => {
      const i = Math.floor((x - X0) / S), j = Math.floor((z - Z0) / S);
      return i < 0 || j < 0 || i >= N || j >= N ? -1 : j * N + i;
    };
    const cx = (c) => X0 + ((c % N) + 0.5) * S;
    const cz = (c) => Z0 + (Math.floor(c / N) + 0.5) * S;
    const can = (a, b) => ok[b] && hgt[b] - hgt[a] < STEP;
    function nearest(c, from) {
      if (c < 0) return -1;
      if (ok[c]) return c;
      const i0 = c % N, j0 = Math.floor(c / N);
      for (let r = 1; r < 8; r++) {
        let best = -1, bd = 1e9;
        for (let j = j0 - r; j <= j0 + r; j++) {
          for (let i = i0 - r; i <= i0 + r; i++) {
            if (i < 0 || j < 0 || i >= N || j >= N) continue;
            const k = j * N + i;
            if (!ok[k]) continue;
            const d = (i - i0) * (i - i0) + (j - j0) * (j - j0) + (from >= 0 ? Math.abs(hgt[k] - hgt[from]) * 4 : 0);
            if (d < bd) { bd = d; best = k; }
          }
        }
        if (best >= 0) return best;
      }
      return -1;
    }
    // 두 점 사이를 막힘 없이 곧게 갈 수 있는지
    function line(ax, az, bx, bz) {
      const d = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(d / 0.1));
      let prev = cellOf(ax, az);
      for (let k = 1; k <= n; k++) {
        const c = cellOf(ax + (bx - ax) * k / n, az + (bz - az) * k / n);
        if (c < 0) return false;
        if (c !== prev) {
          if (!can(prev, c)) return false;
          prev = c;
        }
      }
      return true;
    }
    function find(sx, sz, tx, tz) {
      const s0 = nearest(cellOf(sx, sz), -1);
      const g = nearest(cellOf(tx, tz), s0);
      if (s0 < 0 || g < 0) return null;
      const gs = new Float32Array(N * N).fill(Infinity);
      const from = new Int32Array(N * N).fill(-1);
      const closed = new Uint8Array(N * N);
      const heap = [], hf = [];
      const push = (c, f) => {
        heap.push(c); hf.push(f);
        let i = heap.length - 1;
        while (i > 0) {
          const p = (i - 1) >> 1;
          if (hf[p] <= hf[i]) break;
          [heap[p], heap[i]] = [heap[i], heap[p]]; [hf[p], hf[i]] = [hf[i], hf[p]];
          i = p;
        }
      };
      const pop = () => {
        const top = heap[0], lc = heap.pop(), lf = hf.pop();
        if (heap.length) {
          heap[0] = lc; hf[0] = lf;
          let i = 0;
          for (;;) {
            const l = i * 2 + 1, r = l + 1;
            let m = i;
            if (l < heap.length && hf[l] < hf[m]) m = l;
            if (r < heap.length && hf[r] < hf[m]) m = r;
            if (m === i) break;
            [heap[m], heap[i]] = [heap[i], heap[m]]; [hf[m], hf[i]] = [hf[i], hf[m]];
            i = m;
          }
        }
        return top;
      };
      const gx = g % N, gz = Math.floor(g / N);
      const hEst = (c) => {
        const dx = Math.abs((c % N) - gx), dz = Math.abs(Math.floor(c / N) - gz);
        return Math.max(dx, dz) + 0.414 * Math.min(dx, dz);
      };
      gs[s0] = 0;
      push(s0, hEst(s0));
      let found = false, guard = 0;
      while (heap.length && guard++ < 40000) {
        const c = pop();
        if (closed[c]) continue;
        if (c === g) { found = true; break; }
        closed[c] = 1;
        const i = c % N, j = Math.floor(c / N);
        for (let dj = -1; dj <= 1; dj++) {
          for (let di = -1; di <= 1; di++) {
            if (!di && !dj) continue;
            const ni = i + di, nj = j + dj;
            if (ni < 0 || nj < 0 || ni >= N || nj >= N) continue;
            const n = nj * N + ni;
            if (closed[n] || !can(c, n)) continue;
            if (di && dj && (!can(c, j * N + ni) || !can(c, nj * N + i))) continue;
            const ng = gs[c] + (di && dj ? 1.414 : 1);
            if (ng < gs[n]) {
              gs[n] = ng; from[n] = c;
              push(n, ng + hEst(n));
            }
          }
        }
      }
      if (!found) return null;
      const cells = [];
      for (let c = g; c >= 0; c = from[c]) cells.push(c);
      cells.reverse();
      const pts = cells.map((c) => [cx(c), cz(c)]);
      // 끝점은 누른 곳 그대로 (갈 수 있으면)
      if (g === cellOf(tx, tz)) pts[pts.length - 1] = [tx, tz];
      // 곧게 갈 수 있는 곳은 건너뛰어 길을 다듬어요
      const out = [];
      let cur = [sx, sz], k = 0;
      while (k < pts.length - 1) {
        let far = k + 1;
        for (let m = pts.length - 1; m > k + 1; m--) {
          if (line(cur[0], cur[1], pts[m][0], pts[m][1])) { far = m; break; }
        }
        out.push(pts[far]);
        cur = pts[far];
        k = far;
      }
      if (!out.length) out.push(pts[pts.length - 1]);
      return out;
    }
    return { find };
  })();

  /* ---- 이름표 ---- */
  function makeTag(text, kind) {
    const el = document.createElement('div');
    el.className = 'tag' + (kind === 'npc' ? ' is-npc' : kind === 'spot' ? ' is-spot' : ' is-room');
    el.textContent = text;
    labelLayer.appendChild(el);
    return el;
  }
  tags.forEach(function (t) { t.el = makeTag(t.text, 'room'); });
  doctor.tag = makeTag('원장', 'npc');
  nurse.tag = makeTag('간호조무사', 'npc');
  SPOTS.forEach(function (sp) { sp.el = makeTag(sp.kind === 'sit' ? '앉기' : '눕기', 'spot'); });

  /* ---- 김 ---- */
  const steam = [];
  for (let i = 0; i < 54; i++) {
    const s = steamSources[i % steamSources.length];
    steam.push({ src: s, t: rand() * 3, life: 3 });
  }

  /* ======================================================================
   * 13. 카메라와 입력
   * ==================================================================== */

  const cam = { yaw: 0, pitch: 0.5, dist: 7.5, tx: 0, ty: 1.4, tz: 8 };
  resetPlayer();
  cam.tx = player.x; cam.tz = player.z;

  const joy = { x: 0, y: 0, id: null };
  const joyEl = document.getElementById('joy');
  const knob = document.getElementById('joyKnob');
  const hint = document.getElementById('hint');
  let moved = false;

  function joyMove(e) {
    const r = joyEl.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    let dx = (e.clientX - cx) / (r.width / 2), dy = (e.clientY - cy) / (r.height / 2);
    const l = Math.hypot(dx, dy);
    if (l > 1) { dx /= l; dy /= l; }
    joy.x = dx; joy.y = dy;
    knob.style.transform = 'translate(' + dx * 34 + 'px,' + dy * 34 + 'px)';
  }
  function joyEnd() {
    joy.id = null; joy.x = 0; joy.y = 0;
    knob.style.transform = '';
  }
  joyEl.addEventListener('pointerdown', function (e) {
    e.preventDefault();
    e.stopPropagation();
    joy.id = e.pointerId;
    joyEl.setPointerCapture(e.pointerId);
    joyMove(e);
  });
  joyEl.addEventListener('pointermove', function (e) {
    if (e.pointerId === joy.id) joyMove(e);
  });
  joyEl.addEventListener('pointerup', joyEnd);
  joyEl.addEventListener('pointercancel', joyEnd);

  // 화면 끌기: 둘러보기, 두 손가락: 가까이 · 멀리
  const pointers = new Map();
  let pinch = 0;
  let tap = null; // 짧게 누른 것인지 보려고 시작점을 기억해요
  canvas.addEventListener('pointerdown', function (e) {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) tap = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), far: 0 };
    else tap = null;
    if (pointers.size === 2) pinch = pinchDist();
  });
  canvas.addEventListener('pointermove', function (e) {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    if (tap && tap.id === e.pointerId) tap.far = Math.max(tap.far, Math.hypot(e.clientX - tap.x, e.clientY - tap.y));
    if (pointers.size === 1) {
      cam.yaw -= (e.clientX - p.x) * 0.007;
      cam.pitch = clamp(cam.pitch + (e.clientY - p.y) * 0.005, 0.08, 1.35);
    }
    p.x = e.clientX; p.y = e.clientY;
    if (pointers.size === 2) {
      const d = pinchDist();
      if (pinch > 0) cam.dist = clamp(cam.dist * (pinch / d), 2.5, 22);
      pinch = d;
    }
  });
  function pointerEnd(e) {
    pointers.delete(e.pointerId);
    pinch = 0;
  }
  canvas.addEventListener('pointerup', function (e) {
    const t = tap;
    tap = null;
    pointerEnd(e);
    if (t && t.id === e.pointerId && t.far < 10 && performance.now() - t.t < 450) {
      const r = canvas.getBoundingClientRect();
      onTap(e.clientX - r.left, e.clientY - r.top);
    }
  });
  canvas.addEventListener('pointercancel', pointerEnd);
  function pinchDist() {
    const a = Array.from(pointers.values());
    return Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) || 1;
  }
  canvas.addEventListener('wheel', function (e) {
    e.preventDefault();
    cam.dist = clamp(cam.dist * (1 + e.deltaY * 0.0012), 2.5, 22);
  }, { passive: false });

  // 키보드 (컴퓨터에서 볼 때)
  const keys = {};
  window.addEventListener('keydown', function (e) { keys[e.key.toLowerCase()] = true; });
  window.addEventListener('keyup', function (e) { keys[e.key.toLowerCase()] = false; });

  /* ---- 눌러서 가기 ---- */
  const view = { eye: [0, 0, 0], target: [0, 0, 0], fov: 1, vp: null };
  let route = null, goalSpot = null, marker = null, stuck = 0, bestD = Infinity;

  function screenRay(sx, sy) {
    const w = W / DPR, h = H / DPR, aspect = w / h;
    const nx = (sx / w) * 2 - 1, ny = 1 - (sy / h) * 2;
    const e = view.eye, c = view.target;
    let fx = c[0] - e[0], fy = c[1] - e[1], fz = c[2] - e[2];
    let l = Math.hypot(fx, fy, fz); fx /= l; fy /= l; fz /= l;
    let rx = -fz, rz = fx;
    l = Math.hypot(rx, rz); rx /= l; rz /= l;
    const ux = -rz * fy, uy = rz * fx - rx * fz, uz = rx * fy;
    const t = Math.tan(view.fov / 2);
    let dx = fx + rx * nx * t * aspect + ux * ny * t;
    let dy = fy + uy * ny * t;
    let dz = fz + rz * nx * t * aspect + uz * ny * t;
    l = Math.hypot(dx, dy, dz);
    return [dx / l, dy / l, dz / l];
  }
  // 누른 곳의 바닥을 찾아요. 가구나 벽에 닿으면 그 앞에서 멈춰요.
  function pickGround(sx, sy) {
    const d = screenRay(sx, sy), e = view.eye;
    for (let s = 0.3; s < 80; s += 0.05) {
      const x = e[0] + d[0] * s, y = e[1] + d[1] * s, z = e[2] + d[2] * s;
      if (y < 2.4 && blockedAt(x, z, 0)) return [x - d[0] * 0.35, z - d[2] * 0.35];
      if (y <= heightAt(x, z) + 0.01) return [x, z];
    }
    return null;
  }
  function onTap(sx, sy) {
    if (!view.vp) return;
    // 자리 이름표 가까이를 누르면 그 자리로 가요
    let pick = null, pd = 44;
    SPOTS.forEach(function (sp) {
      if (sp === player.spot || Math.hypot(sp.x - player.x, sp.z - player.z) > 14) return;
      const q = project(view.vp, sp.tagPos);
      if (!q) return;
      const d = Math.hypot(q[0] - sx, q[1] - sy);
      if (d < pd) { pd = d; pick = sp; }
    });
    const g = pick ? null : pickGround(sx, sy);
    if (!pick && g) {
      SPOTS.forEach(function (sp) {
        if (sp !== player.spot && Math.hypot(sp.tagPos[0] - g[0], sp.tagPos[2] - g[1]) < 0.6) pick = sp;
      });
    }
    if (!pick && !g) return;
    if (player.spot) standUp();
    const tx = pick ? pick.a[0] : g[0], tz = pick ? pick.a[1] : g[1];
    const path = NAV.find(player.x, player.z, tx, tz);
    if (!path) {
      note('거기는 갈 수 없어요');
      return;
    }
    route = path;
    goalSpot = pick;
    marker = { x: path[path.length - 1][0], z: path[path.length - 1][1], t: 0 };
    stuck = 0; bestD = Infinity;
    hideHint();
  }
  function cancelRoute() {
    route = null; goalSpot = null; marker = null;
  }

  /* ---- 앉기 · 눕기 ---- */
  player.spot = null;
  function sitDown(sp) {
    player.spot = sp;
    note(sp.kind === 'sit' ? '앉았어요. 움직이면 일어나요' : '누웠어요. 움직이면 일어나요');
  }
  function standUp() {
    const sp = player.spot;
    player.spot = null;
    player.lie = false;
    if (!sp) return;
    player.x = sp.a[0]; player.z = sp.a[1];
    player.y = heightAt(player.x, player.z);
    player.sit = 0;
  }

  /* ---- 짧은 안내 ---- */
  let noteTimer = 0;
  function hideHint() {
    if (!moved) {
      moved = true;
      hint.classList.add('is-gone');
    }
  }
  function note(text) {
    moved = true;
    hint.textContent = text;
    hint.classList.remove('is-gone');
    clearTimeout(noteTimer);
    noteTimer = setTimeout(function () { hint.classList.add('is-gone'); }, 2600);
  }

  document.getElementById('resetBtn').addEventListener('click', function () {
    if (player.spot) standUp();
    cancelRoute();
    resetPlayer();
    cam.tx = player.x; cam.tz = player.z;
    if (window.RobinApp && typeof window.RobinApp.toast === 'function') window.RobinApp.toast('처음 자리로 왔어요');
  });

  /* ======================================================================
   * 14. 움직임
   * ==================================================================== */

  const PR = 0.26;
  const canGo = (x, z) => !blockedAt(x, z, PR) && heightAt(x, z) - player.y < 0.36 && Math.abs(x) < 60 && Math.abs(z) < 60;
  function stepPlayer(mx, mz, speed, dt) {
    const nx = player.x + mx * speed * dt, nz = player.z + mz * speed * dt;
    if (canGo(nx, player.z)) player.x = nx;
    if (canGo(player.x, nz)) player.z = nz;
    player.yaw = angleLerp(player.yaw, Math.atan2(mx, mz), 1 - Math.exp(-dt * 12));
    player.phase += dt * speed * 4.6;
  }

  function updatePlayer(dt) {
    let ix = joy.x, iy = joy.y;
    if (keys.w || keys.arrowup) iy -= 1;
    if (keys.s || keys.arrowdown) iy += 1;
    if (keys.a || keys.arrowleft) ix -= 1;
    if (keys.d || keys.arrowright) ix += 1;
    const amt = Math.min(1, Math.hypot(ix, iy));
    const k = 1 - Math.exp(-dt * 8);
    if (amt > 0.08) {
      hideHint();
      if (player.spot) standUp();
      if (route) cancelRoute();
      const fx = -Math.sin(cam.yaw), fz = -Math.cos(cam.yaw);
      const rx = Math.cos(cam.yaw), rz = -Math.sin(cam.yaw);
      let mx = fx * -iy + rx * ix, mz = fz * -iy + rz * ix;
      const l = Math.hypot(mx, mz) || 1;
      stepPlayer(mx / l, mz / l, 2.6 * amt, dt);
      player.walk = lerp(player.walk, amt, k);
    } else if (player.spot) {
      // 자리에 앉거나 누워 있어요
      const sp = player.spot, ks = 1 - Math.exp(-dt * 7);
      player.x = lerp(player.x, sp.x, ks);
      player.z = lerp(player.z, sp.z, ks);
      player.yaw = angleLerp(player.yaw, sp.yaw, ks);
      player.walk = lerp(player.walk, 0, k);
      if (sp.kind === 'sit') {
        player.sit = lerp(player.sit, 1, ks);
        player.y = lerp(player.y, sp.top - 0.42, ks);
      } else {
        player.lie = true;
        player.sit = 0;
        player.lieY = sp.top + 0.14;
        player.y = sp.base;
      }
      return;
    } else if (route) {
      const wp = route[0];
      const dx = wp[0] - player.x, dz = wp[1] - player.z, d = Math.hypot(dx, dz);
      if (d < 0.12) {
        route.shift();
        bestD = Infinity; stuck = 0;
        if (!route.length) {
          const sp = goalSpot;
          cancelRoute();
          if (sp) sitDown(sp);
        }
      } else {
        stepPlayer(dx / d, dz / d, Math.min(2.4, d * 4 + 0.6), dt);
        player.walk = lerp(player.walk, 1, k);
        // 오래 못 다가가면 멈춰요
        if (d < bestD - 0.02) { bestD = d; stuck = 0; } else if ((stuck += dt) > 1.2) cancelRoute();
      }
    } else {
      player.walk = lerp(player.walk, 0, k);
    }
    player.sit = lerp(player.sit, 0, k);
    player.y = lerp(player.y, heightAt(player.x, player.z), 1 - Math.exp(-dt * 16));
  }

  function updateCamera(dt) {
    const k = 1 - Math.exp(-dt * 6);
    cam.tx = lerp(cam.tx, player.x, k);
    cam.tz = lerp(cam.tz, player.z, k);
    cam.ty = lerp(cam.ty, player.y + 1.3, k);
  }

  let indoor = 0; // 건물 안에 있는 정도 0~1
  function updateRoofs(dt) {
    let inside = false;
    ROOFS.forEach(function (r) {
      if (player.x > r.x0 && player.x < r.x1 && player.z > r.z0 && player.z < r.z1 && player.y > 0.45) inside = true;
    });
    indoor = lerp(indoor, inside ? 1 : 0, 1 - Math.exp(-dt * 3));
    ROOFS.forEach(function (r) {
      const inside = player.x > r.x0 && player.x < r.x1 && player.z > r.z0 && player.z < r.z1 && player.y > 0.45;
      r.alpha = lerp(r.alpha, inside ? 0.12 : 1, 1 - Math.exp(-dt * 5));
    });
  }

  function updateSteam(dt) {
    steam.forEach(function (s) {
      s.t += dt;
      if (s.t > s.life) {
        s.t = 0;
        s.life = rr(2.2, 3.6);
        s.ox = rr(-0.08, 0.08); s.oz = rr(-0.08, 0.08);
      }
    });
  }

  /* ======================================================================
   * 15. 그리기
   * ==================================================================== */

  let W = 1, H = 1, DPR = 1;
  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    const r = stage.getBoundingClientRect();
    W = Math.max(1, Math.round(r.width * DPR));
    H = Math.max(1, Math.round(r.height * DPR));
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
  }
  window.addEventListener('resize', resize);

  let boundMesh = null;
  function bindMesh(mesh, withAll) {
    if (boundMesh === mesh) return;
    boundMesh = mesh;
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.pos);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    if (withAll) {
      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.nor);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.col);
      gl.vertexAttribPointer(2, 3, gl.FLOAT, false, 0, 0);
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.idx);
  }

  const IDENT = M.ident();
  const WHITE = [1, 1, 1];

  // 움직이는 것들의 부분 목록
  function dynamicParts(time) {
    const out = [];
    [player, doctor, nurse].concat(statics).forEach(function (p) {
      p.parts(time).forEach(function (q) { out.push(q); });
    });
    blankets.forEach(function (bl) {
      out.push([GEO.cube, M.chain(M.T(bl[0], FLOOR + 0.8, bl[1] + 0.45), M.S(0.82, 0.14, 1.2)), C.sage]);
    });
    if (marker) {
      const r = 0.34 + Math.sin(time * 6) * 0.05;
      out.push([GEO.cyl, M.chain(M.T(marker.x, heightAt(marker.x, marker.z) + 0.03, marker.z), M.S(r, 0.02, r)), [0.98, 0.8, 0.42]]);
    }
    return out;
  }

  function steamParts() {
    const out = [];
    steam.forEach(function (s) {
      const u = s.t / s.life;
      const size = 0.1 + u * 0.32;
      out.push({
        m: M.chain(M.T(s.src[0] + (s.ox || 0) + Math.sin(u * 5) * 0.06, s.src[1] + u * 1.4, s.src[2] + (s.oz || 0)), M.S(size, size, size)),
        a: 0.32 * (1 - u) * Math.min(1, u * 6),
      });
    });
    return out;
  }

  function renderShadow(dyn) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFB);
    gl.viewport(0, 0, SHADOW, SHADOW);
    gl.clearColor(1, 1, 1, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(PD.p);
    gl.disableVertexAttribArray(1);
    gl.disableVertexAttribArray(2);
    gl.uniformMatrix4fv(PD.u.uLightVP, false, LIGHT_VP);
    boundMesh = null;
    const drawAll = (meshes, m) => {
      gl.uniformMatrix4fv(PD.u.uModel, false, m);
      meshes.forEach(function (mesh) {
        bindMesh(mesh, false);
        gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0);
      });
    };
    drawAll(worldMeshes, IDENT);
    ROOFS.forEach(function (r) { drawAll(r.meshes, IDENT); });
    dyn.forEach(function (q) { drawAll([unitOf(q[0])], q[1]); });
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  function render(time) {
    resize();
    const dyn = dynamicParts(time);
    renderShadow(dyn);

    gl.viewport(0, 0, W, H);
    gl.clearColor(SKY[0], SKY[1], SKY[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.useProgram(PM.p);
    gl.enableVertexAttribArray(0);
    gl.enableVertexAttribArray(1);
    gl.enableVertexAttribArray(2);
    boundMesh = null;

    // 마당 안에서는 카메라가 대문 지붕 뒤로 빠지지 않게 더 위에서 내려다봐요
    let pitch = lerp(cam.pitch, Math.max(cam.pitch, 1.0), indoor);
    const dist = lerp(cam.dist, Math.min(cam.dist, 6.2), indoor);
    const back = Math.cos(cam.yaw);
    if (cam.tz < 9.6 && Math.abs(cam.tx) < 12 && back > 0.05) {
      const room = (9.3 - cam.tz) / back;
      if (dist * Math.cos(pitch) > room) pitch = Math.min(1.4, Math.acos(clamp(room / dist, 0, 1)));
    }
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const eye = [cam.tx + Math.sin(cam.yaw) * cp * dist, cam.ty + sp * dist, cam.tz + Math.cos(cam.yaw) * cp * dist];
    eye[1] = Math.max(eye[1], 0.4);
    const aspect = W / H;
    const proj = M.persp(aspect < 1 ? 1.05 : 0.85, aspect, 0.1, 400);
    const look = M.lookAt(eye, [cam.tx, cam.ty, cam.tz], [0, 1, 0]);
    const vp = M.mul(proj, look);
    view.eye = eye; view.target = [cam.tx, cam.ty, cam.tz]; view.fov = aspect < 1 ? 1.05 : 0.85; view.vp = vp;

    const u = PM.u;
    gl.uniformMatrix4fv(u.uVP, false, vp);
    gl.uniformMatrix4fv(u.uLightVP, false, LIGHT_VP);
    gl.uniform3fv(u.uSunDir, SUN);
    gl.uniform3fv(u.uSunCol, [1.02, 0.9, 0.72]);
    gl.uniform3fv(u.uSky, [0.5, 0.56, 0.64]);
    gl.uniform3fv(u.uGround, [0.4, 0.35, 0.3]);
    gl.uniform3fv(u.uEye, eye);
    gl.uniform3fv(u.uFog, SKY);
    gl.uniform1f(u.uTexel, 1 / SHADOW);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, shadowTex);
    gl.uniform1i(u.uShadow, 0);

    const draw = (mesh, m, tint, alpha) => {
      gl.uniformMatrix4fv(u.uModel, false, m);
      gl.uniform3fv(u.uTint, tint);
      gl.uniform1f(u.uAlpha, alpha);
      bindMesh(mesh, true);
      gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0);
    };

    // 불투명한 것
    worldMeshes.forEach(function (mesh) { draw(mesh, IDENT, WHITE, 1); });
    ROOFS.forEach(function (r) {
      if (r.alpha > 0.985) r.meshes.forEach(function (mesh) { draw(mesh, IDENT, WHITE, 1); });
    });
    dyn.forEach(function (q) { draw(unitOf(q[0]), q[1], q[2], 1); });

    // 비치는 것
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    steamParts().forEach(function (s) { draw(UNIT.ball, s.m, [1.05, 1.05, 1.05], s.a); });
    ROOFS.forEach(function (r) {
      if (r.alpha <= 0.985) r.meshes.forEach(function (mesh) { draw(mesh, IDENT, WHITE, r.alpha); });
    });
    gl.depthMask(true);
    gl.disable(gl.BLEND);

    placeTags(vp, eye);
  }

  function project(vp, p) {
    const x = vp[0] * p[0] + vp[4] * p[1] + vp[8] * p[2] + vp[12];
    const y = vp[1] * p[0] + vp[5] * p[1] + vp[9] * p[2] + vp[13];
    const w = vp[3] * p[0] + vp[7] * p[1] + vp[11] * p[2] + vp[15];
    if (w <= 0.1) return null;
    return [((x / w) * 0.5 + 0.5) * (W / DPR), ((-y / w) * 0.5 + 0.5) * (H / DPR)];
  }

  function placeTag(el, vp, pos, opacity) {
    const s = opacity > 0.02 ? project(vp, pos) : null;
    if (!s) {
      el.style.opacity = '0';
      return;
    }
    el.style.opacity = String(opacity);
    el.style.transform = 'translate(' + s[0].toFixed(1) + 'px,' + s[1].toFixed(1) + 'px) translate(-50%,-100%)';
  }

  function placeTags(vp) {
    tags.forEach(function (t) {
      const d = Math.hypot(t.pos[0] - player.x, t.pos[2] - player.z);
      placeTag(t.el, vp, t.pos, clamp((11 - d) / 4, 0, 1));
    });
    SPOTS.forEach(function (sp) {
      const d = Math.hypot(sp.tagPos[0] - player.x, sp.tagPos[2] - player.z);
      const show = sp === player.spot || sp === goalSpot || (player.spot && d < 2.2) ? 0 : 1;
      placeTag(sp.el, vp, sp.tagPos, clamp((6.5 - d) / 2, 0, 1) * show);
    });
    [doctor, nurse].forEach(function (n) {
      const d = Math.hypot(n.x - player.x, n.z - player.z);
      const headY = n.y - n.sit * 0.24 + 2.0;
      placeTag(n.tag, vp, [n.x, headY, n.z], clamp((16 - d) / 4, 0, 1));
    });
  }

  /* ======================================================================
   * 16. 돌리기
   * ==================================================================== */

  /* ---- 소리 (파일 없이 그 자리에서 만들어요) ---- */
  const Sound = (function () {
    const rnd = (a, b) => a + Math.random() * (b - a);
    let ctx = null, master = null, on = false;
    let windGain, windFilter, boilGain, nextChime = 0, nextBird = 0, nextBubble = 0;

    function noise(sec, brown) {
      const len = Math.floor(ctx.sampleRate * sec), buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
      let v = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        if (brown) { v = (v + 0.02 * w) / 1.02; d[i] = v * 3.5; } else d[i] = w;
      }
      return buf;
    }
    function loop(buf) {
      const src = ctx.createBufferSource();
      src.buffer = buf; src.loop = true; src.start();
      return src;
    }
    function build() {
      master = ctx.createGain();
      master.gain.value = 0;
      master.connect(ctx.destination);
      // 바람
      windFilter = ctx.createBiquadFilter();
      windFilter.type = 'lowpass'; windFilter.frequency.value = 450; windFilter.Q.value = 0.6;
      windGain = ctx.createGain(); windGain.gain.value = 0;
      loop(noise(6, true)).connect(windFilter);
      windFilter.connect(windGain); windGain.connect(master);
      // 약탕 끓는 소리 바탕
      const bf = ctx.createBiquadFilter();
      bf.type = 'bandpass'; bf.frequency.value = 700; bf.Q.value = 0.9;
      boilGain = ctx.createGain(); boilGain.gain.value = 0;
      loop(noise(3, false)).connect(bf);
      bf.connect(boilGain); boilGain.connect(master);
    }
    function tone(t, freq, peak, decay, type, glideTo, glideTime) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(freq, t);
      if (glideTo) o.frequency.exponentialRampToValueAtTime(glideTo, t + glideTime);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
      o.connect(g); g.connect(master);
      o.start(t); o.stop(t + decay + 0.05);
    }
    // 풍경: 맑은 쇳소리 몇 겹
    function chime(t, vol) {
      const f = [880, 988, 1175, 1319][Math.floor(Math.random() * 4)];
      const n = 1 + Math.floor(Math.random() * 3);
      for (let i = 0; i < n; i++) {
        const tt = t + i * rnd(0.25, 0.6);
        tone(tt, f, 0.05 * vol, 3.2);
        tone(tt, f * 2.76, 0.018 * vol, 1.6);
        tone(tt, f * 5.4, 0.008 * vol, 0.8);
      }
    }
    // 새소리: 짧게 올라가는 휘파람 몇 번
    function bird(t) {
      const n = 2 + Math.floor(Math.random() * 3), base = rnd(2400, 3400);
      for (let i = 0; i < n; i++) {
        const tt = t + i * rnd(0.12, 0.2);
        tone(tt, base, 0.025, 0.12, 'sine', base * rnd(1.25, 1.5), 0.08);
      }
    }
    function bubble(t, lv) {
      const f = rnd(160, 420);
      tone(t, f, 0.05 * lv, 0.07, 'sine', f * 1.8, 0.05);
    }

    return {
      get on() { return on; },
      start() {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return false;
        if (!ctx) { ctx = new AC(); build(); }
        if (ctx.state !== 'running') ctx.resume();
        on = true;
        master.gain.setTargetAtTime(0.9, ctx.currentTime, 0.5);
        return true;
      },
      stop() {
        on = false;
        if (ctx) master.gain.setTargetAtTime(0, ctx.currentTime, 0.2);
      },
      pause(hidden) {
        if (!ctx) return;
        if (hidden) ctx.suspend(); else if (on) ctx.resume();
      },
      update(time, outdoor, boil) {
        if (!on || !ctx) return;
        const t = ctx.currentTime;
        const gust = 0.65 + 0.25 * Math.sin(time * 0.13) + 0.1 * Math.sin(time * 0.47);
        windGain.gain.setTargetAtTime((outdoor ? 0.2 : 0.07) * gust, t, 0.6);
        windFilter.frequency.setTargetAtTime(320 + 280 * gust, t, 0.6);
        boilGain.gain.setTargetAtTime(0.035 * boil, t, 0.3);
        if (t > nextChime) {
          if (nextChime) chime(t, outdoor ? 1 : 0.5);
          nextChime = t + rnd(6, 15) / (0.6 + gust * 0.6);
        }
        if (t > nextBird) {
          if (nextBird && outdoor) bird(t);
          nextBird = t + rnd(7, 18);
        }
        if (boil > 0.05 && t > nextBubble) {
          bubble(t, boil);
          nextBubble = t + rnd(0.04, 0.22);
        }
      },
    };
  })();

  const soundBtn = document.getElementById('soundBtn');
  soundBtn.addEventListener('click', function () {
    if (Sound.on) Sound.stop();
    else if (!Sound.start()) {
      note('이 기기에서는 소리를 낼 수 없어요');
      return;
    }
    soundBtn.textContent = Sound.on ? '소리 끄기' : '소리 켜기';
    soundBtn.setAttribute('aria-pressed', Sound.on ? 'true' : 'false');
  });

  function updateSound(time) {
    if (!Sound.on) return;
    const outdoor = !ROOFS.some(function (r) { return r.alpha < 0.6; });
    let near = Infinity;
    steamSources.forEach(function (sp) { near = Math.min(near, Math.hypot(sp[0] - player.x, sp[2] - player.z)); });
    Sound.update(time, outdoor, clamp(1 - (near - 1) / 6, 0, 1));
  }

  let last = performance.now();
  let running = true;

  function frame(now) {
    if (!running) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const time = now / 1000;
    updatePlayer(dt);
    doctor.update(dt);
    nurse.update(dt);
    updateCamera(dt);
    updateRoofs(dt);
    updateSteam(dt);
    updateSound(time);
    render(time);
    requestAnimationFrame(frame);
  }

  document.addEventListener('visibilitychange', function () {
    Sound.pause(document.hidden);
    if (document.hidden) {
      running = false;
    } else if (!running) {
      running = true;
      last = performance.now();
      requestAnimationFrame(frame);
    }
  });

  // 처음에 간호조무사를 조금 앞서 출발시켜 두 사람이 겹치지 않게 해요
  for (let i = 0; i < 240; i++) nurse.update(0.05);

  requestAnimationFrame(frame);
})();
