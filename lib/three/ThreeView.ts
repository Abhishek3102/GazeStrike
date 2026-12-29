import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { ENEMIES, TAN_HALF_FOV, getEnv } from "@/lib/engine/content";
import type { Enemy, EnemyType, GameState, RenderView } from "@/lib/engine/types";

/** WebGL2 check. Three.js r163+ needs WebGL2. */
let webglProbe: boolean | null = null;
export function webglAvailable(): boolean {
  if (webglProbe !== null) return webglProbe;
  try {
    const c = document.createElement("canvas");
    const gl = c.getContext("webgl2");
    webglProbe = !!gl && !gl.isContextLost();
  } catch {
    webglProbe = false;
  }
  return webglProbe;
}

function makeGlowTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.25, "rgba(255,255,255,0.75)");
  g.addColorStop(0.55, "rgba(255,255,255,0.22)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeCloudTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  g.addColorStop(0, "rgba(255,255,255,0.9)");
  g.addColorStop(0.45, "rgba(255,255,255,0.4)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeSmokeTexture(): THREE.CanvasTexture {
  const size = 96;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  g.addColorStop(0, "rgba(255,255,255,0.55)");
  g.addColorStop(0.5, "rgba(255,255,255,0.28)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Swept wing lying in the XZ plane, root at x=0, spanning +X. */
function wingGeo(span: number, rootChord: number, tipChord: number, sweep: number, thick = 0.18): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(0, rootChord * 0.5);
  s.lineTo(span, rootChord * 0.5 - sweep + tipChord * 0.5);
  s.lineTo(span, rootChord * 0.5 - sweep - tipChord * 0.5);
  s.lineTo(0, -rootChord * 0.5);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: false });
  g.rotateX(Math.PI / 2);
  g.translate(0, thick / 2, 0);
  return g;
}

interface EnemyVisual {
  group: THREE.Group;
  glow: THREE.Sprite;
  glowMat: THREE.SpriteMaterial;
  bodyMats: THREE.Material[];
  accent: THREE.MeshStandardMaterial;
  extras: THREE.Object3D[];
  created: number;
}

interface SmokePart {
  sprite: THREE.Sprite;
  v: THREE.Vector3;
  life: number;
  max: number;
  grow: number;
  startSize: number;
}

const _v = new THREE.Vector3();
const _from = new THREE.Vector3();
const _to = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _jetPos = new THREE.Vector3();

export class ThreeView implements RenderView {
  readonly mode = "3d" as const;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private quality: "low" | "high";
  private w = 1;
  private h = 1;
  private time = 0;
  private camFov = 62;

  private composer: EffectComposer | null = null;
  private bloom: UnrealBloomPass | null = null;

  private glowTex = makeGlowTexture();
  private cloudTex = makeCloudTexture();
  private smokeTex = makeSmokeTexture();
  private sky!: THREE.Mesh;
  private skyMat!: THREE.ShaderMaterial;
  private sunSprite!: THREE.Sprite;
  private sunLight!: THREE.DirectionalLight;
  private hemi!: THREE.HemisphereLight;
  private terrain!: THREE.Mesh;
  private water!: THREE.Mesh;
  private waterMat!: THREE.ShaderMaterial;
  private city = new THREE.Group();
  private cityBlocks: THREE.Object3D[] = [];
  private clouds: THREE.Mesh[] = [];
  private cloudMat!: THREE.MeshBasicMaterial;
  private stars!: THREE.Points;
  private rain: THREE.Points | null = null;
  private rainVel: Float32Array | null = null;
  private planet: THREE.Group;
  private cockpit = new THREE.Group();
  private envId: string;
  private fovDeg: number;

  private playerJet!: THREE.Group;
  private jetFlames: THREE.Mesh[] = [];
  private jetTrails: THREE.Sprite[] = [];
  private jetGlow!: THREE.Sprite;
  private wingGroup: THREE.Group | null = null;
  private wingKind: string | null = null;
  private wingFlames: THREE.Mesh[] = [];

  private geoCache = new Map<string, THREE.BufferGeometry>();
  private visuals = new Map<number, EnemyVisual>();

  private tracerPool: THREE.Mesh[] = [];
  private tracerMats: { player: THREE.MeshBasicMaterial; enemy: THREE.MeshBasicMaterial };
  private fxSprites: THREE.Sprite[] = [];
  private fxMats: { [key: string]: number } = {};
  private smokePool: THREE.Sprite[] = [];
  private smokeParts: SmokePart[] = [];
  private smokeAcc = 0;
  private dmgSmokeAcc = 0;

  private debrisPos!: THREE.BufferGeometry;
  private debris: { p: THREE.Vector3; v: THREE.Vector3; life: number; max: number }[] = [];
  private debrisPoints!: THREE.Points;
  private debrisData!: Float32Array;

  constructor(canvas: HTMLCanvasElement, state: GameState, quality: "low" | "high") {
    this.quality = quality;
    this.envId = state.env;
    const env = getEnv(state.env);

    const attrs: WebGLContextAttributes = {
      antialias: quality === "high",
      alpha: false,
      depth: true,
      stencil: false,
      powerPreference: "high-performance",
    };
    const gl = canvas.getContext("webgl2", attrs);
    if (!gl || gl.isContextLost()) throw new Error("WebGL2 context unavailable or lost");
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      context: gl,
      antialias: quality === "high",
      alpha: false,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, quality === "low" ? 0.75 : 1.5));
    this.renderer.setClearColor(new THREE.Color(env.skyBottom), 1);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.fovDeg = 62;
    this.camera = new THREE.PerspectiveCamera(this.fovDeg, 1, 0.5, 1400);
    this.camera.position.set(0, 0, 0);
    this.scene.add(this.camera);

    this.scene.fog = new THREE.FogExp2(new THREE.Color(env.fog), env.fogDensity);

    // ---- sky dome
    this.skyMat = new THREE.ShaderMaterial({
      uniforms: {
        topColor: { value: new THREE.Color(env.skyTop) },
        bottomColor: { value: new THREE.Color(env.skyBottom) },
        flash: { value: 0 },
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform vec3 topColor;
        uniform vec3 bottomColor;
        uniform float flash;
        varying vec3 vDir;
        void main() {
          float t = clamp(vDir.y * 1.35 + 0.2, 0.0, 1.0);
          vec3 col = mix(bottomColor, topColor, t);
          float glow = pow(clamp(vDir.y * 0.5 + 0.5, 0.0, 1.0), 6.0) * 0.18;
          col += bottomColor * glow;
          col += vec3(0.55, 0.65, 0.85) * flash;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(900, 32, 16), this.skyMat);
    this.sky.renderOrder = -10;
    this.scene.add(this.sky);

    // ---- lights
    this.hemi = new THREE.HemisphereLight(new THREE.Color(env.skyTop), new THREE.Color(env.terrain), env.ambient);
    this.scene.add(this.hemi);
    this.sunLight = new THREE.DirectionalLight(new THREE.Color(env.sun), env.sunIntensity);
    this.sunLight.position.set(60, 80, 40);
    this.scene.add(this.sunLight);
    const rim = new THREE.DirectionalLight(new THREE.Color("#7fb6ff"), 0.8);
    rim.position.set(-80, 40, -60);
    this.scene.add(rim);

    // ---- sun sprite
    const sunMat = new THREE.SpriteMaterial({
      map: this.glowTex,
      color: new THREE.Color(env.sun),
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
      fog: false,
      transparent: true,
    });
    this.sunSprite = new THREE.Sprite(sunMat);
    this.sunSprite.scale.set(170, 170, 1);
    this.sunSprite.renderOrder = -5;
    this.scene.add(this.sunSprite);

    // ---- water (all sea environments)
    this.buildWater(env.id);

    // ---- terrain (desert canyon only)
    const terrainGeo = this.buildTerrainGeometry(env.id === "desert" ? 30 : 14);
    const terrainMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(env.terrain),
      roughness: 0.95,
      metalness: 0.05,
      flatShading: true,
    });
    this.terrain = new THREE.Mesh(terrainGeo, terrainMat);
    this.terrain.rotation.x = -Math.PI / 2;
    this.terrain.position.y = -58;
    this.scene.add(this.terrain);

    // ---- floating city (Glass Harbour)
    this.buildCity();
    this.scene.add(this.city);

    // ---- clouds
    this.cloudMat = new THREE.MeshBasicMaterial({
      map: this.cloudTex,
      transparent: true,
      opacity: state.env === "storm" ? 0.5 : 0.36,
      color: new THREE.Color(env.cloud),
      depthWrite: false,
      fog: true,
    });
    const cloudGeo = new THREE.PlaneGeometry(1, 1);
    const cloudCount = Math.round(env.cloudCount * (quality === "low" ? 0.55 : 1));
    for (let i = 0; i < cloudCount; i++) {
      const m = new THREE.Mesh(cloudGeo, this.cloudMat);
      const s = 90 + Math.random() * 260;
      m.scale.set(s * 1.8, s, 1);
      m.position.set((Math.random() - 0.5) * 780, -34 + Math.random() * 120, -820 + Math.random() * 760);
      m.userData.speed = 34 + Math.random() * 46;
      this.clouds.push(m);
      this.scene.add(m);
    }

    // ---- stars
    this.stars = this.buildStars();
    this.stars.visible = env.stars;
    this.scene.add(this.stars);

    // ---- planet (orbital)
    this.planet = this.buildPlanet();
    this.planet.visible = env.planet;
    this.scene.add(this.planet);

    // ---- rain (storm)
    if (env.rain) this.buildRain();

    // ---- player jet (child of camera so it stays framed like a chase cam)
    this.buildPlayerJet();
    this.camera.add(this.cockpit);
    this.buildCockpit();

    // ---- shared pools
    const tracerGeo = new THREE.BoxGeometry(0.26, 0.26, 1);
    tracerGeo.translate(0, 0, 0.5);
    this.tracerMats = {
      player: new THREE.MeshBasicMaterial({
        color: new THREE.Color("#7DF2FF"),
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      }),
      enemy: new THREE.MeshBasicMaterial({
        color: new THREE.Color("#FF8A3D"),
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      }),
    };
    for (let i = 0; i < 48; i++) {
      const m = new THREE.Mesh(tracerGeo, this.tracerMats.enemy);
      m.visible = false;
      m.frustumCulled = false;
      this.tracerPool.push(m);
      this.scene.add(m);
    }

    for (let i = 0; i < 44; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this.glowTex,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
        fog: false,
        opacity: 0,
      });
      const s = new THREE.Sprite(mat);
      s.visible = false;
      this.fxSprites.push(s);
      this.scene.add(s);
    }

    // smoke puffs (normal blending, dark grey)
    for (let i = 0; i < 40; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this.smokeTex,
        transparent: true,
        depthWrite: false,
        fog: true,
        opacity: 0,
        color: new THREE.Color("#2a2f3a"),
      });
      const s = new THREE.Sprite(mat);
      s.visible = false;
      this.smokePool.push(s);
      this.scene.add(s);
    }

    this.debrisData = new Float32Array(240 * 3);
    this.debrisPos = new THREE.BufferGeometry();
    this.debrisPos.setAttribute("position", new THREE.BufferAttribute(this.debrisData, 3));
    this.debrisPoints = new THREE.Points(
      this.debrisPos,
      new THREE.PointsMaterial({
        color: new THREE.Color("#FFD166"),
        size: 1.4,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      })
    );
    this.debrisPoints.frustumCulled = false;
    this.scene.add(this.debrisPoints);

    // ---- bloom on high quality
    if (quality === "high") {
      try {
        this.composer = new EffectComposer(this.renderer);
        this.composer.addPass(new RenderPass(this.scene, this.camera));
        this.bloom = new UnrealBloomPass(new THREE.Vector2(this.w, this.h), 0.5, 0.55, 0.72);
        this.composer.addPass(this.bloom);
        this.composer.addPass(new OutputPass());
      } catch {
        this.composer = null;
        this.bloom = null;
      }
    }

    this.applyEnv(state);
    this.resize(window.innerWidth, window.innerHeight);
  }

  // ------------------------------------------------------------------ builders

  private geo(key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
    let g = this.geoCache.get(key);
    if (!g) {
      g = make();
      this.geoCache.set(key, g);
    }
    return g;
  }

  private buildWater(envId: string): void {
    const env = getEnv(envId);
    const deep = new THREE.Color(env.terrain);
    const shallow = deep.clone().lerp(new THREE.Color("#3B9CC0"), 0.55);
    this.waterMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uDeep: { value: deep },
        uShallow: { value: shallow },
        uSun: { value: new THREE.Color(env.sun) },
        uFog: { value: new THREE.Color(env.fog) },
        uFogDensity: { value: env.fogDensity },
      },
      vertexShader: `
        varying vec3 vWorld;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorld = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uDeep;
        uniform vec3 uShallow;
        uniform vec3 uSun;
        uniform vec3 uFog;
        uniform float uFogDensity;
        varying vec3 vWorld;
        void main() {
          vec2 p = vWorld.xz;
          float a = p.x * 0.045 + uTime * 1.3;
          float b = p.y * 0.06 - uTime * 1.7;
          float c = (p.x + p.y) * 0.028 + uTime * 0.9;
          float h = sin(a) * 0.5 + sin(b) * 0.4 + sin(c) * 0.35;
          vec2 g = vec2(
            0.045 * cos(a) * 0.5 + 0.028 * cos(c) * 0.35,
            0.06 * cos(b) * 0.4 + 0.028 * cos(c) * 0.35
          );
          vec3 n = normalize(vec3(-g.x * 7.0, 1.0, -g.y * 7.0));
          vec3 v = normalize(cameraPosition - vWorld);
          float fres = pow(1.0 - max(dot(n, v), 0.0), 3.0);
          vec3 col = mix(uDeep, uShallow, clamp(h * 0.4 + 0.45, 0.0, 1.0));
          col = mix(col, uSun, fres * 0.22);
          float sparkle = smoothstep(0.55, 0.85, h);
          col += uShallow * sparkle * 0.35;
          vec3 l = normalize(vec3(0.3, 0.45, -0.8));
          float spec = pow(max(dot(reflect(-l, n), v), 0.0), 70.0);
          col += uSun * spec * 1.8;
          float dist = length(cameraPosition - vWorld);
          float fogF = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
          col = mix(col, uFog, clamp(fogF, 0.0, 1.0));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
      fog: false,
      toneMapped: false,
    });
    const geo = new THREE.PlaneGeometry(4200, 4200, 1, 1);
    this.water = new THREE.Mesh(geo, this.waterMat);
    this.water.rotation.x = -Math.PI / 2;
    this.water.position.set(0, -42, -1400);
    this.scene.add(this.water);
  }

  private buildTerrainGeometry(amp: number): THREE.BufferGeometry {
    const geo = new THREE.PlaneGeometry(2600, 2600, 48, 48);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const n =
        Math.sin(x * 0.011) * Math.cos(y * 0.013) * 0.55 +
        Math.sin(x * 0.027 + 1.3) * Math.sin(y * 0.021 + 0.4) * 0.3 +
        Math.sin((x + y) * 0.006) * 0.35;
      pos.setZ(i, n * amp);
    }
    geo.computeVertexNormals();
    return geo;
  }

  private buildCity(): void {
    const concrete = new THREE.MeshStandardMaterial({ color: new THREE.Color("#33486B"), roughness: 0.75, metalness: 0.15, flatShading: true });
    const darkMetal = new THREE.MeshStandardMaterial({ color: new THREE.Color("#1E2C45"), roughness: 0.55, metalness: 0.25, flatShading: true });
    const winWarm = new THREE.MeshBasicMaterial({ color: new THREE.Color("#FFD58A"), fog: true });
    const winCool = new THREE.MeshBasicMaterial({ color: new THREE.Color("#6FE6FF"), fog: true });
    const box = new THREE.BoxGeometry(1, 1, 1);
    let seed = 7;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed % 1000) / 1000;
    };
    for (let b = 0; b < 9; b++) {
      const platform = new THREE.Group();
      const side = b % 2 === 0 ? -1 : 1;
      platform.position.set(side * (72 + rnd() * 320), -42, -90 - b * 96 - rnd() * 40);
      platform.userData.speed = 0.8 + rnd() * 0.5;
      // floating base
      const base = new THREE.Mesh(box, concrete);
      base.scale.set(46 + rnd() * 30, 3, 40 + rnd() * 24);
      base.position.y = 1.5;
      platform.add(base);
      const under = new THREE.Mesh(box, darkMetal);
      under.scale.set(30, 10, 26);
      under.position.y = -6;
      platform.add(under);
      // towers
      const towers = 3 + Math.floor(rnd() * 4);
      for (let i = 0; i < towers; i++) {
        const h = 26 + rnd() * 62;
        const tw = 8 + rnd() * 12;
        const tower = new THREE.Mesh(box, i % 2 ? darkMetal : concrete);
        tower.scale.set(tw, h, tw);
        tower.position.set((rnd() - 0.5) * 42, h / 2 + 2, (rnd() - 0.5) * 36);
        platform.add(tower);
        // glowing window strips
        const strips = 2 + Math.floor(rnd() * 2);
        for (let k = 0; k < strips; k++) {
          const strip = new THREE.Mesh(box, rnd() > 0.35 ? winWarm : winCool);
          strip.scale.set(tw * 0.7, 0.5, 0.3);
          strip.position.set(tower.position.x, 8 + k * (h / (strips + 1)), tower.position.z + tw * 0.5 + 0.15);
          platform.add(strip);
        }
        // rooftop light
        const beacon = new THREE.Mesh(box, winCool);
        beacon.scale.set(1.4, 1.4, 1.4);
        beacon.position.set(tower.position.x, h + 4, tower.position.z);
        platform.add(beacon);
      }
      this.city.add(platform);
      this.cityBlocks.push(platform);
    }
  }

  private buildStars(): THREE.Points {
    const n = 700;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const th = Math.random() * Math.PI * 2;
      const ph = Math.acos(0.02 + Math.random() * 0.98);
      const r = 720;
      arr[i * 3] = Math.sin(ph) * Math.cos(th) * r;
      arr[i * 3 + 1] = Math.cos(ph) * r * 0.9 + 20;
      arr[i * 3 + 2] = Math.sin(ph) * Math.sin(th) * r;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(arr, 3));
    return new THREE.Points(
      geo,
      new THREE.PointsMaterial({ color: 0xeaf4ff, size: 1.6, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.85 })
    );
  }

  private buildPlanet(): THREE.Group {
    const g = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.SphereGeometry(150, 32, 24),
      new THREE.MeshStandardMaterial({ color: new THREE.Color("#2A4A9F"), roughness: 0.85, metalness: 0.05, emissive: new THREE.Color("#101C4A"), emissiveIntensity: 0.6, fog: false })
    );
    const glow = new THREE.Mesh(
      new THREE.SphereGeometry(154, 24, 18),
      new THREE.MeshBasicMaterial({ color: new THREE.Color("#6FB4FF"), transparent: true, opacity: 0.14, fog: false, side: THREE.BackSide })
    );
    const lines = new THREE.Mesh(
      new THREE.SphereGeometry(150.8, 20, 14),
      new THREE.MeshBasicMaterial({ color: new THREE.Color("#8FB4FF"), wireframe: true, transparent: true, opacity: 0.1, fog: false })
    );
    g.add(body, glow, lines);
    g.position.set(150, -210, -560);
    return g;
  }

  private buildRain(): void {
    const n = this.quality === "low" ? 450 : 900;
    const arr = new Float32Array(n * 3);
    this.rainVel = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      arr[i * 3] = (Math.random() - 0.5) * 160;
      arr[i * 3 + 1] = Math.random() * 90 - 40;
      arr[i * 3 + 2] = -Math.random() * 160 - 5;
      this.rainVel[i] = 110 + Math.random() * 70;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(arr, 3));
    this.rain = new THREE.Points(
      geo,
      new THREE.PointsMaterial({ color: 0xbfe3ff, size: 0.5, transparent: true, opacity: 0.55, depthWrite: false, fog: false })
    );
    this.rain.frustumCulled = false;
    this.scene.add(this.rain);
  }

  /** Procedural fighter jet, nose toward -Z, tail toward the camera. */
  private buildJet(
    bodyHex: string,
    accentHex: string,
    flameHex: string
  ): { group: THREE.Group; flames: THREE.Mesh[]; trails: THREE.Sprite[]; glow: THREE.Sprite; accentMat: THREE.MeshStandardMaterial } {
    const g = new THREE.Group();
    const body = new THREE.MeshStandardMaterial({ color: new THREE.Color(bodyHex), roughness: 0.45, metalness: 0.28, flatShading: true, side: THREE.DoubleSide });
    const dark = new THREE.MeshStandardMaterial({ color: new THREE.Color("#18243A"), roughness: 0.5, metalness: 0.3, flatShading: true, side: THREE.DoubleSide });
    const accent = new THREE.MeshStandardMaterial({ color: new THREE.Color(accentHex), emissive: new THREE.Color(accentHex), emissiveIntensity: 1.0, roughness: 0.35, metalness: 0.2, flatShading: true, side: THREE.DoubleSide });
    const glass = new THREE.MeshStandardMaterial({ color: new THREE.Color("#164460"), roughness: 0.1, metalness: 0.4, emissive: new THREE.Color("#2AA8D0"), emissiveIntensity: 0.7, side: THREE.DoubleSide });
    const flameMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(flameHex), transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });

    const add = (key: string, make: () => THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => {
      const m = new THREE.Mesh(this.geo(key, make), mat);
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, rz);
      m.scale.set(sx, sy, sz);
      g.add(m);
      return m;
    };

    // fuselage + nose + canopy
    add("cyl", () => new THREE.CylinderGeometry(0.5, 0.5, 1, 12), body, 0, 0, 0, Math.PI / 2, 0, 0, 1.3, 5.6, 1.05);
    add("cone", () => new THREE.ConeGeometry(0.5, 1, 12), body, 0, 0, -3.9, -Math.PI / 2, 0, 0, 0.95, 2.6, 0.95);
    add("sphere", () => new THREE.SphereGeometry(0.5, 14, 10), glass, 0, 0.55, -1.25, 0, 0, 0, 0.95, 0.72, 2.7);
    add("box", () => new THREE.BoxGeometry(1, 1, 1), accent, 0, -0.42, -2.2, 0, 0, 0, 0.5, 0.14, 1.6);

    // wings + wingtip lights
    for (const side of [-1, 1]) {
      add("wingBig", () => wingGeo(3.9, 2.6, 1.0, 1.7), body, side * 0.55, -0.1, 0.2, 0, 0, side * 0.05, side, 1, 1.15);
      add("wingSmall", () => wingGeo(1.9, 1.2, 0.55, 0.7), body, side * 0.42, 0.06, 2.0, 0, 0, 0, side, 1, 1.1);
      add("box", () => new THREE.BoxGeometry(1, 1, 1), accent, side * 2.6, -0.02, 0.95, 0, 0, 0, 1.6, 0.08, 0.24);
      // tail fins
      add("wingSmall", () => wingGeo(1.5, 1.4, 0.5, 0.85), dark, side * 0.5, 0.65, 1.9, 0, side * 0.28, side * 0.42, side, 1, 0.75);
      // engines
      add("cyl", () => new THREE.CylinderGeometry(0.42, 0.48, 1, 10), dark, side * 0.62, 0, 2.6, Math.PI / 2, 0, 0, 1, 1.5, 1);
      add("disc", () => new THREE.CircleGeometry(0.5, 16), accent, side * 0.62, 0, 3.36, 0, 0, 0, 0.74, 0.74, 1);
    }

    // afterburner flames
    const flames: THREE.Mesh[] = [];
    for (const side of [-1, 1]) {
      const flame = add("flame", () => {
        const c = new THREE.ConeGeometry(0.4, 2.2, 8);
        c.rotateX(Math.PI / 2);
        c.translate(0, 0, 1.1);
        return c;
      }, flameMat, side * 0.62, 0, 3.4, 0, 0, 0, 1, 1, 1);
      flames.push(flame);
    }

    // wing trail sprites (only for the player jet)
    const trails: THREE.Sprite[] = [];
    for (const side of [-1, 1]) {
      const mat = new THREE.SpriteMaterial({ map: this.glowTex, color: new THREE.Color(accentHex), transparent: true, opacity: 0.0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
      const s = new THREE.Sprite(mat);
      s.position.set(side * 4.25, -0.05, 1.4);
      s.scale.set(0.9, 3.6, 1);
      g.add(s);
      trails.push(s);
    }

    const glowMat = new THREE.SpriteMaterial({ map: this.glowTex, color: new THREE.Color(flameHex), transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    const glow = new THREE.Sprite(glowMat);
    glow.position.set(0, 0, 3.6);
    glow.scale.set(4.4, 4.4, 1);
    g.add(glow);

    return { group: g, flames, trails, glow, accentMat: accent };
  }

  private buildPlayerJet(): void {
    const jet = this.buildJet("#3E76B4", "#22E6FF", "#66E8FF");
    this.playerJet = jet.group;
    this.jetFlames = jet.flames;
    this.jetTrails = jet.trails;
    this.jetGlow = jet.glow;
    this.playerJet.scale.setScalar(0.9);
    this.playerJet.position.set(0, -3.05, -10.4);
    this.camera.add(this.playerJet);
  }

  private buildCockpit(): void {
    const dark = new THREE.MeshStandardMaterial({ color: new THREE.Color("#0B1729"), roughness: 0.6, metalness: 0.5, fog: false, side: THREE.DoubleSide });
    const frame = new THREE.MeshStandardMaterial({ color: new THREE.Color("#1B3050"), roughness: 0.35, metalness: 0.75, fog: false, side: THREE.DoubleSide });
    const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color("#22E6FF"), fog: false, transparent: true, opacity: 0.8 });
    const amber = new THREE.MeshBasicMaterial({ color: new THREE.Color("#FFB24D"), fog: false, transparent: true, opacity: 0.75 });
    const screen = new THREE.MeshBasicMaterial({ color: new THREE.Color("#0B3E52"), fog: false });

    // dashboard wedge and coaming
    const dash = new THREE.Mesh(new THREE.BoxGeometry(17, 2.8, 3.4), dark);
    dash.position.set(0, -4.6, -5.2);
    dash.rotation.x = 0.34;
    this.cockpit.add(dash);
    const dashTop = new THREE.Mesh(new THREE.BoxGeometry(17.4, 0.18, 0.6), frame);
    dashTop.position.set(0, -3.32, -4.9);
    this.cockpit.add(dashTop);
    const strip = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.06, 0.07), glow);
    strip.position.set(0, -3.2, -4.8);
    this.cockpit.add(strip);
    for (const side of [-1, 1]) {
      const stripS = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.06, 0.07), glow);
      stripS.position.set(side * 5.6, -3.2, -4.8);
      this.cockpit.add(stripS);
      // side consoles
      const console = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.0, 4.6), dark);
      console.position.set(side * 6.3, -3.5, -3.6);
      console.rotation.z = side * 0.28;
      this.cockpit.add(console);
      const btnL = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.06, 0.2), side < 0 ? glow : amber);
      btnL.position.set(side * 6.1, -2.98, -4.4);
      this.cockpit.add(btnL);
      // canopy struts
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.3, 13.5, 0.3), frame);
      strut.position.set(side * 5.8, -0.2, -5.9);
      strut.rotation.z = side * 0.34;
      this.cockpit.add(strut);
    }
    const topBar = new THREE.Mesh(new THREE.BoxGeometry(14.5, 0.36, 0.36), frame);
    topBar.position.set(0, 5.55, -5.9);
    this.cockpit.add(topBar);
    const topGlow = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.06, 0.06), glow);
    topGlow.position.set(0, 5.32, -5.62);
    this.cockpit.add(topGlow);

    // instrument screens (MFDs)
    for (const side of [-1, 1]) {
      const mfdFrame = new THREE.Mesh(new THREE.BoxGeometry(3.0, 1.9, 0.12), frame);
      mfdFrame.position.set(side * 3.0, -4.18, -4.6);
      mfdFrame.rotation.x = -0.42;
      this.cockpit.add(mfdFrame);
      const mfd = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.5), screen);
      mfd.position.set(side * 3.0, -4.2, -4.53);
      mfd.rotation.x = -0.42;
      this.cockpit.add(mfd);
      const scan = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 0.08), glow);
      scan.position.set(side * 3.0, -4.12, -4.47);
      scan.rotation.x = -0.42;
      this.cockpit.add(scan);
    }

    // control stick and gloved hands
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 1.7, 8), frame);
    stick.position.set(-1.3, -4.0, -3.5);
    this.cockpit.add(stick);
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.6, 0.34), dark);
    grip.position.set(-1.3, -3.2, -3.5);
    this.cockpit.add(grip);
    const glove = new THREE.MeshStandardMaterial({ color: new THREE.Color("#233247"), roughness: 0.8, metalness: 0.1, fog: false });
    const handR = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.52, 0.85), glove);
    handR.position.set(-1.25, -3.45, -3.2);
    handR.rotation.z = 0.25;
    this.cockpit.add(handR);
    const throttle = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.6, 0.5), dark);
    throttle.position.set(2.4, -3.75, -3.3);
    this.cockpit.add(throttle);
    const handL = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.5, 0.85), glove);
    handL.position.set(2.4, -3.6, -3.0);
    this.cockpit.add(handL);
    const sleeveR = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.66, 2.2), dark);
    sleeveR.position.set(-1.55, -3.95, -2.0);
    sleeveR.rotation.x = 0.2;
    this.cockpit.add(sleeveR);

    // nose of the aircraft seen ahead below the gunsight
    const nose = new THREE.Mesh(
      new THREE.ConeGeometry(0.8, 16, 12),
      new THREE.MeshStandardMaterial({ color: new THREE.Color("#27486F"), roughness: 0.42, metalness: 0.65, fog: false })
    );
    nose.rotation.x = -Math.PI / 2;
    nose.position.set(0, -4.0, -12.8);
    this.cockpit.add(nose);
    const noseTip = new THREE.Mesh(
      new THREE.ConeGeometry(0.22, 2.4, 8),
      new THREE.MeshBasicMaterial({ color: new THREE.Color("#22E6FF"), fog: false })
    );
    noseTip.rotation.x = -Math.PI / 2;
    noseTip.position.set(0, -4.0, -21.7);
    this.cockpit.add(noseTip);
  }

  private applyEnv(state: GameState): void {
    const env = getEnv(state.env);
    this.envId = env.id;
    this.skyMat.uniforms.topColor.value.set(env.skyTop);
    this.skyMat.uniforms.bottomColor.value.set(env.skyBottom);
    (this.scene.fog as THREE.FogExp2).color.set(env.fog);
    (this.scene.fog as THREE.FogExp2).density = env.fogDensity;
    this.hemi.color.set(env.skyTop);
    this.hemi.groundColor.set(env.terrain);
    this.hemi.intensity = env.ambient;
    this.sunLight.color.set(env.sun);
    this.sunLight.intensity = env.sunIntensity;
    (this.terrain.material as THREE.MeshStandardMaterial).color.set(env.terrain);
    this.cloudMat.color.set(env.cloud);
    this.cloudMat.opacity = env.id === "storm" ? 0.5 : 0.36;
    this.stars.visible = env.stars;
    this.planet.visible = env.planet;
    const sea = env.id === "dawn" || env.id === "night" || env.id === "storm";
    this.water.visible = sea;
    this.terrain.visible = env.id === "desert";
    this.city.visible = sea;
    this.renderer.setClearColor(new THREE.Color(env.skyBottom), 1);
    (this.sunSprite.material as THREE.SpriteMaterial).color.set(env.sun);
    if (this.waterMat) {
      const deep = new THREE.Color(env.terrain);
      this.waterMat.uniforms.uDeep.value.copy(deep);
      this.waterMat.uniforms.uShallow.value.copy(deep).lerp(new THREE.Color("#3B9CC0"), 0.55);
      this.waterMat.uniforms.uSun.value.set(env.sun);
      this.waterMat.uniforms.uFog.value.set(env.fog);
      this.waterMat.uniforms.uFogDensity.value = env.fogDensity;
    }
  }

  // ------------------------------------------------------------------- enemies

  private createEnemyVisual(e: Enemy): EnemyVisual {
    const def = ENEMIES[e.type];
    const col = new THREE.Color(def.color);
    const group = new THREE.Group();
    const extras: THREE.Object3D[] = [];

    const body = new THREE.MeshStandardMaterial({ color: new THREE.Color("#44597C"), roughness: 0.48, metalness: 0.28, flatShading: true, side: THREE.DoubleSide });
    const dark = new THREE.MeshStandardMaterial({ color: new THREE.Color("#1D2940"), roughness: 0.5, metalness: 0.3, flatShading: true, side: THREE.DoubleSide });
    const accent = new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 1.1, roughness: 0.35, metalness: 0.2, flatShading: true, side: THREE.DoubleSide });
    const glass = new THREE.MeshStandardMaterial({ color: new THREE.Color("#164460"), roughness: 0.1, metalness: 0.4, emissive: new THREE.Color("#2AA8D0"), emissiveIntensity: 0.7, side: THREE.DoubleSide });
    const flameMat = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });

    const add = (key: string, make: () => THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => {
      const m = new THREE.Mesh(this.geo(key, make), mat);
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, rz);
      m.scale.set(sx, sy, sz);
      group.add(m);
      return m;
    };
    const wing = (key: "wingBig" | "wingMid" | "wingSmall", mat: THREE.Material, x: number, y: number, z: number, scale: number, sweepScale = 1) => {
      const make =
        key === "wingBig"
          ? () => wingGeo(3.2, 2.4, 1.0, 1.3)
          : key === "wingMid"
            ? () => wingGeo(2.4, 1.8, 0.8, 1.0)
            : () => wingGeo(1.8, 1.4, 0.7, 0.75);
      for (const side of [-1, 1]) {
        add(key, make, mat, side * x, y, z, 0, 0, side * 0.06, side * scale, 1, scale * sweepScale);
      }
    };

    const cyl = () => new THREE.CylinderGeometry(0.5, 0.5, 1, 12);
    const cone = () => new THREE.ConeGeometry(0.5, 1, 12);
    const sph = () => new THREE.SphereGeometry(0.5, 14, 10);
    const boxG = () => new THREE.BoxGeometry(1, 1, 1);
    const octa = () => new THREE.OctahedronGeometry(0.5, 0);
    const ict = () => new THREE.IcosahedronGeometry(0.5, 1);
    const torus = () => new THREE.TorusGeometry(0.5, 0.055, 8, 28);
    const flame = () => {
      const c = new THREE.ConeGeometry(0.42, 2.0, 8);
      c.rotateX(-Math.PI / 2);
      c.translate(0, 0, -1.0);
      return c;
    };
    const disc = () => new THREE.CircleGeometry(0.5, 16);

    switch (e.type) {
      case "scout": {
        add("cyl", cyl, body, 0, 0, 0, Math.PI / 2, 0, 0, 0.95, 2.8, 0.85);
        add("cone", cone, body, 0, 0, 1.9, Math.PI / 2, 0, 0, 0.9, 1.8, 0.85);
        wing("wingMid", body, 0.42, -0.05, 0.1, 1.3);
        add("sphere", sph, glass, 0, 0.42, 0.6, 0, 0, 0, 0.75, 0.55, 1.6);
        add("sphere", sph, accent, 0, 0, -1.5, 0, 0, 0, 0.8, 0.8, 0.8);
        add("flame", flame, flameMat, 0, 0, -1.7, 0, 0, 0, 0.9, 0.9, 1.0);
        break;
      }
      case "fighter": {
        add("cyl", cyl, body, 0, 0, 0, Math.PI / 2, 0, 0, 1.25, 5.0, 1.0);
        add("cone", cone, body, 0, 0, 3.4, Math.PI / 2, 0, 0, 1.05, 2.2, 0.95);
        wing("wingBig", body, 0.6, -0.08, 0.2, 1.35);
        add("sphere", sph, glass, 0, 0.62, 1.0, 0, 0, 0, 0.85, 0.6, 1.9);
        for (const side of [-1, 1]) {
          add("wingSmall", () => wingGeo(1.5, 1.4, 0.5, 0.85), dark, side * 0.5, 0.72, -2.0, 0, side * 0.25, side * 0.38, side, 1, 0.8);
          add("cyl", cyl, dark, side * 0.68, 0, -2.1, Math.PI / 2, 0, 0, 0.62, 1.3, 0.62);
          add("disc", disc, accent, side * 0.68, 0, -2.78, Math.PI, 0, 0, 0.55, 0.55, 1);
          add("flame", flame, flameMat, side * 0.68, 0, -2.85, 0, 0, 0, 0.75, 0.75, 0.9);
        }
        add("box", boxG, accent, 0, -0.02, 2.4, 0, 0, 0, 0.4, 0.12, 1.5);
        break;
      }
      case "heavy": {
        add("box", boxG, body, 0, 0, 0, 0, 0, 0, 3.0, 1.5, 8.0);
        add("cone", cone, body, 0, 0, 4.9, Math.PI / 2, 0, 0, 1.4, 2.4, 1.3);
        wing("wingBig", body, 1.0, 0.1, 0.3, 1.9, 1.15);
        add("box", boxG, dark, 0, 1.0, -0.6, 0, 0, 0, 2.0, 0.5, 2.4);
        add("sphere", sph, accent, 0, 1.35, 1.4, 0, 0, 0, 1.7, 1.2, 1.7);
        for (const side of [-1, 1]) {
          add("wingSmall", () => wingGeo(1.8, 1.6, 0.6, 0.95), dark, side * 1.1, 1.1, -3.2, 0, side * 0.25, side * 0.35, side, 1, 0.85);
          add("cyl", cyl, dark, side * 1.55, 0.35, -2.8, Math.PI / 2, 0, 0, 0.85, 2.0, 0.85);
          add("cyl", cyl, dark, side * 1.55, -0.55, -2.8, Math.PI / 2, 0, 0, 0.85, 2.0, 0.85);
          add("disc", disc, accent, side * 1.55, 0.35, -3.82, Math.PI, 0, 0, 0.7, 0.7, 1);
          add("flame", flame, flameMat, side * 1.55, 0.35, -3.9, 0, 0, 0, 0.9, 0.9, 1.1);
          add("flame", flame, flameMat, side * 1.55, -0.55, -3.9, 0, 0, 0, 0.9, 0.9, 1.1);
        }
        add("disc", disc, accent, 0, 0, -4.05, Math.PI, 0, 0, 1.6, 1.6, 1);
        break;
      }
      case "interceptor": {
        add("cone", cone, body, 0, 0, 2.0, Math.PI / 2, 0, 0, 1.3, 7.5, 1.3);
        add("cyl", cyl, dark, 0, 0, -1.6, Math.PI / 2, 0, 0, 1.0, 2.4, 1.0);
        wing("wingSmall", body, 0.3, -0.05, -0.4, 1.6);
        add("sphere", sph, glass, 0, 0.4, 1.0, 0, 0, 0, 0.62, 0.5, 1.7);
        add("disc", disc, accent, 0, 0, -2.85, Math.PI, 0, 0, 0.9, 0.9, 1);
        add("flame", flame, flameMat, 0, 0, -2.9, 0, 0, 0, 1.05, 1.05, 1.4);
        for (const side of [-1, 1]) {
          add("wingSmall", () => wingGeo(1.5, 1.2, 0.45, 0.7), accent, side * 0.42, -0.35, -1.7, 0, 0, side * -0.35, side, 1, 0.8);
        }
        break;
      }
      case "jammer": {
        add("octa", octa, body, 0, 0, 0, 0, 0, 0, 4.6, 3.4, 4.6);
        add("sphere", sph, accent, 0, 0, 0, 0, 0, 0, 2.2, 2.2, 2.2);
        const ring = add("torus", torus, accent, 0, 0, 0, Math.PI / 2, 0, 0, 9.0, 9.0, 9.0);
        extras.push(ring);
        const ring2 = add("torus", torus, dark, 0, 0, 0, Math.PI / 2, Math.PI / 3, 0, 11.0, 11.0, 11.0);
        extras.push(ring2);
        for (let i = 0; i < 4; i++) {
          const a = (i / 4) * Math.PI * 2;
          add("box", boxG, dark, Math.cos(a) * 2.2, Math.sin(a) * 2.2, 0, 0, 0, a, 0.5, 0.5, 2.4);
        }
        break;
      }
      case "weakpoint": {
        add("ict", ict, accent, 0, 0, 0, 0, 0, 0, 4.0, 4.0, 4.0);
        add("torus", torus, dark, 0, 0, 0, 0, 0, 0, 6.2, 6.2, 6.2);
        const ring = add("torus", torus, accent, 0, 0, 0, Math.PI / 2, 0, 0, 6.2, 6.2, 6.2);
        extras.push(ring);
        const halo = add("torus", torus, accent, 0, 0, 0, 0, Math.PI / 2, 0, 7.4, 7.4, 7.4);
        extras.push(halo);
        break;
      }
      case "boss": {
        // Choir carrier: fills the sky.
        add("box", boxG, body, 0, -2, 0, 0, 0, 0, 112, 16, 36);
        add("box", boxG, dark, 0, -14, 0, 0, 0, 0, 86, 10, 24);
        add("box", boxG, body, 0, 7, 0, 0, 0, 0, 120, 2.6, 40);
        // bow ram
        add("cone", cone, body, 0, -1, 30, Math.PI / 2, 0, 0, 32, 14, 18);
        // tower / bridge / mast
        add("box", boxG, body, 26, 17, 0, 0, 0, 0, 17, 19, 15);
        add("box", boxG, dark, 26, 28, 1, 0, 0, 0, 21, 4.5, 13);
        add("box", boxG, accent, 26, 28, 8, 0, 0, 0, 16, 1.2, 0.6);
        add("cyl", cyl, dark, 35, 36, 0, 0, 0, 0, 1.6, 14, 1.6);
        add("box", boxG, body, -36, 12, 0, 0, 0, 0, 11, 11, 11);
        add("box", boxG, accent, -36, 16.5, 6, 0, 0, 0, 8, 0.8, 0.5);
        // hangar doors glowing
        add("box", boxG, dark, 0, -1, 18.6, 0, 0, 0, 34, 11, 1.2);
        add("box", boxG, accent, 0, -1, 19.3, 0, 0, 0, 28, 7.5, 0.4);
        add("box", boxG, glass, 0, -1, 19.6, 0, 0, 0, 24, 5.5, 0.3);
        // turrets along the deck
        for (const tx of [-44, -24, 2, 30, 48]) {
          add("sphere", sph, dark, tx, 10, 15, 0, 0, 0, 8, 6, 8);
          add("cyl", cyl, dark, tx, 10, 21, Math.PI / 2, 0, 0, 1.6, 11, 1.6);
          add("sphere", sph, accent, tx, 10, 15, 0, 0, 0, 3.2, 3.2, 3.2);
        }
        // engine pods with glow
        for (const ex of [-32, -12, 12, 32]) {
          add("cyl", cyl, dark, ex, -20, -2, 0, 0, 0, 9, 14, 9);
          add("disc", disc, accent, ex, -20, 5.2, -Math.PI / 2, 0, 0, 8, 8, 1);
          add("flame", flame, flameMat, ex, -20, -9, 0, 0, 0, 5.5, 5.5, 2.2);
        }
        // deck running lights
        for (let i = -5; i <= 5; i++) {
          add("box", boxG, accent, i * 10, 8.6, 19.5, 0, 0, 0, 1.6, 0.8, 0.4);
        }
        break;
      }
      case "stalker": {
        add("octa", octa, body, 0, 0, 0, 0, 0, 0, 4.6, 3.2, 5.6);
        add("sphere", sph, accent, 0, 0, 1.5, 0, 0, 0, 1.8, 1.8, 1.8);
        wing("wingSmall", dark, 0.4, 0, -0.2, 1.7, 1.1);
        add("flame", flame, flameMat, 0, 0, -2.6, 0, 0, 0, 0.9, 0.9, 1.2);
        break;
      }
      case "splitter": {
        for (const side of [-1, 1]) {
          add("cyl", cyl, body, side * 1.5, 0, 0, Math.PI / 2, 0, 0, 1.1, 4.4, 1.1);
          add("cone", cone, body, side * 1.5, 0, 2.9, Math.PI / 2, 0, 0, 0.9, 1.8, 0.9);
          add("sphere", sph, accent, side * 1.5, 0, 1.0, 0, 0, 0, 0.8, 0.8, 1.8);
          add("flame", flame, flameMat, side * 1.5, 0, -2.2, 0, 0, 0, 0.85, 0.85, 1.1);
          add("wingSmall", () => wingGeo(1.6, 1.2, 0.5, 0.7), accent, side * 2.0, -0.05, -0.4, 0, 0, side * 0.15, side, 1, 0.9);
        }
        add("box", boxG, dark, 0, 0, -0.3, 0, 0, 0, 3.0, 0.45, 1.8);
        break;
      }
      case "shield": {
        add("sphere", sph, body, 0, 0, 0, 0, 0, 0, 4.6, 4.6, 4.6);
        add("sphere", sph, accent, 0, 0, 1.6, 0, 0, 0, 2.0, 2.0, 2.0);
        const ring = add("torus", torus, accent, 0, 0, 0, Math.PI / 2, 0, 0, 11, 11, 11);
        extras.push(ring);
        const shell = add("sphere", sph, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.14, wireframe: true, fog: false }), 0, 0, 0, 0, 0, 0, 12.5, 12.5, 12.5);
        extras.push(shell);
        break;
      }
      case "convoy": {
        // civilian ship: hull, bridge, containers, warm lights
        add("box", boxG, body, 0, 0, 0, 0, 0, 0, 18, 4.2, 7);
        add("cone", cone, body, 0, 0, 4.4, Math.PI / 2, 0, 0, 5.5, 2.8, 4.2);
        add("box", boxG, dark, -4.5, 3.4, 0, 0, 0, 0, 5.5, 3.0, 5);
        add("box", boxG, accent, -4.5, 4.2, 2.55, 0, 0, 0, 3.6, 0.7, 0.2);
        add("box", boxG, accent, 3.0, 2.5, 0, 0, 0, 0, 3.2, 2.0, 4.2);
        add("box", boxG, dark, 6.6, 2.7, 0, 0, 0, 0, 2.6, 2.4, 3.8);
        add("box", boxG, accent, 0, 4.5, -2.4, 0, 0, 0, 1.0, 0.8, 0.4);
        add("box", boxG, accent, 0, 0, -3.6, 0, 0, 0, 12, 0.6, 0.3);
        break;
      }
    }

    const glowMat = new THREE.SpriteMaterial({
      map: this.glowTex,
      color: col,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      opacity: 0.55,
    });
    const glow = new THREE.Sprite(glowMat);
    const baseSize = def.worldRadius * 3.4;
    glow.scale.set(baseSize, baseSize, 1);
    group.add(glow);

    this.scene.add(group);
    return {
      group,
      glow,
      glowMat,
      bodyMats: [body, dark, accent, glass, flameMat],
      accent,
      extras,
      created: this.time,
    };
  }

  private emitSmoke(x: number, y: number, z: number, color: string, size: number, vx: number, vy: number, vz: number, life = 1.1): void {
    const sprite = this.smokePool.find((s) => !s.visible);
    if (!sprite) return;
    const mat = sprite.material as THREE.SpriteMaterial;
    mat.color.set(color);
    mat.opacity = 0.55;
    sprite.position.set(x, y, z);
    sprite.scale.set(size, size, 1);
    sprite.visible = true;
    this.smokeParts.push({ sprite, v: new THREE.Vector3(vx, vy, vz), life: 0, max: life, grow: size * 1.8, startSize: size });
  }

  // ------------------------------------------------------------------- RenderView

  resize(w: number, h: number): void {
    this.w = Math.max(1, w);
    this.h = Math.max(1, h);
    this.renderer.setSize(this.w, this.h, false);
    this.camera.aspect = this.w / this.h;
    this.camera.updateProjectionMatrix();
    if (this.composer) {
      this.composer.setSize(this.w, this.h);
      this.composer.setPixelRatio(this.renderer.getPixelRatio());
    }
    if (this.bloom) this.bloom.resolution.set(this.w, this.h);
  }

  render(state: GameState, dt: number): void {
    if (state.env !== this.envId) this.applyEnv(state);
    const d = Math.min(Math.max(dt, 0), 0.05);
    this.time += d;
    const t = this.time;
    const s = state;
    const cam = this.camera;
    const fl = s.flight;
    const boost = fl.boost;

    // camera pose: flight offset, slight turn toward gaze, bank, bob and shake
    const shake = s.camera.shake;
    const sx = (Math.random() - 0.5) * shake * 1.4;
    const sy = (Math.random() - 0.5) * shake * 1.4;
    cam.position.set(Math.sin(t * 0.6) * 0.22 + sx + fl.x * 1.4, Math.sin(t * 0.83) * 0.16 + sy + fl.y * 1.0, 0);
    cam.rotation.set(
      s.camera.pitch + Math.sin(t * 0.47) * 0.004,
      -s.camera.yaw + Math.sin(t * 0.39) * 0.005,
      s.camera.roll + sx * 0.02 + fl.roll * 0.12,
      "YXZ"
    );
    cam.updateMatrixWorld(true);

    // boost widens the view
    const cockpit = fl.view === "cockpit";
    const targetFov = cockpit ? 66 : 62 + boost * 10;
    this.camFov += (targetFov - this.camFov) * Math.min(1, d * 4);
    if (Math.abs(cam.fov - this.camFov) > 0.01) {
      cam.fov = this.camFov;
      cam.updateProjectionMatrix();
    }

    // sky and sun follow the camera
    this.sky.position.copy(cam.position);
    this.stars.position.copy(cam.position);
    this.sunSprite.position.set(cam.position.x + 190, cam.position.y + 110, cam.position.z - 620);
    this.planet.position.set(cam.position.x + 150, cam.position.y - 210, cam.position.z - 560);
    this.sunLight.position.set(cam.position.x + 60, cam.position.y + 80, cam.position.z - 60);

    // water waves
    if (this.water.visible) this.waterMat.uniforms.uTime.value = t;

    // terrain scroll (desert)
    if (this.terrain.visible) {
      const shift = (t * 36) % 108;
      this.terrain.position.z = shift - 54;
    }

    // floating city drifts by
    if (this.city.visible) {
      const citySpeed = 30 + boost * 26;
      for (const block of this.cityBlocks) {
        block.position.z += citySpeed * (block.userData.speed as number) * d;
        if (block.position.z > 90) {
          block.position.z -= 980;
          block.position.x = (block.position.x < 0 ? -1 : 1) * (70 + Math.random() * 320);
        }
      }
    }

    // clouds drift toward the player
    for (const c of this.clouds) {
      c.position.z += ((c.userData.speed as number) + boost * 30) * d;
      if (c.position.z > 30) {
        c.position.z = -820;
        c.position.x = (Math.random() - 0.5) * 780;
        c.position.y = -34 + Math.random() * 120;
      }
    }

    // rain
    if (this.rain && this.rainVel) {
      const pos = this.rain.geometry.attributes.position as THREE.BufferAttribute;
      const arr = pos.array as Float32Array;
      const n = this.rainVel.length;
      for (let i = 0; i < n; i++) {
        arr[i * 3 + 1] -= this.rainVel[i] * d;
        arr[i * 3] -= 26 * d;
        if (arr[i * 3 + 1] < -45) {
          arr[i * 3 + 1] = 50;
          arr[i * 3] = (Math.random() - 0.5) * 160;
          arr[i * 3 + 2] = -Math.random() * 160 - 5;
        }
      }
      pos.needsUpdate = true;
    }

    // storm lightning
    const env = getEnv(s.env);
    let flash = 0;
    if (env.rain) {
      const n1 = Math.sin(t * 6.7) * Math.sin(t * 2.9 + 1.3) * Math.sin(t * 0.71);
      if (n1 > 0.82) flash = (n1 - 0.82) * 6;
    }
    this.skyMat.uniforms.flash.value = flash;
    this.sunLight.intensity = env.sunIntensity * (1 + flash * 2);
    this.hemi.intensity = env.ambient * (1 + flash * 1.5);

    // ---- player jet / cockpit
    this.cockpit.visible = cockpit;
    this.playerJet.visible = !cockpit;
    if (!cockpit) {
      this.playerJet.position.set(fl.x * 4.6, -3.05 + fl.y * 2.1 + Math.sin(t * 2.2) * 0.05, -10.4);
      this.playerJet.rotation.set(-fl.vy * 0.14 + Math.sin(t * 1.8) * 0.015, fl.vx * 0.22, -fl.roll - fl.rollAnim, "YXZ");
      const flameLen = 0.75 + boost * 1.5 + Math.sin(t * 34) * 0.08;
      for (const f of this.jetFlames) f.scale.set(0.9 + boost * 0.25, 0.9 + boost * 0.25, flameLen);
      (this.jetGlow.material as THREE.SpriteMaterial).opacity = 0.5 + boost * 0.45;
      const gs = 3.6 + boost * 2.4;
      this.jetGlow.scale.set(gs, gs, 1);
      for (const tr of this.jetTrails) (tr.material as THREE.SpriteMaterial).opacity = 0.12 + boost * 0.45;
    } else {
      for (const f of this.jetFlames) f.scale.set(0.9, 0.9, 0.75);
    }

    // ---- wingman (Jinx / Nightjar)
    const wm = s.wingman;
    if (wm && wm.alive) {
      if (!this.wingGroup || this.wingKind !== wm.kind) {
        if (this.wingGroup) {
          this.scene.remove(this.wingGroup);
          this.disposeObject(this.wingGroup);
        }
        const accent = wm.kind === "nightjar" ? "#9B6BFF" : "#FF9A3D";
        const body = wm.kind === "nightjar" ? "#0E0F1A" : "#4A5568";
        const flame = wm.kind === "nightjar" ? "#B58CFF" : "#FFB24D";
        const jet = this.buildJet(body, accent, flame);
        this.wingGroup = jet.group;
        this.wingFlames = jet.flames;
        this.wingGroup.scale.setScalar(1.9);
        this.scene.add(this.wingGroup);
        this.wingKind = wm.kind;
      }
      this.wingGroup.position.set(wm.x, wm.y + Math.sin(t * 1.4) * 0.6, wm.z);
      this.wingGroup.rotation.set(0, Math.sin(t * 0.5) * 0.12, -Math.sin(t * 0.8 + 0.5) * 0.45 + (wm.kind === "nightjar" ? Math.PI : 0), "YXZ");
      for (const f of this.wingFlames) f.scale.set(1, 1, 1.1 + Math.sin(t * 30) * 0.1);
    } else if (this.wingGroup) {
      this.wingGroup.visible = false;
    }
    if (wm && wm.alive && this.wingGroup) this.wingGroup.visible = true;

    // player damage smoke
    const hullFrac = s.hull / Math.max(1, s.maxHull);
    if (s.phase === "playing" && hullFrac < 0.45 && !cockpit) {
      this.dmgSmokeAcc += d;
      if (this.dmgSmokeAcc > 0.07) {
        this.dmgSmokeAcc = 0;
        _jetPos.set(fl.x * 4.6 + (Math.random() - 0.5) * 1.2, -3.0 + fl.y * 2.1 + 0.4, -9.4);
        const wp = cam.localToWorld(_jetPos.clone());
        const col = hullFrac < 0.25 ? "#1b1d24" : "#3a3f48";
        this.emitSmoke(wp.x, wp.y, wp.z, col, 1.6 + Math.random(), (Math.random() - 0.5) * 2.5, 1.5 + Math.random() * 1.5, 4, 0.9);
      }
    }

    // enemies: sync meshes, project to screen
    const focal = this.h / (2 * TAN_HALF_FOV);
    const seen = new Set<number>();
    const lockedId = s.lock.state === "LOCKED" ? s.lock.candidateId : null;
    const candId = s.lock.candidateId;

    for (const e of s.enemies) {
      if (!e.alive) continue;
      seen.add(e.id);
      let v = this.visuals.get(e.id);
      if (!v) {
        v = this.createEnemyVisual(e);
        this.visuals.set(e.id, v);
      }
      const g = v.group;
      g.position.set(e.pos.x, e.pos.y, e.pos.z);
      if (e.type === "jammer") {
        g.rotation.y = t * 0.9;
        g.rotation.z = Math.sin(t * 1.7) * 0.25;
        if (v.extras[0]) v.extras[0].rotation.z = t * 2.2;
        if (v.extras[1]) v.extras[1].rotation.z = -t * 1.4;
      } else if (e.type === "shield") {
        g.rotation.y = t * 0.5;
        if (v.extras[0]) v.extras[0].rotation.z = t * 1.8;
        if (v.extras[1]) v.extras[1].scale.setScalar(12.5 + Math.sin(t * 3 + e.id) * 0.6);
      } else if (e.type === "weakpoint") {
        const pulse = 1 + Math.sin(t * 6 + e.id) * 0.12;
        g.scale.setScalar(e.lockable ? pulse : 0.85);
        g.rotation.y = t * 1.4;
        if (v.extras[0]) v.extras[0].rotation.z = t * 2.4;
        if (v.extras[1]) v.extras[1].rotation.x = t * 1.6;
      } else if (e.type === "boss") {
        g.rotation.z = Math.sin(t * 0.4) * 0.045;
        g.rotation.y = Math.sin(t * 0.23) * 0.1;
        g.position.y = e.pos.y + Math.sin(t * 0.6) * 1.5;
      } else if (e.type === "convoy") {
        g.rotation.z = Math.sin(t * 0.7 + e.id) * 0.03;
        g.rotation.y = Math.sin(t * 0.2 + e.id) * 0.04;
      } else {
        g.rotation.z = Math.sin(t * 1.5 + e.id * 1.3) * 0.4;
        g.rotation.x = Math.cos(t * 1.1 + e.id) * 0.08;
      }

      // look: hit flash, lock glow, candidate glow
      const def = ENEMIES[e.type];
      const col = def.color;
      let glowScale = def.worldRadius * 3.4;
      let glowOpacity = 0.36 + Math.sin(t * 3 + e.id) * 0.06;
      if (e.hitFlash > 0.02) {
        v.glowMat.color.set("#FFFFFF");
        glowOpacity = Math.min(1, e.hitFlash * 1.4);
        glowScale *= 1.25;
      } else if (e.painted) {
        v.glowMat.color.set("#FFD166");
        glowOpacity = 0.85 + Math.sin(t * 9 + e.id) * 0.1;
        glowScale *= 1.3;
      } else if (lockedId === e.id) {
        v.glowMat.color.set("#22E6FF");
        glowOpacity = 0.95;
        glowScale *= 1.4;
      } else if (candId === e.id) {
        v.glowMat.color.set("#FFD166");
        glowOpacity = 0.8;
        glowScale *= 1.2;
      } else if (e.type === "weakpoint") {
        v.glowMat.color.set(e.lockable ? "#22E6FF" : "#55657F");
        glowOpacity = e.lockable ? 0.85 : 0.22;
      } else if (e.type === "convoy") {
        glowOpacity = 0.18;
      } else {
        v.glowMat.color.set(col);
        if (e.type === "boss") {
          glowOpacity = 0.4;
          glowScale = 140;
        }
      }
      v.glowMat.opacity = glowOpacity;
      v.glow.scale.set(glowScale, glowScale, 1);
      const accent = v.accent;
      accent.emissiveIntensity = e.hitFlash > 0.02 ? 2.8 : e.type === "weakpoint" && !e.lockable ? 0.25 : 1.1;
      accent.emissive.set(e.hitFlash > 0.25 ? "#FFFFFF" : e.type === "weakpoint" && e.lockable ? "#22E6FF" : col);

      // project to screen pixels (what the player sees)
      _v.set(e.pos.x, e.pos.y, e.pos.z).project(cam);
      const px = (_v.x * 0.5 + 0.5) * this.w;
      const py = (0.5 - _v.y * 0.5) * this.h;
      const dist = -e.pos.z;
      e.screen.x = px;
      e.screen.y = py;
      e.screen.dist = dist;
      e.screen.radius = dist > 0.5 ? (def.worldRadius / dist) * focal : 0;
      e.screen.visible = _v.z > -1 && _v.z < 1 && px > -160 && px < this.w + 160 && py > -160 && py < this.h + 160;
    }

    // remove visuals for dead or removed enemies
    for (const [id, v] of this.visuals) {
      if (!seen.has(id)) {
        this.scene.remove(v.group);
        for (const m of v.bodyMats) m.dispose();
        v.glowMat.dispose();
        this.visuals.delete(id);
      }
    }

    // tracers
    let ti = 0;
    for (const p of s.projectiles) {
      if (ti >= this.tracerPool.length) break;
      const m = this.tracerPool[ti++];
      const k = Math.min(1, p.age / p.life);
      _from.set(p.from.x, p.from.y, p.from.z);
      _to.set(p.to.x, p.to.y, p.to.z);
      const px = _from.x + (_to.x - _from.x) * k;
      const py = _from.y + (_to.y - _from.y) * k;
      const pz = _from.z + (_to.z - _from.z) * k;
      m.position.set(px, py, pz);
      const remaining = Math.hypot(_to.x - px, _to.y - py, _to.z - pz);
      const len = Math.min(remaining, p.player ? 14 : 9) + 0.5;
      const dot = _to.clone().sub(m.position);
      if (dot.lengthSq() < 1e-6) dot.set(0, 0, -1);
      dot.normalize();
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dot);
      m.quaternion.copy(q);
      m.scale.set(1, 1, len);
      m.material = p.player ? this.tracerMats.player : this.tracerMats.enemy;
      m.visible = true;
    }
    for (let i = ti; i < this.tracerPool.length; i++) this.tracerPool[i].visible = false;

    // fx sprites (explosions, hits)
    let fi = 0;
    for (const f of s.fx) {
      if (fi >= this.fxSprites.length) break;
      const sp = this.fxSprites[fi++];
      const k = Math.max(0, Math.min(1, f.age / f.life));
      const base = f.kind === "explosion" ? 26 : 8;
      const size = (base + k * base * 2.4) * f.size;
      sp.position.set(f.pos.x, f.pos.y, f.pos.z);
      sp.scale.set(size, size, 1);
      const mat = sp.material as THREE.SpriteMaterial;
      mat.color.set(f.color);
      mat.opacity = (1 - k) * (f.kind === "explosion" ? 0.95 : 0.85);
      sp.visible = true;
    }
    for (let i = fi; i < this.fxSprites.length; i++) this.fxSprites[i].visible = false;

    // new explosions spawn debris and smoke
    for (const f of s.fx) {
      if (f.kind !== "explosion") continue;
      const key = `fx:${f.id}`;
      if (this.fxMats[key]) continue;
      this.fxMats[key] = 1;
      const count = this.quality === "low" ? 6 : 14;
      for (let i = 0; i < count && this.debris.length < 240; i++) {
        this.debris.push({
          p: new THREE.Vector3(f.pos.x, f.pos.y, f.pos.z),
          v: new THREE.Vector3((Math.random() - 0.5) * 30 * f.size, (Math.random() - 0.5) * 26 * f.size, (Math.random() - 0.5) * 26),
          life: 0,
          max: 0.6 + Math.random() * 0.7,
        });
      }
      const puffs = this.quality === "low" ? 2 : 4;
      for (let i = 0; i < puffs; i++) {
        this.emitSmoke(
          f.pos.x + (Math.random() - 0.5) * 8 * f.size,
          f.pos.y + (Math.random() - 0.5) * 8 * f.size,
          f.pos.z + (Math.random() - 0.5) * 6,
          i % 2 ? "#20232b" : "#3a3f4a",
          9 + Math.random() * 8 * f.size,
          (Math.random() - 0.5) * 10,
          (Math.random() - 0.3) * 8,
          4,
          1.1 + Math.random() * 0.6
        );
      }
    }
    if (Object.keys(this.fxMats).length > 120) this.fxMats = {};

    // smoke update
    for (let i = this.smokeParts.length - 1; i >= 0; i--) {
      const p = this.smokeParts[i];
      p.life += d;
      const k = p.life / p.max;
      if (k >= 1) {
        p.sprite.visible = false;
        this.smokeParts.splice(i, 1);
        continue;
      }
      p.sprite.position.addScaledVector(p.v, d);
      const size = p.startSize + p.grow * k;
      p.sprite.scale.set(size, size, 1);
      (p.sprite.material as THREE.SpriteMaterial).opacity = 0.5 * (1 - k) * (1 - k);
    }

    // debris update
    {
      const arr = this.debrisData;
      let n = 0;
      for (const p of this.debris) {
        p.life += d;
        p.v.y -= 20 * d;
        p.p.addScaledVector(p.v, d);
        if (p.life < p.max && n < 240) {
          arr[n * 3] = p.p.x;
          arr[n * 3 + 1] = p.p.y;
          arr[n * 3 + 2] = p.p.z;
          n++;
        }
      }
      this.debris = this.debris.filter((p) => p.life < p.max);
      for (let i = n; i < 240; i++) {
        arr[i * 3] = 0;
        arr[i * 3 + 1] = -9999;
        arr[i * 3 + 2] = 0;
      }
      (this.debrisPos.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }

    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }

  private disposeObject(root: THREE.Object3D): void {
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else if (mat) mat.dispose();
    });
  }

  dispose(): void {
    for (const [, v] of this.visuals) {
      this.scene.remove(v.group);
      for (const m of v.bodyMats) m.dispose();
      v.glowMat.dispose();
    }
    this.visuals.clear();
    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else if (mat) mat.dispose();
    });
    for (const g of this.geoCache.values()) g.dispose();
    this.geoCache.clear();
    this.glowTex.dispose();
    this.cloudTex.dispose();
    this.smokeTex.dispose();
    if (this.bloom) this.bloom.dispose();
    if (this.composer) this.composer.dispose();
    // Do not force a context loss here: the canvas is reused for the next game.
    this.renderer.dispose();
    void _up;
  }
}
