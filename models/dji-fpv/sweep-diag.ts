import * as THREE from "three";
import { buildDjiFpv, DJI_FPV_SPECS } from "./buildDjiFpv";
const model = buildDjiFpv();
const D = DJI_FPV_SPECS.propDiameterM;
for (const level of [0,1,2] as const) {
  const g = model.lodGroups[level];
  g.updateWorldMatrix(true, true);
  // blade y range in pivot local
  let yMin = Infinity, yMax = -Infinity;
  for (const m of DJI_FPV_SPECS.motors) {
    const blades = g.getObjectByName(m.node)!.getObjectByName(m.node + "-blades")!;
    blades.traverse(o => { if (o instanceof THREE.Mesh) { const p = o.geometry.getAttribute("position"); for (let i=0;i<p.count;i++){ yMin=Math.min(yMin,p.getY(i)); yMax=Math.max(yMax,p.getY(i)); } } });
  }
  console.log("LOD", level, "blade local y", (yMin*1000).toFixed(2), (yMax*1000).toFixed(2));
  const hits: Record<string, number> = {};
  g.traverse(o => {
    if (!(o instanceof THREE.Mesh)) return;
    if (/^prop_\d/.test(o.name) || (o.parent && /^prop_\d/.test(o.parent.name)) || (o.parent && o.parent.parent && /^prop_\d/.test(o.parent.parent.name))) return;
    const p = o.geometry.getAttribute("position");
    const idx = o.geometry.index;
    const n = idx ? idx.count : p.count;
    const v = (k: number) => { const i = idx ? idx.getX(k) : k; return new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld); };
    for (const m of DJI_FPV_SPECS.motors) {
      const [mx, my, mz] = m.positionM;
      const lo = my + yMin - 0.0005, hi = my + yMax + 0.0005;
      let count = 0;
      for (let k = 0; k < n; k += 3) {
        const tri = [v(k), v(k+1), v(k+2)];
        if (triInCylinder(tri, mx, mz, D/2, lo, hi)) count++;
      }
      if (count) hits[o.name + " x " + m.node] = count;
    }
  });
  console.log(hits);
}
function triInCylinder(tri: THREE.Vector3[], cx: number, cz: number, R: number, lo: number, hi: number): boolean {
  // clip triangle against y slab, then check polygon distance to axis in XZ
  let poly = tri.map(p => p.clone());
  for (const [planeY, sign] of [[lo, 1], [hi, -1]] as const) {
    const out: THREE.Vector3[] = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i+1)%poly.length];
      const ina = sign*(a.y-planeY) >= 0, inb = sign*(b.y-planeY) >= 0;
      if (ina) out.push(a);
      if (ina !== inb) { const t = (planeY-a.y)/(b.y-a.y); out.push(a.clone().lerp(b, t)); }
    }
    poly = out;
    if (!poly.length) return false;
  }
  // min distance from (cx,cz) to polygon edges/inside
  let inside = true;
  let minD = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i+1)%poly.length];
    const cross = (b.x-a.x)*(cz-a.z) - (b.z-a.z)*(cx-a.x);
    if (cross < 0) inside = false;
    const dx = b.x-a.x, dz = b.z-a.z; const L2 = dx*dx+dz*dz;
    let t = L2 ? ((cx-a.x)*dx + (cz-a.z)*dz)/L2 : 0; t = Math.max(0, Math.min(1, t));
    minD = Math.min(minD, Math.hypot(cx-(a.x+t*dx), cz-(a.z+t*dz)));
  }
  if (poly.length >= 3 && inside) return true;
  return minD < R;
}
