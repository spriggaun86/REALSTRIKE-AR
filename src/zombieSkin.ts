import * as THREE from "three";

/**
 * Turns the flat cartoon colours of the zombie models into dead, grimy ones:
 * drained colour, mottled rot and dried blood painted in the shader.
 */
const cache = new Map<string, THREE.MeshStandardMaterial>();

const NOISE = `
varying vec3 vRest;
uniform float uSeed;
float hash(vec3 p){ return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
float noise(vec3 p){
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
`;

export function rot(source: THREE.Material, geometry: THREE.BufferGeometry, variant: number): THREE.Material {
  if (!(source instanceof THREE.MeshStandardMaterial)) return source;
  geometry.computeBoundingBox();
  const size = geometry.boundingBox!.getSize(new THREE.Vector3());
  const scale = 1 / Math.max(size.x, size.y, size.z, 0.0001);
  const key = `${source.uuid}:${variant}:${scale.toFixed(4)}`;
  let material = cache.get(key);
  if (material) return material;
  material = source.clone();
  material.metalness = 0;
  material.roughness = 0.92;
  material.onBeforeCompile = shader => {
    shader.uniforms.uScale = { value: scale };
    shader.uniforms.uSeed = { value: variant * 7.3 };
    shader.vertexShader = "varying vec3 vRest;\nuniform float uScale;\n" + shader.vertexShader
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvRest = position * uScale;");
    shader.fragmentShader = NOISE + shader.fragmentShader.replace("#include <color_fragment>", `#include <color_fragment>
      float grey = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(grey) * vec3(0.86, 0.93, 0.78), 0.55);
      float mottle = noise(vRest * 18.0 + uSeed) * 0.65 + noise(vRest * 55.0 + uSeed) * 0.35;
      diffuseColor.rgb *= 0.55 + 0.65 * mottle;
      float blood = smoothstep(0.62, 0.74, noise(vRest * 8.0 + uSeed + 19.0) * 0.8 + noise(vRest * 40.0) * 0.2);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.13, 0.008, 0.004), blood);`);
  };
  material.customProgramCacheKey = () => "realstrike-rot";
  cache.set(key, material);
  return material;
}
