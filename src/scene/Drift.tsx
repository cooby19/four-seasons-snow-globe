import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { GLOBE_R, GROUND_Y, groundHeight, restHeight } from '../lib/layout'
import { mulberry32 } from '../lib/random'
import { TIERS } from '../lib/quality'
import { shake } from '../lib/shake'
import { WARM_LIGHTS } from './Lights'

const R = GLOBE_R * 0.965
const MAX = TIERS.high.flakes

/** 飄落物的種類。必須是模組層級的常數，避免每次 render 重置模擬。 */
export type DriftKind = {
  shape: 'flake' | 'petal' | 'leaf' | 'bubble'
  /** 佔畫質等級雪花數量的比例 */
  share: number
  /** [最小半徑, 隨機增加量] */
  size: [number, number]
  /** [基本下落速度, 隨尺寸增加的速度]；負值會往上飄 */
  fall: [number, number]
  /** 線性色彩，每片隨機挑一色 */
  palette: [number, number, number][]
  /** 暖色燈光照亮的程度 */
  warm: number
  /** 停留的地面高度，預設為雪地 */
  ground?: (x: number, z: number) => number
}

export const SNOW: DriftKind = {
  shape: 'flake', share: 1, size: [0.006, 0.011], fall: [0.085, 6], palette: [[0.44, 0.56, 0.82]], warm: 1,
}

/** 每種形狀的輪廓：q 為 -1..1 的座標，輸出遮罩 m 並可調整顏色 c */
const SHAPE_GLSL = {
  flake: `
    float r = length(q);
    float a = atan(q.y, q.x);
    float edge = 1. - .14 * (1. - vSoft) * (.5 + .5 * cos(a * 6.));
    float m = 1. - smoothstep(mix(.25, .55, vSoft) * edge, edge, r);`,
  petal: `
    q = tumble(q);
    // 上寬下窄、頂端帶缺口的櫻花瓣
    float w = .66 * sqrt(max(0., 1. - q.y * q.y)) * (1. + .32 * q.y);
    float d = max(abs(q.x) - w, q.y - .95 + .34 * exp(-q.x * q.x * 55.));
    float m = 1. - smoothstep(-.12 - .4 * vSoft, .02, d);
    c *= mix(vec3(1.), vec3(.95, .62, .72), smoothstep(.1, -.9, q.y));`,
  leaf: `
    q = tumble(q);
    // 五裂的楓葉，外加葉柄
    float a = atan(q.x, q.y);
    float lobe = pow(abs(cos(a * 2.5)), 1.4) * (.74 + .26 * cos(a));
    float d = length(q) - (.3 + .66 * lobe + .035 * cos(a * 25.));
    d = min(d, max(abs(q.x) - .035, max(q.y, -.85 - q.y)));
    float m = 1. - smoothstep(-.08 - .4 * vSoft, .03, d);
    c *= .78 + .4 * smoothstep(0., .1, abs(sin(a * 2.5)) * length(q));`,
  bubble: `
    float r = length(q);
    float rim = smoothstep(.55, .93, r) * (1. - smoothstep(.93, 1., r));
    float spot = smoothstep(.2, .0, length(q - vec2(-.38, -.42))) + .5 * smoothstep(.13, .0, length(q - vec2(.42, .4)));
    float a = atan(q.y, q.x);
    c = mix(c, .55 + .4 * cos(a * 2. + vSpin + vec3(0., 2.1, 4.2)), .4) + spot;
    float m = min(1., rim * .75 + spot + .05 * (1. - smoothstep(.9, 1., r)));`,
} satisfies Record<DriftKind['shape'], string>

/**
 * 飄落物模擬：把球內當成裝滿液體，雪花、花瓣、落葉或泡泡會被「流場」拖著走。
 * 搖晃會給流場一股衝量、漩渦與亂流，之後隨時間平息，再緩緩落下（泡泡則往上飄）。
 * 切換種類時由外層以 key 重建。
 */
export function Drift({ count: budget, bufferScale, kind = SNOW }: { count: number; bufferScale: number; kind?: DriftKind }) {
  const count = Math.round(budget * kind.share)
  const rises = kind.shape === 'bubble'
  const spins = kind.shape === 'petal' || kind.shape === 'leaf'
  const ground = kind.ground ?? groundHeight
  const mat = useRef<THREE.ShaderMaterial>(null!)

  // 一律配置最大數量，切換畫質只改變啟用的數量，飛舞中的雪花才不會重置
  const sim = useMemo(() => {
    const count = Math.round(MAX * kind.share)
    const r = mulberry32(2024)
    const p = new Float32Array(count * 4) // xyz + 淡入淡出
    const v = new Float32Array(count * 3)
    const size = new Float32Array(count)
    const rest = new Float32Array(count) // >0：停在地面的剩餘秒數；0：飄落中
    const seed = new Float32Array(count)
    for (let i = 0; i < count; i++) {
      const y = GROUND_Y + r() * (R - GROUND_Y - 0.05)
      const rad = Math.sqrt(Math.max(0, R * R - y * y)) * Math.sqrt(r()) * 0.97
      const a = r() * Math.PI * 2
      p.set([Math.cos(a) * rad, y, Math.sin(a) * rad, 1], i * 4)
      size[i] = kind.size[0] + Math.pow(r(), 3) * kind.size[1]
      seed[i] = r() * 6.283
      // 一開始就讓約六成的雪花躺在地上，保持平靜的小雪
      if (rises) {
        // 大部分泡泡先隱藏待命，陸續從地面冒出
        if (r() < 0.6) spawnLow(p, i, r, ground), (rest[i] = r() * 20)
      } else if (r() < 0.6) {
        const g = Math.sqrt(r()) * 1.3
        p.set([Math.cos(a) * g, restHeight(Math.cos(a) * g, Math.sin(a) * g, ground), Math.sin(a) * g, 1], i * 4)
        rest[i] = 1 + r() * 28
      }
    }
    const geo = new THREE.BufferGeometry()
    const pos = new THREE.BufferAttribute(p, 4).setUsage(THREE.DynamicDrawUsage)
    geo.setAttribute('aP', pos)
    // three 需要 position 屬性才能決定繪製數量
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3))
    geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1))
    // 種子與顏色決定個體差異；翻滾角度只有花瓣與落葉需要每幀更新
    const spin = new Float32Array(count).map((_, i) => seed[i] * 3)
    const spinAttr = new THREE.BufferAttribute(spin, 1).setUsage(THREE.DynamicDrawUsage)
    const col = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) col.set(kind.palette[Math.floor(seed[i] * 997) % kind.palette.length], i * 3)
    geo.setAttribute('aSpin', spinAttr)
    geo.setAttribute('aCol', new THREE.BufferAttribute(col, 3))
    return { r, p, v, size, rest, seed, geo, pos, spin, spinAttr }
  }, [kind, rises, ground])
  useEffect(() => () => sim.geo.dispose(), [sim])
  const active = useRef(count)
  useEffect(() => {
    // 新啟用的雪花從透明淡入
    for (let i = active.current; i < count; i++) {
      sim.p[i * 4 + 3] = 0
      sim.rest[i] = 0
    }
    active.current = count
    sim.geo.setDrawRange(0, count)
  }, [sim, count])

  const flow = useRef({ x: 0, y: 0, z: 0, swirl: 0, turb: 0, seen: shake.id })

  const uniforms = useMemo(
    () => ({
      uPx: { value: 1 },
      uFocus: { value: 8 },
      uWarm: { value: kind.warm },
      uW: { value: Object.values(WARM_LIGHTS).map((a) => new THREE.Vector3(...a)) },
    }),
    [kind],
  )

  useFrame(({ clock, gl, camera }, delta) => {
    const dt = Math.min(delta, 1 / 24)
    const t = clock.elapsedTime
    const f = flow.current
    const { p, v, rest, seed, spin, r } = sim

    if (f.seen !== shake.id) {
      f.seen = shake.id
      const k = shake.strength
      f.x = THREE.MathUtils.clamp(f.x + shake.dir.x * 1.9 * k, -2.4, 2.4)
      f.y = THREE.MathUtils.clamp(f.y + (0.7 + shake.dir.y * 0.5) * k, -1.2, 1.8)
      f.z = THREE.MathUtils.clamp(f.z + shake.dir.z * 1.9 * k, -2.4, 2.4)
      f.swirl = THREE.MathUtils.clamp(f.swirl + (shake.dir.x >= 0 ? 1.5 : -1.5) * k, -3, 3)
      f.turb = Math.min(1.5, f.turb + 0.95 * k)
      for (let i = 0; i < count; i++) {
        if (rest[i] > 0 && r() < 0.6 + 0.4 * k) {
          rest[i] = 0
          p[i * 4 + 3] = 1
          v[i * 3 + 1] = 0.7 + r() * 2.1 * k
        }
      }
    }
    const fast = Math.exp(-dt * 1.7)
    f.x *= fast
    f.y *= fast
    f.z *= fast
    f.swirl *= Math.exp(-dt * 0.42)
    f.turb *= Math.exp(-dt * 0.34)

    const follow = 1 - Math.exp(-dt * 3.2)
    const amb = 0.035 + f.turb * 0.62
    for (let i = 0; i < count; i++) {
      const a = i * 4
      const b = i * 3
      if (rest[i] > 0) {
        rest[i] -= dt
        if (rises) {
          if (rest[i] < 0) rest[i] = 0
          continue
        }
        if (rest[i] < 0.8) p[a + 3] = Math.max(0, rest[i] / 0.8)
        if (rest[i] <= 0) {
          // 從上方重新飄落
          const y = 0.35 + r() * (R - 0.45)
          const rad = Math.sqrt(R * R - y * y) * Math.sqrt(r()) * 0.95
          const ang = r() * 6.283
          p[a] = Math.cos(ang) * rad
          p[a + 1] = y
          p[a + 2] = Math.sin(ang) * rad
          p[a + 3] = 0
          v[b] = v[b + 1] = v[b + 2] = 0
          rest[i] = 0
        }
        continue
      }
      let x = p[a]
      let y = p[a + 1]
      let z = p[a + 2]
      const s = seed[i]
      const fall = kind.fall[0] + (sim.size[i] - kind.size[0]) * kind.fall[1] + (s * 0.006)
      const ux = f.x - z * f.swirl + amb * (Math.sin(y * 3.7 + t * 1.1 + s) + Math.sin(z * 5.1 - t * 0.8))
      const uz = f.z + x * f.swirl + amb * (Math.sin(x * 4.3 - t * 0.9 + s) + Math.sin(y * 4.7 + t * 1.2))
      const uy = f.y + f.turb * 0.62 * (Math.sin(x * 3.3 + t * 0.9) + Math.sin(z * 3.9 - t * 1.1 + s) * 0.9 + 0.25) - fall
      v[b] += (ux - v[b]) * follow
      v[b + 1] += (uy - v[b + 1]) * follow
      v[b + 2] += (uz - v[b + 2]) * follow
      x += v[b] * dt
      y += v[b + 1] * dt
      z += v[b + 2] * dt

      const d2 = x * x + y * y + z * z
      if (rises && d2 > R * R && y > 0.2 && f.turb < 0.35) {
        // 碰到玻璃頂就破掉，過一會兒再從地面冒出
        spawnLow(p, i, r, ground)
        v[b] = v[b + 1] = v[b + 2] = 0
        rest[i] = 1 + r() * 16
        continue
      }
      if (d2 > R * R) {
        const d = Math.sqrt(d2)
        const nx = x / d
        const ny = y / d
        const nz = z / d
        x = nx * R
        y = ny * R
        z = nz * R
        const vn = v[b] * nx + v[b + 1] * ny + v[b + 2] * nz
        if (vn > 0) {
          v[b] -= vn * nx * 1.3
          v[b + 1] -= vn * ny * 1.3
          v[b + 2] -= vn * nz * 1.3
        }
      }
      if (y < 0.55) {
        const h = restHeight(x, z, ground)
        const depth = h - y
        // 深度過大代表從側面飄進屋內，交給深度遮擋即可，不要瞬移到屋頂
        if (depth > 0 && (depth < 0.12 || y < GROUND_Y)) {
          y = h
          if (rises) v[b + 1] = Math.abs(v[b + 1]) * 0.5
          else if (f.turb > 0.35) v[b + 1] = Math.abs(v[b + 1]) * 0.5 + r() * f.turb * 0.9
          else {
            rest[i] = 5 + r() * 24
            v[b] = v[b + 1] = v[b + 2] = 0
          }
        }
      }
      // 飄得越快翻得越快；停下後保持當時的角度
      if (spins) spin[i] += dt * (1.1 + s * 0.25 + Math.min(6, Math.abs(v[b]) + Math.abs(v[b + 1]) + Math.abs(v[b + 2])) * 2)
      p[a] = x
      p[a + 1] = y
      p[a + 2] = z
      if (p[a + 3] < 1) p[a + 3] = Math.min(1, p[a + 3] + dt * 1.2)
    }
    sim.pos.needsUpdate = true
    if (spins) sim.spinAttr.needsUpdate = true

    const u = mat.current.uniforms
    u.uPx.value = (gl.domElement.height * bufferScale * camera.projectionMatrix.elements[5]) / 2
    u.uFocus.value = camera.position.length() - 0.5
  })

  return (
    <points geometry={sim.geo} frustumCulled={false} renderOrder={5}>
      <shaderMaterial
        ref={mat}
        uniforms={uniforms}
        transparent
        depthWrite={false}
        vertexShader={/* glsl */ `
          attribute vec4 aP; attribute float aSize, aSpin; attribute vec3 aCol;
          uniform float uPx, uFocus, uWarm; uniform vec3 uW[4];
          varying vec3 vCol; varying float vA, vSoft, vSpin;
          void main(){
            vec4 mv = modelViewMatrix * vec4(aP.xyz, 1.);
            gl_Position = projectionMatrix * mv;
            // 每片雪花自己的景深：離焦越遠越大越淡
            float coc = abs(-mv.z - uFocus) * .007;
            float s = aSize + coc;
            vA = aP.w * mix(.9, .22, smoothstep(0., .013, coc));
            vSoft = smoothstep(.0, .010, coc);
            float px = s * 2. * uPx / -mv.z;
            vA *= clamp(px / 1.6, .25, 1.);
            gl_PointSize = max(px, 1.6);
            vSpin = aSpin;
            vec3 c = aCol * (.85 + .35 * smoothstep(-.6, 1.2, aP.y));
            for (int i = 0; i < 4; i++) {
              vec3 d = aP.xyz - uW[i];
              c += uWarm * vec3(1., .52, .2) * .05 / (dot(d, d) + .05);
            }
            vCol = c;
          }`}
        fragmentShader={/* glsl */ `
          varying vec3 vCol; varying float vA, vSoft, vSpin;
          // 以旋轉加上單軸壓扁模擬薄片在空中翻滾
          vec2 tumble(vec2 q){
            float a = vSpin * .55, s = sin(a), k = cos(a);
            q = mat2(k, -s, s, k) * q;
            q.x /= .4 + .6 * abs(cos(vSpin));
            return q;
          }
          void main(){
            vec2 q = gl_PointCoord * 2. - 1.;
            vec3 c = vCol;
            ${SHAPE_GLSL[kind.shape]}
            if (m <= .003) discard;
            gl_FragColor = vec4(c, m * vA);
          }`}
      />
    </points>
  )
}

/** 把第 i 顆泡泡藏到地面附近待命 */
function spawnLow(p: Float32Array, i: number, r: () => number, ground: (x: number, z: number) => number) {
  const a = r() * Math.PI * 2
  const d = Math.sqrt(r()) * 1.2
  const x = Math.cos(a) * d
  const z = Math.sin(a) * d
  p.set([x, restHeight(x, z, ground) + 0.03, z, 0], i * 4)
}
