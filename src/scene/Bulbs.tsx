import { useFrame } from '@react-three/fiber'
import { useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'

type Props = {
  positions: THREE.Vector3[]
  palette: string[]
  size: number
  intensity?: number
}

/** 會各自閃爍的燈串燈泡（HDR 顏色，交給 Bloom 產生光暈） */
export function Bulbs({ positions, palette, size, intensity = 5 }: Props) {
  const ref = useRef<THREE.InstancedMesh>(null!)
  const base = useMemo(() => palette.map((c) => new THREE.Color(c)), [palette])
  const tmp = useMemo(() => new THREE.Color(), [])

  useLayoutEffect(() => {
    const m = new THREE.Matrix4()
    positions.forEach((p, i) => {
      m.makeScale(1, 1.35, 1).setPosition(p)
      ref.current.setMatrixAt(i, m)
      ref.current.setColorAt(i, base[i % base.length])
    })
    ref.current.instanceMatrix.needsUpdate = true
    ref.current.computeBoundingSphere()
  }, [positions, base])

  useFrame(({ clock }) => {
    const t = clock.elapsedTime
    const mesh = ref.current
    for (let i = 0; i < positions.length; i++) {
      const w = 0.5 + 0.5 * Math.sin(t * (0.7 + (i % 5) * 0.17) + i * 2.4)
      tmp.copy(base[i % base.length]).multiplyScalar(intensity * (0.3 + 0.7 * w * w))
      mesh.setColorAt(i, tmp)
    }
    mesh.instanceColor!.needsUpdate = true
  })

  return (
    <instancedMesh key={positions.length} ref={ref} args={[undefined, undefined, positions.length]}>
      <sphereGeometry args={[size, 10, 8]} />
      <meshBasicMaterial toneMapped={false} />
    </instancedMesh>
  )
}

export function Wire({ points, radius = 0.0035 }: { points: THREE.Vector3[]; radius?: number }) {
  const geo = useMemo(
    () => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), points.length * 4, radius, 4),
    [points, radius],
  )
  return (
    <mesh geometry={geo}>
      <meshStandardMaterial color="#0d1f17" roughness={0.8} />
    </mesh>
  )
}
