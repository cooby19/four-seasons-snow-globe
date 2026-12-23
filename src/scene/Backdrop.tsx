import { useFrame } from '@react-three/fiber'
import { useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import type { Theme } from '../lib/season'
import { mulberry32 } from '../lib/random'
import { TABLE_Y } from '../lib/layout'
import { woodTexture } from '../lib/textures'

const skyFrag = /* glsl */ `
varying vec3 vDir;
uniform vec3 uTop, uBottom, uHaze, uFar, uNear, uSunDir, uSunCol; uniform float uClouds;
float h1(float n){ return fract(sin(n * 91.345) * 47453.5453); }
float ridge(float a, float f, float seed){
  float x = a * f; float i = floor(x); float t = fract(x);
  float h = .45 + .55 * h1(i + seed);
  #if SHAPE == 0
    return h * (1. - abs(t - .5) * 2.);
  #else
    float h2 = .45 + .55 * h1(mod(i + 1., f) + seed);
    return mix(h, h2, t * t * (3. - 2. * t));
  #endif
}
float vn(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  // x 方向週期 24，環繞一圈無接縫
  #define H(o) h1(mod(i.x + o.x, 24.) + (i.y + o.y) * 57.)
  return mix(mix(H(vec2(0,0)), H(vec2(1,0)), f.x), mix(H(vec2(0,1)), H(vec2(1,1)), f.x), f.y);
}
void main(){
  vec3 d = normalize(vDir);
  float y = d.y;
  vec3 c = mix(uBottom, uTop, smoothstep(-.02,.55,y));
  c += uHaze * exp(-pow((y + .02) / .09, 2.));
  float a = atan(d.z, d.x) / 6.2831853 + .5;
  float sd = max(dot(d, uSunDir), 0.);
  c += uSunCol * (pow(sd, 6.) * .45 + pow(sd, 60.));
  if (uClouds > 0.) {
    float n = vn(vec2(a * 24., y * 9.)) * .65 + vn(vec2(a * 48., y * 21. + 5.)) * .35;
    float m = smoothstep(.5, .85, n) * smoothstep(.02, .16, y) * (1. - smoothstep(.5, .8, y));
    c = mix(c, uBottom * 1.12 + uSunCol * .25 + .04, m * uClouds);
  }
  // 失焦的遠景剪影（週期為整數，環繞一圈無接縫）
  #if SHAPE == 0
    float t1 = -.06 + ridge(a, 46., 3.) * .15;
    float t2 = -.09 + ridge(a, 72., 17.) * .12;
  #elif SHAPE == 1
    float t1 = -.05 + ridge(a, 13., 3.) * .13;
    float t2 = -.07 + ridge(a, 21., 17.) * .09;
  #else
    float t1 = .012;
    float t2 = -.05;
  #endif
  c = mix(c, uFar, 1. - smoothstep(t1 - .03, t1 + .035, y));
  c = mix(c, uNear, 1. - smoothstep(t2 - .025, t2 + .03, y));
  gl_FragColor = vec4(c, 1.);
}`

const SHAPE = { pine: 0, hill: 1, sea: 2 }

function Sky({ sky }: { sky: Theme['sky'] }) {
  const { uniforms, defines } = useMemo(() => {
    const v = (c: number[] = [0, 0, 0]) => ({ value: new THREE.Vector3(...c) })
    return {
      defines: { SHAPE: SHAPE[sky.shape] },
      uniforms: {
        uTop: v(sky.top), uBottom: v(sky.bottom), uHaze: v(sky.haze), uFar: v(sky.far), uNear: v(sky.near),
        uSunDir: { value: new THREE.Vector3(...(sky.sun?.dir ?? [0, 1, 0])).normalize() },
        uSunCol: v(sky.sun?.color), uClouds: { value: sky.clouds },
      },
    }
  }, [sky])
  return (
    <mesh renderOrder={-10} frustumCulled={false}>
      <sphereGeometry args={[45, 48, 32]} />
      <shaderMaterial
        uniforms={uniforms}
        defines={defines}
        side={THREE.BackSide}
        depthWrite={false}
        vertexShader="varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }"
        fragmentShader={skyFrag}
      />
    </mesh>
  )
}

/** 遠處的散景光斑，以面向鏡頭的圓片呈現 */
function Bokeh({ palette, strength, count = 90 }: Theme['bokeh'] & { count?: number }) {
  const mat = useRef<THREE.ShaderMaterial>(null!)
  const geo = useMemo(() => {
    const r = mulberry32(12)
    const g = new THREE.InstancedBufferGeometry()
    const quad = new THREE.PlaneGeometry(1, 1)
    g.index = quad.index
    g.setAttribute('position', quad.attributes.position)
    const off = new Float32Array(count * 4)
    const col = new Float32Array(count * 4)
    const c = new THREE.Color()
    for (let i = 0; i < count; i++) {
      const a = r() * Math.PI * 2
      const d = 15 + r() * 11
      off.set([Math.cos(a) * d, -1.1 + Math.pow(r(), 1.6) * 8, Math.sin(a) * d, 0.35 + r() * 0.85], i * 4)
      c.set(palette[Math.floor(r() * palette.length)])
      const k = (0.12 + r() * 0.34) * strength
      col.set([c.r * k, c.g * k, c.b * k, r() * 6.28], i * 4)
    }
    g.setAttribute('aOff', new THREE.InstancedBufferAttribute(off, 4))
    g.setAttribute('aCol', new THREE.InstancedBufferAttribute(col, 4))
    g.instanceCount = count
    return g
  }, [count, palette, strength])
  const uniforms = useMemo(() => ({ uTime: { value: 0 } }), [])
  useFrame(({ clock }) => {
    mat.current.uniforms.uTime.value = clock.elapsedTime
  })
  return (
    <mesh geometry={geo} frustumCulled={false} renderOrder={-5}>
      <shaderMaterial
        ref={mat}
        uniforms={uniforms}
        transparent
        depthWrite={false}
        blending={THREE.AdditiveBlending}
        vertexShader={`
          attribute vec4 aOff; attribute vec4 aCol; varying vec2 vUv; varying vec3 vC; uniform float uTime;
          void main(){
            vUv = position.xy * 2.;
            vC = aCol.rgb * (.72 + .28 * sin(uTime * .6 + aCol.w));
            vec4 mv = modelViewMatrix * vec4(aOff.xyz, 1.);
            mv.xy += position.xy * aOff.w;
            gl_Position = projectionMatrix * mv;
          }`}
        fragmentShader={`
          varying vec2 vUv; varying vec3 vC;
          void main(){
            float r = length(vUv);
            float disc = 1. - smoothstep(.86, 1., r);
            gl_FragColor = vec4(vC * disc * (.6 + .5 * smoothstep(.45, .92, r)), 1.);
          }`}
      />
    </mesh>
  )
}

function Table({ table }: { table: Theme['table'] }) {
  const mat = useMemo(() => {
    const map = woodTexture(8, 1024, 4, 22, 17)
    map.repeat.set(5, 5)
    const m = new THREE.MeshStandardMaterial({ map, bumpMap: map, bumpScale: 0.6, roughness: 0.42, metalness: 0 })
    m.onBeforeCompile = (s) => {
      s.uniforms.uGlow = { value: new THREE.Vector3(...table.glow) }
      s.uniforms.uFade = { value: new THREE.Vector3(...table.fade) }
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vT;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvT = (modelMatrix * vec4(position,1.)).xz;')
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vT; uniform vec3 uGlow, uFade;')
        .replace(
          '#include <opaque_fragment>',
          `float tr = length(vT);
          // 底座接觸陰影
          outgoingLight *= mix(.12, 1., smoothstep(1.5, 2.25, tr));
          // 球內暖光灑在桌面的光暈
          outgoingLight += diffuseColor.rgb * uGlow * .5 * exp(-pow((tr - 2.0) / .75, 2.));
          // 邊緣沒入背景
          outgoingLight = mix(outgoingLight, uFade, smoothstep(4.5, 13., tr));
          #include <opaque_fragment>`,
        )
    }
    return m
  }, [table])
  const ref = useRef<THREE.Mesh>(null!)
  useLayoutEffect(() => () => {
    mat.map?.dispose()
    mat.dispose()
  }, [mat])
  return (
    <mesh ref={ref} position-y={TABLE_Y} rotation-x={-Math.PI / 2} material={mat} receiveShadow>
      <circleGeometry args={[20, 64]} />
    </mesh>
  )
}

/** 切換季節時由外層以 key 重建 */
export function Backdrop({ theme }: { theme: Theme }) {
  return (
    <>
      <Sky sky={theme.sky} />
      <Bokeh {...theme.bokeh} />
      <Table table={theme.table} />
    </>
  )
}
