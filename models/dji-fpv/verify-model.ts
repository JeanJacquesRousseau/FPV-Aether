import * as THREE from "three";
import { buildDjiFpv, DJI_FPV_SPECS } from "./buildDjiFpv";

const model = buildDjiFpv({ includePointLights: false });
const tris = model.getTriangleCounts();
const boundsWith = model.measureBounds({ includeProps: true, lodLevel: 0 });
const boundsWithout = model.measureBounds({ includeProps: false, lodLevel: 0 });

console.log("=== TRIANGLE COUNTS ===");
console.log(tris);
const budgets = [12000, 4000, 1200];
const counts = [tris.lod0, tris.lod1, tris.lod2];
for (let i = 0; i < 3; i++) {
  if (counts[i] > budgets[i]) {
    throw new Error(`LOD${i} triangle count ${counts[i]} exceeds budget ${budgets[i]}`);
  }
}

function checkDim(label: string, actualM: number, targetM: number, tolPct = 1.0) {
  const errPct = ((actualM - targetM) / targetM) * 100;
  console.log(`${label}: actual=${(actualM * 1000).toFixed(2)} mm, target=${(targetM * 1000).toFixed(2)} mm, err=${errPct.toFixed(3)}%`);
  if (Math.abs(errPct) > tolPct) {
    throw new Error(`${label} out of ±${tolPct}% tolerance: ${errPct.toFixed(3)}%`);
  }
}

console.log("=== BOUNDS WITH PROPS ===");
console.log("min:", boundsWith.min.map(v => +(v * 1000).toFixed(2)), "max:", boundsWith.max.map(v => +(v * 1000).toFixed(2)));
checkDim("Length (Z) with props", boundsWith.lengthM, 0.255);
checkDim("Width  (X) with props", boundsWith.widthM, 0.312);
checkDim("Height (Y) with props", boundsWith.heightM, 0.127);

console.log("=== BOUNDS WITHOUT PROPS ===");
console.log("min:", boundsWithout.min.map(v => +(v * 1000).toFixed(2)), "max:", boundsWithout.max.map(v => +(v * 1000).toFixed(2)));
console.log(`Length (Z) without props (incl. motor pods): ${(boundsWithout.lengthM * 1000).toFixed(2)} mm (fuselage nose-to-tail: 178.00 mm)`);
checkDim("Width  (X) without props", boundsWithout.widthM, 0.232);
checkDim("Height (Y) without props", boundsWithout.heightM, 0.127);

// AC-PROP-01 check on LOD0 blades
console.log("=== AC-PROP-01 CHECK ===");
const D = DJI_FPV_SPECS.propDiameterM;
const h = D * DJI_FPV_SPECS.propHubRatio;
const tipR = D * 0.5;
for (const motor of DJI_FPV_SPECS.motors) {
  const pivot = model.lodGroups[0].getObjectByName(motor.node)!;
  const blades = pivot.getObjectByName(`${motor.node}-blades`)!;
  if (blades.children.length !== 3) throw new Error(`${motor.node} blade count != 3`);
  let minR = Infinity;
  let maxR = -Infinity;
  for (const child of blades.children) {
    const mesh = child as THREE.Mesh;
    const pos = mesh.geometry.getAttribute("position");
    for (let i = 0; i < pos.count; i++) {
      const r = Math.hypot(pos.getX(i), pos.getZ(i));
      if (r < minR) minR = r;
      if (r > maxR) maxR = r;
    }
  }
  console.log(`${motor.node} (${motor.direction}): r in [${(minR*1000).toFixed(2)}, ${(maxR*1000).toFixed(2)}] mm (expected [${(h*1000).toFixed(2)}, ${(tipR*1000).toFixed(2)}] mm)`);
  if (minR < h - 1e-4 || maxR > tipR + 1e-4) {
    throw new Error(`${motor.node} blade vertices outside [h, D/2]`);
  }
}


// AC-PROP-01.11: body, arms, battery, landing gear, LEDs, camera/gimbal and motors must stay outside
// the continuous swept cylinder of each propeller (radius D/2 over the blades' Y range, full rotation).
// Only the propeller parts themselves (hub, blades, blur disc, hub mark) are excluded.
console.log("=== AC-PROP-01.11 PROP SWEEP CLEARANCE ===");
function triInSweptCylinder(tri: THREE.Vector3[], cx: number, cz: number, R: number, lo: number, hi: number): boolean {
  let poly = tri.map((p) => p.clone());
  for (const [planeY, sign] of [[lo, 1], [hi, -1]] as const) {
    const out: THREE.Vector3[] = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const ina = sign * (a.y - planeY) >= 0, inb = sign * (b.y - planeY) >= 0;
      if (ina) out.push(a);
      if (ina !== inb) { const t = (planeY - a.y) / (b.y - a.y); out.push(a.clone().lerp(b, t)); }
    }
    poly = out;
    if (!poly.length) return false;
  }
  let minD = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const dx = b.x - a.x, dz = b.z - a.z; const L2 = dx * dx + dz * dz;
    let t = L2 ? ((cx - a.x) * dx + (cz - a.z) * dz) / L2 : 0; t = Math.max(0, Math.min(1, t));
    minD = Math.min(minD, Math.hypot(cx - (a.x + t * dx), cz - (a.z + t * dz)));
  }
  if (poly.length >= 3) {
    let pip = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], b = poly[j];
      if ((a.z > cz) !== (b.z > cz) && cx < ((b.x - a.x) * (cz - a.z)) / (b.z - a.z) + a.x) pip = !pip;
    }
    if (pip) return true;
  }
  return minD < R;
}
function isPropPart(o: THREE.Object3D): boolean {
  let cur: THREE.Object3D | null = o;
  while (cur) {
    if (/^prop_\d/.test(cur.name) || cur.name === "propellers") return true;
    cur = cur.parent;
  }
  return false;
}
let sweepFailures = 0;
for (const level of [0, 1, 2] as const) {
  const g = model.lodGroups[level];
  g.updateWorldMatrix(true, true);
  let yMin = Infinity, yMax = -Infinity;
  for (const m of DJI_FPV_SPECS.motors) {
    const blades = g.getObjectByName(m.node)!.getObjectByName(m.node + "-blades")!;
    blades.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const p = o.geometry.getAttribute("position");
      for (let i = 0; i < p.count; i++) { yMin = Math.min(yMin, p.getY(i)); yMax = Math.max(yMax, p.getY(i)); }
    });
  }
  const hits: Record<string, number> = {};
  g.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || isPropPart(o)) return;
    const p = o.geometry.getAttribute("position");
    const idx = o.geometry.index;
    const n = idx ? idx.count : p.count;
    const v = (k: number) => { const i = idx ? idx.getX(k) : k; return new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld); };
    for (const m of DJI_FPV_SPECS.motors) {
      const [mx, my, mz] = m.positionM;
      let count = 0;
      for (let k = 0; k < n; k += 3) {
        if (triInSweptCylinder([v(k), v(k + 1), v(k + 2)], mx, mz, D / 2, my + yMin, my + yMax)) count++;
      }
      if (count) hits[o.name + " x " + m.node] = count;
    }
  });
  const nHits = Object.keys(hits).length;
  sweepFailures += nHits;
  console.log("LOD" + level + ": blade band y " + (yMin * 1000).toFixed(2) + ".." + (yMax * 1000).toFixed(2) + " mm (motor-local), intersections: " + nHits, nHits ? hits : "");
}
if (sweepFailures) throw new Error("AC-PROP-01.11 failed: " + sweepFailures + " mesh/prop intersections");
console.log("AC-PROP-01.11 passed: no non-propeller mesh enters any propeller swept cylinder.");

console.log("ALL MODEL ASSERTIONS PASSED!");
model.dispose();
