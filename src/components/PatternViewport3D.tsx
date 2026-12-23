import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { MomResult } from '../types/rf';
import { CubeIcon } from './Icons';

interface PatternViewport3DProps {
  mom: MomResult | null;
}

function gainNormToColor(t: number): THREE.Color {
  const c = new THREE.Color();
  // Perceptual blue -> cyan -> green -> yellow -> red
  c.setHSL((1 - Math.max(0, Math.min(1, t))) * 0.66, 0.9, 0.52);
  return c;
}

export function PatternViewport3D({ mom }: PatternViewport3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const contentGroupRef = useRef<THREE.Group | null>(null);
  const disposablesRef = useRef<Array<{ dispose: () => void }>>([]);

  // Initialize persistent Three.js WebGL context & camera once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const width = container.clientWidth || 320;
    const height = container.clientHeight || 260;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x090f1d);

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.05, 50);
    camera.position.set(2.4, 2.0, 1.8);
    camera.up.set(0, 0, 1); // Z-up engineering coordinates

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;

    scene.add(new THREE.AmbientLight(0xffffff, 0.65));
    const dirLight = new THREE.DirectionalLight(0xffffff, 0.85);
    dirLight.position.set(4, 3, 5);
    scene.add(dirLight);

    // Subtle ground polar reference grid in XY plane
    const polarGrid = new THREE.PolarGridHelper(1.6, 8, 4, 48, 0x334155, 0x1e293b);
    polarGrid.rotation.x = Math.PI / 2;
    scene.add(polarGrid);

    // Front Boresight (+X) arrow
    const boresightArrow = new THREE.ArrowHelper(
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(0, 0, 0),
      1.75,
      0xf59e0b,
      0.18,
      0.1,
    );
    scene.add(boresightArrow);

    const contentGroup = new THREE.Group();
    scene.add(contentGroup);
    contentGroupRef.current = contentGroup;

    let animId = 0;
    const animate = () => {
      animId = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    const resizeObs = new ResizeObserver(() => {
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w > 0 && h > 0) {
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      }
    });
    resizeObs.observe(container);

    return () => {
      cancelAnimationFrame(animId);
      resizeObs.disconnect();
      controls.dispose();
      for (const d of disposablesRef.current) d.dispose();
      disposablesRef.current = [];
      polarGrid.dispose();
      boresightArrow.dispose();
      renderer.dispose();
      contentGroupRef.current = null;
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  // Rebuild only wire meshes & 3D radiation lobe when MoM results update (preserves orbit angle)
  useEffect(() => {
    const group = contentGroupRef.current;
    if (!group) return;

    while (group.children.length > 0) {
      group.remove(group.children[0]);
    }
    for (const d of disposablesRef.current) d.dispose();
    disposablesRef.current = [];

    if (!mom) return;

    const disposables: Array<{ dispose: () => void }> = [];

    // 1. Normalize physical wire scene size to fit nicely inside unit sphere
    let maxExtent = 0.5;
    for (const s of mom.segmentCurrents) {
      maxExtent = Math.max(
        maxExtent,
        Math.abs(s.p1.x),
        Math.abs(s.p1.y),
        Math.abs(s.p1.z),
        Math.abs(s.p2.x),
        Math.abs(s.p2.y),
        Math.abs(s.p2.z),
      );
    }
    const wireScale = 0.72 / maxExtent;

    for (const seg of mom.segmentCurrents) {
      const p1 = new THREE.Vector3(seg.p1.x, seg.p1.y, seg.p1.z).multiplyScalar(wireScale);
      const p2 = new THREE.Vector3(seg.p2.x, seg.p2.y, seg.p2.z).multiplyScalar(wireScale);
      const dir = new THREE.Vector3().subVectors(p2, p1);
      const len = dir.length();
      if (len < 1e-5) continue;

      const rad = seg.role === 'antenna' ? 0.018 : seg.role === 'railing' ? 0.015 : 0.011;
      const geom = new THREE.CylinderGeometry(rad, rad, len, 6);
      let color: THREE.Color;
      if (seg.role === 'antenna') {
        color = gainNormToColor(0.25 + 0.75 * seg.currentMagNorm);
      } else if (seg.role === 'railing') {
        color = new THREE.Color(0x38bdf8).lerp(
          new THREE.Color(0xfef08a),
          seg.currentMagNorm * 0.7,
        );
      } else {
        color = new THREE.Color(0x94a3b8).lerp(
          new THREE.Color(0xf97316),
          seg.currentMagNorm * 0.6,
        );
      }

      const mat = new THREE.MeshStandardMaterial({
        color,
        emissive: color.clone().multiplyScalar(seg.role === 'antenna' ? 0.35 : 0.15),
        roughness: 0.4,
        metalness: 0.5,
      });
      const mesh = new THREE.Mesh(geom, mat);
      mesh.position.copy(p1).add(p2).multiplyScalar(0.5);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      group.add(mesh);
      disposables.push(geom, mat);
    }

    // 2. 3D Radiation Pattern Lobe Surface (28 dB dynamic range normalized to radius 1.32)
    const { nTheta, nPhi, gainGridDbi, peakGainDbi } = mom;
    const dynRangeDb = 28.0;
    const minDb = peakGainDbi - dynRangeDb;

    const positions: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];

    for (let it = 0; it < nTheta; it++) {
      const theta = (it / (nTheta - 1)) * Math.PI;
      const st = Math.sin(theta);
      const ct = Math.cos(theta);
      for (let ip = 0; ip <= nPhi; ip++) {
        const ipMod = ip % nPhi;
        const phi = (ip / nPhi) * 2 * Math.PI;
        const gDb = gainGridDbi[it * nPhi + ipMod];
        const norm = Math.max(0.03, Math.min(1.0, (gDb - minDb) / dynRangeDb));
        const r = norm * 1.32;
        positions.push(r * st * Math.cos(phi), r * st * Math.sin(phi), r * ct);
        const col = gainNormToColor(norm);
        colors.push(col.r, col.g, col.b);
      }
    }

    const stride = nPhi + 1;
    for (let it = 0; it < nTheta - 1; it++) {
      for (let ip = 0; ip < nPhi; ip++) {
        const a = it * stride + ip;
        const b = a + 1;
        const c = (it + 1) * stride + ip;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }

    const lobeGeom = new THREE.BufferGeometry();
    lobeGeom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    lobeGeom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    lobeGeom.setIndex(indices);
    lobeGeom.computeVertexNormals();

    const lobeMat = new THREE.MeshPhongMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      shininess: 40,
      depthWrite: false,
    });
    group.add(new THREE.Mesh(lobeGeom, lobeMat));

    const wireMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      wireframe: true,
      transparent: true,
      opacity: 0.22,
    });
    group.add(new THREE.Mesh(lobeGeom, wireMat));
    disposables.push(lobeGeom, lobeMat, wireMat);

    disposablesRef.current = disposables;
  }, [mom]);

  return (
    <div className="relative w-full h-full bg-[#090f1d] border-l border-slate-800 flex flex-col">
      <div className="px-3 py-1.5 border-b border-slate-800 flex items-center justify-between text-[11px] bg-slate-900/90">
        <span className="font-semibold text-slate-200 inline-flex items-center gap-1.5">
          <CubeIcon className="w-3.5 h-3.5 text-sky-400" />
          3D MoM Wire Currents & Radiation Lobe
        </span>
        <span className="text-[10px] text-amber-400 font-mono">+X Arrow = Front</span>
      </div>
      <div ref={mountRef} className="flex-1 min-h-0" />
      <div className="px-2.5 py-1 bg-slate-950/80 border-t border-slate-800 flex justify-between text-[10px] text-slate-400">
        <span>Drag to orbit · Scroll to zoom</span>
        {mom && (
          <span className="font-mono text-slate-300">
            N={mom.unknowns} ({mom.solveTimeMs.toFixed(0)} ms)
          </span>
        )}
      </div>
    </div>
  );
}
