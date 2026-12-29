import * as THREE from "three";

export function createCloudLayer(altitude: number, index: number): THREE.Mesh {
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uCover: { value: 0.2 },
      uIndex: { value: index },
    },
    vertexShader: `
      varying vec2 vUv;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main(){
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `
      varying vec2 vUv;
      uniform float uTime; uniform float uCover; uniform float uIndex;
      #include <common>
      #include <logdepthbuf_pars_fragment>
      float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p){
        vec2 i = floor(p); vec2 f = fract(p);
        float a = hash(i); float b = hash(i + vec2(1.0, 0.0));
        float c = hash(i + vec2(0.0, 1.0)); float d = hash(i + vec2(1.0, 1.0));
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }
      void main(){
        vec2 uv = vUv * 6.0 + vec2(uTime * 0.01, uIndex);
        float n = noise(uv) * 0.6 + noise(uv * 2.3) * 0.4;
        float alpha = smoothstep(1.0 - uCover, 1.0, n) * 0.55 * uCover;
        gl_FragColor = vec4(vec3(0.92), alpha);
        #include <logdepthbuf_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(24000, 24000), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = altitude;
  mesh.frustumCulled = false;
  mesh.renderOrder = -5;
  return mesh;
}

export function createPrecip(count: number, volume: readonly [number, number, number]): THREE.Points {
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    positions[i * 3] = hash(i, 1);
    positions[i * 3 + 1] = hash(i, 2);
    positions[i * 3 + 2] = hash(i, 3);
    seeds[i] = hash(i, 4);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("aSeed", new THREE.BufferAttribute(seeds, 1));
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uOffset: { value: new THREE.Vector3() },
      uCamera: { value: new THREE.Vector3() },
      uVolume: { value: new THREE.Vector3(volume[0], volume[1], volume[2]) },
      uSnow: { value: 0 },
    },
    vertexShader: `
      attribute float aSeed;
      uniform float uTime; uniform vec3 uOffset; uniform vec3 uCamera; uniform vec3 uVolume; uniform float uSnow;
      varying float vAlpha;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main(){
        vec3 cell = position * uVolume;
        float fall = mix(7.5, 1.0, uSnow);
        vec3 local = cell + uOffset;
        local.y -= uTime * fall;
        local = mod(local, uVolume) - 0.5 * uVolume;
        vec4 mv = modelViewMatrix * vec4(local, 1.0);
        gl_Position = projectionMatrix * mv;
        float dist = length(local);
        vAlpha = smoothstep(0.3, 1.2, dist) * (1.0 - smoothstep(0.45 * length(uVolume), 0.5 * length(uVolume), dist));
        gl_PointSize = clamp(mix(1.6, 3.2, uSnow) * (28.0 / max(4.0, -mv.z)), 1.0, 6.0);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `
      varying float vAlpha;
      uniform float uSnow;
      #include <common>
      #include <logdepthbuf_pars_fragment>
      void main(){
        vec2 p = gl_PointCoord * 2.0 - 1.0;
        float d = dot(p, p);
        if (d > 1.0) discard;
        vec3 color = mix(vec3(0.7, 0.78, 0.9), vec3(0.95), uSnow);
        gl_FragColor = vec4(color, vAlpha * (1.0 - d) * 0.7);
        #include <logdepthbuf_fragment>
      }`,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 5;
  return points;
}

function hash(i: number, salt: number): number {
  const x = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
  return x - Math.floor(x);
}
