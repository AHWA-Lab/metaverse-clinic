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

  // 여섯 면의 정점 24개를 공유해 모서리와 꼭짓점을 깎아요.
  function geoBevelBox(bx, by, bz) {
    const geo = geoCube(), inset = [bx, by, bz];
    const corners = Array.from({ length: 8 }, () => []);
    for (let i = 0; i < geo.pos.length; i += 3) {
      let corner = 0;
      for (let axis = 0; axis < 3; axis++) {
        const k = i + axis, sign = Math.sign(geo.pos[k]);
        if (sign > 0) corner |= 1 << axis;
        if (!geo.nor[k]) geo.pos[k] -= sign * inset[axis];
      }
      const axis = geo.nor.slice(i, i + 3).findIndex((n) => n !== 0);
      corners[corner][axis] = i / 3;
    }
    corners.forEach(function (a, corner) {
      geo.idx.push(a[0], a[1], a[2]);
      for (let axis = 0; axis < 3; axis++) {
        const bit = 1 << axis;
        if (corner & bit) continue;
        const b = corners[corner | bit], u = (axis + 1) % 3, v = (axis + 2) % 3;
        geo.idx.push(a[u], a[v], b[v], a[u], b[v], b[u]);
      }
    });
    return geo;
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
    rounded: geoBevelBox(0.16, 0.16, 0.16),
    cyl: geoCylinder(14),
    ball: geoSphere(10, 14),
    soft: geoSphere(8, 12),
    detail: geoSphere(4, 8),
  };

  /* ======================================================================
   * 4. 바닥 높이와 막힌 곳 (걷기용)
   * ==================================================================== */

  const floors = []; // { x0, x1, z0, z1, h }
  const blocks = []; // { x0, x1, z0, z1 }
  const camWalls = []; // 카메라가 뚫고 나가지 않는 벽 { x0, x1, y0, y1, z0, z1 }
  function addCamWall(x0, x1, y0, y1, z0, z1) {
    camWalls.push({ x0: Math.min(x0, x1), x1: Math.max(x0, x1), y0, y1, z0: Math.min(z0, z1), z1: Math.max(z0, z1) });
  }

  // 밟을 수 있는 지붕 면 (기와 곡면 그대로)
  const roofSurfs = [];
  function roofHeight(o, x, z) {
    const u = o.axis === 'x' ? x - o.cx : z - o.cz, v = o.axis === 'x' ? z - o.cz : x - o.cx;
    if (Math.abs(u) > o.W / 2 || Math.abs(v) > o.D / 2) return -1;
    const sv = 1 - Math.abs(v) / (o.D / 2), lift = (o.lift || 0) * Math.pow(Math.abs(u) / (o.W / 2), 2.4);
    return o.base + o.H * (sv * sv * 0.35 + sv * 0.65) + lift * (1 - sv) * (1 - sv) + 0.02;
  }
  // upper: 누각 2층처럼 아래로 지나갈 수 있는 바닥
  function addFloor(x0, x1, z0, z1, h, upper) {
    floors.push({ x0, x1, z0, z1, h, upper: !!upper });
  }
  // y0 ~ y1 높이에서만 막는 것도 있어요 (2층 난간, 아래층 기둥)
  function addBlock(x0, x1, z0, z1, y0, y1) {
    blocks.push({ x0: Math.min(x0, x1), x1: Math.max(x0, x1), z0: Math.min(z0, z1), z1: Math.max(z0, z1), y0: y0 == null ? -1e9 : y0, y1: y1 == null ? 1e9 : y1 });
  }
  // below 를 주면 그 높이 아래의 바닥 가운데 가장 높은 것, ground 면 2층 바닥은 빼요
  function heightAt(x, z, below, ground) {
    let h = 0;
    for (const f of floors) {
      if (x >= f.x0 && x <= f.x1 && z >= f.z0 && z <= f.z1 && f.h > h && (below == null || f.h <= below) && !(ground && f.upper)) h = f.h;
    }
    // 지붕은 그보다 위에 있을 때(below 를 줄 때)만 바닥이 돼요
    if (below != null && !ground) {
      for (const o of roofSurfs) {
        const r = roofHeight(o, x, z);
        if (r > h && r <= below) h = r;
      }
    }
    return h;
  }
  function blockedAt(x, z, r, y) {
    for (const b of blocks) {
      if (x + r > b.x0 && x - r < b.x1 && z + r > b.z0 && z - r < b.z1 && (y == null || (y + 0.3 > b.y0 && y < b.y1))) return true;
    }
    return false;
  }
  // 서 있는 높이 y 에서 걸어 올라설 수 있는 바닥 높이
  const standAt = (x, z, y) => heightAt(x, z, y + 0.36);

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
  function roundedUp(b, x0, x1, z0, z1, y0, y1, color, jitter) {
    const sx = Math.abs(x1 - x0), sy = y1 - y0, sz = Math.abs(z1 - z0);
    const bevel = Math.min(0.10, Math.min(sx, sy, sz) * 0.28);
    const geo = geoBevelBox(bevel / sx, bevel / sy, bevel / sz);
    b.add(geo, M.chain(M.T((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), M.S(sx, sy, sz)), color, jitter);
  }
  function cyl(b, cx, cy, cz, r, h, color, jitter) {
    b.add(GEO.cyl, M.chain(M.T(cx, cy, cz), M.S(r * 2, h, r * 2)), color, jitter);
  }
  // 작은 공은 면을 적게: 꽃 · 잎 같은 작은 장식이 수천 개라 그리는 양을 크게 줄여요
  function ball(b, cx, cy, cz, sx, sy, sz, color, jitter) {
    const r = Math.max(sx, sy, sz), geo = r < 0.3 ? GEO.detail : r < 0.9 ? GEO.soft : GEO.ball;
    b.add(geo, M.chain(M.T(cx, cy, cz), M.S(sx, sy, sz)), color, jitter);
  }

  /* ======================================================================
   * 6. 색
   * ==================================================================== */

  const C = {
    bronze: [0.6, 0.48, 0.3],
    blush: [.96, .48, .53],
    brass: [0.82, 0.68, 0.35],
    glow: [1.18, 1.06, .82],
    fire: [1.4, 0.7, 0.25],
    herb: [0.55, 0.52, 0.32],
    herbs: [[0.62, 0.45, 0.25], [0.7, 0.6, 0.3], [0.45, 0.3, 0.2]],
    herbLeaf: [0.36, 0.5, 0.3],
    sack: [0.83, 0.76, 0.6],
    soil: [0.48, 0.36, 0.26],
    water: [0.48, 0.78, 0.88],
    yo: [0.86, 0.8, 0.9],
    cushion: [0.72, 0.36, 0.3],
    seat: [0.82, 0.38, 0.36],
    screen: [0.93, 0.94, 0.95],
    grass: [.53, .76, .39],
    grass2: [.47, .71, .35],
    sand: [.87, .74, .55],
    stone: [.81, .75, .67],
    stoneDark: [.68, .63, .57],
    plaster: [.96, .88, .77],
    hanji: [.96, .89, .76],
    wood: [.70, .46, .30],
    woodDark: [.50, .32, .23],
    woodLight: [.87, .65, .44],
    maru: [.86, .66, .46],
    jangpan: [.90, .77, .57],
    earthFloor: [0.82, 0.74, 0.64],
    tile: [.40, .55, .61],
    tileLight: [.44, .59, .65],
    ridge: [.32, .45, .51],
    leaf: [.35, .68, .37],
    leaf2: [.55, .77, .40],
    pine: [.28, .58, .42],
    bark: [0.55, 0.39, 0.28],
    persimmon: [1.0, 0.56, 0.2],
    jar: [0.42, 0.27, 0.2],
    white: [0.95, 0.95, 0.93],
    linen: [0.91, 0.87, 0.79],
    sage: [.59, .81, .70],
    steel: [.62, .72, .76],
    clay: [0.66, 0.43, 0.3],
    brick: [0.78, 0.5, 0.38],
    dark: [0.16, 0.16, 0.18],
    hill: [0.55, 0.76, 0.58],
    hill2: [0.64, 0.82, 0.7],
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
    if (o.D > 1.5) roofSurfs.push(o); // 담장 위 작은 지붕은 담장 윗면 바닥으로 따로 있어요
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
  const WALL_LINES = []; // 지붕과 벽 사이 틈을 메울 때 써요
  function wallX(b, z, x0, x1, y0, y1, o) {
    o = o || {};
    const th = o.th || 0.18;
    WALL_LINES.push({ axis: 'x', at: z, a0: x0, a1: x1, y1, th });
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
      addBlock(s[0], s[1], z - th / 2 - 0.05, z + th / 2 + 0.05, null, y1);
      addFloor(s[0], s[1], z - th / 2 - 0.05, z + th / 2 + 0.05, y1, true);
      addCamWall(s[0], s[1], y0 - 0.6, y1 + 0.1, z - th / 2 - 0.08, z + th / 2 + 0.08);
    });
    gaps.forEach(function (g) { addCamWall(g[0], g[1], y1 - 0.62, y1 + 0.1, z - th / 2 - 0.08, z + th / 2 + 0.08); });
    // 문 위 인방
    gaps.forEach(function (g) {
      boxUp(b, g[0], g[1], z - th / 2, z + th / 2, y1 - 0.55, y1, o.lattice ? C.hanji : C.plaster);
      boxUp(b, g[0], g[1], z - th / 2 - 0.03, z + th / 2 + 0.03, y1 - 0.62, y1 - 0.52, C.wood);
    });
  }

  function wallZ(b, x, z0, z1, y0, y1, o) {
    o = o || {};
    const th = o.th || 0.18;
    WALL_LINES.push({ axis: 'z', at: x, a0: z0, a1: z1, y1, th });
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
      addBlock(x - th / 2 - 0.05, x + th / 2 + 0.05, s[0], s[1], null, y1);
      addFloor(x - th / 2 - 0.05, x + th / 2 + 0.05, s[0], s[1], y1, true);
      addCamWall(x - th / 2 - 0.08, x + th / 2 + 0.08, y0 - 0.6, y1 + 0.1, s[0], s[1]);
    });
    gaps.forEach(function (g) { addCamWall(x - th / 2 - 0.08, x + th / 2 + 0.08, y1 - 0.62, y1 + 0.1, g[0], g[1]); });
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
    mk(a0, a1, y0 + 0.001, y0 + 0.002, th + 0.002, C.woodDark);
    mk(a0, a1, y1 - 0.16, y1 + 0.012, th + 0.06, C.wood);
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
  // 3D 장면에 그려 넣는 질감(현판 · 포스터 · 알림판)의 고정 색. 화면 UI 색은 app.css 의 --rk- 토큰을 써요.
  function hx(n, a) {
    const c = '#' + (n >>> 0).toString(16).padStart(6, '0');
    return a === undefined ? c : c + Math.round(a * 255).toString(16).padStart(2, '0');
  }
  const tags = []; // 방 이름표 { text, pos, kind } (이제 화면엔 안 띄우고 현판으로 걸어요)
  const SIGNS = []; // 현판 { text, sub, x, y, z, face, w, h }
  // 접속한 곳과 계정: 로빈(kmca)이면 등에 KMCA, AJAD 면 등에 AJ.
  // 이름 · 신분(한의사 / 한의대생)은 RobinApp 이 주는 사용자 정보에서 읽어요. 정확한 이름은 운영 측에 확인할 것.
  // 미리보기 시험: 주소 끝에 ?site=ajad · ?role=student
  const IDENTITY = (function () {
    let q = null;
    try { q = new URLSearchParams(location.search); } catch (e) { q = null; }
    const flag = (k) => (q && q.get(k)) || '';
    let where = '';
    try { where = (location.hostname + ' ' + document.referrer).toLowerCase(); } catch (e) { where = ''; }
    const site = flag('site') ? (flag('site').toLowerCase() === 'ajad' ? 'AJAD' : 'KMCA') : (/ajad/.test(where) ? 'AJAD' : 'KMCA');
    const R = window.RobinApp || {};
    let u = null;
    try { u = typeof R.user === 'function' ? R.user() : (R.user || R.me || null); } catch (e) { u = null; }
    // 로빈이 아직 회원 이름을 넘겨주지 않아요(user.name 받기 기능 꺼짐). 그 전까지는 신분 없이 '나'라고만 써요.
    const name = (u && (u.name || u.nickname || u.displayName)) || '';
    if (!name) return { site, back: site === 'AJAD' ? 'AJ' : 'KMCA', name: '나' };
    const raw = String((u && (u.role || u.type || u.memberType || u.job)) || flag('role') || '');
    // 로빈 회원 등급(core.js ROLE_KO): student=학생 → 한의대생, regular · associate · admin → 한의사, trainee · guest 는 신분 없이
    const role = /학생|student/i.test(raw) ? '한의대생' : /한의사|doctor|kmd|원장|regular|associate|admin|정회원|준회원/i.test(raw) ? '한의사' : '';
    return { site, back: site === 'AJAD' ? 'AJ' : 'KMCA', name: role ? role + ' ' + name : name };
  })();
  let PLAYER_NAME = IDENTITY.name; // 서버판에서는 서버가 확인한 이름으로 바꿔요 (MetaClinic.setMe)
  // 진료동 (강의실 뒤 북동쪽): 진료실 1 · 2 · 3
  const CLINIC = { x0: -13, x1: 13, z0: -41, zr: -34, z1: -32.2, rooms: [[-13, -7.2], [-7.2, -1.4], [-1.4, 4.4]], ward: [4.4, 13] };
  // 접수 · 대기(대청) 뒤에서 진료동까지 이어지는 회랑
  const GALLERY = { x0: 2.0, x1: 4.2, z0: CLINIC.z1, z1: -21.6, door: [2.4, 3.8], top: 3.2 };
  // 문 위 현판. face 는 현판 앞면이 보는 쪽, (x, y, z) 는 붙는 벽 겉면
  function hyunpan(b, text, x, y, z, face, w, h, sub) {
    w = w || 1.3; h = h || 0.38;
    const f = 0.06, e = 0.06;
    if (face === '+z') boxUp(b, x - w / 2 - f, x + w / 2 + f, z, z + e, y - h / 2 - f, y + h / 2 + f, C.woodDark);
    else if (face === '-z') boxUp(b, x - w / 2 - f, x + w / 2 + f, z - e, z, y - h / 2 - f, y + h / 2 + f, C.woodDark);
    else if (face === '+x') boxUp(b, x, x + e, z - w / 2 - f, z + w / 2 + f, y - h / 2 - f, y + h / 2 + f, C.woodDark);
    else boxUp(b, x - e, x, z - w / 2 - f, z + w / 2 + f, y - h / 2 - f, y + h / 2 + f, C.woodDark);
    SIGNS.push({ text, sub: sub || '', x, y, z, face, w, h, base: text });
    return SIGNS.length - 1;
  }

  const FLOOR = 0.6; // 건물 마루 높이
  const WALL_TOP = 3.8;
  const ANNEX_FLOOR = 0.55; // 별채 마루 높이
  const ANNEX_TOP = 3.55;
  const FENCE = { x0: -46, x1: 46, z0: -50, z1: 19 }; // 담장 (대문은 남쪽 z1 가운데)
  // 접수 데스크 · 대기실(대청) · 대기실 벽 진료명단
  const RECEPTION = { box: [-1.9, 1.9, FLOOR, FLOOR + 1.12, -19.7, -18.9] };
  const WAITING = { x0: -4.8, x1: 4.8, z0: -21.2, z1: -13.6 };
  const QBOARD = { x: -4.66, z: -17.4, w: 2.4, y0: 1.35, y1: 2.95 }; // 대청 서쪽 벽, 대청 쪽을 봐요
  // 대문 들어서면 오른쪽 알림판 (오늘의 밈 강의 · 행사 · 개발일지)
  // 강의 게시판: 강의동 입구(남쪽) 맞은편 남쪽 담장 앞, 북쪽(강의동)을 봐요. 로빈 접수 중 강의 포스터를 걸어요
  const LBOARD = { x: -35, z: 17.0, w: 7.6, y0: 0.55, y1: 3.0 };
  // 전광판: 대문 밖 오른쪽, 남쪽(들어오는 길)을 봐요. 서버판에서 슬라이드를 돌려 보여요
  const BILLBOARD = { x: 7.6, z: 21.6, sw: 3.2, y0: 1.7 };
  const PBOARD = { x: -4.6, z: 16.3, w: 2.8, y0: 0.95, y1: 2.35 }; // 홍보 게시판: 알림판과 대칭(대문 안 왼쪽), 북쪽을 봐요
  const BOARD = { x: 4.6, z: 16.3, w: 2.8, y0: 0.95, y1: 2.35 }; // 북쪽(마당 · 안채 쪽)을 바라봐요, x 방향으로 길어요
  // 알림판 포스터. 글은 짧은 해요체로, 진료 효과 · 병원 광고 문구는 넣지 않아요 (로빈 규칙)
  const POSTERS = [
    { kind: 'lecture', title: '오늘의 밈 강의', color: hx(0x2e6b55), lines: ['매일 새 밈을 골라요', '오늘의 밈'] },
    { kind: 'event', title: '이번 달 행사', color: hx(0x5d5aa0), lines: ['준비 중이에요', '곧 여기에 알려 드릴게요'] },
    { kind: 'devlog', title: '개발일지', color: hx(0x3a6f8f), lines: [] },
  ];
  // 개발일지 (알림판 네 번째 포스터, 크게 보면 전체 목록). 글은 docs/개발일지/ 와 같게 맞춰요
  const DEVLOG = {
    version: '0.5.0', date: '2026년 12월 11일',
    items: [
      '강의동을 입구 왼쪽(서쪽)에 다시 지었어요',
      '강의동 맞은편 담장 앞 강의 안내 게시판',
      '대문 안 왼쪽 홍보 게시판, 대문 밖 전광판',
      '여럿이 함께 접속 (서버판)',
      '다른 접속자 움직임이 부드러워졌어요',
      '가까이 가면 할 수 있는 일을 작게 띄워요',
      '마우스 왼쪽 클릭으로도 써요',
      '키보드로 놀 때 마우스로 시점 돌리기',
      '휠로 확대 · 축소, 휠 클릭으로 시점 처음대로',
      'F 전체 화면, Esc 터치 모드',
      'C 바닥에 앉기, Z 눕기, ~ 감정 표현',
      '누우면 빙글 돌지 않고 그대로 뒤로 누워요',
      '벽이 가리면 내 캐릭터 둘레만 비쳐 보여요',
      '벽 너머 이름표는 숨겨요',
      '그네는 앞뒤로 굴러야 점점 크게 흔들려요',
      '높은 그네는 서서 양손으로 줄을 잡아요',
      '그네에서 Space 나 E 로 내려요',
      '대표원장이 지붕으로 올라가던 문제 고침',
      '접수처 간호조무사 이름표를 뗐어요',
      '알림판의 한약재 이야기를 내렸어요',
      '그리기를 가볍게 해 덜 버벅여요',
    ],
    before: ['0.4.0  12월 3일  진료동 · 명상실 · 요가실 · 접수 · 진료명단', '0.3.0  12월 2일  맵 넓히기 · 치료실 · 밈 강의', '0.2.0  12월 1일  앉기 · 눕기 · 소리', '0.1.0  12월 1일  한옥 첫 모습'],
  };
  POSTERS.find((p) => p.kind === 'devlog').lines = ['버전 ' + DEVLOG.version, DEVLOG.date, '바뀐 것 ' + DEVLOG.items.length + '가지', '눌러서 크게 봐요'];
  // 강의동 지붕 꼭대기 쉼터 (용마루 위)
  // 강의동: 처음엔 동쪽(가운데 x 35)에 지었다가 떼어 두었고, 2026-12-11 입구 기준 왼쪽(서쪽, 가운데 x -35)에 다시 지었어요. 옛 좌표 + HDX
  const HDX = -70;
  const ROOFTOP = { x0: 34.2 + HDX, x1: 35.8 + HDX, z0: -9.0, z1: -7.0, top: 13.95, cx: 34.85 + HDX, cz: -8.0 };
  // 명상실 지붕 용마루 위 왕 의자: 서쪽 마당(정원)을 내려다봐요
  const THRONE = { x0: 23.4, x1: 25.4, z0: -0.3, z1: 1.3, top: 7.95, cx: 24.6, cz: 0.5 };
  // 그네: 약초밭과 별채 사이 높은 그네 둘(서서 타요), 평상 옆 2인 원목 흔들 그네. 앞뒤(z)로 흔들려요
  const SWINGS = [
    { x: -12.2, z: 6.6, top: 5.6, seat: 0.55, amp: 0.7, hw: 0.32, stand: true },
    { x: -9.0, z: 6.6, top: 5.6, seat: 0.55, amp: 0.7, hw: 0.32, stand: true },
    { x: 7.2, z: 4.6, top: 2.35, seat: 0.47, amp: 0.3, hw: 0.88, bench: true },
  ];
  SWINGS.forEach(function (S) { S.len = S.top - S.seat; S.a = 0; S.ph = 0; S.w = Math.sqrt(9.8 / S.len); S.th = 0; });
  // 강의동: 담장을 서쪽으로 넓혀 입구 기준 왼쪽(서쪽)에 둬요. 떼어 놓으려면 false
  const LECTURE_HALL = true;
  // 명상실: 동쪽 채(옛 다실 · 휴게실)를 옛 강의실 자리까지 넓힌 한 칸 큰 방
  // 서쪽 반은 명상실, 동쪽 반은 요가실 (가운데 벽 DIV, 문 있음)
  const MED = { x0: 18.2, x1: 42.2, z0: -7.8, z1: 8.8, outer: 43.0, door: [32.3, 34.2], div: 30.2 };
  const CUSHIONS = []; // 명상실 방석 4 x 4, 북쪽(병풍)을 봐요
  [21.2, 23.4, 25.6, 27.8].forEach(function (x) { [-3.6, -0.8, 2.0, 4.8].forEach(function (z) { CUSHIONS.push([x, z]); }); });
  const MATS = []; // 요가실 매트 4 x 4, 동쪽(선생)을 봐요
  [31.7, 33.9, 36.1, 38.3].forEach(function (x) { [-5.4, -1.8, 1.8, 5.4].forEach(function (z) { MATS.push([x, z]); }); });
  const TEACHER_MAT = [40.9, 0];
  const HALL = { x0: 27.2 + HDX, x1: 42.8 + HDX, z0: -20.2, z1: 3.8, top: 9, low: 0.3, rows: 10, row0: -13, rowD: 1.4, rowH: 0.3 };
  const INDOOR = []; // 실내를 밝히는 구역 [x0, z0, x1, z1, 높이]
  const HEATERS = []; // 적외선 온열기 { x, y, z, on }
  const HERBS = []; // 탕전실 탕약기 (훔쳐먹기) { box }
  // 담장 안 북동쪽(진료동 · 치료실 동쪽, 명상실 북쪽) 정원 미로. 한가운데 골
  const MAZE = { x0: 22, z0: -46, nx: 11, nz: 17, s: 2, gx: 33, gz: -29 };
  const POND = { x0: -18, x1: 18, z0: -46, z1: -26 }; // 누각 연못
  const PAV = { x0: -8, x1: 8, z0: -40, z1: -30, base: 0.6, up: 3.25, top: 7.2 }; // 누각

  function buildWorld() {
    const b = WORLD;

    /* ---- 자주 쓰는 가구 ---- */
    function chair(x, y, z, rot) {
      const m = M.chain(M.T(x, y, z), M.RY(rot));
      const part = (cx, cy, cz, sx, sy, sz, color) => b.add(GEO.rounded, M.chain(m, M.T(cx, cy, cz), M.S(sx, sy, sz)), color);
      part(0, 0.425, 0, 0.48, 0.11, 0.46, C.wood);
      part(0, 0.8, -0.21, 0.48, 0.5, 0.10, C.wood);
      [[-0.2, -0.19], [0.2, -0.19], [-0.2, 0.19], [0.2, 0.19]].forEach(function (p) {
        part(p[0], 0.22, p[1], 0.085, 0.45, 0.085, C.woodDark);
      });
    }
    function bench(x0, x1, z, y) {
      roundedUp(b, x0, x1, z - 0.22, z + 0.22, y + 0.34, y + 0.47, C.woodLight);
      [x0 + 0.1, x1 - 0.1].forEach(function (x) {
        roundedUp(b, x - 0.065, x + 0.065, z - 0.18, z + 0.18, y, y + 0.37, C.woodDark);
      });
      addBlock(x0, x1, z - 0.22, z + 0.22, null, y + 0.47); addFloor(x0, x1, z - 0.22, z + 0.22, y + 0.47, true);
    }
    function benchZ(x, z0, z1, y) {
      roundedUp(b, x - 0.22, x + 0.22, z0, z1, y + 0.34, y + 0.47, C.woodLight);
      [z0 + 0.1, z1 - 0.1].forEach(function (z) {
        roundedUp(b, x - 0.18, x + 0.18, z - 0.065, z + 0.065, y, y + 0.37, C.woodDark);
      });
      addBlock(x - 0.22, x + 0.22, z0, z1, null, y + 0.47); addFloor(x - 0.22, x + 0.22, z0, z1, y + 0.47, true);
    }
    // 침상: 베개가 북쪽(z0)
    function bed(x, z0, z1, y) {
      roundedUp(b, x - 0.45, x + 0.45, z0, z1, y, y + 0.55, C.wood);
      roundedUp(b, x - 0.42, x + 0.42, z0 + 0.05, z1 - 0.05, y + 0.55, y + 0.68, C.sage);
      roundedUp(b, x - 0.3, x + 0.3, z0 + 0.07, z0 + 0.4, y + 0.68, y + 0.76, C.linen);
      addBlock(x - 0.45, x + 0.45, z0, z1, null, y + 0.68); addFloor(x - 0.45, x + 0.45, z0, z1, y + 0.68, true);
    }
    function curtain(x, z0, z1, y) {
      boxUp(b, x - 0.03, x + 0.03, z0, z1, y, y + 1.8, C.linen);
      boxUp(b, x - 0.04, x + 0.04, z0, z1 + 0.05, y + 1.8, y + 1.85, C.steel);
      addBlock(x - 0.05, x + 0.05, z0, z1);
    }
    function round(x, y, z) {
      cyl(b, x, y + 0.68, z, 0.5, 0.05, C.woodLight);
      cyl(b, x, y + 0.34, z, 0.07, 0.68, C.woodDark);
      cyl(b, x, y + 0.02, z, 0.28, 0.04, C.woodDark);
      cyl(b, x - 0.12, y + 0.76, z, 0.09, 0.12, C.white);
      cyl(b, x + 0.15, y + 0.74, z + 0.1, 0.045, 0.07, C.white);
      cyl(b, x + 0.12, y + 0.74, z - 0.14, 0.045, 0.07, C.white);
      addBlock(x - 0.5, x + 0.5, z - 0.5, z + 0.5, null, y + 0.75); addFloor(x - 0.5, x + 0.5, z - 0.5, z + 0.5, y + 0.75, true);
    }
    // 한지 등: 천장에 매달린 밝은 등
    function lamp(x, y, z, s) {
      s = s || 1;
      roundedUp(b, x - 0.01, x + 0.01, z - 0.01, z + 0.01, y, y + 0.6, C.woodDark);
      cyl(b, x, y - 0.02, z, 0.2 * s, 0.05, C.woodDark);
      ball(b, x, y - 0.28 * s, z, 0.43 * s, 0.56 * s, 0.43 * s, C.glow);
      cyl(b, x, y - 0.55 * s, z, 0.2 * s, 0.05, C.woodDark);
    }
    // 서랍 많은 약장. along: 벽을 따라 놓는 방향 'x' 또는 'z', face: 앞쪽 부호
    function cabinet(axis, at, a0, a1, y, h, face) {
      const d = 0.4, front = at + face * d;
      if (axis === 'x') roundedUp(b, a0, a1, Math.min(at, front), Math.max(at, front), y, y + h, C.woodDark);
      else roundedUp(b, Math.min(at, front), Math.max(at, front), a0, a1, y, y + h, C.woodDark);
      const n = Math.max(2, Math.round((a1 - a0) / 0.39)), w = (a1 - a0) / n;
      for (let r = 0; r < Math.floor((h - 0.2) / 0.36); r++) {
        for (let c = 0; c < n; c++) {
          const s0 = a0 + c * w + 0.03, s1 = a0 + (c + 1) * w - 0.03, y0 = y + 0.1 + r * 0.36, y1 = y0 + 0.32;
          if (axis === 'x') {
            roundedUp(b, s0, s1, front - (face > 0 ? 0 : 0.03), front + (face > 0 ? 0.03 : 0), y0, y1, shade(C.woodLight, (r + c) % 3 === 0 ? 0.91 : 0.84));
            cyl(b, (s0 + s1) / 2, (y0 + y1) / 2, front + face * 0.04, 0.025, 0.03, C.brass);
          } else {
            roundedUp(b, front - (face > 0 ? 0 : 0.03), front + (face > 0 ? 0.03 : 0), s0, s1, y0, y1, shade(C.woodLight, (r + c) % 3 === 0 ? 0.91 : 0.84));
            cyl(b, front + face * 0.04, (y0 + y1) / 2, (s0 + s1) / 2, 0.025, 0.03, C.brass);
          }
        }
      }
      if (axis === 'x') addBlock(a0, a1, Math.min(at, front) - 0.02, Math.max(at, front) + 0.02);
      else addBlock(Math.min(at, front) - 0.02, Math.max(at, front) + 0.02, a0, a1);
    }
    function bookshelf(axis, at, a0, a1, y, face, awards) {
      const front = at + face * 0.36;
      const lo = Math.min(at, front), hi = Math.max(at, front), mid = (lo + hi) / 2;
      if (axis === 'x') roundedUp(b, a0, a1, lo, hi, y, y + 2.1, C.woodDark); else roundedUp(b, lo, hi, a0, a1, y, y + 2.1, C.woodDark);
      // 트로피(금빛 컵)와 상패(나무판에 금빛 판)
      const award = (sc, yy, kind) => {
        const P = (u, v) => (axis === 'x' ? [u, v] : [v, u]); // u: 책장 길이 방향, v: 깊이
        if (kind === 0) {
          const q = P(sc, mid);
          box(b, q[0], yy + 0.07, q[1], 0.12, 0.06, 0.12, C.woodDark);
          cyl(b, q[0], yy + 0.15, q[1], 0.025, 0.12, C.brass);
          ball(b, q[0], yy + 0.27, q[1], 0.15, 0.14, 0.15, C.brass, 0.05);
          [-1, 1].forEach(function (k) { const h = P(sc + k * 0.085, mid); ball(b, h[0], yy + 0.28, h[1], 0.04, 0.07, 0.04, C.brass, 0.05); });
        } else {
          const q = P(sc, (hi + lo) / 2 + (face > 0 ? -0.06 : 0.06));
          const w = axis === 'x' ? [0.24, 0.3, 0.03] : [0.03, 0.3, 0.24];
          box(b, q[0], yy + 0.2, q[1], w[0], w[1], w[2], C.wood);
          const g = P(sc, (hi + lo) / 2 + (face > 0 ? -0.04 : 0.04));
          box(b, g[0], yy + 0.22, g[1], axis === 'x' ? 0.16 : 0.01, 0.12, axis === 'x' ? 0.01 : 0.16, C.brass);
        }
      };
      for (let yy = y + 0.1; yy < y + 2.0; yy += 0.5) {
        for (let s = a0 + 0.05; s < a1 - 0.12; s += 0.13) {
          if (awards && rand() < 0.16 && s < a1 - 0.5) { award(s + 0.17, yy + 0.02, rand() < 0.5 ? 0 : 1); s += 0.3; continue; }
          const hgt = rr(0.28, 0.4), col = C.book[Math.floor(rand() * 5)];
          if (axis === 'x') roundedUp(b, s, s + 0.1, lo + 0.04, hi + 0.01, yy + 0.04, yy + 0.04 + hgt, col);
          else roundedUp(b, lo + 0.04, hi + 0.01, s, s + 0.1, yy + 0.04, yy + 0.04 + hgt, col);
        }
      }
      if (axis === 'x') addBlock(a0, a1, lo - 0.02, hi + 0.02); else addBlock(lo - 0.02, hi + 0.02, a0, a1);
    }
    function planks(x0, x1, z0, z1, y, alongX) {
      x0 += 0.01; x1 -= 0.01; z0 += 0.01; z1 -= 0.01;
      if (alongX) {
        for (let z = z0; z < z1 - 0.01; z += 0.42) boxUp(b, x0, x1, z + 0.01, Math.min(z1, z + 0.41), y, y + 0.012, shade(C.maru, rr(0.94, 1.06)));
      } else {
        for (let x = x0; x < x1 - 0.01; x += 0.42) boxUp(b, x + 0.01, Math.min(x1, x + 0.41), z0, z1, y, y + 0.012, shade(C.maru, rr(0.94, 1.06)));
      }
    }
    function stepUp(x0, x1, z0, z1, h) {
      boxUp(b, x0, x1, z0, z1, 0, h, C.stone, 0.05);
      addFloor(x0, x1, z0, z1, h);
    }
    function post(x, z, y0, y1) {
      cyl(b, x, (y0 + y1) / 2, z, 0.13, y1 - y0, C.wood);
      cyl(b, x, y0 / 2, z, 0.2, y0, C.stoneDark);
      addBlock(x - 0.15, x + 0.15, z - 0.15, z + 0.15);
    }
    function bell(x, y, z) {
      boxUp(b, x - 0.01, x + 0.01, z - 0.01, z + 0.01, y, y + 0.6, C.woodDark);
      cyl(b, x, y - 0.07, z, 0.085, 0.16, C.bronze);
      ball(b, x, y + 0.02, z, 0.17, 0.08, 0.17, C.bronze);
      box(b, x, y - 0.33, z, 0.03, 0.2, 0.12, C.bronze);
    }

    /* ---- 땅 ---- */
    box(b, 11, -0.1, 0, 240, 0.2, 240, C.grass);
    for (let i = 0; i < 200; i++) {
      const x = rr(-60, 80), z = rr(-60, 60);
      if (x > FENCE.x0 - 1 && x < FENCE.x1 + 1 && z > FENCE.z0 - 1 && z < FENCE.z1 + 1) continue;
      box(b, x, 0.005, z, rr(1, 4), 0.01, rr(1, 4), rand() < 0.5 ? C.grass2 : shade(C.grass, 1.06), 0, rr(0, 3));
    }
    boxUp(b, FENCE.x0, FENCE.x1, FENCE.z0, FENCE.z1, 0, 0.03, C.grass);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2 + rr(-0.1, 0.1), r = rr(90, 110);
      ball(b, 11 + Math.cos(a) * r, -4, Math.sin(a) * r, rr(45, 65), rr(20, 32), rr(32, 48), rand() < 0.5 ? C.hill : C.hill2);
    }

    /* ---- 담장과 대문 ---- */
    function fence(axis, at, a0, a1) {
      const h0 = 0.95, h1 = 1.75;
      if (axis === 'x') {
        roundedUp(b, a0, a1, at - 0.25, at + 0.25, 0, h0, C.stone, 0.05);
        for (let s = a0; s < a1 - 0.1; s += 0.55) boxUp(b, s, Math.min(a1, s + 0.5), at - 0.27, at + 0.27, rr(0.1, 0.3), rr(0.5, 0.8), C.stoneDark, 0.1);
        roundedUp(b, a0, a1, at - 0.22, at + 0.22, h0, h1, C.plaster);
        addRoof(b, { axis: 'x', cx: (a0 + a1) / 2, cz: at, W: a1 - a0 + 0.2, D: 0.95, H: 0.28, base: h1, thick: 0.1 });
        addBlock(a0, a1, at - 0.3, at + 0.3, null, h1 + 0.28);
        addFloor(a0, a1, at - 0.3, at + 0.3, h1 + 0.28, true);
      } else {
        roundedUp(b, at - 0.25, at + 0.25, a0, a1, 0, h0, C.stone, 0.05);
        for (let s = a0; s < a1 - 0.1; s += 0.55) boxUp(b, at - 0.27, at + 0.27, s, Math.min(a1, s + 0.5), rr(0.1, 0.3), rr(0.5, 0.8), C.stoneDark, 0.1);
        roundedUp(b, at - 0.22, at + 0.22, a0, a1, h0, h1, C.plaster);
        addRoof(b, { axis: 'z', cx: at, cz: (a0 + a1) / 2, W: a1 - a0 + 0.2, D: 0.95, H: 0.28, base: h1, thick: 0.1 });
        addBlock(at - 0.3, at + 0.3, a0, a1, null, h1 + 0.28);
        addFloor(at - 0.3, at + 0.3, a0, a1, h1 + 0.28, true);
      }
    }
    const GZ = FENCE.z1;
    fence('x', FENCE.z0, FENCE.x0, FENCE.x1);
    fence('z', FENCE.x0, FENCE.z0, GZ);
    fence('z', FENCE.x1, FENCE.z0, GZ);
    fence('x', GZ, FENCE.x0, -1.6);
    fence('x', GZ, 1.6, FENCE.x1);
    [-1.5, 1.5].forEach(function (x) {
      cyl(b, x, 1.4, GZ, 0.16, 2.8, C.wood);
      addBlock(x - 0.2, x + 0.2, GZ - 0.2, GZ + 0.2);
    });
    boxUp(b, -1.6, 1.6, GZ - 0.15, GZ + 0.15, 2.55, 2.75, C.wood);
    boxUp(b, -1.5, 1.5, GZ - 0.1, GZ + 0.1, 0, 0.12, C.stoneDark);
    addRoof(b, { axis: 'x', cx: 0, cz: GZ, W: 4.4, D: 2.2, H: 0.75, base: 2.8, lift: 0.18, thick: 0.12 });
    hyunpan(b, '하니뫼한의원', 0, 2.3, GZ + 0.16, '+z', 2.8, 0.62);
    addCamWall(-2.4, 2.4, 2.4, 3.8, GZ - 1.2, GZ + 1.2);
    box(b, -1.85, 1.35, GZ + 0.55, 0.08, 2.3, 0.75, C.woodDark);
    box(b, 1.85, 1.35, GZ + 0.55, 0.08, 2.3, 0.75, C.woodDark);

    // 기존 디딤돌 바로 아래에 베이지 흙길을 깔아요.
    function path(x, z, dx, dz, length, y, width) {
      const geo = { pos: [], nor: [], idx: [], col: [] };
      const steps = Math.ceil(length * 2);
      for (let i = 0; i <= steps; i++) {
        const t = i / steps * length;
        const edge = Math.min(1, 0.5 + t * 2, 0.5 + (length - t) * 2);
        const half = width * (0.92 + Math.sin(t * 1.7) * 0.08) * edge;
        const bend = Math.sin(t * 0.84) * 0.12;
        for (let j = 0; j < 4; j++) {
          const across = [-1, -0.74, 0.74, 1][j] * half + bend;
          geo.pos.push(x + dx * t - dz * across, y, z + dz * t + dx * across);
          geo.nor.push(0, 1, 0);
          geo.col.push(...(j === 0 || j === 3 ? C.grass : C.sand));
          if (i < steps && j < 3) {
            const k = i * 4 + j;
            geo.idx.push(k, k + 1, k + 5, k, k + 5, k + 4);
          }
        }
      }
      b.add(geo, M.ident());
    }
    path(0, GZ + 5.9, 0, -1, 5.9, 0.015, 1.09);
    path(0, GZ, 0, -1, GZ + 9.55, 0.034, 1.14);
    path(-0.74, 13.7, -1, 0, 6.2, 0.037, 0.66);
    path(0.75, 10.2, 1, 0, 32.5, 0.037, 0.72);

    /* ---- 디딤돌 길 ---- */
    for (let z = GZ + 5.2, i = 0; z > GZ + 0.6; z -= 0.95, i++) cyl(b, (i % 2 ? 0.15 : -0.15), 0.05, z, rr(0.34, 0.4), 0.06, C.stone, 0.08);
    for (let z = GZ - 0.8, i = 0; z > -8.4; z -= 0.95, i++) cyl(b, (i % 2 ? 0.15 : -0.15), 0.05, z, rr(0.3, 0.36), 0.06, C.stone, 0.08);
    for (let x = -1.2, i = 0; x > -6.6; x -= 0.95, i++) cyl(b, x, 0.05, 13.7 + (i % 2 ? 0.12 : -0.12), rr(0.28, 0.33), 0.06, C.stone, 0.08);
    for (let x = 1.2, i = 0; x < 33; x += 0.95, i++) cyl(b, x, 0.05, 10.2 + (i % 2 ? 0.12 : -0.12), rr(0.28, 0.33), 0.06, C.stone, 0.08);

    /* ==== 안채 (북쪽): 진료실 · 상담실 · 접수 대기 · 치료실 1 · 치료실 2 ==== */
    const RZ0 = -21.2, RZ1 = -13.6, CZ1 = -10.0; // 방 뒤 벽, 방 앞 벽, 마루 복도 앞
    boxUp(b, -17, 17, -22, -9.6, 0, 0.5, C.stone, 0.03);
    for (let x = -17; x < 17; x += 0.9) boxUp(b, x, x + 0.86, -9.63, -9.57, 0.08, 0.42, C.stoneDark, 0.1);
    addFloor(-17, 17, -22, -9.6, 0.5);
    addFloor(-16.6, 16.6, -21.6, CZ1, FLOOR);
    boxUp(b, -16.6, 16.6, -21.6, CZ1, 0.5, FLOOR, C.maru);
    planks(-16.6, 16.6, RZ1, CZ1, FLOOR, false);           // 넓은 마루 복도
    boxUp(b, -16, -4.8, RZ0, RZ1, FLOOR, FLOOR + 0.015, C.jangpan);
    boxUp(b, 4.8, 16, RZ0, RZ1, FLOOR, FLOOR + 0.015, C.jangpan);
    planks(-4.8, 4.8, RZ0, RZ1, FLOOR, true);               // 대청
    wallX(b, RZ0, -16, 16, FLOOR, WALL_TOP, { gaps: [GALLERY.door] });
    wallZ(b, -16, RZ0, RZ1, FLOOR, WALL_TOP);
    wallZ(b, 16, RZ0, RZ1, FLOOR, WALL_TOP);
    [-10.4, -4.8, 4.8, 10.4].forEach(function (x) { wallZ(b, x, RZ0, RZ1, FLOOR, WALL_TOP, { th: 0.14 }); });
    wallX(b, RZ1, -16, -4.8, FLOOR, WALL_TOP, { lattice: true, gaps: [[-13.9, -12.5], [-8.3, -6.9]] });
    wallX(b, RZ1, 4.8, 16, FLOOR, WALL_TOP, { lattice: true, gaps: [[6.9, 8.3], [12.5, 13.9]] });
    [-16, -13, -10, -7, -4, -1.6, 1.6, 4, 7, 10, 13, 16].forEach(function (x) { post(x, -10.15, 0.5, WALL_TOP); });
    [[-1.4, 1.4], [-9.6, -8.0], [8.0, 9.6]].forEach(function (s) { stepUp(s[0], s[1], -9.6, -8.95, 0.28); });
    [-15.2, -14.4, 14.4, 15.2].forEach(function (x) {
      boxUp(b, x - 0.01, x + 0.01, -10.1, -10.08, 2.9, WALL_TOP - 0.2, C.woodDark);
      ball(b, x, 2.75, -10.09, 0.24, 0.42, 0.24, C.herb, 0.1);
    });
    bell(-17.35, 3.35, -9.2);
    bell(17.35, 3.35, -9.2);
    const northRoof = ROOF('north', -17.5, 17.5, -22.5, -9.0);
    boxUp(northRoof, -16.8, 16.8, -10.27, -10.03, WALL_TOP - 0.2, WALL_TOP, C.wood);
    addRoof(northRoof, { axis: 'x', cx: 0, cz: -15.75, W: 35.4, D: 13.8, H: 3.3, base: WALL_TOP + 0.05, lift: 0.6 });
    INDOOR.push([-16.6, -21.6, 16.6, CZ1, WALL_TOP]);

    // 원장실 (대표한의사)
    hyunpan(b, '원장실', -13.2, WALL_TOP - 0.26, RZ1 + 0.12, '+z', 1.3);
    boxUp(b, -14.0, -12.4, -19.3, -18.6, FLOOR + 0.72, FLOOR + 0.78, C.woodDark);
    boxUp(b, -13.95, -13.8, -19.25, -18.65, FLOOR, FLOOR + 0.72, C.woodDark);
    boxUp(b, -12.6, -12.45, -19.25, -18.65, FLOOR, FLOOR + 0.72, C.woodDark);
    boxUp(b, -13.8, -12.6, -19.25, -19.2, FLOOR + 0.3, FLOOR + 0.72, C.woodDark);
    addBlock(-14.0, -12.4, -19.3, -18.6, null, FLOOR + 0.78); addFloor(-14.0, -12.4, -19.3, -18.6, FLOOR + 0.78, true);
    box(b, -13.2, FLOOR + 0.83, -18.85, 0.28, 0.09, 0.14, C.sage);
    box(b, -13.65, FLOOR + 0.8, -19.05, 0.32, 0.02, 0.24, C.white);
    cyl(b, -12.65, FLOOR + 0.83, -19.0, 0.05, 0.09, C.white);
    chair(-13.2, FLOOR, -19.7, 0);
    chair(-13.2, FLOOR, -18.1, Math.PI);
    // 책장: 서쪽 벽 두 짝, 뒤 벽 한 줄 (책 사이 트로피 · 상패)
    bookshelf('z', -15.92, -20.9, -17.6, FLOOR, 1, true);
    bookshelf('z', -15.92, -17.5, -15.0, FLOOR, 1, true);
    bookshelf('x', -21.12, -15.5, -11.0, FLOOR, 1, true);
    // 붉은 무늬 깔개
    roundedUp(b, -14.6, -11.8, -20.2, -17.4, FLOOR + 0.015, FLOOR + 0.025, [0.62, 0.22, 0.2], 0.01);
    roundedUp(b, -14.4, -12.0, -20.0, -17.6, FLOOR + 0.025, FLOOR + 0.03, [0.82, 0.62, 0.3], 0.01);
    roundedUp(b, -14.25, -12.15, -19.85, -17.75, FLOOR + 0.03, FLOOR + 0.035, [0.62, 0.22, 0.2], 0.01);
    // 동쪽 벽: 유명인과 찍은 사진 액자 (두 사람이 나란히)
    for (let i = 0; i < 5; i++) {
      const z = -20.4 + i * 1.25, y = FLOOR + 1.55 + (i % 2) * 0.35, xw = -10.4 - 0.08;
      boxUp(b, xw - 0.04, xw, z - 0.32, z + 0.32, y - 0.25, y + 0.25, C.brass);
      boxUp(b, xw - 0.05, xw - 0.04, z - 0.27, z + 0.27, y - 0.2, y + 0.2, [0.72, 0.84, 0.92]);
      [-0.11, 0.11].forEach(function (dz, k) {
        const cl = [[0.25, 0.25, 0.3], [0.85, 0.45, 0.35], [0.4, 0.55, 0.8], [0.9, 0.8, 0.4], [0.3, 0.5, 0.35]][(i + k * 2) % 5];
        boxUp(b, xw - 0.06, xw - 0.05, z + dz - 0.07, z + dz + 0.07, y - 0.2, y - 0.02, cl);
        ball(b, xw - 0.06, y + 0.06, z + dz, 0.02, 0.11, 0.1, SKIN, 0.02);
        ball(b, xw - 0.065, y + 0.11, z + dz, 0.02, 0.06, 0.1, [0.15, 0.12, 0.1], 0.02);
      });
    }
    // 추나 침대 (동쪽 벽 쪽, 머리 북쪽): 마디 나뉜 가죽 쿠션, 은빛 다리
    (function () {
      const x0 = -11.65, x1 = -10.95, z0 = -20.8, z1 = -18.7, top = FLOOR + 0.68;
      boxUp(b, x0 + 0.1, x1 - 0.1, z0 + 0.15, z1 - 0.15, FLOOR + 0.12, FLOOR + 0.2, [0.7, 0.72, 0.74]);
      [[z0 + 0.2], [z1 - 0.2]].forEach(function (q) { boxUp(b, x0 + 0.15, x1 - 0.15, q[0] - 0.06, q[0] + 0.06, FLOOR, top - 0.12, [0.7, 0.72, 0.74]); });
      [[z0, z0 + 0.42], [z0 + 0.46, z0 + 1.05], [z0 + 1.09, z0 + 1.5], [z0 + 1.54, z1]].forEach(function (q, i) {
        roundedUp(b, x0, x1, q[0], q[1], top - 0.12, top - (i === 1 ? 0.02 : 0), [0.36, 0.14, 0.14], 0.03);
      });
      box(b, (x0 + x1) / 2, top + 0.005, z0 + 0.2, 0.12, 0.01, 0.12, [0.15, 0.06, 0.06]); // 얼굴 구멍
      addBlock(x0, x1, z0, z1, null, top);
      addFloor(x0, x1, z0, z1, top, true);
    })();
    // 초음파 장비: 바퀴 달린 받침, 기둥, 조작판, 화면, 탐촉자
    (function () {
      const x = -11.3, z = -17.9;
      boxUp(b, x - 0.3, x + 0.3, z - 0.3, z + 0.3, FLOOR + 0.06, FLOOR + 0.16, C.white);
      [[-0.25, -0.25], [0.25, -0.25], [-0.25, 0.25], [0.25, 0.25]].forEach(function (w) { ball(b, x + w[0], FLOOR + 0.04, z + w[1], 0.07, 0.07, 0.07, C.dark, 0.02); });
      boxUp(b, x - 0.08, x + 0.08, z - 0.08, z + 0.08, FLOOR + 0.16, FLOOR + 0.85, [0.85, 0.87, 0.9]);
      roundedUp(b, x - 0.28, x + 0.22, z - 0.3, z + 0.3, FLOOR + 0.85, FLOOR + 0.95, C.white, 0.02);
      boxUp(b, x - 0.2, x + 0.1, z - 0.22, z + 0.22, FLOOR + 0.95, FLOOR + 0.97, [0.3, 0.34, 0.4]);
      boxUp(b, x + 0.12, x + 0.18, z - 0.3, z + 0.3, FLOOR + 1.0, FLOOR + 1.42, C.dark);
      boxUp(b, x + 0.11, x + 0.12, z - 0.26, z + 0.26, FLOOR + 1.04, FLOOR + 1.38, [0.2, 0.22, 0.26]);
      ball(b, x + 0.105, FLOOR + 1.18, z, 0.01, 0.2, 0.28, [0.6, 0.62, 0.64], 0.02); // 화면 속 부채꼴 영상
      cyl(b, x - 0.25, FLOOR + 0.98, z + 0.24, 0.03, 0.12, [0.85, 0.87, 0.9]);
      cyl(b, x - 0.25, FLOOR + 1.08, z + 0.24, 0.025, 0.08, C.dark);
      addBlock(x - 0.32, x + 0.32, z - 0.32, z + 0.32, null, FLOOR + 1.42);
    })();
    // 구석: 골프 가방과 골프채
    (function () {
      const x = -15.35, z = -14.25;
      cyl(b, x, FLOOR + 0.5, z, 0.17, 1.0, [0.2, 0.32, 0.26]);
      cyl(b, x, FLOOR + 0.98, z, 0.18, 0.06, C.brass);
      cyl(b, x, FLOOR + 0.4, z, 0.18, 0.08, C.white);
      [[-0.07, -0.05], [0.06, -0.06], [0.0, 0.07], [0.08, 0.05]].forEach(function (o, i) {
        cyl(b, x + o[0], FLOOR + 1.15 + i * 0.04, z + o[1], 0.012, 0.35, [0.78, 0.8, 0.82]);
        ball(b, x + o[0], FLOOR + 1.34 + i * 0.04, z + o[1], 0.08, 0.06, 0.06, i % 2 ? [0.7, 0.72, 0.74] : [0.2, 0.2, 0.22], 0.02);
      });
      addBlock(x - 0.2, x + 0.2, z - 0.2, z + 0.2);
    })();
    // 구석: 게임기 (낮은 장, 흰 게임기, 손잡이, 작은 화면)
    (function () {
      const x0 = -12.0, x1 = -10.6, z0 = -14.2, z1 = -13.75;
      roundedUp(b, x0, x1, z0, z1, FLOOR, FLOOR + 0.45, C.woodDark, 0.02);
      boxUp(b, x0 + 0.15, x0 + 0.27, z0 + 0.08, z0 + 0.38, FLOOR + 0.45, FLOOR + 0.82, [0.94, 0.94, 0.96]);
      boxUp(b, x0 + 0.2, x0 + 0.22, z0 + 0.08, z0 + 0.38, FLOOR + 0.45, FLOOR + 0.82, C.dark);
      ball(b, x0 + 0.6, FLOOR + 0.48, z0 + 0.22, 0.2, 0.06, 0.12, [0.95, 0.95, 0.97], 0.02);
      [-0.06, 0.06].forEach(function (d) { ball(b, x0 + 0.6 + d, FLOOR + 0.51, z0 + 0.2, 0.03, 0.02, 0.03, C.dark, 0.02); });
      boxUp(b, x0 + 0.5, x1 - 0.1, z0 + 0.2, z0 + 0.26, FLOOR + 0.45, FLOOR + 0.5, C.dark);
      boxUp(b, x0 + 0.45, x1 - 0.05, z0 + 0.2, z0 + 0.25, FLOOR + 0.5, FLOOR + 1.1, C.dark);
      boxUp(b, x0 + 0.48, x1 - 0.08, z0 + 0.195, z0 + 0.2, FLOOR + 0.53, FLOOR + 1.07, [0.25, 0.4, 0.6]);
      addBlock(x0, x1, z0, z1, null, FLOOR + 1.1);
    })();
    pot(b, -15.4, FLOOR, -20.75, 1.0);
    lamp(-13.2, WALL_TOP - 0.3, -17.0, 1.1);
    lamp(-15.0, WALL_TOP - 0.35, -19.5, 0.7);
    lamp(-11.4, WALL_TOP - 0.35, -19.5, 0.7);

    // 상담실
    hyunpan(b, '상담실', -7.6, WALL_TOP - 0.26, RZ1 + 0.12, '+z');
    round(-7.6, FLOOR, -17.6);
    chair(-7.6, FLOOR, -18.55, 0);
    chair(-7.6, FLOOR, -16.65, Math.PI);
    cabinet('x', -21.1, -9.6, -5.6, FLOOR, 1.5, 1);
    pot(b, -10.0, FLOOR, -14.1, 0.9);
    pot(b, -5.2, FLOOR, -14.1, 0.9);
    lamp(-7.6, WALL_TOP - 0.3, -17.4);

    // 대청: 접수 · 대기
    hyunpan(b, '접수 · 대기', 0, WALL_TOP - 0.45, -10.03, '+z', 1.9);
    boxUp(b, -1.8, 1.8, -19.6, -19.0, FLOOR, FLOOR + 1.05, C.wood);
    boxUp(b, -1.9, 1.9, -19.7, -18.9, FLOOR + 1.05, FLOOR + 1.12, C.woodLight);
    for (let x = -1.65; x < 1.7; x += 0.45) boxUp(b, x, x + 0.03, -18.99, -18.97, FLOOR + 0.1, FLOOR + 0.98, C.woodDark);
    addBlock(-1.9, 1.9, -19.7, -18.9, null, FLOOR + 1.12); addFloor(-1.9, 1.9, -19.7, -18.9, FLOOR + 1.12, true);
    box(b, 1.0, FLOOR + 1.3, -19.4, 0.45, 0.32, 0.04, C.dark);
    box(b, 1.0, FLOOR + 1.14, -19.35, 0.12, 0.06, 0.12, C.dark);
    cyl(b, -1.4, FLOOR + 1.2, -19.3, 0.08, 0.14, C.clay);
    ball(b, -1.4, FLOOR + 1.38, -19.3, 0.26, 0.24, 0.26, C.leaf2);
    cabinet('x', -21.1, -4.4, -1.8, FLOOR, 1.9, 1);
    chair(-0.3, FLOOR, -20.35, 0);
    pot(b, 4.35, FLOOR, -20.8, 0.9);
    // 진료명단 판 (서쪽 벽)
    boxUp(b, QBOARD.x - 0.06, QBOARD.x - 0.005, QBOARD.z - QBOARD.w / 2 - 0.07, QBOARD.z + QBOARD.w / 2 + 0.07, QBOARD.y0 - 0.07, QBOARD.y1 + 0.07, C.woodDark);
    bench(-4.2, -2.4, -16.4, FLOOR);
    bench(2.4, 4.2, -16.4, FLOOR);
    bench(-4.2, -2.4, -14.8, FLOOR);
    bench(2.4, 4.2, -14.8, FLOOR);
    pot(b, -4.35, FLOOR, -18.2, 1.0);
    pot(b, 4.35, FLOOR, -18.2, 1.0);
    lamp(-2.2, WALL_TOP - 0.3, -17.2);
    lamp(2.2, WALL_TOP - 0.3, -17.2);
    // 복도 등
    [-13, -7, -1.6, 4, 10, 15].forEach(function (x) { lamp(x + 1.5, WALL_TOP - 0.25, -11.8, 0.8); });

    // 적외선 온열기: 침상 옆 기둥에서 팔이 뻗어 몸 위를 비춰요 (머리 부분은 켜고 끄며 따로 그려요)
    function heater(bx, chestZ, side) {
      const px = bx + side * 0.66, top = FLOOR + 1.85;
      ball(b, px, FLOOR + 0.045, chestZ, 0.72, 0.12, 0.67, C.steel);
      cyl(b, px, (FLOOR + top) / 2, chestZ, 0.05, top - FLOOR, C.steel);
      roundedUp(b, Math.min(px, bx + side * 0.12), Math.max(px, bx + side * 0.12), chestZ - 0.03, chestZ + 0.03, top - 0.05, top + 0.01, C.steel);
      addBlock(px - 0.2, px + 0.2, chestZ - 0.2, chestZ + 0.2);
      HEATERS.push({ x: bx + side * 0.12, px, y: top - 0.12, z: chestZ, on: false });
    }
    // 뒷줄: 베개가 북쪽 벽, 앞줄: 베개가 가운데 통로 쪽(북쪽)
    const BACK = [-21.0, -19.0], FRONT = [-16.6, -14.6];
    // 치료실 1
    hyunpan(b, '치료실 1', 7.6, WALL_TOP - 0.26, RZ1 + 0.12, '+z');
    [5.9, 7.6, 9.3].forEach(function (x) { bed(x, BACK[0], BACK[1], FLOOR); heater(x, -20.25, x > 9 ? 1 : -1); });
    [5.9, 9.3].forEach(function (x) { bed(x, FRONT[0], FRONT[1], FLOOR); heater(x, -15.85, x > 9 ? 1 : -1); });
    [6.75, 8.45].forEach(function (x) { curtain(x, -21.05, -20.75, FLOOR); });
    pot(b, 10.05, FLOOR, -13.95, 0.8);
    lamp(7.6, WALL_TOP - 0.3, -17.8);

    // 치료실 2
    hyunpan(b, '치료실 2', 13.2, WALL_TOP - 0.26, RZ1 + 0.12, '+z');
    [11.3, 13.2, 15.1].forEach(function (x) { bed(x, BACK[0], BACK[1], FLOOR); heater(x, -20.25, x > 14 ? -1 : 1); });
    [11.3, 15.1].forEach(function (x) { bed(x, FRONT[0], FRONT[1], FLOOR); heater(x, -15.85, x > 14 ? -1 : 1); });
    [12.25, 14.15].forEach(function (x) { curtain(x, -21.05, -20.75, FLOOR); });
    lamp(13.2, WALL_TOP - 0.3, -17.8);

    /* ==== 서쪽 채: 탕전실 · 약재실 ==== */
    function wing(side, wide) {
      // side -1: 서쪽, 1: 동쪽. 방은 바깥쪽, 마루 복도는 마당 쪽. wide 면 바깥으로 길게 (명상실)
      const s = side, X = (v) => v * s;
      const OUT = wide ? MED.outer : 23, ROOMW = wide ? MED.x1 : 22.2;
      const bx0 = Math.min(X(OUT), X(15.4)), bx1 = Math.max(X(OUT), X(15.4));
      boxUp(b, bx0, bx1, -8.4, 9.4, 0, 0.5, C.stone, 0.03);
      for (let z = -8.4; z < 9.4; z += 0.9) boxUp(b, X(15.43) - 0.03, X(15.43) + 0.03, z, z + 0.86, 0.08, 0.42, C.stoneDark, 0.1);
      addFloor(bx0, bx1, -8.4, 9.4, 0.5);
      const fx0 = Math.min(X(ROOMW + 0.4), X(15.8)), fx1 = Math.max(X(ROOMW + 0.4), X(15.8));
      addFloor(fx0, fx1, -8.0, 9.0, FLOOR);
      boxUp(b, fx0, fx1, -8.0, 9.0, 0.5, FLOOR, C.maru);
      const cx0 = Math.min(X(18.2), X(15.8)), cx1 = Math.max(X(18.2), X(15.8));
      planks(cx0, cx1, -8.0, 9.0, FLOOR, true);
      const rx0 = Math.min(X(ROOMW), X(18.2)), rx1 = Math.max(X(ROOMW), X(18.2));
      wallZ(b, X(ROOMW), -7.8, 8.8, FLOOR, WALL_TOP);
      wallX(b, -7.8, rx0, rx1, FLOOR, WALL_TOP);
      wallX(b, 8.8, rx0, rx1, FLOOR, WALL_TOP, wide ? { lattice: true, gaps: [MED.door] } : undefined);
      if (wide) stepUp(MED.door[0], MED.door[1], 9.4, 10.05, 0.28);
      else wallX(b, 1.0, rx0, rx1, FLOOR, WALL_TOP, { th: 0.14 });
      wallZ(b, X(18.2), -7.8, 8.8, FLOOR, WALL_TOP, { lattice: true, gaps: [[-3.6, -2.2], [4.2, 5.6]] });
      [-7.9, -4.6, -1.2, 2.2, 6.6, 8.9].forEach(function (z) { post(X(15.95), z, 0.5, WALL_TOP); });
      [[-3.7, -2.1], [3.6, 5.2]].forEach(function (z) {
        stepUp(Math.min(X(15.4), X(14.75)), Math.max(X(15.4), X(14.75)), z[0], z[1], 0.28);
      });
      const RE = wide ? MED.outer + 1 : 24;
      const r = ROOF(s < 0 ? 'west' : 'east', Math.min(X(RE), X(15)), Math.max(X(RE), X(15)), -9, 10);
      boxUp(r, X(15.95) - 0.12, X(15.95) + 0.12, -8.2, 9.2, WALL_TOP - 0.2, WALL_TOP, C.wood);
      if (wide) addRoof(r, { axis: 'x', cx: (15 + RE) / 2, cz: 0.5, W: RE - 15 + 0.6, D: 18.6, H: 3.6, base: WALL_TOP + 0.05, lift: 0.5 });
      else addRoof(r, { axis: 'z', cx: X(19.2), cz: 0.5, W: 18.6, D: 8.6, H: 2.7, base: WALL_TOP + 0.05, lift: 0.45 });
      INDOOR.push([fx0, -8.0, fx1, 9.0, WALL_TOP]);
      [-5.5, -1.0, 3.0, 7.0].forEach(function (z) { lamp(X(17.0), WALL_TOP - 0.25, z, 0.8); });
      return { rx0, rx1 };
    }
    wing(-1);
    boxUp(b, -22.2, -18.2, -7.8, 1.0, FLOOR, FLOOR + 0.015, C.earthFloor);
    boxUp(b, -22.2, -18.2, 1.0, 8.8, FLOOR, FLOOR + 0.015, C.jangpan);
    hyunpan(b, '탕전실', -18.2 + 0.12, WALL_TOP - 0.26, -2.9, '+x');
    [-6.6, -4.8, -3.0].forEach(function (z, i) {
      boxUp(b, -22.1, -21.2, z - 0.45, z + 0.45, FLOOR, FLOOR + 0.65, C.brick, 0.06);
      boxUp(b, -21.22, -21.18, z - 0.18, z + 0.18, FLOOR + 0.1, FLOOR + 0.35, C.fire);
      addBlock(-22.15, -21.15, z - 0.5, z + 0.5);
      HERBS.push({ box: [-22.15, -21.15, FLOOR, FLOOR + 1.3, z - 0.5, z + 0.5] });
      ball(b, -21.65, FLOOR + 0.92, z, 0.6, 0.55, 0.6, C.clay);
      cyl(b, -21.65, FLOOR + 1.2, z, 0.16, 0.08, shade(C.clay, 0.85));
      steamSources.push([-21.65, FLOOR + 1.28, z]);
    });
    [-0.9, 0.1].forEach(function (z) {
      boxUp(b, -22.1, -21.3, z - 0.4, z + 0.4, FLOOR, FLOOR + 1.3, C.steel);
      cyl(b, -21.7, FLOOR + 1.4, z, 0.25, 0.2, shade(C.steel, 0.9));
      box(b, -21.28, FLOOR + 0.9, z, 0.02, 0.2, 0.3, C.dark);
      addBlock(-22.15, -21.25, z - 0.45, z + 0.45);
      HERBS.push({ box: [-22.15, -21.25, FLOOR, FLOOR + 1.6, z - 0.45, z + 0.45] });
      steamSources.push([-21.7, FLOOR + 1.55, z]);
    });
    boxUp(b, -19.6, -18.7, -7.5, -6.0, FLOOR + 0.8, FLOOR + 0.86, C.woodLight);
    [[-19.55, -7.45], [-18.75, -7.45], [-19.55, -6.05], [-18.75, -6.05]].forEach(function (p) {
      boxUp(b, p[0] - 0.03, p[0] + 0.03, p[1] - 0.03, p[1] + 0.03, FLOOR, FLOOR + 0.8, C.woodDark);
    });
    addBlock(-19.65, -18.65, -7.55, -5.95);
    cyl(b, -19.2, FLOOR + 0.92, -7.1, 0.14, 0.04, C.steel);
    for (let i = 0; i < 5; i++) ball(b, -19.4 + (i % 2) * 0.35, FLOOR + 0.97, -6.7 + Math.floor(i / 2) * 0.3, 0.2, 0.18, 0.2, C.herbs[i % 3]);
    lamp(-20.2, WALL_TOP - 0.3, -4.0);
    hyunpan(b, '약재실', -18.2 + 0.12, WALL_TOP - 0.26, 4.9, '+x');
    for (let z0 = 1.4; z0 < 8.2; z0 += 2.3) {
      boxUp(b, -22.1, -21.65, z0, z0 + 2.1, FLOOR, FLOOR + 2.1, C.woodDark);
      for (let y = FLOOR + 0.15; y < FLOOR + 2.0; y += 0.45) {
        boxUp(b, -22.1, -21.62, z0, z0 + 2.1, y, y + 0.04, C.wood);
        for (let z = z0 + 0.06; z < z0 + 2.0; z += 0.3) boxUp(b, -22.05, -21.7, z, z + 0.24, y + 0.04, y + 0.3, C.herbs[Math.floor(rand() * 3)]);
      }
      addBlock(-22.15, -21.6, z0, z0 + 2.1);
    }
    cabinet('x', 8.75, -21.4, -18.6, FLOOR, 1.5, -1);
    for (let i = 0; i < 5; i++) ball(b, -21.0 + i * 0.5, FLOOR + 0.3, 1.5, 0.45, 0.6, 0.42, C.sack, 0.08);
    addBlock(-21.3, -18.7, 1.2, 1.8);
    boxUp(b, -20.6, -19.6, 4.4, 5.4, FLOOR + 0.75, FLOOR + 0.8, C.woodLight);
    boxUp(b, -20.55, -19.65, 4.45, 5.35, FLOOR, FLOOR + 0.75, C.woodDark);
    cyl(b, -20.1, FLOOR + 0.86, 4.9, 0.2, 0.06, C.steel);
    cyl(b, -20.1, FLOOR + 0.98, 4.9, 0.03, 0.2, C.steel);
    addBlock(-20.65, -19.55, 4.35, 5.45);
    lamp(-20.2, WALL_TOP - 0.3, 4.9);

    /* ==== 동쪽 채: 명상실 · 요가실 (옛 다실 · 휴게실 + 옛 강의실 자리) ==== */
    wing(1, true);
    boxUp(b, MED.x0, MED.div, MED.z0, MED.z1, FLOOR, FLOOR + 0.015, C.jangpan);
    boxUp(b, MED.div, MED.x1, MED.z0, MED.z1, FLOOR, FLOOR + 0.015, C.maru);
    wallZ(b, MED.div, MED.z0, MED.z1, FLOOR, WALL_TOP, { th: 0.14, gaps: [[-1.0, 1.0]] });
    hyunpan(b, '명상실', 18.2 - 0.12, WALL_TOP - 0.26, -2.2, '-x');
    hyunpan(b, '요가실', 33.25, WALL_TOP - 0.26, MED.z1 + 0.12, '+z');
    // 명상실: 방석, 북쪽 병풍과 향 탁자
    CUSHIONS.forEach(function (c) {
      roundedUp(b, c[0] - 0.36, c[0] + 0.36, c[1] - 0.36, c[1] + 0.36, FLOOR + 0.015, FLOOR + 0.1, C.cushion, 0.02);
      roundedUp(b, c[0] - 0.08, c[0] + 0.08, c[1] - 0.08, c[1] + 0.08, FLOOR + 0.1, FLOOR + 0.11, shade(C.cushion, 0.8));
    });
    for (let i = 0; i < 6; i++) {
      const x0 = 21.0 + i * 1.2, dz = (i % 2) * 0.12;
      boxUp(b, x0, x0 + 1.18, -7.6 + dz, -7.46 + dz, FLOOR, FLOOR + 1.9, i % 2 ? C.woodLight : C.wood);
      boxUp(b, x0 + 0.1, x0 + 1.08, -7.46 + dz, -7.42 + dz, FLOOR + 0.25, FLOOR + 1.7, C.white);
    }
    addBlock(21.0, 28.2, -7.7, -7.2, FLOOR, FLOOR + 1.9);
    roundedUp(b, 24.0, 25.0, -6.4, -5.6, FLOOR, FLOOR + 0.34, C.woodDark);
    addBlock(24.0, 25.0, -6.4, -5.6, FLOOR, FLOOR + 0.34);
    addFloor(24.0, 25.0, -6.4, -5.6, FLOOR + 0.34, true);
    cyl(b, 24.5, FLOOR + 0.42, -6.0, 0.12, 0.16, C.stoneDark);
    [[19.2, -6.9], [29.4, -6.9], [29.4, 7.9]].forEach(function (q) { pot(b, q[0], FLOOR, q[1], 1.0); });
    [22.3, 26.7].forEach(function (x) { lamp(x, WALL_TOP - 0.3, -2.0, 0.9); lamp(x, WALL_TOP - 0.3, 3.4, 0.9); });
    // 요가실: 길쭉한 매트, 앞쪽 선생 매트, 동쪽 벽 거울
    MATS.concat([TEACHER_MAT]).forEach(function (m, i) {
      const col = i === MATS.length ? C.sage : [C.cushion, C.sage, [0.62, 0.7, 0.86]][i % 3];
      roundedUp(b, m[0] - 0.85, m[0] + 0.85, m[1] - 0.33, m[1] + 0.33, FLOOR + 0.015, FLOOR + 0.035, col, 0.01);
    });
    boxUp(b, MED.x1 - 0.1, MED.x1 - 0.04, -5.0, 5.0, FLOOR + 0.3, FLOOR + 2.6, C.woodDark);
    boxUp(b, MED.x1 - 0.12, MED.x1 - 0.1, -4.9, 4.9, FLOOR + 0.4, FLOOR + 2.5, [0.78, 0.86, 0.9]);
    [[31.0, -7.0], [41.4, -7.0], [41.4, 8.0]].forEach(function (q) { pot(b, q[0], FLOOR, q[1], 1.0); });
    // 명상실 지붕 위 왕 의자 (지붕과 같이 흐려지게 지붕 묶음에 넣어요)
    (function () {
      const R = THRONE, rb = ROOFS.find(function (o) { return o.name === 'east'; }).batch;
      boxUp(rb, R.x0, R.x1, R.z0, R.z1, R.top - 0.32, R.top, C.woodLight);
      [[R.x0 + 0.08, R.z0 + 0.08], [R.x1 - 0.08, R.z0 + 0.08], [R.x0 + 0.08, R.z1 - 0.08], [R.x1 - 0.08, R.z1 - 0.08]].forEach(function (q) {
        boxUp(rb, q[0] - 0.06, q[0] + 0.06, q[1] - 0.06, q[1] + 0.06, R.top - 0.9, R.top - 0.32, C.woodDark);
      });
      addFloor(R.x0, R.x1, R.z0, R.z1, R.top, true);
      // 용마루를 따라 올라서는 디딤판 (서 · 동)
      [[R.x0 - 0.45, R.x0], [R.x1, R.x1 + 0.45]].forEach(function (q) {
        boxUp(rb, q[0], q[1], R.cz - 0.4, R.cz + 0.4, R.top - 0.5, R.top - 0.19, C.woodDark);
        addFloor(q[0], q[1], R.cz - 0.4, R.cz + 0.4, R.top - 0.19, true);
      });
      // 왕 의자: 붉은 방석 · 높은 등받이 · 팔걸이 · 금빛 장식, 앞(서쪽)을 봐요
      const m = M.chain(M.T(R.cx, R.top, R.cz), M.RY(-Math.PI / 2));
      const part = (cx, cy, cz, sx, sy, sz, color) => rb.add(GEO.rounded, M.chain(m, M.T(cx, cy, cz), M.S(sx, sy, sz)), color);
      part(0, 0.06, 0, 1.0, 0.12, 0.9, C.brass);                 // 받침
      part(0, 0.3, 0, 0.78, 0.36, 0.7, C.woodDark);               // 몸통
      part(0, 0.52, 0.03, 0.68, 0.1, 0.6, C.cushion);             // 방석
      part(0, 1.05, -0.3, 0.8, 1.15, 0.12, C.woodDark);           // 등받이
      part(0, 1.0, -0.24, 0.56, 0.85, 0.03, C.cushion);           // 등받이 천
      part(0, 1.68, -0.3, 0.96, 0.14, 0.16, C.brass);             // 등받이 꼭대기
      part(0, 1.82, -0.3, 0.22, 0.2, 0.1, C.brass);
      [-1, 1].forEach(function (sd) {
        part(sd * 0.4, 0.7, 0.02, 0.1, 0.12, 0.66, C.brass);      // 팔걸이
        part(sd * 0.4, 0.58, 0.3, 0.1, 0.22, 0.1, C.woodDark);
        part(sd * 0.4, 1.6, -0.3, 0.12, 0.2, 0.14, C.brass);      // 등받이 귀
      });
      addBlock(R.cx - 0.35, R.cx + 0.35, R.cz - 0.45, R.cz + 0.45, R.top, R.top + 0.55);
    })();
    [33.0, 37.4].forEach(function (x) { lamp(x, WALL_TOP - 0.3, -2.6, 0.9); lamp(x, WALL_TOP - 0.3, 3.4, 0.9); });
    INDOOR.push([MED.x0, MED.z0, MED.x1, MED.z1, WALL_TOP]);
    /* ==== 별채: 쉼방 (마당 서남쪽) ==== */
    const AF = ANNEX_FLOOR, AT = ANNEX_TOP;
    boxUp(b, -15, -7.4, 10.6, 16.6, 0, 0.45, C.stone, 0.03);
    addFloor(-15, -7.4, 10.6, 16.6, 0.45);
    addFloor(-14.7, -7.7, 10.9, 16.3, AF);
    boxUp(b, -14.7, -7.7, 10.9, 16.3, 0.45, AF, C.maru);
    planks(-14.7, -7.7, 10.9, 16.3, AF, false);
    boxUp(b, -13.6, -8.4, 11.8, 15.4, AF, AF + 0.015, C.jangpan);
    wallX(b, 11.8, -13.6, -8.4, AF, AT, { lattice: true, gaps: [[-11.7, -10.3]] });
    wallX(b, 15.4, -13.6, -8.4, AF, AT);
    wallZ(b, -8.4, 11.8, 15.4, AF, AT, { lattice: true, gaps: [[13.0, 14.2]] });
    wallZ(b, -13.6, 11.8, 15.4, AF, AT, { lattice: true });
    [[-14.6, 11.0], [-12.7, 11.0], [-9.3, 11.0], [-7.8, 11.0], [-14.6, 16.2], [-7.8, 16.2], [-7.8, 12.6], [-7.8, 14.6]].forEach(function (p) { post(p[0], p[1], 0.45, AT); });
    stepUp(-11.8, -10.2, 10.0, 10.6, 0.25);
    stepUp(-7.4, -6.8, 13.0, 14.4, 0.25);
    // 요 두 채와 베개
    [-9.4, -11.0].forEach(function (x) {
      boxUp(b, x - 0.45, x + 0.45, 12.7, 14.9, AF, AF + 0.06, C.yo);
      boxUp(b, x - 0.3, x + 0.3, 14.5, 14.85, AF + 0.06, AF + 0.14, C.linen);
    });
    round(-12.7, AF, 13.6);
    chair(-12.7, AF, 12.7, 0);
    chair(-12.7, AF, 14.5, Math.PI);
    lamp(-11.0, AT - 0.3, 13.6);
    hyunpan(b, '별채 · 쉼방', -11.0, AT - 0.26, 11.8 - 0.12, '-z', 1.5);
    const annexRoof = ROOF('annex', -15.4, -7.0, 10.2, 17.0);
    addRoof(annexRoof, { axis: 'x', cx: -11.2, cz: 13.6, W: 8.6, D: 7.0, H: 2.2, base: AT + 0.05, lift: 0.45 });
    INDOOR.push([-14.7, 10.9, -7.7, 16.3, AT]);

    /* ==== 강의동 (입구 기준 왼쪽 · 서쪽 큰 건물) ==== */
    if (LECTURE_HALL) {
    const H = HALL;
    boxUp(b, H.x0 - 0.2, H.x1 + 0.2, H.z0 - 0.2, H.z1 + 0.2, 0, H.low, C.stone, 0.03);
    addFloor(H.x0, H.x1, H.z0, H.z1, H.low);
    boxUp(b, H.x0, H.x1, H.z0, H.z1, H.low, H.low + 0.015, C.maru);
    const ix0 = H.x0 + 0.2, ix1 = H.x1 - 0.2;
    // 무대
    const SZ0 = H.z0 + 0.2, SZ1 = -15.4, SH = 1.1;
    boxUp(b, ix0 + 0.6, ix1 - 0.6, SZ0, SZ1, H.low, SH, C.woodLight);
    planks(ix0 + 0.6, ix1 - 0.6, SZ0, SZ1, SH, false);
    boxUp(b, ix0 + 0.6, ix1 - 0.6, SZ1 - 0.06, SZ1, H.low, SH - 0.05, C.woodDark);
    addFloor(ix0 + 0.6, ix1 - 0.6, SZ0, SZ1, SH);
    [[ix0 + 0.7, ix0 + 1.9], [ix1 - 1.9, ix1 - 0.7]].forEach(function (s) {
      boxUp(b, s[0], s[1], SZ1, SZ1 + 0.4, H.low, 0.85, C.wood);
      addFloor(s[0], s[1], SZ1, SZ1 + 0.4, 0.85);
      boxUp(b, s[0], s[1], SZ1 + 0.4, SZ1 + 0.8, H.low, 0.58, C.wood);
      addFloor(s[0], s[1], SZ1 + 0.4, SZ1 + 0.8, 0.58);
    });
    // 강연대와 스크린
    boxUp(b, (34.6 + HDX), (35.4 + HDX), -17.2, -16.7, SH, SH + 1.1, C.woodDark);
    box(b, (35 + HDX), SH + 1.13, -16.95, 0.9, 0.06, 0.6, C.wood);
    addBlock((34.55 + HDX), (35.45 + HDX), -17.25, -16.65);
    boxUp(b, (30.0 + HDX), (40.0 + HDX), H.z0 + 0.12, H.z0 + 0.2, 2.3, 7.4, C.dark);
    boxUp(b, (30.15 + HDX), (39.85 + HDX), H.z0 + 0.2, H.z0 + 0.24, 2.45, 7.25, C.screen);
    hyunpan(b, '강의실', (35 + HDX), H.top - 0.36, H.z1 + 0.15, '+z', 3.2, 0.56);
    // 계단식 객석 (남쪽으로 갈수록 높아요)
    for (let i = 0; i < H.rows; i++) {
      const z0 = H.row0 + i * H.rowD, z1 = z0 + H.rowD, y = H.low + (i + 1) * H.rowH;
      boxUp(b, ix0, ix1, z0, i === H.rows - 1 ? H.z1 : z1, H.low, y, shade(C.maru, i % 2 ? 1.0 : 0.95));
      boxUp(b, ix0, ix1, z0 - 0.02, z0 + 0.03, y - H.rowH, y + 0.01, C.woodDark);
      addFloor(ix0, ix1, z0, i === H.rows - 1 ? H.z1 : z1, y);
      [[(28.4 + HDX), (34.3 + HDX)], [(35.7 + HDX), (41.6 + HDX)]].forEach(function (seg) {
        boxUp(b, seg[0], seg[1], z0 + 0.15, z0 + 0.6, y + 0.38, y + 0.45, C.seat);
        boxUp(b, seg[0], seg[1], z0 + 0.55, z0 + 0.63, y + 0.45, y + 0.95, C.seat);
        for (let x = seg[0] + 0.05; x < seg[1]; x += 0.65) boxUp(b, x, x + 0.05, z0 + 0.15, z0 + 0.6, y, y + 0.38, C.woodDark);
        for (let x = seg[0]; x < seg[1] - 0.1; x += 0.65) boxUp(b, x + 0.02, x + 0.04, z0 + 0.55, z0 + 0.64, y + 0.45, y + 1.0, C.woodDark);
        addBlock(seg[0], seg[1], z0 + 0.12, z0 + 0.64);
      });
    }
    const LOBBY = H.low + H.rows * H.rowH;
    // 벽: 아래는 통째로, 위는 높은 벽. 남쪽은 큰 문
    wallZ(b, H.x0, H.z0, H.z1, 0, H.top, { th: 0.3 });
    wallZ(b, H.x1, H.z0, H.z1, 0, H.top, { th: 0.3 });
    wallX(b, H.z0, H.x0, H.x1, 0, H.top, { th: 0.3 });
    boxUp(b, H.x0, H.x1, H.z1 - 0.15, H.z1 + 0.15, 0, LOBBY, C.stone);
    addCamWall(H.x0, H.x1, 0, LOBBY, H.z1 - 0.2, H.z1 + 0.2);
    addFloor((33.2 + HDX), (36.8 + HDX), H.z1 - 0.3, H.z1 + 0.2, LOBBY);
    wallX(b, H.z1, H.x0, H.x1, LOBBY, H.top, { th: 0.3, gaps: [[(33.2 + HDX), (36.8 + HDX)]] });
    // 소리 판 (옆벽 나무 띠)
    [ix0 + 0.02, ix1 - 0.08].forEach(function (x) {
      for (let z = H.z0 + 0.6; z < H.z1 - 0.6; z += 0.6) boxUp(b, x, x + 0.06, z, z + 0.4, 2.2, 8.2, (Math.round(z / 0.6) % 2) ? C.woodLight : C.wood);
    });
    // 천장 등
    for (let z = H.z0 + 3; z < H.z1 - 1; z += 4) {
      for (let x = ix0 + 2.5; x < ix1 - 1; x += 3.4) lamp(x, H.top - 0.4, z, 1.4);
    }
    // 바깥 큰 돌계단
    const nSteps = Math.round(LOBBY / H.rowH);
    for (let k = 0; k < nSteps; k++) {
      const h = LOBBY - k * H.rowH, z0 = H.z1 + 0.15 + k * 0.38;
      boxUp(b, (32.4 + HDX), (37.6 + HDX), z0, z0 + 0.38, 0, h, C.stone, 0.03);
      addFloor((32.4 + HDX), (37.6 + HDX), z0, z0 + 0.38, h);
    }
    [(32.2 + HDX), (37.8 + HDX)].forEach(function (x) {
      boxUp(b, x - 0.2, x + 0.2, H.z1 + 0.15, H.z1 + 0.15 + nSteps * 0.38, 0, LOBBY + 0.4, C.stoneDark);
      addBlock(x - 0.2, x + 0.2, H.z1 + 0.15, H.z1 + 0.15 + nSteps * 0.38);
    });
    const hallRoof = ROOF('hall', H.x0 - 0.6, H.x1 + 0.6, H.z0 - 0.6, H.z1 + 0.4);
    addRoof(hallRoof, { axis: 'z', cx: (35 + HDX), cz: (H.z0 + H.z1) / 2, W: H.z1 - H.z0 + 1.8, D: H.x1 - H.x0 + 2.4, H: 4.6, base: H.top + 0.05, lift: 0.7 });
    // 지붕 꼭대기 쉼터: 용마루 위 작은 마루와 의자 (서쪽 마당을 내려다봐요)
    (function () {
      const R = ROOFTOP;
      boxUp(b, R.x0, R.x1, R.z0, R.z1, R.top - 0.32, R.top, C.woodLight);
      [[R.x0 + 0.08, R.z0 + 0.08], [R.x1 - 0.08, R.z0 + 0.08], [R.x0 + 0.08, R.z1 - 0.08], [R.x1 - 0.08, R.z1 - 0.08]].forEach(function (q) {
        boxUp(b, q[0] - 0.06, q[0] + 0.06, q[1] - 0.06, q[1] + 0.06, R.top - 0.9, R.top - 0.32, C.woodDark);
      });
      addFloor(R.x0, R.x1, R.z0, R.z1, R.top, true);
      // 기와에서 올라서는 디딤판 (앞 · 뒤)
      [[R.z1, R.z1 + 0.45], [R.z0 - 0.45, R.z0]].forEach(function (q) {
        boxUp(b, R.cx - 0.4, R.cx + 0.4, q[0], q[1], R.top - 0.5, R.top - 0.19, C.woodDark);
        addFloor(R.cx - 0.4, R.cx + 0.4, q[0], q[1], R.top - 0.19, true);
      });
      chair(R.cx, R.top, R.cz, Math.PI / 2);
      pot(b, R.x1 - 0.3, R.top, R.z0 + 0.3, 0.7);
    })();
    INDOOR.push([ix0, H.z0, ix1, H.z1, H.top - 0.2]);
    }

    // 마루 복도 양 끝으로 내려가는 댓돌 (뒤뜰로 가는 길)
    stepUp(-17.6, -17.0, -12.8, -11.0, 0.28);
    stepUp(17.0, 17.6, -12.8, -11.0, 0.28);

    /* ==== 뒤뜰 ==== */
    // 못가 버드나무 대신 감나무와 소나무, 길
    tree(b, -21.0, -30.0);
    addBlock(-21.25, -20.75, -30.25, -29.75);
    pine(b, 21.5, -42.0, 1.2);
    addBlock(21.25, 21.75, -42.25, -41.75);
    for (let x = -18.5, i = 0; x < 18.6; x += 0.95, i++) cyl(b, x, 0.05, -24.4 + (i % 2 ? 0.12 : -0.12), rr(0.28, 0.33), 0.06, C.stone, 0.08);
    for (let z = -24.4, i = 0; z < -11.5; z += 0.95, i++) {
      cyl(b, -19.6 + (i % 2 ? 0.12 : -0.12), 0.05, z, rr(0.28, 0.33), 0.06, C.stone, 0.08);
      cyl(b, 19.6 + (i % 2 ? 0.12 : -0.12), 0.05, z, rr(0.28, 0.33), 0.06, C.stone, 0.08);
    }

    /* ==== 진료동 (뒤뜰): 진료실 1 · 2 · 3 + 공용 치료실 ==== */
    (function () {
      const K = CLINIC;
      boxUp(b, K.x0 - 0.4, K.x1 + 0.4, K.z0 - 0.4, K.z1 + 0.4, 0, 0.5, C.stone, 0.03);
      addFloor(K.x0 - 0.4, K.x1 + 0.4, K.z0 - 0.4, K.z1 + 0.4, 0.5);
      addFloor(K.x0, K.x1, K.z0, K.z1, FLOOR);
      boxUp(b, K.x0, K.x1, K.z0, K.z1, 0.5, FLOOR, C.maru);
      planks(K.x0, K.x1, K.zr, K.z1, FLOOR, false);
      boxUp(b, K.x0 + 0.1, K.x1 - 0.1, K.z0 + 0.1, K.zr, FLOOR, FLOOR + 0.015, C.jangpan);
      wallX(b, K.z0, K.x0, K.x1, FLOOR, WALL_TOP);
      wallZ(b, K.x0, K.z0, K.zr, FLOOR, WALL_TOP);
      wallZ(b, K.x1, K.z0, K.zr, FLOOR, WALL_TOP);
      K.rooms.forEach(function (r) { wallZ(b, r[1], K.z0, K.zr, FLOOR, WALL_TOP, { th: 0.14 }); });
      const centers = K.rooms.map(function (r) { return (r[0] + r[1]) / 2; }).concat([(K.ward[0] + K.ward[1]) / 2]);
      wallX(b, K.zr, K.x0, K.x1, FLOOR, WALL_TOP, { lattice: true, gaps: centers.map(function (c) { return [c - 0.7, c + 0.7]; }) });
      [K.x0 + 0.1, -7.2, -1.4, 5.0, K.x1 - 0.1].forEach(function (x) { post(x, K.z1 - 0.15, 0.5, WALL_TOP); });
      [centers[0], centers[1], centers[3]].forEach(function (c) { stepUp(c - 0.8, c + 0.8, K.z1 + 0.4, K.z1 + 1.05, 0.28); });
      const roof = ROOF('clinic', K.x0 - 1, K.x1 + 1, K.z0 - 1.2, K.z1 + 1.2);
      boxUp(roof, K.x0, K.x1, K.z1 - 0.27, K.z1 - 0.03, WALL_TOP - 0.2, WALL_TOP, C.wood);
      addRoof(roof, { axis: 'x', cx: (K.x0 + K.x1) / 2, cz: (K.z0 + K.z1) / 2, W: K.x1 - K.x0 + 2.4, D: K.z1 - K.z0 + 2.8, H: 3.0, base: WALL_TOP + 0.05, lift: 0.5 });
      INDOOR.push([K.x0, K.z0, K.x1, K.z1, WALL_TOP]);
      const dz = K.z0 + 21.2;
      K.rooms.forEach(function (r, i) {
        const c = centers[i];
        K['sign' + i] = hyunpan(b, '진료실 ' + (i + 1), c, WALL_TOP - 0.26, K.zr + 0.12, '+z');
        // 책상 (원장실 책상과 같은 모양)
        boxUp(b, c - 0.8, c + 0.8, -19.3 + dz, -18.6 + dz, FLOOR + 0.72, FLOOR + 0.78, C.woodDark);
        boxUp(b, c - 0.75, c - 0.6, -19.25 + dz, -18.65 + dz, FLOOR, FLOOR + 0.72, C.woodDark);
        boxUp(b, c + 0.6, c + 0.75, -19.25 + dz, -18.65 + dz, FLOOR, FLOOR + 0.72, C.woodDark);
        boxUp(b, c - 0.6, c + 0.6, -19.25 + dz, -19.2 + dz, FLOOR + 0.3, FLOOR + 0.72, C.woodDark);
        addBlock(c - 0.8, c + 0.8, -19.3 + dz, -18.6 + dz, null, FLOOR + 0.78); addFloor(c - 0.8, c + 0.8, -19.3 + dz, -18.6 + dz, FLOOR + 0.78, true);
        box(b, c, FLOOR + 0.83, -18.85 + dz, 0.28, 0.09, 0.14, C.sage);
        box(b, c - 0.45, FLOOR + 0.8, -19.05 + dz, 0.32, 0.02, 0.24, C.white);
        chair(c, FLOOR, -19.7 + dz, 0);
        chair(c, FLOOR, -18.1 + dz, Math.PI);
        // 진료 침상 (오른쪽 벽 쪽, 베개는 북쪽)
        bed(r[1] - 0.75, K.z0 + 0.3, K.z0 + 2.3, FLOOR);
        bookshelf('z', r[0] + 0.12, K.z0 + 0.4, K.z0 + 2.6, FLOOR, 1);
        pot(b, r[0] + 0.45, FLOOR, K.zr - 0.45, 0.9);
        lamp(c, WALL_TOP - 0.3, -18.0 + dz);
      });
      // 공용 치료실: 뒷줄 침상 4개 + 온열기, 앞줄 침상 2개
      const W = K.ward, wc = centers[3];
      K.wardSign = hyunpan(b, '공용 치료실', wc, WALL_TOP - 0.26, K.zr + 0.12, '+z', 1.5);
      K.wardBeds = [5.9, 7.9, 9.9, 11.9];
      K.wardBeds.forEach(function (x, i) {
        bed(x, K.z0 + 0.3, K.z0 + 2.3, FLOOR);
        heater(x, K.z0 + 1.05, i < 2 ? -1 : 1);
        curtain(x + (i < 2 ? 0.98 : -0.98), K.z0 + 0.3, K.z0 + 2.4, FLOOR);
      });
      K.wardFront = [5.9, 11.9];
      K.wardFront.forEach(function (x) { bed(x, K.zr - 2.7, K.zr - 0.7, FLOOR); });
      cabinet('z', W[1] - 0.25, K.zr - 3.6, K.zr - 1.2, FLOOR, 1.5, -1);
      [6.9, 10.9].forEach(function (x) { lamp(x, WALL_TOP - 0.3, (K.z0 + K.zr) / 2); });
      [-10, -2, 6, 11].forEach(function (x) { lamp(x, WALL_TOP - 0.25, (K.zr + K.z1) / 2, 0.8); });

      // 회랑: 대청 뒤 문에서 진료동 마루까지 지붕 덮인 마루길
      const G = GALLERY;
      boxUp(b, G.x0 - 0.2, G.x1 + 0.2, G.z0, G.z1, 0, 0.5, C.stone, 0.03);
      boxUp(b, G.x0, G.x1, G.z0, G.z1, 0.5, FLOOR, C.maru);
      planks(G.x0, G.x1, G.z0, G.z1, FLOOR, false);
      addFloor(G.x0 - 0.2, G.x1 + 0.2, G.z0, G.z1, 0.5);
      addFloor(G.x0, G.x1, G.z0, G.z1, FLOOR);
      [-23.0, -25.8, -28.4, -31.0].forEach(function (z) { post(G.x0 + 0.12, z, 0.5, G.top); post(G.x1 - 0.12, z, 0.5, G.top); });
      // 마당 길이 회랑을 건너는 곳 (양쪽 댓돌)
      stepUp(G.x0 - 0.9, G.x0 - 0.2, -25.0, -23.8, 0.3);
      stepUp(G.x1 + 0.2, G.x1 + 0.9, -25.0, -23.8, 0.3);
      const gr = ROOF('gallery', G.x0 - 1, G.x1 + 1, G.z0, G.z1);
      [G.x0 + 0.12, G.x1 - 0.12].forEach(function (x) { boxUp(gr, x - 0.1, x + 0.1, G.z0, G.z1, G.top - 0.2, G.top, C.wood); });
      addRoof(gr, { axis: 'z', cx: (G.x0 + G.x1) / 2, cz: (G.z0 + G.z1) / 2, W: G.z1 - G.z0, D: G.x1 - G.x0 + 1.4, H: 1.1, base: G.top, lift: 0.25 });
      [-24.4, -29.7].forEach(function (z) { lamp((G.x0 + G.x1) / 2, G.top - 0.3, z, 0.7); });
    })();

    /* ==== 알림판 (대문 안 오른쪽) ==== */
    (function () {
      const B = BOARD, x0 = B.x - B.w / 2, x1 = B.x + B.w / 2;
      [x0 - 0.12, x1 + 0.12].forEach(function (x) {
        cyl(b, x, 1.3, B.z + 0.05, 0.09, 2.6, C.wood);
        cyl(b, x, 0.08, B.z + 0.05, 0.16, 0.16, C.stoneDark);
        addBlock(x - 0.14, x + 0.14, B.z - 0.09, B.z + 0.19);
      });
      boxUp(b, x0 - 0.08, x1 + 0.08, B.z, B.z + 0.1, B.y0 - 0.08, B.y1 + 0.08, C.woodDark);
      boxUp(b, x0 - 0.04, x1 + 0.04, B.z - 0.01, B.z + 0.09, B.y0 - 0.04, B.y0, C.wood);
      addBlock(x0, x1, B.z - 0.03, B.z + 0.12);
      addRoof(b, { axis: 'x', cx: B.x, cz: B.z + 0.05, W: B.w + 0.8, D: 0.9, H: 0.28, base: 2.6, lift: 0.12, thick: 0.08 });
    })();

    /* ==== 전광판 (대문 밖 오른쪽) ==== */
    (function () {
      const B = BILLBOARD, sh = B.sw * 0.76, x0 = B.x - B.sw / 2, x1 = B.x + B.sw / 2, y1 = B.y0 + sh;
      [x0 + 0.35, x1 - 0.35].forEach(function (x) {
        boxUp(b, x - 0.09, x + 0.09, B.z - 0.25, B.z - 0.07, 0, B.y0 - 0.12, C.dark);
        boxUp(b, x - 0.2, x + 0.2, B.z - 0.35, B.z + 0.03, 0, 0.12, C.stoneDark, 0.03);
        addBlock(x - 0.2, x + 0.2, B.z - 0.35, B.z + 0.03);
      });
      boxUp(b, x0 - 0.14, x1 + 0.14, B.z - 0.3, B.z + 0.05, B.y0 - 0.14, y1 + 0.14, C.dark);
      boxUp(b, x0, x1, B.z + 0.05, B.z + 0.07, B.y0, y1, C.screen);
      addBlock(x0 - 0.14, x1 + 0.14, B.z - 0.3, B.z + 0.07, B.y0 - 0.14, y1 + 0.14);
    })();

    /* ==== 홍보 게시판 (대문 안 왼쪽, 알림판과 대칭) ==== */
    (function () {
      const B = PBOARD, x0 = B.x - B.w / 2, x1 = B.x + B.w / 2;
      [x0 - 0.12, x1 + 0.12].forEach(function (x) {
        cyl(b, x, 1.3, B.z + 0.05, 0.09, 2.6, C.wood);
        cyl(b, x, 0.08, B.z + 0.05, 0.16, 0.16, C.stoneDark);
        addBlock(x - 0.14, x + 0.14, B.z - 0.09, B.z + 0.19);
      });
      boxUp(b, x0 - 0.08, x1 + 0.08, B.z, B.z + 0.1, B.y0 - 0.08, B.y1 + 0.08, C.woodDark);
      boxUp(b, x0, x1, B.z - 0.01, B.z, B.y0, B.y1, C.woodLight);
      boxUp(b, x0 - 0.04, x1 + 0.04, B.z - 0.01, B.z + 0.09, B.y0 - 0.04, B.y0, C.wood);
      addBlock(x0, x1, B.z - 0.03, B.z + 0.12);
      addRoof(b, { axis: 'x', cx: B.x, cz: B.z + 0.05, W: B.w + 0.8, D: 0.9, H: 0.28, base: 2.6, lift: 0.12, thick: 0.08 });
    })();

    /* ==== 강의 게시판 (강의동 입구 맞은편 담장 앞) ==== */
    if (LECTURE_HALL) (function () {
      const L = LBOARD, x0 = L.x - L.w / 2, x1 = L.x + L.w / 2, top = L.y1 + 0.55;
      [x0 - 0.12, x1 + 0.12].forEach(function (x) {
        cyl(b, x, top / 2, L.z + 0.05, 0.1, top, C.wood);
        cyl(b, x, 0.08, L.z + 0.05, 0.17, 0.16, C.stoneDark);
        addBlock(x - 0.15, x + 0.15, L.z - 0.1, L.z + 0.2);
      });
      boxUp(b, x0 - 0.08, x1 + 0.08, L.z, L.z + 0.1, L.y0 - 0.08, L.y1 + 0.08, C.woodDark);
      boxUp(b, x0, x1, L.z - 0.01, L.z, L.y0, L.y1, C.woodLight);
      boxUp(b, x0 - 0.04, x1 + 0.04, L.z - 0.06, L.z + 0.09, L.y0 - 0.06, L.y0 - 0.01, C.wood);
      addBlock(x0, x1, L.z - 0.03, L.z + 0.12);
      hyunpan(b, '강의 안내', L.x, L.y1 + 0.27, L.z, '-z', 1.7, 0.32);
      addRoof(b, { axis: 'x', cx: L.x, cz: L.z + 0.05, W: L.w + 0.8, D: 0.95, H: 0.3, base: top, lift: 0.12, thick: 0.08 });
    })();

    /* ==== 마당 ==== */
    tree(b, 9.5, -3.5);
    addBlock(9.25, 9.75, -3.75, -3.25);
    // 평상
    roundedUp(b, 6.0, 8.0, 0.0, 1.4, 0.38, 0.46, C.woodLight);
    for (let x = 6.05; x < 8.0; x += 0.2) roundedUp(b, x, x + 0.16, 0.0, 1.4, 0.46, 0.47, shade(C.woodLight, rr(0.92, 1.05)));
    [[6.1, 0.1], [7.9, 0.1], [6.1, 1.3], [7.9, 1.3]].forEach(function (p) {
      roundedUp(b, p[0] - 0.06, p[0] + 0.06, p[1] - 0.06, p[1] + 0.06, 0, 0.38, C.woodDark);
    });
    addFloor(6.0, 8.0, 0.0, 1.4, 0.47);
    box(b, 7.4, 0.5, 0.8, 0.6, 0.06, 0.4, C.woodDark);
    cyl(b, 7.25, 0.57, 0.8, 0.05, 0.07, C.white);
    cyl(b, 7.5, 0.57, 0.85, 0.05, 0.07, C.white);
    box(b, 6.5, 0.5, 1.02, 0.55, 0.06, 0.5, C.cushion);
    // 장독대
    roundedUp(b, 10, 14, 3.0, 6.6, 0, 0.32, C.stone, 0.06);
    for (let x = 10; x < 14; x += 0.6) roundedUp(b, x, x + 0.56, 2.97, 3.03, 0.05, 0.28, C.stoneDark, 0.1);
    addFloor(10, 14, 3.0, 6.6, 0.32);
    [[10.8, 3.8, 0.9], [11.8, 3.8, 1.0], [12.9, 3.9, 0.8], [11.1, 4.9, 1.15], [12.3, 5.0, 1.05], [13.3, 5.1, 0.7], [10.9, 5.9, 0.75], [11.9, 5.9, 0.85], [13.0, 6.0, 1.0]].forEach(function (j) {
      const s = j[2];
      ball(b, j[0], 0.32 + 0.38 * s, j[1], 0.72 * s, 0.8 * s, 0.72 * s, C.jar, 0.12);
      cyl(b, j[0], 0.32 + 0.76 * s, j[1], 0.27 * s, 0.055, shade(C.jar, 1.37));
      ball(b, j[0], 0.36 + 0.78 * s, j[1], 0.49 * s, 0.14 * s, 0.49 * s, shade(C.jar, 1.15));
      addBlock(j[0] - 0.36 * s, j[0] + 0.36 * s, j[1] - 0.36 * s, j[1] + 0.36 * s, null, 0.32 + 0.84 * s); addFloor(j[0] - 0.36 * s, j[0] + 0.36 * s, j[1] - 0.36 * s, j[1] + 0.36 * s, 0.32 + 0.84 * s, true);
    });
    stoneLantern(b, 3.8, 1.8);
    stoneLantern(b, -3.8, 1.8);
    // 약초밭
    roundedUp(b, -12.6, -7.4, -3.2, 2.2, 0, 0.12, C.soil);
    addBlock(-12.6, -7.4, -3.2, 2.2, null, 0.45); addFloor(-12.6, -7.4, -3.2, 2.2, 0.45, true);
    for (let r = 0; r < 5; r++) {
      for (let x = -12.2; x < -7.6; x += 0.42) {
        const z = -2.7 + r * 1.05;
        const cx = x + rr(-0.05, 0.05);
        for (let side = -1; side <= 1; side += 2) {
          b.add(GEO.detail, M.chain(M.T(cx + side * 0.072, 0.26, z), M.RZ(-side * 0.54), M.S(0.16, 0.28, 0.19)), side > 0 || r % 2 ? C.leaf2 : C.herbLeaf, 0.12);
        }
        if (rand() < 0.4) ball(b, x, 0.5, z, 0.09, 0.08, 0.09, r % 2 ? C.white : C.flowerPurple);
      }
    }
    // 그네 틀
    SWINGS.forEach(function (S) {
      const leg = (x, z0, z1, h, w, color) => { // z0(땅) 에서 z1(꼭대기) 로 기운 다리
        const dz = z1 - z0, L = Math.hypot(dz, h), ang = Math.atan2(dz, h);
        b.add(GEO.rounded, M.chain(M.T(x, h / 2, (z0 + z1) / 2), M.RX(ang), M.S(w, L, w)), color);
        addBlock(x - w / 2 - 0.05, x + w / 2 + 0.05, z0 - 0.15, z0 + 0.15, null, 0.6);
      };
      if (S.stand) {
        // 높은 그네: 굵은 기둥 둘과 가로대, 앞뒤 버팀 다리
        [-1, 1].forEach(function (sd) {
          const x = S.x + sd * 1.05;
          roundedUp(b, x - 0.12, x + 0.12, S.z - 0.12, S.z + 0.12, 0, S.top + 0.35, C.woodDark);
          addBlock(x - 0.16, x + 0.16, S.z - 0.16, S.z + 0.16);
          leg(x, S.z - 1.4, S.z, S.top * 0.62, 0.12, C.wood);
          leg(x, S.z + 1.4, S.z, S.top * 0.62, 0.12, C.wood);
        });
        roundedUp(b, S.x - 1.3, S.x + 1.3, S.z - 0.1, S.z + 0.1, S.top - 0.1, S.top + 0.1, C.woodDark);
      } else {
        // 원목 흔들 그네: 양 끝 A자 다리, 가로대, 작은 지붕
        [-1, 1].forEach(function (sd) {
          const x = S.x + sd * 1.15;
          leg(x, S.z - 0.75, S.z, S.top, 0.12, C.woodDark);
          leg(x, S.z + 0.75, S.z, S.top, 0.12, C.woodDark);
          roundedUp(b, x - 0.05, x + 0.05, S.z - 0.5, S.z + 0.5, 0.75, 0.83, C.wood);
        });
        roundedUp(b, S.x - 1.3, S.x + 1.3, S.z - 0.08, S.z + 0.08, S.top - 0.08, S.top + 0.08, C.woodDark);
        [-1, 1].forEach(function (sd) {
          b.add(GEO.rounded, M.chain(M.T(S.x, S.top + 0.28, S.z + sd * 0.42), M.RX(sd * 0.45), M.S(2.75, 0.05, 0.95)), C.woodLight);
        });
      }
    });
    // 연못과 돌 의자 (마당 동남쪽)
    boxUp(b, 6.0, 13.0, 11.0, 15.4, 0, 0.04, C.water);
    for (let i = 0; i < 46; i++) {
      const t = i / 46 * Math.PI * 2, rx = 3.7, rz = 2.4;
      ball(b, 9.5 + Math.cos(t) * rx, 0.1, 13.2 + Math.sin(t) * rz, rr(0.35, 0.55), rr(0.22, 0.32), rr(0.35, 0.55), rand() < 0.5 ? C.stone : C.stoneDark, 0.08);
    }
    for (let i = 0; i < 9; i++) {
      const x = rr(7.2, 11.8), z = rr(12.0, 14.4);
      b.add(GEO.cyl, M.chain(M.T(x, 0.06, z), M.S(0.36, 0.02, 0.36)), C.leaf2);
      if (i % 3 === 0) ball(b, x + 0.08, 0.14, z, 0.14, 0.12, 0.14, C.flowerPink);
    }
    boxUp(b, 8.5, 10.5, 15.9, 16.3, 0, 0.45, C.stone, 0.04);
    addBlock(8.5, 10.5, 15.9, 16.3, null, 0.45); addFloor(8.5, 10.5, 15.9, 16.3, 0.45, true);
    // 소나무
    pine(b, -19.0, 13.0, 1.1);
    addBlock(-19.25, -18.75, 12.75, 13.25);
    pine(b, 24.5, 14.0, 1.2);
    addBlock(24.25, 24.75, 13.75, 14.25);
    pine(b, -29, 5, 1.3);
    pine(b, 51, -6, 1.4);
    pine(b, -6, -28, 1.2);
    pine(b, 20, -28, 1.3);

    /* ==== 정원 미로 (북동쪽) ==== */
    (function () {
      const Z = MAZE, NX = Z.nx, NZ = Z.nz, S = Z.s, T = 0.5, HH = 1.9;
      // 늘 같은 미로가 나오게 따로 씨앗을 둬요 (다른 접속자와 같은 모양)
      let seed = 20261203;
      const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
      const hW = [], vW = []; // hW[j][i]: 줄 j 위쪽 가로 벽, vW[j][i]: 칸 i 왼쪽 세로 벽
      for (let j = 0; j <= NZ; j++) { hW.push([]); for (let i = 0; i < NX; i++) hW[j].push(true); }
      for (let j = 0; j < NZ; j++) { vW.push([]); for (let i = 0; i <= NX; i++) vW[j].push(true); }
      const seen = new Uint8Array(NX * NZ), stack = [[Math.floor(NX / 2), NZ - 1]];
      seen[(NZ - 1) * NX + Math.floor(NX / 2)] = 1;
      while (stack.length) {
        const c = stack[stack.length - 1], i = c[0], j = c[1];
        const nb = [[i, j - 1, 'n'], [i, j + 1, 's'], [i - 1, j, 'w'], [i + 1, j, 'e']].filter(function (q) {
          return q[0] >= 0 && q[1] >= 0 && q[0] < NX && q[1] < NZ && !seen[q[1] * NX + q[0]];
        });
        if (!nb.length) { stack.pop(); continue; }
        const q = nb[Math.floor(rnd() * nb.length)];
        if (q[2] === 'n') hW[j][i] = false; else if (q[2] === 's') hW[j + 1][i] = false;
        else if (q[2] === 'w') vW[j][i] = false; else vW[j][i + 1] = false;
        seen[q[1] * NX + q[0]] = 1;
        stack.push([q[0], q[1]]);
      }
      // 한가운데 3 x 3 칸은 트인 마당 (골)
      const ci = Math.floor(NX / 2), cj = Math.floor(NZ / 2);
      for (let j = cj - 1; j <= cj + 1; j++) for (let i = ci - 1; i <= ci + 1; i++) {
        if (j > cj - 1) hW[j][i] = false;
        if (i > ci - 1) vW[j][i] = false;
      }
      // 들어가는 곳: 남쪽 가운데 (명상실 쪽)
      hW[NZ][ci] = false;
      const hedge = (x0, x1, z0, z1) => {
        roundedUp(b, x0, x1, z0, z1, 0, HH - 0.25, C.pine, 0.05);
        roundedUp(b, x0 + 0.04, x1 - 0.04, z0 + 0.04, z1 - 0.04, HH - 0.3, HH, C.leaf, 0.06);
        addBlock(x0, x1, z0, z1, null, HH);
      };
      // 이어진 벽은 한 덩어리로 합쳐요
      for (let j = 0; j <= NZ; j++) {
        let a = -1;
        for (let i = 0; i <= NX; i++) {
          const on = i < NX && hW[j][i];
          if (on && a < 0) a = i;
          if (!on && a >= 0) { const z = Z.z0 + j * S; hedge(Z.x0 + a * S - T / 2, Z.x0 + i * S + T / 2, z - T / 2, z + T / 2); a = -1; }
        }
      }
      for (let i = 0; i <= NX; i++) {
        let a = -1;
        for (let j = 0; j <= NZ; j++) {
          const on = j < NZ && vW[j][i];
          if (on && a < 0) a = j;
          if (!on && a >= 0) { const x = Z.x0 + i * S; hedge(x - T / 2, x + T / 2, Z.z0 + a * S - T / 2, Z.z0 + j * S + T / 2); a = -1; }
        }
      }
      // 입구 나무 문틀과 현판
      const ex = Z.x0 + (ci + 0.5) * S, ez = Z.z0 + NZ * S;
      [-1, 1].forEach(function (sd) {
        boxUp(b, ex + sd * 0.85 - 0.09, ex + sd * 0.85 + 0.09, ez - 0.09, ez + 0.09, 0, 2.7, C.woodDark);
        addBlock(ex + sd * 0.85 - 0.12, ex + sd * 0.85 + 0.12, ez - 0.12, ez + 0.12);
      });
      boxUp(b, ex - 1.1, ex + 1.1, ez - 0.12, ez + 0.12, 2.55, 2.75, C.wood);
      hyunpan(b, '정원 미로', ex, 2.3, ez + 0.12, '+z', 1.4);
      // 골: 돌 바닥, 받침돌 위 금빛 구슬과 깃발
      const gx = Z.gx, gz = Z.gz;
      cyl(b, gx, 0.03, gz, 1.5, 0.06, C.stone, 0.05);
      cyl(b, gx, 0.45, gz, 0.32, 0.8, C.stoneDark);
      ball(b, gx, 1.05, gz, 0.5, 0.5, 0.5, C.brass);
      boxUp(b, gx + 0.5 - 0.03, gx + 0.5 + 0.03, gz - 0.03, gz + 0.03, 0, 2.6, C.woodDark);
      boxUp(b, gx + 0.53, gx + 1.25, gz - 0.02, gz + 0.02, 2.05, 2.5, C.cushion);
      addBlock(gx - 0.35, gx + 0.35, gz - 0.35, gz + 0.35, null, 1.3);
    })();
    // 남쪽 화단
    [[FENCE.x0 + 0.6, -4.0], [4.0, FENCE.x1 - 0.6]].forEach(function (s) {
      boxUp(b, s[0], s[1], 17.4, 18.4, 0, 0.18, C.soil);
      addBlock(s[0], s[1], 17.4, 18.4, null, 0.4); addFloor(s[0], s[1], 17.4, 18.4, 0.4, true);
      for (let i = 0; i < (s[1] - s[0]) * 2.2; i++) {
        const x = rr(s[0] + 0.2, s[1] - 0.2), z = rr(17.55, 18.25);
        ball(b, x, 0.32, z, 0.2, 0.26, 0.2, C.leaf2, 0.15);
        ball(b, x, 0.47, z, 0.12, 0.1, 0.12, [C.flowerPink, C.flowerYellow, C.flowerPurple][Math.floor(rand() * 3)]);
      }
    });
    // 길 가장자리와 담장 앞에 작은 풀, 꽃, 돌을 모아 놓아요.
    const flowers = [C.flowerPink, C.flowerYellow, C.flowerPurple];
    for (let i = 0; i < 72; i++) {
      const x = i < 40 ? rr(1.7, 5.5) * (i % 2 ? -1 : 1) : rr(-14, 43);
      const z = i < 40 ? rr(-8, GZ + 5.8) : rr(6, 17);
      if (blockedAt(x, z, 0.22) || heightAt(x, z) > 0.03 || Math.abs(x) < 1.65) continue;
      if (Math.abs(z - 10.2) < 1.1 || Math.abs(z - 13.7) < 0.9) continue;
      const y = z < GZ ? 0.03 : 0;
      if (i % 7 === 0) {
        ball(b, x, y + 0.035, z, 0.23, 0.13, 0.17, C.stone);
        continue;
      }
      for (let j = -1; j <= 1; j++) {
        b.add(GEO.detail, M.chain(M.T(x + j * 0.053, y + 0.075, z), M.RZ(-0.42 * j), M.S(0.074, 0.16 + (1 - Math.abs(j)) * 0.06, 0.067)), i % 2 ? C.herbLeaf : C.leaf);
      }
      if (i % 3 === 0) {
        for (let j = 0; j < 4; j++) {
          const a = j * Math.PI / 2;
          b.add(GEO.detail, M.chain(M.T(x + Math.cos(a) * 0.041, y + 0.19, z + Math.sin(a) * 0.041), M.S(0.08, 0.06, 0.08)), flowers[i % 9 / 3]);
        }
        b.add(GEO.detail, M.chain(M.T(x, y + 0.219, z), M.S(0.066, 0.042, 0.066)), C.white);
      }
    }
  }

  function ROOF(name, x0, x1, z0, z1) {
    const r = { name, batch: new Batch(), x0, x1, z0, z1, alpha: 1 };
    ROOFS.push(r);
    return r.batch;
  }

  function pot(b, x, y, z, s) {
    ball(b, x, y + 0.18 * s, z, 0.36 * s, 0.40 * s, 0.36 * s, C.clay);
    cyl(b, x, y + 0.35 * s, z, 0.19 * s, 0.075 * s, C.brick);
    for (let i = 0; i < 5; i++) {
      ball(b, x + rr(-0.15, 0.15) * s, y + (0.55 + rr(0, 0.35)) * s, z + rr(-0.15, 0.15) * s, 0.35 * s, 0.4 * s, 0.35 * s, rand() < 0.5 ? C.leaf : C.leaf2);
    }
    addBlock(x - 0.2 * s, x + 0.2 * s, z - 0.2 * s, z + 0.2 * s, null, y + 0.8 * s); addFloor(x - 0.2 * s, x + 0.2 * s, z - 0.2 * s, z + 0.2 * s, y + 0.8 * s, true);
  }

  function tree(b, x, z) {
    ball(b, x, 1.15, z, 0.50, 2.6, 0.49, C.bark);
    const canopy = [
      [0, 3.24, -0.34, 2.64, 2.25, 2.44, C.leaf],
      [-0.92, 2.82, 0.20, 2.03, 1.67, 1.96, C.leaf],
      [0.95, 3.00, 0.34, 2.15, 1.80, 1.92, C.leaf2],
      [-0.24, 3.94, 0.21, 2.13, 1.63, 1.98, C.leaf2],
    ];
    canopy.forEach(function (p) {
      ball(b, x + p[0], p[1], z + p[2], p[3], p[4], p[5], p[6]);
    });
    const fruit = [
      [-1.32, 2.69, 1.04], [-0.75, 2.48, 1.11], [-1.86, 2.97, 0.51],
      [0.34, 2.63, 1.04], [0.94, 2.81, 1.25], [1.52, 2.69, 1.08],
      [0.73, 3.20, -1.32], [-0.41, 2.91, -1.48], [-0.32, 3.64, 1.14],
    ];
    fruit.forEach(function (p) {
      ball(b, x + p[0], p[1], z + p[2], 0.26, 0.22, 0.26, C.persimmon);
    });
  }

  function pine(b, x, z, s) {
    ball(b, x, 1.20 * s, z, 0.46 * s, 2.65 * s, 0.44 * s, C.bark);
    [[0.11, 2.05, 2.65, 1.35], [-0.12, 2.75, 2.25, 1.30], [0.08, 3.38, 1.76, 1.26], [0, 3.94, 1.23, 1.24]].forEach(function (p, i) {
      const color = shade(C.pine, 1 + i * 0.08);
      ball(b, x + p[0] * s, p[1] * s, z, p[2] * s, p[3] * s, p[2] * 0.88 * s, color);
    });
  }

  function stoneLantern(b, x, z) {
    roundedUp(b, x - 0.35, x + 0.35, z - 0.35, z + 0.35, 0, 0.2, C.stone);
    cyl(b, x, 0.6, z, 0.12, 0.8, C.stone);
    roundedUp(b, x - 0.3, x + 0.3, z - 0.3, z + 0.3, 1.0, 1.1, C.stone);
    roundedUp(b, x - 0.22, x + 0.22, z - 0.22, z + 0.22, 1.1, 1.45, shade(C.stone, 0.9));
    roundedUp(b, x - 0.12, x + 0.12, z - 0.23, z + 0.23, 1.18, 1.38, [0.98, 0.9, 0.6]);
    b.add(GEO.cyl, M.chain(M.T(x, 1.55, z), M.S(0.8, 0.2, 0.8)), C.stone);
    ball(b, x, 1.72, z, 0.2, 0.22, 0.2, C.stone);
    addBlock(x - 0.36, x + 0.36, z - 0.36, z + 0.36, null, 1.8); addFloor(x - 0.36, x + 0.36, z - 0.36, z + 0.36, 1.8, true);
  }

  /* ======================================================================
   * 10. 사람 (플레이어 · NPC · 환자)
   * ==================================================================== */

  const SKIN = [0.96, 0.8, 0.67];
  // 요가 동작 (팔 · 다리 각도). [왼쪽, 오른쪽]
  const POSES = [
    { id: 'mountain', label: '산 자세', stand: true, arms: [-3.0, -3.0], armZ: [0.15, 0.15] },
    { id: 'tree', label: '나무 자세', stand: true, arms: [-2.9, -2.9], armZ: [0.3, 0.3], legs: [null, { z: 1.1, x: 0, kneeZ: -2.2 }] },
    { id: 'warrior', label: '전사 자세', stand: true, arms: [0, 0], armZ: [1.45, 1.45], legs: [{ z: 0.5 }, { z: 0.5 }] },
    { id: 'side', label: '옆구리 늘이기', stand: true, tilt: 0.32, arms: [0, -2.9], armZ: [0.12, -0.3], legs: [{ z: 0.15 }, { z: 0.15 }] },
    { id: 'lotus', label: '연꽃 자세', cross: true, pray: true },
  ];
  // 감정 표현 (Tab): 우상단부터 시계 방향
  const EMOTES = [
    { id: 1, label: '인사', icon: '~', dur: 2.4 },
    { id: 2, label: '좋아요', icon: '○', dur: 2.4 },
    { id: 3, label: '아니요', icon: '×', dur: 2.4 },
    { id: 4, label: '메롱', icon: 'ㅋ', dur: 2.2 },
    { id: 5, label: '갸웃', icon: '?', dur: 2.6 },
    { id: 6, label: '부끄', icon: 'ㅎ', dur: 3.0 },
  ];
  const POSE_BY = {};
  POSES.forEach(function (q) { POSE_BY[q.id] = q; });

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
    const P = this.pose && this.sit > 0.5 ? POSE_BY[this.pose] : null, stand = !!(P && P.stand);
    const sitv = stand ? 0 : this.sit;
    let root;
    if (this.lie) {
      root = M.chain(M.T(this.x, this.lieY, this.z), M.RY(this.yaw), M.RX(-Math.PI / 2));
    } else if (stand) {
      root = M.chain(M.T(this.x, this.y + 0.3, this.z), M.RY(this.yaw), M.RZ(P.tilt || 0));
    } else {
      root = M.chain(M.T(this.x, this.y - this.sit * 0.24, this.z), M.RY(this.yaw), M.RX(this.lean || 0));
    }
    const sw = Math.sin(this.phase) * 0.7 * this.walk;
    const bob = this.lie ? 0 : Math.abs(Math.sin(this.phase)) * 0.04 * this.walk;
    const hip = M.chain(root, M.T(0, 0.62 + bob, 0));
    const breath = 1 + Math.sin(time * 1.6) * 0.015;
    let em = 0, ef = 0; // 감정 번호, 세기 0~1
    if (this.emote) {
      const age = (performance.now() - this.emoteT) / 1000, d = EMOTES[this.emote - 1].dur;
      if (age > d) this.emote = 0;
      else { em = this.emote; ef = clamp(Math.min(age * 5, (d - age) * 4), 0, 1); }
    }
    if (this.lie) em = 0;

    const oval = (frame, x, y, z, w, h, d, color, geo = GEO.soft) => {
      out.push([geo, M.chain(frame, M.T(x, y, z), M.S(w, h, d)), color]);
    };

    [-1, 1].forEach(function (s) {
      const thighA = -sitv * Math.PI / 2 + s * sw - (this.air || 0) * (0.55 + s * 0.15);
      const kneeA = sitv * Math.PI / 2 + Math.max(0, -s * Math.sin(this.phase)) * 0.6 * this.walk + (this.air || 0) * 0.9;
      const cr = (this.cross || (P && P.cross)) && sitv > 0.5;
      const lg = stand && P.legs ? P.legs[(s + 1) / 2] : null;
      let thigh, knee;
      if (cr) thigh = M.chain(hip, M.T(s * 0.1, 0, 0), M.RY(s * 0.75), M.RX(-Math.PI / 2));
      else if (lg) thigh = M.chain(hip, M.T(s * 0.1, 0, 0), M.RZ(s * (lg.z || 0)), M.RX(lg.x || 0));
      else thigh = M.chain(hip, M.T(s * 0.1, 0, 0), M.RX(thighA));
      oval(thigh, 0, -0.13, 0, 0.21, 0.42, 0.23, L.pants);
      if (cr) knee = M.chain(thigh, M.T(0, -0.3, 0), M.RZ(-s * 2.2));
      else if (lg) knee = M.chain(thigh, M.T(0, -0.3, 0), M.RZ(s * (lg.kneeZ || 0)));
      else knee = M.chain(thigh, M.T(0, -0.3, 0), M.RX(kneeA));
      oval(knee, 0, -0.12, 0, 0.19, 0.39, 0.21, L.pants);
      oval(knee, 0, -0.25, 0.052, 0.22, 0.14, 0.31, L.shoes || C.dark);
    }, this);

    oval(hip, 0, 0.19, 0, L.coat ? 0.61 : 0.56, (L.coat ? 0.77 : 0.66) * breath, 0.41, L.top);
    this.backM = M.chain(hip, M.T(0, 0.19, 0), M.S(1, breath, 1));
    this.backCoat = !!L.coat;
    // 가운은 주머니, 나머지 옷은 작은 단색 수를 놓아요.
    if (L.coat) oval(hip, 0.13, 0.25, 0.18, 0.13, 0.12, 0.055, [0.56, 0.76, 0.78], GEO.detail);
    else oval(hip, 0.07, 0.26, 0.20, 0.10, 0.08, 0.035, L.stitch || C.white, GEO.detail);

    const shoulder = M.chain(hip, M.T(0, 0.39, 0));
    [-1, 1].forEach(function (s) {
      let a = -s * sw * 0.8;
      if (this.sit > 0.5) a = -0.6;
      if (this.work > 0) a = lerp(a, -1.1 + Math.sin(time * 5 + s) * 0.18 * (s > 0 ? 1 : 0.3), this.work);
      if (this.air) a = lerp(a, -2.5, this.air);
      if (s < 0 && this.punch > 0) a = lerp(a, -1.55, Math.sin(Math.min(1, this.punch) * Math.PI));
      if (this.lie) a = 0;
      let arm;
      if ((P && P.pray) || (this.pray && this.sit > 0.5 && !P)) arm = M.chain(shoulder, M.T(s * 0.29, 0, 0.08), M.RX(-1.3), M.RZ(-s * 1.0)); // 합장
      else if (P && P.arms) arm = M.chain(shoulder, M.T(s * 0.29, 0, 0), M.RX(P.arms[(s + 1) / 2]), M.RZ(s * P.armZ[(s + 1) / 2]));
      else if (this.grip) arm = M.chain(shoulder, M.T(s * 0.29, 0, 0), M.RX(-2.95), M.RZ(-s * 0.08)); // 높은 그네: 양손으로 줄 잡기
      else arm = M.chain(shoulder, M.T(s * 0.29, 0, 0), M.RX(a), M.RZ(s * 0.12));
      if (em && ef > 0) {
        let tx = null, tz = 0;
        if (em === 1 && s < 0) { tx = -0.25; tz = s * (2.65 + Math.sin(time * 13) * 0.35); } // 오른손 흔들기
        else if (em === 2) { tx = -0.12; tz = s * 2.4; }                                      // 양팔 위로 O
        else if (em === 3) { tx = -1.85; tz = -s * 0.78; }                                    // 팔 엇갈려 X
        else if (em === 6) { tx = -1.25; tz = -s * 0.45; }                                    // 손 모으기
        if (tx != null) arm = M.chain(shoulder, M.T(s * 0.29, 0, 0), M.RX(lerp(a, tx, ef)), M.RZ(lerp(s * 0.12, tz, ef)));
        if (em === 2) { // 팔꿈치를 굽혀 머리 위에서 손끝을 모아요
          oval(arm, 0, -0.22, 0, 0.18, 0.5, 0.18, L.sleeve || L.top);
          const fore = M.chain(arm, M.T(0, -0.45, 0), M.RZ(s * 1.58 * ef));
          oval(fore, 0, -0.36, 0, 0.16, 0.76, 0.16, L.sleeve || L.top);
          oval(fore, 0, -0.73, 0, 0.16, 0.17, 0.16, SKIN, GEO.detail);
          return;
        }
      }
      oval(arm, 0, -0.12, 0, 0.18, 0.35, 0.18, L.sleeve || L.top);
      oval(arm, 0, -0.29, 0, 0.15, 0.16, 0.15, SKIN, GEO.detail);
    }, this);

    let hx = 0, hy = 0, hz = 0;
    if (em === 2) hx = Math.sin(time * 9) * 0.2 * ef;                 // 끄덕
    else if (em === 3) hy = Math.sin(time * 11) * 0.4 * ef;           // 도리도리
    else if (em === 4) hz = Math.sin(time * 6) * 0.12 * ef;
    else if (em === 5) hz = 0.35 * ef;                                // 갸웃
    else if (em === 6) { hx = 0.18 * ef; hz = Math.sin(time * 3) * 0.08 * ef; }
    const head = M.chain(hip, M.T(0, 0.80, this.lie ? 0.11 : 0), M.RY(hy), M.RX(hx), M.RZ(hz));
    oval(head, 0, 0, 0, 0.75, 0.69, 0.65, SKIN);
    oval(head, 0, 0.11, -0.08, 0.78, 0.57, 0.65, L.hair);
    oval(head, -0.12, 0.19, 0.19, 0.46, 0.23, 0.31, L.hair);
    oval(head, 0.17, 0.22, 0.17, 0.35, 0.20, 0.32, L.hair);
    if (L.bun) oval(head, 0, 0.21, -0.35, 0.28, 0.27, 0.26, L.hair);
    if (L.cap) oval(head, 0, 0.32, -0.01, 0.64, 0.17, 0.60, L.cap);
    [-1, 1].forEach(function (side) {
      oval(head, side * 0.33, -0.025, 0.018, 0.18, 0.31, 0.28, L.hair);
      const shut = this.eyesShut || (ef > 0.5 && ((em === 4 && side < 0) || em === 6));
      oval(head, side * 0.14, -0.02, 0.298, 0.063, shut ? 0.018 : 0.091, 0.033, C.dark, GEO.detail);
      if (!shut) oval(head, side * 0.14 - 0.009, 0.002, 0.313, 0.019, 0.020, 0.012, C.white, GEO.detail);
      const bl = em === 6 ? ef : 0;
      oval(head, side * 0.235, -0.105, 0.232, 0.125 * (1 + bl * 0.5), 0.054 * (1 + bl * 0.8), 0.053, bl ? [lerp(C.blush[0], 1.0, bl), lerp(C.blush[1], 0.42, bl), lerp(C.blush[2], 0.45, bl)] : C.blush, GEO.detail);
    }, this);
    oval(head, 0, -0.105, 0.308, 0.048, 0.028, 0.025, [0.46, 0.22, 0.20], GEO.detail);
    if (em === 4) oval(head, 0.01, -0.15, 0.3, 0.085, 0.09 * ef, 0.07, [0.95, 0.45, 0.52], GEO.detail); // 메롱
    return out;
  };

  const LOOKS = {
    gown: null, // 아래에서 player 머리 + doctor 가운으로 만들어요
    player: { top: [0.98, 0.73, 0.40], pants: [0.36, 0.43, 0.48], hair: [0.24, 0.16, 0.12], stitch: [0.98, 0.90, 0.66], shoes: [0.88, 0.86, 0.8] },
    doctor: { top: C.white, pants: [0.28, 0.3, 0.35], hair: [0.14, 0.12, 0.11], coat: true },
    nurse: { top: [0.47, 0.78, 0.69], pants: [0.47, 0.78, 0.69], hair: [0.2, 0.14, 0.1], bun: true, shoes: C.white },
    patientA: { top: [0.64, 0.73, 0.89], pants: [0.64, 0.73, 0.89], hair: [0.3, 0.28, 0.27] },
    patientB: { top: [0.64, 0.73, 0.89], pants: [0.64, 0.73, 0.89], hair: [0.12, 0.1, 0.09] },
    visitor: { top: [0.78, 0.5, 0.45], pants: [0.3, 0.3, 0.36], hair: [0.25, 0.18, 0.12] },
    guestA: { top: [0.55, 0.68, 0.45], pants: [0.42, 0.36, 0.3], hair: [0.12, 0.1, 0.09], bun: true },
    guestB: { top: [0.92, 0.82, 0.5], pants: [0.3, 0.34, 0.45], hair: [0.35, 0.24, 0.16] },
    guestC: { top: [0.5, 0.55, 0.78], pants: [0.28, 0.28, 0.3], hair: [0.18, 0.14, 0.12], cap: [0.9, 0.88, 0.82] },
  };

  /* ---- NPC 길 ---- */
  // [x, z, 멈춤(초), 바라볼 방향(라디안, 없으면 null), 할 일]
  const DOCTOR_PATH = [
    [-13.2, -19.75, 9, 0, 'sit'],
    [-11.6, -19.75, 0], [-11.6, -14.4, 0], [-13.2, -14.4, 0], [-13.2, -12.4, 0],
    [7.6, -12.4, 0], [7.6, -14.4, 0], [8.25, -15.5, 0],
    [8.25, -19.6, 8, -Math.PI / 2, 'work'],
    [8.25, -15.5, 0], [7.6, -14.4, 0], [7.6, -12.4, 0], [13.2, -12.4, 0], [13.2, -14.4, 0], [12.25, -17.8, 0],
    [12.25, -19.6, 7, -Math.PI / 2, 'work'],
    [12.25, -17.8, 0], [13.2, -14.4, 0], [13.2, -12.4, 0], [-13.2, -12.4, 0], [-13.2, -14.4, 0], [-11.6, -14.4, 0], [-11.6, -19.75, 0],
  ];
  const NURSE_PATH = [
    [0.0, -20.3, 7, 0, 'stand'],
    [2.2, -20.3, 0], [2.2, -17.8, 0], [1.2, -17.6, 0], [1.2, -12.4, 0], [1.2, -10.3, 0], [1.0, -9.2, 0], [1.0, -8.4, 0],
    [-13.6, -2.9, 0], [-15.1, -2.9, 0], [-17.0, -2.9, 0], [-19.2, -2.9, 0],
    [-20.6, -4.8, 7, -Math.PI / 2, 'work'],
    [-19.2, -2.9, 0], [-17.0, -2.9, 0], [-17.0, 4.9, 0],
    [-19.0, 4.9, 5, -Math.PI / 2, 'work'],
    [-17.0, 4.4, 0], [-15.1, 4.4, 0], [-13.6, 4.4, 0], [-6.0, 4.4, 0], [1.0, -8.4, 0], [1.0, -9.2, 0], [1.2, -10.3, 0], [1.2, -12.4, 0],
    [7.6, -12.4, 0], [7.6, -14.4, 0], [7.6, -17.8, 0], [10.0, -17.8, 0],
    [10.0, -19.4, 6, -Math.PI / 2, 'work'],
    [10.0, -17.8, 0], [7.6, -17.8, 0], [7.6, -14.4, 0], [7.6, -12.4, 0], [1.2, -12.4, 0], [1.2, -17.6, 0], [2.2, -17.8, 0], [2.2, -20.3, 0],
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
    this.y = heightAt(this.x, this.z, null, true);
    this.action = path[0][4] || '';
    if (path[0][3] != null) this.yaw = path[0][3];
  }
  Npc.prototype = Object.create(Person.prototype);
  Npc.prototype.update = function (dt) {
    if (this.plan) { this.updatePlan(dt); return; }
    const p = this.path[this.i];
    const k = 1 - Math.exp(-dt * 6);
    if (this.wait > 0) {
      this.wait -= dt;
      this.walk = lerp(this.walk, 0, k);
      if (p[3] != null) this.yaw = angleLerp(this.yaw, p[3], k);
      this.sit = lerp(this.sit, this.action === 'sit' ? 1 : 0, k);
      this.work = lerp(this.work, this.action === 'work' ? 1 : 0, k);
      // 앉거나 일하는 동안은 도착한 바닥 높이에 고정해요 (매번 다시 재면 의자 · 책상 · 지붕으로 조금씩 올라가요)
      if (this.baseY == null) this.baseY = heightAt(this.x, this.z, null, true);
      this.y = lerp(this.y, this.baseY + this.sit * 0.18, k);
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
    // 벽 · 가구 윗면은 건너뛰고, 계단처럼 낮은 턱만 올라서요
    this.baseY = standAt(this.x, this.z, this.y);
    this.y = lerp(this.y, this.baseY, 1 - Math.exp(-dt * 14));
  };

  // 할 일을 골라(plan) 길찾기로 걸어가요. task = { x, z, yaw, action, wait, spot }
  Npc.prototype.updatePlan = function (dt) {
    const k = 1 - Math.exp(-dt * 6), t = this.task;
    if (this.wait > 0) {
      this.wait -= dt;
      this.walk = lerp(this.walk, 0, k);
      if (this.action === 'lie') {
        this.lie = true; this.home = true; this.eyesShut = this.wait < 9;
        this.x = t.spot.x; this.z = t.spot.z; this.yaw = t.spot.yaw; this.lieY = t.spot.top + 0.14;
        return;
      }
      if (t && t.yaw != null) this.yaw = angleLerp(this.yaw, t.yaw, k);
      this.sit = lerp(this.sit, this.action === 'sit' ? 1 : 0, k);
      this.work = lerp(this.work, this.action === 'work' ? 1 : 0, k);
      // 앉거나 일하는 동안은 도착한 바닥 높이에 고정해요 (매번 다시 재면 의자 · 책상 · 지붕으로 조금씩 올라가요)
      if (this.baseY == null) this.baseY = heightAt(this.x, this.z, null, true);
      this.y = lerp(this.y, this.baseY + this.sit * 0.18, k);
      return;
    }
    if (this.lie) {
      this.lie = false; this.home = false; this.eyesShut = false; this.action = '';
      if (t.spot.occ === this) t.spot.occ = null;
      this.x = t.spot.a[0]; this.z = t.spot.a[1]; this.y = this.baseY = heightAt(this.x, this.z, null, true);
    }
    if (this.sit > 0.05 || this.work > 0.05) {
      this.sit = lerp(this.sit, 0, k);
      this.work = lerp(this.work, 0, k);
      return;
    }
    if (!this.route) {
      this.task = this.plan();
      this.route = NAV.find(this.x, this.z, this.task.x, this.task.z) || [[this.task.x, this.task.z]];
    }
    const q = this.route[0];
    if (q) {
      const dx = q[0] - this.x, dz = q[1] - this.z, d = Math.hypot(dx, dz), step = this.speed * dt;
      if (d <= step) { this.x = q[0]; this.z = q[1]; this.route.shift(); }
      else {
        this.x += (dx / d) * step; this.z += (dz / d) * step;
        this.yaw = angleLerp(this.yaw, Math.atan2(dx, dz), 1 - Math.exp(-dt * 10));
      }
      this.walk = lerp(this.walk, 1, k);
      this.phase += dt * this.speed * 5.2;
      this.baseY = standAt(this.x, this.z, this.y);
      this.y = lerp(this.y, this.baseY, 1 - Math.exp(-dt * 14));
    }
    if (!this.route.length) {
      const tk = this.task;
      this.route = null;
      if (tk.action === 'lie' && (tk.spot.occ && tk.spot.occ !== this || player.spot === tk.spot)) { this.wait = 0; this.action = ''; return; }
      if (tk.action === 'lie') tk.spot.occ = this;
      this.wait = tk.wait; this.action = tk.action || '';
    }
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
    document.getElementById('lookJoy').hidden = true;
    document.getElementById('actPad').hidden = true;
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
    'uniform mat4 uLightVP2;',
    'uniform vec3 uSunDirV;',
    'varying vec3 vN;',
    'varying vec3 vW;',
    'varying vec3 vC;',
    'varying vec4 vL;',
    'varying vec4 vL2;',
    'void main() {',
    '  vec4 w = uModel * vec4(aPos, 1.0);',
    '  vW = w.xyz;',
    '  vec3 x = uModel[0].xyz, y = uModel[1].xyz, z = uModel[2].xyz;',
    '  vN = normalize(cross(y, z) * aNor.x + cross(z, x) * aNor.y + cross(x, y) * aNor.z);',
    '  vC = aCol;',
    '  vec3 nn = normalize(vN);',
    '  float facing = 1.0 - abs(dot(nn, uSunDirV));',
    '  vec4 wl = vec4(w.xyz + nn * (0.04 + 0.08 * facing), 1.0);',
    '  vL = uLightVP * wl;',
    '  vL2 = uLightVP2 * wl;',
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
    'varying vec4 vL2;',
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
    'uniform sampler2D uShadow2;',
    'uniform float uTexel2;',
    'uniform vec4 uCut;', // 내 캐릭터 둘레 투시 원: 화면 x, y, 반지름(픽셀), 켜짐
    'uniform vec2 uCutD;', // 눈에서 캐릭터까지 거리, 발 높이
    'uniform vec4 uIn[6];',
    'uniform float uInY[6];',
    'float unpackDepth(vec4 c) {',
    '  return dot(c, vec4(1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0));',
    '}',
    'float shadowAt(float ndl) {',
    '  vec3 p = vL.xyz / vL.w * 0.5 + 0.5;',
    '  if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0 || p.z > 1.0) return 1.0;',
    '  float bias = 0.0006 + 0.0012 * (1.0 - ndl);',
    '  float s = 0.0;',
    '  for (int i = -1; i <= 1; i++) {',
    '    for (int j = -1; j <= 1; j++) {',
    '      float d = unpackDepth(texture2D(uShadow, p.xy + vec2(float(i), float(j)) * uTexel));',
    '      s += (p.z - bias > d) ? 0.0 : 1.0;',
    '    }',
    '  }',
    '  return s / 9.0;',
    '}',
    // 사람 · 그네처럼 움직이는 것의 그림자 (내 주변만, 2 x 2 표본)
    'float shadowDyn(float ndl) {',
    '  vec3 p = vL2.xyz / vL2.w * 0.5 + 0.5;',
    '  if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0 || p.z > 1.0) return 1.0;',
    '  float bias = 0.0008 + 0.0016 * (1.0 - ndl);',
    '  float s = 0.0;',
    '  for (int i = 0; i < 2; i++) {',
    '    for (int j = 0; j < 2; j++) {',
    '      float d = unpackDepth(texture2D(uShadow2, p.xy + (vec2(float(i), float(j)) - 0.5) * uTexel2));',
    '      s += (p.z - bias > d) ? 0.0 : 1.0;',
    '    }',
    '  }',
    '  return s / 4.0;',
    '}',
    'void main() {',
    // 카메라와 내 캐릭터 사이를 가리는 벽 · 건물은 캐릭터 둘레 원 안만 비워 보여요 (가장자리는 성기게)
    '  if (uCut.w > 0.5 && vW.y > uCutD.y && length(vW - uEye) < uCutD.x - 0.5) {',
    '    float e = length(gl_FragCoord.xy - uCut.xy) / uCut.z;',
    '    if (e < 0.8) discard;',
    '    if (e < 1.0) {',
    '      vec2 g = floor(mod(gl_FragCoord.xy, 2.0));',
    '      float th = (g.x * 2.0 + g.y + 0.5) / 4.0;',
    '      if ((e - 0.8) / 0.2 < th) discard;',
    '    }',
    '  }',
    '  vec3 n = normalize(vN);',
    '  vec3 base = vC * uTint;',
    '  float nd = dot(n, uSunDir);',
    '  float sh = nd > 0.0 ? min(shadowAt(nd), shadowDyn(nd)) : 0.0;',
    '  float wrap = clamp((nd + 0.20) / 1.20, 0.0, 1.0);',
    '  float toon = smoothstep(0.18, 0.34, wrap) * 0.60 + smoothstep(0.55, 0.73, wrap) * 0.40;',
    '  vec3 hemi = mix(uGround, uSky, n.y * 0.5 + 0.5);',
    '  vec3 col = base * (hemi + uSunCol * toon * sh);',
    '  float ind = 0.0;',
    '  for (int i = 0; i < 6; i++) {',
    '    vec4 r = uIn[i];',
    '    if (vW.x > r.x && vW.x < r.z && vW.z > r.y && vW.z < r.w && vW.y < uInY[i]) ind = 1.0;',
    '  }',
    '  col += base * vec3(0.22, 0.18, 0.13) * ind;',
    '  vec3 v = normalize(uEye - vW);',
    '  float rim = pow(1.0 - max(dot(n, v), 0.0), 3.0);',
    '  col += mix(base, vec3(1.0, 0.96, 0.88), 0.42) * rim * 0.085;',
    '  float lum = dot(col, vec3(0.299, 0.587, 0.114));',
    '  col = mix(vec3(lum), col, 1.12);',
    '  col = col / (1.0 + col * 0.27) * 1.24;',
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
  // 건물 · 땅 · 지붕(움직이지 않는 것)은 큰 지도에 처음 한 번만 그려 두고,
  // 사람 · 그네처럼 움직이는 것만 내 주변 작은 지도에 매 프레임 그려요.
  const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  const SHADOW = Math.min(2048, maxTex);
  const DSHADOW = 1024, DSPAN = 16; // 움직이는 것 그림자: 내 주변 ±16
  function shadowTarget(size) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fb = gl.createFramebuffer();
    const rb = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, size, size);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { tex, fb, size };
  }
  const SH_STATIC = shadowTarget(SHADOW), SH_DYN = shadowTarget(DSHADOW);
  const shadowTex = SH_STATIC.tex;
  let staticShadowDone = false;

  /* ---- 햇볕 ---- */
  const SUN = (function () {
    const v = [0.5, 0.78, 0.62];
    const l = Math.hypot(v[0], v[1], v[2]);
    return [v[0] / l, v[1] / l, v[2] / l];
  })();
  const LIGHT_CENTER = [(FENCE.x0 + FENCE.x1) / 2, 0, (FENCE.z0 + FENCE.z1) / 2];
  const LIGHT_VP = M.mul(
    M.ortho(-62, 62, -62, 62, 1, 190),
    M.lookAt([LIGHT_CENTER[0] + SUN[0] * 70, LIGHT_CENTER[1] + SUN[1] * 70, LIGHT_CENTER[2] + SUN[2] * 70], LIGHT_CENTER, [0, 1, 0])
  );
  const SKY = [0.73, 0.87, 0.93];

  /* ======================================================================
   * 12. 장면 올리기
   * ==================================================================== */

  buildWorld();

  /* ---- 진료동 서쪽 큰 석상 (링컨 기념관 좌상처럼 의자에 앉은 사람) ----
   * 장면에 한 번 구워 넣고, 겉모양을 따라 높이 지도를 만들어 바닥 · 막힘으로 써요.
   * 진료실 1 지붕 서쪽 끝 → 팔걸이 → 무릎 · 팔 → 어깨 → 수염 → 머리 꼭대기로 타고 올라가요. */
  const COLOSSUS = { x: -18.2, z: -36.6, k: 4.2, base: 1.2 };
  (function buildColossus() {
    const Q = COLOSSUS, k = Q.k, g = Q.base, b = WORLD;
    const STONE = [0.86, 0.85, 0.81], S2 = shade(STONE, 0.88);
    const shapes = [];
    const stoneOf = (c) => { const l = c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11; return [0.76 + l * 0.16, 0.75 + l * 0.16, 0.72 + l * 0.15]; };
    function part(geo, m, col, solid) { b.add(geo, m, col, 0.02); if (solid !== false) shapes.push({ geo, m }); }
    function sbox(x0, x1, z0, z1, y0, y1, col) { part(GEO.cube, M.chain(M.T((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), M.S(x1 - x0, y1 - y0, z1 - z0)), col); }
    // 받침대(두 단)와 앞 계단: 바닥 · 막힘은 따로 넣어요
    const P0 = [Q.x - 3.3, Q.x + 3.3, Q.z - 2.6, Q.z + 3.4];
    boxUp(b, P0[0] - 0.3, P0[1] + 0.3, P0[2] - 0.3, P0[3] + 0.3, 0, 0.35, S2, 0.02);
    boxUp(b, P0[0], P0[1], P0[2], P0[3], 0.35, g, STONE, 0.02);
    addBlock(P0[0] - 0.3, P0[1] + 0.3, P0[2] - 0.3, P0[3] + 0.3, null, 0.35); addFloor(P0[0] - 0.3, P0[1] + 0.3, P0[2] - 0.3, P0[3] + 0.3, 0.35, true);
    addBlock(P0[0], P0[1], P0[2], P0[3], null, g); addFloor(P0[0], P0[1], P0[2], P0[3], g, true);
    boxUp(b, Q.x - 1.6, Q.x + 1.6, P0[3] + 0.3, P0[3] + 0.75, 0, 0.75, S2, 0.02);
    addBlock(Q.x - 1.6, Q.x + 1.6, P0[3] + 0.3, P0[3] + 0.75, null, 0.75); addFloor(Q.x - 1.6, Q.x + 1.6, P0[3] + 0.3, P0[3] + 0.75, 0.75, true);
    // 의자 (Q.x, g 를 바닥 가운데로, k 배): 앉는 판 · 높은 등받이 · 막힌 팔걸이
    const U = (x0, x1, z0, z1, y0, y1, col) => sbox(Q.x + x0 * k, Q.x + x1 * k, Q.z + z0 * k, Q.z + z1 * k, g + y0 * k, g + y1 * k, col);
    U(-0.4, 0.4, -0.32, 0.14, 0, 0.47, STONE);
    U(-0.4, 0.4, -0.46, -0.32, 0, 1.3, STONE);
    U(-0.44, 0.44, -0.5, -0.28, 1.3, 1.36, S2);
    [-1, 1].forEach(function (sd) {
      U(sd > 0 ? 0.4 : -0.6, sd > 0 ? 0.6 : -0.4, -0.46, 0.2, 0, 0.6, STONE);
      U(sd > 0 ? 0.38 : -0.62, sd > 0 ? 0.62 : -0.38, -0.48, 0.24, 0.6, 0.66, S2);
      U(sd > 0 ? 0.43 : -0.57, sd > 0 ? 0.57 : -0.43, 0.2, 0.24, 0.05, 0.55, S2); // 팔걸이 앞 기둥 장식
      // 등받이 모서리 기둥 머리 (동쪽은 머리로 오르는 발판)
      U(sd > 0 ? 0.3 : -0.44, sd > 0 ? 0.44 : -0.3, -0.5, -0.3, 1.3, 1.43, STONE);
      part(GEO.ball, M.chain(M.T(Q.x + sd * 0.37 * k, g + 1.43 * k + 0.15, Q.z - 0.4 * k), M.S(0.42, 0.4, 0.42)), S2, false);
    });
    // 동쪽 팔걸이 · 등받이에 늘어뜨린 깃발 (진료실 1 지붕에서 건너뛰는 발판)
    U(0.4, 0.75, -0.5, -0.1, 0.66, 1.26, [0.8, 0.78, 0.72]);
    for (let i = 0; i < 4; i++) U(0.74, 0.77, -0.48 + i * 0.1, -0.44 + i * 0.1, 0.7, 1.24, S2); // 깃발 주름
    // 사람: 가운 입은 원장 모습을 돌빛으로
    const p = new Person(LOOKS.doctor);
    p.x = Q.x; p.z = Q.z; p.y = g + 0.17; p.sit = 1; p.yaw = 0;
    const Sc = M.chain(M.T(Q.x, g, Q.z), M.S(k, k, k), M.T(-Q.x, -g, -Q.z));
    let head = null, hs = 0;
    p.parts(0).forEach(function (q) {
      const m = M.mul(Sc, q[1]);
      part(q[0], m, stoneOf(q[2]));
      if (q[2] === SKIN && q[0] === GEO.soft) { const sz = Math.hypot(m[0], m[1], m[2]); if (sz > hs) { hs = sz; head = m; } }
    });
    // 수염 (링컨처럼 턱수염): 어깨에서 머리로 오르는 발판도 돼요
    if (head) {
      const hf = M.mul(head, M.S(1 / 0.75, 1 / 0.69, 1 / 0.65));
      part(GEO.soft, M.chain(hf, M.T(0, -0.3, 0.16), M.S(0.66, 0.42, 0.5)), stoneOf([0.3, 0.3, 0.3]));
    }
    // 높이 지도: 칸마다 위에서 내려다본 가장 높은 겉면
    function inv(m) {
      const a = m[0], b1 = m[1], c = m[2], d = m[4], e = m[5], f = m[6], gg = m[8], h = m[9], i = m[10];
      const A = e * i - f * h, B = -(d * i - f * gg), Cc = d * h - e * gg, det = a * A + b1 * B + c * Cc;
      const r = [A / det, -(b1 * i - c * h) / det, (b1 * f - c * e) / det, 0, B / det, (a * i - c * gg) / det, -(a * f - c * d) / det, 0, Cc / det, -(a * h - b1 * gg) / det, (a * e - b1 * d) / det, 0, 0, 0, 0, 1];
      const tx = m[12], ty = m[13], tz = m[14];
      r[12] = -(r[0] * tx + r[4] * ty + r[8] * tz); r[13] = -(r[1] * tx + r[5] * ty + r[9] * tz); r[14] = -(r[2] * tx + r[6] * ty + r[10] * tz);
      return r;
    }
    const SPH = (geo) => geo === GEO.soft || geo === GEO.detail || geo === GEO.ball;
    shapes.forEach(function (o) { o.iv = inv(o.m); o.sph = SPH(o.geo); });
    function topAt(x, z) {
      let best = -1;
      shapes.forEach(function (o) {
        const v = o.iv;
        const l0 = [v[0] * x + v[8] * z + v[12], v[1] * x + v[9] * z + v[13], v[2] * x + v[10] * z + v[14]];
        const d = [v[4], v[5], v[6]];
        let hi;
        if (o.sph) {
          const A = d[0] * d[0] + d[1] * d[1] + d[2] * d[2], B = 2 * (l0[0] * d[0] + l0[1] * d[1] + l0[2] * d[2]), Cq = l0[0] * l0[0] + l0[1] * l0[1] + l0[2] * l0[2] - 0.25;
          const D = B * B - 4 * A * Cq;
          if (D < 0) return;
          hi = (-B + Math.sqrt(D)) / (2 * A);
        } else {
          let lo = -1e9; hi = 1e9;
          for (let j = 0; j < 3; j++) {
            if (Math.abs(d[j]) < 1e-9) { if (Math.abs(l0[j]) > 0.5) return; continue; }
            let t0 = (-0.5 - l0[j]) / d[j], t1 = (0.5 - l0[j]) / d[j];
            if (t0 > t1) { const t = t0; t0 = t1; t1 = t; }
            lo = Math.max(lo, t0); hi = Math.min(hi, t1);
          }
          if (lo > hi) return;
        }
        if (hi > best) best = hi;
      });
      return best;
    }
    const CELL = 0.3, X0 = Q.x - 3.3, X1 = Q.x + 3.3, Z0 = Q.z - 2.6, Z1 = Q.z + 3.4;
    const nx = Math.round((X1 - X0) / CELL), nz = Math.round((Z1 - Z0) / CELL);
    Q.map = []; Q.cell = CELL; Q.X0 = X0; Q.Z0 = Z0; Q.nx = nx; Q.nz = nz;
    for (let j = 0; j < nz; j++) {
      const row = [];
      for (let i = 0; i < nx; i++) {
        const t = topAt(X0 + (i + 0.5) * CELL, Z0 + (j + 0.5) * CELL);
        row.push(t > g + 0.05 ? Math.round(t * 10) / 10 : 0);
      }
      Q.map.push(row);
      // 같은 높이 칸은 이어 붙여 하나로
      for (let i = 0; i < nx;) {
        let e = i + 1;
        while (e < nx && row[e] === row[i]) e++;
        if (row[i] > 0) {
          const xa = X0 + i * CELL, xb = X0 + e * CELL, za = Z0 + j * CELL, zb = za + CELL;
          addBlock(xa, xb, za, zb, null, row[i]); addFloor(xa, xb, za, zb, row[i], true);
        }
        i = e;
      }
    }
  })();
  // 벽 윗면과 그 위 지붕 사이 틈을 회벽으로 메우고, 막힘 · 윗면도 지붕 높이까지 올려요
  (function fillRoofGaps() {
    const roofAt = (x, z) => { let r = -1; roofSurfs.forEach(function (o) { r = Math.max(r, roofHeight(o, x, z)); }); return r; };
    WALL_LINES.forEach(function (w) {
      const n = Math.max(1, Math.ceil((w.a1 - w.a0) / 1.0)), step = (w.a1 - w.a0) / n, t = w.th / 2;
      for (let i = 0; i < n; i++) {
        const a = w.a0 + i * step, c = a + step;
        const P = (u) => (w.axis === 'x' ? [u, w.at] : [w.at, u]);
        const p0 = P(a + 0.02), p1 = P(c - 0.02), pm = P((a + c) / 2);
        const r0 = roofAt(p0[0], p0[1]), r1 = roofAt(p1[0], p1[1]), rm = roofAt(pm[0], pm[1]);
        if (r0 < 0 || r1 < 0 || rm < 0) continue;
        // 지붕이 기운 쪽 겉면(두께 + 나무띠)이 튀어나오지 않게 양쪽 겉면 높이도 봐요
        let top = Math.min(r0, r1, rm);
        [a, (a + c) / 2, c].forEach(function (u) {
          [-1, 1].forEach(function (sd) {
            const q = P(u), off = sd * (t + 0.04);
            const r = w.axis === 'x' ? roofAt(q[0], q[1] + off) : roofAt(q[0] + off, q[1]);
            if (r >= 0) top = Math.min(top, r);
          });
        });
        top -= 0.04;
        if (top - w.y1 < 0.05 || top - w.y1 > 4.5) continue;
        if (w.axis === 'x') {
          boxUp(WORLD, a, c, w.at - t, w.at + t, w.y1 - 0.01, top, C.plaster);
          boxUp(WORLD, a, c, w.at - t - 0.02, w.at + t + 0.02, w.y1 - 0.01, w.y1 + 0.08, C.wood);
          addBlock(a, c, w.at - t - 0.05, w.at + t + 0.05, w.y1 - 0.05, top);
          addFloor(a, c, w.at - t - 0.05, w.at + t + 0.05, top, true);
        } else {
          boxUp(WORLD, w.at - t, w.at + t, a, c, w.y1 - 0.01, top, C.plaster);
          boxUp(WORLD, w.at - t - 0.02, w.at + t + 0.02, a, c, w.y1 - 0.01, w.y1 + 0.08, C.wood);
          addBlock(w.at - t - 0.05, w.at + t + 0.05, a, c, w.y1 - 0.05, top);
          addFloor(w.at - t - 0.05, w.at + t + 0.05, a, c, top, true);
        }
      }
    });
  })();
  blocks.forEach(function (k) {
    if (k.y1 >= 1e8) k.y1 = heightAt((k.x0 + k.x1) / 2, (k.z0 + k.z1) / 2, null, true) + 2.4;
  });
  const worldMeshes = uploadBatch(WORLD);
  const IN_RECTS = new Float32Array(24), IN_TOPS = new Float32Array(6);
  INDOOR.slice(0, 6).forEach(function (r, i) {
    IN_RECTS.set([r[0], r[1], r[2], r[3]], i * 4);
    IN_TOPS[i] = r[4];
  });
  ROOFS.forEach(function (r) {
    r.meshes = uploadBatch(r.batch);
    r.batch = null;
  });
  const UNIT = new Map(Object.values(GEO).map((geo) => [geo, uploadGeo(geo)]));

  /* ---- 강의실 스크린: 오늘의 밈 강의 ---- */
  // [밈, 사용법, 예시]  날짜(한국 시간)마다 하나씩 돌아가요
  const MEMES = [
    ['야르~', '기분이 좋을 때', '와 고기 노릇노릇 구운 거 한입하면 야르~'],
    ['킹받네', '은근히 약 오를 때 (킹 + 열받다)', '알람 끄고 5분 더 잤는데 지각, 킹받네'],
    ['갓생', '부지런하고 알차게 사는 하루', '6시 기상에 운동까지, 오늘 갓생 산다'],
    ['중꺾마', '중요한 건 꺾이지 않는 마음', '시험은 망했어도 중꺾마'],
    ['알잘딱깔센', '알아서 잘 딱 깔끔하고 센스 있게', '회식 장소는 알잘딱깔센으로 부탁해요'],
    ['어쩔티비', '장난스럽게 받아칠 때 (어쩌라고 TV나 봐)', '숙제 했냐고? 어쩔티비'],
    ['국룰', '모두가 아는 국민 규칙', '라면엔 김치가 국룰'],
    ['사바사', '사람 바이 사람, 사람마다 달라요', '민트초코 호불호는 사바사'],
    ['내또출', '내일 또 출근', '주말이 벌써 끝났네, 내또출'],
    ['꾸안꾸', '꾸민 듯 안 꾸민 듯 자연스럽게', '오늘 옷은 꾸안꾸 느낌으로'],
    ['머선129', '무슨 일이고, 깜짝 놀랄 때', '택배가 열 개나 왔다고? 머선129'],
    ['오히려 좋아', '안 좋은 일도 좋게 받아들일 때', '비 와서 약속 취소? 오히려 좋아'],
    ['많관부', '많은 관심 부탁드립니다', '새로 연 쉼방, 많관부'],
    ['점메추', '점심 메뉴 추천해 줘', '오늘 점메추 받아요'],
    ['가보자고', '해 보자, 시작하자', '오늘 대청소 가보자고'],
    ['폼 미쳤다', '상태나 솜씨가 최고일 때', '오늘 머리 세팅 폼 미쳤다'],
    ['럭키비키', '무슨 일이든 행운으로 여길 때', '빵이 딱 하나 남았네? 내 거라서 럭키비키'],
    ['추구미', '내가 닮고 싶은 분위기', '이 한옥 마루가 내 추구미'],
    ['얼죽아', '얼어 죽어도 아이스 아메리카노', '한겨울에도 얼죽아'],
    ['스불재', '스스로 불러온 재앙', '밤새 게임하고 아침에 지각, 스불재'],
    ['자만추', '자연스러운 만남 추구', '소개팅보다 자만추파예요'],
    ['웃프다', '웃기면서 슬플 때', '월급이 통장을 스쳐 갔다, 웃프다'],
    ['할많하않', '할 말은 많지만 하지 않겠다', '오늘 회의는... 할많하않'],
    ['오운완', '오늘 운동 완료', '스쿼트 100개 끝, 오운완'],
    ['킹정', '완전 인정 (킹 + 인정)', '마루에 누우면 최고다? 킹정'],
    ['그 잡채', '그 자체를 재미있게 부를 때', '이 국밥은 행복 그 잡채'],
    ['갑분싸', '갑자기 분위기가 싸해질 때', '아재 개그 한 방에 갑분싸'],
    ['완내스', '완전 내 스타일', '이 찻잔 완내스'],
    ['인생샷', '인생 최고의 사진', '연지루 앞에서 인생샷 건졌어요'],
    ['~각', '그렇게 될 분위기', '일이 일찍 끝났다, 오늘 칼퇴각'],
    ['별다줄', '별걸 다 줄인다', '별다줄도 줄임말이라니 별다줄'],
  ];
  function kstDay() { return Math.floor((Date.now() + 9 * 3600 * 1000) / 86400000); }
  const MEME_START = Date.UTC(2026, 11, 2) / 86400000; // 2026년 12월 2일이 첫 밈(야르~)
  function memeOfDay(day) { const i = day - MEME_START; return MEMES[((i % MEMES.length) + MEMES.length) % MEMES.length]; }

  const SLIDE = document.createElement('canvas');
  SLIDE.width = 1024; SLIDE.height = 512;
  function wrapLines(ctx, text, maxW) {
    const out = [];
    let line = '';
    for (const ch of text) {
      if (ctx.measureText(line + ch).width > maxW && line) { out.push(line); line = ch.trim() ? ch : ''; }
      else line += ch;
    }
    if (line) out.push(line);
    return out;
  }
  function drawSlide(day) {
    const m = memeOfDay(day), ctx = SLIDE.getContext('2d'), W = SLIDE.width, H = SLIDE.height;
    const FONT = "'Apple SD Gothic Neo', 'Noto Sans KR', 'Malgun Gothic', sans-serif";
    ctx.fillStyle = hx(0xfbf6ea); ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = hx(0x2e6b55); ctx.fillRect(0, 0, W, 78);
    ctx.fillStyle = hx(0xffffff); ctx.textBaseline = 'middle';
    ctx.font = 'bold 40px ' + FONT; ctx.textAlign = 'left';
    ctx.fillText('오늘의 밈 강의', 40, 40);
    const d = new Date((day * 86400000));
    ctx.font = '30px ' + FONT; ctx.textAlign = 'right';
    ctx.fillText((d.getUTCMonth() + 1) + '월 ' + d.getUTCDate() + '일', W - 40, 40);
    ctx.textAlign = 'left';
    ctx.fillStyle = hx(0x2a2723);
    let size = 112;
    ctx.font = 'bold ' + size + 'px ' + FONT;
    while (ctx.measureText('\u201c' + m[0] + '\u201d').width > W - 80 && size > 60) { size -= 6; ctx.font = 'bold ' + size + 'px ' + FONT; }
    ctx.fillText('\u201c' + m[0] + '\u201d', 40, 170);
    ctx.fillStyle = hx(0xc0583d); ctx.fillRect(40, 244, 120, 6);
    ctx.fillStyle = hx(0x2a2723);
    ctx.font = 'bold 40px ' + FONT;
    ctx.fillText('사용법', 40, 300);
    ctx.font = '40px ' + FONT;
    ctx.fillText(': ' + m[1], 170, 300);
    ctx.font = '36px ' + FONT;
    ctx.fillStyle = hx(0x4a4540);
    const lines = wrapLines(ctx, '예시) \u201c' + m[2] + '\u201d', W - 80);
    lines.slice(0, 2).forEach(function (t, i) { ctx.fillText(t, 40, 370 + i * 50); });
    ctx.font = '22px ' + FONT; ctx.fillStyle = hx(0x8a837a); ctx.textAlign = 'right';
    ctx.fillText('매일 자정에 새 밈으로 바뀌어요', W - 40, H - 28);
  }
  const slideTex = gl.createTexture();
  let BOARD_READY = false;
  let slideDay = -1;
  function refreshSlide() {
    const day = kstDay();
    if (day === slideDay) return;
    slideDay = day;
    drawSlide(day);
    if (typeof paintBoard === 'function' && BOARD_READY) paintBoard(day);
    gl.bindTexture(gl.TEXTURE_2D, slideTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, SLIDE);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  refreshSlide();
  setInterval(refreshSlide, 60000);
  const PT = (function () {
    const vs = ['attribute vec3 aPos;', 'attribute vec2 aUV;', 'uniform mat4 uVP;', 'varying vec2 vUV;',
      'void main() { vUV = aUV; gl_Position = uVP * vec4(aPos, 1.0); }'].join('\n');
    const fs = ['precision mediump float;', 'uniform sampler2D uTex;', 'varying vec2 vUV;',
      'void main() { vec4 c = texture2D(uTex, vUV); if (c.a < 0.5) discard; gl_FragColor = vec4(c.rgb * 1.05, 1.0); }'].join('\n');
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, 'aPos');
    gl.bindAttribLocation(p, 1, 'aUV');
    gl.linkProgram(p);
    const z = HALL.z0 + 0.26, x0 = 30.15 + HDX, x1 = 39.85 + HDX, y0 = 2.45, y1 = 7.25;
    const pos = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, pos);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([x0, y0, z, x1, y0, z, x1, y1, z, x0, y0, z, x1, y1, z, x0, y1, z]), gl.STATIC_DRAW);
    const uv = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, uv);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1]), gl.STATIC_DRAW);
    return { p, pos, uv, uVP: gl.getUniformLocation(p, 'uVP'), uTex: gl.getUniformLocation(p, 'uTex') };
  })();
  const SIGN_ATLAS = document.createElement('canvas');
  SIGN_ATLAS.width = 1024; SIGN_ATLAS.height = 2048;
  const SIGN_CW = 512, SIGN_CH = 128, SIGN_COLS = 2;
  const signTex = gl.createTexture();
  function paintSign(i) {
    const sg = SIGNS[i], ctx = SIGN_ATLAS.getContext('2d');
    const x0 = (i % SIGN_COLS) * SIGN_CW, y0 = Math.floor(i / SIGN_COLS) * SIGN_CH;
    // 현판 비율에 맞춰 칸 안 그릴 너비를 정해요
    const cw = SIGN_CW, chh = Math.min(SIGN_CH, Math.round(SIGN_CW * sg.h / sg.w));
    sg.vh = chh / SIGN_CH;
    const FONT = "'Apple SD Gothic Neo', 'Noto Sans KR', 'Malgun Gothic', sans-serif";
    ctx.save();
    ctx.translate(x0, y0);
    ctx.clearRect(0, 0, SIGN_CW, SIGN_CH);
    ctx.fillStyle = hx(0x4a2f1d); ctx.fillRect(0, 0, cw, chh);
    ctx.strokeStyle = hx(0xcaa25a); ctx.lineWidth = 5; ctx.strokeRect(9, 9, cw - 18, chh - 18);
    ctx.fillStyle = hx(0xf4e7c6); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const avail = cw - 60;
    if (sg.sub) {
      ctx.font = '22px ' + FONT; ctx.fillStyle = hx(0xd9c08a);
      ctx.fillText(sg.sub, cw / 2, chh * 0.3);
      let fs = Math.round(chh * 0.42);
      ctx.font = 'bold ' + fs + 'px ' + FONT;
      while (ctx.measureText(sg.text).width > avail && fs > 16) { fs -= 2; ctx.font = 'bold ' + fs + 'px ' + FONT; }
      ctx.fillStyle = hx(0xf4e7c6);
      ctx.fillText(sg.text, cw / 2, chh * 0.66);
    } else {
      let fs = Math.round(chh * 0.56);
      ctx.font = 'bold ' + fs + 'px ' + FONT;
      while (ctx.measureText(sg.text).width > avail && fs > 16) { fs -= 2; ctx.font = 'bold ' + fs + 'px ' + FONT; }
      ctx.fillText(sg.text, cw / 2, chh * 0.53);
    }
    ctx.restore();
  }
  function uploadSigns() {
    gl.bindTexture(gl.TEXTURE_2D, signTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, SIGN_ATLAS);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  const SIGN_GEO = (function () {
    SIGNS.forEach(function (sg, i) { paintSign(i); });
    uploadSigns();
    const pos = [], uv = [];
    SIGNS.forEach(function (sg, i) {
      const d = 0.065, hw = sg.w / 2, y0 = sg.y - sg.h / 2, y1 = sg.y + sg.h / 2;
      let cx = sg.x, cz = sg.z, rx = 0, rz = 0;
      if (sg.face === '+z') { cz += d; rx = 1; } else if (sg.face === '-z') { cz -= d; rx = -1; }
      else if (sg.face === '+x') { cx += d; rz = -1; } else { cx -= d; rz = 1; }
      const L = [cx - rx * hw, cz - rz * hw], R = [cx + rx * hw, cz + rz * hw];
      const u0 = (i % SIGN_COLS) / SIGN_COLS, u1 = u0 + 1 / SIGN_COLS;
      const AH = SIGN_ATLAS.height, vt = 1 - Math.floor(i / SIGN_COLS) * SIGN_CH / AH, vb = vt - (sg.vh * SIGN_CH) / AH;
      pos.push(L[0], y0, L[1], R[0], y0, R[1], R[0], y1, R[1], L[0], y0, L[1], R[0], y1, R[1], L[0], y1, L[1]);
      uv.push(u0, vb, u1, vb, u1, vt, u0, vb, u1, vt, u0, vt);
    });
    const pb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, pb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pos), gl.STATIC_DRAW);
    const ub = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, ub);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(uv), gl.STATIC_DRAW);
    return { pos: pb, uv: ub, n: SIGNS.length * 6 };
  })();
  function setSign(i, text, sub) {
    if (i == null || !SIGNS[i]) return;
    SIGNS[i].text = text; SIGNS[i].sub = sub || '';
    paintSign(i);
    uploadSigns();
  }
  const BOARD_CANVAS = document.createElement('canvas');
  BOARD_CANVAS.width = 1024; BOARD_CANVAS.height = 512;
  const boardTex = gl.createTexture();
  function paintBoard(day) {
    const ctx = BOARD_CANVAS.getContext('2d'), W = 1024, Hh = 512;
    const FONT = "'Apple SD Gothic Neo', 'Noto Sans KR', 'Malgun Gothic', sans-serif";
    ctx.fillStyle = hx(0xc99a66); ctx.fillRect(0, 0, W, Hh);
    // 코르크 점무늬
    for (let i = 0; i < 900; i++) {
      ctx.fillStyle = i % 2 ? hx(0x785028, 0.18) : hx(0xffebc8, 0.16);
      ctx.fillRect((i * 97) % W, (i * 53 + (i >> 3) * 7) % Hh, 3, 3);
    }
    ctx.fillStyle = hx(0x4a2f1d); ctx.fillRect(0, 0, W, 64);
    ctx.fillStyle = hx(0xf4e7c6); ctx.font = 'bold 38px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('알림판', W / 2, 33);
    const meme = memeOfDay(day)[0];
    POSTERS.forEach(function (ps, i) {
      ctx.save();
      ctx.translate(POSTER_CX(i), POSTER_CY); ctx.rotate([-0.035, 0.02, -0.015, 0.025][i]); ctx.scale(POSTER_S, POSTER_S);
      drawPoster(ctx, ps, i, meme, true);
      ctx.restore();
    });
    paintBoardTex();
  }
  // 포스터 한 장 (가운데가 0, 0)
  const POSTER_W = 290, POSTER_H = 400, POSTER_CY = 288, POSTER_S = 0.8;
  const POSTER_CX = (i) => (1024 / POSTERS.length) * (i + 0.5);
  function drawPoster(ctx, ps, i, meme, shadow) {
      const pw = POSTER_W, ph = POSTER_H;
      const FONT = "'Apple SD Gothic Neo', 'Noto Sans KR', 'Malgun Gothic', sans-serif";
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      if (shadow) { ctx.fillStyle = hx(0x000000, 0.18); ctx.fillRect(-pw / 2 + 6, -ph / 2 + 8, pw, ph); }
      ctx.fillStyle = hx(0xfffaf0); ctx.fillRect(-pw / 2, -ph / 2, pw, ph);
      ctx.fillStyle = ps.color; ctx.fillRect(-pw / 2, -ph / 2, pw, 84);
      ctx.fillStyle = hx(0xffffff); ctx.font = 'bold 34px ' + FONT;
      ctx.fillText(ps.title, 0, -ph / 2 + 44);
      ctx.fillStyle = hx(0x2a2723);
      const lines = ps.kind === 'lecture' ? [ps.lines[0], ps.lines[1], '\u201c' + meme + '\u201d'] : ps.lines;
      lines.forEach(function (t, k) {
        const big = (ps.kind === 'herb' && k === 0) || (ps.kind === 'lecture' && k === 2) || (ps.kind === 'devlog' && k === 0);
        let fs = big ? 54 : 28;
        ctx.font = (big ? 'bold ' : '') + fs + 'px ' + FONT;
        while (ctx.measureText(t).width > pw - 30 && fs > 16) { fs -= 2; ctx.font = (big ? 'bold ' : '') + fs + 'px ' + FONT; }
        ctx.fillText(t, 0, -ph / 2 + (ps.kind === 'devlog' ? 140 + k * 62 : 150 + k * 70) + (big ? 6 : 0));
      });
      // 압정
      ctx.fillStyle = [hx(0xd0453a), hx(0x3a7bd0), hx(0xe0b020), hx(0x3aa070)][i];
      ctx.beginPath(); ctx.arc(0, -ph / 2 + 14, 9, 0, Math.PI * 2); ctx.fill();
  }
  function paintBoardTex() {
    gl.bindTexture(gl.TEXTURE_2D, boardTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, BOARD_CANVAS);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  BOARD_READY = true;
  paintBoard(kstDay());
  // 알림판 포스터: 상호작용하면 화면에 크게 보여 줘요
  const POSTER_SPOTS = POSTERS.map(function (ps, i) {
    // 북쪽을 보니 보는 사람 왼쪽(그림 왼쪽)이 큰 x
    const B = BOARD, xa = B.x + B.w / 2;
    const xc = xa - (POSTER_CX(i) / 1024) * B.w, hx = (POSTER_W * POSTER_S / 1024) * B.w / 2;
    const yc = B.y0 + (1 - POSTER_CY / 512) * (B.y1 - B.y0), hy = (POSTER_H * POSTER_S / 512) * (B.y1 - B.y0) / 2;
    return { i, box: [xc - hx, xc + hx, yc - hy, yc + hy, B.z - 0.12, B.z + 0.02] };
  });
  const posterView = document.getElementById('posterView'), posterCanvas = document.getElementById('posterCanvas');
  function drawDevlog() {
    const W = 580, line = 44, Hh = 200 + DEVLOG.items.length * line + 70 + DEVLOG.before.length * 36 + 40;
    posterCanvas.width = W; posterCanvas.height = Hh;
    const ctx = posterCanvas.getContext('2d');
    const FONT = "'Apple SD Gothic Neo', 'Noto Sans KR', 'Malgun Gothic', sans-serif";
    ctx.fillStyle = hx(0xfffaf0); ctx.fillRect(0, 0, W, Hh);
    ctx.fillStyle = hx(0x3a6f8f); ctx.fillRect(0, 0, W, 130);
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    ctx.fillStyle = hx(0xffffff); ctx.font = 'bold 44px ' + FONT; ctx.fillText('개발일지', 32, 52);
    ctx.font = '26px ' + FONT; ctx.fillText('버전 ' + DEVLOG.version + '  ·  ' + DEVLOG.date, 32, 100);
    ctx.fillStyle = hx(0x2a2723); ctx.font = 'bold 26px ' + FONT; ctx.fillText('오늘 바뀐 것', 32, 168);
    ctx.font = '24px ' + FONT;
    DEVLOG.items.forEach(function (t, k) {
      const y = 214 + k * line;
      ctx.fillStyle = hx(0x3a6f8f); ctx.beginPath(); ctx.arc(42, y, 5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = hx(0x2a2723); ctx.fillText(t, 60, y);
    });
    let y = 214 + DEVLOG.items.length * line + 30;
    ctx.fillStyle = hx(0x8a837a); ctx.font = 'bold 22px ' + FONT; ctx.fillText('지난 버전', 32, y);
    ctx.font = '21px ' + FONT;
    DEVLOG.before.forEach(function (t, k) { ctx.fillText(t, 32, y + 38 + k * 36); });
  }
  function openPoster(i) {
    releaseForUi();
    promoOpen = null; if (posterLink) posterLink.hidden = true;
    posterCanvas.setAttribute('aria-label', '알림판 포스터');
    if (POSTERS[i].kind === 'devlog') { drawDevlog(); posterView.hidden = false; posterView.classList.add('is-long'); Sound.click(true); return; }
    posterView.classList.remove('is-long');
    const ctx = posterCanvas.getContext('2d'), k = 2;
    posterCanvas.width = POSTER_W * k; posterCanvas.height = POSTER_H * k;
    ctx.setTransform(k, 0, 0, k, POSTER_W * k / 2, POSTER_H * k / 2);
    drawPoster(ctx, POSTERS[i], i, memeOfDay(kstDay())[0], false);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    posterView.hidden = false;
    Sound.click(true);
  }
  function closePoster() { posterView.hidden = true; }
  document.getElementById('posterClose').addEventListener('click', function () { this.blur(); closePoster(); });
  posterView.addEventListener('click', function (e) { if (e.target === posterView) closePoster(); });
  window.addEventListener('keydown', function (e) { if (!posterView.hidden && (e.code === 'Escape' || e.code === 'KeyE')) { e.stopImmediatePropagation(); closePoster(); } }, true);
  /* ---- 홍보 배너 (서버판에서만 net.js 가 MetaClinic.addPromo 로 넣어요. 로빈판에는 없어요) ----
   * 땅에 세운 엑스배너처럼 서 있는 그림 한 장. 상호작용하면 크게 보이고, 단추를 누르면 링크를 열어요(여는 일은 넣은 쪽이 맡아요). */
  const PROMOS = [];
  let hallSlot = 0; // 강의 게시판 포스터 자리 (MetaClinic.addPromo spot 'hall')
  const posterLink = document.getElementById('posterLink');
  let promoOpen = null;
  function addPromo(o) {
    if (!o || !o.image || !o.image.width) return;
    const img = o.image, w = o.w || 0.8, h = w * img.height / img.width;
    const x = o.x, z = o.z, y0 = o.y0 === undefined ? 0.12 : o.y0, y1 = y0 + h, face = o.face || '+z';
    // 텍스처는 세로 1536 에 맞춰 줄여요
    const tc = document.createElement('canvas'), th = Math.min(1536, img.height), tw = Math.round(th * img.width / img.height);
    tc.width = tw; tc.height = th;
    tc.getContext('2d').drawImage(img, 0, 0, tw, th);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, tc);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const uv = [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1];
    const ub = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, ub); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(uv), gl.STATIC_DRAW);
    const pr = { img, tex, pos: gl.createBuffer(), uv: ub, title: String(o.title || '홍보'), button: String(o.button || '자세히 보기'), open: o.open };
    placePromo(pr, x, z, y0, w, face);
    PROMOS.push(pr);
    return pr;
  }
  // 홍보 그림을 놓을 자리 · 크기 · 방향 (돌려 보이는 게시판은 자리를 바꿔 다시 놓아요)
  function placePromo(pr, x, z, y0, w, face) {
    const y1 = y0 + w * pr.img.height / pr.img.width;
    // 앞면 방향(face)의 보는 사람 오른쪽: +z → +x, -z → -x, +x → -z, -x → +z. 뒷면은 같은 그림을 뒤집어 붙여요(양면)
    const R = { '+z': [1, 0], '-z': [-1, 0], '+x': [0, -1], '-x': [0, 1] }[face] || [1, 0];
    const N = { '+z': [0, 1], '-z': [0, -1], '+x': [1, 0], '-x': [-1, 0] }[face] || [0, 1];
    const P = (s, f) => [x + R[0] * s * w / 2 + N[0] * f, z + R[1] * s * w / 2 + N[1] * f];
    const aF = P(-1, 0.01), bF = P(1, 0.01), aB = P(-1, -0.01), bB = P(1, -0.01);
    const pos = [aF[0], y0, aF[1], bF[0], y0, bF[1], bF[0], y1, bF[1], aF[0], y0, aF[1], bF[0], y1, bF[1], aF[0], y1, aF[1],
      bB[0], y0, bB[1], aB[0], y0, aB[1], aB[0], y1, aB[1], bB[0], y0, bB[1], aB[0], y1, aB[1], bB[0], y1, bB[1]];
    const alongX = N[0] === 0;
    gl.bindBuffer(gl.ARRAY_BUFFER, pr.pos); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pos), gl.STATIC_DRAW);
    pr.x = x; pr.z = z;
    pr.box = alongX ? [x - w / 2, x + w / 2, y0, y1, z - 0.15, z + 0.15] : [x - 0.15, x + 0.15, y0, y1, z - w / 2, z + w / 2];
  }
  // 돌려 보이는 자리: 칸 수만큼 걸고, 그림이 더 많으면 period 초마다 한 장씩 밀어 돌려요
  //   promoBoard: 대문 안 왼쪽 홍보 게시판 (세 칸, 8초)
  //   billboard: 대문 밖 오른쪽 전광판 (한 칸, 6초)
  const ROT = {
    promoBoard: { slots: [-0.93, 0, 0.93], w: 0.85, max: 12, period: 8, at: (k) => [PBOARD.x - [-0.93, 0, 0.93][k], PBOARD.z - 0.03, PBOARD.y0 + 0.06, '-z'] },
    billboard: { slots: [0], w: BILLBOARD.sw, max: 12, period: 6, at: () => [BILLBOARD.x, BILLBOARD.z + 0.08, BILLBOARD.y0, '+z'] },
  };
  Object.keys(ROT).forEach(function (k) { ROT[k].pool = []; ROT[k].start = 0; ROT[k].t = 0; });
  function layoutRot(R) {
    const n = R.pool.length;
    R.pool.forEach(function (pr, j) {
      const k = (j - R.start + n) % n;
      pr.hidden = k >= R.slots.length;
      if (!pr.hidden) { const a = R.at(k); placePromo(pr, a[0], a[1], a[2], R.w, a[3]); }
    });
  }
  function updatePromoBoard(dt) {
    Object.keys(ROT).forEach(function (key) {
      const R = ROT[key];
      if (R.pool.length <= R.slots.length) return;
      R.t += dt;
      if (R.t < R.period) return;
      R.t = 0; R.start = (R.start + 1) % R.pool.length;
      if (useTarget && useTarget.kind === 'promo' && R.pool.indexOf(useTarget.ref) >= 0) useTarget = null;
      layoutRot(R);
    });
  }
  function openPromo(pr) {
    releaseForUi();
    const W = 580, Hh = Math.round(W * pr.img.height / pr.img.width);
    posterCanvas.width = W; posterCanvas.height = Hh;
    posterCanvas.getContext('2d').drawImage(pr.img, 0, 0, W, Hh);
    posterCanvas.setAttribute('aria-label', pr.title);
    posterView.classList.add('is-long');
    promoOpen = pr;
    if (posterLink) { posterLink.textContent = pr.button; posterLink.hidden = typeof pr.open !== 'function'; }
    posterView.hidden = false;
    Sound.click(true);
  }
  if (posterLink) posterLink.addEventListener('click', function () { this.blur(); if (promoOpen && typeof promoOpen.open === 'function') promoOpen.open(); });
  const BOARD_GEO = (function () {
    // 북쪽(-z)을 보니 보는 사람 오른쪽이 작은 x
    const B = BOARD, xa = B.x + B.w / 2, xb = B.x - B.w / 2, z = B.z - 0.012;
    const pb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, pb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([xa, B.y0, z, xb, B.y0, z, xb, B.y1, z, xa, B.y0, z, xb, B.y1, z, xa, B.y1, z]), gl.STATIC_DRAW);
    const ub = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, ub);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1]), gl.STATIC_DRAW);
    return { pos: pb, uv: ub };
  })();
  const QB_CANVAS = document.createElement('canvas');
  QB_CANVAS.width = 768; QB_CANVAS.height = 512;
  const qbTex = gl.createTexture();
  function paintQueueBoard() {
    const ctx = QB_CANVAS.getContext('2d'), W = 768, Hh = 512;
    const FONT = "'Apple SD Gothic Neo', 'Noto Sans KR', 'Malgun Gothic', sans-serif";
    ctx.fillStyle = hx(0xfbf6ea); ctx.fillRect(0, 0, W, Hh);
    ctx.fillStyle = hx(0x2e6b55); ctx.fillRect(0, 0, W, 84);
    ctx.fillStyle = hx(0xffffff); ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
    ctx.font = 'bold 44px ' + FONT; ctx.fillText('진료명단', W / 2, 44);
    ctx.textAlign = 'left';
    if (!QUEUE.length) {
      ctx.fillStyle = hx(0x8a837a); ctx.font = '34px ' + FONT; ctx.textAlign = 'center';
      ctx.fillText('기다리는 환자가 없어요', W / 2, 290);
    }
    QUEUE.slice(0, 7).forEach(function (e, i) {
      const y = 128 + i * 54, st = statusOf(e);
      ctx.fillStyle = i % 2 ? hx(0xf3ecdc) : hx(0xfbf6ea); ctx.fillRect(16, y - 26, W - 32, 52);
      ctx.fillStyle = hx(0x2a2723); ctx.font = 'bold 32px ' + FONT; ctx.textAlign = 'left';
      ctx.fillText((i + 1) + '.  ' + e.name + roomLabel(e), 36, y);
      ctx.textAlign = 'right';
      ctx.fillStyle = st === '부재중' ? hx(0xa0603a) : st === '대기중' ? hx(0x2e6b55) : hx(0x5d5aa0);
      ctx.font = 'bold 30px ' + FONT;
      ctx.fillText(st, W - 36, y);
    });
    if (QUEUE.length > 7) { ctx.fillStyle = hx(0x8a837a); ctx.font = '24px ' + FONT; ctx.textAlign = 'center'; ctx.fillText('외 ' + (QUEUE.length - 7) + '명', W / 2, Hh - 22); }
    gl.bindTexture(gl.TEXTURE_2D, qbTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, QB_CANVAS);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  const QB_GEO = (function () {
    const Q = QBOARD, x = Q.x, zl = Q.z + Q.w / 2, zr = Q.z - Q.w / 2; // +x 쪽을 보니 왼쪽이 큰 z
    const pb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, pb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([x, Q.y0, zl, x, Q.y0, zr, x, Q.y1, zr, x, Q.y0, zl, x, Q.y1, zr, x, Q.y1, zl]), gl.STATIC_DRAW);
    const ub = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, ub);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1]), gl.STATIC_DRAW);
    return { pos: pb, uv: ub };
  })();
  const BACK_CANVAS = document.createElement('canvas');
  BACK_CANVAS.width = 256; BACK_CANVAS.height = 112;
  const BACK_TEX = {};
  function makeBackTex(text) {
    if (BACK_TEX[text]) return BACK_TEX[text];
    const tex = gl.createTexture();
    const ctx = BACK_CANVAS.getContext('2d');
    ctx.clearRect(0, 0, 256, 112);
    const FAM = " 'Arial Rounded MT Bold', 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif";
    ctx.font = '900 100px' + FAM;
    const fs = Math.min(100, Math.floor(100 * 224 / ctx.measureText(text).width));
    ctx.font = '900 ' + fs + 'px' + FAM;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round'; ctx.lineWidth = 10; ctx.strokeStyle = hx(0xfbf6ea);
    ctx.strokeText(text, 128, 58);
    ctx.fillStyle = hx(0x2f4a6b);
    ctx.fillText(text, 128, 58);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, BACK_CANVAS);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    BACK_TEX[text] = tex;
    return tex;
  }
  const backTex = makeBackTex(IDENTITY.back);
  // 몸통(타원체) 뒤쪽 면을 따라 휜 판. 뒤에서 보면 오른쪽이 -x 예요
  function backGeo(rx, ry) {
    const rz = 0.205, W = 0.32, yc = 0.07, hh = 0.07, N = 8, pos = [], uv = [];
    const pt = (u, v) => {
      const x = (0.5 - u) * W, y = yc + (v - 0.5) * 2 * hh;
      const k = Math.max(0.05, 1 - (x / rx) * (x / rx) - (y / ry) * (y / ry));
      return [x, y, -rz * Math.sqrt(k) - 0.008];
    };
    for (let i = 0; i < N; i++) {
      const u0 = i / N, u1 = (i + 1) / N;
      [[u0, 0], [u1, 0], [u1, 1], [u0, 0], [u1, 1], [u0, 1]].forEach(function (c) {
        pos.push.apply(pos, pt(c[0], c[1])); uv.push(c[0], c[1]);
      });
    }
    const pb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, pb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pos), gl.STATIC_DRAW);
    const ub = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, ub);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(uv), gl.STATIC_DRAW);
    return { pos: pb, uv: ub, n: N * 6 };
  }
  const BACK_GEO = { plain: backGeo(0.28, 0.33), coat: backGeo(0.305, 0.385) };
  function drawBack(vp, p) {
    if (!p.backM || p.lie || p.backTex === null) return; // null = 등 글씨 없음(일반 손님)
    const g = p.backCoat ? BACK_GEO.coat : BACK_GEO.plain;
    drawTexQuads(M.mul(vp, p.backM), g.pos, g.uv, g.n, p.backTex || backTex);
  }
  function drawTexQuads(vp, posBuf, uvBuf, n, tex) {
    gl.useProgram(PT.p);
    gl.disableVertexAttribArray(2);
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);
    gl.uniformMatrix4fv(PT.uVP, false, vp);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(PT.uTex, 1);
    gl.drawArrays(gl.TRIANGLES, 0, n);
    gl.activeTexture(gl.TEXTURE0);
    gl.useProgram(PM.p);
    gl.enableVertexAttribArray(2);
    boundMesh = null;
  }
  function drawSlideQuad(vp) {
    gl.useProgram(PT.p);
    gl.disableVertexAttribArray(2);
    gl.bindBuffer(gl.ARRAY_BUFFER, PT.pos);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, PT.uv);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);
    gl.uniformMatrix4fv(PT.uVP, false, vp);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, slideTex);
    gl.uniform1i(PT.uTex, 1);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.activeTexture(gl.TEXTURE0);
    gl.useProgram(PM.p);
    gl.enableVertexAttribArray(2);
    boundMesh = null;
  }
  const unitOf = (geo) => UNIT.get(geo);

  // 사람들
  LOOKS.gown = Object.assign({}, LOOKS.doctor, { hair: LOOKS.player.hair, shoes: LOOKS.player.shoes });
  // 요가복: 민트 윗옷, 짙은 바지, 맨발
  LOOKS.yoga = { top: [0.55, 0.8, 0.74], pants: [0.3, 0.3, 0.4], hair: LOOKS.player.hair, shoes: SKIN, stitch: C.white };
  LOOKS.yogaT = { top: [0.95, 0.62, 0.62], pants: [0.32, 0.3, 0.38], hair: [0.16, 0.12, 0.1], bun: true, shoes: SKIN, stitch: C.white };
  const player = new Person(LOOKS.player);
  player.clinic = -1; // 지금 쓰는 진료실 번호
  const qPanel = document.getElementById('queuePanel'), qList = document.getElementById('queueList');
  document.getElementById('callBtn').addEventListener('click', function () {
    this.blur();
    if (player.spot && player.spot.clinic != null) callNext(player.spot.clinic);
  });
  function renderQueuePanel() {
    const show = !!(player.spot && player.spot.clinic != null);
    qPanel.hidden = !show;
    if (!show) return;
    while (qList.firstChild) qList.removeChild(qList.firstChild);
    if (!QUEUE.length) {
      const li = document.createElement('li');
      li.className = 'queue-empty';
      li.textContent = '기다리는 환자가 없어요';
      qList.appendChild(li);
    }
    QUEUE.forEach(function (e, i) {
      const li = document.createElement('li');
      const nm = document.createElement('span');
      nm.textContent = (i + 1) + '. ' + e.name + roomLabel(e);
      const st = document.createElement('span');
      const t = statusOf(e);
      st.className = 'queue-st' + (t === '부재중' ? ' is-away' : t === '대기중' ? ' is-wait' : ' is-called');
      st.textContent = t;
      li.appendChild(nm); li.appendChild(st);
      qList.appendChild(li);
    });
  }
  function takeClinic(i) {
    if (player.clinic === i) return;
    leaveClinic();
    player.clinic = i;
    player.look = LOOKS.gown;
    setSign(CLINIC['sign' + i], PLAYER_NAME, '진료실 ' + (i + 1));
    note('진료실 ' + (i + 1) + ' 에 ' + PLAYER_NAME + ' 현판을 걸었어요');
  }
  function leaveClinic() {
    if (player.clinic < 0) return;
    const i = player.clinic;
    player.clinic = -1;
    player.look = LOOKS.player;
    setSign(CLINIC['sign' + i], '진료실 ' + (i + 1), '');
  }
  function checkClinic() {
    if (player.clinic < 0) return;
    // 마루 · 복도 · 회랑 · 치료실 같은 건물 바닥 위에선 가운이 그대로, 잔디 · 마당 땅에 내려서면 풀려요
    if (!player.inAir && !player.spot && player.y < 0.3) leaveClinic();
  }
  const START = { x: 0, z: FENCE.z1 + 3.6, yaw: Math.PI }; // 담장 밖 정문 앞
  function resetPlayer() {
    leaveClinic();
    player.x = START.x; player.z = START.z; player.yaw = START.yaw;
    player.y = heightAt(player.x, player.z);
    cam.yaw = 0; cam.pitch = 0.62; cam.dist = 9;
  }

  const doctor = new Npc(LOOKS.doctor, DOCTOR_PATH, '대표한의사', 1.15);
  doctor.task = { x: -13.2, z: -19.75, yaw: 0, action: 'sit', wait: 9 };
  const nurse = new Npc(LOOKS.nurse, NURSE_PATH, '간호조무사', 1.3);
  nurse.i = 0;

  const statics = [];
  function lying(look, x, z) {
    const p = new Person(look);
    p.lie = true; p.x = x; p.z = z; p.yaw = 0; p.lieY = FLOOR + 0.82; p.eyesShut = true;
    statics.push(p);
  }
  function seated(look, x, z, yaw, top, work) {
    const p = new Person(look);
    p.x = x; p.z = z; p.y = top - 0.3; p.sit = 1; p.yaw = yaw; p.work = work || 0;
    statics.push(p);
  }
  // 침상 위 환자 (머리가 베개 쪽 북쪽)
  HEATERS.forEach(function (h) { if (Math.abs(h.z + 20.25) < 0.1 && [7.6, 9.3, 11.3].some(function (x) { return Math.abs(h.x - x) < 0.2; })) h.on = true; });
  // 대기 의자 손님, 다실 손님, 강의실 청중
  if (LECTURE_HALL) (function () {
    const looks = [LOOKS.guestA, LOOKS.guestB, LOOKS.visitor, LOOKS.guestC];
    [[1, 30.0], [1, 38.3], [2, 36.3], [3, 29.4], [3, 33.0], [4, 40.2], [5, 31.6], [6, 37.0], [7, 29.9], [8, 39.0]].forEach(function (q, i) {
      const z0 = HALL.row0 + q[0] * HALL.rowD, y = HALL.low + (q[0] + 1) * HALL.rowH;
      seated(looks[i % looks.length], q[1] + HDX, z0 + 0.42, Math.PI, y + 0.45);
    });
  })();
  // 강연자
  if (LECTURE_HALL) (function () {
    const p = new Person(LOOKS.doctor);
    p.x = 35 + HDX; p.z = -17.7; p.y = 1.1; p.yaw = 0; p.work = 0.35;
    statics.push(p);
  })();

  /* ---- 앉는 자리 · 눕는 자리 ---- */
  // sit: top 은 앉는 면 높이, lie: top 은 눕는 면 높이. a 는 다가가 서는 곳이에요.
  const hallRow = (i) => HALL.row0 + i * HALL.rowD;
  const hallTop = (i) => HALL.low + (i + 1) * HALL.rowH + 0.45;
  const SPOTS = [
    { kind: 'sit', x: -13.2, z: -18.05, yaw: Math.PI, top: FLOOR + 0.48, a: [-13.2, -17.4] },     // 진료실 손님 의자
    { kind: 'lie', x: -11.3, z: -18.95, yaw: 0, top: FLOOR + 0.68, a: [-12.0, -19.4] },            // 원장실 추나 침대
    { kind: 'sit', x: -7.6, z: -18.5, yaw: 0, top: FLOOR + 0.48, a: [-8.4, -18.5] },              // 상담실
    { kind: 'sit', x: -7.6, z: -16.7, yaw: Math.PI, top: FLOOR + 0.48, a: [-8.4, -16.7] },
    { kind: 'sit', x: -3.3, z: -16.5, yaw: 0, top: FLOOR + 0.47, a: [-3.3, -15.85] },              // 대기 의자
    { kind: 'sit', x: 2.85, z: -16.5, yaw: 0, top: FLOOR + 0.47, a: [2.85, -15.85] },
    { kind: 'sit', x: -3.3, z: -14.9, yaw: 0, top: FLOOR + 0.47, a: [-3.3, -14.25] },
    { kind: 'sit', x: -12.7, z: 12.75, yaw: 0, top: ANNEX_FLOOR + 0.48, a: [-12.0, 12.75] },      // 별채
    { kind: 'sit', x: -12.7, z: 14.45, yaw: Math.PI, top: ANNEX_FLOOR + 0.48, a: [-12.0, 14.45] },
    { kind: 'sit', x: 6.5, z: 1.15, yaw: 0, top: 0.47, a: [6.5, 1.9] },                            // 평상 끝
    { kind: 'sit', x: 7.5, z: 1.15, yaw: 0, top: 0.47, a: [7.5, 1.9] },
    { kind: 'sit', x: 9.0, z: 16.15, yaw: Math.PI, top: 0.45, a: [9.0, 16.85] },                   // 연못 돌 의자
    { kind: 'sit', x: 10.0, z: 16.15, yaw: Math.PI, top: 0.45, a: [10.0, 16.85] },
    { kind: 'lie', x: 5.9, z: -19.1, yaw: 0, top: FLOOR + 0.68, a: [5.9, -18.45] },                // 치료실 빈 침상 (뒷줄)
    { kind: 'lie', x: 13.2, z: -19.1, yaw: 0, top: FLOOR + 0.68, a: [13.2, -18.45] },
    { kind: 'lie', x: 15.1, z: -19.1, yaw: 0, top: FLOOR + 0.68, a: [15.1, -18.45] },
    { kind: 'lie', x: 5.9, z: -14.7, yaw: 0, top: FLOOR + 0.68, a: [5.9, -14.1] },                // 앞줄
    { kind: 'lie', x: 9.3, z: -14.7, yaw: 0, top: FLOOR + 0.68, a: [9.3, -14.1] },
    { kind: 'lie', x: 11.3, z: -14.7, yaw: 0, top: FLOOR + 0.68, a: [11.3, -14.1] },
    { kind: 'lie', x: 15.1, z: -14.7, yaw: 0, top: FLOOR + 0.68, a: [15.1, -14.1] },
    { kind: 'lie', x: -9.4, z: 12.85, yaw: Math.PI, top: ANNEX_FLOOR + 0.06, a: [-9.4, 12.35] },  // 별채 요
    { kind: 'lie', x: -11.0, z: 12.85, yaw: Math.PI, top: ANNEX_FLOOR + 0.06, a: [-11.0, 12.35] },
    { kind: 'lie', x: -6.0, z: -11.8, yaw: -Math.PI / 2, top: FLOOR, a: [-6.2, -11.0] },          // 마루 복도
    { kind: 'lie', x: 6.15, z: 0.28, yaw: -Math.PI / 2, top: 0.47, a: [5.6, 0.3] },                // 평상
  ];
  // 강의동 지붕 위 의자: 앉으면 동쪽(마당 · 안채 쪽)을 봐요
  if (LECTURE_HALL) SPOTS.push({ kind: 'sit', x: ROOFTOP.cx, z: ROOFTOP.cz, yaw: Math.PI / 2, top: ROOFTOP.top + 0.48, a: [ROOFTOP.cx, ROOFTOP.z1 - 0.45] });
  // 명상실 지붕 위 왕 의자: 앉으면 서쪽 마당(정원)을 봐요
  SPOTS.push({ kind: 'sit', x: THRONE.cx, z: THRONE.cz, yaw: -Math.PI / 2, top: THRONE.top + 0.56, a: [THRONE.x0 + 0.4, THRONE.cz] });
  // 그네 자리 (흔들리면 자리가 따라 움직여요)
  SWINGS.forEach(function (S) {
    (S.bench ? [-0.45, 0.45] : [0]).forEach(function (ox) {
      SPOTS.push({ kind: 'sit', swing: S, ox, ride: S.stand ? 'stand' : 'sit', x: S.x + ox, z: S.z, yaw: 0, top: S.seat, a: [S.x + ox, S.z + (S.stand ? 1.1 : 0.95)] });
    });
  });
  // 명상실 방석: 북쪽(병풍)을 보고 책상다리, 눈을 감아요. 줄마다 무릎에 손 · 합장
  CUSHIONS.forEach(function (c, i) {
    SPOTS.push({ kind: 'sit', x: c[0], z: c[1], yaw: Math.PI, top: FLOOR + 0.1, a: [c[0] + 0.75, c[1]], floor: true, med: true, pray: i % 2 === 1 });
  });
  // 요가 매트: 동쪽(선생)을 봐요. 선생 자리는 매트 쪽(서쪽)을 봐요
  MATS.forEach(function (m) {
    SPOTS.push({ kind: 'sit', x: m[0], z: m[1], yaw: Math.PI / 2, top: FLOOR + 0.03, a: [m[0], m[1] + 0.75], floor: true, yoga: true });
  });
  const TEACHER_SPOT = { kind: 'sit', x: TEACHER_MAT[0], z: TEACHER_MAT[1], yaw: -Math.PI / 2, top: FLOOR + 0.03, a: [TEACHER_MAT[0], TEACHER_MAT[1] + 0.75], floor: true, yoga: true, teacher: true };
  SPOTS.push(TEACHER_SPOT);
  if (LECTURE_HALL) {
    SPOTS.push({ kind: 'sit', x: 33.8 + HDX, z: hallRow(2) + 0.42, yaw: Math.PI, top: hallTop(2), a: [33.8 + HDX, hallRow(2) + 1.05] });
    SPOTS.push({ kind: 'sit', x: 36.2 + HDX, z: hallRow(4) + 0.42, yaw: Math.PI, top: hallTop(4), a: [36.2 + HDX, hallRow(4) + 1.05] });
  }
  CLINIC.rooms.forEach(function (r, i) {
    const c = (r[0] + r[1]) / 2, dz = CLINIC.z0 + 21.2;
    SPOTS.push({ kind: 'sit', x: c, z: -19.75 + dz, yaw: 0, top: FLOOR + 0.48, a: [c + 1.05, -19.75 + dz], clinic: i }); // 한의사 자리
    SPOTS.push({ kind: 'sit', x: c, z: -18.05 + dz, yaw: Math.PI, top: FLOOR + 0.48, a: [c, -17.4 + dz] });               // 손님 자리
    SPOTS.push({ kind: 'lie', x: r[1] - 0.75, z: CLINIC.z0 + 2.2, yaw: 0, top: FLOOR + 0.68, a: [r[1] - 0.75, CLINIC.z0 + 2.85] }); // 진료 침상
  });
  CLINIC.wardBeds.forEach(function (x) {
    SPOTS.push({ kind: 'lie', x, z: CLINIC.z0 + 2.2, yaw: 0, top: FLOOR + 0.68, a: [x, CLINIC.z0 + 2.85] });
  });
  CLINIC.wardFront.forEach(function (x) {
    SPOTS.push({ kind: 'lie', x, z: CLINIC.zr - 0.8, yaw: 0, top: FLOOR + 0.68, a: [x + (x < 8 ? 0.8 : -0.8), CLINIC.zr - 1.0] });
  });
  // 치료실 1 의 환자 침상, 대기 의자 하나 (NPC 가 차지해요)
  [7.6, 9.3, 11.3].forEach(function (x) { SPOTS.push({ kind: 'lie', x, z: -19.1, yaw: 0, top: FLOOR + 0.68, a: [x, -18.45] }); });
  SPOTS.push({ kind: 'sit', x: 3.75, z: -16.5, yaw: 0, top: FLOOR + 0.47, a: [3.75, -15.85] });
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

  /* ---- 자리 차지한 NPC ----
   * 인사하면 일어나 비켜 줘요. 아무도 안 앉으면 잠시 뒤 돌아오고,
   * 내가 그 자리를 뺏으면 잠깐 서 있다가 주변을 돌아다니거나 빈자리를 찾아 앉아요.
   * mode: home(앉음 · 누움) · stand(비켜 섬) · walk(걸어감) · idle(서서 쉼) */
  const AWAY_S = 8, STOLEN_S = 2.5;
  // 자리 무리: 같은 무리 안에서 빈자리를 찾아요
  SPOTS.forEach(function (sp) {
    if (sp.swing) return;
    if (sp.med) sp.group = 'med';
    else if (sp.yoga) sp.group = sp.teacher ? 'teacher' : 'yoga';
    else if (sp.kind === 'lie' && sp.x > 5 && sp.x < 16 && sp.z > -20 && sp.z < -14) sp.group = 'bed';  // 치료실 침상
    else if (sp.kind === 'sit' && Math.abs(sp.x) < 4.5 && sp.z > -17 && sp.z < -14) sp.group = 'wait'; // 대기 의자
    else if (sp.kind === 'sit' && Math.abs(sp.x + 13.2) < 0.05 && Math.abs(sp.z + 18.05) < 0.05) sp.group = 'consult'; // 원장실 손님 의자
    else if (sp.kind === 'sit' && (sp.z > 0.5 && sp.z < 17) && sp.top < 2) sp.group = 'rest'; // 별채 · 평상 · 연못 의자
  });
  const playerNear = (sp, r) => Math.hypot(player.x - sp.x, player.z - sp.z) < r;
  const spotStolen = (sp) => player.spot === sp;
  const spotBusy = (sp) => spotStolen(sp) || goalSpot === sp || playerNear(sp, 0.6);
  const spotFree = (sp, p) => (!sp.occ || sp.occ === p) && !spotBusy(sp) && !(doctor.task && doctor.task.spot === sp);
  function stayTime(p) {
    if (p.flow) return { wait: rr(10, 18), consult: rr(8, 12), bed: rr(20, 34) }[FLOW[p.step]] || 10;
    return p.roam ? rr(30, 70) : Infinity;
  }
  function homeNpc(p) {
    const sp = p.seat;
    p.home = true; p.mode = 'home'; p.walk = 0; p.pose = null; p.route = null; p.goal = null;
    p.x = sp.x; p.z = sp.z; p.yaw = sp.yaw;
    if (sp.kind === 'lie') { p.lie = true; p.sit = 0; p.lieY = sp.top + 0.14; p.eyesShut = true; }
    else { p.lie = false; p.sit = 1; p.y = sp.top - 0.3; p.cross = sp.floor ? 1 : 0; p.pray = !!sp.pray; p.eyesShut = !!sp.med; }
  }
  function standClear(p) {
    p.home = false; p.lie = false; p.sit = 0; p.cross = 0; p.pray = false; p.pose = null; p.eyesShut = false;
  }
  function seatNpc(look, sp, opt) {
    const p = new Person(look);
    p.seat = sp; sp.occ = p; p.homeSeat = sp; p.speed = rr(1.0, 1.3);
    if (opt) Object.assign(p, opt);
    homeNpc(p);
    p.timer = opt && opt.timer != null ? opt.timer : stayTime(p);
    statics.push(p);
    return p;
  }
  function vacate(p) {
    const sp = p.seat;
    standClear(p);
    p.mode = 'stand'; p.timer = AWAY_S; p.stolenT = 0;
    // 다가서는 곳 옆으로 한 걸음 비켜 서요
    const dx = sp.a[0] - sp.x, dz = sp.a[1] - sp.z, l = Math.hypot(dx, dz) || 1;
    p.x = sp.a[0] - dz / l * 0.7; p.z = sp.a[1] + dx / l * 0.7;
    p.y = heightAt(p.x, p.z, null, true);
    p.yaw = Math.atan2(sp.x - p.x, sp.z - p.z);
  }
  // 자리에서 일어나 다가서는 곳에 서요 (스스로 일어날 때)
  function leaveSeat(p) {
    const sp = p.seat;
    if (!sp) return;
    if (sp.occ === p) sp.occ = null;
    p.seat = null;
    standClear(p);
    p.x = sp.a[0]; p.z = sp.a[1]; p.y = heightAt(p.x, p.z, null, true);
  }
  function walkTo(p, x, z, goal) {
    p.route = NAV.find(p.x, p.z, x, z) || [[x, z]];
    p.goal = goal || null;
    if (goal) goal.occ = p; // 가는 동안 맡아 둬요 (플레이어는 앉을 수 있어요)
    p.mode = 'walk'; p.home = false;
  }
  function pickSeat(p, group) {
    const list = SPOTS.filter(function (sp) { return sp.group === group && spotFree(sp, p); });
    if (!list.length) return null;
    // 가까운 쪽을 조금 더 골라요
    list.sort(function (a, c) { return Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(c.x - p.x, c.z - p.z); });
    return list[Math.floor(Math.pow(Math.random(), 1.6) * list.length)];
  }
  function seekSeat(p) {
    let sp = p.homeSeat && p.homeSeat !== p.seat && spotFree(p.homeSeat, p) && !p.roam ? p.homeSeat : null;
    if (!sp) sp = pickSeat(p, p.homeSeat ? p.homeSeat.group : 'rest');
    if (!sp && p.homeSeat && p.homeSeat.group !== 'rest') sp = pickSeat(p, 'rest');
    if (sp) walkTo(p, sp.a[0], sp.a[1], sp);
    else roamNear(p);
  }
  function roamNear(p) {
    for (let k = 0; k < 8; k++) {
      const x = p.x + rr(-5, 5), z = p.z + rr(-5, 5);
      if (x > MAZE.x0 - 1 && z < MAZE.z0 + MAZE.nz * MAZE.s + 1) continue; // 미로 안으로는 안 가요
      const r = NAV.find(p.x, p.z, x, z);
      if (r && r.length && Math.hypot(r[r.length - 1][0] - x, r[r.length - 1][1] - z) < 0.6) {
        p.route = r; p.goal = null; p.mode = 'walk'; p.home = false; p.after = 'idle';
        return;
      }
    }
    p.mode = 'idle'; p.timer = rr(2, 4);
  }
  function npcStep(p, dt) {
    const q = p.route && p.route[0];
    if (!q) return true;
    const dx = q[0] - p.x, dz = q[1] - p.z, d = Math.hypot(dx, dz), st = (p.speed || 1.1) * dt;
    if (d <= st) { p.x = q[0]; p.z = q[1]; p.route.shift(); }
    else { p.x += dx / d * st; p.z += dz / d * st; p.yaw = angleLerp(p.yaw, Math.atan2(dx, dz), 1 - Math.exp(-dt * 10)); }
    p.walk = lerp(p.walk, 1, 1 - Math.exp(-dt * 6));
    p.phase += dt * (p.speed || 1.1) * 5.2;
    p.y = lerp(p.y, standAt(p.x, p.z, p.y), 1 - Math.exp(-dt * 14));
    return !p.route.length;
  }

  /* ---- 손님 흐름: 대문 → 접수 → 대기 의자 → 원장실 진료 → 치료실 침 → 대문 밖 ---- */
  const FLOW = ['desk', 'wait', 'consult', 'bed', 'leave'];
  const GATE_OUT = [0, FENCE.z1 + 3.5];
  const VISITOR_LOOKS = () => [LOOKS.guestA, LOOKS.guestB, LOOKS.guestC, LOOKS.visitor, LOOKS.patientA, LOOKS.patientB];
  const MAX_VISITORS = 6;
  let nextVisitorT = 6;
  function flowGo(p) {
    const st = FLOW[p.step];
    if (st === 'desk') { walkTo(p, rr(-1.0, 1.0), -18.25); p.after = 'desk'; return; }
    if (st === 'leave') { walkTo(p, GATE_OUT[0] + rr(-0.6, 0.6), GATE_OUT[1]); p.after = 'gone'; return; }
    const sp = pickSeat(p, st);
    if (sp) { walkTo(p, sp.a[0], sp.a[1], sp); return; }
    // 자리가 없으면 서서 기다렸다 다시 봐요. 너무 오래면 다음 순서로
    p.tries = (p.tries || 0) + 1;
    if (p.tries > 5) { p.tries = 0; flowNext(p); return; }
    p.mode = 'idle'; p.timer = rr(2.5, 4); p.after = 'retry';
  }
  function flowNext(p) {
    leaveSeat(p);
    p.step = Math.min(p.step + 1, FLOW.length - 1);
    p.tries = 0;
    flowGo(p);
  }
  function spawnVisitor() {
    const looks = VISITOR_LOOKS();
    const p = new Person(looks[Math.floor(Math.random() * looks.length)]);
    p.flow = true; p.step = 0; p.speed = rr(1.0, 1.35);
    p.x = GATE_OUT[0] + rr(-0.8, 0.8); p.z = GATE_OUT[1]; p.y = 0; p.yaw = Math.PI;
    statics.push(p);
    flowGo(p);
  }
  function arrive(p) {
    p.walk = 0;
    const g = p.goal;
    p.goal = null;
    if (g) {
      if (spotBusy(g)) { // 가 보니 누가 앉아 있어요
        if (g.occ === p) g.occ = null;
        if (p.flow) flowGo(p); else { p.mode = 'idle'; p.timer = rr(1.5, 3); }
        return;
      }
      p.seat = g; g.occ = p;
      homeNpc(p);
      p.timer = stayTime(p);
      return;
    }
    const after = p.after; p.after = null;
    if (after === 'gone') { p.gone = true; p.hidden = true; return; }
    if (after === 'desk') { p.mode = 'idle'; p.timer = rr(2.5, 4); p.yaw = Math.PI; p.after = 'next'; return; }
    p.mode = 'idle'; p.timer = rr(2, 5);
  }
  function npcThink(p, dt) {
    const k = 1 - Math.exp(-dt * 6);
    if (p.mode === 'home') {
      p.timer -= dt;
      if (p.timer > 0) return;
      if (p.flow) { flowNext(p); return; }
      // 이제 자리를 옮겨요 (돌아다니는 손님만)
      leaveSeat(p);
      if (Math.random() < 0.4) roamNear(p); else seekSeat(p);
      return;
    }
    if (p.mode === 'stand') {
      p.walk = lerp(p.walk, 0, k);
      p.timer -= dt;
      const sp = p.seat;
      if (sp && spotStolen(sp)) p.stolenT += dt;
      if (sp && p.stolenT > STOLEN_S) { // 뺏겼어요
        if (sp.occ === p) sp.occ = null;
        p.seat = null;
        if (p.flow) { p.step = Math.min(p.step + 1, FLOW.length - 1); flowGo(p); }
        else if (Math.random() < 0.5) roamNear(p);
        else seekSeat(p);
        return;
      }
      if (p.timer <= 0 && sp && !spotBusy(sp)) { homeNpc(p); p.timer = Math.max(p.timer, 0) + stayTime(p); }
      return;
    }
    if (p.mode === 'walk') { if (npcStep(p, dt)) arrive(p); return; }
    if (p.mode === 'idle') {
      p.walk = lerp(p.walk, 0, k);
      p.timer -= dt;
      if (p.timer > 0) return;
      const after = p.after; p.after = null;
      if (p.flow) { if (after === 'next') flowNext(p); else flowGo(p); }
      else seekSeat(p);
    }
  }
  function updateSeatNpcs(dt) {
    dt = Math.min(dt || 0.016, 0.1);
    statics.forEach(function (p) { if (p.mode) npcThink(p, dt); });
    for (let i = statics.length - 1; i >= 0; i--) if (statics[i].gone) statics.splice(i, 1);
    nextVisitorT -= dt;
    if (nextVisitorT <= 0) {
      nextVisitorT = rr(18, 35);
      if (statics.filter(function (p) { return p.flow; }).length < MAX_VISITORS) spawnVisitor();
    }
  }
  const find = (x, z) => SPOTS.find(function (sp) { return Math.abs(sp.x - x) < 0.05 && Math.abs(sp.z - z) < 0.05; });
  // 대표원장 일정: 주로 원장실 책상 ↔ 치료실 침상, 아주 가끔 원장실 추나 침대에 눕거나 탕전실에 들러요
  (function () {
    const CONSULT = find(-13.2, -18.05), CHUNA = find(-11.3, -18.95);
    const DESK = { x: -13.2, z: -19.75, yaw: 0, action: 'sit' };
    const TREAT = [[8.25, -19.6, -Math.PI / 2], [12.25, -19.6, -Math.PI / 2], [9.3, -14.05, Math.PI], [11.3, -14.05, Math.PI], [5.9, -18.45, Math.PI]];
    let lastTreat = -1;
    doctor.plan = function () {
      // 원장실 손님 의자에 손님이 앉아 있으면 먼저 진료해요
      if (CONSULT.occ && CONSULT.occ.home && CONSULT.occ !== player && this.task.action !== 'sit') return Object.assign({ wait: rr(9, 12) }, DESK);
      const r = Math.random();
      if (r < 0.05 && !CHUNA.occ && player.spot !== CHUNA) return { x: CHUNA.a[0], z: CHUNA.a[1], action: 'lie', wait: rr(14, 22), spot: CHUNA };
      if (r < 0.11) return { x: -20.6, z: -0.4, yaw: -Math.PI / 2, action: 'work', wait: rr(6, 9) };
      if (r < 0.5 && this.task.action !== 'sit') return Object.assign({ wait: rr(8, 14) }, DESK);
      let i;
      do { i = Math.floor(Math.random() * TREAT.length); } while (i === lastTreat);
      lastTreat = i;
      const q = TREAT[i];
      return { x: q[0], z: q[1], yaw: q[2], action: 'work', wait: rr(6, 10) };
    };
  })();
  seatNpc(LOOKS.patientA, find(7.6, -19.1), { flow: true, step: 3, timer: rr(4, 14) });
  seatNpc(LOOKS.patientB, find(9.3, -19.1), { flow: true, step: 3, timer: rr(12, 24) });
  seatNpc(LOOKS.patientA, find(11.3, -19.1), { flow: true, step: 3, timer: rr(20, 32) });
  seatNpc(LOOKS.patientB, find(9.9, CLINIC.z0 + 2.2));
  seatNpc(LOOKS.visitor, find(3.75, -16.5), { flow: true, step: 1, timer: rr(3, 8) });
  seatNpc(LOOKS.guestB, find(-3.3, -14.9), { flow: true, step: 1, timer: rr(10, 16) });
  seatNpc(LOOKS.guestC, find(-12.7, 14.45), { roam: true, timer: rr(15, 40) });
  seatNpc(LOOKS.guestA, find(6.5, 1.15), { roam: true, timer: rr(25, 60) });
  seatNpc(LOOKS.visitor, find(9.0, 16.15), { roam: true, timer: rr(20, 50) });
  // 명상하는 손님 4, 요가 참석자 4, 요가 선생
  [[21.2, -3.6], [25.6, -0.8], [23.4, 2.0], [27.8, 4.8]].forEach(function (c, i) { seatNpc([LOOKS.guestA, LOOKS.guestB, LOOKS.visitor, LOOKS.guestC][i], find(c[0], c[1])); });
  const yogaNpcs = [[31.7, -1.8], [33.9, 1.8], [36.1, -5.4], [38.3, 5.4]].map(function (m, i) { return seatNpc([LOOKS.guestB, LOOKS.guestC, LOOKS.guestA, LOOKS.visitor][i], find(m[0], m[1])); });
  const yogaTeacher = seatNpc(LOOKS.yogaT, TEACHER_SPOT);
  // 접수처 간호조무사: 의자에 앉아 있다가 플레이어가 데스크에 다가오면 일어나 맞아요
  const receptionist = new Person(LOOKS.nurse);
  receptionist.x = -0.3; receptionist.z = -20.35; receptionist.yaw = 0; receptionist.sit = 1; receptionist.y = FLOOR + 0.48 - 0.3;
  statics.push(receptionist);
  function updateReceptionist(dt) {
    const r = receptionist, near = Math.abs(player.x) < 3.2 && player.z > -19.7 && player.z < -14.6 && player.y < FLOOR + 1.5;
    const k = 1 - Math.exp(-dt * 6);
    r.sit = lerp(r.sit, near ? 0 : 1, k);
    if (r.sit < 0.02) r.sit = 0;
    r.y = lerp(FLOOR, FLOOR + 0.48 - 0.3, r.sit);
    r.z = lerp(-20.05, -20.35, r.sit); // 일어나면 데스크 쪽으로 반 걸음
    const want = near ? Math.atan2(player.x - r.x, player.z - r.z) : 0;
    r.yaw = angleLerp(r.yaw, want, k);
  }

  /* ---- 요가: 선생 동작, 참석자 따라하기 ---- */
  const isTeacher = () => player.spot === TEACHER_SPOT;
  const teacherPose = () => (isTeacher() ? player.pose : yogaTeacher.home ? yogaTeacher.pose : null);
  let npcPoseT = 0;
  function updateYoga(dt) {
    // 선생 NPC 는 자리에 있으면 6초마다 동작을 바꿔요
    if (yogaTeacher.home && !isTeacher()) {
      npcPoseT += dt;
      if (npcPoseT > 6) { npcPoseT = 0; const i = POSES.findIndex(function (q) { return q.id === yogaTeacher.pose; }); yogaTeacher.pose = POSES[(i + 1) % POSES.length].id; }
    }
    // 참석자 NPC 는 조금 늦게 따라 해요
    const tp = teacherPose();
    yogaNpcs.forEach(function (p, i) {
      if (!p.home) return;
      p.lag = (p.lag || 0) + dt;
      if (p.pose !== tp) { if (p.lag > 0.6 + i * 0.25) { p.pose = tp; p.lag = 0; } } else p.lag = 0;
    });
  }
  const poseRing = document.getElementById('poseRing');
  const followBtn = document.getElementById('followBtn');
  POSES.concat([{ id: null, label: '쉬기' }]).forEach(function (q, i, all) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'rk-btn pose-btn';
    btn.textContent = q.label;
    // 캐릭터 양옆에 세 개씩
    const side = i < 3 ? -1 : 1, row = i % 3;
    btn.style.left = (side * (118 - Math.abs(row - 1) * 10)).toFixed(0) + 'px';
    btn.style.top = ((row - 1) * 56).toFixed(0) + 'px';
    btn.addEventListener('click', function () { this.blur(); if (isTeacher()) { player.pose = q.id; Sound.click(true); } });
    poseRing.appendChild(btn);
  });
  followBtn.addEventListener('click', function () {
    this.blur();
    if (player.spot && player.spot.yoga && !isTeacher()) { player.pose = teacherPose(); Sound.click(true); }
  });
  function placeYogaUi(vp) {
    const chest = [player.x, player.y + (player.sit > 0.5 ? 1.0 : 1.3), player.z];
    if (isTeacher()) placeTag(poseRing, vp, chest, 1); else poseRing.style.opacity = '0';
    poseRing.classList.toggle('is-on', isTeacher());
    const tp = teacherPose();
    const canFollow = !!(player.spot && player.spot.yoga && !isTeacher() && tp && player.pose !== tp);
    if (canFollow) placeTag(followBtn, vp, [player.x, player.y + 0.4, player.z], 1); else followBtn.style.opacity = '0';
    followBtn.classList.toggle('is-on', canFollow);
  }

  /* ---- 길찾기 (0.25m 칸) ---- */
  const NAV = (function () {
    const X0 = FENCE.x0 - 2, Z0 = FENCE.z0 - 2, S = 0.25, N = Math.ceil((FENCE.x1 - FENCE.x0 + 4) / S), NZ = Math.ceil((FENCE.z1 - FENCE.z0 + 10) / S), R = 0.27, STEP = 0.36;
    const ok = new Uint8Array(N * NZ), hgt = new Float32Array(N * NZ);
    for (let j = 0; j < NZ; j++) {
      for (let i = 0; i < N; i++) {
        const x = X0 + (i + 0.5) * S, z = Z0 + (j + 0.5) * S, c = j * N + i;
        hgt[c] = heightAt(x, z, null, true);
        ok[c] = blockedAt(x, z, R, hgt[c]) ? 0 : 1;
      }
    }
    const cellOf = (x, z) => {
      const i = Math.floor((x - X0) / S), j = Math.floor((z - Z0) / S);
      return i < 0 || j < 0 || i >= N || j >= NZ ? -1 : j * N + i;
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
            if (i < 0 || j < 0 || i >= N || j >= NZ) continue;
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
      const gs = new Float32Array(N * NZ).fill(Infinity);
      const from = new Int32Array(N * NZ).fill(-1);
      const closed = new Uint8Array(N * NZ);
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
      while (heap.length && guard++ < 120000) {
        const c = pop();
        if (closed[c]) continue;
        if (c === g) { found = true; break; }
        closed[c] = 1;
        const i = c % N, j = Math.floor(c / N);
        for (let dj = -1; dj <= 1; dj++) {
          for (let di = -1; di <= 1; di++) {
            if (!di && !dj) continue;
            const ni = i + di, nj = j + dj;
            if (ni < 0 || nj < 0 || ni >= N || nj >= NZ) continue;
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
  const playerTag = makeTag(PLAYER_NAME, 'npc');
  playerTag.classList.add('is-me');
  const lecturerTag = makeTag('밈 강사', 'npc');
  const zzz = document.createElement('div');
  zzz.className = 'zzz';
  ['z', 'z', 'Z'].forEach(function (t) { const sp = document.createElement('span'); sp.textContent = t; zzz.appendChild(sp); });
  labelLayer.appendChild(zzz);
  const useTag = makeTag('', 'spot');
  useTag.classList.add('is-use');
  const bubble = makeTag('안녕하세요', 'npc');
  bubble.className = 'bubble';
  let bubbleOf = null, bubbleUntil = 0;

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
  // 오른쪽 손잡이: 화면 방향 돌리기 (좌우 = 돌기, 위아래 = 올려다보기 · 내려다보기)
  const look = { x: 0, y: 0, id: null };
  const lookEl = document.getElementById('lookJoy'), lookKnob = document.getElementById('lookKnob');
  function lookMove(e) {
    const r = lookEl.getBoundingClientRect();
    let dx = (e.clientX - (r.left + r.width / 2)) / (r.width / 2), dy = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
    const l = Math.hypot(dx, dy);
    if (l > 1) { dx /= l; dy /= l; }
    look.x = dx; look.y = dy;
    lookKnob.style.transform = 'translate(' + dx * 34 + 'px,' + dy * 34 + 'px)';
  }
  function lookEnd() { look.id = null; look.x = 0; look.y = 0; lookKnob.style.transform = ''; }
  lookEl.addEventListener('pointerdown', function (e) {
    e.preventDefault(); e.stopPropagation();
    look.id = e.pointerId;
    try { lookEl.setPointerCapture(e.pointerId); } catch (err) { /* 잡지 못해도 움직임은 받아요 */ }
    lookMove(e);
  });
  lookEl.addEventListener('pointermove', function (e) { if (e.pointerId === look.id) lookMove(e); });
  lookEl.addEventListener('pointerup', lookEnd);
  lookEl.addEventListener('pointercancel', lookEnd);
  function applyLook(dt) {
    if (look.id == null || (Math.abs(look.x) < 0.08 && Math.abs(look.y) < 0.08)) return;
    camTouched = performance.now();
    cam.yaw -= look.x * Math.abs(look.x) * 2.6 * dt;
    cam.pitch = clamp(cam.pitch + look.y * Math.abs(look.y) * 1.6 * dt, pitchMin(), 1.35);
  }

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
      if (Math.abs(e.clientX - p.x) + Math.abs(e.clientY - p.y) > 0) camTouched = performance.now();
      cam.yaw -= (e.clientX - p.x) * 0.007;
      cam.pitch = clamp(cam.pitch + (e.clientY - p.y) * 0.005, pitchMin(), 1.35);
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
      // 마우스 왼쪽 클릭은 E 키와 같아요 (상호작용 또는 휘두르기)
      if (e.pointerType === 'mouse') { if (e.button === 0 && !lockedNow()) useNearest(); return; }
      const r = canvas.getBoundingClientRect();
      onTap(e.clientX - r.left, e.clientY - r.top);
    }
  });
  canvas.addEventListener('pointercancel', pointerEnd);
  // 키보드로 놀 때(is-kb): 마우스를 움직이면 시점이 돌아요. 화면을 클릭하면 마우스를 가둬 계속 돌릴 수 있어요(Esc 로 풀기)
  const lockedNow = () => document.pointerLockElement === canvas;
  document.addEventListener('mousemove', function (e) {
    const stageKb = document.getElementById('stage').classList.contains('is-kb');
    if (!lockedNow() && !(stageKb && e.target === canvas && pointers.size === 0)) return;
    const mx = e.movementX || 0, my = e.movementY || 0;
    if (!mx && !my) return;
    camTouched = performance.now();
    cam.yaw -= mx * 0.0045;
    cam.pitch = clamp(cam.pitch + my * 0.0035, pitchMin(), 1.35);
  });
  // 휠 클릭: 기본 시점(캐릭터 뒤, 처음 높이 · 거리)으로 돌아와요
  // T: 1인칭 시점. 내 몸은 숨기고 눈높이에서 봐요. 위로도 더 올려다볼 수 있어요
  let firstPerson = false;
  function pitchMin() { return firstPerson ? -1.3 : -0.45; }
  function toggleFirstPerson() {
    firstPerson = !firstPerson;
    if (!firstPerson) cam.pitch = Math.max(cam.pitch, -0.45);
    else cam.yaw = player.yaw + Math.PI;
    note(firstPerson ? '1인칭 시점이에요. T 로 되돌려요' : '3인칭 시점이에요');
  }
  function resetView() {
    cam.yaw = player.yaw + Math.PI; cam.pitch = 0.5; cam.dist = 7.5;
    camTouched = performance.now(); autoYaw = null;
    note('시점을 처음으로 되돌렸어요');
  }
  canvas.addEventListener('auxclick', function (e) { if (e.button === 1) e.preventDefault(); });
  canvas.addEventListener('mousedown', function (e) {
    if (e.button === 1) { e.preventDefault(); resetView(); return; }
    if (e.button !== 0) return;
    // 마우스를 가둔 동안은 누르는 즉시 상호작용 (E 키와 같아요)
    if (lockedNow()) { useNearest(); return; }
    if (!document.getElementById('stage').classList.contains('is-kb')) return;
    try { const r = canvas.requestPointerLock && canvas.requestPointerLock(); if (r && r.catch) r.catch(function () { /* 막힌 곳에서는 그냥 둬요 */ }); } catch (er) { /* 무시 */ }
  });
  function pinchDist() {
    const a = Array.from(pointers.values());
    return Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) || 1;
  }
  canvas.addEventListener('wheel', function (e) {
    camTouched = performance.now();
    e.preventDefault();
    cam.dist = clamp(cam.dist * (1 + e.deltaY * 0.0012), 2.5, 22);
  }, { passive: false });

  // 키보드 (컴퓨터에서 볼 때)
  // e.key 는 한글 입력 상태(Process)나 맥 Option 조합 글자로 바뀌어서, 자판 위치인 e.code 로 읽어요
  const keys = {};
  const CODE = {
    KeyW: 'w', KeyA: 'a', KeyS: 's', KeyD: 'd',
    ArrowUp: 'arrowup', ArrowDown: 'arrowdown', ArrowLeft: 'arrowleft', ArrowRight: 'arrowright',
    ShiftLeft: 'shift', ShiftRight: 'shift',
  };
  const JUMP_CODES = { AltLeft: 1, AltRight: 1, Space: 1, KeyJ: 1 };
  let wantJump = false, runToggle = false, swingPump = 0;
  const DASH_KEYS = { KeyW: 1, KeyA: 1, KeyS: 1, KeyD: 1, ArrowUp: 1, ArrowDown: 1, ArrowLeft: 1, ArrowRight: 1 };
  let lastDashKey = '', lastDashT = 0, wantDash = false;
  function keyName(e) {
    if (CODE[e.code]) return CODE[e.code];
    const k = (e.key || '').toLowerCase();
    return k === 'shift' ? 'shift' : k;
  }
  /* ---- 감정 표현 바퀴 (Tab) ---- */
  const wheel = document.getElementById('emoteWheel');
  EMOTES.forEach(function (em, i) {
    const bt = document.createElement('button');
    bt.type = 'button';
    bt.className = 'emo-btn';
    const a = (30 + i * 60) * Math.PI / 180, R = 92;
    bt.style.left = (Math.sin(a) * R).toFixed(1) + 'px';
    bt.style.top = (-Math.cos(a) * R).toFixed(1) + 'px';
    const ic = document.createElement('b'); ic.textContent = em.icon;
    const tx = document.createElement('span'); tx.textContent = (i + 1) + ' ' + em.label;
    bt.appendChild(ic); bt.appendChild(tx);
    bt.addEventListener('pointerdown', function (e) { e.preventDefault(); e.stopPropagation(); doEmote(em.id); });
    wheel.appendChild(bt);
  });
  const wheelOpen = () => !wheel.hidden;
  function toggleWheel(on) {
    wheel.hidden = on == null ? !wheel.hidden : !on;
    if (!wheel.hidden) { hideHint(); releaseForUi(); }
  }
  function doEmote(id) {
    player.emote = id; player.emoteT = performance.now();
    toggleWheel(false);
    Sound.click(true);
  }
  wheel.addEventListener('pointerdown', function (e) { if (e.target === wheel) toggleWheel(false); });
  document.getElementById('emoteBtn').addEventListener('pointerdown', function (e) { e.preventDefault(); e.stopPropagation(); toggleWheel(); });
  canvas.addEventListener('pointerdown', function () { if (wheelOpen()) toggleWheel(false); });

  /* ---- 가방 (I) : 아직 비어 있어요 ---- */
  const inv = document.getElementById('invPanel');
  (function () {
    const grid = document.getElementById('invGrid');
    for (let i = 0; i < 16; i++) { const c = document.createElement('div'); c.className = 'inv-slot'; grid.appendChild(c); }
  })();
  function toggleInv(on) { inv.hidden = on == null ? !inv.hidden : !on; if (!inv.hidden) { hideHint(); releaseForUi(); } }
  document.getElementById('invClose').addEventListener('click', function () { this.blur(); toggleInv(false); });
  // Esc 메뉴: 아직 계속하기 · 뒤로 가기(닫기)만 돼요. 나머지는 준비 중
  const gameMenu = document.getElementById('gameMenu'), menuNote = document.getElementById('menuNote');
  function toggleMenu(on) {
    gameMenu.hidden = on == null ? !gameMenu.hidden : !on;
    menuNote.textContent = '';
    if (!gameMenu.hidden) { hideHint(); releaseForUi(); }
  }
  gameMenu.addEventListener('click', function (e) {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    b.blur();
    const act = b.dataset.act;
    if (act === 'resume' || act === 'back') toggleMenu(false);
    else menuNote.textContent = b.textContent + ' 은(는) 준비 중이에요';
  });

  // 키보드를 누르면 터치 손잡이 · 버튼을 숨기고 키 안내를 보여요. 화면을 터치하면 다시 손잡이를 보여요
  const stageEl = document.getElementById('stage');
  window.addEventListener('keydown', function (e) {
    if (e.ctrlKey || e.metaKey || e.code === 'Escape') return;
    stageEl.classList.add('is-kb');
    // 키보드로 놀기 시작하면 마우스를 가둬요: 화면 끝에 닿아도 계속 돌아가요 (Esc 로 풀기)
    const tg = e.target && e.target.tagName;
    if (tg === 'INPUT' || tg === 'TEXTAREA' || e.code === 'Backquote' || e.code === 'KeyI') return;
    tryLock();
  }, true);
  // 마우스 가두기: 감정 · 가방 · 포스터 창이 열려 있으면 안 가둬요. 막힌 곳(일부 iframe 등)은 조용히 넘어가요
  let uiRelease = false;
  function uiOpenNow() { return wheelOpen() || !inv.hidden || !posterView.hidden || !gameMenu.hidden; }
  function tryLock() {
    if (lockedNow() || uiOpenNow() || !canvas.requestPointerLock) return;
    try { const r = canvas.requestPointerLock(); if (r && r.catch) r.catch(function () { /* 무시 */ }); } catch (er) { /* 무시 */ }
  }
  // 창을 열 때는 마우스를 풀어 단추를 누를 수 있게 해요 (키보드 모드는 그대로)
  function releaseForUi() {
    if (!lockedNow()) return;
    uiRelease = true;
    try { document.exitPointerLock(); } catch (er) { uiRelease = false; }
  }
  // F: 전체 화면 켜고 끄기 (막힌 곳에서는 조용히 넘어가요)
  const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
  let fsByKey = 0, menuAutoT = 0;
  // 브라우저가 Esc 를 먼저 써서(마우스 고정 · 전체 화면 풀기) 키가 안 올 때도 메뉴를 열어요
  function menuFromBrowserEsc() {
    if (!gameMenu.hidden || uiOpenNow()) return;
    toggleMenu(true); menuAutoT = performance.now();
  }
  function toggleFullscreen() {
    fsByKey = performance.now();
    try {
      if (fsEl()) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
      const el = document.documentElement, req = el.requestFullscreen || el.webkitRequestFullscreen;
      const r = req && req.call(el);
      if (r && r.catch) r.catch(function () { note('여기서는 전체 화면을 쓸 수 없어요'); });
    } catch (er) { note('여기서는 전체 화면을 쓸 수 없어요'); }
  }
  document.addEventListener('fullscreenchange', function () { if (!fsEl() && performance.now() - fsByKey > 600) menuFromBrowserEsc(); });
  document.addEventListener('pointerlockchange', function () {
    if (document.pointerLockElement) return;
    if (uiRelease) { uiRelease = false; return; }
    menuFromBrowserEsc();
  });
  window.addEventListener('pointerdown', function (e) {
    if (e.pointerType === 'touch' || e.pointerType === 'pen') stageEl.classList.remove('is-kb');
  }, true);
  window.addEventListener('keydown', function (e) {
    if (e.code === 'Backquote') { e.preventDefault(); if (!e.repeat) toggleWheel(); return; }
    if (e.code === 'KeyI' && !e.repeat) { toggleInv(); return; }
    if (e.code === 'Escape') {
      // 열린 창이 있으면 닫고, 없으면 메뉴를 열고 닫아요
      if (performance.now() - menuAutoT < 300) return; // 방금 브라우저 Esc 로 열린 메뉴
      if (wheelOpen()) toggleWheel(false);
      else if (!inv.hidden) toggleInv(false);
      else toggleMenu();
      return;
    }
    if (e.code === 'KeyF' && !e.repeat) { toggleFullscreen(); return; }
    if (e.code === 'KeyT' && !e.repeat) { toggleFirstPerson(); return; }
    if (wheelOpen() && /^Digit[1-6]$/.test(e.code)) { e.preventDefault(); doEmote(+e.code.slice(5)); return; }
    const jump = JUMP_CODES[e.code] || e.key === 'Alt';
    if (jump || e.code === 'Space') e.preventDefault(); // 브라우저 메뉴 · 화면 내림 · 단추 누름을 막아요
    if (jump && !e.repeat) wantJump = true;
    if (DASH_KEYS[e.code] && !e.repeat) {
      const now = performance.now();
      if (e.code === lastDashKey && now - lastDashT < 280) { wantDash = true; lastDashKey = ''; }
      else { lastDashKey = e.code; lastDashT = now; }
    }
    if (e.code === 'KeyE' && !e.repeat) useNearest();
    if (e.code === 'KeyC' && !e.repeat) floorRest('sit');
    if (e.code === 'KeyZ' && !e.repeat) floorRest('lie');
    if (e.code === 'KeyR' && !e.repeat) {
      runToggle = !runToggle;
      note(runToggle ? '달리기로 바꿨어요. R 을 다시 누르면 걸어요' : '걷기로 바꿨어요');
    }
    keys[keyName(e)] = true;
    if (e.shiftKey) keys.shift = true;
  });
  window.addEventListener('keyup', function (e) {
    if (JUMP_CODES[e.code] || e.key === 'Alt') e.preventDefault();
    keys[keyName(e)] = false;
    if (!e.shiftKey) keys.shift = false;
  });
  window.addEventListener('blur', function () { Object.keys(keys).forEach(function (k) { keys[k] = false; }); });
  const isRunning = () => keys.shift || runToggle;

  // 터치 버튼: 점프 · 대시 · 상호작용 (키보드 J · 방향키 두 번 · E 와 같아요)
  [['jumpBtn', function () { wantJump = true; }],
   ['dashBtn', function () { wantDash = true; }],
   ['useBtn', function () { useNearest(); }]].forEach(function (b) {
    const el = document.getElementById(b[0]);
    const up = function () { el.classList.remove('is-down'); };
    el.addEventListener('pointerdown', function (e) {
      e.preventDefault(); e.stopPropagation();
      el.classList.add('is-down');
      b[1]();
    });
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('pointerleave', up);
    el.addEventListener('click', function (e) { e.preventDefault(); }); // 누름은 pointerdown 에서 한 번만
  });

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
      const fl = heightAt(x, z, y + 0.05);
      if (y < fl + 2.2 && blockedAt(x, z, 0, fl)) return [x - d[0] * 0.35, z - d[2] * 0.35];
      if (y <= fl + 0.01) return [x, z];
    }
    return null;
  }
  // 탕약기 한약 훔쳐먹기: 1분 동안 머리에서 김이 나고 기본 걸음이 빨라져요
  const HERB_MS = 60000, HERB_SPEED = 1.6;
  let herbUntil = 0;
  const herbOn = () => performance.now() < herbUntil;
  function stealHerb() {
    const again = herbOn();
    herbUntil = performance.now() + HERB_MS;
    note(again ? '한 모금 더 마셨어요. 다시 1분 동안 힘이 나요' : '한약을 몰래 마셨어요. 1분 동안 몸이 가벼워요');
    Sound.click(true);
  }
  function toggleHeater(h) {
    h.on = !h.on;
    note(h.on ? '온열기를 켰어요' : '온열기를 껐어요');
    Sound.click(h.on);
  }
  /* ---- 상호작용: 캐릭터가 바라보는 쪽이나 화면 가운데 방향의 가까운 사물 ---- */
  const REACH = 2.2;
  const npcs = () => [doctor, nurse].concat(statics.filter(function (p) { return !p.hidden; }));
  // 사물 둘레 상자 [x0, x1, y0, y1, z0, z1]
  function boxOf(kind, o) {
    if (kind === 'spot') {
      if (o.kind === 'sit') return [o.x - 0.32, o.x + 0.32, o.base, o.top + 0.5, o.z - 0.32, o.z + 0.32];
      const hx = -Math.sin(o.yaw), hz = -Math.cos(o.yaw), cx = o.x + hx * 0.85, cz = o.z + hz * 0.85;
      const lx = Math.abs(hx) * 1.0 + Math.abs(hz) * 0.45, lz = Math.abs(hz) * 1.0 + Math.abs(hx) * 0.45;
      return [cx - lx, cx + lx, o.base, o.top + 0.22, cz - lz, cz + lz];
    }
    if (kind === 'desk' || kind === 'poster' || kind === 'herb' || kind === 'promo') return o.box;
    if (kind === 'heater') return [Math.min(o.x, o.px) - 0.3, Math.max(o.x, o.px) + 0.3, FLOOR, o.y + 0.2, o.z - 0.3, o.z + 0.3];
    if (o.lie) return [o.x - 0.42, o.x + 0.42, o.lieY - 0.25, o.lieY + 0.35, o.z - 1.85, o.z + 0.1];
    const h = o.sit ? 1.6 : 2.0;
    return [o.x - 0.38, o.x + 0.38, o.y - (o.sit ? 0.15 : 0), o.y + h, o.z - 0.38, o.z + 0.38];
  }
  function labelOf(t) {
    if (t.kind === 'desk') return myEntry() ? '진료취소' : '진료등록';
    if (t.kind === 'poster' || t.kind === 'promo') return '보기';
    if (t.kind === 'herb') return '훔쳐먹기';
    if (t.kind === 'heater') return t.ref.on ? '온열기 끄기' : '온열기 켜기';
    if (t.kind === 'npc') return '인사하기';
    return t.ref.kind === 'sit' ? '앉기' : '눕기';
  }
  let useTarget = null; // { kind, ref, box }
  // 캐릭터 가슴에서 사물까지 벽이 막고 있는지
  function wallBetween(bx) {
    const ax = player.x, ay = player.y + 1.0, az = player.z;
    const tx = (bx[0] + bx[1]) / 2, ty = clamp(ay, bx[2] + 0.1, bx[3]), tz = (bx[4] + bx[5]) / 2;
    const d = Math.hypot(tx - ax, tz - az), n = Math.ceil(d / 0.08);
    for (let i = 1; i < n; i++) {
      const t = i / n;
      if (d * (1 - t) < 0.3) break;
      const x = ax + (tx - ax) * t, y = ay + (ty - ay) * t, z = az + (tz - az) * t;
      for (let k = 0; k < camWalls.length; k++) {
        const w = camWalls[k];
        if (x > w.x0 && x < w.x1 && z > w.z0 && z < w.z1 && y > w.y0 && y < w.y1) return true;
      }
    }
    return false;
  }
  /* ---- 진료명단 ---- */
  // { id, name, npc, called(진료실 번호 또는 -1) }  같은 공간을 나누게 되면 다른 접속자도 여기에 들어와요
  const QUEUE = [{ id: 'npc1', name: '손님', npc: true, called: -1, room: null }];
  // 원장이 있는 진료실 번호들 (같은 공간을 나누면 다른 접속자 원장도 여기에 더해요)
  const doctorRooms = () => (player.clinic >= 0 ? [player.clinic] : []);
  let lastDoctors = '';
  function assignRooms() {
    const rooms = doctorRooms(), key = rooms.join(',');
    QUEUE.forEach(function (e) {
      if (e.called >= 0) return;
      if (!rooms.length) e.room = 'boss';
      else if (e.room === 'boss' || e.room == null || rooms.indexOf(e.room) < 0) e.room = rooms[Math.floor(Math.random() * rooms.length)];
    });
    if (key !== lastDoctors) { lastDoctors = key; queueDirty = true; }
  }
  const roomLabel = (e) => (e.called >= 0 ? '' : e.room === 'boss' ? ' (원장실)' : e.room != null ? ' (진료실 ' + (e.room + 1) + ')' : '');
  const myEntry = () => QUEUE.find(function (e) { return e.id === 'me'; });
  const inWaiting = () => player.x > WAITING.x0 && player.x < WAITING.x1 && player.z > WAITING.z0 && player.z < WAITING.z1 && player.y < FLOOR + 1.5;
  function statusOf(e) {
    if (e.called >= 0) return '호출됨 · 진료실 ' + (e.called + 1);
    if (e.npc) return '대기중';
    return inWaiting() ? '대기중' : '부재중';
  }
  function toggleRegister() {
    const me = myEntry();
    if (me) {
      QUEUE.splice(QUEUE.indexOf(me), 1);
      note('진료명단에서 뺐어요');
      Sound.click(false);
    } else {
      QUEUE.push({ id: 'me', name: PLAYER_NAME, npc: false, called: -1, room: null });
      assignRooms();
      note('진료명단에 올렸어요. 대기실에서 기다려요');
      Sound.click(true);
    }
    queueDirty = true;
  }
  function callNext(room) {
    assignRooms();
    const e = QUEUE.find(function (q) { return q.called < 0 && q.room === room; });
    if (!e) { note('진료실 ' + (room + 1) + ' 로 배정된 환자가 없어요'); return; }
    e.called = room;
    note(e.name + ' 님, 진료실 ' + (room + 1) + ' 로 오세요');
    Sound.call();
    queueDirty = true;
    if (e.npc) {
      // 손님은 잠시 뒤 진료실로 들어간 것으로 쳐요
      setTimeout(function () {
        const i = QUEUE.indexOf(e);
        if (i >= 0) { QUEUE.splice(i, 1); queueDirty = true; note(e.name + ' 님이 진료실 ' + (room + 1) + ' 에 들어갔어요'); }
      }, 4000);
    }
  }
  // 호출된 내가 그 진료실에 들어가면 명단에서 빠져요
  function checkQueue() {
    const me = myEntry();
    if (me && me.called >= 0) {
      const r = CLINIC.rooms[me.called];
      if (player.x > r[0] && player.x < r[1] && player.z > CLINIC.z0 && player.z < CLINIC.zr) {
        QUEUE.splice(QUEUE.indexOf(me), 1);
        queueDirty = true;
        note('진료실 ' + (me.called + 1) + ' 에 들어왔어요');
      }
    }
    const w = inWaiting();
    if (w !== lastWaiting) { lastWaiting = w; queueDirty = true; }
    const before = lastDoctors;
    assignRooms();
    if (before !== lastDoctors) renderQueuePanel();
  }
  let queueDirty = true, lastWaiting = null;
  function updateTarget() {
    const fwdOn = !player.spot;
    const fx = Math.sin(player.yaw), fz = Math.cos(player.yaw);
    const cx = -Math.sin(cam.yaw), cz = -Math.cos(cam.yaw);
    let best = null, bs = Infinity;
    const near = [];
    function consider(kind, ref) {
      if (ref === player.spot || ref === player) return;
      if (kind === 'spot' && ref.occ && ref.occ.home) return;
      const bx = boxOf(kind, ref);
      const mx = (bx[0] + bx[1]) / 2, my = (bx[2] + bx[3]) / 2, mz = (bx[4] + bx[5]) / 2;
      if (Math.abs(my - (player.y + 0.9)) > 2.2) return;
      // 상자 가장자리까지 거리
      const ex = Math.max(bx[0] - player.x, 0, player.x - bx[1]), ez = Math.max(bx[4] - player.z, 0, player.z - bx[5]);
      const d = Math.hypot(ex, ez);
      if (d <= NEAR_R) near.push({ kind, ref, box: bx, d });
      if (d > REACH) return;
      let dx = mx - player.x, dz = mz - player.z;
      const l = Math.hypot(dx, dz) || 1;
      dx /= l; dz /= l;
      const aF = Math.acos(clamp(dx * fx + dz * fz, -1, 1));
      const aC = Math.acos(clamp(dx * cx + dz * cz, -1, 1));
      let score = Infinity;
      if (fwdOn && (aF < 0.9 || d < 0.35)) score = aF / 0.9;
      if (aC < 0.42) score = Math.min(score, aC / 0.42);
      if (score === Infinity) return;
      if (wallBetween(bx)) return;
      score += d * 0.25;
      if (score < bs) { bs = score; best = { kind, ref, box: bx }; }
    }
    SPOTS.forEach(function (sp) { consider('spot', sp); });
    HEATERS.forEach(function (h) { consider('heater', h); });
    HERBS.forEach(function (h) { consider('herb', h); });
    npcs().forEach(function (n) { consider('npc', n); });
    consider('desk', RECEPTION);
    POSTER_SPOTS.forEach(function (q) { consider('poster', q); });
    PROMOS.forEach(function (q) { if (!q.hidden) consider('promo', q); });
    useTarget = best;
    // 가까운 것들: 가장 가까운 몇 개만, 벽 너머는 빼고 (고른 것은 따로 크게 보여요)
    near.sort(function (a, b) { return a.d - b.d; });
    nearTargets = [];
    for (let i = 0; i < near.length && nearTargets.length < NEAR_MAX; i++) {
      const q = near[i];
      if (best && q.ref === best.ref) continue;
      if (wallBetween(q.box)) continue;
      nearTargets.push(q);
    }
  }
  // 가까이 가면 상호작용 이름(보기 · 앉기 · 인사하기 …)을 작게 띄워요
  const NEAR_R = 3.2, NEAR_MAX = 8;
  let nearTargets = [];
  const nearTags = [];
  function goToSpot(sp) {
    if (player.spot) standUp();
    route = NAV.find(player.x, player.z, sp.a[0], sp.a[1]) || [[sp.a[0], sp.a[1]]];
    goalSpot = sp;
    marker = null;
    stuck = 0; bestD = Infinity;
    hideHint();
  }
  function useNearest() {
    hideHint();
    if (player.spot && player.spot.swing) { standUp(); return; }
    if (!useTarget) {
      if (player.spot) { standUp(); note('일어났어요'); }
      else if (!(player.punch > 0)) { player.punch = 0.0001; player.punchHit = false; }
      return;
    }
    const t = useTarget;
    if (t.kind === 'desk') toggleRegister();
    else if (t.kind === 'poster') openPoster(t.ref.i);
    else if (t.kind === 'promo') openPromo(t.ref);
    else if (t.kind === 'heater') toggleHeater(t.ref);
    else if (t.kind === 'herb') stealHerb();
    else if (t.kind === 'npc') {
      bubbleOf = t.ref; bubbleUntil = performance.now() + 2600;
      Sound.click(true);
      if (t.ref.seat && t.ref.home) { vacate(t.ref); note('자리를 비켜 줬어요. 잠시 뒤 돌아와요'); }
    } else goToSpot(t.ref);
  }
  // 화면을 누르면: 빛나는 사물이나 그 이름표를 누른 때만 써요 (걸어가기는 손잡이 · 키보드)
  function onTap(sx, sy) {
    if (!view.vp || !useTarget) return;
    const bx = useTarget.box;
    const pts = [[(bx[0] + bx[1]) / 2, bx[3] + 0.35, (bx[4] + bx[5]) / 2], [(bx[0] + bx[1]) / 2, (bx[2] + bx[3]) / 2, (bx[4] + bx[5]) / 2]];
    for (const pnt of pts) {
      const q = project(view.vp, pnt);
      if (q && Math.hypot(q[0] - sx, q[1] - sy) < 70) { useNearest(); return; }
    }
  }
  function cancelRoute() {
    route = null; goalSpot = null; marker = null;
  }

  /* ---- 앉기 · 눕기 ---- */
  player.spot = null;
  player.vy = 0;
  player.inAir = false;
  player.air = 0; // 공중 자세 정도 0~1
  // 머리 위 가장 낮은 바닥(2층 마루 등)의 아래쪽 높이
  function ceilingAt(x, z, y) {
    let c = Infinity;
    for (const f of floors) {
      if (x >= f.x0 && x <= f.x1 && z >= f.z0 && z <= f.z1 && f.h > y + 0.5 && f.h - 0.25 < c) c = f.h - 0.25;
    }
    return c;
  }
  const JUMP_V = 5.4, GRAVITY = 15, RUN = 1.9;
  player.punch = 0;     // 휘두르기 0~1
  player.dash = 0;      // 대시 남은 시간
  player.kb = 0;        // 넉백 속도
  player.kbX = 0; player.kbZ = 0;
  player.kbJump = false; // 넉백 중 공중에서 한 번 뛸 수 있어요
  player.airDash = true; // 공중 대시 한 번 (땅에 닿거나 벽을 때리면 다시 생겨요)
  // 몸을 돌리지 않고 미끄러지듯 움직여요 (넉백)
  function keepInWorld() {
    player.x = clamp(player.x, FENCE.x0 - 10, FENCE.x1 + 10);
    player.z = clamp(player.z, FENCE.z0 - 10, FENCE.z1 + 10);
  }
  function slidePlayer(mx, mz, d) {
    const nx = player.x + mx * d, nz = player.z + mz * d;
    if (canGo(nx, player.z)) player.x = nx;
    if (canGo(player.x, nz)) player.z = nz;
  }
  // 주먹 앞에 단단한 것이 있는지
  function punchHits() {
    const fx = Math.sin(player.yaw), fz = Math.cos(player.yaw), hy = player.y + 1.0;
    for (const t of [0.45, 0.6, 0.75]) {
      const x = player.x + fx * t, z = player.z + fz * t;
      if (blockedAt(x, z, 0.05, player.y)) return true;
      for (let i = 0; i < camWalls.length; i++) {
        const w = camWalls[i];
        if (x > w.x0 && x < w.x1 && z > w.z0 && z < w.z1 && hy > w.y0 && hy < w.y1) return true;
      }
    }
    return false;
  }
  function sitDown(sp) {
    queueDirty = true;
    player.pray = !!sp.pray;
    player.pose = null;
    if (sp.teacher) { player.look = LOOKS.yoga; note('요가 선생 자리예요. 동작을 눌러 보여 줘요'); }
    if (sp.clinic != null) takeClinic(sp.clinic);
    player.spot = sp;
    if (sp.ride === 'stand') note('그네를 타요. 흔들리는 쪽으로 앞뒤를 눌러 굴러요. Space 나 E 로 뛰어내려요');
    else if (sp.swing) note('흔들 그네에 앉았어요. 앞뒤를 눌러 흔들어요. Space 나 E 로 일어나요');
    else note(sp.kind === 'sit' ? '앉았어요. 움직이면 일어나요' : '누웠어요. 움직이면 일어나요');
  }
  // 아무 데서나 바닥에 앉기(C, 양반다리) · 눕기(Z). 같은 키를 다시 누르면 일어나요
  function floorRest(kind) {
    if (player.spot && player.spot.free === kind) { standUp(); note('일어났어요'); return; }
    if (player.inAir) return;
    if (player.spot) standUp();
    cancelRoute();
    const g = heightAt(player.x, player.z);
    const sp = kind === 'sit'
      ? { kind: 'sit', free: 'sit', floor: true, x: player.x, z: player.z, yaw: player.yaw, top: g + 0.05, base: g, a: [player.x, player.z] }
      : { kind: 'lie', free: 'lie', x: player.x, z: player.z, yaw: player.yaw, top: g + 0.02, base: g, a: [player.x, player.z] }; // 보던 방향 그대로 뒤로 누워요
    sitDown(sp);
  }
  function standUp() {
    const sp = player.spot;
    player.cross = 0;
    player.pray = false;
    player.pose = null;
    if (player.look === LOOKS.yoga) player.look = LOOKS.player;
    queueDirty = true;
    player.lieTime = 0; player.lieStart = 0;
    player.eyesShut = false;
    player.spot = null;
    player.lie = false;
    player.lean = 0; player.grip = false;
    if (!sp) return;
    if (sp.swing) { // 그네에서는 그 자리에서 흔들리던 쪽으로 뛰어내려요
      const S = sp.swing, v = S.len * S.a * S.w * Math.cos(S.ph);
      player.x = sp.x; player.z = sp.z + 0.25 * Math.sign(v || 1); player.y = sp.top + 0.05;
      player.inAir = true; player.vy = 1.5; player.sit = 0;
      player.kbX = 0; player.kbZ = Math.sign(v || 1); player.kb = Math.min(6, Math.abs(v) * 0.9); player.kbJump = true;
      return;
    }
    player.x = sp.a[0]; player.z = sp.a[1];
    player.y = heightAt(player.x, player.z);
    player.sit = 0;
  }
  // 미로 골에 닿으면 알려요 (멀어졌다 다시 오면 또)
  let atGoal = false;
  function checkMazeGoal() {
    const d = Math.hypot(player.x - MAZE.gx, player.z - MAZE.gz), now = d < 1.6 && player.y < 1.5;
    if (now && !atGoal) { note('미로 한가운데 골에 닿았어요. 축하해요'); Sound.click(true); }
    if (now) atGoal = true; else if (d > 4) atGoal = false;
  }
  // 그네 흔들기: 누가 타면 점점 크게, 내리면 천천히 멈춰요
  function updateSwings(dt) {
    checkMazeGoal();
    SWINGS.forEach(function (S) {
      const riding = !!(player.spot && player.spot.swing === S);
      if (riding) {
        // 구르기: 그네가 가는 쪽으로 누르면 커지고, 거꾸로 누르면 조금 줄어요. 안 누르면 천천히 잦아들어요
        const v = Math.cos(S.ph), push = swingPump * v;
        const kick = S.a < 0.04 ? Math.abs(swingPump) * 0.05 : 0; // 멈춰 있을 때 첫 발 구르기
        S.a += dt * (push > 0 ? push * 0.32 : push * 0.1) * (S.bench ? 0.5 : 1) + dt * kick;
        S.a *= Math.exp(-dt * 0.06);
        S.a = clamp(S.a, 0, S.amp);
      } else S.a = lerp(S.a, 0, 1 - Math.exp(-dt * 0.35));
      S.ph += S.w * dt;
      S.th = S.a * Math.sin(S.ph);
    });
    SPOTS.forEach(function (sp) {
      if (!sp.swing) return;
      const S = sp.swing;
      sp.x = S.x + sp.ox;
      sp.z = S.z + S.len * Math.sin(S.th);
      sp.top = S.top - S.len * Math.cos(S.th);
    });
    if (player.spot && player.spot.ride === 'stand') { player.lean = -player.spot.swing.th; player.grip = true; }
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
    this.blur();
    if (player.spot) standUp();
    cancelRoute();
    resetPlayer();
    cam.tx = player.x; cam.tz = player.z;
    if (window.RobinApp && typeof window.RobinApp.toast === 'function') window.RobinApp.toast('정문 앞으로 왔어요');
  });

  /* ======================================================================
   * 14. 움직임
   * ==================================================================== */

  const PR = 0.26;
  // 한 걸음에 올라설 수 있고, 머리 높이 아래에 더 높은 턱이 없어야 가요
  const canGo = (x, z) => {
    if (x < -70 || x > 90 || Math.abs(z) > 70) return false;
    const step = standAt(x, z, player.y), wall = heightAt(x, z, player.y + 1.2);
    return wall <= step + 0.001 && !blockedAt(x, z, PR, Math.max(step, player.y));
  };
  // 벽 · 담장 사이에 끼지 않게: 서 있는 자리가 막혔거나, 걸으려는데 사방이 막혀 못 움직이면
  // 가까운 빈 곳(최대 2.5m)으로 밀어내고, 없으면 마지막으로 잘 걷던 자리로 돌려놔요
  let stuckT = 0, moveWant = 0, okX = null, okZ = null, okY = 0, prevX = 0, prevZ = 0;
  const DIRS8 = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [Math.cos(i * Math.PI / 4), Math.sin(i * Math.PI / 4)]);
  const canMoveFrom = (x, z) => DIRS8.some((d) => canGo(x + d[0] * 0.15, z + d[1] * 0.15));
  function unstick(dt) {
    if (player.spot || player.inAir) { stuckT = 0; prevX = player.x; prevZ = player.z; return; }
    const here = canGo(player.x, player.z);
    const moved = Math.hypot(player.x - prevX, player.z - prevZ) > 0.002;
    prevX = player.x; prevZ = player.z;
    if (here && (moved || moveWant < 0.1)) { stuckT = 0; if (moved) { okX = player.x; okZ = player.z; okY = player.y; } return; }
    if (here && canMoveFrom(player.x, player.z)) { stuckT = 0; return; }
    stuckT += dt;
    if (stuckT < (here ? 0.6 : 0.2)) return;
    stuckT = 0;
    for (let r = 0.15; r <= 2.5; r += 0.15) {
      for (let i = 0; i < 16; i++) {
        const a = i / 16 * Math.PI * 2, x = player.x + Math.cos(a) * r, z = player.z + Math.sin(a) * r;
        const y = standAt(x, z, player.y);
        if (Math.abs(y - player.y) > 1.2) continue;
        if (canGo(x, z) && canMoveFrom(x, z)) { player.x = x; player.z = z; player.y = y; return; }
      }
    }
    if (okX != null) { player.x = okX; player.z = okZ; player.y = okY; }
  }
  function stepPlayer(mx, mz, speed, dt) {
    const nx = player.x + mx * speed * dt, nz = player.z + mz * speed * dt;
    if (canGo(nx, player.z)) player.x = nx;
    if (canGo(player.x, nz)) player.z = nz;
    player.yaw = angleLerp(player.yaw, Math.atan2(mx, mz), 1 - Math.exp(-dt * 12));
    player.phase += dt * speed * 4.6;
  }

  function updatePlayer(dt) {
    checkClinic();
    checkQueue();
    if (wantJump) {
      wantJump = false;
      if (!player.inAir || player.kbJump) {
        player.kbJump = false;
        if (player.spot) standUp();
        player.vy = JUMP_V;
        player.inAir = true;
        hideHint();
        Sound.hop();
      }
    }
    if (player.punch > 0) {
      player.punch += dt / 0.32;
      if (!player.punchHit && player.punch > 0.45) {
        player.punchHit = true;
        if (punchHits()) {
          const fx = Math.sin(player.yaw), fz = Math.cos(player.yaw);
          player.kbX = -fx; player.kbZ = -fz; player.kb = player.inAir ? 6.5 : 5.0;
          player.vy = Math.max(player.vy, 3.0); player.inAir = true; player.kbJump = true; player.airDash = true;
          Sound.click(false);
        }
      }
      if (player.punch >= 1) player.punch = 0;
    }
    if (player.kb > 0.05) {
      slidePlayer(player.kbX, player.kbZ, player.kb * dt);
      player.kb *= Math.exp(-dt * 4);
    } else { player.kb = 0; if (!player.inAir) player.kbJump = false; }
    if (wantDash) {
      wantDash = false;
      if (!player.spot && (!player.inAir || player.airDash)) {
        if (player.inAir) { player.airDash = false; player.vy = Math.max(player.vy, 0.6); }
        player.dash = 0.22; player.dashFx = 0.42; Sound.hop();
      }
    }
    if (player.dash > 0) player.dash -= dt;
    if (player.dashFx > 0) player.dashFx -= dt;
    applyLook(dt);
    keepInWorld();
    let ix = joy.x, iy = joy.y;
    if (keys.w || keys.arrowup) iy -= 1;
    if (keys.s || keys.arrowdown) iy += 1;
    if (keys.a || keys.arrowleft) ix -= 1;
    if (keys.d || keys.arrowright) ix += 1;
    const amt = Math.min(1, Math.hypot(ix, iy));
    const k = 1 - Math.exp(-dt * 8);
    const onSwing = !!(player.spot && player.spot.swing);
    moveWant = amt;
    // 그네 위: 앞뒤(세상 z 방향) 입력은 구르기로 써요
    swingPump = onSwing ? clamp(-Math.cos(cam.yaw) * -iy - Math.sin(cam.yaw) * ix, -1, 1) : 0;
    if (amt > 0.08 && !onSwing) {
      hideHint();
      if (player.spot) standUp();
      if (route) cancelRoute();
      const fx = -Math.sin(cam.yaw), fz = -Math.cos(cam.yaw);
      const rx = Math.cos(cam.yaw), rz = -Math.sin(cam.yaw);
      let mx = fx * -iy + rx * ix, mz = fz * -iy + rz * ix;
      const l = Math.hypot(mx, mz) || 1;
      stepPlayer(mx / l, mz / l, player.dash > 0 ? 9.5 : 2.6 * amt * (isRunning() ? RUN : 1) * (herbOn() ? HERB_SPEED : 1) * (player.kb > 0.8 ? 0.12 : 1), dt);
      player.walk = lerp(player.walk, amt, k);
    } else if (player.dash > 0 && !player.spot) {
      slidePlayer(Math.sin(player.yaw), Math.cos(player.yaw), 9.5 * dt);
    } else if (player.spot) {
      // 자리에 앉거나 누워 있어요
      const sp = player.spot, ks = sp.swing ? 1 : 1 - Math.exp(-dt * 7);
      player.air = 0; player.inAir = false; player.vy = 0;
      if (sp.kind === 'lie') { if (!player.lieStart) player.lieStart = performance.now(); player.lieTime = (performance.now() - player.lieStart) / 1000; }
      else { player.lieStart = 0; player.lieTime = 0; }
      player.eyesShut = player.lieTime > 5 || (!!sp.med && player.sit > 0.8);
      // 누울 때는 누운 채 빙글 돌지 않게 자리 · 방향을 바로 맞춰요
      const kp = sp.kind === 'lie' ? 1 : ks;
      player.x = lerp(player.x, sp.x, kp);
      player.z = lerp(player.z, sp.z, kp);
      player.yaw = angleLerp(player.yaw, sp.yaw, kp);
      player.walk = lerp(player.walk, 0, k);
      if (sp.ride === 'stand') {
        player.cross = 0;
        player.sit = lerp(player.sit, 0, 1 - Math.exp(-dt * 7));
        player.y = sp.top;
      } else if (sp.kind === 'sit') {
        player.cross = sp.floor ? 1 : 0;
        player.sit = lerp(player.sit, 1, sp.swing ? 1 - Math.exp(-dt * 7) : ks);
        player.y = lerp(player.y, sp.top - 0.3, ks);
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
        stepPlayer(dx / d, dz / d, Math.min(2.4 * (isRunning() ? RUN : 1), d * 4 + 0.6), dt);
        player.walk = lerp(player.walk, 1, k);
        // 오래 못 다가가면 멈춰요
        if (d < bestD - 0.02) { bestD = d; stuck = 0; } else if ((stuck += dt) > 1.2) cancelRoute();
      }
    } else {
      player.walk = lerp(player.walk, 0, k);
    }
    player.sit = lerp(player.sit, 0, k);
    const ground = standAt(player.x, player.z, player.y);
    if (!player.inAir && player.y - ground > 0.45) { player.inAir = true; player.vy = 0; } // 높은 데서 걸어 나가면 떨어져요
    if (player.inAir) {
      player.vy -= GRAVITY * dt;
      if (player.dash > 0) player.vy = Math.max(player.vy, 0);
      player.y += player.vy * dt;
      if (player.vy > 0 && player.y + 1.75 > ceilingAt(player.x, player.z, player.y)) player.vy = 0;
      if (player.y <= ground && player.vy <= 0) {
        player.y = ground; player.vy = 0; player.inAir = false; player.airDash = true;
      }
    } else {
      player.y = lerp(player.y, ground, 1 - Math.exp(-dt * 16));
    }
    player.air = lerp(player.air, player.inAir ? 1 : 0, 1 - Math.exp(-dt * 14));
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
    const ROOF_BASE = { north: WALL_TOP, west: WALL_TOP, east: WALL_TOP, annex: ANNEX_TOP, hall: HALL.top, clinic: WALL_TOP, gallery: GALLERY.top };
    ROOFS.forEach(function (r) {
      const inside = player.x > r.x0 && player.x < r.x1 && player.z > r.z0 && player.z < r.z1 && player.y > 0.25;
      const base = ROOF_BASE[r.name] || WALL_TOP;
      const above = view.eye[1] > base - 0.2;
      const onTop = player.y > base + 0.3; // 지붕 위에 올라서 있으면 흐리지 않아요
      r.alpha = lerp(r.alpha, inside && above && !onTop ? 0.12 : 1, 1 - Math.exp(-dt * 5));
    });
  }

  // 한약 먹은 동안 머리 위로 나는 김
  const HEAD_STEAM = [0, 0, 0];
  for (let i = 0; i < 12; i++) steam.push({ src: HEAD_STEAM, t: (i / 12) * 2.4, life: 2.4, head: true });
  function updateSteam(dt) {
    HEAD_STEAM[0] = player.x; HEAD_STEAM[1] = player.y + (player.lie ? 0.9 : player.sit > 0.5 ? 1.5 : 1.85); HEAD_STEAM[2] = player.z;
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
  // 해상도 자동 조절: 2초씩 프레임 시간을 재서 느리면 낮추고(최저 0.5배), 여유가 있으면 다시 올려요
  let renderScale = 1, ftSum = 0, ftN = 0, ftLast = 0, fastRuns = 0;
  function tuneScale(now) {
    if (ftLast) { const d = now - ftLast; if (d < 1000) { ftSum += Math.min(d, 250); ftN++; } }
    ftLast = now;
    if (ftSum < 2000) return;
    const avg = ftSum / ftN;
    ftSum = 0; ftN = 0;
    if (avg > 24 && renderScale > 0.5) { renderScale = Math.max(0.5, renderScale - 0.15); fastRuns = 0; }
    else if (avg < 18) { if (++fastRuns >= 3 && renderScale < 1) { renderScale = Math.min(1, renderScale + 0.1); fastRuns = 0; } }
    else fastRuns = 0;
  }
  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2) * renderScale;
    const r = stage.getBoundingClientRect();
    W = Math.max(1, Math.round(r.width * DPR));
    H = Math.max(1, Math.round(r.height * DPR));
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
  }
  window.addEventListener('resize', resize);

  let camReach = 9;
  // 카메라 자동 돌리기: 캐릭터가 벽 · 기둥에 가려진 채 잠시 지나면 보이는 쪽으로 돌려요
  let camTouched = 0, occT = 0, autoYaw = null, lastCamT = 0;
  function camReachAt(yaw, pitch, want) {
    const cp = Math.cos(pitch), sp = Math.sin(pitch), dx = Math.sin(yaw) * cp, dz = Math.cos(yaw) * cp;
    for (let t = 0.6; t < want; t += 0.1) {
      if (camHit(cam.tx + dx * t, cam.ty + sp * t, cam.tz + dz * t)) return Math.max(0.5, t - 0.3);
    }
    return want;
  }
  function rayBlocked(yaw, pitch, dist) {
    const cp = Math.cos(pitch), sp = Math.sin(pitch), dx = Math.sin(yaw) * cp, dz = Math.cos(yaw) * cp;
    for (let t = 0.9; t < dist; t += 0.15) {
      const x = cam.tx + dx * t, y = cam.ty + sp * t, z = cam.tz + dz * t;
      if (y > player.y + 3.4) break;
      for (let i = 0; i < blocks.length; i++) {
        const k = blocks[i];
        if (x > k.x0 && x < k.x1 && z > k.z0 && z < k.z1 && y > k.y0 && y < k.y1) return true;
      }
    }
    return false;
  }
  function camAuto(want) {
    const now = performance.now(), dt = Math.min(0.1, (now - (lastCamT || now)) / 1000);
    lastCamT = now;
    if (now - camTouched < 1500) { occT = 0; autoYaw = null; return; }
    if (autoYaw != null) {
      cam.yaw = angleLerp(cam.yaw, autoYaw, 1 - Math.exp(-dt * 3));
      if (Math.abs(Math.atan2(Math.sin(autoYaw - cam.yaw), Math.cos(autoYaw - cam.yaw))) < 0.03) autoYaw = null;
      return;
    }
    const hidden = camReach < want * 0.55 || rayBlocked(cam.yaw, cam.pitch, camReach);
    occT = hidden ? occT + dt : Math.max(0, occT - dt * 2);
    if (occT < 1.0) return;
    occT = 0;
    // 가까운 쪽부터 좌우로 돌려 보며 트인 방향을 찾아요
    for (let k = 1; k <= 12; k++) {
      for (const sgn of [1, -1]) {
        const y = cam.yaw + sgn * k * 0.26;
        const r = camReachAt(y, cam.pitch, want);
        if (r >= want * 0.8 && !rayBlocked(y, cam.pitch, r)) { autoYaw = y; return; }
      }
    }
  }
  function camHit(x, y, z) {
    if (y < heightAt(x, z, y + 0.25) + 0.2) return true;
    for (let i = 0; i < camWalls.length; i++) {
      const w = camWalls[i];
      if (x > w.x0 && x < w.x1 && z > w.z0 && z < w.z1 && y > w.y0 && y < w.y1) return true;
    }
    return false;
  }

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
  // 멀리 있는 사람(80m 넘게)은 아예 만들지 않아요
  const FAR_PERSON = 80;
  function dynamicParts(time) {
    const out = [];
    [player, doctor, nurse].concat(statics, remoteList).forEach(function (p) {
      if (p.hidden || (p === player && firstPerson)) return;
      if (p !== player && Math.abs(p.x - player.x) + Math.abs(p.z - player.z) > FAR_PERSON) return;
      p.parts(time).forEach(function (q) { out.push(q); });
    });
    SWINGS.forEach(function (S) {
      const sz = S.z + S.len * Math.sin(S.th), sy = S.top - S.len * Math.cos(S.th);
      [-1, 1].forEach(function (sd) { // 줄
        out.push([GEO.rounded, M.chain(M.T(S.x + sd * S.hw, S.top, S.z), M.RX(-S.th), M.T(0, -S.len / 2, 0), M.S(S.bench ? 0.05 : 0.04, S.len, S.bench ? 0.05 : 0.04)), S.bench ? C.woodDark : C.sack]);
      });
      if (S.stand) out.push([GEO.rounded, M.chain(M.T(S.x, sy - 0.03, sz), M.S(0.8, 0.06, 0.3)), C.wood]);
      else {
        out.push([GEO.rounded, M.chain(M.T(S.x, sy - 0.04, sz), M.S(1.95, 0.08, 0.5)), C.woodLight]);
        out.push([GEO.rounded, M.chain(M.T(S.x, sy + 0.28, sz - 0.24), M.RX(-0.12), M.S(1.95, 0.45, 0.06)), C.woodLight]);
        [-1, 1].forEach(function (sd) { out.push([GEO.rounded, M.chain(M.T(S.x + sd * 0.95, sy + 0.18, sz), M.S(0.07, 0.07, 0.48)), C.wood]); });
      }
    });
    SPOTS.forEach(function (sp) {
      if (sp.kind === 'lie' && sp.occ && sp.occ.home) out.push([GEO.rounded, M.chain(M.T(sp.x, FLOOR + 0.8, sp.z - 0.65), M.S(0.82, 0.14, 1.2)), C.sage]);
    });
    HEATERS.forEach(function (h) {
      const m = M.chain(M.T(h.x, h.y, h.z), M.RZ(0));
      out.push([GEO.soft, M.chain(m, M.S(0.54, 0.18, 0.54)), [0.37, 0.49, 0.51]]);
      if (h.on) out.push([GEO.soft, M.chain(m, M.T(0, 0.025, 0), M.S(0.56, 0.07, 0.56)), [1.8, 0.75, 0.3]]);
      const k = h.on ? 0.85 + Math.sin(time * 2.2 + h.x) * 0.08 : 0;
      out.push([GEO.cyl, M.chain(m, M.T(0, -0.08, 0), M.S(0.42, 0.03, 0.42)), h.on ? [2.4 * k, 1.0 * k, 0.4 * k] : [0.3, 0.2, 0.17]]);
    });
    if (useTarget) {
      const b = useTarget.box, t = 0.035, k = 0.85 + Math.sin(time * 6) * 0.15;
      const col = [2.3 * k, 1.85 * k, 0.55 * k];
      const xs = [b[0], b[1]], ys = [b[2] + 0.02, b[3]], zs = [b[4], b[5]];
      const cxm = (b[0] + b[1]) / 2, cym = (ys[0] + ys[1]) / 2, czm = (b[4] + b[5]) / 2;
      ys.forEach(function (y) { zs.forEach(function (z) { out.push([GEO.cube, M.chain(M.T(cxm, y, z), M.S(b[1] - b[0] + t, t, t)), col]); }); });
      ys.forEach(function (y) { xs.forEach(function (x) { out.push([GEO.cube, M.chain(M.T(x, y, czm), M.S(t, t, b[5] - b[4] + t)), col]); }); });
      xs.forEach(function (x) { zs.forEach(function (z) { out.push([GEO.cube, M.chain(M.T(x, cym, z), M.S(t, ys[1] - ys[0], t)), col]); }); });
    }
    if (marker) {
      const r = 0.34 + Math.sin(time * 6) * 0.05;
      out.push([GEO.cyl, M.chain(M.T(marker.x, standAt(marker.x, marker.z, player.y) + 0.03, marker.z), M.S(r, 0.02, r)), [0.98, 0.8, 0.42]]);
    }
    return out;
  }

  function steamParts() {
    const out = [];
    const herb = herbOn();
    steam.forEach(function (s) {
      if (s.head && !herb) return;
      const u = s.t / s.life;
      const size = 0.1 + u * 0.32;
      out.push({
        m: M.chain(M.T(s.src[0] + (s.ox || 0) + Math.sin(u * 5) * 0.06, s.src[1] + u * 1.4, s.src[2] + (s.oz || 0)), M.S(size, size, size)),
        a: 0.32 * (1 - u) * Math.min(1, u * 6),
      });
    });
    return out;
  }

  // 대시할 때 몸 뒤로 흩날리는 속도선
  function dashLines() {
    const out = [];
    [player].concat(remoteList).forEach(function (p) {
      if (!(p.dashFx > 0) || p.hidden) return;
      const a = Math.min(1, p.dashFx / 0.25), y0 = p.y + (p.sit > 0.5 ? 0.2 : 0);
      for (let i = 0; i < 8; i++) {
        const ox = (i - 3.5) * 0.12, oy = 0.3 + ((i * 5) % 8) * 0.17, len = 0.6 + ((i * 3) % 4) * 0.22, back = 0.45 + (i % 3) * 0.2 + (1 - a) * 0.5;
        out.push({ m: M.chain(M.T(p.x, y0 + oy, p.z), M.RY(p.yaw), M.T(ox, 0, -back - len / 2), M.S(0.035, 0.035, len)), a: 0.6 * a });
      }
    });
    return out;
  }

  let LIGHT_VP2 = LIGHT_VP;
  function shadowPass(target, lvp, list) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb);
    gl.viewport(0, 0, target.size, target.size);
    gl.clearColor(1, 1, 1, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST); // 첫 장면에서는 깊이 검사 · 위치 자료가 아직 꺼져 있어서 꼭 켜요
    gl.useProgram(PD.p);
    gl.enableVertexAttribArray(0);
    gl.disableVertexAttribArray(1);
    gl.disableVertexAttribArray(2);
    gl.uniformMatrix4fv(PD.u.uLightVP, false, lvp);
    boundMesh = null;
    list();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  function renderShadow(dyn) {
    const drawAll = (meshes, m) => {
      gl.uniformMatrix4fv(PD.u.uModel, false, m);
      meshes.forEach(function (mesh) {
        bindMesh(mesh, false);
        gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0);
      });
    };
    if (!staticShadowDone) {
      shadowPass(SH_STATIC, LIGHT_VP, function () {
        drawAll(worldMeshes, IDENT);
        ROOFS.forEach(function (r) { drawAll(r.meshes, IDENT); });
      });
      staticShadowDone = true;
    }
    // 내 주변 작은 지도: 가운데를 지도 한 칸 크기에 맞춰 옮겨 그림자가 떨리지 않게 해요
    const step = (DSPAN * 2) / DSHADOW;
    const cx = Math.round(player.x / step) * step, cz = Math.round(player.z / step) * step, cy = Math.round((player.y || 0) / step) * step;
    LIGHT_VP2 = M.mul(M.ortho(-DSPAN, DSPAN, -DSPAN, DSPAN, 1, 190),
      M.lookAt([cx + SUN[0] * 70, cy + SUN[1] * 70, cz + SUN[2] * 70], [cx, cy, cz], [0, 1, 0]));
    // 내 주변 작은 지도 밖의 것은 그리지 않아요
    const lim = DSPAN + 4;
    shadowPass(SH_DYN, LIGHT_VP2, function () {
      dyn.forEach(function (q) {
        const m = q[1];
        if (Math.abs(m[12] - cx) > lim || Math.abs(m[14] - cz) > lim) return;
        drawAll([unitOf(q[0])], m);
      });
    });
  }

  function render(time) {
    tuneScale(performance.now());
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

    // 각도는 마음대로 돌리고, 벽 · 바닥 · 대문 지붕에 닿으면 카메라를 앞으로 당겨요
    const want = lerp(cam.dist, Math.min(cam.dist, 6.5), indoor);
    if (!firstPerson) camAuto(want);
    const pitch = cam.pitch;
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const dir = [Math.sin(cam.yaw) * cp, sp, Math.cos(cam.yaw) * cp];
    let reach = want;
    for (let t = 0.6; t < want; t += 0.08) {
      if (camHit(cam.tx + dir[0] * t, cam.ty + dir[1] * t, cam.tz + dir[2] * t)) { reach = Math.max(0.5, t - 0.3); break; }
    }
    camReach = reach < camReach ? lerp(camReach, reach, 0.3) : lerp(camReach, reach, 0.04);
    let eye = [cam.tx + dir[0] * camReach, cam.ty + dir[1] * camReach, cam.tz + dir[2] * camReach];
    let tgt = [cam.tx, cam.ty, cam.tz];
    if (firstPerson) {
      const hy = player.lie ? player.lieY + 0.35 : player.y + (player.sit > 0.5 ? 1.2 : 1.6);
      eye = [player.x, hy, player.z];
      tgt = [eye[0] - dir[0], eye[1] - dir[1], eye[2] - dir[2]];
    }
    const aspect = W / H;
    const proj = M.persp(aspect < 1 ? 1.05 : 0.85, aspect, firstPerson ? 0.05 : 0.1, 400);
    const look = M.lookAt(eye, tgt, [0, 1, 0]);
    const vp = M.mul(proj, look);
    view.eye = eye; view.target = tgt; view.fov = aspect < 1 ? 1.05 : 0.85; view.vp = vp;

    const u = PM.u;
    gl.uniformMatrix4fv(u.uVP, false, vp);
    gl.uniformMatrix4fv(u.uLightVP, false, LIGHT_VP);
    gl.uniform3fv(u.uSunDir, SUN);
    gl.uniform3fv(u.uSunDirV, SUN);
    gl.uniform3fv(u.uSunCol, [0.48, 0.42, 0.32]);
    gl.uniform3fv(u.uSky, [0.60, 0.66, 0.75]);
    gl.uniform3fv(u.uGround, [0.52, 0.49, 0.50]);
    gl.uniform4fv(u['uIn[0]'], IN_RECTS);
    gl.uniform1fv(u['uInY[0]'], IN_TOPS);
    gl.uniform3fv(u.uEye, eye);
    gl.uniform3fv(u.uFog, SKY);
    gl.uniform1f(u.uTexel, 1 / SHADOW);
    gl.uniformMatrix4fv(u.uLightVP2, false, LIGHT_VP2);
    gl.uniform1f(u.uTexel2, 1 / DSHADOW);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, SH_DYN.tex);
    gl.uniform1i(u.uShadow2, 2);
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

    // 투시 원: 캐릭터 가슴께를 화면에 찍어 가운데로, 둘레 약 1.7m 를 반지름으로
    let cutNow = [0, 0, 1, 0];
    (function () {
      const c = [player.x, (player.lie ? player.lieY : player.y) + 0.9, player.z];
      const cx = vp[0] * c[0] + vp[4] * c[1] + vp[8] * c[2] + vp[12];
      const cy = vp[1] * c[0] + vp[5] * c[1] + vp[9] * c[2] + vp[13];
      const cw = vp[3] * c[0] + vp[7] * c[1] + vp[11] * c[2] + vp[15];
      const dist = Math.hypot(eye[0] - c[0], eye[1] - c[1], eye[2] - c[2]);
      if (cw <= 0.1 || dist < 1.2) { gl.uniform4fv(u.uCut, [0, 0, 1, 0]); return; }
      const rpx = 1.7 * H / (2 * Math.tan(view.fov / 2) * dist);
      cutNow = [(cx / cw * 0.5 + 0.5) * W, (cy / cw * 0.5 + 0.5) * H, rpx, 1];
      gl.uniform4fv(u.uCut, cutNow);
      gl.uniform2fv(u.uCutD, [dist, (player.lie ? player.lieY - 0.2 : player.y) + 0.12]);
    })();
    // 불투명한 것
    worldMeshes.forEach(function (mesh) { draw(mesh, IDENT, WHITE, 1); });
    ROOFS.forEach(function (r) {
      if (r.alpha > 0.985) r.meshes.forEach(function (mesh) { draw(mesh, IDENT, WHITE, 1); });
    });
    gl.uniform4fv(u.uCut, [0, 0, 1, 0]);
    // 카메라 뒤 · 아주 먼 것은 건너뛰어요
    const fx = cam.tx - eye[0], fy = cam.ty - eye[1], fz = cam.tz - eye[2], fl = Math.hypot(fx, fy, fz) || 1;
    dyn.forEach(function (q) {
      const m = q[1], dx = m[12] - eye[0], dy = m[13] - eye[1], dz = m[14] - eye[2];
      if ((dx * fx + dy * fy + dz * fz) / fl < -2.5) return;
      if (dx * dx + dz * dz > 110 * 110) return;
      draw(unitOf(q[0]), m, q[2], 1);
    });
    drawBack(vp, player);
    remoteList.forEach(function (p) { drawBack(vp, p); });
    if (LECTURE_HALL && Math.hypot(player.x - (35 + HDX), player.z + 8) < 40) drawSlideQuad(vp);
    drawTexQuads(vp, SIGN_GEO.pos, SIGN_GEO.uv, SIGN_GEO.n, signTex);
    if (Math.hypot(player.x - BOARD.x, player.z - BOARD.z) < 45) drawTexQuads(vp, BOARD_GEO.pos, BOARD_GEO.uv, 6, boardTex);
    if (queueDirty) { queueDirty = false; paintQueueBoard(); renderQueuePanel(); }
    if (Math.hypot(player.x - QBOARD.x, player.z - QBOARD.z) < 40) drawTexQuads(vp, QB_GEO.pos, QB_GEO.uv, 6, qbTex);
    PROMOS.forEach(function (pr) { if (!pr.hidden && Math.hypot(player.x - pr.x, player.z - pr.z) < 50) drawTexQuads(vp, pr.pos, pr.uv, 12, pr.tex); });

    // 비치는 것
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    steamParts().forEach(function (s) { draw(unitOf(GEO.ball), s.m, [1.05, 1.05, 1.05], s.a); });
    dashLines().forEach(function (s) { draw(unitOf(GEO.ball), s.m, [1.15, 1.15, 1.15], s.a); });
    HEATERS.forEach(function (h) {
      if (!h.on) return;
      const a = 0.3 + Math.sin(time * 2.2 + h.x) * 0.05;
      draw(unitOf(GEO.cyl), M.chain(M.T(h.x, (h.y + FLOOR + 0.7) / 2, h.z), M.S(0.7, h.y - FLOOR - 0.75, 0.7)), [1.6, 0.75, 0.35], a * 0.6);
      draw(unitOf(GEO.ball), M.chain(M.T(h.x, FLOOR + 0.8, h.z), M.S(1.1, 0.3, 1.3)), [1.7, 0.8, 0.35], a);
    });
    gl.uniform4fv(u.uCut, cutNow);
    ROOFS.forEach(function (r) {
      if (r.alpha <= 0.985) r.meshes.forEach(function (mesh) { draw(mesh, IDENT, WHITE, r.alpha); });
    });
    gl.uniform4fv(u.uCut, [0, 0, 1, 0]);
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

  // 이름표가 벽 너머에 있으면 숨겨요. 눈 → 이름표 사이를 벽(camWalls)으로 재고, 0.2초마다 다시 재요
  const TAG_SEEN = new WeakMap();
  function tagSeen(el, pos) {
    const now = performance.now(), c = TAG_SEEN.get(el);
    if (c && now - c.t < 200) return c.v;
    const e = view.eye || pos, d = Math.hypot(pos[0] - e[0], pos[1] - e[1], pos[2] - e[2]), n = Math.ceil(d / 0.25);
    let v = true;
    for (let i = 1; i < n && v; i++) {
      const t = i / n;
      if (d * (1 - t) < 0.4) break;
      const x = e[0] + (pos[0] - e[0]) * t, y = e[1] + (pos[1] - e[1]) * t, z = e[2] + (pos[2] - e[2]) * t;
      for (let k = 0; k < camWalls.length; k++) {
        const w = camWalls[k];
        if (x > w.x0 && x < w.x1 && z > w.z0 && z < w.z1 && y > w.y0 && y < w.y1) { v = false; break; }
      }
    }
    TAG_SEEN.set(el, { t: now - Math.random() * 60, v });
    return v;
  }
  function placeTagSeen(el, vp, pos, opacity) { placeTag(el, vp, pos, opacity > 0.02 && tagSeen(el, pos) ? opacity : 0); }
  function placeTag(el, vp, pos, opacity) {
    const s = opacity > 0.02 ? project(vp, pos) : null;
    if (!s) {
      el.style.opacity = '0';
      return;
    }
    el.style.opacity = String(opacity);
    el.style.transform = 'translate(' + s[0].toFixed(1) + 'px,' + s[1].toFixed(1) + 'px) translate(-50%,-100%)';
  }

  // 갸웃(?) · 부끄(하트)는 머리 위 글자로 띄워요
  function placeEmoteFx(vp, p) {
    const want = p.emote === 5 ? 'what' : p.emote === 6 ? 'love' : '';
    if (!want) { if (p.fx) { p.fx.style.opacity = '0'; p.fxKind = ''; } return; }
    if (!p.fx) { p.fx = document.createElement('div'); labelLayer.appendChild(p.fx); }
    if (p.fxKind !== want) {
      p.fxKind = want;
      p.fx.className = 'emo-fx is-' + want;
      p.fx.textContent = '';
      (want === 'what' ? ['?'] : ['ㅎ', 'ㅎ', 'ㅎ', 'ㅎ', 'ㅎ']).forEach(function (t) { const sp = document.createElement('span'); sp.textContent = t; p.fx.appendChild(sp); });
    }
    (p === player ? placeTag : placeTagSeen)(p.fx, vp, [p.x, p.lie ? p.lieY + 1.1 : p.y + (p.sit > 0.5 ? 2.05 : 2.5), p.z], 1);
  }
  function placeTags(vp) {
    updateTarget();
    [player].concat(remoteList).forEach(function (p) { placeEmoteFx(vp, p); });
    if (wheelOpen()) {
      const q = project(vp, [player.x, player.y + (player.sit > 0.5 ? 0.7 : 1.0), player.z]);
      if (q) wheel.style.transform = 'translate(' + q[0].toFixed(1) + 'px,' + q[1].toFixed(1) + 'px)';
    }
    placeYogaUi(vp);
    for (let i = 0; i < Math.max(nearTags.length, nearTargets.length); i++) {
      if (!nearTags[i]) nearTags[i] = makeTag('', 'spot');
      const q = nearTargets[i], el = nearTags[i];
      if (!q) { el.style.opacity = '0'; continue; }
      const bx = q.box, txt = labelOf(q);
      if (el.textContent !== txt) el.textContent = txt;
      placeTag(el, vp, [(bx[0] + bx[1]) / 2, bx[3] + 0.3, (bx[4] + bx[5]) / 2], clamp((NEAR_R + 0.4 - q.d) / 1.2, 0.35, 0.85));
    }
    if (useTarget && !(useTarget.ref === bubbleOf && performance.now() < bubbleUntil)) {
      const bx = useTarget.box;
      useTag.textContent = labelOf(useTarget);
      placeTag(useTag, vp, [(bx[0] + bx[1]) / 2, bx[3] + 0.3, (bx[4] + bx[5]) / 2], 1);
    } else useTag.style.opacity = '0';
    if (bubbleOf && performance.now() < bubbleUntil) {
      const n = bubbleOf, top = n.lie ? n.lieY + 0.7 : n.y + (n.sit ? 1.75 : 2.15);
      placeTag(bubble, vp, [n.x, top + 0.35, n.lie ? n.z - 1.5 : n.z], 1);
    } else bubble.style.opacity = '0';
    remoteList.forEach(function (p) {
      placeTagSeen(p.tag, vp, [p.x, (p.lie ? p.lieY + 0.75 : p.y + (p.sit > 0.5 ? 1.7 : 2.1)), p.z], Math.hypot(p.x - player.x, p.z - player.z) < 30 ? 1 : 0);
    });
    placeTag(playerTag, vp, [player.x, (player.lie ? player.lieY + 0.75 : player.y + (player.sit > 0.5 ? 1.7 : 2.1)), player.z], firstPerson ? 0 : useTarget || (bubbleOf && performance.now() < bubbleUntil) ? 0.55 : 1);
    if (player.spot && player.spot.kind === 'lie' && player.lieTime > 10) {
      const hx = -Math.sin(player.yaw), hz = -Math.cos(player.yaw);
      placeTag(zzz, vp, [player.x + hx * 1.45, player.lieY + 0.55, player.z + hz * 1.45], clamp(player.lieTime - 10, 0, 1));
    } else zzz.style.opacity = '0';
    placeTagSeen(lecturerTag, vp, [35 + HDX, 3.05, -17.7], LECTURE_HALL ? clamp((16 - Math.hypot(35 + HDX - player.x, -17.7 - player.z)) / 4, 0, 1) : 0);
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

    let humGain = null;
    return {
      get on() { return on; },
      call() {
        if (!on || !ctx) return;
        const t = ctx.currentTime;
        tone(t, 784, 0.09, 0.9);
        tone(t + 0.45, 659, 0.09, 1.2);
      },
      hop() {
        if (!on || !ctx) return;
        tone(ctx.currentTime, 420, 0.04, 0.12, 'sine', 840, 0.1);
      },
      click(up) {
        if (!on || !ctx) return;
        const t = ctx.currentTime;
        tone(t, up ? 1400 : 900, 0.05, 0.05, 'square');
        tone(t + 0.03, up ? 1900 : 700, 0.03, 0.04, 'square');
      },
      hum(level) {
        if (!on || !ctx) return;
        if (!humGain) {
          const o = ctx.createOscillator(), f = ctx.createBiquadFilter();
          o.type = 'sawtooth'; o.frequency.value = 120;
          f.type = 'lowpass'; f.frequency.value = 260;
          humGain = ctx.createGain(); humGain.gain.value = 0;
          o.connect(f); f.connect(humGain); humGain.connect(master); o.start();
        }
        humGain.gain.setTargetAtTime(0.012 * level, ctx.currentTime, 0.3);
      },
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
    this.blur();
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
    let warm = Infinity;
    HEATERS.forEach(function (h) { if (h.on) warm = Math.min(warm, Math.hypot(h.x - player.x, h.z - player.z)); });
    Sound.hum(clamp(1 - (warm - 0.5) / 3, 0, 1));
  }

  /* ---- 함께 접속 ----
   * 로빈판은 혼자 놀아요. 맥 미니 서버판(server/)에서만 net.js 가 붙어서
   * window.MetaClinic 으로 내 상태를 읽고, 다른 접속자를 넣고 빼요.
   * 상태는 짧은 숫자 배열: [x, y, z, yaw, sit, lieY(누우면, 아니면 0), walk, 옷, 자세, 표시]
   */
  const LOOK_KEYS = ['player', 'gown', 'yoga', 'doctor'];
  const POSE_KEYS = [null].concat(POSES.map(function (q) { return q.id; }));
  const REMOTES = new Map();
  let remoteList = [];
  const r2 = (v) => Math.round(v * 100) / 100;
  function myState() {
    const p = player, li = LOOK_KEYS.findIndex(function (k) { return LOOKS[k] === p.look; });
    const fl = (p.cross ? 1 : 0) | (p.pray ? 2 : 0) | (p.eyesShut ? 4 : 0) | (p.inAir ? 8 : 0) | ((p.emote || 0) << 4) | (herbOn() ? 128 : 0) | (p.dash > 0 ? 256 : 0);
    return [r2(p.x), r2(p.y), r2(p.z), r2(p.yaw), r2(p.sit), p.lie ? r2(p.lieY) : 0, r2(p.walk), Math.max(0, li), Math.max(0, POSE_KEYS.indexOf(p.pose || null)), fl];
  }
  function addRemote(id, name, back) {
    if (REMOTES.has(id)) return;
    const p = new Person(LOOKS.player);
    p.tag = makeTag(String(name || '접속자').slice(0, 24), 'npc');
    p.backTex = back === 'AJ' || back === 'KMCA' ? makeBackTex(back) : null;
    p.want = null;
    REMOTES.set(id, p);
    remoteList = Array.from(REMOTES.values());
  }
  function removeRemote(id) {
    const p = REMOTES.get(id);
    if (!p) return;
    p.tag.remove();
    if (p.fx) p.fx.remove();
    REMOTES.delete(id);
    remoteList = Array.from(REMOTES.values());
  }
  function setRemote(id, st) {
    const p = REMOTES.get(id);
    if (!p || !Array.isArray(st) || st.length < 10) return;
    const first = !p.want, now = performance.now();
    p.want = st;
    if (first) { p.x = st[0]; p.y = st[1]; p.z = st[2]; p.yaw = st[3]; p.buf = []; p.iv = 110; }
    // 받은 상태를 시간과 함께 쌓아 두고, 조금 늦은 시점을 두 상태 사이로 이어 그려요(끊김 · 순간이동 줄이기)
    const buf = p.buf, last = buf[buf.length - 1];
    if (last) {
      const gap = now - last.t;
      if (gap < 600) p.iv = p.iv * 0.85 + gap * 0.15;
      // 한동안 가만히 있다가 움직이면, 바로 전 자리를 한 간격 전에 다시 넣어 거기서부터 이어요
      else buf.push({ t: now - p.iv, s: last.s });
    }
    buf.push({ t: now, s: st });
    while (buf.length > 24) buf.shift();
  }
  // 이어 그릴 위치 · 방향: 늦춘 시점 rt 를 사이에 둔 두 상태로 이어요. 새 상태가 늦으면 0.2초까지만 앞으로 미루어 그려요
  function remotePose(p, now) {
    const buf = p.buf || [], n = buf.length;
    if (!n) return null;
    const delay = clamp(p.iv * 2 + 50, 140, 450), rt = now - delay;
    if (n === 1 || rt <= buf[0].t) return buf[0].s;
    for (let i = n - 1; i > 0; i--) {
      const a = buf[i - 1], b = buf[i];
      if (rt >= a.t && rt <= b.t) {
        const u = (rt - a.t) / Math.max(1, b.t - a.t), A = a.s, B = b.s;
        if (Math.hypot(B[0] - A[0], B[2] - A[2]) > 8) return B; // 정문으로 같은 진짜 순간이동
        let dy = B[3] - A[3]; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
        return [lerp(A[0], B[0], u), lerp(A[1], B[1], u), lerp(A[2], B[2], u), A[3] + dy * u].concat(B.slice(4));
      }
    }
    const a = buf[n - 2], b = buf[n - 1], A = a.s, B = b.s, span = Math.max(1, b.t - a.t);
    const ex = Math.min(rt - b.t, 200) / span;
    if (Math.hypot(B[0] - A[0], B[2] - A[2]) > 8 || B[6] < 0.05) return B;
    return [B[0] + (B[0] - A[0]) * ex, B[1], B[2] + (B[2] - A[2]) * ex, B[3]].concat(B.slice(4));
  }
  function updateRemotes(dt) {
    const k = 1 - Math.exp(-dt * 12), kp = 1 - Math.exp(-dt * 30), now = performance.now();
    remoteList.forEach(function (p) {
      const s = p.want;
      if (!s) { p.hidden = true; return; }
      p.hidden = false;
      const q = remotePose(p, now) || s;
      p.x = lerp(p.x, q[0], kp); p.y = lerp(p.y, q[1], kp); p.z = lerp(p.z, q[2], kp);
      let dy = q[3] - p.yaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      p.yaw += dy * kp;
      p.sit = lerp(p.sit, s[4], k);
      p.lie = s[5] > 0; p.lieY = s[5];
      p.walk = lerp(p.walk, s[6], k);
      p.phase += dt * 9 * p.walk;
      p.look = LOOKS[LOOK_KEYS[s[7]]] || LOOKS.player;
      p.pose = POSE_KEYS[s[8]] || null;
      p.cross = s[9] & 1 ? 1 : 0; p.pray = !!(s[9] & 2); p.eyesShut = !!(s[9] & 4);
      p.air = lerp(p.air || 0, s[9] & 8 ? 1 : 0, k);
      const emo = (s[9] >> 4) & 7;
      if (emo && emo <= EMOTES.length && emo !== p.emoteIn) { p.emote = emo; p.emoteT = performance.now(); }
      p.emoteIn = emo;
      if (s[9] & 256) p.dashFx = 0.3; else if (p.dashFx > 0) p.dashFx -= dt;
    });
  }
  window.MetaClinic = Object.freeze({
    me: function () { return { name: PLAYER_NAME, back: IDENTITY.back }; },
    // 서버가 확인한 내 이름 · 등 글씨 ('AJ' · 'KMCA' · '' 없음)
    setMe: function (name, back) {
      PLAYER_NAME = String(name || PLAYER_NAME).slice(0, 24);
      playerTag.textContent = PLAYER_NAME;
      player.backTex = back === 'AJ' || back === 'KMCA' ? makeBackTex(back) : null;
    },
    state: myState,
    add: addRemote,
    set: setRemote,
    remove: removeRemote,
    count: function () { return REMOTES.size; },
    // 홍보 배너 { image, x, z, w, face, title, button, open }. 대문 앞 자리는 spot: 'gateLeft' · 'gateRight'
    addPromo: function (o) {
      const SP = { gateLeft: { x: -2.7, z: FENCE.z1 + 1.1 }, gateRight: { x: 2.7, z: FENCE.z1 + 1.1 } };
      // 강의 게시판: 가운데 두 칸부터, 다음은 바깥 두 칸 (최대 4장)
      if (o && o.spot === 'hall') {
        if (!LECTURE_HALL || hallSlot >= 4) return;
        const off = [-0.95, 0.95, -2.85, 2.85][hallSlot++];
        SP.hall = { x: LBOARD.x + off, z: LBOARD.z - 0.02, face: '-z', y0: LBOARD.y0 + 0.12, w: 1.6 };
        o = Object.assign({}, o, { w: undefined });
      }
      if (o && ROT[o.spot]) {
        const R = ROT[o.spot];
        if (R.pool.length >= R.max) return;
        const a = R.at(0), pr = addPromo(Object.assign({}, o, { x: a[0], z: a[1], y0: a[2], w: R.w, face: a[3] }));
        if (pr) { R.pool.push(pr); layoutRot(R); }
        return;
      }
      const q = Object.assign({}, SP[o && o.spot] || {});
      Object.keys(o || {}).forEach(function (k) { if (o[k] !== undefined && o[k] !== null) q[k] = o[k]; });
      addPromo(q);
    },
  });

  let last = performance.now();
  let running = true;

  function frame(now) {
    if (!running) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const time = now / 1000;
    updatePlayer(dt);
    unstick(dt);
    doctor.update(dt);
    updatePromoBoard(dt);
    nurse.update(dt);
    updateSeatNpcs(dt);
    updateSwings(dt);
    updateYoga(dt);
    updateReceptionist(dt);
    updateRemotes(dt);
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
