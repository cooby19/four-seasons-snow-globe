import { useFrame } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { CABIN, DOOR, GROUND_Y, LAMP, TREE, groundHeight, pathMask, pathX, toCabin } from '../../lib/layout'
import { mergeParts, type Part } from '../../lib/geometry'
import type { Settings } from '../../lib/quality'
import { mulberry32, noise2, smoothstep } from '../../lib/random'
import { Cabin, FRONT, type CabinLook } from '../Cabin'
import { Drift, type DriftKind } from '../Drift'
import { Ground } from '../Ground'
import { needleMaterial, paintedMaterial } from '../materials'

type V3 = [number, number, number]

/* ---------- 地面 ---------- */

/** 池塘：地面會先整平到水面高度，再往中央挖深 */
const POND = { x: 0.64, z: 0.72, rx: 0.29, rz: 0.23, level: GROUND_Y - 0.004 }
const BRIDGE = { x: 0.65, z: 0.66, yaw: -0.2, half: 0.33, width: 0.13, rise: 0.105 }
/** 比冬天的雪人往左一點，從正面看才不會擋住野餐墊 */
const RABBIT = { x: 0.03, z: 0.83 }
const BLANKET = { x: 0.25, z: 0.395, yaw: 0.22, w: 0.4, d: 0.27, y: GROUND_Y + 0.022, tilt: 0.16 }

/** 池塘的正規化距離：1 為岸邊，帶一點不規則 */
function pondDist(x: number, z: number) {
  const dx = (x - POND.x) / POND.rx
  const dz = (z - POND.z) / POND.rz
  return Math.hypot(dx, dz) * (1 + 0.09 * Math.sin(Math.atan2(dz, dx) * 3 + 0.7))
}

function springHeight(x: number, z: number) {
  const d = pondDist(x, z)
  // 往鏡頭方向多整平一段，並壓低前緣，平視時才看得到水面與兔子的腳
  const front = pondDist(x, z > POND.z ? POND.z + (z - POND.z) * 0.45 : z)
  const flat = 1 - smoothstep(1.15, 1.7, front)
  const r = Math.hypot(x, z)
  const h = groundHeight(x, z) - 0.055 * smoothstep(0.85, 1.3, r) * smoothstep(0.35, 0.8, z / (r + 1e-6))
  const shore = h + (POND.level + 0.01 - h) * flat - 0.05 * (1 - smoothstep(0.72, 1.02, d))
  // 野餐墊底下整成朝鏡頭微傾的平面，餐具才放得穩，平視時也看得到墊子
  const lawn = BLANKET.y - (z - BLANKET.z) * BLANKET.tilt
  return shore + (lawn - shore) * (1 - smoothstep(0.01, 0.09, blanketDist(x, z)))
}

/** 飄落的花瓣停在水面上，而不是沉到池底 */
const petalRest = (x: number, z: number) => (pondDist(x, z) < 1 ? POND.level + 0.004 : springHeight(x, z))

/** 小屋四周的花圃 */
function bedMask(x: number, z: number) {
  const c = toCabin(x, z)
  const d = Math.max(Math.abs(c.x) - CABIN.w / 2, Math.abs(c.z) - CABIN.d / 2)
  return smoothstep(0.0, 0.05, d) * (1 - smoothstep(0.13, 0.19, d))
}

const GRASS = ['#4c7a30', '#6f9c3e', '#93b552', '#b3b562'].map((c) => new THREE.Color(c))
const PATH = [new THREE.Color('#a58a66'), new THREE.Color('#c2a983')]
const SOIL = new THREE.Color('#6b4a33')
const PETAL_DUST = new THREE.Color('#e59ab2')

function grassColor(x: number, z: number, out: THREE.Color) {
  const a = noise2(x * 3.1 + 4, z * 3.1 + 8)
  const b = noise2(x * 13 + 2, z * 13 + 5)
  out.copy(GRASS[0]).lerp(GRASS[1], smoothstep(0.1, 0.55, a * 0.7 + b * 0.3))
  out.lerp(GRASS[2], smoothstep(0.5, 0.85, a * 0.6 + b * 0.4))
  return out.lerp(GRASS[3], smoothstep(0.62, 0.9, noise2(x * 5 + 40, z * 5)) * 0.35)
}

const tmpColor = new THREE.Color()
/** 草地、小徑、花圃與樹下的落花，邊界以雜訊打散 */
function paint(x: number, z: number, _y: number, out: THREE.Color) {
  const n = noise2(x * 22, z * 22)
  grassColor(x, z, out)
  // 樹下積了一層薄薄的花瓣
  const t = Math.hypot(x - TREE.x, z - TREE.z)
  out.lerp(PETAL_DUST, (1 - smoothstep(0.15, 0.75, t)) * smoothstep(0.35, 0.75, noise2(x * 17 + 9, z * 17)) * 0.6)
  out.lerp(SOIL, bedMask(x, z) * (0.55 + n * 0.4))
  tmpColor.copy(PATH[0]).lerp(PATH[1], n)
  out.lerp(tmpColor, smoothstep(0.25, 0.7, pathMask(x, z) + (n - 0.5) * 0.4))
  out.lerp(SOIL, (1 - smoothstep(0.98, 1.16, pondDist(x, z))) * 0.8)
}

/* ---------- 幾何工具 ---------- */

/** 把以原點為準的一組零件擺到定位，回傳可再次合併的 geometry */
function place(parts: Part[], pos: V3, yaw = 0, scale = 1, pitch = 0) {
  const g = mergeParts(parts)
  const m = new THREE.Matrix4().makeRotationX(pitch).multiply(new THREE.Matrix4().makeRotationY(yaw))
  return g.applyMatrix4(m.scale(new THREE.Vector3(scale, scale, scale)).setPosition(...pos))
}

/** 沿曲線由粗漸細的枝幹，表面帶樹瘤般的起伏 */
function taper(points: THREE.Vector3[], r0: number, r1: number, seg: number, radial: number, gnarl = 0.12, flare = 0) {
  const curve = new THREE.CatmullRomCurve3(points)
  const g = new THREE.TubeGeometry(curve, seg, 1, radial)
  const p = g.attributes.position as THREE.BufferAttribute
  const n = g.attributes.normal as THREE.BufferAttribute
  const c = new THREE.Vector3()
  for (let i = 0; i <= seg; i++) {
    const t = i / seg
    curve.getPointAt(t, c)
    const base = r0 + (r1 - r0) * Math.pow(t, 0.8) + flare * Math.exp(-t * 11)
    for (let j = 0; j <= radial; j++) {
      const k = i * (radial + 1) + j
      const a = ((j % radial) / radial) * Math.PI * 2
      const bump = 1 + gnarl * (Math.sin(a * 3 + t * 5) * 0.6 + (noise2(a * 1.5 + 3, t * 11 + r0 * 90) - 0.5) * 2)
      const r = base * bump
      p.setXYZ(k, c.x + n.getX(k) * r, c.y + n.getY(k) * r, c.z + n.getZ(k) * r)
    }
  }
  return g
}

/** 不規則的石頭；h 為半高 */
function pebble(rx: number, h: number, rz: number, seed: number, detail = 1) {
  const g = new THREE.IcosahedronGeometry(1, detail)
  const p = g.attributes.position as THREE.BufferAttribute
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i)
    const y = p.getY(i)
    const z = p.getZ(i)
    const k = 0.82 + noise2(x * 1.7 + seed * 7.3, z * 1.7 + y * 1.3 + seed) * 0.36
    p.setXYZ(i, x * k * rx, Math.sign(y) * Math.pow(Math.abs(y), 0.7) * k * h, z * k * rz)
  }
  g.computeVertexNormals()
  return g
}

/** 一簇小片葉子或花朵，朝 +Y 生長、半徑約 1；法線偏外，整團受光才會柔和 */
function cluster(kind: 'blossom' | 'leaf', count: number) {
  const r = mulberry32(kind === 'leaf' ? 8 : 5)
  const pos: number[] = []
  const nor: number[] = []
  const col: number[] = []
  const up = new THREE.Vector3(0, 1, 0)
  const q = new THREE.Quaternion()
  const v = new THREE.Vector3()
  const n = new THREE.Vector3()
  const at = new THREE.Vector3()
  // 花瓣為白底，實際粉色由 instance 顏色決定；中心較深
  const inner = new THREE.Color(kind === 'leaf' ? '#a9b48f' : '#e8859e')
  const outer = new THREE.Color('#ffffff')
  const quad = (shape: V3[], shade: number[]) => {
    for (const i of [0, 1, 2, 0, 2, 3]) {
      v.set(...shape[i]).applyQuaternion(q).add(at)
      pos.push(v.x, v.y, v.z)
      nor.push(n.x, n.y, n.z)
      const c = inner.clone().lerp(outer, shade[i])
      col.push(c.r, c.g, c.b)
    }
  }
  for (let i = 0; i < count; i++) {
    const a = i * 2.39996 + r() * 0.6
    const tilt = Math.acos(1 - ((i + 0.5) / count) * 1.15)
    n.set(Math.sin(tilt) * Math.cos(a), Math.cos(tilt), Math.sin(tilt) * Math.sin(a))
    at.copy(n).multiplyScalar(kind === 'leaf' ? 0.35 : 0.55)
    q.setFromUnitVectors(up, n)
    n.y += 0.5
    n.normalize()
    if (kind === 'leaf') {
      const yaw = new THREE.Quaternion().setFromAxisAngle(up, r() * 6.28)
      q.multiply(yaw)
      quad([[0, 0, 0], [0.24, 0.16, 0.34], [0, 0.1, 0.95], [-0.24, 0.16, 0.34]], [0, 0.7, 1, 0.7])
      continue
    }
    const phase = r() * 6.28
    for (let k = 0; k < 5; k++) {
      const b = phase + (k / 5) * Math.PI * 2
      const p = (ang: number, d: number, y: number): V3 => [Math.cos(ang) * d, y, Math.sin(ang) * d]
      quad([[0, 0, 0], p(b - 0.5, 0.5, 0.1), p(b, 0.66, 0.2), p(b + 0.5, 0.5, 0.1)], [0, 0.85, 1, 0.85])
    }
  }
  return buffer(pos, nor, col)
}

function buffer(pos: number[], nor: number[], col: number[]) {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2))
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  return g
}

/** 一叢草：幾片彎向四方的三角形草葉，根部較暗 */
function tuftGeometry() {
  const r = mulberry32(31)
  const pos: number[] = []
  const nor: number[] = []
  const col: number[] = []
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + r()
    const x = Math.cos(a)
    const z = Math.sin(a)
    const lean = 0.25 + r() * 0.5
    const h = 0.65 + r() * 0.5
    pos.push(x * 0.12 - z * 0.09, 0, z * 0.12 + x * 0.09, x * 0.12 + z * 0.09, 0, z * 0.12 - x * 0.09, x * lean, h, z * lean)
    for (let k = 0; k < 3; k++) nor.push(x * 0.3, 0.95, z * 0.3)
    col.push(0.5, 0.5, 0.42, 0.5, 0.5, 0.42, 1.25, 1.25, 1.05)
  }
  return buffer(pos, nor, col)
}

/* ---------- 樹 ---------- */

type Puff = { c: THREE.Vector3; r: number }
type TreeSpec = {
  x: number; z: number; height: number; radius: number
  puffs: number; limbs: number; trunk: number; seed: number
  bark: string; core: string
}

const HERO: TreeSpec = {
  x: TREE.x, z: TREE.z, height: 1.3, radius: 0.53, puffs: 27, limbs: 5, trunk: 0.058, seed: 12, bark: '#6b463a', core: '#b4607c',
}
const LITTLE_SAKURA: TreeSpec[] = [
  { x: 0.1, z: -0.97, height: 0.86, radius: 0.27, puffs: 11, limbs: 4, trunk: 0.028, seed: 41, bark: '#6f4a3d', core: '#b9657f' },
]
const GREENS: TreeSpec[] = [
  { x: -0.42, z: -1.02, height: 0.92, radius: 0.24, puffs: 10, limbs: 4, trunk: 0.026, seed: 51, bark: '#6a4c36', core: '#456a2c' },
  { x: 1.0, z: -0.5, height: 0.62, radius: 0.2, puffs: 8, limbs: 3, trunk: 0.022, seed: 52, bark: '#6a4c36', core: '#4a702e' },
  { x: -0.95, z: -0.74, height: 0.66, radius: 0.18, puffs: 8, limbs: 3, trunk: 0.022, seed: 53, bark: '#6a4c36', core: '#456a2c' },
]

/**
 * 先決定傘狀樹冠上每一團花的位置，再讓枝條從主枝長過去，
 * 這樣從縫隙看進去，每團花都確實有樹枝撐著。
 */
function growTree(s: TreeSpec) {
  const r = mulberry32(s.seed)
  const base = springHeight(s.x, s.z)
  const at = (x: number, y: number, z: number) => new THREE.Vector3(s.x + x * s.radius, base + y * s.height, s.z + z * s.radius)
  const wood: Part[] = []
  const tone = () => `#${new THREE.Color(s.bark).multiplyScalar(0.85 + r() * 0.3).getHexString()}`
  const big = s.trunk > 0.04

  // 主幹：略微彎扭，根部外張
  const trunk = [at(0, -0.025, 0), at(0.07, 0.09, 0.03), at(-0.05, 0.2, -0.01), at(0.03, 0.31, 0.02), at(0.02, 0.41, 0)]
  const trunkCurve = new THREE.CatmullRomCurve3(trunk)
  wood.push({ geo: taper(trunk, s.trunk, s.trunk * 0.62, big ? 26 : 12, big ? 14 : 8, 0.13, s.trunk * 0.75), color: s.bark })
  if (big) {
    for (let i = 0; i < 6; i++) {
      const a = i * 1.05 + r() * 0.4
      const out = 0.13 + r() * 0.05
      const root = [0.035, out * 0.62, out].map((d, k) => {
        const x = s.x + Math.cos(a + k * 0.12) * d
        const z = s.z + Math.sin(a + k * 0.12) * d
        return new THREE.Vector3(x, springHeight(x, z) + [0.045, 0.01, -0.012][k], z)
      })
      wood.push({ geo: taper(root, 0.022, 0.006, 8, 7), color: tone() })
    }
  }

  // 主枝：先往上再向外攤平
  const nodes: { p: THREE.Vector3; r: number }[] = []
  for (let i = 0; i < s.limbs; i++) {
    const a = (i / s.limbs) * Math.PI * 2 + 0.5 + (r() - 0.5) * 0.5
    const from = trunkCurve.getPointAt(0.7 + (i / s.limbs) * 0.28)
    const polar = (d: number, y: number, da: number) => at(Math.cos(a + da) * d, y, Math.sin(a + da) * d)
    const top = 0.7 + r() * 0.07
    const kink = (r() - 0.5) * 0.7
    const pts = [from, polar(0.2, 0.47 + r() * 0.04, kink), polar(0.4, 0.61, -kink * 0.5), polar(0.64, top, kink * 0.25)]
    const r0 = s.trunk * (0.52 + r() * 0.1)
    const r1 = s.trunk * 0.17
    wood.push({ geo: taper(pts, r0, r1, big ? 18 : 9, big ? 9 : 6), color: tone() })
    const curve = new THREE.CatmullRomCurve3(pts)
    for (let k = 3; k <= 12; k++) nodes.push({ p: curve.getPointAt(k / 12), r: r0 + (r1 - r0) * Math.pow(k / 12, 0.8) })
  }

  const puffs: Puff[] = []
  for (let i = 0; i < s.puffs; i++) {
    const d = Math.sqrt((i + 0.35) / s.puffs)
    const a = i * 2.39996 + (r() - 0.5) * 0.3
    const k = s.radius * (0.18 + r() * 0.07) * (big ? 1 : 1.3)
    const y = 0.93 - Math.pow(d, 2.4) * 0.27 - (k * 0.5) / s.height + (r() - 0.5) * 0.09
    const dd = d * (1 - k / s.radius * 0.55)
    puffs.push({ c: at(Math.cos(a) * dd, y, Math.sin(a) * dd), r: k })
  }
  // 外圈下垂的小花團，讓傘緣有層次
  const low = Math.round(s.puffs * 0.3)
  for (let i = 0; i < low; i++) {
    const a = (i / low) * Math.PI * 2 + r() * 0.5
    const k = s.radius * (0.14 + r() * 0.05) * (big ? 1 : 1.3)
    const d = 0.62 + r() * 0.24
    puffs.push({ c: at(Math.cos(a) * d, 0.59 + r() * 0.04, Math.sin(a) * d), r: k })
  }

  for (const { c, r: k } of puffs) {
    let best = nodes[0]
    let cost = Infinity
    for (const n of nodes) {
      const v = n.p.distanceTo(c) + Math.max(0, n.p.y - c.y) * 0.8
      if (v < cost) {
        cost = v
        best = n
      }
    }
    const mid = best.p.clone().lerp(c, 0.5)
    mid.y -= best.p.distanceTo(c) * 0.1
    mid.x += (r() - 0.5) * 0.03
    mid.z += (r() - 0.5) * 0.03
    wood.push({ geo: taper([best.p, mid, c], best.r * 0.7, s.trunk * 0.06, big ? 8 : 4, 5, 0.05), color: tone() })
    // 深色花心，避免花團被看穿
    wood.push({ geo: pebble(k * 0.68, k * 0.42, k * 0.68, c.x * 9 + c.z), pos: [c.x, c.y, c.z], color: s.core })
  }
  return { wood, puffs }
}

type Batch = { matrices: THREE.Matrix4[]; colors: THREE.Color[] }
const batch = (): Batch => ({ matrices: [], colors: [] })

const PINKS = ['#c4668a', '#e58ba6', '#f3b0c1', '#f7d2d9'].map((c) => new THREE.Color(c))
const LEAVES = ['#4e7a2c', '#6f9f38', '#93bd4c', '#b9d166'].map((c) => new THREE.Color(c))

/** 色階取樣：t 0..1 由暗到亮 */
function ramp(colors: THREE.Color[], t: number) {
  const f = Math.min(0.9999, Math.max(0, t)) * (colors.length - 1)
  const i = Math.floor(f)
  return colors[i].clone().lerp(colors[i + 1], f - i)
}

/** 把花或葉撒在每一團的表面：上方較密較亮，底部較疏較暗 */
function dress(out: Batch, puffs: Puff[], count: number, size: number, colors: THREE.Color[], seed: number, squash = 0.66) {
  const r = mulberry32(seed)
  const up = new THREE.Vector3(0, 1, 0)
  const dir = new THREE.Vector3()
  const p = new THREE.Vector3()
  const q = new THREE.Quaternion()
  const yaw = new THREE.Quaternion()
  const lo = Math.min(...puffs.map((b) => b.c.y - b.r))
  const hi = Math.max(...puffs.map((b) => b.c.y + b.r))
  const area = puffs.reduce((a, b) => a + b.r * b.r, 0)
  for (const b of puffs) {
    const n = Math.round((count * b.r * b.r) / area)
    for (let i = 0; i < n; i++) {
      const y = 1 - Math.pow((i + 0.5) / n, 1.15) * 1.85
      const a = i * 2.39996 + r() * 0.5
      const h = Math.sqrt(Math.max(0, 1 - y * y))
      dir.set(Math.cos(a) * h, y, Math.sin(a) * h)
      // 雜訊讓輪廓凹凸，偶爾有小枝突出
      const k = b.r * (0.76 + noise2(dir.x * 2.3 + b.c.x * 20, dir.z * 2.3 + dir.y * 2 + b.c.z * 20) * 0.34 + r() * 0.12)
      p.set(dir.x * k, dir.y * k * squash, dir.z * k).add(b.c)
      dir.y += 0.3
      q.setFromUnitVectors(up, dir.normalize()).multiply(yaw.setFromAxisAngle(up, r() * 6.28))
      const s = size * (0.75 + r() * 0.5)
      out.matrices.push(new THREE.Matrix4().compose(p, q, new THREE.Vector3(s, s, s)))
      out.colors.push(ramp(colors, 0.12 + (y * 0.5 + 0.5) * 0.42 + ((p.y - lo) / (hi - lo)) * 0.3 + (r() - 0.5) * 0.34))
    }
  }
}

/** 圓潤的灌木：[x, z, 半徑, 是否開杜鵑花] */
const SHRUBS: [number, number, number, boolean][] = [
  [-1.13, 0.1, 0.12, true], [-1.18, -0.08, 0.08, false], [0.16, -0.42, 0.12, false], [0.3, -0.56, 0.09, true],
  [1.12, 0.16, 0.115, true], [1.15, 0.35, 0.075, false], [0.7, -0.86, 0.13, false], [0.86, -0.78, 0.09, true], [-1.12, -0.42, 0.08, true], [-0.66, -0.96, 0.095, true],
]

function buildFoliage(branches: number) {
  const blossoms = batch()
  const leaves = batch()
  const wood: Part[] = []
  const hero = growTree(HERO)
  wood.push(...hero.wood)
  dress(blossoms, hero.puffs, branches * 5.1, 0.03, PINKS, 100)
  LITTLE_SAKURA.forEach((s, i) => {
    const t = growTree(s)
    wood.push(...t.wood)
    dress(blossoms, t.puffs, branches * 1.25, 0.026, PINKS, 200 + i)
  })
  GREENS.forEach((s, i) => {
    const t = growTree(s)
    wood.push(...t.wood)
    dress(leaves, t.puffs, branches * 0.68, 0.035, LEAVES, 300 + i)
  })
  SHRUBS.forEach(([x, z, k, bloom], i) => {
    const y = springHeight(x, z)
    const puffs = [0, 1, 2].map((j) => {
      const a = j * 2.1 + i
      return { c: new THREE.Vector3(x + Math.cos(a) * k * 0.38, y + k * (0.42 + j * 0.1), z + Math.sin(a) * k * 0.38), r: k * (0.8 - j * 0.08) }
    })
    for (const { c, r } of puffs) wood.push({ geo: pebble(r * 0.72, r * 0.62, r * 0.72, i + c.x), pos: [c.x, c.y, c.z], color: '#3f6328' })
    dress(leaves, puffs, branches * 0.26, 0.026, LEAVES, 400 + i, 0.9)
    if (bloom) dress(blossoms, puffs.map((p) => ({ c: p.c, r: p.r * 1.12 })), branches * 0.07, 0.019, PINKS.slice(1), 500 + i, 0.9)
  })
  return { blossoms, leaves, wood: mergeParts(wood) }
}

/* ---------- 花草 ---------- */

/** 鬱金香的花苞：六瓣交疊的杯形，原點在花托 */
function tulipHead() {
  const g = new THREE.SphereGeometry(1, 12, 7, 0, Math.PI * 2, 0.55, Math.PI - 0.55)
  const p = g.attributes.position as THREE.BufferAttribute
  for (let i = 0; i < p.count; i++) {
    const a = Math.atan2(p.getZ(i), p.getX(i))
    const y = p.getY(i)
    const up = smoothstep(0, 0.85, y)
    const k = 1 - 0.1 * Math.pow(Math.abs(Math.sin(a * 3)), 3)
    p.setXYZ(i, p.getX(i) * k * 0.0135, (y + 1) * 0.0155 + up * 0.009 * Math.abs(Math.cos(a * 3)), p.getZ(i) * k * 0.0135)
  }
  g.computeVertexNormals()
  return mergeParts([{ geo: g }])
}

function tulipStem() {
  const parts: Part[] = [{ geo: new THREE.CylinderGeometry(0.0022, 0.003, 0.07, 5), pos: [0, 0.035, 0], color: '#5f9440' }]
  for (const s of [1, -1])
    parts.push({ geo: new THREE.ConeGeometry(0.008, 0.06, 4), pos: [s * 0.01, 0.028, 0], rot: [0, 0.4, -s * 0.32], scale: [1, 1, 0.3], color: '#4c8138' })
  return mergeParts(parts)
}

/** 雛菊：白瓣黃心，微微仰起朝向前方 */
function daisy() {
  const parts: Part[] = [
    { geo: new THREE.CylinderGeometry(0.0014, 0.0018, 0.042, 4), pos: [0, 0.021, 0], color: '#5f9440' },
    { geo: new THREE.SphereGeometry(0.0052, 7, 5), pos: [0, 0.044, 0.002], scale: [1, 0.7, 1], color: '#e8ac2c' },
  ]
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2
    parts.push({
      geo: new THREE.CircleGeometry(0.0075, 6),
      pos: [Math.cos(a) * 0.0092, 0.0425, Math.sin(a) * 0.0092],
      rot: [-Math.PI / 2, 0, -a], scale: [1, 0.48, 1], color: '#eee6dc',
    })
  }
  return mergeParts(parts)
}

const TULIPS = ['#d8374f', '#ee7f9c', '#f0b23c', '#e8d3c8', '#a65fb0'].map((c) => new THREE.Color(c))

const cabinToWorld = (x: number, z: number): [number, number] => [
  CABIN.x + x * Math.cos(CABIN.rot) + z * Math.sin(CABIN.rot),
  CABIN.z - x * Math.sin(CABIN.rot) + z * Math.cos(CABIN.rot),
]

/** 道具佔用的位置 [x, z, 半徑]，花草要讓開 */
const KEEP_OUT: [number, number, number][] = [
  [RABBIT.x, RABBIT.z, 0.1], [LAMP.x, LAMP.z, 0.045], [TREE.x, TREE.z, 0.09],
  ...SHRUBS.map(([x, z, r]): [number, number, number] => [x, z, r * 0.9]),
]

/** 距離野餐墊邊緣的距離，負值表示在墊子上 */
function blanketDist(x: number, z: number) {
  const c = Math.cos(BLANKET.yaw)
  const s = Math.sin(BLANKET.yaw)
  const dx = x - BLANKET.x
  const dz = z - BLANKET.z
  return Math.max(Math.abs(dx * c - dz * s) - BLANKET.w / 2, Math.abs(dx * s + dz * c) - BLANKET.d / 2)
}

function cabinDist(x: number, z: number) {
  const c = toCabin(x, z)
  return Math.max(Math.abs(c.x) - CABIN.w / 2, Math.abs(c.z) - CABIN.d / 2)
}

const open = (x: number, z: number, gap = 0) =>
  cabinDist(x, z) > 0.07 && blanketDist(x, z) > 0.012 + gap && pondDist(x, z) > 1.2 + gap * 4 &&
  KEEP_OUT.every(([a, b, r]) => Math.hypot(x - a, z - b) > r + gap)

function buildFlowers(branches: number) {
  const r = mulberry32(88)
  const tufts = batch()
  const petals = batch()
  const heads = batch()
  const stems = batch()
  const daisies = batch()
  const e = new THREE.Euler()
  const q = new THREE.Quaternion()
  const stand = (out: Batch, x: number, y: number, z: number, s: V3, tilt: number, color: THREE.Color) => {
    q.setFromEuler(e.set((r() - 0.5) * tilt, r() * 6.28, (r() - 0.5) * tilt))
    out.matrices.push(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(...s)))
    out.colors.push(color)
  }

  for (let i = 0; i < branches * 3.2; i++) {
    const a = r() * 6.283
    const d = Math.sqrt(r()) * 1.26
    const x = Math.cos(a) * d
    const z = Math.sin(a) * d
    const lush = noise2(x * 4 + 11, z * 4)
    if (!open(x, z) || pathMask(x, z) > 0.25 || r() > 0.35 + lush) continue
    const k = 0.02 + r() * 0.018 + lush * 0.014
    stand(tufts, x, springHeight(x, z) - 0.003, z, [k, k * 1.05, k], 0.3, grassColor(x, z, new THREE.Color()).multiplyScalar(1.05 + r() * 0.35))
  }

  // 落花：越靠近樹越密，水面與野餐墊上也有
  const up = new THREE.Vector3(0, 1, 0)
  const n = new THREE.Vector3()
  for (let i = 0; i < branches * 1.5; i++) {
    const a = r() * 6.283
    const d = i % 4 ? Math.pow(r(), 0.7) * 0.78 : 0.2 + Math.sqrt(r()) * 1.1
    const x = (i % 4 ? TREE.x : 0) + Math.cos(a) * d
    const z = (i % 4 ? TREE.z : 0) + Math.sin(a) * d
    if (Math.hypot(x, z) > 1.27 || cabinDist(x, z) < 0.07) continue
    const wet = pondDist(x, z) < 0.96
    const y = wet ? POND.level : springHeight(x, z)
    n.set(y - springHeight(x + 0.01, z), 0.01, y - springHeight(x, z + 0.01)).normalize()
    q.setFromUnitVectors(up, wet ? up : n).multiply(new THREE.Quaternion().setFromEuler(e.set(wet ? 0 : (r() - 0.5) * 0.6, r() * 6.28, 0)))
    const s = 0.012 + r() * 0.008
    const lift = blanketDist(x, z) < 0 ? 0.012 : 0.0045
    petals.matrices.push(new THREE.Matrix4().compose(new THREE.Vector3(x, y + lift, z), q, new THREE.Vector3(s, s, s)))
    petals.colors.push(ramp(PINKS, 0.45 + r() * 0.55))
  }

  const tulip = (x: number, z: number, color: THREE.Color) => {
    if (blanketDist(x, z) < 0.015) return
    const k = 0.95 + r() * 0.35
    stand(stems, x, springHeight(x, z) - 0.004, z, [k, k, k], 0.16, new THREE.Color('#fff'))
    const m = stems.matrices[stems.matrices.length - 1]
    heads.matrices.push(m.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0.068, 0)))
    heads.colors.push(color.clone().multiplyScalar(0.88 + r() * 0.2))
  }
  const daisyAt = (x: number, z: number) => {
    const k = 0.95 + r() * 0.45
    q.setFromEuler(e.set(0.25 + r() * 0.3, (r() - 0.3) * 1.2, 0))
    daisies.matrices.push(new THREE.Matrix4().compose(new THREE.Vector3(x, springHeight(x, z) - 0.002, z), q, new THREE.Vector3(k, k, k)))
    daisies.colors.push(new THREE.Color(r() < 0.25 ? '#f5c3d0' : '#ffffff'))
  }
  // 窗下與門左側的花圃，顏色成段排列
  for (let i = 0; i < 13; i++) {
    const [x, z] = cabinToWorld(0.0 + i * 0.034, FRONT + 0.085 + (i % 2) * 0.03)
    tulip(x, z, TULIPS[Math.floor(i / 3) % TULIPS.length])
  }
  for (let i = 0; i < 4; i++) tulip(...cabinToWorld(-0.45 + i * 0.034, FRONT + 0.08 + (i % 2) * 0.03), TULIPS[(i >> 1) + 1])
  for (let i = 0; i < 9; i++) tulip(...cabinToWorld(CABIN.w / 2 + 0.13 + (i % 2) * 0.03, 0.3 - i * 0.07), TULIPS[(i >> 1) % TULIPS.length])
  // 小徑兩側：鬱金香與雛菊交錯
  for (let i = 0; i < 9; i++) {
    const z = DOOR.z + 0.22 + i * 0.075
    for (const s of [1, -1]) {
      const x = pathX(z) + s * (0.165 + r() * 0.02)
      if (!open(x, z, 0.02) || Math.hypot(x, z) > 1.26) continue
      if (i % 3 === 2) for (let k = 0; k < 3; k++) daisyAt(x + s * 0.02 * k, z + (r() - 0.5) * 0.04)
      else tulip(x, z, TULIPS[(i + (s > 0 ? 0 : 2)) % TULIPS.length])
    }
  }
  // 草地上一小叢一小叢的雛菊
  for (const [cx, cz, count] of [[-0.13, 0.98, 7], [0.3, 0.98, 6], [-0.72, 0.84, 5], [1.04, 0.52, 5], [0.95, -0.1, 6], [-1.02, -0.14, 5], [0.5, -0.5, 7], [-0.12, -0.72, 6], [0.06, 0.52, 4]]) {
    for (let i = 0; i < count; i++) {
      const x = cx + (r() - 0.5) * 0.15
      const z = cz + (r() - 0.5) * 0.12
      if (open(x, z, 0.01) && pathMask(x, z) < 0.05) daisyAt(x, z)
    }
  }
  return { tufts, petals, heads, stems, daisies }
}

/* ---------- 道具 ---------- */

/** 坐著的白兔，手拿三色丸子，面向 +Z */
function buildRabbit() {
  const fur = '#e2d8cd'
  const pink = '#e79aa6'
  const parts: Part[] = []
  const ball = (k: number, pos: V3, color: string, scale: V3 = [1, 1, 1], rot?: V3, seg = 18) =>
    parts.push({ geo: new THREE.SphereGeometry(k, seg, Math.round(seg * 0.7)), pos, scale, rot, color })
  ball(0.07, [0, 0.075, 0], fur, [0.95, 1.12, 1], undefined, 24)
  ball(0.05, [0, 0.1, 0.024], '#ece3d9', [0.95, 1.05, 0.95])
  ball(0.054, [0, 0.19, 0.02], fur, [1, 0.92, 0.95], undefined, 24)
  ball(0.022, [0, 0.05, -0.076], '#efe7dd')
  for (const s of [1, -1]) {
    ball(0.042, [s * 0.044, 0.045, 0.016], fur, [0.8, 1, 1.15])
    ball(0.022, [s * 0.038, 0.013, 0.066], fur, [0.85, 0.6, 1.6])
    ball(0.0195, [s * 0.015, 0.177, 0.058], '#ece3d9', [1, 0.85, 0.9])
    ball(0.0074, [s * 0.026, 0.201, 0.062], '#231a1c', [0.9, 1.15, 0.7], undefined, 12)
    ball(0.0024, [s * 0.026 - 0.002, 0.2045, 0.0672], '#fbf7f2', undefined, undefined, 8)
    ball(0.01, [s * 0.037, 0.184, 0.0545], '#ec9fae', [1, 0.6, 0.4], [0, s * 0.6, 0], 10)
    // 耳朵：外翻一點，內側粉紅
    parts.push({ geo: new THREE.CapsuleGeometry(0.0165, 0.08, 6, 14), pos: [s * 0.025, 0.282, 0.008], rot: [-0.08, 0, -s * 0.17], scale: [1, 1, 0.55], color: fur })
    parts.push({ geo: new THREE.CapsuleGeometry(0.0095, 0.066, 5, 10), pos: [s * 0.0255, 0.283, 0.0145], rot: [-0.08, 0, -s * 0.17], scale: [1, 1, 0.4], color: pink })
  }
  ball(0.0055, [0, 0.187, 0.076], '#d9748a', [1.2, 0.8, 0.8], undefined, 10)
  // 前掌與丸子串
  ball(0.0145, [-0.022, 0.1, 0.07], fur, [1, 0.9, 1.2])
  ball(0.0145, [0.04, 0.108, 0.068], fur, [1, 0.9, 1.2])
  const lean = -0.3
  const along = (d: number): V3 => [0.042 - Math.sin(lean) * d, 0.11 + Math.cos(lean) * d, 0.083]
  parts.push({ geo: new THREE.CylinderGeometry(0.0022, 0.0022, 0.13, 6), pos: along(0.035), rot: [0, 0, lean], color: '#c79a62' })
  ;['#7fa653', '#efe3cf', '#e58aa2'].forEach((c, i) => ball(0.0135, along(0.036 + i * 0.0235), c, undefined, undefined, 14))
  // 耳邊的一朵櫻花
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.3
    ball(0.0078, [-0.035 + Math.cos(a) * 0.0095, 0.231 + Math.sin(a) * 0.0095, 0.047], '#ee8fae', [1, 1, 0.45], undefined, 8)
  }
  ball(0.0048, [-0.035, 0.231, 0.05], '#e8b23c', undefined, undefined, 8)
  return parts
}

/** 紅色拱橋，沿 X 方向；y=0 為兩端地面 */
function buildBridge() {
  const { half, width, rise } = BRIDGE
  const parts: Part[] = []
  const red = '#b52f28'
  const arch = (x: number) => rise * (1 - (x / half) ** 2)
  const slope = (x: number) => Math.atan((-2 * rise * x) / (half * half))
  const planks = 17
  for (let i = 0; i < planks; i++) {
    const x = -half + ((i + 0.5) / planks) * half * 2
    parts.push({ geo: new THREE.BoxGeometry(((half * 2) / planks) * 0.93, 0.01, width), pos: [x, arch(x) + 0.008, 0], rot: [0, 0, slope(x)], color: i % 2 ? '#a8613f' : '#9a5637' })
  }
  const arc = (y: number, z: number, reach: number) =>
    Array.from({ length: 11 }, (_, i) => {
      const x = (-1 + i / 5) * half * reach
      return new THREE.Vector3(x, arch(x) + y, z)
    })
  for (const s of [1, -1]) {
    const z = (s * width) / 2
    // 橋身側樑、扶手與橫杆
    parts.push({ geo: new THREE.TubeGeometry(new THREE.CatmullRomCurve3(arc(0, z, 1)), 28, 0.0125, 7), color: red })
    parts.push({ geo: new THREE.TubeGeometry(new THREE.CatmullRomCurve3(arc(0.082, z, 0.91)), 28, 0.0075, 7), color: red })
    parts.push({ geo: new THREE.TubeGeometry(new THREE.CatmullRomCurve3(arc(0.046, z, 0.9)), 24, 0.0042, 6), color: '#c4473a' })
    for (let i = 0; i < 5; i++) {
      const x = (-0.88 + i * 0.44) * half
      const end = i % 4 === 0
      const h = end ? 0.108 : 0.088
      parts.push({ geo: new THREE.CylinderGeometry(end ? 0.0105 : 0.0065, end ? 0.0105 : 0.0065, h, 9), pos: [x, arch(x) + h / 2, z], color: red })
      if (end) {
        parts.push({ geo: new THREE.CylinderGeometry(0.0115, 0.0115, 0.008, 9), pos: [x, arch(x) + h, z], color: '#2c2220' })
        parts.push({ geo: new THREE.SphereGeometry(0.0105, 10, 8), pos: [x, arch(x) + h + 0.011, z], scale: [1, 1.2, 1], color: '#c99a45' })
      }
    }
  }
  return parts
}

/** 格紋野餐墊：逐格上色並服貼地面 */
function buildBlanket() {
  const nx = 14
  const nz = 9
  const c = Math.cos(BLANKET.yaw)
  const s = Math.sin(BLANKET.yaw)
  const pos: number[] = []
  const nor: number[] = []
  const col: number[] = []
  const shades = ['#eadfd2', '#e79aab', '#cf5673'].map((h) => new THREE.Color(h))
  const v = (i: number, j: number): V3 => {
    const x = (i / nx - 0.5) * BLANKET.w
    const z = (j / nz - 0.5) * BLANKET.d
    const wx = BLANKET.x + x * c + z * s
    const wz = BLANKET.z - x * s + z * c
    return [wx, springHeight(wx, wz) + 0.009, wz]
  }
  const quad = (a: V3, b: V3, d: V3, e: V3, n: V3, color: THREE.Color) => {
    for (const p of [a, b, d, a, d, e]) {
      pos.push(...p)
      nor.push(...n)
      col.push(color.r, color.g, color.b)
    }
  }
  const down = (p: V3): V3 => [p[0], p[1] - 0.012, p[2]]
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < nz; j++) quad(v(i, j), v(i, j + 1), v(i + 1, j + 1), v(i + 1, j), [0, 1, 0], shades[(i % 2) + (j % 2)])
  // 四邊往下收，看起來才有厚度
  for (let i = 0; i < nx; i++) {
    quad(v(i, nz), down(v(i, nz)), down(v(i + 1, nz)), v(i + 1, nz), [s, 0, c], shades[2])
    quad(v(i + 1, 0), down(v(i + 1, 0)), down(v(i, 0)), v(i, 0), [-s, 0, -c], shades[2])
  }
  for (let j = 0; j < nz; j++) {
    quad(v(nx, j + 1), down(v(nx, j + 1)), down(v(nx, j)), v(nx, j), [c, 0, -s], shades[2])
    quad(v(0, j), down(v(0, j)), down(v(0, j + 1)), v(0, j + 1), [-c, 0, s], shades[2])
  }
  return buffer(pos, nor, col)
}

/** 便當、丸子盤、茶壺與茶杯，座標以野餐墊中心為準 */
function buildPicnic(): { parts: Part[]; at: [number, number]; yaw: number }[] {
  const lacquer = '#2b1a1c'
  const bento: Part[] = [
    { geo: new THREE.BoxGeometry(0.12, 0.028, 0.08), pos: [0, 0.014, 0], color: lacquer },
    { geo: new THREE.BoxGeometry(0.11, 0.003, 0.07), pos: [0, 0.028, 0], color: '#a82e2c' },
    { geo: new THREE.BoxGeometry(0.004, 0.01, 0.07), pos: [0.004, 0.03, 0], color: lacquer },
    { geo: new THREE.BoxGeometry(0.052, 0.01, 0.004), pos: [0.03, 0.03, 0.004], color: lacquer },
  ]
  // 飯糰、玉子燒、花椰菜與番茄
  for (const [x, z] of [[-0.036, -0.018], [-0.036, 0.018], [-0.014, 0]]) {
    bento.push({ geo: new THREE.CylinderGeometry(0.0165, 0.0165, 0.014, 3), pos: [x, 0.041, z], rot: [Math.PI / 2, 0, 0], color: '#e9e1d5' })
    bento.push({ geo: new THREE.BoxGeometry(0.012, 0.012, 0.0155), pos: [x, 0.037, z], color: '#23302a' })
  }
  for (let i = 0; i < 3; i++) bento.push({ geo: new THREE.BoxGeometry(0.011, 0.012, 0.022), pos: [0.016 + i * 0.0135, 0.036, -0.016], rot: [0, 0, 0.1], color: '#e5b13d' })
  for (let i = 0; i < 4; i++) bento.push({ geo: new THREE.IcosahedronGeometry(0.0085, 1), pos: [0.014 + (i % 2) * 0.012, 0.036, 0.013 + (i >> 1) * 0.012], color: '#4f8436' })
  for (let i = 0; i < 2; i++) bento.push({ geo: new THREE.SphereGeometry(0.0082, 10, 8), pos: [0.043, 0.037, 0.012 + i * 0.015], color: '#cf3a2c' })

  const dango: Part[] = [
    { geo: new THREE.CylinderGeometry(0.052, 0.036, 0.009, 24), pos: [0, 0.0045, 0], color: '#5f86a0' },
    { geo: new THREE.CylinderGeometry(0.046, 0.046, 0.002, 24), pos: [0, 0.0095, 0], color: '#d9dcd6' },
  ]
  for (const [z, y] of [[-0.022, 0.0225], [0.006, 0.0225], [-0.008, 0.043]]) {
    dango.push({ geo: new THREE.CylinderGeometry(0.0018, 0.0018, 0.105, 5), pos: [0.012, y, z], rot: [0, 0, Math.PI / 2], color: '#c79a62' })
    ;['#e58aa2', '#efe3cf', '#7fa653'].forEach((c, i) => dango.push({ geo: new THREE.SphereGeometry(0.0132, 12, 9), pos: [-0.026 + i * 0.0245, y, z], color: c }))
  }

  const glaze = '#4f8a80'
  const tea: Part[] = [
    { geo: new THREE.SphereGeometry(0.034, 20, 14), pos: [0, 0.028, 0], scale: [1, 0.82, 1], color: glaze },
    { geo: new THREE.CylinderGeometry(0.018, 0.02, 0.006, 16), pos: [0, 0.055, 0], color: '#3f7068' },
    { geo: new THREE.SphereGeometry(0.0065, 10, 8), pos: [0, 0.062, 0], color: '#d8b06a' },
    { geo: new THREE.CylinderGeometry(0.0048, 0.0085, 0.034, 9), pos: [-0.039, 0.036, 0], rot: [0, 0, 0.85], color: glaze },
    { geo: new THREE.TorusGeometry(0.027, 0.0034, 7, 18, Math.PI), pos: [0, 0.05, 0], color: '#8a5a34' },
  ]
  const cup = (): Part[] => [
    { geo: new THREE.CylinderGeometry(0.0135, 0.01, 0.021, 14), pos: [0, 0.0105, 0], color: '#d9a9a0' },
    { geo: new THREE.CylinderGeometry(0.0112, 0.0112, 0.001, 14), pos: [0, 0.0213, 0], color: '#8fa14e' },
  ]
  return [
    { parts: bento, at: [-0.115, 0.045], yaw: 0.12 },
    { parts: dango, at: [0.008, 0.05], yaw: -0.2 },
    { parts: tea, at: [0.12, -0.04], yaw: 0.35 },
    { parts: cup(), at: [0.1, 0.055], yaw: 0 },
    { parts: cup(), at: [-0.02, -0.055], yaw: 0 },
  ]
}

/** 和紙燈籠的骨架與燈身；原點在提把頂端 */
function lantern(k: number, color: string) {
  const g = new THREE.SphereGeometry(1, 18, 16)
  const p = g.attributes.position as THREE.BufferAttribute
  for (let i = 0; i < p.count; i++) {
    // 一節一節的竹圈皺摺
    const f = k * (1 + 0.035 * Math.cos(Math.acos(p.getY(i)) * 16))
    p.setXYZ(i, p.getX(i) * f, p.getY(i) * k * 1.12, p.getZ(i) * f)
  }
  g.computeVertexNormals()
  const y = -k * 1.12 - 0.012
  const body: Part = { geo: g, pos: [0, y, 0], color }
  const frame: Part[] = [1, -1].map((s) => ({ geo: new THREE.CylinderGeometry(k * 0.42, k * 0.42, 0.008, 12), pos: [0, y + s * k * 1.09, 0], color: '#2c211e' }))
  frame.push({ geo: new THREE.CylinderGeometry(0.002, 0.0008, 0.028, 5), pos: [0, y - k * 1.09 - 0.016, 0], color: '#c2404f' })
  return { body, frame }
}

const LANTERN_SPOTS: [number, number, number, string][] = [
  [0.3, 0.24, 0.032, '#f0a3b2'], [0.52, 0.36, 0.036, '#f2d3a6'], [0.79, 0.27, 0.032, '#f0a3b2'], [0.86, -0.12, 0.03, '#f2d3a6'],
]

function buildProps() {
  const r = mulberry32(64)
  const parts: Part[] = []
  const paper: Part[] = []
  const add = (list: Part[], pos: V3, yaw = 0, scale = 1, pitch = 0) => placed.push(place(list, pos, yaw, scale, pitch))
  const placed: THREE.BufferGeometry[] = []

  add(buildRabbit(), [RABBIT.x, springHeight(RABBIT.x, RABBIT.z) - 0.002, RABBIT.z], 0.1, 1.06)
  add(buildBridge(), [BRIDGE.x, POND.level + 0.008, BRIDGE.z], BRIDGE.yaw)

  placed.push(buildBlanket())
  const bc = Math.cos(BLANKET.yaw)
  const bs = Math.sin(BLANKET.yaw)
  for (const { parts: list, at: [x, z], yaw } of buildPicnic()) {
    const wx = BLANKET.x + x * bc + z * bs
    const wz = BLANKET.z - x * bs + z * bc
    add(list, [wx, springHeight(wx, wz) + 0.0085, wz], BLANKET.yaw + yaw, 1, Math.atan(BLANKET.tilt))
  }

  // 踏腳石：沿小徑左右微微錯開
  for (let i = 0; i < 7; i++) {
    const z = DOOR.z + 0.15 + i * 0.1
    const x = pathX(z) + (i % 2 ? 0.02 : -0.02)
    const k = 0.05 + r() * 0.012
    parts.push({ geo: pebble(k * 1.15, 0.014, k * 0.85, i + 3, 2), pos: [x, springHeight(x, z) + 0.003, z], rot: [0, r() * 0.8 - 0.4, 0], color: `hsl(${28 + r() * 14}, 9%, ${55 + r() * 11}%)` })
  }
  // 池畔石：正面放矮石，水面才看得見；橋頭留空
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2 + (r() - 0.5) * 0.08
    const k = 1.06 / (1 + 0.09 * Math.sin(a * 3 + 0.7))
    const x = POND.x + Math.cos(a) * POND.rx * k
    const z = POND.z + Math.sin(a) * POND.rz * k
    const local = (x - BRIDGE.x) * Math.sin(BRIDGE.yaw) + (z - BRIDGE.z) * Math.cos(BRIDGE.yaw)
    if (Math.abs(local) < BRIDGE.width / 2 + 0.03) continue
    const front = Math.sin(a) > 0.2
    const s = 0.026 + r() * 0.014
    parts.push({ geo: pebble(s * 1.2, front ? 0.011 + r() * 0.005 : 0.02 + r() * 0.018, s, i + 30), pos: [x, POND.level + 0.007, z], rot: [0, -a + 1.57, 0], color: `hsl(${200 + r() * 40}, 6%, ${44 + r() * 18}%)` })
  }
  // 睡蓮與錦鯉
  for (const [x, z, k, bloom] of [[0.52, 0.83, 0.034, 1], [0.58, 0.87, 0.023, 0], [0.8, 0.8, 0.03, 0], [0.62, 0.565, 0.026, 0]]) {
    parts.push({ geo: new THREE.CylinderGeometry(k, k, 0.003, 18, 1, false, 0.3, 5.7), pos: [x, POND.level + 0.0025, z], color: '#4f8a45' })
    if (!bloom) continue
    for (let i = 0; i < 12; i++) {
      const a = (i / 6) * Math.PI * 2
      const inner = i > 5
      parts.push({ geo: new THREE.SphereGeometry(0.011, 7, 5), pos: [x + Math.cos(a) * (inner ? 0.005 : 0.012), POND.level + (inner ? 0.015 : 0.01), z + Math.sin(a) * (inner ? 0.005 : 0.012)], rot: [0, -a, inner ? 1.1 : 0.6], scale: [1, 0.35, 0.55], color: inner ? '#f0b4c4' : '#e283a0' })
    }
  }
  for (const [x, z, yaw, c] of [[0.69, 0.85, 0.5, '#e0662a'], [0.75, 0.875, 2.7, '#e8ddd0']] as [number, number, number, string][]) {
    const fish: Part[] = [
      { geo: new THREE.SphereGeometry(0.01, 12, 8), scale: [2.5, 0.4, 0.85], color: c },
      { geo: new THREE.SphereGeometry(0.006, 8, 6), pos: [0.008, 0.0024, 0], scale: [1.3, 0.4, 0.9], color: '#d5472a' },
      { geo: new THREE.ConeGeometry(0.009, 0.018, 5), pos: [-0.029, 0, 0], rot: [0, 0, -Math.PI / 2], scale: [1, 1, 0.3], color: c },
    ]
    add(fish, [x, POND.level + 0.001, z], yaw)
  }

  // 沿玻璃內緣的矮籬笆：左前與右後
  for (const [a0, a1] of [[2.12, 2.95], [-0.62, 0.12]]) {
    const n = Math.round((a1 - a0) / 0.036)
    for (let i = 0; i <= n; i++) {
      const a = a0 + ((a1 - a0) * i) / n
      const x = Math.cos(a) * 1.25
      const z = Math.sin(a) * 1.25
      const y = springHeight(x, z)
      const c = `hsl(${32 + r() * 6}, 26%, ${74 + r() * 6}%)`
      const h = 0.088 + r() * 0.006
      const yaw = -a + Math.PI / 2
      const tall = i % 6 === 0
      parts.push({ geo: new THREE.BoxGeometry(tall ? 0.022 : 0.018, h, tall ? 0.018 : 0.009), pos: [x, y + h / 2 - 0.008, z], rot: [0, yaw, 0], color: c })
      parts.push({ geo: new THREE.ConeGeometry(0.0127, 0.016, 4), pos: [x, y + h, z], rot: [0, yaw + Math.PI / 4, 0], scale: tall ? [1.2, 1, 1.2] : [1, 1, 0.6], color: c })
      if (i === n) continue
      const b = a + ((a1 - a0) / n) * 0.5
      const mx = Math.cos(b) * 1.241
      const mz = Math.sin(b) * 1.241
      for (const rail of [0.026, 0.06]) parts.push({ geo: new THREE.BoxGeometry(0.048, 0.01, 0.007), pos: [mx, springHeight(mx, mz) + rail, mz], rot: [0, -b + Math.PI / 2, 0], color: c })
    }
  }

  // 門前燈柱：木柱伸出橫臂，掛一盞燈籠
  const ly = springHeight(LAMP.x, LAMP.z)
  const oak = '#6e4a33'
  parts.push({ geo: new THREE.CylinderGeometry(0.0105, 0.013, 0.56, 9), pos: [LAMP.x - 0.05, ly + 0.27, LAMP.z], color: oak })
  parts.push({ geo: new THREE.BoxGeometry(0.12, 0.013, 0.015), pos: [LAMP.x - 0.012, ly + 0.525, LAMP.z], color: oak })
  parts.push({ geo: new THREE.BoxGeometry(0.06, 0.009, 0.011), pos: [LAMP.x - 0.03, ly + 0.5, LAMP.z], rot: [0, 0, 0.75], color: oak })
  parts.push({ geo: new THREE.ConeGeometry(0.02, 0.02, 9), pos: [LAMP.x - 0.05, ly + 0.558, LAMP.z], color: '#3b2b24' })
  parts.push({ geo: pebble(0.034, 0.018, 0.03, 90), pos: [LAMP.x - 0.05, ly + 0.004, LAMP.z], color: '#8d8a88' })
  const hang = (x: number, y: number, z: number, k: number, color: string) => {
    const l = lantern(k, color)
    for (const [list, out] of [[[l.body], paper], [l.frame, parts]] as const)
      for (const p of list) out.push({ ...p, pos: [x + p.pos![0], y + p.pos![1], z + p.pos![2]] })
  }
  hang(LAMP.x + 0.025, ly + 0.515, LAMP.z, 0.042, '#f2c793')

  // 櫻花樹上的燈籠，由樹冠裡垂下細繩
  const base = springHeight(TREE.x, TREE.z)
  LANTERN_SPOTS.forEach(([x, z, k, color], i) => {
    const y = base + [0.6, 0.55, 0.6, 0.57][i]
    parts.push({ geo: new THREE.CylinderGeometry(0.0013, 0.0013, 0.26, 4), pos: [x, y + 0.13, z], color: '#5a3c33' })
    hang(x, y, z, k, color)
  })

  placed.push(mergeParts(parts))
  const props = mergeGeometries(placed, false)!
  placed.forEach((g) => g.dispose())
  return { props, paper: mergeParts(paper) }
}

/** 水面：與岸線同形，中央較深、岸邊偏亮的青綠 */
function buildWater() {
  const pos: number[] = []
  const nor: number[] = []
  const col: number[] = []
  const deep = new THREE.Color('#1f6070')
  const shallow = new THREE.Color('#6fb3a8')
  const c = new THREE.Color()
  const segs = 48
  const rings = [0, 0.35, 0.7, 1.02]
  const put = (i: number, j: number) => {
    const a = (j / segs) * Math.PI * 2
    const k = rings[i] / (1 + 0.09 * Math.sin(a * 3 + 0.7))
    pos.push(POND.x + Math.cos(a) * POND.rx * k, POND.level, POND.z + Math.sin(a) * POND.rz * k)
    nor.push(0, 1, 0)
    c.copy(deep).lerp(shallow, smoothstep(0.2, 1.05, rings[i]))
    col.push(c.r, c.g, c.b)
  }
  for (let i = 0; i < rings.length - 1; i++)
    for (let j = 0; j < segs; j++) for (const [a, b] of [[0, 0], [1, 1], [1, 0], [0, 0], [0, 1], [1, 1]]) put(i + a, j + b)
  return buffer(pos, nor, col)
}

/** 掛在小屋上的窗台花箱與門上花環（小屋區域座標） */
function buildCabinDeco() {
  const r = mulberry32(23)
  const parts: Part[] = []
  const blooms = ['#e0607f', '#f0a0b4', '#eab94a', '#e9ddd2', '#c74a63']
  const flower = (pos: V3, k: number, color: string, tilt: V3) => {
    const g: Part[] = []
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2
      g.push({ geo: new THREE.SphereGeometry(k * 0.56, 6, 4), pos: [Math.cos(a) * k * 0.62, Math.sin(a) * k * 0.62, 0], scale: [1, 1, 0.45], color })
    }
    g.push({ geo: new THREE.SphereGeometry(k * 0.36, 6, 4), pos: [0, 0, k * 0.2], color: color === '#eab94a' ? '#b5652a' : '#e8b23c' })
    const m = mergeParts(g)
    extra.push(m.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...tilt)).setPosition(...pos)))
  }
  const extra: THREE.BufferGeometry[] = []
  // 正面與右側窗各一個花箱
  const boxes: [(a: number, y: number, out: number) => V3, number][] = [
    [(a, y, out) => [0.18 + a, y, FRONT + out], 0],
    [(a, y, out) => [CABIN.w / 2 + 0.045 + out, y, -a], Math.PI / 2],
  ]
  for (const [at, yaw] of boxes) {
    parts.push({ geo: new THREE.BoxGeometry(0.21, 0.04, 0.05), pos: at(0, 0.127, 0.038), rot: [0, yaw, 0], color: '#a8694a' })
    parts.push({ geo: new THREE.BoxGeometry(0.22, 0.008, 0.058), pos: at(0, 0.146, 0.038), rot: [0, yaw, 0], color: '#e2d6c6' })
    for (let i = 0; i < 26; i++) {
      const a = (i / 25 - 0.5) * 0.2
      parts.push({ geo: new THREE.ConeGeometry(0.0075, 0.034, 4), pos: at(a, 0.156 + r() * 0.012, 0.022 + r() * 0.04), rot: [(r() - 0.5) * 1.2, r() * 3, (r() - 0.5) * 1.2], color: r() > 0.5 ? '#5b8f3b' : '#46762f' })
      // 幾條垂到箱外的藤
      if (i % 4 === 1) parts.push({ geo: new THREE.ConeGeometry(0.006, 0.04, 4), pos: at(a, 0.132, 0.067), rot: [Math.PI, yaw, 0], color: '#5b8f3b' })
    }
    for (let i = 0; i < 11; i++) flower(at((i / 10 - 0.5) * 0.19, 0.166 + (i % 2) * 0.014 + r() * 0.006, 0.05 + (i % 2 ? -0.012 : 0.008)), 0.0125, blooms[i % blooms.length], [-0.35, yaw, 0])
  }
  // 門上花環
  const wx = -0.17
  const wy = 0.19
  const wz = FRONT + 0.034
  for (let i = 0; i < 44; i++) {
    const a = (i / 44) * Math.PI * 2
    parts.push({ geo: new THREE.ConeGeometry(0.0075, 0.03, 4), pos: [wx + Math.cos(a) * 0.04 + (r() - 0.5) * 0.01, wy + Math.sin(a) * 0.04 + (r() - 0.5) * 0.01, wz + r() * 0.006], rot: [(r() - 0.5) * 1.2, 0, a + (r() - 0.5) * 1.6], color: r() > 0.5 ? '#6b9c48' : '#4c7d38' })
  }
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + 0.2
    flower([wx + Math.cos(a) * 0.041, wy + Math.sin(a) * 0.041, wz + 0.012], i % 3 ? 0.0095 : 0.0125, blooms[i % 4], [0, 0, a])
  }
  extra.push(mergeParts(parts))
  const g = mergeGeometries(extra, false)!
  extra.forEach((e) => e.dispose())
  return g
}

/* ---------- 蝴蝶 ---------- */

/** 右翅，翅根在原點、向 +X 展開，頭朝 +Z */
function wingGeometry() {
  const pos: number[] = []
  const nor: number[] = []
  const col: number[] = []
  const lobe = (outline: [number, number][]) => {
    for (let i = 0; i < outline.length - 1; i++) {
      for (const [p, edge] of [[[0, 0], 0.55], [outline[i], 1], [outline[i + 1], 1]] as [[number, number], number][]) {
        pos.push(p[0], 0, p[1])
        nor.push(0, 1, 0)
        col.push(edge, edge, edge)
      }
    }
  }
  lobe([[0.02, 0.18], [0.45, 0.78], [0.85, 0.86], [1, 0.66], [0.86, 0.28], [0.55, 0.02], [0.03, -0.03]])
  lobe([[0.03, -0.01], [0.55, -0.02], [0.74, -0.24], [0.66, -0.58], [0.38, -0.7], [0.14, -0.45], [0.02, -0.15]])
  return buffer(pos, nor, col)
}

const BUTTERFLIES = [
  { x: -0.12, y: -0.19, z: 0.84, rx: 0.2, rz: 0.1, speed: 0.42, phase: 0, size: 0.037, color: '#f0a63a' },
  { x: 0.5, y: -0.2, z: 0.88, rx: 0.2, rz: 0.08, speed: -0.34, phase: 2.2, size: 0.032, color: '#7fa8e8' },
]

function Butterflies() {
  const wings = useRef<THREE.InstancedMesh>(null!)
  const bodies = useRef<THREE.InstancedMesh>(null!)
  const { wing, body, tmp, reduced } = useMemo(
    () => ({
      wing: wingGeometry(),
      body: mergeParts([
        { geo: new THREE.CapsuleGeometry(0.05, 0.6, 3, 7), rot: [Math.PI / 2, 0, 0], color: '#2e2320' },
        { geo: new THREE.CylinderGeometry(0.012, 0.012, 0.4, 4), pos: [0.08, 0.08, 0.5], rot: [1.2, 0, -0.35], color: '#2e2320' },
        { geo: new THREE.CylinderGeometry(0.012, 0.012, 0.4, 4), pos: [-0.08, 0.08, 0.5], rot: [1.2, 0, 0.35], color: '#2e2320' },
      ]),
      tmp: { m: new THREE.Matrix4(), flap: new THREE.Matrix4(), mirror: new THREE.Matrix4().makeScale(-1, 1, 1), q: new THREE.Quaternion(), e: new THREE.Euler(0, 0, 0, 'YXZ'), p: new THREE.Vector3(), s: new THREE.Vector3() },
      reduced: matchMedia('(prefers-reduced-motion: reduce)'),
    }),
    [],
  )
  useLayoutEffect(() => {
    BUTTERFLIES.forEach((b, i) => {
      const c = new THREE.Color(b.color)
      wings.current.setColorAt(i * 2, c)
      wings.current.setColorAt(i * 2 + 1, c)
    })
  }, [])
  useFrame(({ clock }) => {
    // 減少動態效果時停在原處
    const t = reduced.matches ? 1.3 : clock.elapsedTime
    const { m, flap, mirror, q, e, p, s } = tmp
    for (let i = 0; i < BUTTERFLIES.length; i++) {
      const b = BUTTERFLIES[i]
      const a = t * b.speed + b.phase
      p.set(b.x + Math.sin(a) * b.rx, b.y + Math.sin(a * 3.1) * 0.035 + Math.sin(t * 5 + i) * 0.004, b.z + Math.sin(a * 2) * b.rz)
      // 朝向飛行方向
      const vx = Math.cos(a) * b.rx * b.speed
      const vz = Math.cos(a * 2) * 2 * b.rz * b.speed
      q.setFromEuler(e.set(-0.45, Math.atan2(vx, vz), 0))
      m.compose(p, q, s.setScalar(b.size))
      bodies.current.setMatrixAt(i, m)
      // 拍幾下、滑翔一會兒
      const beat = 0.55 + 0.75 * Math.sin(t * 13 + i * 2) * (0.55 + 0.45 * Math.sin(t * 0.9 + i * 3))
      flap.makeRotationZ(beat).premultiply(m)
      wings.current.setMatrixAt(i * 2, flap)
      flap.makeRotationZ(beat).premultiply(mirror).premultiply(m)
      wings.current.setMatrixAt(i * 2 + 1, flap)
    }
    wings.current.instanceMatrix.needsUpdate = true
    bodies.current.instanceMatrix.needsUpdate = true
  })
  const n = BUTTERFLIES.length
  return (
    <>
      <instancedMesh ref={wings} args={[wing, needleMaterial, n * 2]} frustumCulled={false} />
      <instancedMesh ref={bodies} args={[body, paintedMaterial, n]} frustumCulled={false} />
    </>
  )
}

/* ---------- 場景 ---------- */

/** 逐一指定顏色的 instance */
function Tinted({ data, geometry, material, cast = true }: { data: Batch; geometry: THREE.BufferGeometry; material: THREE.Material; cast?: boolean }) {
  const ref = useRef<THREE.InstancedMesh>(null!)
  useLayoutEffect(() => {
    data.matrices.forEach((m, i) => {
      ref.current.setMatrixAt(i, m)
      ref.current.setColorAt(i, data.colors[i])
    })
    ref.current.instanceMatrix.needsUpdate = true
    ref.current.instanceColor!.needsUpdate = true
    ref.current.computeBoundingSphere()
  }, [data])
  return <instancedMesh key={data.matrices.length} ref={ref} args={[geometry, material, data.matrices.length]} castShadow={cast} receiveShadow />
}

const LOOK: CabinLook = {
  logs: [26, 42, 40], door: '#4f7f6a', shutters: '#d98a9e', roof: ['#8a5148', '#9a5f54', '#7b463f'],
  bulbs: { palette: ['#ffc7d6', '#fff0d8'], intensity: 2.2 }, glow: 0.55, smoke: true,
}

const DRIFT: DriftKind = {
  shape: 'petal', share: 0.42, size: [0.013, 0.011], fall: [0.06, 3], warm: 0.25, ground: petalRest,
  palette: [[0.86, 0.5, 0.6], [0.88, 0.62, 0.69], [0.8, 0.38, 0.5], [0.88, 0.74, 0.77]],
}

/** 掉在地上的單片花瓣 */
const petalGeometry = () =>
  buffer(
    [0, 0, -0.5, -0.42, 0.12, 0.15, 0, 0.06, 0.5, 0, 0, -0.5, 0, 0.06, 0.5, 0.42, 0.12, 0.15],
    Array.from({ length: 6 }, () => [0, 1, 0]).flat(),
    [0.85, 0.6, 0.68, 1, 1, 1, 1, 1, 1, 0.85, 0.6, 0.68, 1, 1, 1, 1, 1, 1],
  )

function Garden({ branches, needles }: Pick<Settings, 'branches' | 'needles'>) {
  const foliage = useMemo(() => buildFoliage(branches), [branches])
  const flowers = useMemo(() => buildFlowers(branches), [branches])
  const sprigs = useMemo(() => ({ blossom: cluster('blossom', needles > 9 ? 3 : 2), leaf: cluster('leaf', needles > 9 ? 10 : 8) }), [needles])
  const small = useMemo(() => ({ tuft: tuftGeometry(), petal: petalGeometry(), head: tulipHead(), stem: tulipStem(), daisy: daisy() }), [])
  const { props, paper } = useMemo(buildProps, [])
  // 切換畫質時 mesh 沿用、只換 geometry，R3F 不會釋放舊的那份
  useEffect(() => () => foliage.wood.dispose(), [foliage])
  const water = useMemo(buildWater, [])
  return (
    <>
      <mesh geometry={foliage.wood} material={paintedMaterial} castShadow receiveShadow />
      <Tinted data={foliage.blossoms} geometry={sprigs.blossom} material={needleMaterial} />
      <Tinted data={foliage.leaves} geometry={sprigs.leaf} material={needleMaterial} />
      <Tinted data={flowers.tufts} geometry={small.tuft} material={needleMaterial} cast={false} />
      <Tinted data={flowers.petals} geometry={small.petal} material={needleMaterial} cast={false} />
      <Tinted data={flowers.stems} geometry={small.stem} material={paintedMaterial} />
      <Tinted data={flowers.heads} geometry={small.head} material={needleMaterial} />
      <Tinted data={flowers.daisies} geometry={small.daisy} material={needleMaterial} />
      <mesh geometry={props} material={paintedMaterial} castShadow receiveShadow />
      <mesh geometry={paper} castShadow receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.9} emissive="#ff9a52" emissiveIntensity={0.35} />
      </mesh>
      <mesh geometry={water} receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.12} />
      </mesh>
    </>
  )
}

/** 春：櫻花樹下的野餐、小池紅橋與白兔 */
export function Spring({ settings }: { settings: Settings }) {
  const deco = useMemo(buildCabinDeco, [])
  return (
    <>
      <Ground height={springHeight} material={paintedMaterial} paint={paint} />
      <Cabin bufferScale={settings.bufferScale} look={LOOK}>
        <mesh geometry={deco} material={paintedMaterial} castShadow receiveShadow />
      </Cabin>
      <Garden branches={settings.branches} needles={settings.needles} />
      <Butterflies />
      <Drift count={settings.flakes} bufferScale={settings.bufferScale} kind={DRIFT} />
    </>
  )
}
