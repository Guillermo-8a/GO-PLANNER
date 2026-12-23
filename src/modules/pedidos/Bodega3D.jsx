// Bodega de centralización en 3D: tarimas = pzs paradas (color por antigüedad), camiones = entradas y salidas.
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export const EDADES = [
  { l: '0–3 d', max: 3, c: '#34D399' },
  { l: '4–7 d', max: 7, c: '#38BDF8' },
  { l: '8–14 d', max: 14, c: '#E0BB3E' },
  { l: '15–30 d', max: 30, c: '#FB923C' },
  { l: '+30 d', max: Infinity, c: '#F87171' },
];
export const edad = (d) => EDADES.find((e) => d <= e.max);
const fmt = (n) => Math.round(n || 0).toLocaleString('es-MX');

export default function Bodega3D({ lotes, saliendo, isDark, onPick }) {
  const host = useRef(null);
  const cb = useRef(onPick); cb.current = onPick;
  const [tip, setTip] = useState(null);
  const total = lotes.reduce((a, l) => a + l.pzs, 0);
  const porTarima = Math.max(50, Math.ceil(total / 420 / 50) * 50);

  useEffect(() => {
    const el = host.current; if (!el) return undefined;
    let renderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); } catch { return undefined; }
    const W = el.clientWidth || 800, H = el.clientHeight || 420;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5)); renderer.setSize(W, H);
    renderer.shadowMap.enabled = true; el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(32, W / H, 1, 300); cam.position.set(30, 30, 40);
    const ctl = new OrbitControls(cam, renderer.domElement); ctl.target.set(0, 0, 0); ctl.maxPolarAngle = 1.35; ctl.minDistance = 18; ctl.maxDistance = 90; ctl.enableZoom = false;
    scene.add(new THREE.HemisphereLight('#ffffff', '#3a2f4a', 1.3));
    const sun = new THREE.DirectionalLight('#fff3da', 1.8); sun.position.set(-16, 30, 14); sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024); Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30 }); scene.add(sun);
    const mat = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.75, ...o });
    const box = (w, h, d, m, x, y, z, parent = scene) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); b.castShadow = true; b.receiveShadow = true; parent.add(b); return b; };

    // Nave: piso, muros bajos, andenes
    box(30, 0.4, 20, mat(isDark ? '#2a2433' : '#d9d4e2'), 0, -0.2, 0);
    const muro = mat(isDark ? '#4a3f5c' : '#b7adc7');
    box(30, 2.2, 0.3, muro, 0, 1.1, -10); box(0.3, 2.2, 20, muro, -15, 1.1, 0);
    for (let i = 0; i < 4; i++) box(0.2, 0.05, 3, mat('#E0BB3E'), 14.6, 0.03, -7 + i * 4.6);

    // Tarimas: 6 pasillos dobles × 24 posiciones × 3 niveles
    const geo = new THREE.BoxGeometry(0.72, 0.62, 0.8), base = new THREE.BoxGeometry(0.8, 0.1, 0.9);
    const madera = mat('#8a6a48'), mats = Object.fromEntries(EDADES.map((e) => [e.l, mat(e.c, { emissive: e.c, emissiveIntensity: 0.12 })]));
    const picks = [];
    const slot = (n) => { const col = n % 3, p = Math.floor(n / 3), fila = Math.floor(p / 24), j = p % 24; return [-13.4 + j * 0.98, 0.45 + col * 0.82, -8.4 + fila * 3 + (fila % 2 ? -0.7 : 0)]; };
    let n = 0;
    [...lotes].sort((a, b) => b.dias - a.dias).forEach((l) => {
      const k = Math.max(1, Math.round(l.pzs / porTarima));
      for (let i = 0; i < k && n < 432; i++, n++) {
        const [x, y, z] = slot(n);
        const m = new THREE.Mesh(geo, mats[edad(l.dias).l]); m.position.set(x, y, z); m.castShadow = true; m.userData = l; scene.add(m); picks.push(m);
        const b = new THREE.Mesh(base, madera); b.position.set(x, y - 0.36, z); scene.add(b);
      }
    });

    // Camiones: entran por la izquierda al frente; salen por los andenes de la derecha
    const camion = (color) => {
      const g = new THREE.Group();
      box(2.6, 1.4, 1.5, mat('#ECE9F2'), -0.4, 1.05, 0, g); box(1, 1.1, 1.45, mat(color), 1.45, 0.9, 0, g);
      [-1.2, 0.1, 1.5].forEach((x) => [-0.7, 0.7].forEach((z) => { const w = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.22, 14), mat('#15121a')); w.rotation.x = Math.PI / 2; w.position.set(x, 0.3, z); g.add(w); }));
      scene.add(g); return g;
    };
    const out = Array.from({ length: saliendo ? 3 : 1 }, () => camion('#38BDF8'));
    const inn = camion('#E0BB3E'); inn.position.set(-6, -0.2, 11.6);

    const ray = new THREE.Raycaster(), ptr = new THREE.Vector2();
    const hit = (e) => { const r = renderer.domElement.getBoundingClientRect(); ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(ptr, cam); return { h: ray.intersectObjects(picks)[0], x: e.clientX - r.left, y: e.clientY - r.top }; };
    const move = (e) => { const { h, x, y } = hit(e); renderer.domElement.style.cursor = h ? 'pointer' : 'grab'; setTip(h ? { ...h.object.userData, x, y } : null); };
    let down = null;
    const onDown = (e) => { down = [e.clientX, e.clientY]; };
    const onUp = (e) => { if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 5) { const { h } = hit(e); if (h) cb.current?.(h.object.userData.modelo); } };
    renderer.domElement.addEventListener('pointermove', move); renderer.domElement.addEventListener('pointerdown', onDown); renderer.domElement.addEventListener('pointerup', onUp);

    let raf, last = 0, visible = true;
    const io = new IntersectionObserver(([x]) => { visible = x.isIntersecting; }); io.observe(el);
    const loop = (now) => {
      raf = requestAnimationFrame(loop);
      if (!visible || now - last < 30) return; last = now;
      const t = now / 1000;
      out.forEach((c, i) => { if (saliendo) { const f = (t / 7 + i / out.length) % 1; c.position.set(16.5 + f * 9, -0.2, -5 + i * 4.6); c.scale.setScalar(f > 0.85 ? (1 - f) / 0.15 : 1); } else c.position.set(16.6, -0.2, 0); });
      inn.position.x = -14 + ((t / 11) % 1) * 24;
      ctl.update(); renderer.render(scene, cam);
    };
    raf = requestAnimationFrame(loop);
    const ro = new ResizeObserver(() => { const w = el.clientWidth, h = el.clientHeight; if (!w || !h) return; renderer.setSize(w, h); cam.aspect = w / h; cam.fov = w < 640 ? 55 : 32; cam.updateProjectionMatrix(); }); ro.observe(el);
    return () => {
      cancelAnimationFrame(raf); io.disconnect(); ro.disconnect(); ctl.dispose();
      scene.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
      renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove();
    };
  }, [lotes, saliendo, isDark, porTarima]);

  return (
    <div className="relative h-[440px]">
      <div ref={host} className="absolute inset-0" />
      {tip && (
        <div className="absolute pointer-events-none z-10 px-3 py-2 rounded-lg text-[11px] bg-black/85 text-white whitespace-nowrap" style={{ left: tip.x + 12, top: tip.y + 12 }}>
          <b>{tip.modelo}</b><br />{fmt(tip.pzs)} pzs · {tip.dias} d en bodega<br />OC {tip.oc}
        </div>
      )}
      <div className="absolute bottom-2 left-3 flex flex-wrap gap-2 text-[10px] font-bold text-gray-400 pointer-events-none">
        {EDADES.map((e) => <span key={e.l} className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-sm" style={{ background: e.c }} />{e.l}</span>)}
        <span>· 1 tarima ≈ {fmt(porTarima)} pzs</span>
      </div>
    </div>
  );
}
