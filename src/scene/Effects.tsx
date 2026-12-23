import { useFrame } from '@react-three/fiber'
import { Bloom, DepthOfField, EffectComposer, Noise, ToneMapping, Vignette } from '@react-three/postprocessing'
import { BlendFunction, ToneMappingMode, type DepthOfFieldEffect } from 'postprocessing'
import { useMemo, useRef } from 'react'
import * as THREE from 'three'
import type { Settings } from '../lib/quality'
import { TARGET } from './CameraRig'

/** 後製：景深 → 泛光 → 色調映射 → 暗角 → 極細顆粒（消除夜空色帶） */
export function Effects({ settings }: { settings: Settings }) {
  // 對焦在小屋與聖誕樹的正面，隨視角更新
  const focus = useMemo(() => new THREE.Vector3(), [])
  const dof = useRef<DepthOfFieldEffect>(null)
  useFrame(({ camera }) => {
    focus.copy(camera.position).sub(TARGET).setLength(0.7).add(TARGET)
    // effect 內部持有自己的向量副本，必須每幀寫入
    dof.current?.target?.copy(focus)
  })

  return (
    <EffectComposer multisampling={settings.edgeSamples} frameBufferType={THREE.HalfFloatType}>
      <>
        {settings.dof && (
          <DepthOfField ref={dof} target={focus} worldFocusRange={4.6} bokehScale={3.2} resolutionScale={settings.dofScale} />
        )}
      </>
      <Bloom mipmapBlur intensity={0.85} luminanceThreshold={0.9} luminanceSmoothing={0.25} radius={0.72} />
      <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
      <Vignette offset={0.22} darkness={0.6} />
      <Noise premultiply blendFunction={BlendFunction.SOFT_LIGHT} opacity={0.12} />
    </EffectComposer>
  )
}
