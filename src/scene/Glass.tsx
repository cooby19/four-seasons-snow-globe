import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { GLOBE_R, LAYER } from '../lib/layout'
import type { Settings } from '../lib/quality'

const vert = /* glsl */ `
varying vec3 vW;
void main(){
  vec4 w = modelMatrix * vec4(position, 1.);
  vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`

const frag = /* glsl */ `
uniform sampler2D tScene; uniform sampler2D tDepth; uniform samplerCube tEnv;
uniform mat4 uVP; uniform vec3 uC; uniform float uR;
varying vec3 vW;

vec3 project(vec3 p){ vec4 c = uVP * vec4(p, 1.); return c.xyz / c.w * .5 + .5; }

// 光線從 P 進入折射率 ior 的球體，於球內前進後落在哪個畫面座標
vec2 refractUv(vec3 P, vec3 V, vec3 N, float ior, out vec3 dir, out float chord){
  dir = refract(V, N, 1. / ior);
  chord = -2. * dot(N, dir) * uR;
  return clamp(project(P + dir * chord * .62).xy, .001, .999);
}

void main(){
  vec3 V = normalize(vW - cameraPosition);
  vec3 N = normalize(vW - uC);
  float nv = clamp(-dot(N, V), 0., 1.);
  vec3 dir; float chord;
  vec2 uv = refractUv(vW, V, N, IOR, dir, chord);
  vec3 col;
  #ifdef DISPERSION
    vec3 d2; float c2;
    vec2 uvR = refractUv(vW, V, N, IOR - .0032, d2, c2);
    vec2 uvB = refractUv(vW, V, N, IOR + .004, d2, c2);
    col = vec3(texture2D(tScene, uvR).r, texture2D(tScene, uv).g, texture2D(tScene, uvB).b);
  #else
    col = texture2D(tScene, uv).rgb;
  #endif

  // 玻璃厚度的邊緣吸收
  float edge = pow(1. - nv, 2.6);
  col *= mix(vec3(1.), vec3(.50,.62,.80), edge);

  // 外表面反射 + 內壁（背面）反射，兩層疊出厚玻璃感
  float F = .04 + .96 * pow(1. - nv, 5.);
  vec3 refl = textureCube(tEnv, reflect(V, N)).rgb;
  vec3 Nb = normalize(vW + dir * chord - uC);
  vec3 back = textureCube(tEnv, reflect(dir, -Nb)).rgb;
  col = col * (1. - F) + refl * F * 1.15 + back * F * .35;
  col += vec3(.10,.17,.32) * pow(1. - nv, 7.) * .55;
  gl_FragColor = vec4(col, 1.);

  // 寫入「折射後看到的物體」深度，讓景深能正確作用在球內景物；
  // 不超過光線離開球體的位置，避免與後方桌面的深度測試衝突。
  float exitZ = project(vW + V * (2. * nv * uR)).z;
  gl_FragDepth = clamp(texture2D(tDepth, uv).r, gl_FragCoord.z, exitZ);
}`

/**
 * 真折射玻璃球。每一幀先把球內與背景畫進 HDR buffer，再由玻璃 shader 依司乃耳定律取樣。
 * 球內景物只會被畫一次，所以比一般 transmission 材質省一半以上的工作量。
 */
export function Glass({ env, settings, motion, scene: content }: {
  env: THREE.Texture
  settings: Settings
  /** 陰影是否需要更新（雪球正在晃動） */
  motion: { active: boolean }
  /** 目前球內的場景；改變時需重畫陰影 */
  scene: string
}) {
  const mesh = useRef<THREE.Mesh>(null!)
  const gl = useThree((s) => s.gl)
  const size = useThree((s) => s.size)
  const dpr = useThree((s) => s.viewport.dpr)
  const warmup = useRef(0)
  const center = useMemo(() => new THREE.Vector3(), [])

  const target = useMemo(() => {
    const t = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: settings.samples })
    t.depthTexture = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType)
    return t
  }, [settings.samples])
  useEffect(() => () => {
    target.depthTexture?.dispose()
    target.dispose()
  }, [target])
  useEffect(() => {
    const k = dpr * settings.bufferScale
    target.setSize(Math.max(4, Math.round(size.width * k)), Math.max(4, Math.round(size.height * k)))
  }, [target, size, dpr, settings.bufferScale])

  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: vert,
        fragmentShader: frag,
        defines: { IOR: '1.13', ...(settings.dispersion ? { DISPERSION: '' } : {}) },
        uniforms: {
          tScene: { value: null }, tDepth: { value: null }, tEnv: { value: env },
          uVP: { value: new THREE.Matrix4() }, uC: { value: new THREE.Vector3() }, uR: { value: GLOBE_R },
        },
      }),
    [env, settings.dispersion],
  )
  useEffect(() => () => material.dispose(), [material])

  // 陰影是靜態的：只在載入初期、切換畫質或季節與搖晃時更新
  useEffect(() => {
    gl.shadowMap.autoUpdate = false
    warmup.current = 0
  }, [gl, settings, content])

  // priority 0.5：晚於所有場景動畫（0），早於 EffectComposer（1）
  useFrame(({ scene, camera }) => {
    if (warmup.current < 20 || motion.active) {
      warmup.current++
      gl.shadowMap.needsUpdate = true
    }
    camera.updateMatrixWorld()
    scene.updateMatrixWorld()
    const u = material.uniforms
    u.tScene.value = target.texture
    u.tDepth.value = target.depthTexture
    u.uVP.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    u.uC.value.setFromMatrixPosition(mesh.current.matrixWorld)

    // 折射取樣點必定落在球體輪廓內，因此只需繪製雪球所在的矩形
    center.copy(u.uC.value)
    const d = camera.position.distanceTo(center)
    const half = (GLOBE_R / Math.sqrt(Math.max(0.5, d * d - GLOBE_R * GLOBE_R))) * 1.1
    center.project(camera)
    const e = camera.projectionMatrix.elements
    const { width, height } = target
    const x0 = Math.max(0, Math.floor((center.x - half * e[0] + 1) * 0.5 * width))
    const x1 = Math.min(width, Math.ceil((center.x + half * e[0] + 1) * 0.5 * width))
    const y0 = Math.max(0, Math.floor((center.y - half * e[5] + 1) * 0.5 * height))
    const y1 = Math.min(height, Math.ceil((center.y + half * e[5] + 1) * 0.5 * height))
    target.scissor.set(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0))
    target.scissorTest = true

    camera.layers.set(LAYER.OUTER)
    camera.layers.enable(LAYER.INNER)
    const prev = gl.getRenderTarget()
    const auto = gl.autoClear
    gl.autoClear = true
    gl.setRenderTarget(target)
    gl.render(scene, camera)
    gl.setRenderTarget(prev)
    gl.autoClear = auto

    // 主畫面：只畫外部物件與玻璃
    camera.layers.set(LAYER.OUTER)
    camera.layers.enable(LAYER.GLASS)
  }, 0.5)

  return (
    <mesh ref={mesh} material={material} renderOrder={10} onUpdate={(m) => m.layers.set(LAYER.GLASS)}>
      <sphereGeometry args={[GLOBE_R, 96, 72]} />
    </mesh>
  )
}
