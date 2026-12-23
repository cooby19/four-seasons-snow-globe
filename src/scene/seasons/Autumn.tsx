import { useFrame } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { frond, mergeParts, type Part } from '../../lib/geometry'
import { CABIN, GROUND_Y, LAMP, TREE, groundHeight, pathMask, pathX, toCabin } from '../../lib/layout'
import type { Settings } from '../../lib/quality'
import { mulberry32, noise2, smoothstep } from '../../lib/random'
import { Cabin, FRONT, THETA, type CabinLook } from '../Cabin'
import { Drift, type DriftKind } from '../Drift'
import { Ground } from '../Ground'
import { needleMaterial, paintedMaterial } from '../materials'

const LOOK: CabinLook = {
  logs: [22, 48, 31], door: '#a8541f', shutters: '#6b7a3a', roof: ['#5a3a2c', '#6b4633', '#4c3026'],
  bulbs: { palette: ['#ffb44d', '#ff8a3c', '#ffc66e'], intensity: 5 }, glow: 0.95, smoke: true,
}

const DRIFT: DriftKind = {
  shape: 'leaf', share: 0.2, size: [0.017, 0.016], fall: [0.09, 3], warm: 0.6,
  palette: [[0.62, 0.09, 0.03], [0.75, 0.24, 0.03], [0.78, 0.42, 0.06], [0.5, 0.05, 0.03]],
}

const FIRE = { x: 0.14, z: 0.76 }
const PILE = { x: -0.7, z: 0.8, r: 0.115, h: 0.075 }
/** 從預設鏡頭看，尾巴剛好不擋住門邊南瓜燈的臉 */
const SQUIRREL = { x: -0.03, z: 0.96 }
const BALE = { x: 0.885, z: 0.605 }
const CRATE = { x: -0.07, z: 0.43 }
const BENCH = { x: 0.24, z: 0.52 }
const SCARECROW = { x: -1.05, z: 0.3 }
/** 玻璃內壁的安全半徑，所有東西都要待在裡面 */
const SAFE = 1.42

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
const UP = V(0, 1, 0)

// ───────── 地面 ─────────

const EARTH = ['#5c5a26', '#8a7430', '#a3622a', '#7d6040', '#3a2a1e'].map((c) => new THREE.Color(c))

/** 樹下落葉的濃密程度 0..1 */
const litter = (x: number, z: number) => Math.exp(-(Math.pow(x - TREE.x, 2) + Math.pow(z - TREE.z, 2)) / 0.3)

const paint = (x: number, z: number, _y: number, out: THREE.Color) => {
  const n = noise2(x * 3.2 + 4, z * 3.2 + 8)
  const fine = noise2(x * 17, z * 17)
  out.copy(EARTH[0]).lerp(EARTH[1], smoothstep(0.25, 0.8, n * 0.7 + fine * 0.35))
  out.lerp(EARTH[2], litter(x, z) * (0.3 + fine * 0.4))
  out.lerp(EARTH[3], pathMask(x, z) * (0.7 + fine * 0.3))
  // 營火周圍燻黑、牆腳較暗
  out.lerp(EARTH[4], 0.85 * (1 - smoothstep(0.06, 0.17, Math.hypot(x - FIRE.x, z - FIRE.z) + fine * 0.03)))
  const c = toCabin(x, z)
  const wall = Math.max(Math.abs(c.x) - CABIN.w / 2, Math.abs(c.z) - CABIN.d / 2)
  out.lerp(EARTH[4], 0.45 * (1 - smoothstep(0, 0.12, wall)))
  out.multiplyScalar(0.8 + fine * 0.4)
}

// ───────── 共用的建模工具 ─────────

/** 依區域座標微調顏色，讓單一零件也有深淺層次 */
function tone(geo: THREE.BufferGeometry, color: string, shade: (x: number, y: number, z: number, c: THREE.Color) => void) {
  const g = mergeParts([{ geo, color }])
  const p = g.attributes.position
  const col = g.attributes.color as THREE.BufferAttribute
  const c = new THREE.Color()
  for (let i = 0; i < p.count; i++) {
    c.fromBufferAttribute(col, i)
    shade(p.getX(i), p.getY(i), p.getZ(i), c)
    col.setXYZ(i, c.r, c.g, c.b)
  }
  return g
}

const place = (g: THREE.BufferGeometry, x: number, y: number, z: number, ry = 0, s = 1) =>
  g.applyMatrix4(new THREE.Matrix4().compose(V(x, y, z), new THREE.Quaternion().setFromAxisAngle(UP, ry), V(s, s, s)))

function join(list: THREE.BufferGeometry[]) {
  const g = mergeGeometries(list, false)!
  list.forEach((l) => l.dispose())
  return g
}

/** 沿曲線、半徑可變的枝幹。bark > 0 時表面帶縱向樹皮稜線 */
function limb(points: THREE.Vector3[], radius: (t: number) => number, seg = 6, rad = 6, bark = 0) {
  const curve = new THREE.CatmullRomCurve3(points)
  const g = new THREE.TubeGeometry(curve, seg, 1, rad)
  const p = g.attributes.position as THREE.BufferAttribute
  const v = new THREE.Vector3()
  const c = new THREE.Vector3()
  for (let i = 0; i <= seg; i++) {
    curve.getPointAt(i / seg, c)
    for (let j = 0; j <= rad; j++) {
      const k = i * (rad + 1) + j
      const ridge = 1 + bark * Math.sin(((j % rad) / rad) * Math.PI * 10 + i * 0.35)
      v.fromBufferAttribute(p, k).sub(c).multiplyScalar(radius(i / seg) * ridge).add(c)
      p.setXYZ(k, v.x, v.y, v.z)
    }
  }
  if (bark) g.computeVertexNormals()
  return g
}

/** 以中心點展開的薄葉片，邊緣微微翹起 */
function blade(outline: [number, number][], cy: number, curl: number) {
  const pos: number[] = []
  const col: number[] = []
  const n = outline.length
  const push = ([x, y]: [number, number], k: number) => {
    pos.push(x, y, curl * (x * x + (y - cy) * (y - cy)))
    col.push(k, k, k)
  }
  for (let i = 0; i < n; i++) {
    push([0, cy], 0.72)
    push(outline[i], 1)
    push(outline[(i + 1) % n], 1)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 2 ? 1 : 0)), 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2))
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  return g
}

/** 五裂的楓葉，葉尖朝 +Y，大小約 1 */
const mapleLeaf = () =>
  blade([[0, -0.34], [0.58, -0.36], [0.3, 0.02], [0.9, 0.42], [0.27, 0.36], [0, 1], [-0.27, 0.36], [-0.9, 0.42], [-0.3, 0.02], [-0.58, -0.36]], 0.1, 0.22)

/** 銀杏的扇形葉 */
const fanLeaf = () => blade([[0, -0.6], [0.8, 0.3], [0.42, 0.66], [0, 0.42], [-0.42, 0.66], [-0.8, 0.3]], 0.1, 0.2)

type Foliage = { matrices: THREE.Matrix4[]; colors: THREE.Color[] }
const foliage = (): Foliage => ({ matrices: [], colors: [] })

const leafTime = { value: 0 }
/** 葉片：沿用作者設定的法線，加上少許透光感與微風顫動（陰影是靜態的，所以幅度很小） */
const leafMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, side: THREE.DoubleSide })
leafMaterial.onBeforeCompile = (s) => {
  s.uniforms.uLeafTime = leafTime
  s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uLeafTime;').replace(
    '#include <begin_vertex>',
    `#include <begin_vertex>
    #ifdef USE_INSTANCING
      transformed.z += sin(uLeafTime * 1.9 + dot(instanceMatrix[3].xyz, vec3(9., 5., 7.)) + instanceMatrix[3].y * 60.) * .22 * transformed.y;
    #endif`,
  )
  s.fragmentShader = s.fragmentShader
    .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(vNormal);')
    .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * .13;')
}

// ───────── 樹 ─────────

type TreeSpec = {
  x: number; z: number
  trunk: number // 樹幹高度
  radius: number // 樹幹粗細
  bark: string
  /** 樹冠橢球：離地中心高度、水平與垂直半徑 */
  cy: number; rx: number; ry: number
  limbs: number; clusters: number; clusterR: number
  leaves: number; leaf: number
  /** 由暗到亮的葉色 */
  ramp: string[]
  seed: number
}

const MAPLE: Omit<TreeSpec, 'leaves' | 'leaf'> = {
  x: TREE.x, z: TREE.z, trunk: 0.32, radius: 0.052, bark: '#735544', cy: 0.86, rx: 0.4, ry: 0.4,
  limbs: 5, clusters: 43, clusterR: 0.118, ramp: ['#86131a', '#b8231a', '#d6481a', '#e27a1f', '#e8a92f'], seed: 9,
}
/** 後排小樹：金黃的銀杏與白樺、鐵鏽色的小楓樹 */
const GINKGO: Omit<TreeSpec, 'leaves' | 'leaf'> = {
  x: 0.86, z: -0.72, trunk: 0.26, radius: 0.026, bark: '#6d5a48', cy: 0.6, rx: 0.19, ry: 0.27,
  limbs: 3, clusters: 17, clusterR: 0.09, ramp: ['#b57a14', '#d39b1c', '#e8bb35'], seed: 31,
}
const BIRCH: Omit<TreeSpec, 'leaves' | 'leaf'> = {
  x: -0.46, z: -1.0, trunk: 0.42, radius: 0.021, bark: '#cfc6b4', cy: 0.76, rx: 0.15, ry: 0.32,
  limbs: 3, clusters: 16, clusterR: 0.08, ramp: ['#a8741a', '#cf8f22', '#e0b040'], seed: 32,
}
const RUST: Omit<TreeSpec, 'leaves' | 'leaf'> = {
  x: -0.95, z: -0.72, trunk: 0.2, radius: 0.022, bark: '#4f382b', cy: 0.46, rx: 0.14, ry: 0.19,
  limbs: 3, clusters: 14, clusterR: 0.078, ramp: ['#7a2a14', '#a5401a', '#c4632a'], seed: 33,
}

/** 是否會插進小屋的牆或屋頂 */
function hitsCabin(p: THREE.Vector3, pad = 0.035) {
  const c = toCabin(p.x, p.z)
  if (Math.abs(c.x) > 0.53 + pad || Math.abs(c.z) > 0.52 + pad) return false
  return p.y < GROUND_Y + CABIN.h + CABIN.rise + 0.09 + pad - (Math.abs(c.x) * CABIN.rise) / (CABIN.w / 2)
}

function buildTree(s: TreeSpec, out: Foliage) {
  const r = mulberry32(s.seed)
  const wood: THREE.BufferGeometry[] = []
  const y0 = groundHeight(s.x, s.z)
  const center = V(s.x, GROUND_Y + s.cy, s.z)
  const k = s.radius
  const fork = V(s.x - k * 0.5, y0 + s.trunk, s.z + k * 0.3)
  const barkTone = (x: number, y: number, z: number, c: THREE.Color) => c.multiplyScalar(0.72 + 0.56 * noise2((x + z) * 90, y * 22))
  const bark = (g: THREE.BufferGeometry) => wood.push(tone(g, s.bark, barkTone))

  bark(limb(
    [V(s.x, y0 - 0.03, s.z), V(s.x + k * 0.4, y0 + s.trunk * 0.35, s.z - k * 0.2), V(s.x + k * 0.1, y0 + s.trunk * 0.72, s.z), fork],
    (t) => k * (1 - 0.22 * t + 0.75 * Math.exp(-t * 8)), 12, 15, 0.055,
  ))
  // 露出地面的板根
  for (let i = 0; i < 6; i++) {
    const a = i * 1.047 + r() * 0.5
    const reach = k * (2.2 + r() * 0.9)
    const ex = s.x + Math.cos(a) * reach
    const ez = s.z + Math.sin(a) * reach
    const mx = s.x + Math.cos(a) * reach * 0.5
    const mz = s.z + Math.sin(a) * reach * 0.5
    bark(limb([V(s.x, y0 + k * 1.3, s.z), V(mx, groundHeight(mx, mz) + k * 0.35, mz), V(ex, groundHeight(ex, ez) - k * 0.3, ez)], (t) => k * (0.6 - t * 0.42), 5, 6))
  }

  // 主枝從分岔處往外撐開，中央再留一根主幹
  const mains: { curve: THREE.CatmullRomCurve3; r: (t: number) => number }[] = []
  for (let i = 0; i <= s.limbs; i++) {
    const leader = i === s.limbs
    const a = (i / s.limbs) * Math.PI * 2 + 0.5 + r() * 0.5
    const spread = leader ? 0.12 : 0.62 + r() * 0.12
    const end = V(center.x + Math.cos(a) * s.rx * spread, center.y + s.ry * (leader ? 0.72 : r() * 0.45), center.z + Math.sin(a) * s.rx * spread)
    const mid = fork.clone().lerp(end, 0.45)
    mid.x += Math.cos(a) * s.rx * (leader ? 0.05 : 0.14)
    mid.z += Math.sin(a) * s.rx * (leader ? 0.05 : 0.14)
    const pts = [fork.clone().setY(fork.y - k * 1.3), fork.clone().lerp(mid, 0.25), mid, end]
    // 起點收細藏進樹幹裡，分岔處才不會露出管口
    const rad = (t: number) => k * (0.66 - 0.5 * t - 0.36 * Math.exp(-t * 14))
    bark(limb(pts, rad, 9, 8, 0.03))
    mains.push({ curve: new THREE.CatmullRomCurve3(pts), r: rad })
  }

  const ramp = s.ramp.map((c) => new THREE.Color(c))
  const per = Math.round(s.leaves / s.clusters)
  const probe = new THREE.Vector3()
  const off = new THREE.Vector3()
  const nz = new THREE.Vector3()
  const ny = new THREE.Vector3()
  const nx = new THREE.Vector3()
  for (let i = 0; i < s.clusters; i++) {
    // 葉團以費氏螺旋鋪滿橢球外層，少數留在內部；底部留空讓枝幹露出來
    const inner = i % 6 === 5
    const u = 1 - (1.72 * (i + 0.5)) / s.clusters
    const ring = Math.sqrt(1 - u * u)
    const a = i * 2.39996 + r() * 0.3
    const rho = inner ? 0.45 : 0.82 + r() * 0.3
    const c = V(center.x + Math.cos(a) * ring * s.rx * rho, center.y + u * s.ry * rho, center.z + Math.sin(a) * ring * s.rx * rho)
    if (hitsCabin(c, 0.06)) continue

    // 小枝接到最近的主枝
    let best = Infinity
    let from = mains[0]
    let ft = 0
    for (const m of mains)
      for (let t = 0.35; t <= 1; t += 0.13) {
        m.curve.getPoint(t, probe)
        const d = probe.distanceTo(c) + (probe.y > c.y ? 0.08 : 0)
        if (d < best) [best, from, ft] = [d, m, t]
      }
    const start = from.curve.getPoint(ft)
    const bend = start.clone().lerp(c, 0.5)
    bend.y += best * 0.12
    const r0 = Math.min(from.r(ft) * 0.7, k * 0.3)
    bark(limb([start, bend, c], (t) => r0 * (1 - t) + 0.0022, 5, 5))

    const mood = (r() - 0.5) * 0.5
    for (let j = 0; j < per; j++) {
      const th = r() * Math.PI * 2
      const cz = r() * 2 - 1
      const cr = Math.sqrt(1 - cz * cz)
      off.set(Math.cos(th) * cr, cz * 0.8, Math.sin(th) * cr).multiplyScalar(s.clusterR * Math.pow(r(), 0.42))
      const p = c.clone().add(off)
      const size = s.leaf * (0.75 + r() * 0.5)
      if (p.length() + size > SAFE || hitsCabin(p)) continue
      // 葉面朝外、葉尖下垂
      nz.set((p.x - center.x) / s.rx, (p.y - center.y) / s.ry + 0.35, (p.z - center.z) / s.rx).multiplyScalar(0.7)
        .addScaledVector(off, 0.6 / s.clusterR)
      nz.x += (r() - 0.5) * 1.1
      nz.y += (r() - 0.5) * 1.1
      nz.z += (r() - 0.5) * 1.1
      nz.normalize()
      ny.set((r() - 0.5) * 1.3, -0.8, (r() - 0.5) * 1.3).addScaledVector(nz, 0.01)
      ny.addScaledVector(nz, -ny.dot(nz)).normalize()
      nx.crossVectors(ny, nz)
      out.matrices.push(new THREE.Matrix4().makeBasis(nx, ny, nz).scale(probe.set(size, size, size)).setPosition(p))

      // 向陽面與樹頂轉金，背光與低處偏深紅；內層壓暗模擬遮蔽
      const dx = (p.x - center.x) / s.rx
      const dy = (p.y - center.y) / s.ry
      const dz = (p.z - center.z) / s.rx
      const v = THREE.MathUtils.clamp(0.46 + dy * 0.27 - dx * 0.17 + dz * 0.1 + mood + (r() - 0.5) * 0.34, 0, 0.999) * (ramp.length - 1)
      const deep = smoothstep(0.35, 1.05, Math.hypot(dx, dy, dz))
      out.colors.push(ramp[Math.floor(v)].clone().lerp(ramp[Math.floor(v) + 1], v % 1).multiplyScalar(0.55 + 0.45 * deep))
    }
  }
  return wood
}

/** 白樺樹幹上的深色橫紋 */
function birchMarks() {
  const r = mulberry32(8)
  const parts: Part[] = []
  const y0 = groundHeight(BIRCH.x, BIRCH.z)
  for (let i = 0; i < 11; i++) {
    const a = r() * 6.28
    parts.push({
      geo: new THREE.BoxGeometry(0.018 + r() * 0.01, 0.004 + r() * 0.004, 0.006),
      pos: [BIRCH.x + Math.sin(a) * 0.0185, y0 + 0.06 + i * 0.03, BIRCH.z + Math.cos(a) * 0.0185], rot: [0, a, 0], color: '#2e2822',
    })
  }
  return mergeParts(parts)
}

const PINES = [[0.16, -1.0, 1.08], [1.17, -0.27, 0.46], [-1.19, -0.16, 0.42]] as const

/** 常綠的松樹，襯托暖色 */
function buildPines(branches: number, out: Foliage, parts: Part[]) {
  PINES.forEach(([x, z, h], k) => {
    const r = mulberry32(60 + k)
    const y0 = groundHeight(x, z) - 0.02
    const n = Math.round(branches * (k ? 0.18 : 0.36))
    const q = new THREE.Quaternion()
    const e = new THREE.Euler()
    for (let i = 0; i < n; i++) {
      const t = 1 - Math.sqrt(1 - (i + 0.5) / n)
      const len = Math.max(0.045, h * 0.29 * Math.pow(1 - t, 0.86) * (0.9 + 0.12 * Math.sin(t * 34)) * (0.82 + r() * 0.3))
      q.setFromEuler(e.set(0.36 - t * 0.85 + (r() - 0.5) * 0.22, i * 2.39996 + r() * 0.35, 0, 'YXZ'))
      // 靠玻璃那側的枝條太長就略過
      if (V(0, 0, len * 1.12).applyQuaternion(q).add(V(x, y0 + h * (0.12 + t * 0.84), z)).length() > 1.39) continue
      const thick = Math.max(0.09, len * 0.72)
      out.matrices.push(new THREE.Matrix4().compose(V(x, y0 + h * (0.12 + t * 0.84), z), q, V(thick, thick, len)))
      out.colors.push(new THREE.Color().setHSL(0.24 + r() * 0.07, 0.25, 0.62 + r() * 0.22))
    }
    parts.push({ geo: new THREE.ConeGeometry(h * 0.14, h * 0.82, 12), pos: [x, y0 + h * 0.52, z], color: '#10200f' })
    parts.push({ geo: new THREE.CylinderGeometry(h * 0.02, h * 0.028, h * 0.2, 8), pos: [x, y0 + h * 0.07, z], color: '#4a3324' })
  })
}

/** 共用的針葉枝帶有積雪色，這裡重新上成秋天的墨綠 */
function greenFrond(steps: number) {
  const g = frond(steps)
  const c = g.attributes.color as THREE.BufferAttribute
  const base = new THREE.Color('#1c3a1e')
  const tip = new THREE.Color('#6f8a3c')
  for (let i = 0; i < c.count; i++) {
    const t = i % 3 === 2 ? tip : base
    c.setXYZ(i, t.r, t.g, t.b)
  }
  return g
}

// ───────── 南瓜 ─────────

/** 南瓜表面半徑：縱向瓜稜加上頂部凹陷。a 為方位角，e 為仰角 */
function gourd(a: number, e: number, ribs: number) {
  const groove = Math.pow(1 - Math.abs(Math.cos((a * ribs) / 2)), 2.2)
  const waist = Math.cos(e)
  return (1 - 0.15 * groove * Math.min(1, waist * 1.6)) * (1 - 0.3 * Math.pow(Math.max(0, Math.sin(Math.abs(e))), 7))
}
const SQUASH = 0.8

function gourdPoint(a: number, e: number, ribs: number, k = 1) {
  const g = gourd(a, e, ribs) * k
  return V(Math.sin(a) * Math.cos(e) * g, Math.sin(e) * g * SQUASH, Math.cos(a) * Math.cos(e) * g)
}

/** 半徑 1 的南瓜，原點在底部 */
function pumpkin(color: string, ribs: number, seed: number, detail = 1) {
  const geo = new THREE.SphereGeometry(1, ribs * 6 * detail, 18)
  const p = geo.attributes.position as THREE.BufferAttribute
  for (let i = 0; i < p.count; i++) {
    const e = Math.asin(THREE.MathUtils.clamp(p.getY(i), -1, 1))
    const v = gourdPoint(Math.atan2(p.getX(i), p.getZ(i)), e, ribs)
    p.setXYZ(i, v.x, v.y, v.z)
  }
  geo.computeVertexNormals()
  geo.translate(0, 0.55, 0)
  const body = tone(geo, color, (x, y, z, c) => {
    const a = Math.atan2(x, z)
    const groove = Math.pow(1 - Math.abs(Math.cos((a * ribs) / 2)), 1.6)
    c.multiplyScalar((1.08 - 0.5 * groove) * (0.78 + 0.22 * smoothstep(-0.1, 0.8, y)) * (0.92 + 0.16 * noise2(a * 5 + seed, y * 6)))
  })
  const lean = seed % 2 ? 1 : -1
  const stem = limb(
    [V(0, 1.02, 0), V(0.02 * lean, 1.24, 0.02), V(0.13 * lean, 1.42, 0.06), V(0.27 * lean, 1.43, 0.1)],
    (t) => 0.15 - 0.075 * t + 0.1 * Math.exp(-t * 7), 7, 7, 0.1,
  )
  const curl: THREE.Vector3[] = []
  for (let i = 0; i <= 16; i++) {
    const t = i / 16
    curl.push(V(-lean * (0.08 + t * 0.62) + Math.cos(t * 15) * 0.09 * t, 1.12 + Math.sin(t * 3) * 0.14, 0.12 + Math.sin(t * 15) * 0.09 * t))
  }
  return join([body, mergeParts([{ geo: stem, color: '#68713a' }, { geo: limb(curl, () => 0.017, 30, 4), color: '#7f8a3e' }])])
}

/** 刻出來的臉：把多邊形細分後貼到南瓜表面 */
function carve(tris: [number, number][][], ribs: number, lift: number) {
  const pos: number[] = []
  const split = (a: [number, number], b: [number, number], c: [number, number], n: number) => {
    if (!n) {
      for (const [x, y] of [a, b, c]) {
        const v = gourdPoint(x, y, ribs, lift)
        pos.push(v.x, v.y + 0.55, v.z)
      }
      return
    }
    const m = (p: [number, number], q: [number, number]): [number, number] => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]
    const [ab, bc, ca] = [m(a, b), m(b, c), m(c, a)]
    split(a, ab, ca, n - 1)
    split(ab, b, bc, n - 1)
    split(ca, bc, c, n - 1)
    split(ab, bc, ca, n - 1)
  }
  for (const [a, b, c] of tris) {
    // 統一成逆時針，單面材質才看得到
    const flip = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) < 0
    split(a, flip ? c : b, flip ? b : c, 3)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2))
  g.computeVertexNormals()
  return g
}

/** 傑克南瓜燈的眼睛、鼻子與鋸齒嘴 */
function jackFace(grow: number) {
  const tris: [number, number][][] = []
  const g = grow
  for (const s of [1, -1]) tris.push([[s * (0.16 - g), 0.1 - g], [s * (0.6 + g * 1.4), 0.13 - g], [s * (0.36 + g * 0.2), 0.5 + g * 1.5]])
  tris.push([[-0.09 - g, -0.06 - g * 0.7], [0.09 + g, -0.06 - g * 0.7], [0, 0.1 + g]])
  const n = 8
  const lip = (i: number) => {
    const x = -0.68 + (1.36 * i) / n
    const smile = 0.36 * x * x
    const open = 0.15 * Math.sqrt(Math.max(0, 1 - Math.pow(x / 0.7, 2))) + 0.012 + g
    const tooth = g ? 0 : i % 2 ? 0.055 : 0
    return { x: x * (1 + g), hi: -0.26 + smile + open - tooth * (i % 4 === 1 ? 1 : 0), lo: -0.26 + smile - open + tooth * (i % 4 === 3 ? 1.2 : 0) }
  }
  for (let i = 0; i < n; i++) {
    const a = lip(i)
    const b = lip(i + 1)
    tris.push([[a.x, a.lo], [b.x, b.lo], [b.x, b.hi]], [[a.x, a.lo], [b.x, b.hi], [a.x, a.hi]])
  }
  return tris
}

const fromCabin = (x: number, z: number) => ({
  x: CABIN.x + x * Math.cos(CABIN.rot) + z * Math.sin(CABIN.rot),
  z: CABIN.z - x * Math.sin(CABIN.rot) + z * Math.cos(CABIN.rot),
})
const JACK = { ...fromCabin(0.0, 0.57), r: 0.072, rot: 0.32 }

/** [x, z, 半徑, 顏色, 瓜稜數] */
const PUMPKINS: [number, number, number, string, number][] = [
  [0.54, 0.79, 0.1, '#d0601a', 11],
  [0.715, 0.845, 0.066, '#c24a14', 9],
  [0.625, 0.935, 0.047, '#e08a2a', 9],
  [0.4, 0.875, 0.04, '#b9b27a', 8],
  [fromCabin(-0.36, 0.56).x, fromCabin(-0.36, 0.56).z, 0.045, '#d9762a', 9],
]

function buildPumpkins() {
  const list = PUMPKINS.map(([x, z, r, color, ribs], i) => place(pumpkin(color, ribs, i), x, groundHeight(x, z) + r * 0.08, z, i * 1.9 + 0.4, r))
  list.push(place(pumpkin('#d56a1e', 9, 7), BALE.x + 0.01, groundHeight(BALE.x, BALE.z) + 0.15 + 0.012, BALE.z, 0.7, 0.05))
  const jy = groundHeight(JACK.x, JACK.z) + JACK.r * 0.08
  list.push(place(pumpkin('#d9641a', 10, 2, 1.5), JACK.x, jy, JACK.z, JACK.rot, JACK.r))
  list.push(place(mergeParts([{ geo: carve(jackFace(0.05), 10, 1.018), color: '#4a1c08' }]), JACK.x, jy, JACK.z, JACK.rot, JACK.r))
  return list
}

// ───────── 道具 ─────────

/** 抱著橡實的松鼠，身高約 1 個單位，面向 +Z */
function buildSquirrel() {
  const fur = '#a65f2c'
  const cream = '#dcbf93'
  const parts: Part[] = []
  const ball = (pos: Part['pos'], scale: Part['scale'], color: string, rot?: Part['rot'], seg = 18) =>
    parts.push({ geo: new THREE.SphereGeometry(1, seg, Math.round(seg * 0.7)), pos, scale, color, rot })
  ball([0, 0.3, -0.03], [0.235, 0.29, 0.25], fur)
  ball([0, 0.47, 0.03], [0.175, 0.23, 0.175], fur, [0.12, 0, 0])
  ball([0, 0.38, 0.085], [0.15, 0.25, 0.155], cream, [0.1, 0, 0])
  ball([0, 0.74, 0.08], [0.165, 0.155, 0.165], fur)
  ball([0, 0.7, 0.2], [0.09, 0.075, 0.085], cream)
  ball([0, 0.725, 0.285], [0.022, 0.018, 0.016], '#2a1712', undefined, 8)
  for (const s of [1, -1]) {
    ball([s * 0.2, 0.19, 0.03], [0.115, 0.17, 0.19], fur, [0.25, s * 0.2, 0])
    ball([s * 0.15, 0.035, 0.18], [0.06, 0.04, 0.13], '#7c3814', [0, s * 0.2, 0], 12)
    ball([s * 0.085, 0.66, 0.17], [0.065, 0.055, 0.06], cream, undefined, 12)
    ball([s * 0.108, 0.775, 0.2], [0.032, 0.04, 0.028], '#120c0a', undefined, 12)
    ball([s * 0.103, 0.79, 0.224], [0.01, 0.01, 0.008], '#ffffff', undefined, 6)
    parts.push({ geo: new THREE.ConeGeometry(0.055, 0.17, 10), pos: [s * 0.1, 0.91, 0.04], rot: [-0.1, 0, -s * 0.22], scale: [1, 1, 0.6], color: fur })
    parts.push({ geo: new THREE.ConeGeometry(0.03, 0.1, 8), pos: [s * 0.1, 0.895, 0.066], rot: [-0.1, 0, -s * 0.22], scale: [1, 1, 0.5], color: '#d89a70' })
    // 前肢環抱橡實
    parts.push({ geo: limb([V(s * 0.16, 0.54, 0.08), V(s * 0.19, 0.44, 0.2), V(s * 0.075, 0.45, 0.29)], (t) => 0.052 - 0.018 * t, 6, 8), color: '#8c4118' })
    ball([s * 0.07, 0.45, 0.295], [0.034, 0.03, 0.034], '#7c3814', undefined, 10)
  }
  // 橡實
  ball([0, 0.45, 0.3], [0.07, 0.095, 0.07], '#c98a3a', undefined, 14)
  ball([0, 0.505, 0.3], [0.082, 0.052, 0.082], '#5e3d22', undefined, 14)
  parts.push({ geo: new THREE.CylinderGeometry(0.01, 0.013, 0.05, 6), pos: [0, 0.565, 0.3], color: '#5e3d22' })
  const body = mergeParts(parts)
  // 蓬鬆的捲尾巴偏向一側，從正面也看得見
  const tail = limb(
    [V(0, 0.12, -0.2), V(-0.12, 0.2, -0.38), V(-0.26, 0.5, -0.36), V(-0.27, 0.82, -0.25), V(-0.33, 1.02, -0.27), V(-0.46, 0.99, -0.3), V(-0.47, 0.88, -0.3)],
    (t) => 0.03 + 0.165 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.06 + t * 0.94)), 0.6), 30, 16, 0.05,
  )
  return join([body, tone(tail, '#b56a30', (x, y, z, c) => c.multiplyScalar(0.72 + 0.65 * noise2((x - z) * 26, y * 9)))])
}

/** 稻草人：格紋襯衫、草帽與露出的稻草，原點在木樁底部 */
function buildScarecrow() {
  const r = mulberry32(19)
  const parts: Part[] = []
  const add = (geo: THREE.BufferGeometry, pos: Part['pos'], color: string, rot?: Part['rot'], scale?: Part['scale']) => parts.push({ geo, pos, color, rot, scale })
  add(new THREE.CylinderGeometry(0.008, 0.01, 0.34, 8), [0, 0.14, 0], '#5a3c26')
  add(new THREE.CylinderGeometry(0.007, 0.007, 0.27, 6), [0, 0.262, 0], '#5a3c26', [0, 0, Math.PI / 2])
  add(new THREE.CylinderGeometry(0.033, 0.045, 0.125, 14), [0, 0.217, 0], '#8c2f22', undefined, [1, 1, 0.75])
  add(new THREE.CylinderGeometry(0.046, 0.05, 0.05, 14), [0, 0.142, 0], '#3f4f66', undefined, [1, 1, 0.75])
  add(new THREE.CylinderGeometry(0.047, 0.047, 0.009, 14), [0, 0.165, 0], '#4a2f1b', undefined, [1, 1, 0.78])
  // 襯衫格紋與補丁
  for (const y of [0.185, 0.215, 0.245]) {
    const k = 0.0455 - ((y - 0.155) / 0.125) * 0.012
    add(new THREE.CylinderGeometry(k, k, 0.006, 14), [0, y, 0], '#d59a4a', undefined, [1, 1, 0.77])
  }
  add(new THREE.BoxGeometry(0.02, 0.02, 0.004), [0.018, 0.148, 0.036], '#c9a24e', [0, 0.3, 0.2])
  for (const s of [1, -1]) {
    add(new THREE.CylinderGeometry(0.0165, 0.021, 0.105, 10), [s * 0.074, 0.258, 0], '#8c2f22', [0, 0, s * (Math.PI / 2 + 0.1)])
    add(new THREE.CylinderGeometry(0.0205, 0.0205, 0.006, 10), [s * 0.1, 0.2606, 0], '#d59a4a', [0, 0, s * (Math.PI / 2 + 0.1)])
    for (let i = 0; i < 9; i++)
      add(new THREE.ConeGeometry(0.0028, 0.042, 4), [s * 0.137, 0.263 + (r() - 0.5) * 0.02, (r() - 0.5) * 0.02], '#d6ac52', [(r() - 0.5) * 0.9, 0, -s * (Math.PI / 2 + (r() - 0.5) * 0.9)])
  }
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * 6.283
    add(new THREE.ConeGeometry(0.0035, 0.05, 4), [Math.cos(a) * 0.041, 0.104, Math.sin(a) * 0.031], i % 2 ? '#d6ac52' : '#bb8f3c', [Math.PI + Math.sin(a) * -0.25, 0, Math.cos(a) * -0.25])
  }
  add(new THREE.SphereGeometry(0.04, 18, 14), [0, 0.325, 0], '#c7a272', undefined, [0.95, 1.05, 0.92])
  add(new THREE.TorusGeometry(0.027, 0.009, 8, 18), [0, 0.284, 0], '#c98a2e', [Math.PI / 2, 0, 0])
  for (const s of [1, -1]) add(new THREE.SphereGeometry(0.0055, 8, 6), [s * 0.014, 0.332, 0.035], '#1d1512')
  add(new THREE.ConeGeometry(0.0055, 0.018, 6), [0, 0.32, 0.042], '#d0601a', [Math.PI / 2, 0, 0])
  for (let i = -2; i <= 2; i++) add(new THREE.BoxGeometry(0.0055, 0.0022, 0.003), [i * 0.0062, 0.305 + i * i * 0.0012, 0.0345 - Math.abs(i) * 0.0012], '#1d1512')
  const hat = '#c79a48'
  add(new THREE.CylinderGeometry(0.066, 0.074, 0.006, 22), [0, 0.352, -0.002], hat, [0.08, 0, 0.09])
  add(new THREE.CylinderGeometry(0.02, 0.041, 0.052, 16), [-0.002, 0.379, -0.004], hat, [0.02, 0, 0.09])
  add(new THREE.CylinderGeometry(0.0385, 0.0425, 0.011, 16), [0, 0.361, -0.003], '#7a2a1c', [0.05, 0, 0.09])
  return mergeParts(parts)
}

/** 乾草捆：帶草紋與兩條麻繩 */
function buildBale() {
  const r = mulberry32(23)
  const g = new THREE.BoxGeometry(0.26, 0.15, 0.145, 26, 14, 14)
  const p = g.attributes.position as THREE.BufferAttribute
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)]
    const n = 1 + (noise2(x * 14 + z * 11 + 9, y * 70) - 0.5) * 0.06
    // 捆繩處內縮、邊角磨圓
    const tie = 1 - 0.05 * Math.exp(-Math.pow((Math.abs(x) - 0.062) / 0.012, 2))
    const round = 1 - 0.05 * Math.pow((Math.abs(y) / 0.075) * (Math.abs(z) / 0.0725), 4)
    p.setXYZ(i, x * (1 - 0.03 * Math.pow(Math.abs(y) / 0.075, 4)), y * n * tie * round, z * n * tie * round)
  }
  g.computeVertexNormals()
  const parts: Part[] = []
  for (const s of [1, -1]) parts.push({ geo: new THREE.BoxGeometry(0.006, 0.147, 0.142), pos: [s * 0.062, 0, 0], color: '#6e4a2a' })
  for (let i = 0; i < 50; i++) {
    const side = i % 3
    const x = (r() - 0.5) * 0.25
    const a = (r() - 0.5) * 0.13
    parts.push({
      geo: new THREE.BoxGeometry(0.03 + r() * 0.03, 0.0022, 0.0022),
      pos: side === 0 ? [x, 0.075, a] : [x, a, side === 1 ? 0.073 : -0.073],
      rot: [0, (r() - 0.5) * 0.9, (r() - 0.5) * 0.9], color: r() > 0.5 ? '#e0bd66' : '#a97f33',
    })
  }
  return join([
    tone(g, '#c49a45', (x, y, z, c) => c.multiplyScalar(0.62 + 0.75 * noise2(x * 14 + z * 9, y * 90 + z * 62))),
    mergeParts(parts),
  ]).translate(0, 0.072, 0)
}

/** 裝滿蘋果的木箱，原點在底部 */
function buildCrate() {
  const r = mulberry32(29)
  const parts: Part[] = []
  const w = 0.15
  const d = 0.11
  const wood = () => `hsl(${28 + r() * 7}, 42%, ${40 + r() * 10}%)`
  const box = (s: [number, number, number], pos: Part['pos']) => parts.push({ geo: new THREE.BoxGeometry(...s), pos, color: wood() })
  box([w, 0.008, d], [0, 0.006, 0])
  for (const y of [0.022, 0.049, 0.076])
    for (const s of [1, -1]) {
      box([w, 0.021, 0.007], [0, y, (s * d) / 2])
      box([0.007, 0.021, d], [(s * w) / 2, y, 0])
    }
  for (const s of [1, -1]) for (const t of [1, -1]) box([0.013, 0.09, 0.013], [s * (w / 2 - 0.008), 0.045, t * (d / 2 - 0.008)])
  parts.push({ geo: new THREE.BoxGeometry(w - 0.01, 0.05, d - 0.01), pos: [0, 0.035, 0], color: '#2a1810' })
  const apple = (x: number, y: number, z: number, i: number) => {
    parts.push({ geo: new THREE.SphereGeometry(0.0185, 14, 10), pos: [x, y, z], scale: [1, 0.9, 1], color: i % 5 === 3 ? '#9aa53a' : i % 2 ? '#a81c1a' : '#c0301e' })
    parts.push({ geo: new THREE.CylinderGeometry(0.0014, 0.0018, 0.014, 4), pos: [x, y + 0.02, z], rot: [0.3, 0, (r() - 0.5) * 0.9], color: '#3d2818' })
  }
  let k = 0
  for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) apple(-0.053 + i * 0.0355, 0.072 + r() * 0.008, -0.034 + j * 0.034, k++)
  for (let i = 0; i < 5; i++) apple(-0.037 + i * 0.019, 0.101, i % 2 ? 0.018 : -0.016, k++)
  apple(0.1, 0.0165, 0.052, 0)
  return mergeParts(parts)
}

function buildCampfire(parts: Part[]) {
  const r = mulberry32(37)
  const y0 = groundHeight(FIRE.x, FIRE.z)
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * Math.PI * 2 + r() * 0.15
    const x = FIRE.x + Math.cos(a) * 0.1
    const z = FIRE.z + Math.sin(a) * 0.1
    const k = 0.021 + r() * 0.007
    parts.push({ geo: new THREE.IcosahedronGeometry(k, 1), pos: [x, groundHeight(x, z) + k * 0.45, z], rot: [r() * 3, r() * 3, 0], scale: [1.1, 0.8, 1], color: `hsl(${22 + r() * 16}, 9%, ${34 + r() * 16}%)` })
  }
  // 交疊的木柴在頂端靠攏
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.3
    const foot = V(FIRE.x + Math.cos(a) * 0.066, y0 + 0.012, FIRE.z + Math.sin(a) * 0.066)
    const top = V(FIRE.x - Math.cos(a) * 0.016, y0 + 0.088 + r() * 0.014, FIRE.z - Math.sin(a) * 0.016)
    parts.push({ geo: new THREE.CylinderGeometry(0.0085, 0.0115, foot.distanceTo(top), 8), ...between(foot, top), color: i % 2 ? '#3f291b' : '#5a3a24' })
  }
}

/** 讓 Y 軸向的零件跨在兩點之間 */
function between(a: THREE.Vector3, b: THREE.Vector3): Required<Pick<Part, 'pos' | 'rot'>> {
  const e = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, b.clone().sub(a).normalize()))
  const m = a.clone().add(b).multiplyScalar(0.5)
  return { pos: [m.x, m.y, m.z], rot: [e.x, e.y, e.z] }
}

/** 圓木長椅，朝向營火 */
function buildBench() {
  const parts: Part[] = []
  const log = (geo: THREE.BufferGeometry, pos: Part['pos'], rot: Part['rot'], color: string) => parts.push({ geo, pos, rot, color })
  log(new THREE.CylinderGeometry(0.031, 0.033, 0.28, 14, 1, true), [0, 0.066, 0], [0, 0, Math.PI / 2], '#5f4029')
  for (const s of [1, -1]) {
    // 斷面年輪
    log(new THREE.CylinderGeometry(0.0315, 0.0315, 0.003, 14), [s * 0.14, 0.066, 0], [0, 0, Math.PI / 2], '#c79b62')
    log(new THREE.CylinderGeometry(0.019, 0.019, 0.004, 12), [s * 0.1402, 0.066, 0], [0, 0, Math.PI / 2], '#a67944')
    log(new THREE.CylinderGeometry(0.0095, 0.0095, 0.005, 10), [s * 0.1404, 0.066, 0], [0, 0, Math.PI / 2], '#c79b62')
    log(new THREE.CylinderGeometry(0.02, 0.02, 0.085, 10), [s * 0.085, 0.017, 0], [Math.PI / 2, 0, 0], '#4a3120')
  }
  log(new THREE.BoxGeometry(0.262, 0.008, 0.044), [0, 0.096, 0], [0, 0, 0], '#b98c55')
  return mergeParts(parts)
}

/** 小屋後牆的柴堆 */
function buildWoodpile() {
  const r = mulberry32(41)
  const parts: Part[] = []
  for (let row = 0; row < 4; row++)
    for (let i = 0; i < 7 - row; i++) {
      const x = (i - (6 - row) / 2) * 0.047
      const y = 0.02 + row * 0.04
      const pos = (z: number): Part['pos'] => [x, y, z]
      parts.push({ geo: new THREE.CylinderGeometry(0.0225, 0.0225, 0.13, 9), pos: pos((r() - 0.5) * 0.012), rot: [Math.PI / 2, 0, 0], color: `hsl(24, 36%, ${22 + r() * 8}%)` })
      parts.push({ geo: new THREE.CylinderGeometry(0.0185, 0.0185, 0.146, 9), pos: pos(0), rot: [Math.PI / 2, 0, 0], color: `hsl(33, 46%, ${52 + r() * 10}%)` })
    }
  return mergeParts(parts)
}

/** [x, z, 高度, 是否為紅菇] */
const MUSHROOMS: [number, number, number, boolean][] = [
  [0.345, 0.985, 0.076, true], [0.395, 1.01, 0.05, true], [0.295, 1.02, 0.038, true],
  [0.44, 0.2, 0.05, false], [0.4, 0.17, 0.035, false], [0.475, 0.235, 0.032, false],
  [-0.96, 0.02, 0.06, true], [-1.0, 0.07, 0.04, true],
  [0.5, -0.8, 0.07, true], [0.56, -0.84, 0.05, true], [0.44, -0.86, 0.04, false],
]

function buildMushrooms(parts: Part[]) {
  const r = mulberry32(47)
  for (const [x, z, h, red] of MUSHROOMS) {
    const y = groundHeight(x, z) - 0.004
    const cap = h * (red ? 0.52 : 0.6)
    parts.push({ geo: new THREE.CylinderGeometry(h * 0.1, h * 0.15, h * 0.8, 10), pos: [x, y + h * 0.4, z], color: '#dccdae' })
    if (red) parts.push({ geo: new THREE.ConeGeometry(h * 0.2, h * 0.1, 12, 1, true), pos: [x, y + h * 0.52, z], color: '#e6dabd' })
    parts.push({ geo: new THREE.SphereGeometry(cap, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2), pos: [x, y + h * 0.66, z], scale: [1, 0.78, 1], color: red ? '#b51e17' : '#83502a' })
    parts.push({ geo: new THREE.CircleGeometry(cap, 20), pos: [x, y + h * 0.661, z], rot: [Math.PI / 2, 0, 0], color: '#cdb98f' })
    if (!red) continue
    for (let i = 0; i < 11; i++) {
      const a = i * 2.4
      const e = 0.25 + (i / 11) * 1.2
      parts.push({
        geo: new THREE.SphereGeometry(cap * (0.07 + r() * 0.06), 7, 5),
        pos: [x + Math.cos(a) * Math.cos(e) * cap, y + h * 0.66 + Math.sin(e) * cap * 0.78, z + Math.sin(a) * Math.cos(e) * cap], color: '#efe6d2',
      })
    }
  }
}

function buildFence(parts: Part[]) {
  const r = mulberry32(42)
  // 正前方留空，才不會擋住南瓜與葉堆
  for (const [a0, a1] of [[-0.04, 0.72], [2.26, 3.04]]) {
    const n = Math.round((a1 - a0) / 0.095)
    let prev: THREE.Vector3 | null = null
    for (let i = 0; i <= n; i++) {
      const a = a0 + ((a1 - a0) * i) / n
      const x = Math.cos(a) * 1.22
      const z = Math.sin(a) * 1.22
      if (pathMask(x, z) > 0.1) {
        prev = null
        continue
      }
      const cur = V(x, groundHeight(x, z), z)
      const color = `hsl(${24 + r() * 8}, 32%, ${31 + r() * 10}%)`
      const lean = (r() - 0.5) * 0.12
      parts.push({ geo: new THREE.BoxGeometry(0.02, 0.15, 0.02), pos: [x, cur.y + 0.06, z], rot: [lean, -a, 0], color })
      parts.push({ geo: new THREE.ConeGeometry(0.0145, 0.016, 4), pos: [x, cur.y + 0.142, z], rot: [lean, -a + Math.PI / 4, 0], color })
      if (prev) {
        const mid = prev.clone().add(cur).multiplyScalar(0.5)
        const yaw = -Math.atan2(cur.z - prev.z, cur.x - prev.x)
        const pitch = Math.atan2(cur.y - prev.y, Math.hypot(cur.x - prev.x, cur.z - prev.z))
        for (const h of [0.05, 0.1])
          parts.push({ geo: new THREE.BoxGeometry(prev.distanceTo(cur) + 0.01, 0.013, 0.009), pos: [mid.x, mid.y + h, mid.z], rot: [0, yaw, pitch], color })
      }
      prev = cur
    }
  }
}

function buildLamp(parts: Part[]) {
  const y = groundHeight(LAMP.x, LAMP.z)
  const iron = '#1f1d1f'
  const add = (geo: THREE.BufferGeometry, h: number) => parts.push({ geo, pos: [LAMP.x, y + h, LAMP.z], color: iron })
  add(new THREE.CylinderGeometry(0.009, 0.013, LAMP.height, 10), LAMP.height / 2)
  add(new THREE.CylinderGeometry(0.02, 0.03, 0.05, 12), 0.025)
  add(new THREE.CylinderGeometry(0.03, 0.02, 0.012, 6), LAMP.height)
  add(new THREE.ConeGeometry(0.05, 0.035, 6), LAMP.height + 0.1)
  add(new THREE.SphereGeometry(0.007, 8, 6), LAMP.height + 0.12)
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2
    parts.push({ geo: new THREE.BoxGeometry(0.004, 0.08, 0.004), pos: [LAMP.x + Math.cos(a) * 0.031, y + LAMP.height + 0.045, LAMP.z + Math.sin(a) * 0.031], color: iron })
  }
}

/** 竹耙斜靠在路燈上，耙齒落在葉堆旁 */
function buildRake(parts: Part[]) {
  const foot = V(-0.765, groundHeight(-0.765, 0.715) + 0.03, 0.715)
  const post = V(LAMP.x + 0.012, groundHeight(LAMP.x, LAMP.z) + 0.3, LAMP.z + 0.012)
  const top = foot.clone().lerp(post, 1.12)
  parts.push({ geo: new THREE.CylinderGeometry(0.0048, 0.0055, foot.distanceTo(top), 8), ...between(foot, top), color: '#b58a4e' })
  const out = V(0.105, 0, 0.095).normalize()
  const side = V(-out.z, 0, out.x)
  for (let i = -4; i <= 4; i++) {
    const tip = foot.clone().addScaledVector(out, 0.052).addScaledVector(side, i * 0.0115)
    tip.y = groundHeight(tip.x, tip.z) + 0.006
    const bend = foot.clone().lerp(tip, 0.6)
    bend.y += 0.01
    parts.push({ geo: limb([foot, bend, tip], () => 0.0018, 4, 4), color: '#94682f' })
  }
  const bar = foot.clone().addScaledVector(out, 0.03)
  parts.push({ geo: new THREE.CylinderGeometry(0.0026, 0.0026, 0.062, 5), ...between(bar.clone().addScaledVector(side, -0.031).setY(foot.y - 0.002), bar.clone().addScaledVector(side, 0.031).setY(foot.y - 0.002)), color: '#6e4a26' })
}

/** 門前小徑的踏腳石 */
function buildSteps(parts: Part[]) {
  const r = mulberry32(53)
  for (let i = 0; i < 5; i++) {
    const z = 0.49 + i * 0.128
    const x = pathX(z) + (i % 2 ? 0.022 : -0.022)
    parts.push({
      geo: new THREE.CylinderGeometry(0.047 + r() * 0.008, 0.056, 0.02, 9), pos: [x, groundHeight(x, z) + 0.002, z],
      rot: [0, r() * 6, 0], scale: [1.12, 1, 0.84], color: `hsl(${28 + r() * 12}, 9%, ${43 + r() * 12}%)`,
    })
  }
}

function buildStatics() {
  const parts: Part[] = []
  buildCampfire(parts)
  buildMushrooms(parts)
  buildFence(parts)
  buildLamp(parts)
  buildRake(parts)
  buildSteps(parts)
  // 落葉堆的底，表面另外鋪上葉片
  const mound = new THREE.SphereGeometry(1, 24, 10, 0, Math.PI * 2, 0, Math.PI / 2)
  parts.push({ geo: mound, pos: [PILE.x, groundHeight(PILE.x, PILE.z) - 0.008, PILE.z], scale: [PILE.r, PILE.h, PILE.r], color: '#8a4218' })
  const wood = fromCabin(0.08, -CABIN.d / 2 - 0.135)
  const on = (p: { x: number; z: number }, dy = 0) => groundHeight(p.x, p.z) + dy
  return [
    mergeParts(parts),
    ...buildPumpkins(),
    place(buildSquirrel(), SQUIRREL.x, on(SQUIRREL, -0.001), SQUIRREL.z, 0.2, 0.178),
    place(buildScarecrow(), SCARECROW.x, on(SCARECROW), SCARECROW.z, 0.55, 1.05),
    place(buildBale(), BALE.x, on(BALE, -0.004), BALE.z, Math.PI / 2 - Math.atan2(BALE.z, BALE.x)),
    place(buildCrate(), CRATE.x, on(CRATE, -0.004), CRATE.z, 0.3),
    place(buildBench(), BENCH.x, on(BENCH), BENCH.z, -0.38),
    place(buildWoodpile(), wood.x, on(wood, 0.002), wood.z, CABIN.rot),
  ]
}

/** 所有自發光的小東西合成一個 mesh：路燈、南瓜燈的臉、營火餘燼 */
function buildGlow() {
  const jy = groundHeight(JACK.x, JACK.z) + JACK.r * 0.08
  const jack = place(mergeParts([{ geo: carve(jackFace(0), 10, 1.032), color: new THREE.Color(3.6, 1.7, 0.38) }]), JACK.x, jy, JACK.z, JACK.rot, JACK.r)
  const r = mulberry32(71)
  const fy = groundHeight(FIRE.x, FIRE.z)
  const parts: Part[] = [
    { geo: new THREE.SphereGeometry(0.021, 14, 10), pos: [LAMP.x, groundHeight(LAMP.x, LAMP.z) + LAMP.height + 0.046, LAMP.z], color: new THREE.Color(7, 4.2, 1.7) },
  ]
  for (let i = 0; i < 16; i++) {
    const a = i * 2.4
    const d = 0.05 * Math.sqrt(i / 16)
    parts.push({
      geo: new THREE.IcosahedronGeometry(0.008 + r() * 0.005, 0), pos: [FIRE.x + Math.cos(a) * d, fy + 0.008, FIRE.z + Math.sin(a) * d], rot: [r() * 3, r() * 3, 0],
      color: new THREE.Color(1.2 + r() * 2.6, 0.2 + r() * 0.45, 0.04),
    })
  }
  return join([jack, mergeParts(parts)])
}

/** 掛在小屋上的裝飾：門上的楓葉花圈、窗下的菊花花箱（小屋區域座標） */
function buildDecor() {
  const r = mulberry32(77)
  const parts: Part[] = []
  const reds = ['#b5261a', '#d4531c', '#e08e2a', '#93201c', '#c9701f']
  for (let i = 0; i < 44; i++) {
    const a = (i / 44) * Math.PI * 2
    const k = 0.042 + (i % 2 ? 0.007 : -0.005)
    const s = 0.0165 + r() * 0.005
    parts.push({
      geo: mapleLeaf(), pos: [-0.17 + Math.cos(a) * k, 0.2 + Math.sin(a) * k, FRONT + 0.031 + r() * 0.012],
      rot: [(r() - 0.5) * 0.7, (r() - 0.5) * 0.7, a - Math.PI / 2 + (r() - 0.5) * 1.5], scale: [s, s, s], color: reds[Math.floor(r() * reds.length)],
    })
  }
  parts.push({ geo: new THREE.TorusGeometry(0.042, 0.0075, 6, 24), pos: [-0.17, 0.2, FRONT + 0.03], color: '#5b3a22' })
  for (let i = 0; i < 8; i++) {
    const a = i * 0.785 + 0.2
    parts.push({ geo: new THREE.SphereGeometry(0.0055, 8, 6), pos: [-0.17 + Math.cos(a) * 0.041, 0.2 + Math.sin(a) * 0.041, FRONT + 0.047], color: '#8c1a18' })
  }
  parts.push({ geo: new THREE.BoxGeometry(0.21, 0.042, 0.074), pos: [0.18, 0.118, FRONT + 0.039], color: '#6a4227' })
  parts.push({ geo: new THREE.BoxGeometry(0.22, 0.008, 0.08), pos: [0.18, 0.139, FRONT + 0.04], color: '#80522f' })
  const mums = ['#d9921f', '#b8401c', '#8f2430', '#e0b34a']
  for (let i = 0; i < 17; i++) {
    const x = 0.09 + (i / 16) * 0.18
    const y = 0.153 + r() * 0.014
    const z = FRONT + 0.05 + (i % 2 ? 0.014 : -0.008)
    parts.push({ geo: new THREE.IcosahedronGeometry(0.0125, 1), pos: [x, y - 0.007, z], color: '#4d5c28' })
    const c = mums[Math.floor(r() * mums.length)]
    parts.push({ geo: new THREE.IcosahedronGeometry(0.0105, 1), pos: [x, y + 0.003, z + 0.004], scale: [1, 0.75, 1], color: c })
    parts.push({ geo: new THREE.SphereGeometry(0.004, 6, 5), pos: [x, y + 0.009, z + 0.009], color: '#6b3a14' })
  }
  return mergeParts(parts)
}

// ───────── 落葉與草叢 ─────────

/** 已被道具佔據的圓形區域 [x, z, 半徑] */
const TAKEN: [number, number, number][] = [
  [FIRE.x, FIRE.z, 0.13], [SQUIRREL.x, SQUIRREL.z, 0.075],
  // 松鼠前方留空，草才不會擋住腳
  [SQUIRREL.x + 0.03, SQUIRREL.z + 0.15, 0.1], [JACK.x, JACK.z, JACK.r], [CRATE.x, CRATE.z, 0.09],
  [TREE.x, TREE.z, 0.075], [LAMP.x, LAMP.z, 0.03], [PILE.x, PILE.z, PILE.r * 0.9], [BALE.x, BALE.z, 0.1],
  ...PUMPKINS.map(([x, z, r]): [number, number, number] => [x, z, r * 0.9]),
]
const free = (x: number, z: number, pad: number) => TAKEN.every(([a, b, r]) => Math.hypot(x - a, z - b) > r + pad)
const outsideCabin = (x: number, z: number, pad: number) => {
  const c = toCabin(x, z)
  return Math.abs(c.x) > CABIN.w / 2 + pad || Math.abs(c.z) > CABIN.d / 2 + pad
}

const FALLEN = ['#a3261a', '#c4491c', '#d9761f', '#d99f30', '#8a4a20', '#6f2a18'].map((c) => new THREE.Color(c))

function buildLitter(count: number) {
  const out = foliage()
  const r = mulberry32(88)
  const q = new THREE.Quaternion()
  const spin = new THREE.Quaternion()
  const flat = new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), -Math.PI / 2)
  const n = new THREE.Vector3()
  const add = (p: THREE.Vector3, normal: THREE.Vector3, tilt: number, size: number) => {
    normal.x += (r() - 0.5) * tilt
    normal.z += (r() - 0.5) * tilt
    q.setFromUnitVectors(UP, normal.normalize()).multiply(spin.setFromAxisAngle(UP, r() * 6.283)).multiply(flat)
    out.matrices.push(new THREE.Matrix4().compose(p, q, V(size, size, size)))
    out.colors.push(FALLEN[Math.floor(r() * FALLEN.length)].clone().multiplyScalar(0.75 + r() * 0.4))
  }
  let guard = count * 12
  while (out.matrices.length < count && guard-- > 0) {
    const a = r() * 6.283
    const d = Math.sqrt(r()) * 1.27
    const x = Math.cos(a) * d
    const z = Math.sin(a) * d
    if (r() > 0.16 + litter(x, z) * 1.1 + 0.2 * noise2(x * 5 + 2, z * 5)) continue
    if (!free(x, z, 0.012) || !outsideCabin(x, z, 0.06) || (pathMask(x, z) > 0.3 && r() > 0.25)) continue
    const e = 0.02
    n.set(groundHeight(x - e, z) - groundHeight(x + e, z), 2 * e, groundHeight(x, z - e) - groundHeight(x, z + e)).normalize()
    add(V(x, groundHeight(x, z) + 0.004 + r() * 0.004, z), n, 0.5, 0.016 + r() * 0.013)
  }
  // 葉堆表面
  const py = groundHeight(PILE.x, PILE.z) - 0.008
  for (let i = 0; i < 230; i++) {
    const a = i * 2.39996
    const u = 1 - (i + 0.5) / 230
    const k = Math.sqrt(1 - u * u)
    n.set(Math.cos(a) * k, u * 1.4, Math.sin(a) * k)
    add(V(PILE.x + Math.cos(a) * k * PILE.r * 1.03, py + u * PILE.h * 1.05 + 0.005, PILE.z + Math.sin(a) * k * PILE.r * 1.03), n, 0.8, 0.02 + r() * 0.01)
  }
  // 楓樹落到屋頂上的葉子
  const slope = CABIN.rise / (CABIN.w / 2)
  for (let i = 0; i < 46; i++) {
    const s = r() < 0.75 ? 1 : -1
    const x = s * (0.05 + r() * 0.42)
    const z = (r() - 0.5) * 0.92
    if (Math.abs(x - 0.2) < 0.12 && Math.abs(z + 0.16) < 0.12) continue
    const w = fromCabin(x, z)
    n.set(s * Math.sin(THETA), Math.cos(THETA), 0).applyAxisAngle(UP, CABIN.rot)
    add(V(w.x, GROUND_Y + CABIN.h + CABIN.rise + 0.112 - Math.abs(x) * slope, w.z), n, 0.25, 0.017 + r() * 0.009)
  }
  return out
}

/** 一叢草，根部深、葉尖淡 */
function tuft() {
  const r = mulberry32(12)
  const pos: number[] = []
  const nor: number[] = []
  const col: number[] = []
  for (let i = 0; i < 8; i++) {
    const a = i * 2.4
    const [ca, sa] = [Math.cos(a), Math.sin(a)]
    const d = 0.12 * r()
    const lean = 0.25 + r() * 0.4
    const h = 0.6 + r() * 0.4
    const w = 0.055
    pos.push(ca * d - sa * w, 0, sa * d + ca * w, ca * d + sa * w, 0, sa * d - ca * w, ca * (d + lean), h, sa * (d + lean))
    for (let k = 0; k < 3; k++) nor.push(ca * 0.3, 0.95, sa * 0.3)
    col.push(0.42, 0.42, 0.36, 0.42, 0.42, 0.36, 1, 1, 1)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  return g
}

function buildGrass(count: number) {
  const out = foliage()
  const r = mulberry32(99)
  const olive = new THREE.Color('#7d7d32')
  const straw = new THREE.Color('#c09a48')
  const q = new THREE.Quaternion()
  let guard = count * 10
  while (out.matrices.length < count && guard-- > 0) {
    const a = r() * 6.283
    const d = Math.sqrt(r()) * 1.27
    const x = Math.cos(a) * d
    const z = Math.sin(a) * d
    // 草成片生長，不要平均散佈
    const patch = noise2(x * 4 + 11, z * 4 + 5)
    if (r() > smoothstep(0.25, 0.75, patch) + 0.12) continue
    if (!free(x, z, 0.03) || !outsideCabin(x, z, 0.075) || pathMask(x, z) > 0.12) continue
    const h = 0.024 + r() * 0.026 + patch * 0.012
    q.setFromAxisAngle(UP, r() * 6.283)
    out.matrices.push(new THREE.Matrix4().compose(V(x, groundHeight(x, z) - 0.003, z), q, V(h, h, h)))
    out.colors.push(olive.clone().lerp(straw, THREE.MathUtils.clamp(noise2(x * 3, z * 3 + 20) * 0.9 + (r() - 0.5) * 0.5, 0, 1)))
  }
  return out
}

// ───────── 元件 ─────────

function Field({ data, geometry, material, shadow = true }: { data: Foliage; geometry: THREE.BufferGeometry; material: THREE.Material; shadow?: boolean }) {
  const ref = useRef<THREE.InstancedMesh>(null!)
  useLayoutEffect(() => {
    const mesh = ref.current
    data.matrices.forEach((m, i) => {
      mesh.setMatrixAt(i, m)
      mesh.setColorAt(i, data.colors[i])
    })
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    mesh.computeBoundingSphere()
  }, [data])
  return <instancedMesh key={data.matrices.length} ref={ref} args={[geometry, material, data.matrices.length]} castShadow={shadow} receiveShadow />
}

/** aK：[種類, 種子]。種類 0 為火焰、1 為火星、2 為鋪在地上的火光 */
function flameGeometry() {
  const pos: number[] = []
  const kind: number[] = []
  const quad = (k: number, seed: number) => {
    for (const [x, y] of [[-1, 0], [1, 0], [1, 1], [-1, 0], [1, 1], [-1, 1]]) {
      pos.push(x, y, 0)
      kind.push(k, seed)
    }
  }
  const y0 = groundHeight(FIRE.x, FIRE.z)
  const rings = 8
  const segs = 28
  const at = (i: number, j: number) => {
    const a = (j / segs) * Math.PI * 2
    const d = (i / rings) * 0.34
    const x = Math.cos(a) * d
    const z = Math.sin(a) * d
    pos.push(x, groundHeight(FIRE.x + x, FIRE.z + z) - y0 + 0.006, z)
    kind.push(2, 0)
  }
  for (let i = 0; i < rings; i++)
    for (let j = 0; j < segs; j++) {
      at(i, j), at(i + 1, j + 1), at(i + 1, j)
      at(i, j), at(i, j + 1), at(i + 1, j + 1)
    }
  quad(0, 0.13)
  quad(0, 0.71)
  for (let i = 0; i < 9; i++) quad(1, (i + 0.5) / 9)
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('aK', new THREE.Float32BufferAttribute(kind, 2))
  return g
}

/** 營火：火焰、火星與地面火光共用一次繪製 */
function Flames() {
  const geo = useMemo(flameGeometry, [])
  useEffect(() => () => geo.dispose(), [geo])
  const uniforms = useMemo(() => ({ uTime: { value: 2 } }), [])
  const mat = useRef<THREE.ShaderMaterial>(null!)
  const still = useMemo(() => matchMedia('(prefers-reduced-motion: reduce)'), [])
  useFrame(({ clock }) => {
    if (still.matches) return
    mat.current.uniforms.uTime.value = clock.elapsedTime
    leafTime.value = clock.elapsedTime
  })
  return (
    <mesh geometry={geo} position={[FIRE.x, groundHeight(FIRE.x, FIRE.z), FIRE.z]} frustumCulled={false} renderOrder={3}>
      <shaderMaterial
        ref={mat}
        uniforms={uniforms}
        transparent
        depthWrite={false}
        side={THREE.DoubleSide}
        blending={THREE.AdditiveBlending}
        toneMapped={false}
        vertexShader={/* glsl */ `
          attribute vec2 aK; uniform float uTime; varying vec2 vP, vK; varying float vL;
          void main(){
            vK = aK; vP = position.xy; vL = 1.;
            vec4 mv;
            if (aK.x > 1.5) {
              vP = position.xz;
              mv = modelViewMatrix * vec4(position, 1.);
            } else if (aK.x > .5) {
              // 火星盤旋上升後熄滅
              float t = fract(uTime * (.22 + aK.y * .2) + aK.y * 7.3);
              vec3 p = vec3(sin(t * 7. + aK.y * 30.) * (.012 + .04 * t), .08 + t * .34, cos(t * 6. + aK.y * 50.) * (.012 + .04 * t));
              mv = modelViewMatrix * vec4(p, 1.);
              mv.xy += (position.xy - vec2(0., .5)) * vec2(.0032, .0064);
              vL = (1. - t) * smoothstep(0., .1, t);
            } else {
              // 只繞垂直軸面向鏡頭
              vec3 up = normalize((modelViewMatrix * vec4(0., 1., 0., 0.)).xyz);
              vec3 right = normalize(cross(up, vec3(0., 0., 1.)));
              float k = aK.y > .5 ? .72 : 1.;
              mv = modelViewMatrix * vec4(0., .012, 0., 1.);
              mv.xyz += right * (position.x * .082 * k + (aK.y - .13) * .025) + up * position.y * .215 * k;
              mv.z += aK.y * .02;
            }
            gl_Position = projectionMatrix * mv;
          }`}
        fragmentShader={/* glsl */ `
          uniform float uTime; varying vec2 vP, vK; varying float vL;
          float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float n2(vec2 p){
            vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
            return mix(mix(h2(i), h2(i + vec2(1., 0.)), f.x), mix(h2(i + vec2(0., 1.)), h2(i + 1.), f.x), f.y);
          }
          void main(){
            float t = uTime;
            float flick = .82 + .18 * sin(t * 9.) * sin(t * 5.3 + 1.) + .1 * sin(t * 13.7);
            if (vK.x > 1.5) {
              float g = max(0., 1. - length(vP) / .34);
              gl_FragColor = vec4(vec3(1., .36, .07) * .75 * flick, g * g);
              return;
            }
            if (vK.x > .5) {
              float d = 1. - length((vP - vec2(0., .5)) * vec2(1., 2.));
              gl_FragColor = vec4(vec3(5., 1.9, .4), smoothstep(0., .5, d) * vL);
              return;
            }
            float y = vP.y, s = vK.y * 40.;
            float n = n2(vec2(vP.x * 2.1 + s, y * 2.6 - t * 2.4)) * .65 + n2(vec2(vP.x * 4.6 - s, y * 5. - t * 4.2)) * .35;
            float x = vP.x + (n - .5) * 1.1 * y;
            // 底部收圓、頂端拉尖並被雜訊撕開
            float w = .74 * sqrt(smoothstep(-.06, .22, y)) * pow(max(0., 1. - y), .75);
            float d = 1. - abs(x) / max(w, .001) - y * (n - .3) * .9;
            float a = smoothstep(0., .4, d) * (1. - smoothstep(.75, 1., y));
            float core = smoothstep(.25, 1., d) * (1. - y * .75);
            gl_FragColor = vec4(mix(vec3(1.7, .3, .03), vec3(3.4, 1.75, .42), core) * flick, a * .85);
          }`}
      />
    </mesh>
  )
}

function buildScene({ branches }: Settings) {
  // 低畫質葉片較少，稍微放大以維持樹冠的飽滿
  const grow = Math.pow(760 / branches, 0.4)
  const maple = foliage()
  const fan = foliage()
  const pine = foliage()
  const parts: Part[] = []
  const wood = [
    ...buildTree({ ...MAPLE, leaves: branches * 6.2, leaf: 0.034 * grow }, maple),
    ...buildTree({ ...RUST, leaves: branches * 1.1, leaf: 0.024 * grow }, maple),
    ...buildTree({ ...GINKGO, leaves: branches * 1.7, leaf: 0.024 * grow }, fan),
    ...buildTree({ ...BIRCH, leaves: branches * 1.4, leaf: 0.022 * grow }, fan),
  ]
  buildPines(branches, pine, parts)
  return {
    statics: join([...buildStatics(), ...wood, birchMarks(), mergeParts(parts)]),
    glow: buildGlow(),
    decor: buildDecor(),
    maple, fan, pine,
    litter: buildLitter(Math.round(branches * 2.6)),
    grass: buildGrass(Math.round(branches * 1.9)),
  }
}

/** 秋：黃昏的楓樹、南瓜與營火 */
export function Autumn({ settings }: { settings: Settings }) {
  const s = useMemo(() => buildScene(settings), [settings])
  const leaves = useMemo(() => ({ maple: mapleLeaf(), fan: fanLeaf(), tuft: tuft() }), [])
  const needles = useMemo(() => greenFrond(settings.needles), [settings.needles])
  useEffect(() => () => [s.statics, s.glow, s.decor].forEach((g) => g.dispose()), [s])
  useEffect(() => () => Object.values(leaves).forEach((g) => g.dispose()), [leaves])
  useEffect(() => () => needles.dispose(), [needles])

  return (
    <>
      <Ground material={paintedMaterial} paint={paint} />
      <Cabin bufferScale={settings.bufferScale} look={LOOK}>
        <mesh geometry={s.decor} material={paintedMaterial} castShadow receiveShadow />
      </Cabin>
      <mesh geometry={s.statics} material={paintedMaterial} castShadow receiveShadow />
      <mesh geometry={s.glow}>
        <meshBasicMaterial vertexColors toneMapped={false} />
      </mesh>
      <Field data={s.maple} geometry={leaves.maple} material={leafMaterial} />
      <Field data={s.fan} geometry={leaves.fan} material={leafMaterial} />
      <Field data={s.pine} geometry={needles} material={needleMaterial} />
      <Field data={s.litter} geometry={leaves.maple} material={needleMaterial} shadow={false} />
      <Field data={s.grass} geometry={leaves.tuft} material={needleMaterial} shadow={false} />
      <Flames />
      <Drift count={settings.flakes} bufferScale={settings.bufferScale} kind={DRIFT} />
    </>
  )
}
