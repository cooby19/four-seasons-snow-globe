import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { TABLE_Y } from '../lib/layout'
import { plaqueTexture, woodTexture } from '../lib/textures'
import { metalMaterial } from './materials'

/** 車製胡桃木底座、黃銅飾環與銘牌 */
export function Base({ text }: { text: string }) {
  const { body, wood } = useMemo(() => {
    const B = TABLE_Y
    const pts: [number, number][] = [
      [0, B], [1.6, B], [1.635, B + 0.02], [1.64, B + 0.07], [1.61, B + 0.1], [1.56, B + 0.115],
      [1.52, B + 0.15], [1.44, B + 0.52], [1.46, B + 0.55], [1.475, B + 0.6], [1.46, B + 0.65],
      [1.42, B + 0.68], [1.36, B + 0.69], [1.3, B + 0.67], [1.24, B + 0.6],
    ]
    const body = new THREE.LatheGeometry(pts.map((p) => new THREE.Vector2(...p)), 128)
    const map = woodTexture(31, 512, 1, 18, 19)
    map.repeat.set(4, 1)
    const wood = new THREE.MeshPhysicalMaterial({ map, roughness: 0.42, clearcoat: 0.8, clearcoatRoughness: 0.16 })
    return { body, wood }
  }, [])
  const plaque = useMemo(
    () => new THREE.MeshStandardMaterial({ map: plaqueTexture(text), metalness: 0.75, roughness: 0.34, side: THREE.DoubleSide }),
    [text],
  )
  useEffect(() => () => {
    plaque.map?.dispose()
    plaque.dispose()
  }, [plaque])
  const y0 = TABLE_Y + 0.2
  const y1 = TABLE_Y + 0.46
  const rAt = (y: number) => 1.52 - ((y - TABLE_Y - 0.15) / 0.37) * 0.08 + 0.008
  const arc = 0.86
  return (
    <>
      <mesh geometry={body} material={wood} castShadow receiveShadow />
      <mesh material={metalMaterial} position-y={TABLE_Y + 0.6} rotation-x={Math.PI / 2}>
        <torusGeometry args={[1.472, 0.022, 12, 160]} />
      </mesh>
      <mesh material={metalMaterial} position-y={TABLE_Y + 0.12} rotation-x={Math.PI / 2}>
        <torusGeometry args={[1.555, 0.016, 12, 160]} />
      </mesh>
      <mesh material={plaque} position-y={(y0 + y1) / 2}>
        <cylinderGeometry args={[rAt(y1), rAt(y0), y1 - y0, 48, 1, true, -arc / 2, arc]} />
      </mesh>
    </>
  )
}
