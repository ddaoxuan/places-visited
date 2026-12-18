"use client";

import { useEffect, useMemo, useRef, type RefObject } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { land, toXYZ, type Country } from "@/lib/geo";

/* ------------------------------------------------------------------ */
/* Shared types                                                        */
/* ------------------------------------------------------------------ */

export type Insets = { top: number; right: number; bottom: number; left: number };

export type Side = "right" | "left" | "top" | "bottom";

/** A pin's DOM node and the size of its label, kept up to date by the pin layer. */
export type PinHandle = { el: HTMLElement; w: number; h: number; side: Side; hidden: boolean };

export type PinRegistry = Map<string, PinHandle>;

type GlobeProps = {
  countries: Country[];
  selected: string | null;
  hovered: string | null;
  insets: Insets;
  pins: RefObject<PinRegistry>;
  onBackgroundTap: () => void;
};

/* ------------------------------------------------------------------ */
/* Palette (sRGB hex of the oklch tokens in globals.css)               */
/* ------------------------------------------------------------------ */

const COLORS = {
  land: "#bdb8b0", // warm grey dots
  accent: "#cfaa77", // ochre, oklch(76% 0.08 75)
  bright: "#f3ece0", // warm off-white
  body: "#1e1c19", // the globe itself, a step above the page
  rim: "#cfaa77",
};

const DEG = Math.PI / 180;
const START = { lng: 12 * DEG, lat: 38 * DEG }; // Europe, where every place is
const PITCH_LIMIT = 70 * DEG;
const AUTO_SPEED = 3.2 * DEG; // per second
const IDLE_BEFORE_AUTO = 2.5; // seconds after a drag
const FILL = 0.8; // globe diameter as a share of the free area
const FOV = 32;

const prefersReducedMotion = () =>
  typeof window !== "undefined" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/* ------------------------------------------------------------------ */
/* Shaders                                                             */
/* ------------------------------------------------------------------ */

const dotVertex = /* glsl */ `
  uniform float uIntro;
  uniform float uSelected;
  uniform float uHovered;
  uniform float uPointScale;
  uniform float uMinSize;
  uniform vec3 uLand;
  uniform vec3 uAccent;
  uniform vec3 uBright;
  attribute float aCountry;
  attribute float aKind;   // 0 land, 1 visited land, 2 place
  attribute float aSeed;
  attribute float aSize;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vec3 n = normalize(world.xyz);
    float facing = dot(n, normalize(cameraPosition - world.xyz));

    float isSel = 1.0 - step(0.5, abs(aCountry - uSelected));
    float isHov = 1.0 - step(0.5, abs(aCountry - uHovered));
    float anySel = step(-0.5, uSelected);
    float visited = step(0.5, aKind);
    float place = step(1.5, aKind);

    vec3 color = mix(uLand, uAccent, visited);
    color = mix(color, uBright, place);
    float alpha = mix(0.38, 0.92, visited);

    // A selection lifts its country and lets the rest of the map recede.
    alpha *= mix(1.0, mix(0.7, 1.0, max(isSel, place)), anySel);
    color = mix(color, mix(uAccent, uBright, 0.35), isSel * visited * (1.0 - place));
    float size = aSize * (1.0 + 0.3 * max(isSel, isHov) * visited);

    // Dots arrive in a loose wave on first load.
    float t = clamp(uIntro * 1.7 - aSeed * 0.7, 0.0, 1.0);
    t = t * t * (3.0 - 2.0 * t);
    alpha *= t;
    size *= mix(0.3, 1.0, t);

    // Fade towards the limb and hide the far side.
    alpha *= smoothstep(0.02, 0.32, facing);

    vec4 mv = viewMatrix * world;
    gl_Position = projectionMatrix * mv;
    gl_PointSize = max(size * uPointScale / -mv.z, uMinSize * (0.6 + place));
    vColor = color;
    vAlpha = alpha;
  }
`;

const dotFragment = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    float d = length(gl_PointCoord - 0.5);
    float a = vAlpha * (1.0 - smoothstep(0.3, 0.5, d));
    if (a < 0.01) discard;
    gl_FragColor = vec4(vColor, a);
    #include <colorspace_fragment>
  }
`;

const bodyVertex = /* glsl */ `
  varying vec3 vNormal;
  void main() {
    vNormal = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const bodyFragment = /* glsl */ `
  uniform vec3 uBase;
  uniform vec3 uRim;
  varying vec3 vNormal;
  void main() {
    // Soft light from the upper left, and a faint warm rim.
    float light = dot(vNormal, normalize(vec3(-0.45, 0.6, 0.65))) * 0.5 + 0.5;
    float rim = pow(1.0 - max(vNormal.z, 0.0), 3.0);
    vec3 c = uBase * mix(0.7, 1.15, light) + uRim * rim * 0.09;
    gl_FragColor = vec4(c, 1.0);
    #include <colorspace_fragment>
  }
`;

const haloFragment = /* glsl */ `
  uniform vec3 uRim;
  varying vec3 vNormal;
  void main() {
    // Back faces of a slightly larger sphere: -z runs from 0 at its edge to
    // about 0.5 at the globe's edge, so the glow hugs the globe and fades out.
    float i = pow(smoothstep(0.0, 0.52, -vNormal.z), 3.0);
    gl_FragColor = vec4(uRim, i * 0.22);
    #include <colorspace_fragment>
  }
`;

/* ------------------------------------------------------------------ */
/* Geometry                                                            */
/* ------------------------------------------------------------------ */

function seeded(i: number) {
  const x = Math.sin(i * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

function buildDots(countries: Country[]) {
  const visited = new Set(countries.map((c) => c.atlasIndex));
  const spacing = land.step * DEG;
  const landSize = spacing * 0.5;
  const placeSize = spacing * 0.62;

  const { dots } = land;
  const placeCount = countries.reduce((n, c) => n + c.places.length, 0);
  const total = dots.length / 3 + placeCount;

  const position = new Float32Array(total * 3);
  const country = new Float32Array(total);
  const kind = new Float32Array(total);
  const seed = new Float32Array(total);
  const size = new Float32Array(total);

  let i = 0;
  for (let k = 0; k < dots.length; k += 3, i++) {
    const [x, y, z] = toXYZ(dots[k], dots[k + 1]);
    position.set([x, y, z], i * 3);
    country[i] = dots[k + 2];
    kind[i] = visited.has(dots[k + 2]) ? 1 : 0;
    seed[i] = seeded(i);
    size[i] = landSize;
  }
  for (const c of countries) {
    for (const p of c.places) {
      position.set(toXYZ(p.lat, p.lng, 1.004), i * 3);
      country[i] = c.atlasIndex;
      kind[i] = 2;
      seed[i] = 0.9 + seeded(i) * 0.1;
      size[i] = placeSize;
      i++;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
  geometry.setAttribute("aCountry", new THREE.BufferAttribute(country, 1));
  geometry.setAttribute("aKind", new THREE.BufferAttribute(kind, 1));
  geometry.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
  geometry.setAttribute("aSize", new THREE.BufferAttribute(size, 1));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1.01);
  return geometry;
}

/* ------------------------------------------------------------------ */
/* Scene                                                               */
/* ------------------------------------------------------------------ */

type Motion = {
  yaw: number;
  pitch: number;
  vYaw: number;
  vPitch: number;
  auto: number;
  dragging: boolean;
  pointerId: number;
  lastX: number;
  lastY: number;
  lastT: number;
  travel: number;
  idleUntil: number;
  target: { yaw: number; pitch: number } | null;
};

const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Reused every frame to avoid allocations. */
const scratch = {
  world: new THREE.Vector3(),
  normal: new THREE.Vector3(),
  toCam: new THREE.Vector3(),
  ndc: new THREE.Vector3(),
};

function Scene({ countries, selected, hovered, insets, pins, onBackgroundTap }: GlobeProps) {
  const gl = useThree((state) => state.gl);
  const globe = useRef<THREE.Group>(null);
  const dots = useRef<THREE.ShaderMaterial>(null);
  const reduced = useMemo(() => prefersReducedMotion(), []);

  const clock = useRef(0);
  const geometry = useMemo(() => buildDots(countries), [countries]);
  useEffect(() => () => geometry.dispose(), [geometry]);

  const dotParams = useMemo(
    () =>
      ({
        vertexShader: dotVertex,
        fragmentShader: dotFragment,
        transparent: true,
        depthWrite: false,
        uniforms: {
          uIntro: { value: reduced ? 1 : 0 },
          uSelected: { value: -1 },
          uHovered: { value: -1 },
          uPointScale: { value: 1 },
          uMinSize: { value: 1.5 },
          uLand: { value: new THREE.Color(COLORS.land) },
          uAccent: { value: new THREE.Color(COLORS.accent) },
          uBright: { value: new THREE.Color(COLORS.bright) },
        },
      }) satisfies THREE.ShaderMaterialParameters,
    [reduced]
  );

  const bodyParams = useMemo(
    () =>
      ({
        vertexShader: bodyVertex,
        fragmentShader: bodyFragment,
        uniforms: {
          uBase: { value: new THREE.Color(COLORS.body) },
          uRim: { value: new THREE.Color(COLORS.rim) },
        },
      }) satisfies THREE.ShaderMaterialParameters,
    []
  );

  const haloParams = useMemo(
    () =>
      ({
        vertexShader: bodyVertex,
        fragmentShader: haloFragment,
        uniforms: { uRim: { value: new THREE.Color(COLORS.rim) } },
        side: THREE.BackSide,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }) satisfies THREE.ShaderMaterialParameters,
    []
  );

  const byName = useMemo(() => new Map(countries.map((c) => [c.name, c])), [countries]);
  const anchors = useMemo(
    () =>
      countries.map((c) => ({
        name: c.name,
        local: new THREE.Vector3(...toXYZ(c.lat, c.lng, 1.004)),
      })),
    [countries]
  );

  const motion = useRef<Motion>({
    yaw: START.lng,
    pitch: START.lat,
    vYaw: 0,
    vPitch: 0,
    auto: 0,
    dragging: false,
    pointerId: -1,
    lastX: 0,
    lastY: 0,
    lastT: 0,
    travel: 0,
    idleUntil: 1.2, // let the intro settle before turning
    target: null,
  });

  // Framing eases between layouts (the phone sheet growing, a resize).
  const frame = useRef({ shiftX: 0, shiftY: 0, distance: 0, radiusPx: 300 });

  /* Fly to the selected country. */
  useEffect(() => {
    const country = selected ? byName.get(selected) : undefined;
    const m = motion.current;
    if (!country) {
      m.target = null;
      return;
    }
    m.vYaw = m.vPitch = 0;
    m.target = {
      yaw: country.lng * DEG,
      pitch: Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, (country.lat - 6) * DEG)),
    };
    if (reduced) {
      m.yaw = m.target.yaw;
      m.pitch = m.target.pitch;
    }
  }, [selected, byName, reduced]);

  useEffect(() => {
    const u = dots.current?.uniforms;
    if (!u) return;
    u.uSelected.value = selected ? (byName.get(selected)?.atlasIndex ?? -1) : -1;
    u.uHovered.value = hovered ? (byName.get(hovered)?.atlasIndex ?? -1) : -1;
  }, [selected, hovered, byName]);

  /* Dragging: the surface follows the pointer, then coasts. */
  useEffect(() => {
    const el = gl.domElement;
    const m = motion.current;

    const down = (e: PointerEvent) => {
      if (m.dragging) return;
      m.dragging = true;
      m.pointerId = e.pointerId;
      m.lastX = e.clientX;
      m.lastY = e.clientY;
      m.lastT = performance.now();
      m.travel = 0;
      m.vYaw = m.vPitch = 0;
      m.target = null;
      el.setPointerCapture(e.pointerId);
      el.style.cursor = "grabbing";
    };
    const move = (e: PointerEvent) => {
      if (!m.dragging || e.pointerId !== m.pointerId) return;
      const now = performance.now();
      const dt = Math.max(1, now - m.lastT) / 1000;
      const dx = e.clientX - m.lastX;
      const dy = e.clientY - m.lastY;
      const r = frame.current.radiusPx;
      const dYaw = -dx / r;
      const dPitch = dy / r;
      m.yaw += dYaw;
      m.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, m.pitch + dPitch));
      m.vYaw = m.vYaw * 0.6 + (dYaw / dt) * 0.4;
      m.vPitch = m.vPitch * 0.6 + (dPitch / dt) * 0.4;
      m.travel += Math.abs(dx) + Math.abs(dy);
      m.lastX = e.clientX;
      m.lastY = e.clientY;
      m.lastT = now;
    };
    const up = (e: PointerEvent) => {
      if (!m.dragging || e.pointerId !== m.pointerId) return;
      m.dragging = false;
      el.style.cursor = "";
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      // A pause before letting go means no throw.
      if (performance.now() - m.lastT > 80) m.vYaw = m.vPitch = 0;
      if (reduced) m.vYaw = m.vPitch = 0;
      if (m.travel < 5) onBackgroundTap();
      m.idleUntil = clock.current + IDLE_BEFORE_AUTO;
    };

    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    return () => {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
    };
  }, [gl, onBackgroundTap, reduced]);

  const placed = useRef<{ x: number; y: number; w: number; h: number }[]>([]);

  useFrame((state, rawDt) => {
    const dt = Math.min(rawDt, 1 / 20);
    clock.current += dt;
    const m = motion.current;
    const cam = state.camera as THREE.PerspectiveCamera;
    const { width: W, height: H } = state.size;

    /* Framing: centre the globe in the free area and size it to fit. */
    const freeW = Math.max(120, W - insets.left - insets.right);
    const freeH = Math.max(120, H - insets.top - insets.bottom);
    const wantShiftX = insets.left + freeW / 2 - W / 2;
    const wantShiftY = insets.top + freeH / 2 - H / 2;
    // Narrow screens: let the globe run almost edge to edge.
    // A selection moves in a little closer.
    const zoom = selected ? 1.22 : 1;
    const wantRadius =
      zoom * (W < 1024 ? Math.min(W * 0.55, freeH * 0.42) : (Math.min(freeW, freeH) / 2) * FILL);
    const f = H / 2 / Math.tan((FOV / 2) * DEG);
    const wantDistance = Math.sqrt((f / wantRadius) ** 2 + 1);

    const fr = frame.current;
    const settle = fr.distance === 0 || reduced ? 1 : 1 - Math.exp(-dt * 3.4);
    fr.shiftX += (wantShiftX - fr.shiftX) * settle;
    fr.shiftY += (wantShiftY - fr.shiftY) * settle;
    fr.distance += (wantDistance - fr.distance) * settle;
    fr.radiusPx = f / Math.sqrt(fr.distance ** 2 - 1);

    cam.position.set(0, 0, fr.distance);
    cam.lookAt(0, 0, 0);
    cam.setViewOffset(W, H, -fr.shiftX, -fr.shiftY, W, H);

    /* Motion */
    if (!m.dragging) {
      if (m.target) {
        const k = 1 - Math.exp(-dt * 3.4);
        m.yaw += wrapAngle(m.target.yaw - m.yaw) * k;
        m.pitch += (m.target.pitch - m.pitch) * k;
        m.auto = 0;
      } else {
        m.yaw += m.vYaw * dt;
        m.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, m.pitch + m.vPitch * dt));
        const decay = Math.exp(-dt * 3.2);
        m.vYaw *= decay;
        m.vPitch *= decay;
        const wantAuto = !reduced && !selected && clock.current > m.idleUntil ? AUTO_SPEED : 0;
        m.auto += (wantAuto - m.auto) * (1 - Math.exp(-dt * 1.2));
        m.yaw += m.auto * dt;
      }
    }

    const g = globe.current;
    const mat = dots.current;
    if (!g || !mat) return;
    g.rotation.set(m.pitch, -m.yaw, 0, "XYZ");
    g.updateMatrixWorld();

    const u = mat.uniforms;
    if (u.uIntro.value < 1) u.uIntro.value = Math.min(1, u.uIntro.value + dt / 2.2);
    const dpr = state.gl.getPixelRatio();
    u.uPointScale.value = 0.5 * H * dpr * cam.projectionMatrix.elements[5];
    u.uMinSize.value = 1.6 * dpr;

    /* Pins: project, fade on the far side, and keep labels from overlapping. */
    const registry = pins.current;
    if (!registry) return;
    const intro = Math.min(1, Math.max(0, (u.uIntro.value - 0.45) / 0.4));
    const visible: { name: string; x: number; y: number; alpha: number }[] = [];
    for (const a of anchors) {
      const handle = registry.get(a.name);
      if (!handle) continue;
      scratch.world.copy(a.local).applyMatrix4(g.matrixWorld);
      scratch.toCam.copy(cam.position).sub(scratch.world).normalize();
      const facing = scratch.normal.copy(scratch.world).normalize().dot(scratch.toCam);
      const alpha = THREE.MathUtils.smoothstep(facing, 0.12, 0.32) * intro;
      scratch.ndc.copy(scratch.world).project(cam);
      const x = (scratch.ndc.x * 0.5 + 0.5) * W;
      const y = (-scratch.ndc.y * 0.5 + 0.5) * H;
      handle.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
      handle.el.style.opacity = alpha.toFixed(3);
      handle.el.style.visibility = alpha < 0.02 ? "hidden" : "visible";
      if (alpha >= 0.02) visible.push({ name: a.name, x, y, alpha });
    }

    // Selected first, then the order countries came in (most places first).
    visible.sort((p, q) => Number(q.name === selected) - Number(p.name === selected));
    const boxes = placed.current;
    boxes.length = 0;
    const dot = 7;
    for (const v of visible) boxes.push({ x: v.x - dot, y: v.y - dot, w: dot * 2, h: dot * 2 });
    for (const v of visible) {
      const handle = registry.get(v.name)!;
      const order: Side[] = [handle.side, "right", "left", "top", "bottom"];
      let chosen: Side | null = null;
      let chosenBox = labelBox(v.x, v.y, handle, handle.side);
      for (const side of order) {
        const box = labelBox(v.x, v.y, handle, side);
        const clear =
          !boxes.some((b) => overlaps(box, b)) &&
          box.x > 4 &&
          box.x + box.w < W - 4 &&
          box.y > 4 &&
          box.y + box.h < H - 4;
        if (clear) {
          chosen = side;
          chosenBox = box;
          break;
        }
      }
      // No free side: hide the label and keep the pin, unless it is selected.
      const hide = chosen === null && v.name !== selected;
      if (hide !== handle.hidden) {
        handle.hidden = hide;
        handle.el.toggleAttribute("data-crowded", hide);
      }
      if (chosen && chosen !== handle.side) {
        handle.side = chosen;
        handle.el.dataset.side = chosen;
      }
      if (!hide) boxes.push(chosenBox);
    }
  });

  return (
    <group ref={globe}>
      <mesh renderOrder={0}>
        <sphereGeometry args={[0.995, 96, 96]} />
        <shaderMaterial args={[bodyParams]} />
      </mesh>
      <mesh scale={1.14} renderOrder={-1}>
        <sphereGeometry args={[1, 64, 64]} />
        <shaderMaterial args={[haloParams]} />
      </mesh>
      <points geometry={geometry} renderOrder={1}>
        <shaderMaterial ref={dots} args={[dotParams]} />
      </points>
    </group>
  );
}

const GAP = 12;

function labelBox(x: number, y: number, p: PinHandle, side: Side) {
  switch (side) {
    case "right":
      return { x: x + GAP, y: y - p.h / 2, w: p.w, h: p.h };
    case "left":
      return { x: x - GAP - p.w, y: y - p.h / 2, w: p.w, h: p.h };
    case "top":
      return { x: x - p.w / 2, y: y - GAP - p.h, w: p.w, h: p.h };
    case "bottom":
      return { x: x - p.w / 2, y: y + GAP, w: p.w, h: p.h };
  }
}

function overlaps(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number }
) {
  const pad = 3;
  return (
    a.x < b.x + b.w + pad && a.x + a.w + pad > b.x && a.y < b.y + b.h + pad && a.y + a.h + pad > b.y
  );
}

export function DottedGlobe(props: GlobeProps) {
  return (
    <Canvas
      className="!absolute inset-0 touch-none"
      dpr={[1, 2]}
      gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
      camera={{ fov: FOV, near: 0.1, far: 100, position: [0, 0, 4] }}
      aria-label="Globe of visited places. Drag to turn it."
      role="img"
    >
      <Scene {...props} />
    </Canvas>
  );
}
