import { useThree } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { mulberry32 } from '../lib/random'
import type { RGB, Theme } from '../lib/season'

const glsl = (c: RGB) => `vec3(${c.map((v) => v.toFixed(4)).join(',')})`

/**
 * 程式產生的室內環境：大窗、側光與燈火，顏色隨季節改變。
 * 立方體貼圖給玻璃做銳利反射，PMREM 版本給一般材質做環境光。
 */
export function useSeasonEnvironment(theme: Theme['env']) {
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)

  const { cube, pmrem } = useMemo(() => {
    const env = new THREE.Scene()
    const trash: { dispose(): void }[] = []
    const add = (g: THREE.BufferGeometry, m: THREE.Material, p: THREE.Vector3Tuple, look = true) => {
      const mesh = new THREE.Mesh(g, m)
      mesh.position.set(...p)
      if (look) mesh.lookAt(0, 0, 0)
      env.add(mesh)
      trash.push(g, m)
      return mesh
    }
    const glow = (c: string, k: number) =>
      new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k), side: THREE.DoubleSide })

    add(
      new THREE.SphereGeometry(40, 32, 24),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        vertexShader: 'varying vec3 d; void main(){ d = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
        fragmentShader: `varying vec3 d; void main(){
          float y = normalize(d).y;
          vec3 c = mix(${glsl(theme.horizon)}, ${glsl(theme.top)}, smoothstep(-.05,.75,y));
          c = mix(${glsl(theme.floor)}, c, smoothstep(-.22,.02,y));
          gl_FragColor = vec4(c,1.); }`,
      }),
      [0, 0, 0],
      false,
    )
    // 左前方的四格大窗
    const pane = new THREE.PlaneGeometry(2.3, 3)
    const win = new THREE.Group()
    const cool = glow(...theme.window)
    for (const [x, y] of [[-1.3, 1.7], [1.3, 1.7], [-1.3, -1.7], [1.3, -1.7]]) {
      const m = new THREE.Mesh(pane, cool)
      m.position.set(x, y, 0)
      win.add(m)
    }
    win.position.set(-11, 8.5, 8)
    win.lookAt(0, 0, 0)
    env.add(win)
    trash.push(pane, cool)
    // 右後方細長側光、右側暖色壁爐光
    add(new THREE.PlaneGeometry(1.2, 9), glow(...theme.strip), [12, 5, -8])
    add(new THREE.PlaneGeometry(5, 2), glow(...theme.hearth), [13, -0.5, 6])
    // 小燈火
    const r = mulberry32(21)
    const dot = new THREE.SphereGeometry(0.16, 8, 6)
    const warm = glow(...theme.dots)
    for (let i = 0; i < 46; i++) {
      const a = (i / 46) * Math.PI * 2
      add(dot, warm, [Math.cos(a) * 14, 2.6 + Math.sin(a * 5) * 0.9 + r() * 0.5, Math.sin(a) * 14], false)
    }

    const cube = new THREE.WebGLCubeRenderTarget(512, {
      type: THREE.HalfFloatType,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
    })
    const cam = new THREE.CubeCamera(0.1, 100, cube)
    cam.update(gl, env)
    const gen = new THREE.PMREMGenerator(gl)
    const pmrem = gen.fromCubemap(cube.texture)
    gen.dispose()
    trash.forEach((t) => t.dispose())
    return { cube, pmrem }
  }, [gl, theme])

  useEffect(() => {
    scene.environment = pmrem.texture
    scene.environmentIntensity = theme.intensity
    return () => {
      scene.environment = null
      cube.dispose()
      pmrem.dispose()
    }
  }, [scene, cube, pmrem, theme])

  return cube.texture
}
