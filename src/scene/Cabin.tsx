import { useFrame } from '@react-three/fiber'
import { useMemo, useRef, type ReactNode } from 'react'
import * as THREE from 'three'
import { CABIN, GROUND_Y } from '../lib/layout'
import { mergeParts, pillow, sag, type Part } from '../lib/geometry'
import { mulberry32 } from '../lib/random'
import { brickTexture, windowTexture } from '../lib/textures'
import { Bulbs, Wire } from './Bulbs'
import { metalMaterial, paintedMaterial, snowMaterial } from './materials'

const { w: W, d: D, h: H, rise: P } = CABIN
/** 小屋區域座標的尺寸：屋頂斜角、斜面長度、屋脊高度、正面牆的 z */
export const THETA = Math.atan(P / (W / 2))
export const SLOPE = W / 2 / Math.cos(THETA) + 0.15
export const RIDGE = H + P + 0.045
export const FRONT = D / 2 + 0.045

const WARM = ['#ffb44d', '#ffc66e', '#ff9d3c']

/** 小屋的季節裝扮。必須是模組層級的常數，避免每次 render 重建。 */
export type CabinLook = {
  /** 原木的 [色相, 飽和度%, 亮度%]，會自動加入少量變化 */
  logs: [number, number, number]
  door: string
  shutters: string
  /** 'snow' 為積雪、花圈與冰柱；給顏色陣列則鋪上木瓦 */
  roof: 'snow' | string[]
  /** 屋簷燈串的顏色與亮度 */
  bulbs: { palette: string[]; intensity: number }
  /** 窗光亮度倍率 */
  glow: number
  smoke: boolean
}

export const WINTER_LOOK: CabinLook = {
  logs: [24, 50, 29.5], door: '#8a1f1c', shutters: '#2c5a44', roof: 'snow',
  bulbs: { palette: WARM, intensity: 6 }, glow: 1, smoke: true,
}

/** 層層相疊的木瓦屋頂 */
function buildShingles(colors: string[]) {
  const r = mulberry32(61)
  const c = new THREE.Color()
  const parts: Part[] = []
  const rows = 9
  const cols = 13
  const depth = D + 0.27
  const step = (SLOPE + 0.01) / rows
  for (const s of [1, -1]) {
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j <= cols; j++) {
        // 奇數排錯開半片
        const z0 = Math.max(-depth / 2, -depth / 2 + ((j - (i % 2 ? 0.5 : 0)) * depth) / cols)
        const z1 = Math.min(depth / 2, -depth / 2 + ((j + 1 - (i % 2 ? 0.5 : 0)) * depth) / cols)
        if (z1 - z0 < 0.01) continue
        const u = (i + 0.5) * step + (r() - 0.5) * 0.008
        const lift = 0.027
        c.set(colors[Math.floor(r() * colors.length)]).offsetHSL(0, 0, (r() - 0.5) * 0.05)
        parts.push({
          geo: new THREE.BoxGeometry(step * 1.3, 0.013, z1 - z0 - 0.005),
          pos: [s * (Math.cos(THETA) * u + Math.sin(THETA) * lift), RIDGE - Math.sin(THETA) * u + Math.cos(THETA) * lift, (z0 + z1) / 2],
          rot: [0, 0, -s * (THETA - 0.09)],
          color: `#${c.getHexString()}`,
        })
      }
    }
    parts.push({
      geo: new THREE.BoxGeometry(0.085, 0.016, depth + 0.01),
      pos: [s * 0.024, RIDGE + 0.027, 0],
      rot: [0, 0, -s * THETA],
      color: colors[0],
    })
  }
  parts.push({ geo: new THREE.BoxGeometry(0.175, 0.03, 0.155), pos: [0.2, 1.095, -0.16], color: '#6f5f58' })
  return mergeParts(parts)
}

function buildWood({ logs: [hue, sat, light], door, shutters, roof }: CabinLook) {
  const r = mulberry32(5)
  const parts: Part[] = []
  const box = (s: [number, number, number], pos: Part['pos'], color: string, rot?: Part['rot']) =>
    parts.push({ geo: new THREE.BoxGeometry(...s), pos, rot, color })
  const brown = () => `hsl(${hue - 4 + r() * 8}, ${sat - 6 + r() * 12}%, ${light - 4.5 + r() * 9}%)`
  const log = (len: number, pos: Part['pos'], alongX: boolean) =>
    parts.push({
      geo: new THREE.CylinderGeometry(0.046, 0.046, len, 10),
      pos,
      rot: alongX ? [0, 0, Math.PI / 2] : [Math.PI / 2, 0, 0],
      color: brown(),
    })

  for (let i = 0; i < 11; i++) {
    const y = 0.035 + i * 0.084
    const width = y < H ? W + 0.13 : W * (1 - (y - H) / P) - 0.04
    if (width > 0.06) {
      log(width, [0, y, D / 2], true)
      log(width, [0, y, -D / 2], true)
    }
    // 最上層側牆原木會頂出屋頂；冬天有積雪蓋住，木瓦屋頂則省略
    if (y < (roof === 'snow' ? H : H - 0.05)) {
      log(D + 0.13, [W / 2, y + 0.04, 0], false)
      log(D + 0.13, [-W / 2, y + 0.04, 0], false)
    }
  }
  // 屋頂板與山牆封簷板
  for (const s of [1, -1]) {
    const cx = s * Math.cos(THETA) * SLOPE * 0.5
    const cy = RIDGE - Math.sin(THETA) * SLOPE * 0.5
    box([SLOPE, 0.028, D + 0.24], [cx, cy, 0], '#3b2417', [0, 0, -s * THETA])
    for (const z of [1, -1]) box([SLOPE, 0.06, 0.022], [cx, cy - 0.012, z * (D / 2 + 0.125)], '#6d412a', [0, 0, -s * THETA])
  }
  // 門
  const panel = `#${new THREE.Color(door).multiplyScalar(0.62).getHexString()}`
  const dx = -0.17
  box([0.2, 0.36, 0.03], [dx, 0.18, FRONT], '#e4ddd0')
  box([0.155, 0.325, 0.035], [dx, 0.165, FRONT + 0.006], door)
  for (const [px, py] of [[-0.035, 0.08], [0.035, 0.08]] as const) box([0.05, 0.09, 0.01], [dx + px, py, FRONT + 0.024], panel)
  box([0.26, 0.035, 0.13], [dx, 0.012, FRONT + 0.06], '#4a3022')
  // 窗框、窗櫺、百葉窗
  const frame = (x: number, y: number, s: number, place: (a: number, b: number, c: number) => Part['pos'], side: boolean) => {
    const b = (bw: number, bh: number, ox: number, oy: number, t = 0.03) =>
      box(side ? [t, bh, bw] : [bw, bh, t], place(x + ox, y + oy, 0.012), '#efe7d8')
    b(s + 0.045, 0.024, 0, s / 2 + 0.006)
    b(s + 0.06, 0.026, 0, -s / 2 - 0.006, 0.055)
    b(0.024, s, s / 2 + 0.006, 0)
    b(0.024, s, -s / 2 - 0.006, 0)
    b(0.011, s, 0, 0, 0.018)
    b(s, 0.011, 0, 0, 0.018)
    for (const k of [1, -1]) {
      const sh = [0.062, s + 0.02] as const
      box(side ? [0.018, sh[1], sh[0]] : [sh[0], sh[1], 0.018], place(x + k * (s / 2 + 0.055), y, 0.004), shutters)
    }
  }
  frame(0.18, 0.25, 0.17, (a, b, c) => [a, b, FRONT + c], false)
  frame(0, 0.25, 0.17, (a, b, c) => [W / 2 + 0.045 + c, b, -a], true)
  frame(0, 0.25, 0.17, (a, b, c) => [-W / 2 - 0.045 - c, b, a], true)
  parts.push({ geo: new THREE.TorusGeometry(0.066, 0.014, 8, 28), pos: [0, 0.635, FRONT], color: '#efe7d8' })
  box([0.012, 0.13, 0.014], [0, 0.635, FRONT + 0.006], '#efe7d8')
  box([0.13, 0.012, 0.014], [0, 0.635, FRONT + 0.006], '#efe7d8')
  return mergeParts(parts)
}

function buildSnow() {
  const parts: Part[] = []
  for (const s of [1, -1]) {
    const L = SLOPE + 0.03
    const lift = 0.012
    parts.push({
      geo: pillow(L, D + 0.29, 0.082, s + 3, 36, 36),
      pos: [
        s * (Math.cos(THETA) * L * 0.5 + Math.sin(THETA) * lift),
        RIDGE - Math.sin(THETA) * L * 0.5 + Math.cos(THETA) * lift,
        0,
      ],
      rot: [0, 0, -s * THETA],
    })
  }
  parts.push({ geo: new THREE.CapsuleGeometry(0.052, D + 0.16, 6, 14), pos: [0, RIDGE + 0.02, 0], rot: [Math.PI / 2, 0, 0] })
  parts.push({ geo: pillow(0.24, 0.07, 0.035, 9, 14, 8), pos: [0.18, 0.166, FRONT + 0.022] })
  parts.push({ geo: pillow(0.07, 0.24, 0.035, 8, 8, 14), pos: [W / 2 + 0.067, 0.166, 0] })
  parts.push({ geo: pillow(0.07, 0.24, 0.035, 8, 8, 14), pos: [-W / 2 - 0.067, 0.166, 0] })
  parts.push({ geo: pillow(0.21, 0.19, 0.06, 7, 14, 14), pos: [0.2, 1.085, -0.16] })
  return mergeParts(parts)
}

function buildGlow() {
  return mergeParts([
    { geo: new THREE.PlaneGeometry(0.17, 0.17), pos: [0.18, 0.25, FRONT + 0.006] },
    { geo: new THREE.PlaneGeometry(0.17, 0.17), pos: [W / 2 + 0.051, 0.25, 0], rot: [0, Math.PI / 2, 0] },
    { geo: new THREE.PlaneGeometry(0.17, 0.17), pos: [-W / 2 - 0.051, 0.25, 0], rot: [0, -Math.PI / 2, 0] },
    { geo: new THREE.CircleGeometry(0.066, 28), pos: [0, 0.635, FRONT + 0.002] },
    { geo: new THREE.PlaneGeometry(0.07, 0.06), pos: [-0.17, 0.27, FRONT + 0.026] },
  ])
}

function buildWreath() {
  const r = mulberry32(77)
  const parts: Part[] = []
  for (let i = 0; i < 70; i++) {
    const a = (i / 70) * Math.PI * 2
    parts.push({
      geo: new THREE.ConeGeometry(0.008, 0.036, 4),
      pos: [Math.cos(a) * 0.04 + (r() - 0.5) * 0.012, Math.sin(a) * 0.04 + (r() - 0.5) * 0.012, r() * 0.014],
      rot: [(r() - 0.5) * 1.6, 0, a + (r() - 0.5) * 1.6],
      color: r() > 0.5 ? '#2a6b46' : '#1c4d33',
    })
  }
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + 0.3
    parts.push({ geo: new THREE.SphereGeometry(0.0075, 8, 6), pos: [Math.cos(a) * 0.04, Math.sin(a) * 0.04, 0.02], color: '#d0261f' })
  }
  for (const s of [1, -1])
    parts.push({ geo: new THREE.SphereGeometry(0.012, 8, 6), pos: [s * 0.012, -0.042, 0.022], scale: [1.4, 0.8, 0.6], color: '#d0261f' })
  return mergeParts(parts)
}

function buildIcicles() {
  const r = mulberry32(13)
  const parts: Part[] = []
  for (const s of [1, -1]) {
    const ex = s * Math.cos(THETA) * SLOPE
    const ey = RIDGE - Math.sin(THETA) * SLOPE - 0.012
    for (let i = 0; i < 24; i++) {
      const len = 0.025 + Math.pow(r(), 2) * 0.085
      parts.push({
        geo: new THREE.ConeGeometry(0.006 + r() * 0.004, len, 6),
        pos: [ex, ey - len / 2, -D / 2 - 0.1 + (i / 23) * (D + 0.2)],
        rot: [Math.PI, 0, 0],
      })
    }
  }
  return mergeParts(parts)
}

/** 煙囪炊煙：幾個緩慢上升、放大並淡出的柔邊圓點 */
function Smoke({ bufferScale }: { bufferScale: number }) {
  const mat = useRef<THREE.ShaderMaterial>(null!)
  const { geo, uniforms } = useMemo(() => {
    const n = 16
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3))
    geo.setAttribute('aT', new THREE.BufferAttribute(new Float32Array(n).map((_, i) => i / n), 1))
    return { geo, uniforms: { uTime: { value: 0 }, uPx: { value: 1 } } }
  }, [])
  useFrame(({ clock, gl, camera }) => {
    mat.current.uniforms.uTime.value = clock.elapsedTime
    mat.current.uniforms.uPx.value = (gl.domElement.height * bufferScale * (camera as THREE.PerspectiveCamera).projectionMatrix.elements[5]) / 2
  })
  return (
    <points geometry={geo} position={[0.2, 1.1, -0.16]} frustumCulled={false}>
      <shaderMaterial
        ref={mat}
        uniforms={uniforms}
        transparent
        depthWrite={false}
        vertexShader={`
          attribute float aT; uniform float uTime, uPx; varying float vA;
          void main(){
            float t = fract(aT + uTime * .045);
            vec3 p = vec3(sin(t * 5. + aT * 9.) * .05 * t + t * t * .1, t * .42, cos(t * 4. + aT * 7.) * .03 * t);
            vA = smoothstep(0., .15, t) * pow(1. - t, 1.6) * .17;
            vec4 mv = modelViewMatrix * vec4(p, 1.);
            gl_Position = projectionMatrix * mv;
            gl_PointSize = (.07 + t * .19) * uPx / -mv.z;
          }`}
        fragmentShader={`
          varying float vA;
          void main(){
            float r = length(gl_PointCoord - .5) * 2.;
            gl_FragColor = vec4(vec3(.42,.47,.58), vA * pow(max(0., 1. - r), 1.3));
          }`}
      />
    </points>
  )
}

/** children 會放在小屋的區域座標裡，方便各季掛上自己的裝飾 */
export function Cabin({ bufferScale, look = WINTER_LOOK, children }: { bufferScale: number; look?: CabinLook; children?: ReactNode }) {
  const winter = look.roof === 'snow'
  const g = useMemo(
    () => ({
      wood: buildWood(look),
      glow: buildGlow(),
      shingles: look.roof === 'snow' ? null : buildShingles(look.roof),
      winter: look.roof === 'snow' ? { snow: buildSnow(), wreath: buildWreath(), ice: buildIcicles() } : null,
    }),
    [look],
  )
  const tex = useMemo(() => ({ window: windowTexture(winter), brick: brickTexture() }), [winter])
  const lights = useMemo(() => {
    const z = D / 2 + 0.145
    const top = new THREE.Vector3(0, RIDGE - 0.035, z)
    const eave = (s: number, zz: number) =>
      new THREE.Vector3(s * (Math.cos(THETA) * SLOPE - 0.005), RIDGE - Math.sin(THETA) * SLOPE - 0.02, zz)
    const lines = [
      sag(top, eave(1, z), 9, 0.018),
      sag(top, eave(-1, z), 9, 0.018),
      sag(eave(1, z), eave(1, -z), 11, 0.03),
      sag(eave(-1, z), eave(-1, -z), 11, 0.03),
    ]
    const bulbs = lines.flatMap((l) => l.slice(1)).map((p) => p.clone().setY(p.y - 0.014))
    return { lines, bulbs }
  }, [])

  return (
    <group position={[CABIN.x, GROUND_Y, CABIN.z]} rotation-y={CABIN.rot}>
      <mesh geometry={g.wood} material={paintedMaterial} castShadow receiveShadow />
      <mesh position-y={H / 2}>
        <boxGeometry args={[W, H, D]} />
        <meshStandardMaterial color="#1c110b" roughness={1} />
      </mesh>
      <mesh geometry={g.glow}>
        <meshBasicMaterial map={tex.window} color={[2.1 * look.glow, 1.7 * look.glow, 1.3 * look.glow]} toneMapped={false} />
      </mesh>
      <mesh position={[0.2, 0.86, -0.16]} castShadow receiveShadow>
        <boxGeometry args={[0.14, 0.46, 0.12]} />
        <meshStandardMaterial map={tex.brick} roughness={0.92} />
      </mesh>
      {g.shingles && <mesh geometry={g.shingles} material={paintedMaterial} castShadow receiveShadow />}
      <mesh material={metalMaterial} position={[-0.11, 0.155, FRONT + 0.03]}>
        <sphereGeometry args={[0.009, 10, 8]} />
      </mesh>
      {g.winter && (
        <>
          <mesh geometry={g.winter.snow} material={snowMaterial} castShadow receiveShadow />
          <mesh geometry={g.winter.wreath} material={paintedMaterial} position={[-0.17, 0.2, FRONT + 0.028]} />
          <mesh geometry={g.winter.ice}>
            <meshStandardMaterial color="#cfe4ff" roughness={0.08} transparent opacity={0.72} />
          </mesh>
        </>
      )}
      {lights.lines.map((l, i) => (
        <Wire key={i} points={l} />
      ))}
      <Bulbs positions={lights.bulbs} palette={look.bulbs.palette} size={0.0105} intensity={look.bulbs.intensity} />
      {look.smoke && <Smoke bufferScale={bufferScale} />}
      {children}
    </group>
  )
}
