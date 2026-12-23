import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { mergeParts, type Part } from '../../lib/geometry'
import { CABIN, GROUND_Y, SNOWMAN, TREE, pathMask, pathX, toCabin } from '../../lib/layout'
import type { Settings } from '../../lib/quality'
import { mulberry32, noise2, smoothstep } from '../../lib/random'
import { Cabin, FRONT, type CabinLook } from '../Cabin'
import { Drift, type DriftKind } from '../Drift'
import { Ground } from '../Ground'
import { paintedMaterial } from '../materials'
import { Instances } from '../Trees'

const LOOK: CabinLook = {
  logs: [194, 34, 58], door: '#e0603f', shutters: '#f0a63a', roof: ['#b98d48', '#c99d57', '#a67a3c', '#d0a865'],
  bulbs: { palette: ['#ffd76a', '#ff7f66', '#5fd6d0'], intensity: 2 }, glow: 0.45, smoke: false,
}

const DRIFT: DriftKind = {
  shape: 'bubble', share: 0.075, size: [0.014, 0.05], fall: [-0.14, 1.2], warm: 0,
  palette: [[0.75, 0.88, 0.9]], ground: summerHeight,
}

type V3 = [number, number, number]
const TAU = Math.PI * 2

/* ---------------------------------------------------------------- 地形 */

const SEA = -0.65
/** 水面在球內的最大半徑，略小於球面在該高度的截圓 */
const SEA_R = 1.333
/** 海灣是一個圓心在右前方的大圓，沙灘因此呈內凹的弧形 */
const BAY = { x: 1.35, z: 1.15, r: 1.05 }

/** 角度 a（以海灣圓心為準）處的岸線半徑，帶一點自然起伏 */
const bayRadius = (a: number) => BAY.r + 0.03 * Math.sin(a * 5 + 1) + 0.014 * Math.sin(a * 11)

/** 離岸線的距離：正值在海裡，負值在沙灘上 */
function shoreDistance(x: number, z: number) {
  const dx = x - BAY.x
  const dz = z - BAY.z
  return bayRadius(Math.atan2(dz, dx)) - Math.hypot(dx, dz)
}

const cabinDistance = (x: number, z: number) => {
  const c = toCabin(x, z)
  return Math.max(Math.abs(c.x) - CABIN.w / 2, Math.abs(c.z) - CABIN.d / 2)
}

/** 沙灘地形：後方沙丘、小屋周圍平坦，往右前方緩降到海面下 */
export function summerHeight(x: number, z: number) {
  const r = Math.hypot(x, z)
  let h = (noise2(x * 2.3 + 4, z * 2.3 + 8) - 0.5) * 0.07
  h += (noise2(x * 7 + 2, z * 7 + 5) - 0.5) * 0.012
  h += smoothstep(0.25, 1.25, -z) * 0.1
  h += smoothstep(1.0, 1.36, r) * 0.03
  // 小徑壓平到玻璃邊之前收掉，球緣才不會缺一角
  h *= smoothstep(-0.02, 0.3, cabinDistance(x, z)) * (1 - pathMask(x, z) * 0.7 * (1 - smoothstep(1.12, 1.3, r)))
  h += 0.035 * Math.exp(-((x - TREE.x) ** 2 + (z - TREE.z) ** 2) / 0.03)
  const dry = GROUND_Y + h
  const s = shoreDistance(x, z)
  const beach = s < 0 ? SEA - s * 0.22 : SEA - 0.15 * (1 - Math.exp(-s * 1.5))
  // 平滑取較低者，沙灘與沙丘的交界才不會有折線
  const k = 0.03
  const m = Math.max(0, k - Math.abs(dry - beach)) / k
  let y = Math.min(dry, beach) - m * m * k * 0.25
  // 海床沿著玻璃內壁收上來，避免穿出球外
  if (s > 0) y = Math.max(y, Math.min(-Math.sqrt(Math.max(0, 1.487 * 1.487 - r * r)), SEA - 0.0015))
  return y
}

const SAND = ['#cda063', '#e2bb7c', '#b08250', '#8fa27c', '#1f8fa0'].map((c) => new THREE.Color(c))

function paint(x: number, z: number, y: number, out: THREE.Color) {
  const n = noise2(x * 3.2 + 11, z * 3.2 + 2) * 0.65 + noise2(x * 11, z * 11 + 7) * 0.35
  out.copy(SAND[0]).lerp(SAND[1], smoothstep(0.25, 0.75, n))
  // 浪打得到的地方是深色濕沙，水下再帶點藻綠
  out.lerp(SAND[2], (1 - smoothstep(SEA + 0.006, SEA + 0.022, y)) * 0.85)
  out.lerp(SAND[3], smoothstep(0.02, 0.13, SEA - y) * 0.6)
  // 海灣貼著玻璃的那一圈畫成海水色，從側面看才像裝著水而不是沙牆
  out.lerp(SAND[4], smoothstep(0, 0.07, shoreDistance(x, z)) * smoothstep(1.46, 1.48, Math.hypot(x, y, z)))
  // 牆腳與樹根旁略暗，讓物件看起來坐在沙上
  out.multiplyScalar(1 - 0.16 * Math.exp(-((Math.max(0, cabinDistance(x, z)) / 0.07) ** 2)))
}

/* ---------------------------------------------------------------- 材質 */

/** 海浪、焦散與樹葉共用的時鐘 */
const TIME = { value: 0 }

const NOISE_GLSL = `
  float hash2(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  float vnoise(vec2 p){
    vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
    return mix(mix(hash2(i), hash2(i+vec2(1,0)), f.x), mix(hash2(i+vec2(0,1)), hash2(i+vec2(1,1)), f.x), f.y);
  }`

/** 沙：風吹出的細紋、砂粒閃光、濕沙反光，以及水下晃動的焦散光 */
const sandMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 })
sandMaterial.onBeforeCompile = (s) => {
  s.uniforms.uTime = TIME
  s.vertexShader = s.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vSand;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSand = position;')
  s.fragmentShader = s.fragmentShader
    .replace(
      '#include <common>',
      `#include <common>
      varying vec3 vSand;
      uniform float uTime;
      ${NOISE_GLSL}
      float ripple(vec2 p){
        float bend = vnoise(p * 3.1) * 9. + vnoise(p * 9.) * 1.6;
        return sin(p.x * 38. + p.y * 92. + bend) * smoothstep(.25, .7, vnoise(p * 2.3 + 5.));
      }
      float caustic(vec2 p, float t){
        float a = vnoise(p + vec2(t, t * .6)), b = vnoise(p * 1.3 - vec2(t * .7, t));
        return pow(1. - abs(a - b), 9.);
      }`,
    )
    .replace(
      '#include <roughnessmap_fragment>',
      `#include <roughnessmap_fragment>
      float wetSand = 1. - smoothstep(${(SEA + 0.004).toFixed(3)}, ${(SEA + 0.02).toFixed(3)}, vSand.y);
      roughnessFactor = mix(roughnessFactor, .38, wetSand);
      diffuseColor.rgb *= .93 + .14 * hash2(floor(vSand.xz * 260.));`,
    )
    .replace(
      '#include <normal_fragment_maps>',
      `#include <normal_fragment_maps>
      {
        vec2 p = vSand.xz;
        // 視角太斜時細紋會小於一個像素，先淡出以免閃爍
        float fade = (1. - smoothstep(.012, .04, max(length(dFdx(p)), length(dFdy(p))))) * (1. - wetSand * .8);
        float r0 = ripple(p), g0 = vnoise(p * 70.);
        vec2 g = vec2(ripple(p + vec2(.006, 0.)) - r0, ripple(p + vec2(0., .006)) - r0) * .34 * fade;
        g += vec2(vnoise(p * 70. + vec2(.4, 0.)) - g0, vnoise(p * 70. + vec2(0., .4)) - g0) * .22 * fade;
        normal = normalize(normal - (viewMatrix * vec4(g.x, 0., g.y, 0.)).xyz);
      }`,
    )
    .replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      {
        float under = smoothstep(0., .05, ${SEA.toFixed(3)} - vSand.y);
        totalEmissiveRadiance += vec3(.3, .5, .42) * caustic(vSand.xz * 13., uTime * .35) * under;
        totalEmissiveRadiance += vec3(1., .9, .7) * step(.9975, hash2(floor(vSand.xz * 210.))) * .35 * (1. - wetSand);
      }`,
    )
}

/** 葉片：固定使用作者設定的法線（避免雙面翻轉的雜斑），並依 aFlex 隨風輕擺 */
const leafMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, side: THREE.DoubleSide })
leafMaterial.onBeforeCompile = (s) => {
  s.uniforms.uTime = TIME
  s.vertexShader = s.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float aFlex;\nuniform float uTime;')
    .replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      transformed += vec3(sin(uTime * 1.1 + position.z * 4.), .6 * sin(uTime * 1.6 + position.x * 5. + position.z * 3.), cos(uTime * .9 + position.x * 4.)) * aFlex * .026;`,
    )
  s.fragmentShader = s.fragmentShader.replace(
    '#include <normal_fragment_maps>',
    '#include <normal_fragment_maps>\nnormal = normalize(vNormal);',
  )
}

/** 灌木與草：instanced，不擺動 */
const bladeMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.66, side: THREE.DoubleSide })
bladeMaterial.onBeforeCompile = (s) => {
  s.fragmentShader = s.fragmentShader.replace(
    '#include <normal_fragment_maps>',
    '#include <normal_fragment_maps>\nnormal = normalize(vNormal);',
  )
}

/** 帆、傘面這類薄片需要雙面 */
const clothMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide })

/* ---------------------------------------------------------------- 海 */

function buildSea() {
  const segs = 150
  const rows = 40
  const pos: number[] = []
  const shore: number[] = []
  const idx: number[] = []
  // 從原點往外找出每個方向最先碰到岸線（含浪能沖上的沙灘）的位置
  const entry = (a: number) => {
    for (let r = 0.3; r < SEA_R; r += 0.004) if (shoreDistance(Math.cos(a) * r, Math.sin(a) * r) > -0.06) return r
    return SEA_R
  }
  let a0 = Infinity
  let a1 = -Infinity
  for (let a = -1.2; a < 2.6; a += 0.005) {
    if (entry(a) < SEA_R) {
      a0 = Math.min(a0, a)
      a1 = Math.max(a1, a)
    }
  }
  for (let i = 0; i <= segs; i++) {
    const a = a0 + ((a1 - a0) * i) / segs
    const r0 = entry(a)
    for (let j = 0; j <= rows; j++) {
      // 岸邊的格線較密，浪花與沙灘的貼合才平順
      const r = r0 + (SEA_R - r0) * Math.pow(j / rows, 1.5)
      const x = Math.cos(a) * r
      const z = Math.sin(a) * r
      const d = shoreDistance(x, z)
      // 最外圈壓到地面邊緣之下，平視時才不會從水面底下看見乾沙
      const y = j === rows && d > 0.01 ? SEA - 0.004 : Math.max(SEA, d < 0.01 ? summerHeight(x, z) + 0.003 : SEA)
      pos.push(x, y, z)
      shore.push(d)
      if (i < segs && j < rows) {
        const k = i * (rows + 1) + j
        idx.push(k, k + rows + 1, k + 1, k + 1, k + rows + 1, k + rows + 2)
      }
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('aShore', new THREE.Float32BufferAttribute(shore, 1))
  g.setIndex(idx)
  return g
}

/** 與海面 shader 相同的長浪，讓小船跟著浮動 */
const swell = (x: number, z: number, t: number) => 0.0035 * (Math.sin(x * 9 + t * 1.1) + Math.sin(z * 11 + x * 4 - t * 0.9))

const SEA_VERT = `
  attribute float aShore;
  uniform float uTime;
  varying float vShore;
  varying vec3 vP, vW;
  void main(){
    vShore = aShore;
    vec3 p = position;
    float calm = smoothstep(.02, .3, aShore) * (1. - smoothstep(1.2, 1.33, length(p.xz)));
    p.y += .0035 * (sin(p.x * 9. + uTime * 1.1) + sin(p.z * 11. + p.x * 4. - uTime * .9)) * calm;
    vP = p;
    vec4 w = modelMatrix * vec4(p, 1.);
    vW = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`

const SEA_FRAG = `
  uniform float uTime;
  varying float vShore;
  varying vec3 vP, vW;
  ${NOISE_GLSL}
  float chop(vec2 p){
    return vnoise(p * 15. + vec2(uTime * .5, uTime * .22)) + .6 * vnoise(p * 31. - vec2(uTime * .42, -uTime * .55));
  }
  void main(){
    vec2 p = vP.xz;
    float t = uTime;
    float big = vnoise(p * 6. + 3.), small = vnoise(p * 34. + vec2(t * .15, -t * .1)), fine = vnoise(p * 80. - t * .2);

    // 浪沿著岸線一來一回，各處節奏略有不同
    float lap = -.026 + .02 * sin(t * .75 + big * 5.) + (small - .5) * .012;
    float inside = smoothstep(lap - .004, lap + .003, vShore);
    if (inside < .004) discard;

    float c0 = chop(p);
    vec2 g = vec2(chop(p + vec2(.012, 0.)) - c0, chop(p + vec2(0., .012)) - c0);
    g *= .8 * smoothstep(-.01, .16, vShore);
    vec3 n = normalize(vec3(-g.x, 1., -g.y));
    vec3 v = normalize(cameraPosition - vW);

    float depth = smoothstep(0., .62, vShore + (big - .5) * .07);
    vec3 c = mix(vec3(.17, .62, .53), vec3(.022, .4, .45), smoothstep(0., .4, depth));
    c = mix(c, vec3(.008, .19, .34), smoothstep(.35, 1., depth));
    c *= .86 + .22 * c0;
    float alpha = mix(.3, .9, smoothstep(0., .55, depth));

    float fres = pow(clamp(1. - dot(n, v), 0., 1.), 4.);
    c = mix(c, vec3(.34, .64, .76), fres * .5);
    alpha = mix(alpha, 1., fres * .35);

    // 陽光碎成一點一點的閃光
    vec3 h = normalize(normalize(vec3(-3., 6., 2.8)) + v);
    float glint = smoothstep(.72, .95, vnoise(p * 62. + vec2(t * 1.3, -t))) * smoothstep(.6, .85, vnoise(p * 23. - vec2(t * .5, t * .3)));
    c += vec3(1.5, 1.4, 1.15) * glint * smoothstep(.1, .25, vShore) * pow(max(dot(n, h), 0.), 3.);

    // 岸邊的浪沫，以及遠處往岸上推進、逐漸散掉的第二道與第三道
    float edge = vShore - lap;
    float foam = 1. - smoothstep(.004, .024 + big * .016, edge);
    foam = max(foam, (1. - smoothstep(.02, .085, edge)) * smoothstep(.5, .72, small * .6 + fine * .4) * .8);
    float ph = fract(vShore * 6.5 + t * .11 + big * .5);
    float crest = smoothstep(.0, .05, ph) * (1. - smoothstep(.05, .2, ph));
    foam = max(foam, crest * smoothstep(.38, .62, small * .55 + big * .45) * smoothstep(.03, .08, vShore) * (1. - smoothstep(.3, .46, vShore)) * .75);
    c = mix(c, vec3(.8, .87, .86), foam);
    alpha = max(alpha, foam * .95);
    gl_FragColor = vec4(c, alpha * inside);
  }`

/** 輸出線性色彩，色調映射交給後製 */
const seaMaterial = new THREE.ShaderMaterial({
  uniforms: { uTime: TIME }, vertexShader: SEA_VERT, fragmentShader: SEA_FRAG, transparent: true, depthWrite: false, toneMapped: false,
})

function Sea() {
  const geo = useMemo(buildSea, [])
  return <mesh geometry={geo} material={seaMaterial} renderOrder={-1} />
}

/* ---------------------------------------------------------------- 建模工具 */

/** 參數曲面：f 給位置、color 給顏色。u 對應橫向、v 對應縱向。crisp 改以每格上色，條紋邊界才俐落。 */
function surface(nu: number, nv: number, f: (u: number, v: number, out: THREE.Vector3) => void, color: (u: number, v: number) => string, crisp = false) {
  const pos: number[] = []
  const col: number[] = []
  const idx: number[] = []
  const p = new THREE.Vector3()
  const c = new THREE.Color()
  for (let j = 0; j <= nv; j++) {
    for (let i = 0; i <= nu; i++) {
      f(i / nu, j / nv, p)
      pos.push(p.x, p.y, p.z)
      c.set(color(i / nu, j / nv))
      col.push(c.r, c.g, c.b)
      if (i < nu && j < nv) {
        const k = j * (nu + 1) + i
        idx.push(k, k + 1, k + nu + 1, k + 1, k + nu + 2, k + nu + 1)
      }
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  if (!crisp) return g
  const flat = g.toNonIndexed()
  g.dispose()
  const tint = flat.attributes.color
  for (let k = 0; k < tint.count; k++) {
    const cell = Math.floor(k / 6)
    c.set(color(((cell % nu) + 0.5) / nu, (Math.floor(cell / nu) + 0.5) / nv))
    tint.setXYZ(k, c.r, c.g, c.b)
  }
  return flat
}

/** 把一組已上色的零件整體搬到定位 */
function place(g: THREE.BufferGeometry, pos: V3, rot: V3 = [0, 0, 0], scale = 1) {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(...pos),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2], 'YXZ')),
    new THREE.Vector3(scale, scale, scale),
  )
  return g.applyMatrix4(m)
}

function finish(list: THREE.BufferGeometry[]) {
  const flat = list.map((g) => {
    const n = g.index ? g.toNonIndexed() : g
    n.deleteAttribute('uv')
    return n
  })
  const merged = mergeGeometries(flat, false)!
  list.forEach((g) => g.dispose())
  flat.forEach((g) => g.dispose())
  return merged
}

const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d)
const cyl = (r0: number, r1: number, h: number, n = 12) => new THREE.CylinderGeometry(r0, r1, h, n)
const orb = (r: number, a = 14, b = 10) => new THREE.SphereGeometry(r, a, b)
const extrude = (s: THREE.Shape, depth: number) => new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 20 }).translate(0, 0, -depth / 2)

/* ---------------------------------------------------------------- 椰子樹 */

type Palm = {
  trunk: V3[]
  radius: number
  rings: number
  fronds: number
  length: number
  seed: number
}

const HERO: Palm = {
  trunk: [[TREE.x, -0.66, TREE.z], [0.67, -0.4, 0.07], [0.745, -0.06, 0.1], [0.765, 0.28, 0.12], [0.73, 0.58, 0.12]],
  radius: 0.036, rings: 30, fronds: 12, length: 0.56, seed: 5,
}
const SMALL: Palm = {
  trunk: [[0.34, -0.6, -0.86], [0.27, -0.32, -0.87], [0.2, -0.02, -0.85], [0.12, 0.27, -0.8]],
  radius: 0.025, rings: 22, fronds: 10, length: 0.36, seed: 9,
}

/** 帶環紋的樹幹：每一節上緣略寬、下緣內收，根部膨大 */
function buildTrunk({ trunk, radius, rings }: Palm) {
  const curve = new THREE.CatmullRomCurve3(trunk.map((p) => new THREE.Vector3(...p)))
  const c = new THREE.Vector3()
  const t = new THREE.Vector3()
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const back = new THREE.Vector3(0, 0, 1)
  const tones = ['#8d7152', '#a08463', '#7d6348', '#957a59']
  return surface(14, rings * 4, (u, v, out) => {
    curve.getPointAt(v, c)
    curve.getTangentAt(v, t)
    a.crossVectors(t, back).normalize()
    b.crossVectors(t, a)
    const step = (v * rings) % 1
    const r = radius * (1.02 - v * 0.42 + 0.75 * Math.exp(-v * 13)) * (0.9 + 0.17 * step)
    out.copy(c).addScaledVector(a, Math.cos(u * TAU) * r).addScaledVector(b, Math.sin(u * TAU) * r)
  }, (u, v) => ((v * rings) % 1 < 0.2 ? '#5b4531' : tones[(Math.floor(v * rings) * 3 + Math.round(u * 5)) % 4]))
}

type LeafBuffer = { pos: number[]; nor: number[]; col: number[]; flex: number[] }

/** 一片羽狀複葉：沿拋物線下垂的葉軸，兩側是一根根分開的小葉 */
function addFrond(buf: LeafBuffer, origin: THREE.Vector3, yaw: number, pitch: number, droop: number, len: number, pairs: number, seed: number, old = 0) {
  const r = mulberry32(seed)
  const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw))
  const side = new THREE.Vector3(fwd.z, 0, -fwd.x)
  const tangent = new THREE.Vector3()
  const up = new THREE.Vector3()
  const n = new THREE.Vector3()
  const c = new THREE.Color()
  const dark = new THREE.Color('#2f6b22').lerp(new THREE.Color('#8a7030'), old)
  const light = new THREE.Color(r() > 0.5 ? '#7fb23c' : '#5f9f38').lerp(new THREE.Color('#c79a48'), old)
  const rib = new THREE.Color('#a5b04c').lerp(new THREE.Color('#a8803c'), old)
  const push = (p: THREE.Vector3, normal: THREE.Vector3, color: THREE.Color, flex: number) => {
    buf.pos.push(p.x, p.y, p.z)
    buf.nor.push(normal.x, normal.y, normal.z)
    buf.col.push(color.r, color.g, color.b)
    buf.flex.push(flex)
  }
  const angle = (t: number) => pitch - droop * Math.pow(t, 1.25)
  const p = origin.clone()
  const prev = p.clone()
  const mid = new THREE.Vector3()
  const tip = new THREE.Vector3()
  const wide = new THREE.Vector3()
  const dir = new THREE.Vector3()
  const [q0, q1, q2, q3] = [0, 1, 2, 3].map(() => new THREE.Vector3())
  for (let i = 0; i < pairs; i++) {
    const t = (i + 1) / pairs
    const e = angle(t)
    prev.copy(p)
    tangent.copy(fwd).multiplyScalar(Math.cos(e)).setY(Math.sin(e))
    up.copy(fwd).multiplyScalar(-Math.sin(e)).setY(Math.cos(e))
    p.addScaledVector(tangent, len / pairs)
    // 葉軸：上面與兩側共三面的細長條
    const w0 = len * 0.016 * (1.08 - (t - 1 / pairs))
    const w1 = len * 0.016 * (1.08 - t)
    for (const s of [1, -1]) {
      q0.copy(prev).addScaledVector(up, w0 * 0.7)
      q1.copy(prev).addScaledVector(side, s * w0)
      q2.copy(p).addScaledVector(up, w1 * 0.7)
      q3.copy(p).addScaledVector(side, s * w1)
      n.copy(up).addScaledVector(side, s * 0.7).normalize()
      for (const q of [q0, q1, q2, q1, q3, q2]) push(q, n, rib, t * t * len)
    }
    if (t < 0.1) continue
    for (const s of [1, -1]) {
      const l = len * 0.36 * Math.pow(Math.sin(Math.PI * (0.13 + t * 0.8)), 0.8) * (0.88 + r() * 0.24)
      // 越靠葉尖越往前收，並微微上翻成 V 形再下垂
      dir.copy(side).multiplyScalar(s).addScaledVector(tangent, 0.35 + t * 0.95 + r() * 0.12).addScaledVector(up, 0.26 - old * 0.5).normalize()
      wide.copy(tangent).multiplyScalar(len * (0.0125 + r() * 0.003))
      mid.copy(p).addScaledVector(dir, l * 0.55)
      mid.y -= l * 0.05
      tip.copy(p).addScaledVector(dir, l * 0.96)
      tip.y -= l * (0.3 + r() * 0.12)
      n.copy(up).addScaledVector(side, s * 0.45).addScaledVector(fwd, 0.15).normalize()
      const f = (t * t + 0.12) * len
      q0.copy(p).addScaledVector(wide, -0.55)
      q1.copy(p).addScaledVector(wide, 0.55)
      q2.copy(mid).sub(wide)
      q3.copy(mid).add(wide)
      c.copy(dark).lerp(light, 0.45 + r() * 0.3)
      push(q0, n, dark, f)
      push(q1, n, dark, f)
      push(q2, n, c, f * 1.1)
      push(q1, n, dark, f)
      push(q3, n, c, f * 1.1)
      push(q2, n, c, f * 1.1)
      push(q2, n, c, f * 1.1)
      push(q3, n, c, f * 1.1)
      push(tip, n, light, f * 1.25)
    }
  }
}

/** 叢生的矮棕櫚：[x, z, 葉長] */
const PALMETTOS = [[0.92, -0.54, 0.24], [-0.48, -0.94, 0.24], [-1.14, -0.02, 0.17], [0.5, -0.98, 0.18]] as const

function buildLeaves(pairs: number) {
  const buf: LeafBuffer = { pos: [], nor: [], col: [], flex: [] }
  const o = new THREE.Vector3()
  for (const { trunk, fronds, length, seed } of [HERO, SMALL]) {
    const r = mulberry32(seed)
    const top = trunk[trunk.length - 1]
    for (let i = 0; i < fronds; i++) {
      // 高、中、低三層交錯，樹冠才會飽滿
      const tier = i % 3
      const yaw = (i / fronds) * TAU + (r() - 0.5) * 0.25 + 0.3
      o.set(top[0] + Math.sin(yaw) * 0.012, top[1] + 0.012 - tier * 0.008, top[2] + Math.cos(yaw) * 0.012)
      addFrond(buf, o, yaw, [1.08, 0.66, 0.24][tier] + (r() - 0.5) * 0.14, [2.05, 1.8, 1.55][tier], length * (0.9 + r() * 0.16), pairs, seed * 100 + i)
    }
    // 兩片垂掛的枯葉
    for (let i = 0; i < 2; i++) {
      o.set(top[0], top[1] - 0.02, top[2])
      addFrond(buf, o, 2.2 + i * 2.3, -0.5, 1, length * 0.5, Math.round(pairs * 0.55), seed * 100 + 50 + i, 0.9)
    }
  }
  PALMETTOS.forEach(([x, z, len], k) => {
    const r = mulberry32(300 + k)
    for (let i = 0; i < 9; i++) {
      o.set(x, summerHeight(x, z) - 0.006, z)
      addFrond(buf, o, (i / 9) * TAU + r() * 0.4, 1.35 - (i % 3) * 0.24, 1.5 + r() * 0.3, len * (0.85 + r() * 0.25), Math.round(pairs * 0.55), 900 + k * 20 + i)
    }
  })
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(buf.pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(buf.nor, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(buf.col, 3))
  g.setAttribute('aFlex', new THREE.Float32BufferAttribute(buf.flex, 1))
  return g
}

function buildPalmSolids() {
  const parts: Part[] = []
  for (const { trunk, radius, fronds, seed } of [HERO, SMALL]) {
    const r = mulberry32(seed + 40)
    const [x, y, z] = trunk[trunk.length - 1]
    const k = radius / 0.036
    // 葉鞘的棕色纖維團
    parts.push({ geo: orb(0.032 * k), pos: [x, y - 0.004, z], scale: [1, 1.3, 1], color: '#7a5a34' })
    for (let i = 0; i < fronds; i++) {
      const a = (i / fronds) * TAU
      parts.push({ geo: new THREE.ConeGeometry(0.009 * k, 0.05 * k, 5), pos: [x + Math.cos(a) * 0.026 * k, y - 0.004, z + Math.sin(a) * 0.026 * k], rot: [Math.sin(a) * 0.5, 0, -Math.cos(a) * 0.5], color: '#8f7040' })
    }
    const nuts = seed === HERO.seed ? 6 : 4
    for (let i = 0; i < nuts; i++) {
      const a = (i / nuts) * TAU + 0.5
      const s = (0.034 + r() * 0.006) * k
      parts.push({
        geo: orb(s, 14, 10), pos: [x + Math.cos(a) * 0.053 * k, y - (0.045 + (i % 2) * 0.024) * k, z + Math.sin(a) * 0.053 * k],
        scale: [1, 1.14, 1], rot: [r() - 0.5, 0, r() - 0.5], color: i % 3 === 1 ? '#7d9a35' : '#74451f',
      })
    }
  }
  // 掉在樹下的兩顆椰子，朝外的一面有三個小孔
  for (const [x, z, s] of [[0.69, 0.27, 0.034], [0.775, 0.235, 0.03]]) {
    const y = summerHeight(x, z) + s * 0.88
    parts.push({ geo: orb(s), pos: [x, y, z], color: '#74451f' })
    for (const a of [0, 2.1, 4.2])
      parts.push({ geo: orb(0.0045, 6, 5), pos: [x + Math.cos(a) * s * 0.28, y + s * 0.3 + Math.sin(a) * s * 0.28, z + s * 0.88], color: '#2f1a0c' })
  }
  return [buildTrunk(HERO), buildTrunk(SMALL), mergeParts(parts)]
}

/* ---------------------------------------------------------------- 灌木與草 */

/** 闊葉：沿 +Z 長度 1，中肋下凹、尾端下垂，邊緣帶裂口 */
function broadLeaf() {
  const pos: number[] = []
  const nor: number[] = []
  const col: number[] = []
  const n = 9
  const c = new THREE.Color()
  const dark = new THREE.Color('#2c6a30')
  const light = new THREE.Color('#7fb548')
  const rib = new THREE.Color('#b4c860')
  const at = (i: number, s: number): V3 => {
    const t = i / n
    const w = 0.21 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.04 + t * 0.96)), 0.75) * (i % 2 ? 1 : 0.8)
    return [s * w, 0.26 * Math.sin(t * 2.5) - 0.24 * t * t * t + Math.abs(s) * w * 0.32, t]
  }
  const add = (p: V3, s: number, color: THREE.Color) => {
    pos.push(...p)
    const v = new THREE.Vector3(-s * 0.35, 1, -0.2 + p[2] * 0.5).normalize()
    nor.push(v.x, v.y, v.z)
    col.push(color.r, color.g, color.b)
  }
  for (let i = 0; i < n; i++) {
    c.copy(dark).lerp(light, 0.3 + (i / n) * 0.7)
    for (const s of [1, -1]) {
      add(at(i, 0), s, rib)
      add(at(i, s), s, c)
      add(at(i + 1, 0), s, rib)
      add(at(i, s), s, c)
      add(at(i + 1, s), s, c)
      add(at(i + 1, 0), s, rib)
    }
  }
  return leafGeometry(pos, nor, col)
}

/** 一叢沙丘草 */
function grassTuft() {
  const r = mulberry32(8)
  const pos: number[] = []
  const nor: number[] = []
  const col: number[] = []
  const root = new THREE.Color('#8b9a4a')
  const tip = new THREE.Color('#cdbf6e')
  for (let i = 0; i < 9; i++) {
    const a = i * 2.4
    const lean = 0.25 + r() * 0.5
    const h = 0.65 + r() * 0.35
    const [dx, dz] = [Math.cos(a), Math.sin(a)]
    const p = (t: number, w: number): V3 => [dx * (0.05 + lean * t * t) - dz * w, h * t * (1 - lean * 0.25 * t), dz * (0.05 + lean * t * t) + dx * w]
    const tri = (...v: [V3, THREE.Color][]) => v.forEach(([q, k]) => {
      pos.push(...q)
      nor.push(dx * 0.4, 0.88, dz * 0.4)
      col.push(k.r, k.g, k.b)
    })
    tri([p(0, -0.03), root], [p(0, 0.03), root], [p(0.55, 0.024), root])
    tri([p(0, -0.03), root], [p(0.55, 0.024), root], [p(0.55, -0.024), root])
    tri([p(0.55, -0.024), root], [p(0.55, 0.024), root], [p(1, 0), tip])
  }
  return leafGeometry(pos, nor, col)
}

function leafGeometry(pos: number[], nor: number[], col: number[]) {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  return g
}

/** 闊葉灌木：[x, z, 大小]，多半在後方與兩側，正面保持開闊 */
const BUSHES = [
  [-0.86, -0.8, 0.24], [-0.18, -1.06, 0.27], [0.7, -0.85, 0.27], [1.08, -0.3, 0.2], [-1.17, -0.28, 0.17], [-1.16, 0.24, 0.13], [0.16, -1.1, 0.2],
] as const

function buildBushes(count: number) {
  const r = mulberry32(21)
  const out: THREE.Matrix4[] = []
  const e = new THREE.Euler()
  const q = new THREE.Quaternion()
  const tip = new THREE.Vector3()
  const total = BUSHES.reduce((s, b) => s + b[2], 0)
  for (const [bx, bz, size] of BUSHES) {
    const n = Math.round((count * size) / total)
    for (let i = 0; i < n; i++) {
      const f = (i + 0.5) / n
      const yaw = i * 2.39996 + r() * 0.4
      // 內層直立、外層外張
      const pitch = 1.4 - f * 0.95 + (r() - 0.5) * 0.2
      const d = f * size * 0.3
      const x = bx + Math.sin(yaw) * d
      const z = bz + Math.cos(yaw) * d
      const y = summerHeight(x, z) - 0.008
      let len = size * (0.72 + r() * 0.38)
      q.setFromEuler(e.set(-pitch, yaw, 0, 'YXZ'))
      const reach = () => tip.set(0, 0.12, 1).multiplyScalar(len).applyQuaternion(q).add({ x, y, z } as THREE.Vector3)
      for (let k = 0; k < 8 && (reach().length() > 1.4 || cabinDistance(tip.x, tip.z) < 0.03); k++) len *= 0.84
      out.push(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(len, len, len)))
    }
  }
  return out
}

/** 前方主要道具的位置 [x, z, 淨空半徑]，草叢會避開 */
const CLEAR = [
  [SNOWMAN.x, SNOWMAN.z, 0.26], [TREE.x, TREE.z, 0.09], [-0.72, 0.84, 0.3], [-0.2, 1.08, 0.24], [0.37, 0.52, 0.14], [0.165, 0.4, 0.12], [0.17, 1.1, 0.16],
] as const

function buildGrass(count: number) {
  const r = mulberry32(31)
  const out: THREE.Matrix4[] = []
  const e = new THREE.Euler()
  const q = new THREE.Quaternion()
  for (let tries = 0; out.length < count && tries < count * 40; tries++) {
    const rad = Math.sqrt(r()) * 1.31
    const a = r() * TAU
    const x = Math.cos(a) * rad
    const z = Math.sin(a) * rad
    // 草成片生長，越往前方越稀疏
    if (noise2(x * 4.2 + 3, z * 4.2 + 1) < 0.46 + smoothstep(-0.5, 0.7, z) * 0.17) continue
    if (shoreDistance(x, z) > -0.24 || cabinDistance(x, z) < 0.09 || pathMask(x, z) > 0) continue
    if (CLEAR.some(([cx, cz, k]) => Math.hypot(x - cx, z - cz) < k)) continue
    const s = Math.min(0.05 + r() * 0.06, (1.385 - rad) * 0.7)
    if (s < 0.03) continue
    q.setFromEuler(e.set((r() - 0.5) * 0.3, r() * TAU, (r() - 0.5) * 0.3))
    out.push(new THREE.Matrix4().compose(new THREE.Vector3(x, summerHeight(x, z) - 0.004, z), q, new THREE.Vector3(s, s * 1.15, s)))
  }
  return out
}

/** 朱槿花：五片花瓣加一根花蕊，朝 +Z 開 */
function hibiscus(parts: Part[], color: string, k: number, stem = 0) {
  if (stem) parts.push({ geo: cyl(k * 0.12, k * 0.12, stem, 5), pos: [0, 0, -stem / 2], rot: [Math.PI / 2, 0, 0], color: '#5f8f3a' })
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * TAU
    parts.push({ geo: orb(k, 7, 5), pos: [Math.cos(a) * k * 0.95, Math.sin(a) * k * 0.95, 0], rot: [0, 0, a], scale: [1, 0.72, 0.28], color })
  }
  parts.push({ geo: cyl(k * 0.1, k * 0.14, k * 1.5, 5), pos: [0, 0, k * 0.7], rot: [Math.PI / 2, 0, 0], color: '#ffd04a' })
  parts.push({ geo: orb(k * 0.24, 6, 5), pos: [0, 0, k * 1.45], color: '#ffc21f' })
}

const PETALS = ['#e8384f', '#f58a2c', '#f2609a', '#f4c02e']

function buildFlowers() {
  const r = mulberry32(71)
  const out: THREE.BufferGeometry[] = []
  BUSHES.forEach(([bx, bz, size], b) => {
    for (let i = 0; i < 5; i++) {
      const yaw = (i / 5) * TAU + r()
      const d = size * (0.42 + r() * 0.16)
      const x = bx + Math.sin(yaw) * d
      const z = bz + Math.cos(yaw) * d
      const y = summerHeight(bx, bz) + size * (0.52 + r() * 0.2)
      if (Math.hypot(x, y, z) > 1.39 || cabinDistance(x, z) < 0.06) continue
      const parts: Part[] = []
      hibiscus(parts, PETALS[b % 4], 0.0135, size * 0.35)
      out.push(place(mergeParts(parts), [x, y, z], [-0.5, yaw, r()]))
    }
  })
  return out
}

/* ---------------------------------------------------------------- 沙灘道具 */

/** 沙堡：四座角樓圍著中央高塔，插上小旗 */
function buildCastle() {
  const parts: Part[] = []
  const sand = '#d3a45f'
  const lit = '#dfb573'
  const shade = '#5e4023'
  const add = (geo: THREE.BufferGeometry, pos: V3, color = sand, rot?: V3, scale?: V3) => parts.push({ geo, pos, color, rot, scale })
  const crown = (x: number, y: number, z: number, r: number, n: number) => {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + 0.2
      add(box(r * 0.5, 0.012, r * 0.36), [x + Math.cos(a) * r * 0.8, y + 0.005, z + Math.sin(a) * r * 0.8], lit, [0, -a + Math.PI / 2, 0])
    }
  }
  add(orb(0.15, 28, 12), [0, 0.004, 0], '#caa062', undefined, [1, 0.17, 0.86])
  add(box(0.15, 0.055, 0.12), [0, 0.045, 0])
  for (let i = -2; i <= 2; i++) for (const s of [1, -1]) add(box(0.015, 0.012, 0.014), [i * 0.026, 0.078, s * 0.053], lit)
  for (const sx of [1, -1]) {
    for (const sz of [1, -1]) {
      add(cyl(0.0235, 0.029, 0.09, 16), [sx * 0.077, 0.06, sz * 0.06])
      add(cyl(0.028, 0.0245, 0.012, 16), [sx * 0.077, 0.109, sz * 0.06], lit)
      crown(sx * 0.077, 0.115, sz * 0.06, 0.027, 6)
      add(box(0.007, 0.018, 0.006), [sx * 0.077, 0.082, sz * 0.06 + sz * 0.024], shade)
    }
  }
  add(cyl(0.038, 0.047, 0.1, 20), [0, 0.105, 0])
  add(cyl(0.045, 0.039, 0.012, 20), [0, 0.159, 0], lit)
  crown(0, 0.165, 0, 0.044, 8)
  add(cyl(0.022, 0.025, 0.04, 16), [0, 0.18, 0])
  add(new THREE.ConeGeometry(0.032, 0.045, 18), [0, 0.221, 0], lit)
  for (const x of [-0.016, 0.016]) add(box(0.007, 0.018, 0.006), [x, 0.128, 0.039], shade)
  // 拱門與貝殼裝飾
  add(box(0.028, 0.026, 0.006), [0, 0.033, 0.0615], shade)
  add(cyl(0.014, 0.014, 0.006, 16), [0, 0.046, 0.0615], shade, [Math.PI / 2, 0, 0])
  for (const x of [-0.034, 0.034]) add(orb(0.0075, 8, 6), [x, 0.052, 0.061], '#f6c9b8', undefined, [1, 0.85, 0.5])
  add(cyl(0.0018, 0.0018, 0.065, 6), [0, 0.27, 0], '#f1e6cf')
  const flag = new THREE.Shape([new THREE.Vector2(0, 0.015), new THREE.Vector2(0.046, 0), new THREE.Vector2(0, -0.015)])
  add(extrude(flag, 0.003), [0.001, 0.286, 0], '#e23c3c', [0, -0.25, 0])
  return mergeParts(parts)
}

/** 小水桶與插在沙上的鏟子 */
function buildBucket() {
  return mergeParts([
    { geo: cyl(0.03, 0.022, 0.05, 20), pos: [0, 0.024, 0], color: '#e8433a' },
    { geo: cyl(0.0325, 0.0315, 0.008, 20), pos: [0, 0.047, 0], color: '#ffd04a' },
    { geo: cyl(0.0275, 0.0275, 0.003, 20), pos: [0, 0.051, 0], color: '#c99c5b' },
    { geo: new THREE.TorusGeometry(0.03, 0.002, 6, 20, Math.PI), pos: [0, 0.047, 0], rot: [0.7, 0, 0], color: '#f6f0dc' },
    { geo: cyl(0.0035, 0.0035, 0.07, 8), pos: [0.062, 0.045, 0.012], rot: [0, 0, -0.22], color: '#2fa7c9' },
    { geo: box(0.026, 0.006, 0.008), pos: [0.0702, 0.081, 0.012], rot: [0, 0, -0.22], color: '#2fa7c9' },
    { geo: box(0.026, 0.03, 0.005), pos: [0.053, 0.005, 0.012], rot: [0, 0, -0.22], color: '#2fa7c9' },
  ])
}

const STRIPES = ['#ef5b4c', '#fbf1dc']

/** 條紋陽傘：傘骨之間的布微微下垂，邊緣有短垂片 */
function buildParasol() {
  const gores = 10
  const R = 0.215
  const canopy: THREE.BufferGeometry[] = []
  for (let k = 0; k < gores; k++) {
    canopy.push(surface(6, 7, (u, v, out) => {
      const a = ((k + u) / gores) * TAU
      const rad = Math.min(1, (v * 7) / 6)
      const slack = Math.sin(u * Math.PI) * 0.012 * rad * rad
      out.set(Math.cos(a) * R * rad, 0.095 * (1 - Math.pow(rad, 1.7)) - slack - (v > 0.9 ? 0.016 + Math.sin(u * Math.PI) * 0.007 : 0), Math.sin(a) * R * rad)
    }, () => STRIPES[k % 2]))
  }
  const pole = mergeParts([
    { geo: cyl(0.0055, 0.0055, 0.5, 10), pos: [0, -0.16, 0], color: '#f3ead6' },
    { geo: orb(0.011, 10, 8), pos: [0, 0.1, 0], color: '#ffd04a' },
  ])
  return { canopy: finish(canopy), pole }
}

/** 木製躺椅：斜靠背加條紋椅墊，腳朝 +Z */
function buildLounger() {
  const parts: Part[] = []
  const wood = ['#a8703c', '#b67d46', '#99642f']
  const add = (geo: THREE.BufferGeometry, pos: V3, color: string, rot?: V3) => parts.push({ geo, pos, color, rot })
  for (const s of [1, -1]) {
    add(box(0.01, 0.012, 0.32), [s * 0.062, 0.058, 0.01], wood[0])
    for (const z of [-0.1, 0.14]) add(box(0.01, 0.062, 0.012), [s * 0.062, 0.029, z], wood[2])
    add(box(0.009, 0.01, 0.15), [s * 0.058, 0.112, -0.133], wood[0], [0.75, 0, 0])
  }
  for (let i = 0; i < 8; i++) add(box(0.128, 0.006, 0.02), [0, 0.066, -0.055 + i * 0.03], wood[i % 3])
  for (let i = 0; i < 9; i++) add(box(0.0145, 0.014, 0.22), [(i - 4) * 0.0138, 0.076, 0.053], i % 2 ? '#fbf1dc' : '#23a3b5')
  for (let i = 0; i < 9; i++) add(box(0.0145, 0.014, 0.15), [(i - 4) * 0.0138, 0.127, -0.112], i % 2 ? '#fbf1dc' : '#23a3b5', [0.75, 0, 0])
  parts.push({ geo: orb(0.045, 16, 10), pos: [0, 0.166, -0.133], rot: [0.75, 0, 0], scale: [1.05, 0.32, 0.5], color: '#ffc93f' })
  return mergeParts(parts)
}

/** 沙灘巾上的西瓜片：綠皮、白邊、紅肉與黑籽 */
function buildTowel() {
  const parts: Part[] = []
  const tones = ['#ffc93f', '#fbf1dc', '#f2715f', '#fbf1dc']
  for (let i = 0; i < 12; i++) parts.push({ geo: box(0.15, 0.005, 0.0215), pos: [0, 0.0025, (i - 5.5) * 0.0215], color: tones[i % 4] })
  for (const s of [1, -1])
    for (let i = 0; i < 12; i++) parts.push({ geo: box(0.004, 0.003, 0.012), pos: [(i - 5.5) * 0.0125, 0.0025, s * 0.135], color: '#fbf1dc' })
  const melon: Part[] = []
  const half = (r: number) => new THREE.Shape().absarc(0, 0, r, Math.PI, TAU, false) as THREE.Shape
  melon.push({ geo: extrude(half(0.056), 0.022), color: '#2f8a3c' })
  melon.push({ geo: extrude(half(0.0515), 0.0232), color: '#e9f0c4' })
  melon.push({ geo: extrude(half(0.047), 0.0246), pos: [0, 0.0006, 0], color: '#e83a45' })
  for (const [x, y] of [[-0.028, -0.012], [-0.012, -0.018], [0.006, -0.012], [0.022, -0.017], [-0.02, -0.03], [0, -0.034], [0.018, -0.031]])
    for (const s of [1, -1]) melon.push({ geo: orb(0.0028, 6, 5), pos: [x, y, s * 0.0124], scale: [0.75, 1.25, 0.5], color: '#22150f' })
  return [mergeParts(parts), place(mergeParts(melon), [0.005, 0.06, 0.02], [-0.2, 0.1, 0.12])]
}

/** 衝浪板：兩端收尖、板身微彎，附條紋與中央木條 */
function buildSurfboard() {
  const H = 0.54
  const board = surface(28, 40, (u, v, out) => {
    const a = u * TAU
    const w = 0.062 * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(v * 2 - 0.92) / 1.08, 2.4)), 0.6) * (v === 0 ? 0 : 1)
    const c = Math.cos(a)
    out.set(Math.sign(c) * Math.pow(Math.abs(c), 0.8) * w, v * H, -Math.sin(a) * Math.min(0.0085, w * 0.4) - 0.05 * Math.pow(Math.abs(v - 0.42), 2.2))
  }, (u, v) => {
    if (Math.abs(Math.cos(u * TAU)) < 0.15) return '#b07a3e'
    if (v > 0.62 && v < 0.68) return '#fbf1dc'
    if (v > 0.72 && v < 0.75) return '#fbf1dc'
    if (v > 0.55) return '#f2683c'
    return v > 0.5 ? '#ffc93f' : '#1fa8b4'
  }, true)
  return board
}

/** 充氣海灘球 */
function buildBall(r: number) {
  const tones = ['#e8433a', '#f7efdc', '#ffc93f', '#f7efdc', '#1f9fcb', '#f7efdc']
  const parts: Part[] = tones.map((color, i) => ({ geo: new THREE.SphereGeometry(r, 7, 24, (i / 6) * TAU, TAU / 6), color }))
  for (const s of [1, -1]) parts.push({ geo: cyl(r * 0.16, r * 0.16, 0.002, 14), pos: [0, s * r * 0.992, 0], color: '#f7efdc' })
  return mergeParts(parts)
}

/** 海星：五條圓鈍的腕足，中央隆起 */
const starfish = (color: string, spot: string) =>
  surface(50, 7, (u, v, out) => {
    const a = u * TAU
    const reach = 0.36 + 0.64 * Math.pow(Math.abs(Math.cos(a * 2.5)), 2.2)
    out.set(Math.cos(a) * v * reach, 0.24 * Math.sqrt(Math.max(0, 1 - v * v)) * (1 - v * 0.35), Math.sin(a) * v * reach)
  }, (u, v) => (Math.abs(Math.cos(u * TAU * 2.5)) > 0.96 && v > 0.1 && v < 0.85 ? spot : color))

/** 扇貝：放射狀肋紋的小扇面 */
const scallop = (color: string, rib: string) =>
  surface(26, 6, (u, v, out) => {
    const a = (0.5 - u) * 2.5
    const groove = 0.5 + 0.5 * Math.cos(u * 13 * TAU)
    const r = v * (1 + groove * 0.06) * (1 - 0.12 * (u * 2 - 1) ** 2)
    out.set(Math.sin(a) * r, Math.sin(v * Math.PI * 0.92) * 0.3 * Math.cos(a * 0.9) + groove * 0.035 * v, -0.5 + Math.cos(a) * r)
  }, (u) => (Math.round(u * 26) % 2 ? color : rib))

/** 螺貝：一圈圈變小的螺層 */
const conch = (color: string) =>
  mergeParts([0, 1, 2, 3, 4].map((i) => ({
    geo: orb(0.42 * Math.pow(0.68, i), 10, 7), pos: [0, 0.34 * Math.pow(0.74, i), -0.32 + [0, 0.36, 0.62, 0.82, 0.96][i]] as V3, color: i % 2 ? '#f3dcc0' : color,
  })))

/** 沿著岸線散落的海星、貝殼與螺：[海灣角度, 離岸距離, 種類, 大小, 顏色] */
const FINDS = [
  [3.36, 0.075, 0, 0.034, 0], [3.52, 0.1, 1, 0.021, 0], [3.66, 0.17, 2, 0.026, 0], [3.78, 0.09, 1, 0.018, 1], [3.9, 0.13, 0, 0.03, 1],
  [4.02, 0.08, 1, 0.022, 2], [4.22, 0.15, 2, 0.024, 1], [4.3, 0.1, 0, 0.026, 0], [3.44, 0.16, 1, 0.014, 2], [3.84, 0.2, 1, 0.015, 0],
] as const

function buildFinds() {
  const r = mulberry32(91)
  return FINDS.map(([a, off, kind, k, tone]) => {
    const d = bayRadius(a) + off
    const x = BAY.x + Math.cos(a) * d
    const z = BAY.z + Math.sin(a) * d
    const g = kind === 0
      ? starfish(['#f07a35', '#d9466a'][tone], ['#ffc07a', '#ffb0b8'][tone])
      : kind === 1 ? scallop(['#f3b8a4', '#f6dcae', '#e58f92'][tone], '#f8ead8') : conch(['#dd9258', '#c97a6a'][tone % 2])
    // 螺貝側躺給人看，正對鏡頭時只會像一顆球
    const yaw = kind === 2 ? 1.1 + r() * 0.9 : r() * TAU
    return place(g, [x, summerHeight(x, z) - 0.002, z], [0.08, yaw, 0], k)
  })
}

/** 岸邊與後方的圓石 */
const ROCKS = [[1.17, -0.06, 0.06], [1.09, -0.02, 0.036], [1.2, 0.06, 0.034], [-0.32, -1.14, 0.055], [-1.04, -0.62, 0.05], [1.12, 0.24, 0.04]] as const

function buildRocks(): Part[] {
  return ROCKS.map(([x, z, s], i) => {
    const geo = new THREE.IcosahedronGeometry(1, 3)
    const p = geo.attributes.position
    for (let k = 0; k < p.count; k++) {
      const [a, b, c] = [p.getX(k), p.getY(k), p.getZ(k)]
      const f = 0.78 + 0.42 * noise2(a * 1.7 + b + i * 5, c * 1.7 - b * 0.8 + 3)
      p.setXYZ(k, a * f, b * f * 0.72, c * f)
    }
    geo.computeVertexNormals()
    return { geo, pos: [x, summerHeight(x, z) + s * 0.25, z] as V3, scale: [s, s, s] as V3, color: ['#93877a', '#a69a8a', '#857b72'][i % 3] }
  })
}

/** 門口通往前方的木棧板 */
function buildPlanks(): Part[] {
  const r = mulberry32(12)
  const parts: Part[] = []
  for (let z = 0.45; z < 1.08; z += 0.066) {
    const x = pathX(z)
    const yaw = -Math.atan((pathX(z + 0.01) - pathX(z - 0.01)) / 0.02) * 0.7
    const [pos, [pitch, , roll]] = rest(x, z, yaw, 0.17, 0.05, 0.004)
    parts.push({
      geo: box(0.175 + r() * 0.025, 0.013, 0.048), pos: [x + (r() - 0.5) * 0.012, pos[1], z],
      rot: [pitch, yaw + (r() - 0.5) * 0.12, roll + (r() - 0.5) * 0.03], color: `hsl(${28 + r() * 8}, ${32 + r() * 10}%, ${46 + r() * 10}%)`,
    })
  }
  return parts
}

const ground = (x: number, z: number, lift = 0): V3 => [x, summerHeight(x, z) + lift, z]
const PARASOL: V3 = ground(-0.87, 0.78)

/** 讓底面約 w×d 的物件順著沙面傾斜，四腳才都踩得到地 */
function rest(x: number, z: number, yaw: number, w: number, d: number, lift = 0): [V3, V3] {
  const [c, s] = [Math.cos(yaw), Math.sin(yaw)]
  const at = (u: number, v: number) => summerHeight(x + u * c + v * s, z - u * s + v * c)
  const [e0, e1, f0, f1] = [at(-w / 2, 0), at(w / 2, 0), at(0, -d / 2), at(0, d / 2)]
  return [[x, (e0 + e1 + f0 + f1) / 4 + lift, z], [-Math.atan((f1 - f0) / d), yaw, Math.atan((e1 - e0) / w)]]
}

function buildProps() {
  const parasol = buildParasol()
  const shade: [V3, V3] = [[PARASOL[0], PARASOL[1] + 0.39, PARASOL[2]], [0.06, 0, -0.07]]
  const solid = finish([
    ...buildPalmSolids(),
    ...buildFlowers(),
    ...buildFinds(),
    mergeParts([...buildRocks(), ...buildPlanks()]),
    place(buildCastle(), ground(SNOWMAN.x, SNOWMAN.z, -0.006), [0, 0.12, 0]),
    place(buildBucket(), ground(0.245, 0.77, -0.002), [0, 0.3, 0]),
    place(parasol.pole, ...shade),
    place(buildLounger(), ...rest(-0.69, 0.83, 0.2, 0.124, 0.24, -0.002)),
    ...buildTowel().map((g) => place(g, ...rest(-0.2, 1.08, 0.22, 0.13, 0.22, 0.004))),
    place(buildSurfboard(), ground(0.165, 0.4, -0.03), [-0.1, 0.42, -0.07]),
    place(buildBall(0.066), ground(0.37, 0.52, 0.063), [0.5, 0.4, 0.6]),
  ])
  return { solid, canopy: place(parasol.canopy, ...shade) }
}

/* ---------------------------------------------------------------- 小船 */

const BOAT = { x: 0.97, z: 0.66, yaw: 0.35 }

function buildBoat() {
  const L = 0.13
  const wide = (v: number) => 0.045 * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(v * 2 - 0.85) / 1.15, 2.6)), 0.75)
  const rim = (v: number) => 0.03 + 0.022 * (v * 2 - 1) ** 2
  const hull = surface(16, 22, (u, v, out) => {
    const a = -Math.PI * u
    const w = wide(v)
    out.set((v * 2 - 1) * L, rim(v) + Math.sin(a) * (rim(v) + 0.014) * Math.min(1, w / 0.03), Math.cos(a) * w)
  }, (u) => (u < 0.13 || u > 0.87 ? '#fbf1dc' : u < 0.27 || u > 0.73 ? '#e0463c' : '#a8693a'), true)
  /** 船尾板，封住船殼後端的開口 */
  const transom = surface(16, 1, (u, v, out) => {
    const y = rim(0) - Math.sin(Math.PI * u) * (rim(0) + 0.014) * Math.min(1, wide(0) / 0.03)
    out.set(-L, y + (rim(0) - y) * v, Math.cos(Math.PI * u) * wide(0))
  }, () => '#c4823f')
  const deck = surface(4, 22, (u, v, out) => {
    out.set((v * 2 - 1) * L, rim(v) - 0.008, (u * 2 - 1) * wide(v) * 0.98)
  }, (_u, v) => (Math.floor(v * 22) % 2 ? '#c08a50' : '#ab7540'), true)
  /** 三角帆，中間被風吹鼓 */
  const sail = (x0: number, x1: number, y0: number, h: number, tone: (v: number) => string) =>
    surface(8, 14, (u, v, out) => out.set(x0 + (x1 - x0) * u * (1 - v), y0 + h * v, Math.sin(u * Math.PI) * 0.022 * (1 - v) + 0.002), (_u, v) => tone(v), true)
  const solid = mergeParts([
    { geo: cyl(0.0032, 0.0045, 0.25, 8), pos: [0.018, 0.15, 0], color: '#8a5a30' },
    { geo: cyl(0.0028, 0.0028, 0.12, 6), pos: [-0.042, 0.063, 0], rot: [0, 0, Math.PI / 2], color: '#8a5a30' },
    { geo: box(0.02, 0.008, 0.066), pos: [-0.07, 0.03, 0], color: '#d9a55f' },
    { geo: box(0.032, 0.018, 0.0025), pos: [0.0, 0.268, 0], color: '#ffc93f' },
  ])
  return finish([
    hull, transom, deck, solid,
    sail(0.012, -0.1, 0.07, 0.185, (v) => (v > 0.3 && v < 0.52 ? '#e0463c' : '#fbf1dc')),
    sail(0.026, 0.112, 0.068, 0.165, (v) => (v < 0.25 ? '#23a3b5' : '#fbf1dc')),
  ])
}

/* ---------------------------------------------------------------- 螃蟹 */

const CRAB = { x: 0.17, z: 1.09, span: 0.035, yaw: 0.12 }
/** 橫走路線兩端的高度與傾角，途中線性內插 */
const [CRAB_A, CRAB_B] = [-1, 1].map((s) => {
  const [p, r] = rest(CRAB.x + s * CRAB.span, CRAB.z, CRAB.yaw, 0.15, 0.04, -0.006)
  return { y: p[1], pitch: r[0], roll: r[2] }
})

/** 主角小螃蟹：面向 +Z，螯另外建模才能揮動 */
function buildCrab() {
  const red = '#dc3b26'
  const deep = '#b52a1b'
  const parts: Part[] = [
    { geo: orb(0.042, 24, 16), pos: [0, 0.04, 0], scale: [1.12, 0.72, 0.84], color: red },
    { geo: orb(0.038, 20, 12), pos: [0, 0.032, 0.004], scale: [1.06, 0.6, 0.86], color: '#f3a06a' },
  ]
  for (const [x, z] of [[-0.02, -0.008], [0.016, -0.014], [0.0, 0.004]]) parts.push({ geo: orb(0.0045, 8, 6), pos: [x, 0.0675, z], scale: [1, 0.5, 1], color: '#f58a5a' })
  for (const s of [1, -1]) {
    parts.push({ geo: cyl(0.0035, 0.0045, 0.028, 8), pos: [s * 0.016, 0.076, 0.018], color: red })
    parts.push({ geo: orb(0.0115, 14, 10), pos: [s * 0.016, 0.093, 0.019], color: '#fdf8ec' })
    parts.push({ geo: orb(0.0062, 10, 8), pos: [s * 0.0145, 0.094, 0.0265], color: '#17130f' })
    parts.push({ geo: orb(0.0055, 8, 6), pos: [s * 0.03, 0.043, 0.0285], scale: [1.2, 0.7, 0.5], color: '#ff9a86' })
    // 兩節式的步足，往外撐開後踩在沙上
    for (let i = 0; i < 3; i++) {
      const z = -0.018 + i * 0.016
      parts.push({ geo: cyl(0.0042, 0.0038, 0.032, 6), pos: [s * 0.053, 0.034, z], rot: [0, 0, s * -1.0], color: deep })
      parts.push({ geo: cyl(0.0036, 0.0014, 0.038, 6), pos: [s * 0.071, 0.0235, z], rot: [0, 0, s * 0.42], color: red })
    }
  }
  // 微笑
  for (let i = -3; i <= 3; i++) parts.push({ geo: orb(0.0022, 6, 5), pos: [i * 0.0042, 0.036 + i * i * 0.0007, 0.0375 - i * i * 0.00022], color: '#5c140c' })
  const claw = mergeParts([
    { geo: cyl(0.005, 0.006, 0.034, 8), pos: [0.01, 0.012, 0], rot: [0, 0, -0.7], color: deep },
    { geo: orb(0.0165, 14, 10), pos: [0.024, 0.034, 0], scale: [0.95, 1.1, 0.7], color: red },
    { geo: new THREE.ConeGeometry(0.0085, 0.028, 8), pos: [0.016, 0.055, 0], rot: [0, 0, -0.18], scale: [1, 1, 0.75], color: red },
    { geo: new THREE.ConeGeometry(0.0065, 0.024, 8), pos: [0.0335, 0.0515, 0], rot: [0, 0, 0.12], scale: [1, 1, 0.75], color: '#f0573d' },
  ])
  return { body: mergeParts(parts), claw }
}

/* ---------------------------------------------------------------- 會動的東西 */

function Movers() {
  const geo = useMemo(() => ({ boat: buildBoat(), crab: buildCrab() }), [])
  const boat = useRef<THREE.Group>(null!)
  const crab = useRef<THREE.Group>(null!)
  const left = useRef<THREE.Mesh>(null!)
  const right = useRef<THREE.Mesh>(null!)
  const reduced = useMemo(() => matchMedia('(prefers-reduced-motion: reduce)'), [])

  useFrame(({ clock }) => {
    const t = reduced.matches ? 2 : clock.elapsedTime
    TIME.value = t
    boat.current.position.y = SEA + swell(BOAT.x, BOAT.z, t)
    boat.current.rotation.z = Math.sin(t * 0.9) * 0.05
    boat.current.rotation.x = Math.sin(t * 1.15 + 1) * 0.06
    // 走走停停：把正弦波壓平兩端，像在左右張望
    const s = Math.sin(t * 0.55)
    const walk = s * (1.5 - 0.5 * s * s)
    const speed = Math.abs(Math.cos(t * 0.55)) * (1 - s * s)
    const c = crab.current
    c.position.x = CRAB.x + walk * CRAB.span
    const k = walk * 0.5 + 0.5
    c.position.y = CRAB_A.y + (CRAB_B.y - CRAB_A.y) * k + Math.abs(Math.sin(t * 9)) * 0.003 * speed
    c.rotation.x = CRAB_A.pitch + (CRAB_B.pitch - CRAB_A.pitch) * k
    c.rotation.z = CRAB_A.roll + (CRAB_B.roll - CRAB_A.roll) * k + Math.sin(t * 9) * 0.05 * speed
    const wave = Math.max(0, Math.sin(t * 0.8 + 1)) * Math.sin(t * 6) * 0.22
    left.current.rotation.z = 0.05 + wave
    right.current.rotation.z = 0.05 - wave * 0.6
  })

  return (
    <>
      <group ref={boat} position={[BOAT.x, SEA, BOAT.z]} rotation-y={BOAT.yaw}>
        <mesh geometry={geo.boat} material={clothMaterial} receiveShadow />
      </group>
      <group ref={crab} position={[CRAB.x, CRAB_A.y, CRAB.z]} rotation={[0, CRAB.yaw, 0, 'YXZ']}>
        <mesh geometry={geo.crab.body} material={paintedMaterial} receiveShadow />
        <group position={[0.036, 0.042, 0.016]}>
          <mesh ref={right} geometry={geo.crab.claw} material={paintedMaterial} />
        </group>
        {/* 左螯用旋轉而非鏡射，避免面向翻轉 */}
        <group position={[-0.036, 0.042, 0.016]} rotation-y={Math.PI}>
          <mesh ref={left} geometry={geo.crab.claw} material={paintedMaterial} />
        </group>
      </group>
    </>
  )
}

/* ---------------------------------------------------------------- 小屋裝飾 */

/** 小屋區域座標：救生圈、窗上的條紋遮陽篷、花台與門楣上的海星 */
function buildCabinDecor() {
  const parts: Part[] = []
  const ring: V3 = [-0.342, 0.255, FRONT + 0.017]
  for (let i = 0; i < 8; i++)
    parts.push({ geo: new THREE.TorusGeometry(0.043, 0.0135, 10, 6, TAU / 8), pos: ring, rot: [0, 0, (i / 8) * TAU + TAU / 16], color: i % 2 ? '#fbf1dc' : '#e8433a' })
  parts.push({ geo: new THREE.TorusGeometry(0.0585, 0.002, 6, 32), pos: ring, color: '#d9b779' })
  parts.push({ geo: cyl(0.003, 0.003, 0.03, 6), pos: [ring[0], 0.314, FRONT + 0.013], rot: [Math.PI / 2, 0, 0], color: '#6d412a' })
  // 遮陽篷
  for (let i = 0; i < 9; i++) {
    const x = 0.18 + (i - 4) * 0.031
    const color = i % 2 ? '#fbf1dc' : '#ef5b4c'
    parts.push({ geo: box(0.031, 0.006, 0.1), pos: [x, 0.392, FRONT + 0.046], rot: [0.42, 0, 0], color })
    parts.push({ geo: cyl(0.0155, 0.0155, 0.005, 14), pos: [x, 0.369, FRONT + 0.091], rot: [Math.PI / 2, 0, 0], scale: [1, 1, 0.9], color })
  }
  // 花台
  parts.push({ geo: box(0.21, 0.036, 0.046), pos: [0.18, 0.124, FRONT + 0.03], color: '#c98046' })
  parts.push({ geo: box(0.196, 0.006, 0.034), pos: [0.18, 0.142, FRONT + 0.03], color: '#4a3020' })
  const r = mulberry32(17)
  for (let i = 0; i < 24; i++)
    parts.push({ geo: orb(0.012, 6, 5), pos: [0.09 + (i / 23) * 0.18, 0.15 + r() * 0.012, FRONT + 0.022 + r() * 0.03], rot: [r() * 2, r() * 3, r()], scale: [1.4, 0.4, 0.7], color: r() > 0.5 ? '#4f8f3a' : '#74a944' })
  const list = [mergeParts(parts)]
  for (let i = 0; i < 6; i++) {
    const f: Part[] = []
    hibiscus(f, PETALS[i % 4], 0.0088)
    list.push(place(mergeParts(f), [0.098 + i * 0.033, 0.167 + (i % 2) * 0.007, FRONT + 0.05], [-0.25, (r() - 0.5) * 0.6, r()]))
  }
  list.push(place(starfish('#f07a35', '#ffc07a'), [-0.17, 0.425, FRONT + 0.002], [Math.PI / 2, 0, 0], 0.036))
  return finish(list)
}

/* ---------------------------------------------------------------- 場景 */

/** 夏：艷陽下的海灘小屋、椰子樹與小螃蟹 */
export function Summer({ settings }: { settings: Settings }) {
  const pairs = Math.round(settings.branches / 19)
  const leaves = useMemo(() => buildLeaves(pairs), [pairs])
  useEffect(() => () => leaves.dispose(), [leaves])
  const plants = useMemo(
    () => ({ bushes: buildBushes(Math.round(settings.branches * 0.5)), grass: buildGrass(Math.round(settings.branches * 0.42)) }),
    [settings.branches],
  )
  const geo = useMemo(() => ({ props: buildProps(), decor: buildCabinDecor(), leaf: broadLeaf(), tuft: grassTuft() }), [])

  return (
    <>
      <Ground height={summerHeight} material={sandMaterial} paint={paint} />
      <Sea />
      <Cabin bufferScale={settings.bufferScale} look={LOOK}>
        <mesh geometry={geo.decor} material={paintedMaterial} castShadow receiveShadow />
      </Cabin>
      <mesh geometry={geo.props.solid} material={paintedMaterial} castShadow receiveShadow />
      <mesh geometry={geo.props.canopy} material={clothMaterial} castShadow receiveShadow />
      <mesh geometry={leaves} material={leafMaterial} castShadow receiveShadow />
      <Instances matrices={plants.bushes} geometry={geo.leaf} material={bladeMaterial} tint />
      <Instances matrices={plants.grass} geometry={geo.tuft} material={bladeMaterial} />
      <Movers />
      <Drift count={settings.flakes} bufferScale={settings.bufferScale} kind={DRIFT} />
    </>
  )
}
