// What stands in the city: the ring of light with one segment per person, Zorion in the middle of it, and a
// column of light over each place that's been picked.
import * as THREE from 'three';
import { ART } from '@zorion/core';

const ABOVE_ROOFS = 2.6; // the ring floats just over the shophouses
const R = 6.4;
const [PIG_W, PIG_H] = [240, 254];

const paint = (w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) => {
  const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
};
const glowPicture = () => paint(256, 256, (g) => {
  const r = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  for (const [at, a] of [[0, 1], [0.25, 0.5], [0.6, 0.12], [1, 0]] as const) r.addColorStop(at, `rgba(255,255,255,${a})`);
  g.fillStyle = r;
  g.fillRect(0, 0, 256, 256);
});

export function createRing(scene: THREE.Scene, { dark, gold, color, still, changed }: { dark: boolean; gold: boolean; color: string; still: boolean; changed: () => void }) {
  const accent = new THREE.Color(color), off = new THREE.Color(dark ? 0x3b3b45 : 0xb9b8c2);
  const blending = dark ? THREE.AdditiveBlending : THREE.NormalBlending;
  const glow = glowPicture();
  const root = new THREE.Group(), segments = new THREE.Group(), columns = new THREE.Group();
  scene.add(root, columns);
  root.add(segments);
  const flat = (geometry: THREE.BufferGeometry, more: THREE.MeshBasicMaterialParameters, y: number, order = 2) => {
    const o = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: accent, transparent: true, depthWrite: false, fog: false, toneMapped: false, ...more }));
    o.rotation.x = -Math.PI / 2;
    o.position.y = y;
    o.renderOrder = order;
    root.add(o);
    return o;
  };
  const halo = flat(new THREE.PlaneGeometry(34, 34), { map: glow, blending }, -0.3);
  const floor = flat(new THREE.CircleGeometry(R - 1.2, 56), { side: THREE.DoubleSide }, 0.1);
  const lamp = new THREE.PointLight(accent, 0, 22, 1.7);
  lamp.position.y = 1.2;
  root.add(lamp);

  // Zorion always faces you, so he's a picture rather than a model.
  const shade = flat(new THREE.PlaneGeometry(9, 5), { map: glow, color: 0x000000, opacity: dark ? 0.8 : 0.4 }, 0.3, 3);
  const picture = paint(PIG_W * 4, PIG_H * 4, () => {});
  const pig = new THREE.Sprite(new THREE.SpriteMaterial({ map: picture, transparent: true, depthTest: false, fog: false, toneMapped: false }));
  pig.center.set(0.5, 0.045);
  pig.position.y = 0.5;
  pig.renderOrder = 9;
  root.add(pig);
  const art = new Image();
  art.onload = () => { (picture.image as HTMLCanvasElement).getContext('2d')!.drawImage(art, 0, 0, PIG_W * 4, PIG_H * 4); picture.needsUpdate = true; changed(); };
  art.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -22 ${PIG_W} ${PIG_H}" width="${PIG_W * 4}" height="${PIG_H * 4}">${gold ? ART.fullStarRim : dark ? ART.fullChefRim : ART.fullChef}</svg>`)}`;

  let parts: Array<{ mesh: THREE.Mesh<THREE.ExtrudeGeometry, THREE.MeshStandardMaterial>; v: number }> = [];
  let lit = 0, bob = 0;
  function setPeople(n: number) {
    if (n === parts.length) return;
    for (const p of parts) { p.mesh.geometry.dispose(); p.mesh.material.dispose(); }
    segments.clear();
    const each = (Math.PI * 2) / n, gap = n > 1 ? Math.min(0.13, each * 0.25) : 0;
    parts = Array.from({ length: n }, (_, i) => {
      const s = new THREE.Shape(), a = -Math.PI / 2 + i * each + gap / 2, b = a + each - gap;
      s.absarc(0, 0, R, a, b, false);
      s.absarc(0, 0, R - 1.25, b, a, true);
      const g = new THREE.ExtrudeGeometry(s, { depth: 0.55, bevelEnabled: true, bevelSize: 0.1, bevelThickness: 0.1, bevelSegments: 2, curveSegments: Math.max(6, Math.round(120 / n)) }).rotateX(-Math.PI / 2);
      const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: off, roughness: 0.5, emissive: accent, emissiveIntensity: 0 }));
      segments.add(mesh);
      return { mesh, v: 0 };
    });
  }

  const tube = new THREE.CylinderGeometry(1.15, 1.15, 26, 28, 1, true).translate(0, 13, 0), pool = new THREE.PlaneGeometry(15, 15).rotateX(-Math.PI / 2);
  const clearColumns = () => { for (const g of columns.children) g.traverse((o) => ((o as THREE.Mesh).material as THREE.Material | undefined)?.dispose()); columns.clear(); };

  return {
    root,
    /** How many people there are, and how many of their segments are lit. */
    set(people: number, on: number) { setPeople(Math.max(1, people)); lit = on; if (still) this.step(1); },
    /** Turns the first segment to whoever is looking from this side. */
    face(turn: number) { segments.rotation.y = turn - 0.1; },
    setPig(show: boolean) { pig.visible = shade.visible = show; },
    /** Columns of light at these spots. */
    setColumns(at: ReadonlyArray<readonly [number, number]>) {
      clearColumns();
      for (const [x, z] of at) {
        const g = new THREE.Group();
        const beam = new THREE.Mesh(tube, new THREE.ShaderMaterial({
          transparent: true, depthWrite: false, side: THREE.DoubleSide, blending, uniforms: { c: { value: accent } },
          vertexShader: 'varying float h;varying vec3 n;varying vec3 v;void main(){h=position.y/26.;vec4 mv=modelViewMatrix*vec4(position,1.);v=normalize(-mv.xyz);n=normalMatrix*normal;gl_Position=projectionMatrix*mv;}',
          fragmentShader: 'uniform vec3 c;varying float h;varying vec3 n;varying vec3 v;void main(){float f=pow(abs(dot(normalize(n),v)),1.4);gl_FragColor=vec4(c,pow(1.-h,1.6)*f*.8);}',
        }));
        const light = new THREE.Mesh(pool, new THREE.MeshBasicMaterial({ map: glow, color: accent, transparent: true, opacity: 0.75, depthWrite: false, blending }));
        beam.renderOrder = light.renderOrder = 5;
        light.position.y = 0.12;
        g.add(beam, light);
        g.position.set(x, 0, z);
        columns.add(g);
      }
    },
    /** Puts the ring somewhere, sized so it reads the same from any distance. */
    place(x: number, z: number, size: number) { root.position.set(x, ABOVE_ROOFS * Math.max(1, size), z); root.scale.setScalar(size); },
    sizeColumns(k: number) { for (const g of columns.children) g.scale.setScalar(k); },
    /** Moves the light along; true while anything still has to be drawn. */
    step(dt: number): boolean {
      let moving = false, sum = 0;
      parts.forEach((p, i) => {
        const to = i < lit ? 1 : 0;
        p.v = still || Math.abs(to - p.v) < 0.004 ? to : p.v + (to - p.v) * Math.min(1, dt * 7);
        if (p.v !== to) moving = true;
        p.mesh.material.emissiveIntensity = p.v * (dark ? 1 : 0.55);
        p.mesh.material.color.copy(off).lerp(accent, p.v * (dark ? 0.15 : 0.9));
        p.mesh.position.y = 0.15 + p.v * 0.35;
        sum += p.v;
      });
      const share = sum / Math.max(1, parts.length);
      floor.material.opacity = 0.1 + share * 0.22;
      halo.material.opacity = share * (dark ? 0.34 : 0.4);
      lamp.intensity = (dark ? 105 : 46) * Math.max(share, 0.06);
      if (!still) bob += dt;
      const b = Math.sin(bob * 2.1);
      pig.scale.set(16 * (1 - b * 0.008), 16 * (PIG_H / PIG_W) * (1 + b * 0.012), 1);
      return moving;
    },
    dispose() { clearColumns(); tube.dispose(); pool.dispose(); glow.dispose(); picture.dispose(); },
  };
}
export type Ring = ReturnType<typeof createRing>;
