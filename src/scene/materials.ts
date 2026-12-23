import * as THREE from 'three'

/**
 * 雪的材質：細微起伏法線、亮粉般的閃爍、以及掠射角的冷色透光感。
 * 全場共用一份，減少 shader 編譯。
 */
export const snowMaterial = new THREE.MeshStandardMaterial({ color: '#e9f0fb', roughness: 0.86, metalness: 0 })
snowMaterial.onBeforeCompile = (s) => {
  s.vertexShader = s.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vSnowPos;')
    .replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      vec4 snowP = vec4(position, 1.0);
      #ifdef USE_INSTANCING
        snowP = instanceMatrix * snowP;
      #endif
      vSnowPos = (modelMatrix * snowP).xyz;`,
    )
  s.fragmentShader = s.fragmentShader
    .replace(
      '#include <common>',
      `#include <common>
      varying vec3 vSnowPos;
      float snowHash(vec3 p){ p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      float snowNoise(vec3 x){
        vec3 i = floor(x), f = fract(x); f = f*f*(3.-2.*f);
        return mix(mix(mix(snowHash(i),snowHash(i+vec3(1,0,0)),f.x),mix(snowHash(i+vec3(0,1,0)),snowHash(i+vec3(1,1,0)),f.x),f.y),
                   mix(mix(snowHash(i+vec3(0,0,1)),snowHash(i+vec3(1,0,1)),f.x),mix(snowHash(i+vec3(0,1,1)),snowHash(i+vec3(1,1,1)),f.x),f.y),f.z);
      }`,
    )
    .replace(
      '#include <normal_fragment_maps>',
      `#include <normal_fragment_maps>
      {
        vec3 q = vSnowPos * 26.;
        float n0 = snowNoise(q);
        vec3 g = vec3(snowNoise(q + vec3(.35,0,0)) - n0, snowNoise(q + vec3(0,.35,0)) - n0, snowNoise(q + vec3(0,0,.35)) - n0);
        normal = normalize(normal - (viewMatrix * vec4(g, 0.)).xyz * .42);
      }`,
    )
    .replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      {
        vec3 cell = floor(vSnowPos * 130.);
        float h = snowHash(cell);
        vec3 rd = normalize(vec3(snowHash(cell + 3.), snowHash(cell + 7.), snowHash(cell + 11.)) * 2. - 1.);
        vec3 vd = normalize(cameraPosition - vSnowPos);
        float glint = step(.965, h) * smoothstep(.93, 1., abs(dot(rd, vd)));
        totalEmissiveRadiance += vec3(.75, .87, 1.) * glint * 1.5;
        float rim = pow(1. - saturate(dot(normal, normalize(vViewPosition))), 3.);
        totalEmissiveRadiance += vec3(.05, .1, .2) * rim * .55;
      }`,
    )
}

/** 針葉：固定使用作者設定的法線，避免雙面翻轉造成雜斑。 */
export const needleMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, side: THREE.DoubleSide })
needleMaterial.onBeforeCompile = (s) => {
  s.fragmentShader = s.fragmentShader.replace(
    '#include <normal_fragment_maps>',
    '#include <normal_fragment_maps>\nnormal = normalize(vNormal);',
  )
}

export const paintedMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78 })
export const metalMaterial = new THREE.MeshStandardMaterial({ color: '#d9a54a', roughness: 0.24, metalness: 1 })

/** 跨季節共用、不隨場景卸載而釋放的材質 */
export const SHARED_MATERIALS = new Set<THREE.Material>([snowMaterial, needleMaterial, paintedMaterial, metalMaterial])
