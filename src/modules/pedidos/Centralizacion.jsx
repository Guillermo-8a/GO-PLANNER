// Centralización SS27 — seguimiento OC → proveedor → CEDIS → tienda de los modelos del FCST de centralización.
// Datos: Apps Script (bq/centralizacion/Code.gs) que corre BigQuery con el usuario de Mems y publica JSON
// { actualizado, fcst: [[...]], flujo: [[head], ...rows] }. Solo lectura: nadie sube CSV.
import { useEffect, useMemo, useState } from 'react';
import { RefreshCw, Lock, Unlock, Upload, Search, Download, ChevronDown, Factory, Warehouse, Truck, Store, ClipboardList, Target, AlertTriangle } from 'lucide-react';

import { kvLoadAll, kvSet } from '../../TeamTrackerPage';
import FCST_BASE from './fcst_ss27.json';

// Se guarda en el mismo almacén del Team Tracker (Apps Script) bajo esta llave; se edita con el PIN del Team Tracker.
const KEY = 'centralizacion';
const csvRows = (txt) => {
  const out = []; let row = [], cur = '', q = false;
  for (let i = 0; i < txt.length; i++) {
    const ch = txt[i];
    if (q) { if (ch === '"' && txt[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
    else if (ch === '"') q = true; else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && txt[i + 1] === '\n') i++; row.push(cur); out.push(row); row = []; cur = ''; }
    else cur += ch;
  }
  if (cur || row.length) { row.push(cur); out.push(row); }
  return out.filter((r) => r.some((c) => c.trim()));
};
// El CSV del query repite los datos de la OC en cada tienda: se guardan solo una vez y como CSV para que pese ~1/4.
const KEEP = ['OC', 'TIPO', 'SECCION', 'GOA', 'PROVEEDOR', 'MODELO', 'FCH_OC', 'COMPROMISO', 'FIN_VIGENCIA', 'PZS_PEDIDAS', 'PZS_REC_CEDIS', 'DT_CEDIS', 'DT_CEDIS_ULT', 'CENTRO_OC', 'DESTINO_OC', 'OC_CERRADA', 'TIENDA', 'PZS_ASIG', 'PZS_SALIDA', 'DT_SALIDA', 'PZS_TIENDA', 'DT_TIENDA', 'TR_CERRADO'];
const compacta = ([h, ...rs]) => {
  const ix = KEEP.map((k) => h.indexOf(k)), visto = new Set();
  const cel = (v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return [KEEP, ...rs.map((r) => {
    const k = `${r[ix[0]]}|${r[ix[5]]}`, rep = visto.has(k); visto.add(k);
    return KEEP.map((c, j) => { const v = r[ix[j]] ?? ''; if (rep && j < KEEP.indexOf('TIENDA') && c !== 'OC' && c !== 'MODELO') return ''; return c === 'DT_SALIDA' || c === 'DT_TIENDA' ? v.slice(0, 10) : v; });
  })].map((r) => r.map(cel).join(',')).join('\n');
};

const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const MES_RX = /^(ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic)/i;
const ANIO = 2027;
const XD = 3; // días tolerados en CEDIS antes de considerarlo atorado
const OWN = {
  plan: { l: 'Planeación', c: '#A78BFA' },
  prov: { l: 'Proveedor', c: '#E0BB3E' },
  cedis: { l: 'CEDIS', c: '#38BDF8' },
  o9: { l: 'O9', c: '#F472B6' },
};

const K = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, ''); // SAP guarda el modelo sin guiones
const N = (x) => { const v = +String(x ?? '').replace(/,/g, ''); return Number.isFinite(v) ? v : 0; };
// FCST viene con miles mezclados: "5.622" = 5622, "3,262" = 3262, "4.6284" = 4628.4
const NF = (x) => {
  let s = String(x ?? '').trim().replace(/,/g, ''); if (!s) return 0;
  const m = s.match(/^(\d+)\.(\d{3,})$/); if (m) s = `${m[1]}${m[2].slice(0, 3)}.${m[2].slice(3) || 0}`;
  const v = +s; return Number.isFinite(v) ? v : 0;
};
const D = (s) => { if (!s) return null; s = String(s); return new Date(s.length === 10 ? `${s}T00:00` : s.replace(' ', 'T')); };
const dd = (a, b) => (a && b ? Math.round((b - a) / 864e5) : null);
const med = (a) => { const v = a.filter((x) => x != null).sort((x, y) => x - y); return v.length ? v[Math.floor(v.length / 2)] : null; };
const fmt = (n) => Math.round(n || 0).toLocaleString('es-MX');
const fd = (s) => { const d = D(s); return d ? `${d.getDate()} ${MESES[d.getMonth()]}` : '—'; };
const HOY = new Date();

function parseFcst(rows) {
  const hi = rows.findIndex((r) => r.some((c) => /modelo proveedor/i.test(c)));
  if (hi < 0) return [];
  const h = rows[hi]; const iM = h.findIndex((c) => /modelo proveedor/i.test(c));
  const mi = h.map((c, i) => (MES_RX.test(c) ? i : -1)).filter((i) => i >= 0);
  const ent = mi.slice(0, mi.length / 2), sal = mi.slice(mi.length / 2);
  const mIdx = (i) => MESES.findIndex((m) => m.toLowerCase() === h[i].slice(0, 3).toLowerCase());
  return rows.slice(hi + 1).filter((r) => String(r[iM]).trim()).map((r) => ({
    sec: r[0], secD: r[1], goa: r[2], goaD: r[3], modelo: String(r[iM]).trim().toUpperCase(),
    tbd: r.some((c) => /tbd/i.test(c)),
    ent: Object.fromEntries(ent.map((i) => [mIdx(i), NF(r[i])])),
    sal: Object.fromEntries(sal.map((i) => [mIdx(i), NF(r[i])])),
  }));
}

function analiza(fcst, flujo) {
  const [h, ...rs] = flujo.length ? flujo : [[]];
  const rows = rs.map((r) => Object.fromEntries(h.map((k, i) => [k, r[i]])));
  const byM = {};
  fcst.forEach((f) => { byM[K(f.modelo)] = { ...f, ocs: {} }; });
  rows.forEach((r) => {
    const m = byM[K(r.MODELO)] || (byM[K(r.MODELO)] = { modelo: r.MODELO, secD: r.SECCION, goaD: r.GOA, ent: {}, sal: {}, ocs: {}, fueraFcst: true });
    const o = m.ocs[r.OC] || (m.ocs[r.OC] = { ...r, tiendas: [] });
    if (r.TIENDA) o.tiendas.push(r);
  });
  const hallazgos = [], atorados = [];
  const mes = { ent: Array(12).fill(0), ped: Array(12).fill(0), rec: Array(12).fill(0), sal: Array(12).fill(0), salR: Array(12).fill(0) };
  const modelos = Object.values(byM).map((m) => {
    const ocs = Object.values(m.ocs), vivas = ocs.filter((o) => !(o.OC_CERRADA === 'true' && !N(o.PZS_REC_CEDIS)));
    const fEnt = Object.values(m.ent).reduce((a, b) => a + b, 0), fSal = Object.values(m.sal).reduce((a, b) => a + b, 0);
    Object.entries(m.ent).forEach(([k, v]) => { mes.ent[k] += v; }); Object.entries(m.sal).forEach(([k, v]) => { mes.sal[k] += v; });
    let ped = 0, ped27 = 0, rec = 0, asig = 0, sal = 0, tie = 0; const lt = [], enC = [], tra = [], olas = new Set(); let cumple = 0, conRec = 0;
    const prov = m.proveedor || ocs[0]?.PROVEEDOR || '';
    const add = (own, txt, sev = 1, oc = '') => hallazgos.push({ modelo: m.modelo, sec: m.secD, own, txt, sev, oc });
    // Limpieza de importación: OC cerrada sin recibir = cancelada (basura); misma cantidad y compromiso que otra OC abierta = posible duplicado.
    const dupDe = {}, vistoDup = {};
    ocs.filter((o) => o.OC_CERRADA !== 'true' && !N(o.PZS_REC_CEDIS)).sort((a, b) => a.OC.localeCompare(b.OC)).forEach((o) => {
      const k = `${N(o.PZS_PEDIDAS)}|${o.COMPROMISO}`; if (vistoDup[k]) dupDe[o.OC] = vistoDup[k]; else vistoDup[k] = o.OC;
    });
    ocs.forEach((o) => {
      const p = N(o.PZS_PEDIDAS), r = N(o.PZS_REC_CEDIS);
      if (o.OC_CERRADA === 'true' && !r) {
        const abiertos = o.tiendas.filter((t) => t.TR_CERRADO !== 'true' && !N(t.PZS_SALIDA)).length;
        if (abiertos) add('plan', `OC ${o.OC} cerrada sin recibir (${fmt(p)} pzs) con ${abiertos} traslados abiertos a tienda: limpiar`, 2, o.OC);
        return;
      }
      if (dupDe[o.OC]) add('plan', `OC ${o.OC} posible duplicado de ${dupDe[o.OC]} (mismas ${fmt(p)} pzs y compromiso ${fd(o.COMPROMISO)})`, 2, o.OC);
      ped += p; rec += r;
      const comp = D(o.FIN_VIGENCIA || o.COMPROMISO), dC = D(o.DT_CEDIS), dCu = D(o.DT_CEDIS_ULT) || dC;
      const cm = D(o.COMPROMISO); if (cm && cm.getFullYear() === ANIO) { mes.ped[cm.getMonth()] += p; if (!dupDe[o.OC]) ped27 += p; }
      if (dC && dC.getFullYear() === ANIO) mes.rec[dC.getMonth()] += r;
      if (dC) { conRec++; lt.push(dd(D(o.FCH_OC), dC)); if (comp && dC <= new Date(+comp + 864e5)) cumple++; }
      let oa = 0, os = 0;
      o.tiendas.forEach((t) => {
        const a = N(t.PZS_ASIG), s = N(t.PZS_SALIDA), l = N(t.PZS_TIENDA); oa += a; os += s; tie += l;
        const dS = D(t.DT_SALIDA), dT = D(t.DT_TIENDA);
        if (dS) { olas.add(t.DT_SALIDA.slice(0, 10)); enC.push(dd(dC, dS)); if (dS.getFullYear() === ANIO) mes.salR[dS.getMonth()] += s; }
        if (dS && dT) tra.push(dd(dS, dT));
        if (s > 0 && l < s && dS && dd(dS, HOY) > 7) atorados.push({ modelo: m.modelo, oc: o.OC, etapa: 'En tránsito a tienda', pzs: s - l, dias: dd(dS, HOY), own: 'cedis', donde: `→ ${t.TIENDA}` });
      });
      asig += oa; sal += os;
      // Proveedor
      if (r === 0 && comp && comp < HOY) { atorados.push({ modelo: m.modelo, oc: o.OC, etapa: 'Proveedor no ha entregado', pzs: p, dias: dd(comp, HOY), own: 'prov', donde: prov }); add('prov', `OC ${o.OC} vencida ${dd(comp, HOY)} d sin entregar`, 3, o.OC); }
      else if (r > 0 && r < p && comp && comp < HOY) add('prov', `OC ${o.OC} entregó ${fmt(r)} de ${fmt(p)} pzs (${Math.round((r / p) * 100)}%)`, 2, o.OC);
      if (o.DESTINO_OC === 'TIENDA') add('plan', `OC ${o.OC} va directo a tienda ${o.CENTRO_OC}, no pasa por CEDIS`, 2, o.OC);
      if (cm && cm.getFullYear() === ANIO && fEnt && !m.ent[cm.getMonth()]) add('plan', `OC ${o.OC} llega en ${MESES[cm.getMonth()]}; el FCST espera entradas en ${Object.keys(m.ent).filter((k) => m.ent[k]).map((k) => MESES[k]).join(', ')}`, 1, o.OC);
      // CEDIS
      if (r > oa && dCu && dd(dCu, HOY) > XD) { atorados.push({ modelo: m.modelo, oc: o.OC, etapa: 'En CEDIS sin asignar', pzs: r - oa, dias: dd(dCu, HOY), own: 'o9', donde: `CEDIS ${o.CENTRO_OC}` }); add('o9', `OC ${o.OC}: ${fmt(r - oa)} pzs recibidas sin traslado hace ${dd(dCu, HOY)} d (¿O9 no generó asignación?)`, 2, o.OC); }
      const pend = Math.min(oa, r) - os;
      if (pend > 0 && dC && dd(dC, HOY) > XD) { atorados.push({ modelo: m.modelo, oc: o.OC, etapa: 'En CEDIS con traslado', pzs: pend, dias: dd(dC, HOY), own: 'cedis', donde: `CEDIS ${o.CENTRO_OC}` }); add('cedis', `OC ${o.OC}: ${fmt(pend)} pzs con traslado sin salir (${dd(dC, HOY)} d en CEDIS)`, 2, o.OC); }
    });
    if (m.tbd) add('plan', 'FCST con valores TBD', 1);
    if (!vivas.length && fEnt) {
      const k = Math.min(...Object.keys(m.ent).filter((x) => m.ent[x]).map(Number));
      const falta = dd(HOY, new Date(ANIO, k, 1));
      add('plan', `Sin OC ${ocs.length ? 'viva (solo canceladas)' : 'en SAP'} · FCST espera ${fmt(fEnt)} pzs desde ${MESES[k]} (${falta} d)`, falta < 60 ? 3 : 1);
    }
    // Solo las OC con compromiso en el año del FCST cuentan contra él; las anteriores son historia (lead time, frecuencia).
    if (vivas.length && fEnt && !ped27) add('plan', `Sin OC para ${ANIO} · solo OCs anteriores; FCST espera ${fmt(fEnt)} pzs`, 2);
    if (ped27 && fEnt && Math.abs(ped27 - fEnt) / fEnt > 0.15) add('plan', `Pedido ${ANIO} ${fmt(ped27)} vs FCST ${fmt(fEnt)} (${ped27 > fEnt ? '+' : ''}${Math.round(((ped27 - fEnt) / fEnt) * 100)}%)`, 1);
    if (m.fueraFcst) add('plan', 'Modelo con OC pero fuera del FCST de centralización', 1);
    const ol = [...olas].sort(); const gaps = ol.slice(1).map((x, i) => dd(D(ol[i]), D(x)));
    return {
      ...m, prov, nOc: vivas.length, ocs, fEnt, fSal, ped, rec, asig, sal, tie,
      lt: med(lt), enC: med(enC), tra: med(tra), cumple: conRec ? cumple / conRec : null,
      olas: ol, freq: gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : null,
    };
  });
  atorados.sort((a, b) => b.dias - a.dias);
  hallazgos.sort((a, b) => b.sev - a.sev);
  const T = modelos.reduce((a, m) => { ['fEnt', 'ped', 'rec', 'asig', 'sal', 'tie'].forEach((k) => { a[k] = (a[k] || 0) + m[k]; }); return a; }, {});
  return {
    modelos, hallazgos, atorados, mes, T,
    lt: med(modelos.map((m) => m.lt)), enC: med(modelos.map((m) => m.enC)), tra: med(modelos.map((m) => m.tra)),
    conOc: modelos.filter((m) => m.nOc).length,
  };
}

export default function Centralizacion({ t, isDark }) {
  const [raw, setRaw] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [fSec, setFSec] = useState('');
  const [q, setQ] = useState('');
  const [own, setOwn] = useState('');
  const [open, setOpen] = useState('');

  const [pin, setPin] = useState(null);
  const [admin, setAdmin] = useState(false);
  const cargar = async () => {
    setBusy(true); setErr('');
    try {
      const all = await kvLoadAll(); setPin(all['admin-pin'] != null && all['admin-pin'] !== '' ? String(all['admin-pin']) : null); // el Sheet guarda el PIN como número
      let d = null; try { d = all[KEY] ? JSON.parse(all[KEY]) : null; } catch { d = null; }
      setRaw({ actualizado: null, ...d, flujo: typeof d?.flujo === 'string' ? csvRows(d.flujo) : d?.flujo || [], fcst: d?.fcst?.length ? d.fcst : FCST_BASE });
    } catch (e) { setErr(`No se pudieron leer los datos: ${e.message}`); setRaw((r) => r || { actualizado: null, fcst: FCST_BASE, flujo: [] }); }
    setBusy(false);
  };
  const candado = () => {
    if (admin) return setAdmin(false);
    const v = window.prompt('PIN de edición (el mismo del Team Tracker):');
    if (v == null) return;
    if (pin && v.trim() === pin) setAdmin(true); else setErr(pin ? 'PIN incorrecto.' : 'Primero crea el PIN en Team Tracker.');
  };
  // Sube el CSV del query (q_centralizacion.sql) y/o el CSV del FCST; se publica para todos.
  const subir = async (files) => {
    setBusy(true); setErr('');
    try {
      const next = { ...raw }; let flujoCsv = null;
      for (const f of files) {
        const rows = csvRows((await f.text()).replace(/^\ufeff/, ''));
        if (rows.some((r) => r.some((c) => /modelo proveedor/i.test(c)))) next.fcst = rows;
        else if (rows[0]?.includes('OC') && rows[0]?.includes('MODELO')) { flujoCsv = compacta(rows); next.flujo = csvRows(flujoCsv); }
        else throw new Error(`${f.name}: no parece ni el FCST ni el resultado de q_centralizacion.sql`);
      }
      next.actualizado = new Date().toISOString();
      await kvSet(KEY, JSON.stringify({ ...next, flujo: flujoCsv ?? compacta(next.flujo.length ? next.flujo : [KEEP]) }));
      setRaw(next);
    } catch (e) { setErr(`No se pudo publicar: ${e.message}`); }
    setBusy(false);
  };
  useEffect(() => { cargar(); }, []);

  const A = useMemo(() => (raw ? analiza(parseFcst(raw.fcst || []), raw.flujo || []) : null), [raw]);
  const secs = useMemo(() => (A ? [...new Set(A.modelos.map((m) => m.secD).filter(Boolean))].sort() : []), [A]);
  const ok = (m) => (!fSec || m.secD === fSec) && (!q || `${m.modelo} ${m.prov} ${m.goaD}`.toLowerCase().includes(q.toLowerCase()));
  const mods = A ? A.modelos.filter(ok).sort((a, b) => b.fEnt - a.fEnt) : [];
  const vis = new Set(mods.map((m) => m.modelo));
  const hall = A ? A.hallazgos.filter((h) => vis.has(h.modelo)) : [];
  const ator = A ? A.atorados.filter((h) => vis.has(h.modelo)) : [];

  const card = `rounded-2xl border ${t.card}`;
  const muted = t.textMuted;

  if (!A) return <div className={`${card} p-10 text-center text-sm font-bold animate-pulse ${muted}`}>{err || 'Cargando centralización…'}</div>;

  const T = mods.reduce((a, m) => { ['fEnt', 'ped', 'rec', 'asig', 'sal', 'tie'].forEach((k) => { a[k] = (a[k] || 0) + m[k]; }); return a; }, {});
  const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '—');
  const etapas = [
    { k: 'fEnt', l: 'FCST entradas', I: Target, c: '#A78BFA' },
    { k: 'ped', l: 'Pedido (OC)', I: ClipboardList, c: '#C4B5FD' },
    { k: 'rec', l: 'Recibido CEDIS', I: Warehouse, c: '#E0BB3E' },
    { k: 'asig', l: 'Asignado', I: Factory, c: '#F472B6' },
    { k: 'sal', l: 'Salido', I: Truck, c: '#38BDF8' },
    { k: 'tie', l: 'En tienda', I: Store, c: '#34D399' },
  ];
  const maxE = Math.max(1, ...etapas.map((e) => T[e.k] || 0));
  const gapTxt = { rec: A.lt != null ? `${A.lt} d OC→CEDIS` : '', sal: A.enC != null ? `${A.enC} d en CEDIS` : '', tie: A.tra != null ? `${A.tra} d tránsito` : '' };
  const meses = [...new Set(Object.keys(A.mes.ent).filter((k) => A.mes.ent[k] || A.mes.sal[k] || A.mes.ped[k]).map(Number))];
  const mesesV = meses.length ? Array.from({ length: Math.max(...meses) - Math.min(...meses) + 1 }, (_, i) => Math.min(...meses) + i) : [];
  const maxM = Math.max(1, ...mesesV.flatMap((k) => [A.mes.ent[k], A.mes.ped[k], A.mes.rec[k], A.mes.sal[k], A.mes.salR[k]]));
  const cOwn = Object.fromEntries(Object.keys(OWN).map((k) => [k, hall.filter((h) => h.own === k).length]));
  const hallV = own ? hall.filter((h) => h.own === own) : hall;

  const exportar = () => {
    const L = [['Modelo', 'Sección', 'Responsable', 'Severidad', 'OC', 'Hallazgo'], ...hallV.map((h) => [h.modelo, h.sec, OWN[h.own].l, h.sev, h.oc, h.txt])];
    const b = new Blob(['﻿' + L.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n')], { type: 'text/csv' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'centralizacion_hallazgos.csv'; a.click();
  };
  const Chip = ({ k }) => <span className="px-2 py-0.5 rounded-full text-[10px] font-black whitespace-nowrap" style={{ background: OWN[k].c + '22', color: OWN[k].c }}>{OWN[k].l}</span>;
  const Bar = ({ v, c, w = 10 }) => <div title={fmt(v)} className="rounded-t" style={{ width: w, height: `${Math.max(v ? 3 : 0, (v / maxM) * 110)}px`, background: c }} />;

  return (
    <div className="space-y-4">
      {/* Encabezado */}
      <div className={`${card} p-5 relative overflow-hidden`}>
        <div className="absolute -right-16 -top-16 w-64 h-64 rounded-full blur-3xl opacity-30" style={{ background: 'radial-gradient(#8A73AD,#E0BB3E00)' }} />
        <div className="flex flex-wrap items-end justify-between gap-3 relative">
          <div>
            <div className={`text-[10px] font-black tracking-[0.2em] uppercase ${t.accent2}`}>Proyecto 2027</div>
            <h2 className={`text-2xl font-black tracking-tight ${t.text}`}>Centralización SS27</h2>
            <p className={`text-xs mt-1 ${muted}`}>{A.modelos.length} modelos · {A.conOc} con OC en SAP · actualizado {raw.actualizado ? new Date(raw.actualizado).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' }) : '—'}</p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <div className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border ${t.input}`}><Search size={13} className={muted} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Modelo, proveedor…" className="bg-transparent outline-none text-xs w-36" /></div>
            <select value={fSec} onChange={(e) => setFSec(e.target.value)} className={`px-3 py-1.5 rounded-lg border text-xs font-bold ${t.input}`}><option value="">Todas las secciones</option>{secs.map((s) => <option key={s}>{s}</option>)}</select>
            <button onClick={cargar} className={`p-2 rounded-lg ${t.btnGhost}`} title="Volver a leer"><RefreshCw size={14} className={busy ? 'animate-spin' : ''} /></button>
            {admin && <label className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-black cursor-pointer ${t.btn}`} title="CSV de q_centralizacion.sql y/o CSV del FCST"><Upload size={13} /> Publicar CSV<input type="file" accept=".csv" multiple hidden onChange={(e) => { subir([...e.target.files]); e.target.value = ''; }} /></label>}
            <button onClick={candado} className={`p-2 rounded-lg ${t.btnGhost}`} title={admin ? 'Salir de edición' : 'Editar (PIN)'}>{admin ? <Unlock size={14} className="text-amber-400" /> : <Lock size={14} />}</button>
          </div>
        </div>
        {err && <div className="mt-3 text-xs text-rose-400">{err}</div>}
        {!raw.flujo?.length && <div className="mt-3 px-3 py-2 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-400 text-xs">Aún no hay flujo de SAP publicado: se muestra solo el FCST. Para publicarlo: corre <b>q_centralizacion.sql</b> en BigQuery, descarga el CSV y súbelo con el candado 🔒 → Publicar CSV.</div>}
      </div>

      {/* Flujo */}
      <div className={`${card} p-5`}>
        <div className={`text-sm font-black mb-4 ${t.text}`}>Del FCST a la tienda</div>
        <div className="grid grid-cols-3 md:grid-cols-6 gap-3 items-end">
          {etapas.map((e, i) => (
            <div key={e.k} className="flex flex-col items-center text-center">
              {gapTxt[e.k] ? <div className="text-[10px] font-bold mb-1" style={{ color: e.c }}>{gapTxt[e.k]}</div> : <div className="h-[15px] mb-1" />}
              <div className="w-full h-28 flex items-end justify-center"><div className="w-3/4 rounded-xl transition-all duration-700" style={{ height: `${Math.max(4, ((T[e.k] || 0) / maxE) * 100)}%`, background: `linear-gradient(180deg, ${e.c}, ${e.c}33)`, boxShadow: `0 0 24px -6px ${e.c}` }} /></div>
              <e.I size={15} className="mt-2" style={{ color: e.c }} />
              <div className={`text-lg font-black ${t.text}`}>{fmt(T[e.k])}</div>
              <div className={`text-[10px] font-bold uppercase ${muted}`}>{e.l}</div>
              <div className={`text-[10px] ${muted}`}>{i ? `${pct(T[e.k], T[etapas[i - 1].k])} de la etapa previa` : 'pzs'}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="grid lg:grid-cols-5 gap-4">
        {/* Plan vs real */}
        <div className={`${card} p-5 lg:col-span-3 min-w-0`}>
          <div className={`text-sm font-black ${t.text}`}>Plan vs real por mes · {ANIO}</div>
          <div className="flex flex-wrap gap-3 mt-1 mb-4 text-[10px] font-bold">
            {[['FCST entrada', '#A78BFA'], ['Pedido (compromiso)', '#C4B5FD55'], ['Recibido CEDIS', '#E0BB3E'], ['FCST salida', '#38BDF855'], ['Salido real', '#38BDF8']].map(([l, c]) => <span key={l} className={`flex items-center gap-1 ${muted}`}><i className="w-2.5 h-2.5 rounded-sm inline-block" style={{ background: c }} />{l}</span>)}
          </div>
          {mesesV.length ? (
            <div className="flex items-end justify-around gap-2 h-36 overflow-x-auto">
              {mesesV.map((k) => (
                <div key={k} className="flex flex-col items-center gap-1">
                  <div className="flex items-end gap-0.5">
                    <Bar v={A.mes.ent[k]} c="#A78BFA" /><Bar v={A.mes.ped[k]} c="#C4B5FD55" /><Bar v={A.mes.rec[k]} c="#E0BB3E" />
                    <span className="w-1.5" /><Bar v={A.mes.sal[k]} c="#38BDF855" /><Bar v={A.mes.salR[k]} c="#38BDF8" />
                  </div>
                  <div className={`text-[10px] font-bold ${muted}`}>{MESES[k]}</div>
                </div>
              ))}
            </div>
          ) : <div className={`text-xs ${muted}`}>Sin meses con FCST.</div>}
        </div>

        {/* Dónde se atora */}
        <div className={`${card} p-5 lg:col-span-2 min-w-0`}>
          <div className={`text-sm font-black flex items-center gap-2 ${t.text}`}><AlertTriangle size={15} className="text-amber-500" /> Dónde se atora <span className={`text-xs ${muted}`}>· {ator.length}</span></div>
          <div className="mt-3 space-y-2 max-h-64 overflow-auto pr-1">
            {!ator.length && <div className={`text-xs ${muted}`}>Nada atorado. 🙌</div>}
            {ator.slice(0, 40).map((a, i) => (
              <div key={i} className={`flex items-center gap-3 p-2 rounded-xl border ${t.cardInner}`}>
                <div className="text-center w-12 shrink-0"><div className="text-lg font-black leading-none" style={{ color: a.dias > 14 ? '#F87171' : OWN[a.own].c }}>{a.dias}</div><div className={`text-[9px] ${muted}`}>días</div></div>
                <div className="min-w-0 flex-1"><div className={`text-xs font-black truncate ${t.text}`}>{a.modelo} · {fmt(a.pzs)} pzs</div><div className={`text-[10px] truncate ${muted}`}>{a.etapa} · {a.donde} · OC {a.oc}</div></div>
                <Chip k={a.own} />
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Validador */}
      <div className={`${card} p-5`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className={`text-sm font-black ${t.text}`}>Validador · ¿de quién es el error?</div>
          <div className="flex items-center gap-1.5 flex-wrap">
            <button onClick={() => setOwn('')} className={`px-2.5 py-1 rounded-lg text-[11px] font-black ${!own ? t.toggleActive : muted}`}>Todos · {hall.length}</button>
            {Object.entries(OWN).map(([k, o]) => <button key={k} onClick={() => setOwn(own === k ? '' : k)} className="px-2.5 py-1 rounded-lg text-[11px] font-black" style={{ background: own === k ? o.c + '33' : 'transparent', color: o.c }}>{o.l} · {cOwn[k]}</button>)}
            <button onClick={exportar} className={`p-1.5 rounded-lg ${t.btnGhost}`} title="Exportar CSV"><Download size={13} /></button>
          </div>
        </div>
        <div className={`mt-3 p-3 rounded-xl border border-dashed flex items-start gap-2 text-[11px] ${t.cardInner}`} style={{ borderColor: OWN.o9.c + '66' }}>
          <Lock size={14} style={{ color: OWN.o9.c }} className="shrink-0 mt-0.5" />
          <span className={muted}><b style={{ color: OWN.o9.c }}>Parámetros O9 pendientes de acceso.</b> Con lectura a ITEM_MASTER, ITEM_LOC_PARAMS e ITEM_BOD_NETWORK se compara automáticamente lead time, frecuencia de surtido, min/max (WOS) y MOQ/múltiplo de O9 contra lo real de abajo.</span>
        </div>
        <div className="mt-3 max-h-72 overflow-auto divide-y divide-white/5">
          {hallV.map((h, i) => (
            <div key={i} className="flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-1 py-2 text-xs">
              <span className="w-2 h-2 rounded-full shrink-0" style={{ background: h.sev >= 3 ? '#F87171' : h.sev === 2 ? '#E0BB3E' : '#6B7280' }} />
              <span className={`font-black sm:w-40 shrink-0 truncate ${t.text}`}>{h.modelo}</span>
              <span className={`order-last sm:order-none basis-full sm:basis-auto flex-1 min-w-0 ${muted}`}>{h.txt}</span>
              <Chip k={h.own} />
            </div>
          ))}
          {!hallV.length && <div className={`text-xs py-3 ${muted}`}>Sin hallazgos.</div>}
        </div>
      </div>

      {/* Modelos */}
      <div className={`${card} overflow-hidden`}>
        <div className={`px-5 py-3 text-sm font-black ${t.text}`}>Modelos · {mods.length}</div>
        <div className="overflow-auto max-h-[60vh]">
          <table className="w-full text-xs">
            <thead className="sticky top-0 z-10"><tr className={`${t.tableHead} border-y text-[10px] uppercase`} style={{ background: isDark ? '#221d2a' : '#f9fafb' }}>
              {['', 'Modelo', 'Sección / GOA', 'Proveedor', 'FCST ent.', 'Pedido', 'CEDIS', 'Salido', 'Tienda', 'Lead time real', 'Días CEDIS', 'Frecuencia salida', 'Cumple fecha', 'O9'].map((c) => <th key={c} className="px-3 py-2 text-left font-black whitespace-nowrap">{c}</th>)}
            </tr></thead>
            <tbody>
              {mods.map((m) => (
                <Fila key={m.modelo} m={m} t={t} open={open === m.modelo} onClick={() => setOpen(open === m.modelo ? '' : m.modelo)} />
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function Fila({ m, t, open, onClick }) {
  const muted = t.textMuted;
  const p = (a, b) => (b ? Math.min(100, (a / b) * 100) : 0);
  const ocs = Object.values(m.ocs);
  return (
    <>
      <tr onClick={onClick} className={`border-b cursor-pointer ${t.border} ${t.tableRow}`}>
        <td className="pl-3"><ChevronDown size={13} className={`transition-transform ${open ? '' : '-rotate-90'} ${muted}`} /></td>
        <td className={`px-3 py-2 font-black whitespace-nowrap ${t.text}`}>{m.modelo}</td>
        <td className={`px-3 py-2 whitespace-nowrap ${muted}`}>{m.secD} · {m.goaD}</td>
        <td className={`px-3 py-2 whitespace-nowrap ${muted}`}>{m.prov || '—'}</td>
        <td className={`px-3 py-2 font-bold ${t.text}`}>{fmt(m.fEnt)}</td>
        <td className={`px-3 py-2 whitespace-nowrap ${t.text}`}>{m.nOc ? fmt(m.ped) : <span className="text-rose-400 font-black">Sin OC</span>}</td>
        {[['rec', '#E0BB3E'], ['sal', '#38BDF8'], ['tie', '#34D399']].map(([k, c]) => (
          <td key={k} className="px-3 py-2"><div className={t.text}>{fmt(m[k])}</div><div className="h-1 w-14 rounded bg-white/10 mt-0.5"><div className="h-1 rounded" style={{ width: `${p(m[k], m.ped)}%`, background: c }} /></div></td>
        ))}
        <td className={`px-3 py-2 ${t.text}`}>{m.lt != null ? `${m.lt} d` : '—'}</td>
        <td className={`px-3 py-2 ${m.enC > XD ? 'text-amber-400 font-black' : t.text}`}>{m.enC != null ? `${m.enC} d` : '—'}</td>
        <td className={`px-3 py-2 whitespace-nowrap ${t.text}`}>{m.freq != null ? `cada ${m.freq.toFixed(1)} d · ${m.olas.length} olas` : m.olas.length ? '1 ola' : '—'}</td>
        <td className={`px-3 py-2 ${m.cumple == null ? muted : m.cumple >= 0.9 ? 'text-emerald-400' : 'text-amber-400'} font-black`}>{m.cumple == null ? '—' : `${Math.round(m.cumple * 100)}%`}</td>
        <td className="px-3 py-2"><Lock size={12} style={{ color: OWN.o9.c }} /></td>
      </tr>
      {open && (
        <tr className={`border-b ${t.border}`}><td colSpan={14} className="px-5 py-4">
          {!ocs.length ? <div className={`text-xs ${muted}`}>Sin OC en SAP para este modelo. FCST entradas: {Object.entries(m.ent).filter(([, v]) => v).map(([k, v]) => `${MESES[k]} ${fmt(v)}`).join(' · ') || '—'}</div> : (
            <div className="space-y-3">
              {ocs.map((o) => {
                const s = o.tiendas.filter((x) => x.DT_SALIDA).map((x) => x.DT_SALIDA).sort();
                const hitos = [['OC', o.FCH_OC, '#A78BFA'], ['Compromiso', o.FIN_VIGENCIA || o.COMPROMISO, '#9CA3AF'], ['CEDIS', o.DT_CEDIS, '#E0BB3E'], ['1ª salida', s[0], '#38BDF8'], ['Últ. salida', s[s.length - 1], '#38BDF8'], ['Tienda', o.tiendas.map((x) => x.DT_TIENDA).filter(Boolean).sort()[0], '#34D399']];
                const ds = hitos.map((h) => D(h[1])).filter(Boolean); const a = Math.min(...ds, +HOY), b = Math.max(...ds, +HOY); const X = (d) => `${((D(d) - a) / Math.max(1, b - a)) * 100}%`;
                return (
                  <div key={o.OC} className={`p-3 rounded-xl border ${t.cardInner}`}>
                    <div className="flex flex-wrap justify-between gap-2 text-xs">
                      <span className={`font-black ${t.text}`}>OC {o.OC}{o.OC_CERRADA === 'true' && !N(o.PZS_REC_CEDIS) ? <span className="ml-1 text-rose-400">· CERRADA SIN RECIBIR</span> : null} <span className={`font-normal ${muted}`}>· {o.TIPO} · {o.DESTINO_OC === 'TIENDA' ? `directo a tienda ${o.CENTRO_OC}` : `CEDIS ${o.CENTRO_OC}`} · {fmt(N(o.PZS_REC_CEDIS))}/{fmt(N(o.PZS_PEDIDAS))} pzs · {o.tiendas.length} tiendas</span></span>
                      <span className={muted}>{s.length ? `${new Set(s.map((x) => x.slice(0, 10))).size} días con salida` : 'sin salidas'}</span>
                    </div>
                    <div className="relative h-16 mt-2 mx-8">
                      <div className="absolute top-8 left-0 right-0 h-px bg-white/15" />
                      <div className="absolute top-6 w-px h-5 bg-rose-400/70" style={{ left: X(HOY.toISOString()) }} title="Hoy" />
                      {s.map((d, i) => <div key={i} className="absolute top-[29px] w-1.5 h-1.5 rounded-full -translate-x-1/2 opacity-60" style={{ left: X(d), background: '#38BDF8' }} />)}
                      {hitos.filter((h) => h[1]).sort((x, y) => D(x[1]) - D(y[1])).map(([l, d, c], i) => (
                        <div key={l} className={`absolute -translate-x-1/2 flex items-center ${i % 2 ? 'flex-col-reverse bottom-[26px]' : 'flex-col top-[26px]'}`} style={{ left: X(d) }}>
                          <div className="w-3 h-3 rounded-full ring-2 ring-black/30" style={{ background: c }} />
                          <div className={`text-[9px] whitespace-nowrap ${muted}`}>{l} · {fd(d)}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </td></tr>
      )}
    </>
  );
}
