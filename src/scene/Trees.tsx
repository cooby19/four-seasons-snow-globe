import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { GROUND_Y, TREE, groundHeight } from '../lib/layout'
import { frond } from '../lib/geometry'
import { mulberry32 } from '../lib/random'
import { Bulbs, Wire } from './Bulbs'
import { metalMaterial, needleMaterial, snowMaterial } from './materials'

type Spec = { x: number; z: number; y: number; height: number; radius: number; branches: number; seed: number }

const profile = (h: number) => Math.pow(1 - h, 0.86) * (0.9 + 0.12 * Math.sin(h * 34))

/** 計算每根樹枝與枝上積雪的 instance 矩陣 */
function buildTree(s: Spec) {
  const r = mulberry32(s.seed)
  const branches: THREE.Matrix4[] = []
  const clumps: THREE.Matrix4[] = []
  const q = new THREE.Quaternion()
  const e = new THREE.Euler()
  const dir = new THREE.Vector3()
  for (let i = 0; i < s.branches; i++) {
    // 越靠下枝條越密
    const h = 1 - Math.sqrt(1 - (i + 0.5) / s.branches)
    const y = s.y + s.height * (0.1 + h * 0.86)
    const len = Math.max(0.055, s.radius * profile(h) * (0.82 + r() * 0.3))
    const yaw = i * 2.39996 + r() * 0.35
    const pitch = 0.36 - h * 0.85 + (r() - 0.5) * 0.22
    e.set(pitch, yaw, 0, 'YXZ')
    q.setFromEuler(e)
    const thick = Math.max(0.1, len * 0.72)
    branches.push(new THREE.Matrix4().compose(new THREE.Vector3(s.x, y, s.z), q, new THREE.Vector3(thick, thick, len)))
    if (i % 5 === 0 && h < 0.93) {
      dir.set(0, 0, len * (0.62 + r() * 0.24)).applyQuaternion(q)
      const k = (0.022 + r() * 0.03) * (1 - h * 0.45) * (s.height / 1.3)
      clumps.push(
        new THREE.Matrix4().compose(
          new THREE.Vector3(s.x + dir.x, y + dir.y + len * 0.07 + 0.006, s.z + dir.z),
          q,
          new THREE.Vector3(k * 1.15, k * 0.5, k * 1.7),
        ),
      )
    }
  }
  return { branches, clumps }
}

export function Instances({ matrices, geometry, material, tint = false }: {
  matrices: THREE.Matrix4[]
  geometry: THREE.BufferGeometry
  material: THREE.Material
  tint?: boolean
}) {
  const ref = useRef<THREE.InstancedMesh>(null!)
  useLayoutEffect(() => {
    const r = mulberry32(3)
    const c = new THREE.Color()
    matrices.forEach((m, i) => {
      ref.current.setMatrixAt(i, m)
      if (tint) ref.current.setColorAt(i, c.setHSL(0.36 + r() * 0.05, 0.12, 0.78 + r() * 0.2))
    })
    ref.current.instanceMatrix.needsUpdate = true
    ref.current.computeBoundingSphere()
  }, [matrices, tint])
  return (
    <instancedMesh
      key={matrices.length}
      ref={ref}
      args={[geometry, material, matrices.length]}
      castShadow
      receiveShadow
    />
  )
}

const PINES = [
  [-1.02, -0.6, 0.72], [-0.42, -0.98, 0.98], [0.2, -0.98, 1.16], [0.86, -0.72, 0.86], [1.18, -0.2, 0.5], [-1.24, -0.1, 0.46],
] as const

const LIGHTS = ['#ffc266', '#ffd08a', '#ff4a36', '#ffc266', '#5fd08a', '#ffb347', '#6aa8ff']

export function Trees({ branches, needles }: { branches: number; needles: number }) {
  const geo = useMemo(() => frond(needles), [needles])
  useEffect(() => () => geo.dispose(), [geo])
  const blob = useMemo(() => new THREE.IcosahedronGeometry(1, 2), [])
  const cone = useMemo(() => new THREE.ConeGeometry(1, 1, 14, 1, true), [])
  const ball = useMemo(() => new THREE.SphereGeometry(1, 20, 14), [])

  const { sticks, clumps, cores } = useMemo(() => {
    const specs: Spec[] = [
      { ...TREE, y: GROUND_Y, branches, seed: 1 },
      ...PINES.map(([x, z, height], i) => ({
        x, z, height, y: groundHeight(x, z) - 0.03, radius: height * 0.33, branches: Math.round(branches * 0.26), seed: i + 20,
      })),
    ]
    const built = specs.map(buildTree)
    return {
      sticks: built.flatMap((b) => b.branches),
      clumps: built.flatMap((b) => b.clumps),
      // 深色錐形樹心，避免從枝葉間看穿
      cores: specs.map((s) =>
        new THREE.Matrix4().compose(
          new THREE.Vector3(s.x, s.y + s.height * 0.5, s.z),
          new THREE.Quaternion(),
          new THREE.Vector3(s.radius * 0.5, s.height * 0.84, s.radius * 0.5),
        ),
      ),
    }
  }, [branches])

  const deco = useMemo(() => {
    const r = mulberry32(55)
    const at = (h: number, a: number, k: number) => {
      const rad = TREE.radius * profile(h) * k
      const y = GROUND_Y + TREE.height * (0.1 + h * 0.86) - rad * Math.sin(0.36 - h * 0.85) * 0.9
      return new THREE.Vector3(TREE.x + Math.cos(a) * rad, y, TREE.z + Math.sin(a) * rad)
    }
    const wire: THREE.Vector3[] = []
    const n = 150
    for (let i = 0; i <= n; i++) {
      const h = 0.03 + (1 - Math.sqrt(1 - i / n)) * 0.88
      wire.push(at(h, i * 0.325, 0.96))
    }
    const bulbs = wire.filter((_, i) => i % 1 === 0 && i < n)
    const balls = { gold: [] as THREE.Matrix4[], red: [] as THREE.Matrix4[] }
    for (let i = 0; i < 46; i++) {
      const h = 0.03 + (1 - Math.sqrt(1 - (i + 0.5) / 46)) * 0.82
      const p = at(h, i * 2.39996 + 0.5, 0.95)
      const s = (0.026 - h * 0.01) * (0.8 + r() * 0.4)
      p.y -= s * 0.8
      ;(i % 2 ? balls.gold : balls.red).push(new THREE.Matrix4().makeScale(s, s, s).setPosition(p))
    }
    return { wire, bulbs, balls }
  }, [])

  const star = useMemo(() => {
    const s = new THREE.Shape()
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + Math.PI / 2
      const r = i % 2 ? 0.032 : 0.078
      s[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r)
    }
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.008, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.012, bevelSegments: 2 })
    g.translate(0, 0, -0.004)
    return g
  }, [])

  const mats = useMemo(
    () => ({
      core: new THREE.MeshStandardMaterial({ color: '#071a12', roughness: 1 }),
      red: new THREE.MeshPhysicalMaterial({ color: '#b3141a', roughness: 0.18, metalness: 0.35, clearcoat: 1 }),
    }),
    [],
  )

  return (
    <>
      <Instances matrices={sticks} geometry={geo} material={needleMaterial} tint />
      <Instances matrices={clumps} geometry={blob} material={snowMaterial} />
      <Instances matrices={cores} geometry={cone} material={mats.core} />
      <Instances matrices={deco.balls.gold} geometry={ball} material={metalMaterial} />
      <Instances matrices={deco.balls.red} geometry={ball} material={mats.red} />
      <Wire points={deco.wire} radius={0.003} />
      <Bulbs positions={deco.bulbs} palette={LIGHTS} size={0.0098} intensity={6.5} />
      <mesh geometry={star} position={[TREE.x, GROUND_Y + TREE.height + 0.04, TREE.z]} rotation-y={0.2}>
        <meshStandardMaterial color="#ffd27a" emissive="#ffb03a" emissiveIntensity={2.4} roughness={0.3} metalness={0.4} />
      </mesh>
    </>
  )
}
