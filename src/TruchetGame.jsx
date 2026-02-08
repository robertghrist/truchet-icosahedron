import { useState, useEffect, useRef, useCallback } from "react";
import * as THREE from "three";

// ─── Icosahedron topology ───────────────────────────────────────
const PHI = (1 + Math.sqrt(5)) / 2;
const SCALE = 1.6;
const EDGE_R = 0.035;
const VERT_R = 0.065;
const TEX = 512;
const PAD = 20;

// 12 vertices on the unit sphere, scaled
const rawV = [
  [-1, PHI, 0], [1, PHI, 0], [-1, -PHI, 0], [1, -PHI, 0],
  [0, -1, PHI], [0, 1, PHI], [0, -1, -PHI], [0, 1, -PHI],
  [PHI, 0, -1], [PHI, 0, 1], [-PHI, 0, -1], [-PHI, 0, 1]
];
const verts = rawV.map(v => {
  const len = Math.hypot(...v);
  return new THREE.Vector3(...v.map(c => (c / len) * SCALE));
});

// 20 triangular faces (vertex index triples)
const faces = [
  [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
  [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
  [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
  [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]
];

// Derive 30 edges and edge↔face adjacency
function buildTopology() {
  const edges = [];
  const edgeKey = {};
  const edgeFaces = {};
  faces.forEach((f, fi) => {
    for (let i = 0; i < 3; i++) {
      const a = f[i], b = f[(i + 1) % 3];
      const k = Math.min(a, b) + "," + Math.max(a, b);
      if (!(k in edgeKey)) {
        edgeKey[k] = edges.length;
        edges.push([Math.min(a, b), Math.max(a, b)]);
        edgeFaces[edges.length - 1] = [];
      }
      edgeFaces[edgeKey[k]].push(fi);
    }
  });
  return { edges, edgeKey, edgeFaces };
}

// ─── Truchet texture generation ─────────────────────────────────
// Triangle in canvas coords: A=bottom-left, B=bottom-right, C=top
const side = TEX - 2 * PAD;
const AX = PAD, AY = TEX - PAD;
const BX = TEX - PAD, BY = TEX - PAD;
const CX = TEX / 2, CY = TEX - PAD - side * Math.sqrt(3) / 2;

// UV coordinates matching the canvas triangle
const uvA = [AX / TEX, 1 - AY / TEX];
const uvB = [BX / TEX, 1 - BY / TEX];
const uvC = [CX / TEX, 1 - CY / TEX];

function createTruchetTexture(type) {
  const canvas = document.createElement("canvas");
  canvas.width = TEX;
  canvas.height = TEX;
  const ctx = canvas.getContext("2d");
  const L3 = side / 3;

  // Background fill (extends beyond triangle for safety)
  ctx.fillStyle = type === "A" ? "#ffffff" : "#000000";
  ctx.fillRect(0, 0, TEX, TEX);

  // Clip to triangle
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(AX, AY);
  ctx.lineTo(BX, BY);
  ctx.lineTo(CX, CY);
  ctx.closePath();
  ctx.clip();

  if (type === "A") {
    // Black 60° sectors at each corner, radius L/3
    ctx.fillStyle = "#000000";
    const corners = [
      [AX, AY, BX, BY, CX, CY],
      [BX, BY, CX, CY, AX, AY],
      [CX, CY, AX, AY, BX, BY],
    ];
    corners.forEach(([vx, vy, n1x, n1y, n2x, n2y]) => {
      const a1 = Math.atan2(n1y - vy, n1x - vx);
      const a2 = Math.atan2(n2y - vy, n2x - vx);
      let diff = ((a2 - a1) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
      ctx.beginPath();
      ctx.moveTo(vx, vy);
      ctx.arc(vx, vy, L3, a1, a2, diff > Math.PI);
      ctx.closePath();
      ctx.fill();
    });
  } else {
    // White semicircles at edge midpoints, radius L/6, bulging inward
    ctx.fillStyle = "#ffffff";
    const edgeData = [
      { v1: [AX, AY], v2: [BX, BY], opp: [CX, CY] },
      { v1: [BX, BY], v2: [CX, CY], opp: [AX, AY] },
      { v1: [CX, CY], v2: [AX, AY], opp: [BX, BY] },
    ];
    edgeData.forEach(({ v1, v2, opp }) => {
      const mx = (v1[0] + v2[0]) / 2;
      const my = (v1[1] + v2[1]) / 2;
      const eAngle = Math.atan2(v2[1] - v1[1], v2[0] - v1[0]);
      const n1 = eAngle + Math.PI / 2;
      const n2 = eAngle - Math.PI / 2;
      const toOpp = Math.atan2(opp[1] - my, opp[0] - mx);
      // Pick the perpendicular direction closer to the opposite vertex
      const angDiff = (a, b) =>
        Math.abs(((a - b + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
      const inward = angDiff(n1, toOpp) < angDiff(n2, toOpp) ? n1 : n2;
      ctx.beginPath();
      ctx.arc(mx, my, side / 6, inward - Math.PI / 2, inward + Math.PI / 2, false);
      ctx.closePath();
      ctx.fill();
    });
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

// ─── Main component ─────────────────────────────────────────────
export default function TruchetGame() {
  const containerRef = useRef(null);
  const gameRef = useRef(null);
  const frameRef = useRef(null);
  const tickRef = useRef(null);
  const [tick, setTick] = useState(0);
  tickRef.current = setTick;

  const resetGame = useCallback(() => {
    const g = gameRef.current;
    if (!g) return;
    for (let i = 0; i < g.edgeColors.length; i++) {
      g.edgeColors[i] = Math.random() < 0.5 ? 0 : 1;
    }
    for (let i = 0; i < g.faceTypes.length; i++) {
      g.faceTypes[i] = Math.random() < 0.5 ? 0 : 1;
    }
    g.moves = 0;
    applyState(g);
    setTick((t) => t + 1);
  }, []);

  function applyState(g) {
    // Update edge materials
    g.edgeMeshes.forEach((mesh, i) => {
      mesh.material = g.edgeColors[i] === 0 ? g.matEdgeBlack : g.matEdgeWhite;
    });
    // Update face materials
    g.faceMeshes.forEach((mesh, i) => {
      mesh.material = g.faceTypes[i] === 0 ? g.matFaceA : g.matFaceB;
    });
  }

  function toggleEdge(g, ei) {
    g.edgeColors[ei] ^= 1;
    const adj = g.edgeFaces[ei];
    adj.forEach((fi) => {
      g.faceTypes[fi] ^= 1;
    });
    g.moves++;
    applyState(g);
    tickRef.current((t) => t + 1);
  }

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const W = container.clientWidth;
    const H = container.clientHeight;

    // Scene
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x1a1a2e);
    const camera = new THREE.PerspectiveCamera(40, W / H, 0.1, 100);
    camera.position.set(0, 0, 6);

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(W, H);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    container.appendChild(renderer.domElement);

    // Lights
    scene.add(new THREE.AmbientLight(0xffffff, 0.7));
    const dir1 = new THREE.DirectionalLight(0xffffff, 0.7);
    dir1.position.set(4, 5, 6);
    scene.add(dir1);
    const dir2 = new THREE.DirectionalLight(0xccccff, 0.3);
    dir2.position.set(-3, -2, 4);
    scene.add(dir2);

    // Topology
    const { edges, edgeKey, edgeFaces } = buildTopology();

    // Materials
    const matEdgeBlack = new THREE.MeshStandardMaterial({
      color: 0x444444, roughness: 0.3, metalness: 0.4,
    });
    const matEdgeWhite = new THREE.MeshStandardMaterial({
      color: 0xffffff, roughness: 0.2, metalness: 0.3,
    });
    const matVert = new THREE.MeshStandardMaterial({
      color: 0xe03030, roughness: 0.3, metalness: 0.4,
    });
    const texA = createTruchetTexture("A");
    const texB = createTruchetTexture("B");
    const matFaceA = new THREE.MeshLambertMaterial({
      map: texA, side: THREE.DoubleSide,
    });
    const matFaceB = new THREE.MeshLambertMaterial({
      map: texB, side: THREE.DoubleSide,
    });

    // Icosahedron group
    const group = new THREE.Group();
    scene.add(group);

    // Vertex spheres
    const sphereGeo = new THREE.SphereGeometry(VERT_R, 16, 12);
    verts.forEach((v) => {
      const m = new THREE.Mesh(sphereGeo, matVert);
      m.position.copy(v);
      group.add(m);
    });

    // Edge cylinders
    const edgeMeshes = [];
    const cylGeo = new THREE.CylinderGeometry(EDGE_R, EDGE_R, 1, 10);
    const yAxis = new THREE.Vector3(0, 1, 0);
    edges.forEach(([a, b]) => {
      const va = verts[a], vb = verts[b];
      const mid = new THREE.Vector3().addVectors(va, vb).multiplyScalar(0.5);
      const dir = new THREE.Vector3().subVectors(vb, va);
      const len = dir.length();
      dir.normalize();

      const mesh = new THREE.Mesh(cylGeo, matEdgeBlack);
      mesh.position.copy(mid);
      mesh.scale.set(1, len, 1);
      mesh.quaternion.setFromUnitVectors(yAxis, dir);
      group.add(mesh);
      edgeMeshes.push(mesh);
    });

    // Face triangles (slightly inset so edges sit on top)
    const faceMeshes = [];
    faces.forEach((f) => {
      const [ia, ib, ic] = f;
      const va = verts[ia], vb = verts[ib], vc = verts[ic];

      // Compute face center and inset slightly
      const center = new THREE.Vector3()
        .add(va).add(vb).add(vc).multiplyScalar(1 / 3);
      const normal = new THREE.Vector3()
        .crossVectors(
          new THREE.Vector3().subVectors(vb, va),
          new THREE.Vector3().subVectors(vc, va)
        ).normalize();
      // Orient outward
      if (normal.dot(center) < 0) normal.negate();
      const inset = center.clone().add(normal.clone().multiplyScalar(-0.005));
      const offset = new THREE.Vector3().subVectors(inset, center);

      const pa = va.clone().add(offset);
      const pb = vb.clone().add(offset);
      const pc = vc.clone().add(offset);

      // Shrink slightly toward center to avoid z-fighting at edges
      const shrink = 0.94;
      pa.lerp(center.clone().add(offset), 1 - shrink);
      pb.lerp(center.clone().add(offset), 1 - shrink);
      pc.lerp(center.clone().add(offset), 1 - shrink);

      const geo = new THREE.BufferGeometry();
      const positions = new Float32Array([
        pa.x, pa.y, pa.z, pb.x, pb.y, pb.z, pc.x, pc.y, pc.z,
      ]);
      const uvs = new Float32Array([
        uvA[0], uvA[1], uvB[0], uvB[1], uvC[0], uvC[1],
      ]);
      geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
      geo.computeVertexNormals();

      const mesh = new THREE.Mesh(geo, matFaceA);
      group.add(mesh);
      faceMeshes.push(mesh);
    });

    // Game state
    const edgeColors = new Array(edges.length).fill(0);
    const faceTypes = new Array(faces.length).fill(0);
    const g = {
      scene, camera, renderer, group,
      edges, edgeFaces, edgeMeshes, faceMeshes,
      edgeColors, faceTypes,
      matEdgeBlack, matEdgeWhite, matFaceA, matFaceB,
      moves: 0,
    };
    gameRef.current = g;

    // Randomize initial state
    for (let i = 0; i < edgeColors.length; i++)
      edgeColors[i] = Math.random() < 0.5 ? 0 : 1;
    for (let i = 0; i < faceTypes.length; i++)
      faceTypes[i] = Math.random() < 0.5 ? 0 : 1;
    applyState(g);

    // ─── Mouse interaction ────────────────────────────────────
    const raycaster = new THREE.Raycaster();
    raycaster.params.Line = { threshold: 0.1 };
    const mouse = new THREE.Vector2();
    let isDragging = false;
    let mouseDownPos = { x: 0, y: 0 };
    let prevMouse = { x: 0, y: 0 };
    let dragDist = 0;

    // Inertial rotation
    let rotVelX = 0, rotVelY = 0;
    const DAMPING = 0.95;
    const ROT_SPEED = 0.007;

    function onDown(e) {
      const pt = e.touches ? e.touches[0] : e;
      isDragging = true;
      dragDist = 0;
      mouseDownPos = { x: pt.clientX, y: pt.clientY };
      prevMouse = { x: pt.clientX, y: pt.clientY };
      rotVelX = 0;
      rotVelY = 0;
    }

    function onMove(e) {
      if (!isDragging) return;
      e.preventDefault();
      const pt = e.touches ? e.touches[0] : e;
      const dx = pt.clientX - prevMouse.x;
      const dy = pt.clientY - prevMouse.y;
      dragDist += Math.abs(dx) + Math.abs(dy);

      rotVelX = dx * ROT_SPEED;
      rotVelY = dy * ROT_SPEED;

      const qx = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 1, 0), dx * ROT_SPEED
      );
      const qy = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(1, 0, 0), dy * ROT_SPEED
      );
      group.quaternion.premultiply(qx).premultiply(qy);

      prevMouse = { x: pt.clientX, y: pt.clientY };
    }

    function onUp(e) {
      isDragging = false;
      if (dragDist < 6) {
        // It's a click — try edge pick
        const pt = e.changedTouches ? e.changedTouches[0] : e;
        const rect = renderer.domElement.getBoundingClientRect();
        mouse.x = ((pt.clientX - rect.left) / rect.width) * 2 - 1;
        mouse.y = -((pt.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(mouse, camera);
        const hits = raycaster.intersectObjects(edgeMeshes);
        if (hits.length > 0) {
          const idx = edgeMeshes.indexOf(hits[0].object);
          if (idx >= 0) toggleEdge(g, idx);
        }
      }
    }

    const el = renderer.domElement;
    el.addEventListener("mousedown", onDown);
    el.addEventListener("mousemove", onMove);
    el.addEventListener("mouseup", onUp);
    el.addEventListener("touchstart", onDown, { passive: false });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onUp);

    // Resize
    function onResize() {
      const w = container.clientWidth;
      const h = container.clientHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    }
    window.addEventListener("resize", onResize);

    // Animation loop
    function animate() {
      frameRef.current = requestAnimationFrame(animate);

      // Inertial rotation when not dragging
      if (!isDragging && (Math.abs(rotVelX) > 0.0001 || Math.abs(rotVelY) > 0.0001)) {
        const qx = new THREE.Quaternion().setFromAxisAngle(
          new THREE.Vector3(0, 1, 0), rotVelX
        );
        const qy = new THREE.Quaternion().setFromAxisAngle(
          new THREE.Vector3(1, 0, 0), rotVelY
        );
        group.quaternion.premultiply(qx).premultiply(qy);
        rotVelX *= DAMPING;
        rotVelY *= DAMPING;
      }

      renderer.render(scene, camera);
    }
    animate();

    return () => {
      cancelAnimationFrame(frameRef.current);
      el.removeEventListener("mousedown", onDown);
      el.removeEventListener("mousemove", onMove);
      el.removeEventListener("mouseup", onUp);
      el.removeEventListener("touchstart", onDown);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onUp);
      window.removeEventListener("resize", onResize);
      renderer.dispose();
      if (container.contains(renderer.domElement))
        container.removeChild(renderer.domElement);
    };
  }, []);

  // Count uniform faces for display
  const g = gameRef.current;
  const countA = g ? g.faceTypes.filter((t) => t === 0).length : 0;
  const countB = g ? g.faceTypes.filter((t) => t === 1).length : 0;
  const allSame = countA === 20 || countB === 20;
  const moves = g ? g.moves : 0;

  return (
    <div style={{ width: "100%", height: "100vh", position: "relative", background: "#1a1a2e", overflow: "hidden" }}>
      <div ref={containerRef} style={{ width: "100%", height: "100%" }} />

      {/* Controls overlay */}
      <div style={{
        position: "absolute", top: 16, left: 16,
        display: "flex", flexDirection: "column", gap: 10,
        fontFamily: "'SF Mono', 'Fira Code', monospace",
        userSelect: "none",
      }}>
        <div style={{
          background: "rgba(0,0,0,0.6)", borderRadius: 8,
          padding: "10px 16px", color: "#ccc", fontSize: 13,
          backdropFilter: "blur(8px)", border: "1px solid rgba(255,255,255,0.1)",
        }}>
          <div style={{ fontWeight: 700, color: "#fff", marginBottom: 6, fontSize: 15, letterSpacing: 1 }}>
            TRUCHET ICOSAHEDRON
          </div>
          <div>Drag to rotate · Click edge to toggle</div>
          <div style={{ marginTop: 4 }}>
            Moves: <span style={{ color: "#f0c040" }}>{moves}</span>
            {" · "}
            Faces: <span style={{ color: "#fff" }}>{countA}</span>◇ / <span style={{ color: "#fff" }}>{countB}</span>●
          </div>
          {allSame && (
            <div style={{ color: "#4ade80", fontWeight: 700, marginTop: 4 }}>
              ✦ ALL FACES UNIFORM ✦
            </div>
          )}
        </div>
        <button
          onClick={resetGame}
          style={{
            background: "rgba(255,255,255,0.1)", color: "#ddd",
            border: "1px solid rgba(255,255,255,0.2)", borderRadius: 6,
            padding: "8px 18px", cursor: "pointer", fontSize: 13,
            fontFamily: "inherit", backdropFilter: "blur(8px)",
            transition: "background 0.2s",
          }}
          onMouseEnter={(e) => (e.target.style.background = "rgba(255,255,255,0.2)")}
          onMouseLeave={(e) => (e.target.style.background = "rgba(255,255,255,0.1)")}
        >
          ↻ Reset
        </button>
      </div>

      {/* Citation */}
      <div style={{
        position: "absolute", bottom: 12, left: 0, right: 0,
        textAlign: "center", color: "rgba(255,255,255,0.35)",
        fontSize: 11, fontFamily: "'Georgia', serif", fontStyle: "italic",
        userSelect: "none", pointerEvents: "none",
      }}>
        Based on "Impossible by Degrees: Cohomology &amp; Bistable Visual Paradox" by L.&nbsp;Ghrist and R.&nbsp;Ghrist
      </div>
    </div>
  );
}
