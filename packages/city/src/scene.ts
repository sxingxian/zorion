// What Zorion's Singapore looks like: sky, sea, ground, streets with traffic, buildings and trees, by day or by night.
// Everything is drawn from the map files; no pictures or models are loaded besides the overview of the whole island.
import * as THREE from 'three';
import type { Overview } from './ground';
import { CLOSER, type Building, type CityTile, HALF, TILE, type XZ, toXZ } from './tile';

const LOOK = {
  dark: { fog: 0x4c3a4e, top: 0x080d20, mid: 0x222446, horizon: 0x8f6a86, hemi: [0x7f8cad, 0x3a2f2c, 0.72], sun: [0xb4c4f0, 0.9], sunFrom: [90, 150, -70], exposure: 1.15, env: 0.42 },
  light: { fog: 0xc6d8e6, top: 0x4b8fd6, mid: 0x9cc6ea, horizon: 0xdfeaf2, hemi: [0xdcecff, 0x8f8a7c, 0.9], sun: [0xffe9c8, 3.5], sunFrom: [-110, 130, -60], exposure: 0.8, env: 0.5 },
} as const;

const random = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
/** Flat faces keep the normal we give them, whichever way round they were drawn. */
const ownNormals = (s: { fragmentShader: string }) => {
  s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', 'vec3 normal=normalize(vNormal);vec3 nonPerturbedNormal=normal;float faceDirection=1.;');
};
const NOISE = 'float zh(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}float zn(vec2 q){vec2 i=floor(q),u=fract(q);u=u*u*(3.-2.*u);return mix(mix(zh(i),zh(i+vec2(1,0)),u.x),mix(zh(i+vec2(0,1)),zh(i+vec2(1,1)),u.x),u.y);}';

export interface TileModel { group: THREE.Group; trees: THREE.InstancedMesh; dispose: () => void }

export function createWorld(renderer: THREE.WebGLRenderer, dark: boolean) {
  const look = dark ? LOOK.dark : LOOK.light;
  const time = { value: 0 };
  const scene = new THREE.Scene();
  const fog = new THREE.Fog(look.fog, 100, 900);
  scene.fog = fog;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = look.exposure;

  scene.add(new THREE.HemisphereLight(...(look.hemi as unknown as [number, number, number])));
  const sun = new THREE.DirectionalLight(...(look.sun as unknown as [number, number]));
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0008;
  sun.shadow.normalBias = 0.08;
  sun.shadow.autoUpdate = false;
  scene.add(sun, sun.target);

  // ---------- sky ----------
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
    uniforms: { a: { value: new THREE.Color(look.top) }, b: { value: new THREE.Color(look.mid) }, c: { value: new THREE.Color(look.horizon) }, f: { value: new THREE.Color(look.fog) } },
    vertexShader: 'varying vec3 p;void main(){p=normalize((modelMatrix*vec4(position,1.)).xyz-cameraPosition);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `uniform vec3 a,b,c,f;varying vec3 p;${NOISE}
      void main(){float y=max(p.y,0.);vec3 k=mix(mix(f,c,smoothstep(0.,.05,y)),b,smoothstep(.03,.15,y));k=mix(k,a,smoothstep(.12,.45,y));
      vec2 q=p.xz/(y+.16);float cl=zn(q*1.3)*.5+zn(q*2.9)*.3+zn(q*6.)*.2;k+=vec3(${dark ? '.16,.09,.13' : '.3,.29,.27'})*smoothstep(.5,.8,cl)*smoothstep(.02,.16,y)*(1.-smoothstep(.45,.9,y));gl_FragColor=vec4(k,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      }`,
  }));
  sky.renderOrder = -9;
  sky.frustumCulled = false;
  scene.add(sky);
  { // glass and water reflect that same sky
    const pmrem = new THREE.PMREMGenerator(renderer), room = new THREE.Scene(), dome = sky.clone();
    dome.scale.setScalar(600);
    const floor = new THREE.Mesh(new THREE.CircleGeometry(560, 24), new THREE.MeshBasicMaterial({ color: dark ? 0x4a3a36 : 0x9a9a90, side: THREE.DoubleSide }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -12;
    room.add(dome, floor);
    scene.environment = pmrem.fromScene(room, 0, 1, 1000).texture;
    scene.environmentIntensity = look.env;
    floor.geometry.dispose();
    floor.material.dispose();
    pmrem.dispose();
  }

  // ---------- sea, under everything ----------
  const seaMat = new THREE.MeshStandardMaterial({ color: dark ? 0x0b1526 : 0x2f7590, roughness: dark ? 0.25 : 0.3, metalness: dark ? 0.1 : 0, depthWrite: false });
  seaMat.onBeforeCompile = (s) => {
    ownNormals(s);
    s.uniforms.tm = time;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW=(modelMatrix*vec4(position,1.)).xyz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vW;uniform float tm;${NOISE}`)
      // Ripples fade with distance, where they would only shimmer.
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nvec2 wq=vW.xz*vec2(.9,1.6);float calm=1.-smoothstep(.2,1.2,fwidth(wq.y));normal=normalize(normal+.16*calm*vec3(zn(wq+tm*.35)-.5,zn(wq*1.7-tm*.28)-.5,0.));')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\nfloat fr=pow(1.-abs(dot(normalize(vViewPosition),normal)),3.);totalEmissiveRadiance+=mix(vec3(${dark ? '.02,.035,.07' : '.05,.12,.16'}),vec3(${dark ? '.20,.17,.27' : '.55,.72,.84'}),fr)*(${dark ? '.8' : '.75'}+.35*mix(.5,zn(vW.xz*vec2(.5,3.)+tm*.4),calm));`);
  };
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(24000, 24000), seaMat);
  sea.rotation.x = -Math.PI / 2;
  sea.renderOrder = -3;
  scene.add(sea);
  const pond = new THREE.PlaneGeometry(TILE, TILE);

  // ---------- the whole island from far away ----------
  const farMat = new THREE.MeshStandardMaterial({ roughness: 1, alphaTest: 0.5, depthWrite: false, ...(dark ? { emissive: 0xffffff, emissiveIntensity: 0.5 } : {}) });
  farMat.onBeforeCompile = (s) => { // the picture's own edges melt into the sea
    s.fragmentShader = s.fragmentShader.replace('#include <fog_fragment>', '#include <fog_fragment>\nvec2 ed=min(vMapUv,1.-vMapUv);if(smoothstep(0.,.14,min(ed.x,ed.y))<fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453))discard;');
  };
  const island = new THREE.Mesh(new THREE.PlaneGeometry(HALF.x * 2, HALF.z * 2), farMat);
  island.rotation.x = -Math.PI / 2;
  island.renderOrder = -2;
  island.visible = false;
  scene.add(island);

  // ---------- streets ----------
  const roadMat = new THREE.MeshStandardMaterial({ color: dark ? 0x2b2b33 : 0x6b6d73, roughness: 0.95, side: THREE.DoubleSide });
  roadMat.onBeforeCompile = (s) => {
    ownNormals(s);
    s.uniforms.tm = time;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float wd;varying float vD;varying vec2 vQ;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvD=wd;vQ=uv;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vD;varying vec2 vQ;uniform float tm;float rh(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5);}')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float ax=fwidth(vQ.x)*1.2,ln=0.;if(vD>.75){ln=max(ln,(1.-smoothstep(.03,.03+ax,abs(vQ.x)))*step(.45,fract(vQ.y*.9)));ln=max(ln,1.-smoothstep(.03,.03+ax,abs(abs(vQ.x)-.92)));}
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.86),ln*${dark ? '.35' : '.55'}*(1.-smoothstep(.05,.5,ax)));
        float sd=vQ.x>0.?1.:-1.,la=floor(abs(vQ.x)*(vD>.9?2.:1.)),sp=(vD>.9?1.9:1.1)+la*.4,ya=vQ.y*sd-tm*sp,ce=floor(ya/2.6),fy=fract(ya/2.6),ex=step(vD>.9?.42:.66,rh(vec2(ce,la+sd*3.+floor(vD*20.))));
        float lx=fract(abs(vQ.x)*(vD>.9?2.:1.))-.5;float bx=1.-smoothstep(.16,.2,abs(lx)),fine=1.-smoothstep(.4,1.4,ax);
        ${dark
          ? 'float hd=smoothstep(.0,.05,fy)*(1.-smoothstep(.05,.55,fy));vec3 cc=sd>0.?vec3(1.,.9,.74):vec3(1.,.13,.1);totalEmissiveRadiance+=cc*fine*hd*ex*(1.-smoothstep(.2,.5,abs(lx)))*(sd>0.?1.5:1.2);totalEmissiveRadiance+=vec3(1.,.70,.46)*mix(vD>.9?.34:.16,.06,fine);'
          : 'float car=fine*ex*bx*step(.1,fy)*step(fy,.27);diffuseColor.rgb=mix(diffuseColor.rgb,mix(vec3(.9),vec3(.12,.14,.2),step(.5,rh(vec2(ce,7.)))),car);diffuseColor.rgb=mix(diffuseColor.rgb*1.35,diffuseColor.rgb,fine);'}`);
  };

  // ---------- buildings: plain boxes, with windows, roofs and lights drawn in the shader ----------
  const wallMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, side: THREE.DoubleSide, shadowSide: THREE.DoubleSide });
  wallMat.onBeforeCompile = (s) => {
    ownNormals(s);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 fc;attribute vec3 bd;varying vec2 vF;varying vec3 vB;varying vec3 vNo;varying vec3 vWp;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvF=fc;vB=bd;vNo=normal;vWp=position;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec2 vF;varying vec3 vB;varying vec3 vNo;varying vec3 vWp;${NOISE}
      vec3 pal(float s){return s<.16?vec3(.86,.83,.77):s<.32?vec3(.72,.70,.67):s<.46?vec3(.88,.86,.84):s<.58?vec3(.74,.64,.55):s<.7?vec3(.60,.62,.65):s<.82?vec3(.82,.76,.66):vec3(.66,.60,.56);}
      vec3 shop(float s){return s<.2?vec3(.93,.90,.82):s<.36?vec3(.62,.76,.78):s<.5?vec3(.93,.80,.60):s<.64?vec3(.86,.66,.60):s<.8?vec3(.72,.80,.66):vec3(.90,.88,.86);}
      float glass=0.;`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor=mix(roughnessFactor,.16,glass);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor=mix(metalnessFactor,.35,glass);')
      .replace('#include <color_fragment>', `#include <color_fragment>
        float H=vB.x,sd=vB.y,kd=vB.z;vec3 em=vec3(0.);bool top=vNo.y>.3;
        if(kd>2.5){float t=.5+.5*sin(vF.y*52.);diffuseColor.rgb=mix(vec3(.46,.21,.14),vec3(.66,.35,.23),fract(sd*7.))*(.82+.18*t)${dark ? '*.6' : ''};}
        else if(top){float n=zh(floor(vWp.xz*2.5));diffuseColor.rgb=mix(vec3(.42,.42,.42),vec3(.70,.68,.64),fract(sd*5.))*(.93+.07*n);if(fract(sd*19.)>.86)diffuseColor.rgb=vec3(.36,.46,.30)*(.85+.2*n);if(fract(sd*23.)>.88)diffuseColor.rgb=vec3(.55,.36,.28);${dark ? 'diffuseColor.rgb*=.42;' : ''}}
        else{
          bool tower=H>6.;bool shp=kd>.5||H<1.35;vec3 wall=(shp?shop(fract(sd*3.7)):pal(fract(sd*3.7)))*${dark ? '.62' : '.9'};if(kd>1.5)wall=vec3(.93,.88,.76);
          bool curt=tower&&fract(sd*13.)>.42;float fl=shp?.34:.37,bay=curt?.17:shp?.21:.30+.16*fract(sd*17.);
          vec2 q=vec2(vF.x/bay,vF.y/fl),c=floor(q),f=fract(q);vec2 fw=fwidth(q);float aa=1.-smoothstep(.35,1.3,max(fw.x,fw.y));
          vec2 lo=curt?vec2(.05,.10):shp?vec2(.24,.22):vec2(.16,.28),hi=curt?vec2(.95,.94):shp?vec2(.76,.80):vec2(.84,.84);
          vec2 e=fw*.7+.001;float wx=smoothstep(lo.x-e.x,lo.x+e.x,f.x)*(1.-smoothstep(hi.x-e.x,hi.x+e.x,f.x)),wy=smoothstep(lo.y-e.y,lo.y+e.y,f.y)*(1.-smoothstep(hi.y-e.y,hi.y+e.y,f.y));
          float cov=(hi.x-lo.x)*(hi.y-lo.y),w=mix(cov,wx*wy,aa);if(!curt&&!shp&&fract(sd*29.)>.55)w=mix(cov,wy*step(.06,f.x),aa)*.9;
          vec3 gl=curt?mix(vec3(.17,.27,.35),vec3(.30,.40,.44),fract(sd*31.)):vec3(.16,.20,.25);gl*=.8+.5*zh(c+sd)*aa;
          diffuseColor.rgb*=mix(wall*(.92+.08*zh(vec2(c.y,sd))),gl,w);glass=w*(curt?1.:.6);diffuseColor.rgb*=.72+.28*smoothstep(0.,.9,vWp.y);
          ${dark ? `float r=zh(c*vec2(1.,1.3)+floor(sd*977.)),fr=zh(vec2(c.y,floor(sd*313.)));float dens=curt?.22+.36*fract(sd*37.):shp?.30:.20+.2*fract(sd*37.);
          float on=mix(dens,step(1.-dens,curt?mix(r,fr,.45):r),aa);vec3 warm=mix(vec3(1.,.70,.40),vec3(1.,.90,.74),zh(c+3.1)),cool=vec3(.80,.90,1.);vec3 lc=mix(warm,cool,step(.62,fract(sd*41.))*(curt?1.:.35));
          em=lc*w*on*(curt?.62:.78)*(.45+.75*mix(.5,zh(c+9.),aa));em+=vec3(1.,.62,.36)*(1.-smoothstep(0.,1.1,vWp.y))*.2*wall;if(kd>1.5)em+=vec3(1.,.80,.5)*.32;if(H>9.)em+=vec3(.9,.85,1.)*smoothstep(H-.5,H-.3,vWp.y)*.5;` : ''}
        }`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance+=em;');
  };

  // ---------- trees ----------
  const crown = new THREE.IcosahedronGeometry(1, 1), far = new THREE.IcosahedronGeometry(1.06, 0);
  for (const g of [crown, far]) { // one shared normal per corner, so it shades as a soft crown
    const p = g.attributes.position!;
    for (let i = 0; i < p.count; i++) {
      const [a, b, c] = [p.getX(i), p.getY(i), p.getZ(i)], k = 1 + 0.13 * Math.sin(a * 6 + b * 4) * Math.cos(c * 6 - b * 3);
      g.attributes.normal!.setXYZ(i, a, b, c);
      p.setXYZ(i, a * k, b * 0.72 * k, c * k);
    }
  }
  const treeMat = new THREE.MeshStandardMaterial({ roughness: 1 });
  treeMat.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying float vY;varying vec3 vT;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvY=position.y;vT=(instanceMatrix*vec4(position,1.)).xyz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vY;varying vec3 vT;')
      .replace('#include <color_fragment>', '#include <color_fragment>\nfloat lf=fract(sin(dot(floor(vT*11.),vec3(12.9,78.2,37.7)))*43758.5);diffuseColor.rgb*=(.68+.55*lf)*(.62+.5*smoothstep(-.7,.7,vY));')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${dark ? 'totalEmissiveRadiance+=vec3(.30,.20,.08)*smoothstep(.25,-.6,vY)*.55;' : ''}`);
  };

  // Day and night patch the same shaders differently. Three.js tells patches apart by their source, which is the same, so name them.
  for (const m of [seaMat, farMat, roadMat, wallMat, treeMat]) { const patch = m.onBeforeCompile.toString(); m.customProgramCacheKey = () => `${dark}${patch}`; }

  const PX = 512; // one tile's ground picture: 2 m to a pixel
  const at = (v: number) => ((v + TILE / 2) / TILE) * PX;
  const canvas = (size: number) => { const c = document.createElement('canvas'); c.width = c.height = size; return c; };
  function trace(g: CanvasRenderingContext2D, p: XZ[], close: boolean) {
    g.beginPath();
    p.forEach((q, i) => (i ? g.lineTo(at(q[0]), at(q[1])) : g.moveTo(at(q[0]), at(q[1]))));
    if (close) g.closePath();
  }
  const mask = canvas(PX).getContext('2d', { willReadFrequently: true })!; // reused for every tile
  let bare: CanvasRenderingContext2D | undefined; // the same, for ground with nothing planted on it
  /** Fills each shape on its own, so two that overlap don't cancel out. */
  const fill = (g: CanvasRenderingContext2D, shapes: XZ[][][]) => { for (const rings of shapes) { g.beginPath(); for (const p of rings) { p.forEach((q, i) => (i ? g.lineTo(at(q[0]), at(q[1])) : g.moveTo(at(q[0]), at(q[1])))); g.closePath(); } g.fill('evenodd'); } };

  function ground(t: CityTile, seed: number) {
    const c = canvas(PX), g = c.getContext('2d')!, r = random(seed), u = PX / TILE;
    g.fillStyle = dark ? '#1f2c22' : '#4f7038'; // deep green where nothing is built
    g.fillRect(0, 0, PX, PX);
    for (let i = 0; i < 2400; i++) { // the tops of a forest; streets and lawns are painted over them
      const k = r();
      g.fillStyle = dark ? `rgba(${18 + k * 26},${30 + k * 32},${22 + k * 18},.5)` : `rgba(${50 + k * 48},${84 + k * 52},${38 + k * 28},.5)`;
      g.beginPath();
      g.arc(r() * PX, r() * PX, 2 + r() * 5, 0, 7);
      g.fill();
    }
    g.lineJoin = g.lineCap = 'round';
    if (t.more) { // abroad the map says what's planted, and the rest is open ground: it may be a city square or a desert
      bare ??= canvas(PX).getContext('2d')!;
      bare.globalCompositeOperation = 'source-over';
      bare.fillStyle = dark ? '#333138' : '#a5a08f';
      bare.fillRect(0, 0, PX, PX);
      for (let i = 0; i < 1500; i++) { const k = r(); bare.fillStyle = dark ? `rgba(${50 + k * 20},${50 + k * 16},${54 + k * 14},.3)` : `rgba(${140 + k * 50},${138 + k * 44},${112 + k * 46},.3)`; bare.fillRect(r() * PX, r() * PX, 1 + r() * 7, 1 + r() * 7); }
      bare.globalCompositeOperation = 'destination-out';
      fill(bare, t.more.green);
      g.drawImage(bare.canvas, 0, 0);
    } else for (const [grow, alpha] of [[16, 0.35], [8, 0.45]] as const) { // lawns nearer streets
      g.strokeStyle = dark ? `rgba(46,60,46,${alpha})` : `rgba(116,146,82,${alpha})`;
      for (const x of t.roads) { g.lineWidth = (x.w + grow) * u; trace(g, x.p, false); g.stroke(); }
    }
    for (let i = 0; i < (t.more ? 0 : 2600); i++) {
      g.fillStyle = dark ? `rgba(${34 + r() * 22},${50 + r() * 24},36,.35)` : `rgba(${70 + r() * 60},${110 + r() * 50},${50 + r() * 25},.28)`;
      g.fillRect(r() * PX, r() * PX, 1 + r() * 6, 1 + r() * 6);
    }
    g.strokeStyle = g.fillStyle = dark ? '#3a393e' : '#aaa498';
    for (const x of t.roads) { g.lineWidth = (x.w + 1.5) * u; trace(g, x.p, false); g.stroke(); }
    g.lineWidth = 2.1 * u;
    for (const b of t.buildings) { trace(g, b.p, true); g.fill(); g.stroke(); }
    for (const [w, color] of [[0.9, dark ? '#2c2a30' : '#8b8478'], [0.16, dark ? '#6a6874' : '#57534e']] as const) { // railways, on their ballast
      g.strokeStyle = color;
      g.lineWidth = Math.max(1, w * u);
      for (const p of t.more?.rails ?? []) { trace(g, p, false); g.stroke(); }
    }
    if (dark) { // street light
      g.globalCompositeOperation = 'lighter';
      for (const [k, a] of [[7, 0.05], [4, 0.1], [2, 0.2]] as const) {
        for (const x of t.roads) {
          const main = x.w > 0.8;
          g.strokeStyle = `rgba(255,${main ? 190 : 176},${main ? 136 : 112},${a * (main ? 1 : 0.55)})`;
          g.lineWidth = (x.w * 0.5 + k) * u;
          trace(g, x.p, false);
          g.stroke();
        }
      }
      g.globalCompositeOperation = 'source-over';
    }
    const wet = !!t.more?.water.length;
    if (wet) { g.globalCompositeOperation = 'destination-out'; fill(g, t.more!.water); } // what shows through is water
    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 8;
    const mat = new THREE.MeshStandardMaterial({ map, roughness: 1, ...(wet ? { alphaTest: 0.5 } : {}), ...(dark ? { emissiveMap: map, emissive: 0xffffff, emissiveIntensity: 0.42 } : {}) });
    const shapes = t.land.map(([outer, ...holes]) => {
      const s = new THREE.Shape(outer!.map(([x, z]) => new THREE.Vector2(x, -z)));
      s.holes = holes.map((h) => new THREE.Path(h.map(([x, z]) => new THREE.Vector2(x, -z))));
      return s;
    });
    const geo = new THREE.ShapeGeometry(shapes);
    const p = geo.attributes.position!, uv = geo.attributes.uv!;
    for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getX(i) + TILE / 2) / TILE, (p.getY(i) + TILE / 2) / TILE);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.receiveShadow = true;
    mesh.renderOrder = -1;
    if (wet) { // over the far picture, which is too coarse to have every river
      const under = new THREE.Mesh(pond, seaMat);
      under.renderOrder = -1.5;
      mesh.add(under);
    }
    return { mesh, free: () => { geo.dispose(); mat.dispose(); map.dispose(); } };
  }

  function streets(t: CityTile, seed: number) {
    const pos: number[] = [], uv: number[] = [], wd: number[] = [], idx: number[] = [], r = random(seed);
    for (const { w, p } of t.roads) {
      let d = r() * 90;
      const b = pos.length / 3, n = p.length;
      p.forEach((c, i) => {
        const a = p[Math.max(0, i - 1)]!, e = p[Math.min(n - 1, i + 1)]!;
        let [tx, tz] = [e[0] - a[0], e[1] - a[1]];
        const l = Math.hypot(tx, tz) || 1;
        tx /= l; tz /= l;
        let m = 1; // widen the outside of a bend so the road keeps its width
        if (i && i < n - 1) { const q = p[i + 1]!, s = Math.hypot(q[0] - c[0], q[1] - c[1]) || 1; m = Math.min(1.8, 1 / Math.max(0.5, ((q[0] - c[0]) / s) * tx + ((q[1] - c[1]) / s) * tz)); }
        if (i) d += Math.hypot(c[0] - p[i - 1]![0], c[1] - p[i - 1]![1]);
        for (const s of [-1, 1]) { pos.push(c[0] - ((tz * w) / 2) * m * s, 0.09 + w * 0.03, c[1] + ((tx * w) / 2) * m * s); uv.push(s, d); wd.push(w); }
        if (i) idx.push(b + i * 2 - 2, b + i * 2, b + i * 2 - 1, b + i * 2 - 1, b + i * 2, b + i * 2 + 1);
      });
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Int8BufferAttribute(new Int8Array(pos.length).map((_, i) => (i % 3 === 1 ? 127 : 0)), 3, true));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('wd', new THREE.Float32BufferAttribute(wd, 1));
    g.setIndex(idx);
    const mesh = new THREE.Mesh(g, roadMat);
    mesh.receiveShadow = true;
    return mesh;
  }

  function buildings(list: Building[], seed: number) {
    const pos: number[] = [], nor: number[] = [], fc: number[] = [], bd: number[] = [], idx: number[] = [], r = random(seed);
    type P3 = readonly [number, number, number];
    const quad = (a: P3, b: P3, c: P3, d: P3, n: P3, f: number[][], m: P3) => {
      const i = pos.length / 3;
      [a, b, c, d].forEach((q, k) => { pos.push(...q); nor.push(n[0] * 127, n[1] * 127, n[2] * 127); fc.push(...f[k]!); bd.push(...m); });
      idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
    };
    const [v1, v2, v3] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    const facing = (a: P3, b: P3, c: P3): P3 => {
      v1.set(...a);
      const k = v2.set(...b).sub(v1).cross(v3.set(...c).sub(v1)).normalize();
      if (k.y < 0) k.negate();
      return [k.x, k.y, k.z];
    };
    for (const { p, h, base, kind } of list) {
      if (kind === 4) continue; // paving: only painted on the ground, and kept clear of trees
      const n = p.length, sd = r(), m: P3 = [h, sd, kind];
      let u = sd * 50;
      for (let i = 0; i < n; i++) {
        const a = p[i]!, c = p[(i + 1) % n]!, l = Math.hypot(c[0] - a[0], c[1] - a[1]);
        if (l < 0.01) continue;
        quad([a[0], base, a[1]], [c[0], base, c[1]], [c[0], h, c[1]], [a[0], h, a[1]], [-(c[1] - a[1]) / l, 0, (c[0] - a[0]) / l], [[u, base], [u + l, base], [u + l, h], [u, h]], m);
        u += l;
      }
      if (kind === 1 && n === 4) { // a tiled, pitched roof along the longer side
        const side = (i: number, j: number) => Math.hypot(p[i]![0] - p[j]![0], p[i]![1] - p[j]![1]);
        const q = side(0, 1) + side(2, 3) > side(1, 2) + side(3, 0) ? p : [p[1]!, p[2]!, p[3]!, p[0]!], rise = 0.24, roof: P3 = [h, sd, 3];
        const v = (i: number): P3 => [q[i]![0], h, q[i]![1]], mid = (i: number, j: number): P3 => [(q[i]![0] + q[j]![0]) / 2, h + rise, (q[i]![1] + q[j]![1]) / 2];
        const [m0, m1] = [mid(0, 3), mid(1, 2)], tiles = [[0, 0], [1, 0], [1, 1], [0, 1]];
        quad(v(0), v(1), m1, m0, facing(v(0), v(1), m1), tiles, roof);
        quad(v(2), v(3), m0, m1, facing(v(2), v(3), m0), tiles, roof);
        for (const [x, y, z] of [[v(1), v(2), m1], [v(3), v(0), m0]] as const) quad(x, y, z, z, facing(x, y, z), [[0, 9], [1, 9], [1, 9], [0, 9]], m);
      } else {
        const i0 = pos.length / 3;
        for (const [x, z] of p) { pos.push(x, h, z); nor.push(0, 127, 0); fc.push(x, z); bd.push(...m); }
        for (const [x, y, z] of THREE.ShapeUtils.triangulateShape(p.map(([a, b]) => new THREE.Vector2(a, b)), [])) idx.push(i0 + x!, i0 + y!, i0 + z!);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Int8BufferAttribute(nor, 3, true));
    g.setAttribute('fc', new THREE.Float32BufferAttribute(fc, 2));
    g.setAttribute('bd', new THREE.Float32BufferAttribute(bd, 3));
    g.setIndex(idx);
    const mesh = new THREE.Mesh(g, wallMat);
    mesh.castShadow = mesh.receiveShadow = true;
    return mesh;
  }

  const col = new THREE.Color();
  const leaf = (v: number) => (dark ? col.setRGB(0.1 + v * 0.05, 0.17 + v * 0.07, 0.09 + v * 0.03) : col.setRGB(0.13 + v * 0.11, 0.26 + v * 0.12, 0.08 + v * 0.05));
  /** Trees stand along streets and on open ground, wherever the map has nothing else. */
  function trees(t: CityTile, seed: number) {
    const r = random(seed), g = mask;
    g.fillStyle = '#000';
    g.fillRect(0, 0, PX, PX);
    g.lineJoin = g.lineCap = 'round';
    g.fillStyle = '#fff';
    for (const [outer, ...holes] of t.land) { trace(g, outer!, true); g.fill(); g.fillStyle = '#000'; for (const h of holes) { trace(g, h, true); g.fill(); } g.fillStyle = '#fff'; }
    let lush: Uint8ClampedArray | undefined;
    if (t.more) { // trees stand where the map has something planted, and along streets
      const all = g.getImageData(0, 0, PX, PX);
      g.fillStyle = '#000';
      g.fillRect(0, 0, PX, PX);
      g.fillStyle = '#fff';
      fill(g, t.more.green);
      lush = g.getImageData(0, 0, PX, PX).data;
      g.putImageData(all, 0, 0);
      g.fillStyle = '#000';
      fill(g, t.more.water);
    }
    g.strokeStyle = g.fillStyle = '#000';
    for (const p of t.more?.rails ?? []) { g.lineWidth = (1.3 / TILE) * PX; trace(g, p, false); g.stroke(); }
    for (const x of t.roads) { g.lineWidth = ((x.w + 0.45) / TILE) * PX; trace(g, x.p, false); g.stroke(); }
    g.lineWidth = (0.7 / TILE) * PX;
    for (const b of t.buildings) { trace(g, b.p, true); g.fill(); g.stroke(); }
    const open = g.getImageData(0, 0, PX, PX).data;
    const free = (x: number, z: number) => { const [i, j] = [Math.floor(at(x)), Math.floor(at(z))]; return i >= 0 && j >= 0 && i < PX && j < PX && open[(j * PX + i) * 4]! > 200; };
    const clear = (x: number, z: number, d: number) => free(x, z) && free(x + d, z) && free(x - d, z) && free(x, z + d) && free(x, z - d);
    const spots: Array<[number, number, number]> = [];
    for (const { w, p } of t.roads) {
      if (w >= 1.3) continue; // none on expressways
      for (let i = 1, d = r() * 1.4; i < p.length; i++) {
        const [a, b] = [p[i - 1]!, p[i]!], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        for (; d < l; d += 1.4 + r() * 1.6) {
          const s = (r() < 0.5 ? -1 : 1) * (w / 2 + 0.42), x = a[0] + ((b[0] - a[0]) * d - (b[1] - a[1]) * s) / l, z = a[1] + ((b[1] - a[1]) * d + (b[0] - a[0]) * s) / l;
          if (free(x, z)) spots.push([x, z, 0.3 + r() * 0.2]);
        }
        d -= l;
      }
    }
    const STEP = 2.6;
    for (let x = -TILE / 2; x < TILE / 2; x += STEP) for (let z = -TILE / 2; z < TILE / 2; z += STEP) {
      const [a, b] = [x + r() * STEP, z + r() * STEP];
      if (lush && !lush[(Math.min(PX - 1, Math.max(0, Math.floor(at(b)))) * PX + Math.min(PX - 1, Math.max(0, Math.floor(at(a))))) * 4]) continue;
      const wild = clear(a, b, 5);
      if (r() < (wild ? 0.75 : 0.35) && clear(a, b, 0.9)) spots.push([a, b, wild ? 0.5 + r() * 0.4 : 0.34 + r() * 0.24]);
    }
    if (spots.length > 1400) { spots.sort((a, b) => zh(a) - zh(b)); spots.length = 1400; }
    const mesh = new THREE.InstancedMesh(crown, treeMat, spots.length), m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    spots.forEach(([x, z, s], i) => {
      const v = r();
      mesh.setMatrixAt(i, m.compose(v1.set(x, s * 1.3, z), q.setFromAxisAngle(up, v * 6), v2.set(s * (0.9 + v * 0.3), s, s * (1.2 - v * 0.3))));
      mesh.setColorAt(i, leaf(v));
    });
    mesh.castShadow = mesh.receiveShadow = true;
    return mesh;
  }
  const zh = ([x, z]: readonly number[]) => { const s = Math.sin(x! * 127.1 + z! * 311.7) * 43758.5453; return s - Math.floor(s); };
  const [v1, v2] = [new THREE.Vector3(), new THREE.Vector3()];

  // ---------- landmarks ----------
  const landmarks = new THREE.Group();
  scene.add(landmarks);
  {
    const lit = (color: number, glow: number, more = {}) => new THREE.MeshStandardMaterial({ color, emissive: glow, emissiveIntensity: dark ? 0.5 : 0, ...more });
    const add = (g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, to: THREE.Object3D = landmarks) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); to.add(o); return o; };
    // Sultan Mosque: two gold domes and four minarets.
    const gold = lit(0xe0a83a, 0xd98a1a, { metalness: 0.55, roughness: 0.32 }), stone = lit(0xefe3c4, 0x9a7440);
    const dome = new THREE.LatheGeometry(([[0, 1.5], [0.05, 1.32], [0.12, 1.2], [0.42, 1], [0.78, 0.72], [1, 0.36], [1.02, 0.1], [0.9, -0.1], [0.86, -0.4]] as const).map(([x, y]) => new THREE.Vector2(x, y)), 28);
    const [mx, mz] = toXZ(103.858997, 1.302224), long = [0.915, 0.403], len = 6.01;
    for (const s of [-1, 1]) {
      add(dome, gold, mx + long[0]! * len * 0.34 * s, 1.62, mz + long[1]! * len * 0.34 * s).scale.setScalar(0.82);
      for (const k of [-1, 1]) {
        const [x, z] = [mx + long[0]! * len * 0.46 * s - long[1]! * 1.25 * k, mz + long[1]! * len * 0.46 * s + long[0]! * 1.25 * k];
        add(new THREE.CylinderGeometry(0.13, 0.17, 2.5, 10), stone, x, 1.25, z);
        add(dome, gold, x, 2.55, z).scale.setScalar(0.2);
      }
    }
    // Singapore Flyer.
    const wheel = new THREE.Group(), white = lit(0xf2f4f8, 0xbfd0ff, { roughness: 0.4 }), spokes: number[] = [];
    for (const z of [-0.25, 0.25]) add(new THREE.TorusGeometry(7.5, 0.1, 6, 90), white, 0, 0, z, wheel);
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      add(new THREE.CapsuleGeometry(0.2, 0.42, 3, 8), white, Math.cos(a) * 7.85, Math.sin(a) * 7.85, 0, wheel).rotation.x = Math.PI / 2;
      spokes.push(0, 0, 0, Math.cos(a) * 7.5, Math.sin(a) * 7.5, 0);
    }
    wheel.add(new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(spokes, 3)), new THREE.LineBasicMaterial({ color: 0xdfe6f5, transparent: true, opacity: 0.45 })));
    for (const x of [-1, 1]) add(new THREE.CylinderGeometry(0.14, 0.2, 9.3, 8), white, x * 1.6, -4.5, x * 0.6, wheel).rotation.z = x * 0.34;
    const [fx, fz] = toXZ(103.8631, 1.28930);
    wheel.position.set(fx, 9.1, fz);
    wheel.rotation.y = 0.5;
    landmarks.add(wheel);
  }

  return {
    scene,
    sky,
    time,
    exposure: look.exposure,
    /** The picture of the whole island, once it has loaded. */
    setIsland(map: THREE.Texture | null) {
      if (farMat.map !== map) farMat.map?.dispose();
      farMat.map = map;
      if (dark) farMat.emissiveMap = map;
      farMat.needsUpdate = true;
      island.visible = !!map;
    },
    /** Whether this is Singapore, which has landmarks of its own. */
    setHome(home: boolean) { landmarks.userData.away = !home; landmarks.visible = home; },
    /** A tile, centred on (0, 0), ready to be placed. Trees come separately because they're only drawn nearby.
        `twin` is the same tile in the other light: its shapes are shared, so a page with both holds them once. */
    build(t: CityTile, seed: number, twin?: TileModel): TileModel {
      const group = new THREE.Group(), floor = ground(t, seed);
      let roads: THREE.Mesh, blocks: THREE.Mesh, green: THREE.InstancedMesh;
      if (twin) {
        [roads, blocks] = [[1, roadMat], [2, wallMat]].map(([i, m]) => new THREE.Mesh((twin.group.children[i as number] as THREE.Mesh).geometry, m as THREE.Material)) as [THREE.Mesh, THREE.Mesh];
        roads.receiveShadow = blocks.receiveShadow = blocks.castShadow = true;
        green = new THREE.InstancedMesh(crown, treeMat, twin.trees.count);
        green.instanceMatrix = twin.trees.instanceMatrix;
        const r = random(seed + 3);
        for (let i = 0; i < green.count; i++) green.setColorAt(i, leaf(r()));
        green.castShadow = green.receiveShadow = true;
      } else [roads, blocks, green] = [streets(t, seed + 1), buildings(t.buildings, seed + 2), trees(t, seed + 3)];
      group.add(floor.mesh, roads, blocks, green);
      return { group, trees: green, dispose() { floor.free(); roads.geometry.dispose(); blocks.geometry.dispose(); green.dispose(); } };
    },
    /** Follows the camera: haze, sky, and which part of the city casts shadows. */
    follow(camera: THREE.PerspectiveCamera, target: THREE.Vector3, distance: number) {
      fog.near = distance * 0.98 + 40;
      fog.far = distance * 1.34 + 560;
      sky.position.copy(camera.position);
      sky.scale.setScalar(camera.far * 0.9);
      landmarks.visible = distance < 1600 && !landmarks.userData.away;
      const reach = Math.min(260, Math.max(70, distance * 0.75));
      const cam = sun.shadow.camera;
      if (Math.abs(cam.right - reach) > reach * 0.2 || sun.target.position.distanceTo(target) > reach * 0.25) {
        Object.assign(cam, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: reach * 4 });
        cam.updateProjectionMatrix();
        const [x, y, z] = look.sunFrom, k = (reach * 1.9) / Math.hypot(x, y, z);
        sun.target.position.copy(target);
        sun.position.set(target.x + x * k, y * k, target.z + z * k);
        sun.shadow.needsUpdate = true;
      }
    },
    /** 2 up close, 1 as simple shapes, 0 none. */
    treeDetail(t: TileModel, level: 0 | 1 | 2) { t.trees.visible = level > 0; t.trees.geometry = level === 2 ? crown : far; t.trees.castShadow = level === 2; },
    shadowsChanged() { sun.shadow.needsUpdate = true; },
    dispose() {
      scene.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose(); for (const x of [m.material].flat()) x?.dispose(); });
      pond.dispose();
      crown.dispose();
      far.dispose();
      [roadMat, wallMat, treeMat].forEach((m) => m.dispose());
      farMat.map?.dispose();
      scene.environment?.dispose();
      sun.shadow.map?.dispose();
    },
  };
}
export type World = ReturnType<typeof createWorld>;

/** What lies around a city abroad, seen from far away: the counterpart of Singapore's island picture. Until the data has come, plain ground. */
export function farPicture(o: Overview | null, dark: boolean, closer?: Overview): THREE.Texture {
  const c = document.createElement('canvas'), k = closer ? 0.5 : 0.32;
  [c.width, c.height] = [HALF.x * 2 * k, HALF.z * 2 * k];
  const g = c.getContext('2d')!, path = (p: XZ[]) => p.forEach(([x, z], i) => (i ? g.lineTo((x + HALF.x) * k, (z + HALF.z) * k) : g.moveTo((x + HALF.x) * k, (z + HALF.z) * k)));
  const trace = (shapes: XZ[][][]) => { g.beginPath(); for (const p of shapes.flat()) { path(p); g.closePath(); } };
  const fill = (shapes: XZ[][][]) => { for (const s of shapes) { trace([s]); g.fill('evenodd'); } };
  // Roofs as specks where people live, the same ones every time.
  const specks = document.createElement('canvas'), s = specks.getContext('2d')!, r = random(11);
  specks.width = specks.height = 256;
  for (let i = 0; i < 5200; i++) {
    const v = r();
    s.fillStyle = dark ? (v > 0.93 ? 'rgba(255,196,130,.75)' : `rgba(${70 + v * 40},${66 + v * 36},${84 + v * 40},.5)`) : v > 0.78 ? 'rgba(178,118,88,.5)' : v > 0.4 ? 'rgba(232,229,222,.6)' : 'rgba(104,108,114,.32)';
    s.fillRect(r() * 256, r() * 256, 1 + r() * 2, 1 + r() * 2);
  }
  g.lineCap = g.lineJoin = 'round';
  const draw = (o: Overview | null) => {
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = dark ? '#28292b' : '#9aa179';
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = dark ? '#1e2b21' : '#5e7c45';
    fill(o?.green ?? []);
    for (const style of [dark ? '#302e34' : '#b3b0a6', g.createPattern(specks, 'repeat')!]) { g.fillStyle = style; trace(o?.town ?? []); g.fill('nonzero'); }
    for (const [grow, color] of (dark ? [[5, 'rgba(255,178,106,.12)'], [1, 'rgba(255,190,130,.75)']] : [[1, '#f3efe6']]) as Array<[number, string]>) {
      g.strokeStyle = color;
      for (const { w, p } of o?.roads ?? []) { g.lineWidth = (w > 1.1 ? 1.5 : 0.8) * grow; g.beginPath(); path(p); g.stroke(); }
    }
    g.globalCompositeOperation = 'destination-out';
    g.fillStyle = '#000';
    fill(o?.water ?? []);
  };
  draw(o);
  if (closer) { // drawn over the middle, where more is known
    g.beginPath();
    g.rect((HALF.x - CLOSER.x) * k, (HALF.z - CLOSER.z) * k, CLOSER.x * 2 * k, CLOSER.z * 2 * k);
    g.clip();
    draw(closer);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
