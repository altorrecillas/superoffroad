// Fewer draw calls: model parts that share a finish are merged into one mesh.
// Each part's material colour moves into the vertex colours, which already hold
// the ambient occlusion baked in Blender.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// merge the child meshes of `group` whose material name matches `test`
export function mergeParts(group, test, params, name) {
  const parts = group.children.filter((m) => m.isMesh && test.test(m.material.name || ''));
  if (parts.length < 2) return;
  const geos = parts.map((m) => {
    const g = m.geometry.clone();
    m.updateMatrix();
    g.applyMatrix4(m.matrix);
    const col = g.attributes.color, c = m.material.color, n = g.attributes.position.count;
    const out = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const ao = col ? col.getX(i) : 1;
      out[i * 4] = ao * c.r; out[i * 4 + 1] = (col ? col.getY(i) : 1) * c.g; out[i * 4 + 2] = (col ? col.getZ(i) : 1) * c.b; out[i * 4 + 3] = 1;
    }
    g.setAttribute('color', new THREE.BufferAttribute(out, 4));
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) g.deleteAttribute(k);
    return g;
  });
  const merged = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();
  if (!merged) return;
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, ...params });
  mat.name = name;
  const mesh = new THREE.Mesh(merged, mat);
  mesh.name = name;
  mesh.castShadow = parts.some((m) => m.castShadow); mesh.receiveShadow = true;
  if (parts.some((m) => m.geometry.userData.shared)) { merged.userData.shared = true; mat.userData.shared = true; }
  for (const m of parts) group.remove(m);
  group.add(mesh);
  return mesh;
}

// Static scenery: the meshes of `root` (at any depth) that look the same (equal
// materials, same shadows) are joined into one, in root's space, so hundreds of lamps,
// poles, boards and bales cost a handful of draws: each draw is work for the CPU before
// the GPU even starts, which a slow phone or a TV stick feels most. Left as they are:
// what is under `keep` (it moves), instanced or transparent meshes, and big pieces (over
// `maxVerts`: split on purpose so the camera can leave out what it does not see).
export function mergeStatic(root, { keep = [], maxVerts = 4000 } = {}) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const kept = new Set();
  for (const k of keep) if (k) k.traverse((o) => kept.add(o));
  const same = new Map(); // a material's look -> the one material kept for it
  const buckets = new Map();
  const shown = (o) => { for (let p = o; p && p !== root; p = p.parent) if (!p.visible) return false; return true; };
  root.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || kept.has(o) || Array.isArray(o.material) || !shown(o)) return;
    const g = o.geometry, mat = o.material;
    if (mat.transparent || mat.isShaderMaterial || g.isInstancedBufferGeometry || !g.attributes.position || g.attributes.position.count > maxVerts) return;
    if (g.morphAttributes && Object.keys(g.morphAttributes).length) return;
    const look = materialLook(mat);
    if (!same.has(look)) same.set(look, mat);
    const k = `${look}#${Object.keys(g.attributes).sort().join(',')}${g.index ? '|i' : '|n'}#${o.castShadow}${o.receiveShadow}#${o.renderOrder}`;
    let b = buckets.get(k);
    if (!b) buckets.set(k, (b = { mat: same.get(look), list: [] }));
    b.list.push(o);
  });
  const m4 = new THREE.Matrix4();
  let joined = 0;
  for (const { mat, list } of buckets.values()) {
    if (list.length < 2) continue;
    const geos = list.map((o) => {
      const g = o.geometry.clone();
      m4.multiplyMatrices(inv, o.matrixWorld);
      g.applyMatrix4(m4);
      // a mirrored piece (negative scale) would turn its faces inside out once baked
      if (m4.determinant() < 0) {
        if (g.index) { const a = g.index.array; for (let i = 0; i < a.length; i += 3) { const t = a[i + 1]; a[i + 1] = a[i + 2]; a[i + 2] = t; } } else {
          for (const attr of Object.values(g.attributes)) {
            const s = attr.itemSize, arr = attr.array;
            for (let i = 0; i < attr.count; i += 3) for (let c = 0; c < s; c++) { const t = arr[(i + 1) * s + c]; arr[(i + 1) * s + c] = arr[(i + 2) * s + c]; arr[(i + 2) * s + c] = t; }
          }
        }
      }
      return g;
    });
    const merged = mergeGeometries(geos, false);
    for (const g of geos) g.dispose();
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = 'merged';
    mesh.castShadow = list[0].castShadow; mesh.receiveShadow = list[0].receiveShadow; mesh.renderOrder = list[0].renderOrder;
    for (const o of list) o.parent.remove(o);
    root.add(mesh);
    joined += list.length - 1;
  }
  return joined;
}

// what makes two materials draw the same
function materialLook(m) {
  // a material with its own shader changes is only ever itself
  if (Object.prototype.hasOwnProperty.call(m, 'onBeforeCompile')) return m.uuid;
  const c = (x) => (x && x.isColor ? x.getHexString() : '');
  const t = (x) => (x ? x.uuid : '');
  return [m.type, c(m.color), c(m.emissive), m.emissiveIntensity, m.roughness, m.metalness, m.side, m.vertexColors, m.opacity, m.alphaTest,
    m.toneMapped, m.depthWrite, m.depthTest, m.flatShading, m.envMapIntensity, m.fog, t(m.map), t(m.normalMap), t(m.roughnessMap), t(m.metalnessMap),
    t(m.emissiveMap), t(m.aoMap), t(m.alphaMap), t(m.envMap), m.polygonOffset, m.clearcoat, m.clearcoatRoughness, m.name].join('|');
}

// Things that never move: their matrices are worked out once, not every frame (with
// hundreds of objects that is real time on a slow CPU). Under `keep`, what moves still
// moves. Without anything to keep, the whole branch is skipped by the per-frame update.
export function freezeStatic(root, keep = []) {
  root.updateMatrixWorld(true);
  const kept = new Set();
  for (const k of keep) if (k) k.traverse((o) => kept.add(o));
  root.traverse((o) => { if (!kept.has(o)) o.matrixAutoUpdate = false; });
  if (!kept.size) root.matrixWorldAutoUpdate = false;
}
