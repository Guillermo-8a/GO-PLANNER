// CEDIS de centralización en 3D, con las mismas piezas que la escena de Rastreo (Scene3D):
// proveedores (lo que está en producción) → CEDIS (tarimas por antigüedad y montacargas) → tiendas.
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { CSS2DRenderer, CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { PALETTE, W, mat, rbox, boxAt, warehouse, truck, forklift, pallet, tree, store, factory } from './Scene3D';
import { pathAt, pathLen } from './layout';

export const EDADES = [
  { l: '0–3 d', max: 3, c: '#34D399' },
  { l: '4–7 d', max: 7, c: '#38BDF8' },
  { l: '8–14 d', max: 14, c: '#E0BB3E' },
  { l: '15–30 d', max: 30, c: '#FB923C' },
  { l: '+30 d', max: Infinity, c: '#F87171' },
];
export const edad = (d) => EDADES.find((e) => d <= e.max);
const fmt = (n) => Math.round(n || 0).toLocaleString('es-MX');
const ENTRA = '#E0BB3E', SALE = '#38BDF8';

export default function Bodega3D({ lotes, prod, tiendas, saliendo, isDark, onPick }) {
  const host = useRef(null), api = useRef(null);
  const cb = useRef(onPick); cb.current = onPick;
  const [tip, setTip] = useState(null);
  const total = lotes.reduce((a, l) => a + l.pzs, 0);
  const porTarima = Math.max(50, Math.ceil(total / 170 / 50) * 50);

  useEffect(() => {
    const el = host.current; if (!el) return undefined;
    let renderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true }); } catch { return undefined; }
    const P = isDark ? PALETTE.dark : PALETTE.light;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5)); renderer.setClearColor(P.bg);
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.outputColorSpace = THREE.SRGBColorSpace;
    el.appendChild(renderer.domElement);
    const labels = new CSS2DRenderer(); Object.assign(labels.domElement.style, { position: 'absolute', inset: '0', pointerEvents: 'none' }); el.appendChild(labels.domElement);
    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer); scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = isDark ? 0.85 : 0.5;
    const cam = new THREE.OrthographicCamera(-10, 10, 10, -10, -200, 400);
    cam.position.set(0.55, 0.95, 1).normalize().multiplyScalar(80);
    const ctl = new OrbitControls(cam, renderer.domElement);
    Object.assign(ctl, { enableZoom: false, enableDamping: true, minPolarAngle: 0.45, maxPolarAngle: 1.2, screenSpacePanning: true });
    ctl.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
    ctl.target.set(0, 0, -1.2); cam.position.z -= 1.2;
    scene.add(new THREE.HemisphereLight('#E2EDF8', '#2D263B', P.hemi));
    const sun = new THREE.DirectionalLight('#FFF5E6', P.sun); sun.position.set(-24, 30, 18); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, near: 1, far: 140 }); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02; scene.add(sun);
    const fill = new THREE.DirectionalLight('#8B6CF6', 0.45); fill.position.set(40, 16, -25); scene.add(fill);

    const add = (o) => { scene.add(o); return o; };
    const box = (x, y, z, w, d, h, color, o, r = 0.03) => add(boxAt(x, y, z, w, d, h, mat(color, o), r));
    const at = (o, x, y, z = 0) => { o.position.copy(W(x, y, z)); return add(o); };
    const label = (x, y, z, title, sub, color) => {
      const d = document.createElement('div');
      d.style.cssText = `text-align:center;background:${P.card};border:1px solid ${color};border-radius:11px;padding:4px 10px;font-family:Inter,system-ui,sans-serif;white-space:nowrap;box-shadow:0 8px 20px rgba(0,0,0,.24)`;
      d.innerHTML = `<div style="font-size:11px;font-weight:800;color:${P.text}">${title}</div><div style="font-size:10px;color:${P.sub}">${sub}</div>`;
      at(new CSS2DObject(d), x, y, z);
    };

    // Maqueta: base, filete morado, árboles
    box(-21.5, -10.5, -0.75, 42, 21, 0.42, isDark ? '#120E1A' : '#CBD5E1', { roughness: 0.6 }, 0.35);
    box(-21.2, -10.2, -0.36, 41.4, 20.4, 0.08, '#6D4FD8', { metalness: 0.3 }, 0.3);
    box(-21, -10, -0.3, 41, 20, 0.3, P.plate, { roughness: 0.85 }, 0.25);
    [[-20, -9.2], [-13, -9], [-12, 8.6], [-18, 9], [12, -9.2], [19, 9], [13, 9], [-9.6, -8.8], [9.6, 8.8], [-20.2, -0.4]].forEach(([x, y], i) => at(tree(P, 1, i + 1), x, y));

    // Rutas: calle + línea de color (ámbar entrada, azul salida) con pulsos que marcan el sentido
    const pulsos = [];
    const calle = (path, color, activa) => {
      path.slice(1).forEach(([x2, y2], i) => {
        const [x1, y1] = path[i], h = Math.abs(y2 - y1) < 0.01, len = h ? Math.abs(x2 - x1) : Math.abs(y2 - y1);
        const x = Math.min(x1, x2), y = Math.min(y1, y2);
        box(x - 0.55, y - 0.55, 0, h ? len + 1.1 : 1.1, h ? 1.1 : len + 1.1, 0.04, P.road, { roughness: 0.9 }, 0.01);
        box(x - 0.05, y - 0.05, 0.045, h ? len + 0.1 : 0.1, h ? 0.1 : len + 0.1, 0.02, color, { emissive: color, emissiveIntensity: isDark ? 0.9 : 0.2 }, 0.005);
      });
      if (activa) for (let i = 0; i < 6; i++) { const m = add(new THREE.Mesh(rbox(0.34, 0.06, 0.24, 0.02), new THREE.MeshBasicMaterial({ color }))); pulsos.push({ m, path, off: i / 6 }); }
    };
    const camiones = [];
    const flota = (path, color, n, vel) => { for (let i = 0; i < n; i++) camiones.push({ g: add(truck(color, false, isDark)), path, off: i / n, vel: vel / pathLen(path) }); };

    // Proveedores → CEDIS
    [['IMPORTACION', 'Proveedor importación', -6, '#14B8A6'], ['NACIONAL', 'Proveedor nacional', 4, '#3B82F6']].forEach(([k, nombre, y, color]) => {
      const x = -19.5, p = prod[k];
      add(factory(P, { x, y: y - 1.3, w: 3.4, d: 2.6, h: 1.4 }, color));
      label(x + 1.7, y, 3.4, nombre, p.pzs ? `En producción / camino: <b style="color:${ENTRA}">${fmt(p.pzs)} pzs</b> · ${p.ocs} OC${p.vencidas ? `<br><span style="color:#F87171">${fmt(p.vencidas)} pzs vencidas</span>` : ''}` : 'Sin OC pendiente', color);
      const dock = y < 0 ? -2 : 2, path = [[-15.4, y], [-12, y], [-12, dock], [-8.6, dock]];
      calle(path, ENTRA, p.pzs > 0);
      if (p.pzs > 0) flota(path, color, Math.min(3, Math.ceil(p.pzs / 60000) + (p.pzs > 5000 ? 1 : 0)), 1.6);
    });

    // CEDIS: piso abierto, muros bajos, oficina con letrero, andenes
    box(-7.6, -6.6, 0, 15.2, 13.2, 0.1, isDark ? '#473E5E' : '#B8C4D9', { roughness: 0.8 }, 0.05);
    box(-7.4, -6.4, 0.02, 14.8, 12.8, 0.1, P.pad, { roughness: 0.85 }, 0.03);
    box(-7.4, -6.5, 0.1, 14.8, 0.2, 0.9, P.wall2);
    add(warehouse(P, { x: -3.5, y: -9.6, w: 7, d: 2.4, h: 2, roof: P.roofA, doors: 4, logo: 'CEDIS 880S' }));
    [-6.6, 6.5].forEach((x) => [-5, 4.6].forEach((y) => box(x, y, 0.1, 0.12, 0.12, 1.6, '#6D4FD8')));
    [-2, 2].forEach((y) => [-7.5, 7.35].forEach((x) => box(x, y - 0.8, 0.12, 0.15, 1.6, 0.04, '#E0BB3E')));

    // Racks: 4 filas × 15 posiciones × 3 niveles; lo más viejo al fondo
    const filas = [-4.8, -2, 0.9, 3.8], picks = [];
    filas.forEach((y) => { for (let i = 0; i <= 15; i += 3) box(-4.62 + i * 0.64, y - 0.33, 0.1, 0.06, 0.06, 2, '#6D4FD8'); });
    let n = 0;
    [...lotes].sort((a, b) => b.dias - a.dias).forEach((l) => {
      for (let i = 0, k = Math.max(1, Math.round(l.pzs / porTarima)); i < k && n < 180; i++, n++) {
        const fila = Math.floor(n / 45), r = n % 45, g = pallet(false);
        g.children[1].material = mat(edad(l.dias).c, { emissive: edad(l.dias).c, emissiveIntensity: 0.12 });
        g.userData = l; picks.push(g); at(g, -4.3 + Math.floor(r / 3) * 0.64, filas[fila], 0.12 + (r % 3) * 0.62);
      }
    });

    // Montacargas: ámbar acomoda lo que llega, azul surte lo que sale. La carga se ve solo en el viaje con mercancía.
    const carros = [];
    const carro = (path, color, off, entra) => {
      const g = add(forklift(false)); g.scale.setScalar(1.35); const c = pallet(false); c.position.set(0.62, 0.1, 0); g.add(c);
      const faro = new THREE.Mesh(rbox(0.16, 0.12, 0.16, 0.04), new THREE.MeshBasicMaterial({ color })); faro.position.set(-0.05, 1.1, 0); g.add(faro);
      carros.push({ g, c, path, off, entra });
    };
    const hayEntrada = prod.recibido > 0 || lotes.length > 0;
    if (hayEntrada) [[-6.5, -2, -0.6, 2.5], [-6.5, 2, 2.4, -1]].forEach(([x0, y0, pasillo, xf], i) => carro([[x0, y0], [-5.6, y0], [-5.6, pasillo], [xf, pasillo]], ENTRA, i * 0.5, true));
    if (saliendo) [[6.5, -2, -3.4, -1.5], [6.5, 2, 5.3, 1]].forEach(([x1, y1, pasillo, xi], i) => carro([[xi, pasillo], [5.8, pasillo], [5.8, y1], [x1, y1]], SALE, 0.25 + i * 0.5, false));

    // CEDIS → tiendas (las 3 zonas con más piezas)
    const destinos = tiendas.length ? tiendas : [{ zona: 'Tiendas', sal: 0, pend: 0 }];
    destinos.forEach((z, i) => {
      const y = destinos.length === 1 ? 0 : -7 + (i * 14) / (destinos.length - 1), x = 16.6, dock = i === 0 ? -2 : i === destinos.length - 1 ? 2 : 0;
      add(store(P, x, y - 1.2, z.zona));
      label(x + 1.2, y - 0.2, 2.8, z.zona, `${fmt(z.sal)} pzs enviadas${z.pend ? `<br>${fmt(z.pend)} por salir` : ''}`, SALE);
      const path = [[8.6, dock], [11 + i * 0.01, dock], [11, y + 1.3], [16, y + 1.3]];
      calle(path, SALE, saliendo);
      if (saliendo) flota(path, '#6D4FD8', 1, 1.8); else at(truck('#6D4FD8', false, isDark), 9.4, dock, 0.06);
    });
    label(0, -8.4, 4.2, 'CEDIS de centralización', `${fmt(total)} pzs en bodega`, '#8B6CF6');

    let zoom = 1;
    const resize = () => {
      const w = el.clientWidth, h = el.clientHeight; if (!w || !h) return; const a = w / h;
      const vs = Math.max(27, 46 / a) / zoom;
      cam.left = (-vs * a) / 2; cam.right = (vs * a) / 2; cam.top = vs / 2; cam.bottom = -vs / 2; cam.updateProjectionMatrix();
      renderer.setSize(w, h); labels.setSize(w, h);
    };
    const ro = new ResizeObserver(resize); ro.observe(el); resize();
    api.current = (f) => { zoom = Math.min(3, Math.max(0.8, zoom * f)); resize(); };

    const ray = new THREE.Raycaster(), ptr = new THREE.Vector2();
    const hit = (e) => {
      const r = renderer.domElement.getBoundingClientRect(); ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(ptr, cam);
      let o = ray.intersectObjects(picks, true)[0]?.object; while (o && !o.userData.modelo) o = o.parent;
      return { l: o?.userData, x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const move = (e) => { const { l, x, y } = hit(e); renderer.domElement.style.cursor = l ? 'pointer' : 'grab'; setTip(l ? { ...l, x, y } : null); };
    let down = null;
    const onDown = (e) => { down = [e.clientX, e.clientY]; };
    const onUp = (e) => { if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 5) { const { l } = hit(e); if (l) cb.current?.(l.modelo); } };
    const cv = renderer.domElement; cv.addEventListener('pointermove', move); cv.addEventListener('pointerdown', onDown); cv.addEventListener('pointerup', onUp);

    let raf, last = 0, visible = true;
    const io = new IntersectionObserver(([x]) => { visible = x.isIntersecting; }); io.observe(el);
    const poner = (g, p, z, atras) => { g.position.copy(W(p.x, p.y, z)); g.rotation.y = -(p.ang + (atras ? Math.PI : 0)); };
    const loop = (now) => {
      raf = requestAnimationFrame(loop);
      if (!visible || now - last < 30) return; last = now;
      const t = now / 1000;
      pulsos.forEach((q) => poner(q.m, pathAt(q.path, (t * 0.09 + q.off) % 1), 0.11));
      camiones.forEach((c) => { const f = (t * c.vel + c.off) % 1; poner(c.g, pathAt(c.path, f), 0.06); c.g.scale.setScalar(Math.min(1, f * 10, (1 - f) * 10)); });
      carros.forEach((k) => {
        const u = (t / 9 + k.off) % 1, ida = u < 0.5, f = ida ? u * 2 : 2 - u * 2;
        poner(k.g, pathAt(k.path, f), 0.12, !ida);
        k.c.visible = ida; // entrada: carga del andén al rack · salida: carga del rack al andén
      });
      ctl.update(); renderer.render(scene, cam); labels.render(scene, cam);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf); io.disconnect(); ro.disconnect(); ctl.dispose(); pmrem.dispose(); scene.environment.dispose();
      renderer.dispose(); renderer.forceContextLoss(); el.innerHTML = ''; // geometrías y materiales quedan en la caché compartida con Scene3D
    };
  }, [lotes, prod, tiendas, saliendo, isDark, porTarima, total]);

  return (
    <div className="relative h-[460px] md:h-[600px]">
      <div ref={host} className="absolute inset-0 overflow-hidden" />
      {tip && (
        <div className="absolute pointer-events-none z-10 px-3 py-2 rounded-lg text-[11px] text-center bg-black/85 text-white whitespace-nowrap" style={{ left: tip.x + 12, top: tip.y + 12 }}>
          <b>{tip.modelo}</b><br />{fmt(tip.pzs)} pzs · {tip.dias} d en bodega<br />OC {tip.oc}
        </div>
      )}
      <div className="absolute top-2 right-2 z-10 flex flex-col gap-1">
        {[['+', 1.25], ['−', 0.8]].map(([s, f]) => <button key={s} onClick={() => api.current?.(f)} className="w-7 h-7 rounded-lg bg-black/50 text-white font-black">{s}</button>)}
      </div>
      <div className={`absolute bottom-2 left-3 right-3 flex flex-wrap gap-x-3 gap-y-1 text-[10px] font-bold pointer-events-none ${isDark ? 'text-gray-300' : 'text-gray-600'}`}>
        <span className="flex items-center gap-1"><i className="w-4 h-1 rounded" style={{ background: ENTRA }} />Entrada a CEDIS</span>
        <span className="flex items-center gap-1"><i className="w-4 h-1 rounded" style={{ background: SALE }} />Salida a tienda</span>
        <span>|</span>
        {EDADES.map((e) => <span key={e.l} className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-sm" style={{ background: e.c }} />{e.l}</span>)}
        <span>· 1 tarima ≈ {fmt(porTarima)} pzs</span>
      </div>
    </div>
  );
}
