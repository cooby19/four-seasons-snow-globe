import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'

export const FOV = 28
const HALF = Math.tan(((FOV / 2) * Math.PI) / 180)
export const TARGET = new THREE.Vector3(0, -0.3, 0)

/** 依畫面比例計算能完整看到雪球的距離 */
const fitDistance = (aspect: number) => Math.max(2.2 / HALF, 1.82 / (HALF * aspect))

/** 拖曳旋轉、滾輪或雙指縮放、方向鍵與 +/- 鍵；閒置時緩慢自轉 */
export function CameraRig() {
  const camera = useThree((s) => s.camera)
  const gl = useThree((s) => s.gl)
  const clock = useThree((s) => s.clock)
  const size = useThree((s) => s.size)
  const fit = fitDistance(size.width / size.height)
  const lastFit = useRef(0)
  const idleAt = useRef(0)
  const reduced = useMemo(() => matchMedia('(prefers-reduced-motion: reduce)'), [])

  const controls = useMemo(() => {
    const c = new OrbitControls(camera)
    c.target.copy(TARGET)
    c.enablePan = false
    c.enableDamping = true
    c.dampingFactor = 0.06
    c.rotateSpeed = 0.75
    c.autoRotateSpeed = 0.45
    c.minPolarAngle = 0.55
    c.maxPolarAngle = 1.545
    return c
  }, [camera])

  // 旋轉手機或縮放視窗時，保留使用者目前的角度與縮放比例
  useLayoutEffect(() => {
    if (!lastFit.current) camera.position.setFromSphericalCoords(fit, 1.4, 0.16).add(TARGET)
    else camera.position.sub(TARGET).multiplyScalar(fit / lastFit.current).add(TARGET)
    camera.lookAt(TARGET)
    lastFit.current = fit
    controls.minDistance = fit * 0.55
    controls.maxDistance = fit * 1.35
  }, [camera, controls, fit])

  useEffect(() => {
    const el = gl.domElement
    const stage = el.closest<HTMLElement>('.stage')
    const pause = () => (idleAt.current = Infinity)
    const resume = () => (idleAt.current = clock.elapsedTime + 4)
    const sph = new THREE.Spherical()
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      sph.setFromVector3(camera.position.sub(TARGET))
      const step = 0.09
      let hit = true
      if (e.key === 'ArrowLeft') sph.theta -= step
      else if (e.key === 'ArrowRight') sph.theta += step
      else if (e.key === 'ArrowUp') sph.phi -= step
      else if (e.key === 'ArrowDown') sph.phi += step
      else if (e.key === '+' || e.key === '=') sph.radius *= 0.94
      else if (e.key === '-') sph.radius *= 1.06
      else hit = false
      sph.phi = THREE.MathUtils.clamp(sph.phi, controls.minPolarAngle, controls.maxPolarAngle)
      sph.radius = THREE.MathUtils.clamp(sph.radius, controls.minDistance, controls.maxDistance)
      camera.position.setFromSpherical(sph).add(TARGET)
      if (!hit) return
      e.preventDefault()
      resume()
    }
    controls.connect(el)
    controls.addEventListener('start', pause)
    controls.addEventListener('end', resume)
    stage?.addEventListener('keydown', onKey)
    return () => {
      controls.removeEventListener('start', pause)
      controls.removeEventListener('end', resume)
      stage?.removeEventListener('keydown', onKey)
      controls.dispose()
    }
  }, [camera, clock, controls, gl])

  useFrame((_, delta) => {
    controls.autoRotate = !reduced.matches && clock.elapsedTime > idleAt.current
    controls.update(Math.min(delta, 0.1))
  }, -1)

  return null
}
