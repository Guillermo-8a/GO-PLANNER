// Centralización SS27 — seguimiento OC → proveedor → CEDIS → tienda de los modelos del FCST de centralización.
// Datos: Apps Script (bq/centralizacion/Code.gs) que corre BigQuery con el usuario de Mems y publica JSON
// { actualizado, fcst: [[...]], flujo: [[head], ...rows] }. Solo lectura: nadie sube CSV.
import { useEffect, useMemo, useState } from 'react';
import { RefreshCw, Lock, Unlock, Upload, Search, Download, ChevronDown } from 'lucide-react';

import { kvLoadAll, kvSet } from '../../TeamTrackerPage';
import ZONAS from './zonas.json';
import FCST_BASE from './fcst_ss27.json';
import MS from '../../components/MultiSelect';
import Bodega3D, { EDADES, edad } from './Bodega3D';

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
const KEEP = ['OC', 'TIPO', 'SECCION', 'GOA', 'PROVEEDOR', 'MODELO', 'FCH_OC', 'COMPROMISO', 'FIN_VIGENCIA', 'PZS_PEDIDAS', 'PZS_REC_CEDIS', 'DT_CEDIS', 'DT_CEDIS_ULT', 'CENTRO_OC', 'DESTINO_OC', 'OC_CERRADA', 'MARCA', 'PV_PEDIDO', 'TIENDA', 'ZONA', 'PZS_ASIG', 'PZS_SALIDA', 'DT_SALIDA', 'PZS_TIENDA', 'DT_TIENDA', 'TR_CERRADO'];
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
      const falta = N(o.PROV_PEND);
      if (falta && falta === p && comp && comp < HOY) { atorados.push({ modelo: m.modelo, oc: o.OC, etapa: 'Proveedor no ha entregado', pzs: p, dias: dd(comp, HOY), own: 'prov', donde: prov }); add('prov', `OC ${o.OC} vencida ${dd(comp, HOY)} d sin entregar`, 3, o.OC); }
      else if (falta && comp && comp < HOY) add('prov', `OC ${o.OC} le faltan ${fmt(falta)} de ${fmt(p)} pzs para 895S`, 2, o.OC);
      if (o.DESTINO_OC === 'TIENDA') add('plan', `OC ${o.OC} va directo a tienda ${o.CENTRO_OC}, no pasa por CEDIS`, 2, o.OC);
      if (cm && cm.getFullYear() === ANIO && fEnt && !m.ent[cm.getMonth()]) add('plan', `OC ${o.OC} llega en ${MESES[cm.getMonth()]}; el FCST espera entradas en ${Object.keys(m.ent).filter((k) => m.ent[k]).map((k) => MESES[k]).join(', ')}`, 1, o.OC);
      // CEDIS 880S que no ha mandado a la bodega
      const en880 = N(o.EN_880);
      if (en880 && comp && comp < HOY) { atorados.push({ modelo: m.modelo, oc: o.OC, etapa: 'En 880S sin salir a 895S', pzs: en880, dias: dd(comp, HOY), own: 'cedis', donde: 'CEDIS 880S' }); add('cedis', `OC ${o.OC}: ${fmt(en880)} pzs en 880S sin salir a 895S (${dd(comp, HOY)} d tras compromiso)`, 2, o.OC); }
    });
    if (m.tbd) add('plan', 'FCST con valores TBD', 1);
    if (!vivas.length && fEnt) {
      const k = Math.min(...Object.keys(m.ent).filter((x) => m.ent[x]).map(Number));
      const falta = dd(HOY, new Date(ANIO, k, 1));
      add('plan', `${ocs.length ? 'Sin OC viva (solo canceladas)' : 'Sin OC ni traslado hacia 895S'} · FCST espera ${fmt(fEnt)} pzs desde ${MESES[k]} (${falta} d)`, falta < 60 ? 3 : 1);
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

// Alcance del reporte: solo lo que va hacia la bodega 895S y lo que ella surte.
// Entrada = traslado a 895S (u OC directa). Salida = renglones SALIDA895, repartidos PEPS entre las entradas del modelo.
const BOD = '895S';
function vista895(rows) {
  const sal = {}, g = {};
  rows.forEach((r) => (r.TIPO === 'SALIDA895' ? (sal[K(r.MODELO)] ||= []) : (g[`${r.OC}|${r.MODELO}`] ||= [])).push(r));
  const lotes = [];
  Object.values(g).forEach((rs) => {
    const o = rs[0], w = rs.filter((r) => r.TIENDA === BOD), directa = o.CENTRO_OC === BOD;
    if (!directa && !w.length) return;
    const sum = (f) => w.reduce((a, r) => a + N(r[f]), 0);
    const rec = N(o.PZS_REC_CEDIS), ped = directa ? N(o.PZS_PEDIDAS) : sum('PZS_ASIG');
    const env = directa ? rec : sum('PZS_SALIDA'), lleg = directa ? rec : Math.max(0, sum('PZS_TIENDA'));
    const disp = Math.min(ped, Math.max(rec, env));
    const fecha = lleg ? (!directa && w.map((r) => r.DT_TIENDA).filter(Boolean).sort()[0]) || o.DT_CEDIS : '';
    lotes.push({ libre: lleg, filas: [], o: {
      ...o, PZS_PEDIDAS: ped, PZS_REC_CEDIS: lleg, DT_CEDIS: fecha, DT_CEDIS_ULT: fecha, CENTRO_OC: BOD, DESTINO_OC: 'CEDIS',
      OC_CERRADA: rec ? 'false' : o.OC_CERRADA, PV_PEDIDO: (N(o.PV_PEDIDO) * ped) / (N(o.PZS_PEDIDAS) || 1),
      PROV_PEND: ped - disp, EN_880: directa ? 0 : Math.max(0, disp - env), TRANSITO: Math.max(0, env - lleg),
      TIENDA: '', ZONA: '', PZS_ASIG: '', PZS_SALIDA: '', DT_SALIDA: '', PZS_TIENDA: '', DT_TIENDA: '', TR_CERRADO: '',
    } });
  });
  const porM = {};
  lotes.sort((a, b) => String(a.o.DT_CEDIS || '9').localeCompare(String(b.o.DT_CEDIS || '9'))).forEach((l) => (porM[K(l.o.MODELO)] ||= []).push(l));
  Object.entries(sal).forEach(([m, filas]) => {
    const ls = porM[m]; if (!ls) return;
    filas.sort((a, b) => String(a.DT_SALIDA || '9').localeCompare(String(b.DT_SALIDA || '9'))).forEach((r) => {
      let q = N(r.PZS_SALIDA), pend = Math.max(0, N(r.PZS_ASIG) - q), tie = N(r.PZS_TIENDA);
      const pon = (l, s, p) => { const t = Math.min(tie, s); tie -= t; l.filas.push({ ...l.o, TIENDA: r.TIENDA, ZONA: r.ZONA, PZS_ASIG: s + p, PZS_SALIDA: s, DT_SALIDA: s ? r.DT_SALIDA : '', PZS_TIENDA: t, DT_TIENDA: t ? r.DT_TIENDA : '', TR_CERRADO: r.TR_CERRADO }); };
      for (const l of ls) { const s = Math.min(q, l.libre); if (!s) continue; l.libre -= s; q -= s; pon(l, s, 0); }
      if (pend) pon(ls.find((l) => l.libre > 0) || ls[ls.length - 1], 0, pend);
    });
  });
  return lotes.flatMap((l) => (l.filas.length ? l.filas : [l.o]));
}

// Los datos de la OC vienen solo en su primer renglón: se copian a todos para poder filtrar.
const rellena = (flujo) => {
  const [h, ...rs] = flujo.length ? flujo : [[]]; const vistos = {};
  return rs.map((r) => {
    const o = Object.fromEntries(h.map((k, i) => [k, r[i] ?? ''])); const k = `${o.OC}|${o.MODELO}`;
    if (!vistos[k]) { vistos[k] = o; return o; }
    Object.keys(o).forEach((c) => { if (!o[c] && !['TIENDA', 'ZONA', 'DT_SALIDA', 'DT_TIENDA', 'TR_CERRADO'].includes(c)) o[c] = vistos[k][c]; });
    return o;
  });
};
const dia = (s) => D(String(s || '').slice(0, 10));
const lunes = (d) => { const x = new Date(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); x.setHours(0, 0, 0, 0); return x; };

// Lo parado = recibido en CEDIS − salido. Si llegó a tienda sin salida registrada, cuenta como salido.
function bodega(rows, zonas) {
  const g = {};
  rows.forEach((r) => (g[`${r.OC}|${r.MODELO}`] ||= []).push(r));
  const hoy = dia(HOY.toISOString());
  const sem = {}, lotes = [], vel = [];
  const S = (d) => { const k = +lunes(d); return (sem[k] ||= { k, ent: 0, sal: 0 }); };
  let parado = 0, valor = 0, pzsDias = 0, anticipado = 0;
  // Pendiente de recibir (OC viva sin recibo) = en producción o en camino
  const prod = { NACIONAL: { pzs: 0, ocs: 0, vencidas: 0 }, IMPORTACION: { pzs: 0, ocs: 0, vencidas: 0 }, recibido: 0, en880: 0, transito: 0 };
  const dest = {};
  Object.values(g).forEach((rs) => {
    const o = rs[0], rec = N(o.PZS_REC_CEDIS), dc = dia(o.DT_CEDIS);
    prod.recibido += rec; prod.en880 += N(o.EN_880); prod.transito += N(o.TRANSITO);
    const q = N(o.PROV_PEND);
    if (q) {
      const p = prod[o.TIPO === 'IMPORTACION' ? 'IMPORTACION' : 'NACIONAL'], c = dia(o.COMPROMISO);
      p.pzs += q; p.ocs += 1; if (c && c < hoy) p.vencidas += q;
    }
    if (!rec || !dc) return;
    let salTot = 0, salZ = 0, pendZ = 0;
    rs.forEach((t) => {
      const q = Math.max(N(t.PZS_SALIDA), N(t.PZS_TIENDA)); salTot += q;
      if (zonas.size && !zonas.has(t.ZONA)) return;
      const pend = Math.max(0, N(t.PZS_ASIG) - q); salZ += q; pendZ += pend;
      if (t.TIENDA) { const z = (dest[t.ZONA || 'Sin zona'] ||= { zona: t.ZONA || 'Sin zona', sal: 0, pend: 0 }); z.sal += q; z.pend += pend; }
      const ds = dia(t.DT_SALIDA || t.DT_TIENDA);
      if (q && ds) { vel.push([Math.max(0, dd(dc, ds)), q]); S(ds).sal += q; }
    });
    S(dc).ent += zonas.size ? Math.min(rec, salZ + pendZ) : rec;
    const stock = Math.max(0, rec - salTot), mio = zonas.size ? Math.min(stock, pendZ) : stock;
    if (!mio) return;
    const dias = Math.max(0, dd(dc, hoy)), comp = dia(o.COMPROMISO);
    parado += mio; pzsDias += mio * dias; valor += (mio * N(o.PV_PEDIDO)) / (N(o.PZS_PEDIDAS) || 1);
    if (comp && comp > hoy) anticipado += mio;
    lotes.push({ modelo: o.MODELO, oc: o.OC, pzs: mio, dias, comp: o.COMPROMISO });
  });
  vel.sort((a, b) => a[0] - b[0]);
  const salidas = vel.reduce((a, v) => a + v[1], 0);
  let ac = 0, mediana = null;
  for (const [d, q] of vel) { ac += q; if (ac >= salidas / 2) { mediana = d; break; } }
  let stock = 0;
  const ks = Object.keys(sem).map(Number).sort((a, b) => a - b), semanas = [];
  for (let d = new Date(ks[0] || +lunes(hoy)); d <= hoy; d.setDate(d.getDate() + 7)) {
    const w = sem[+d] || { k: +d, ent: 0, sal: 0 }; stock = Math.max(0, stock + w.ent - w.sal); semanas.push({ ...w, stock });
  }
  const ult4 = semanas.slice(-5, -1) // 4 semanas completas; la actual va a medias
    .reduce((a, w) => a + w.sal, 0) / 4;
  return {
    prod, destinos: Object.values(dest).sort((a, b) => b.sal + b.pend - a.sal - a.pend), lotes: lotes.sort((a, b) => b.dias - a.dias), parado, valor, anticipado, dias: parado ? pzsDias / parado : null,
    mediana, rapido: salidas ? vel.reduce((a, v) => a + (v[0] <= XD ? v[1] : 0), 0) / salidas : null,
    ult4, semanas: semanas.slice(-20), edades: EDADES.map((e) => ({ ...e, pzs: lotes.reduce((a, l) => a + (edad(l.dias) === e ? l.pzs : 0), 0) })),
  };
}

export default function Centralizacion({ t, isDark }) {
  const [raw, setRaw] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [F, setF] = useState({});
  const [q, setQ] = useState('');
  const [orden, setOrden] = useState('pzs');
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
  // OCs basura: se sacan de todos los cálculos (no se borran de SAP). La lista se publica para todos.
  const excluir = async (oc, quitar = false) => {
    if (!quitar && !window.confirm(`¿Excluir la OC ${oc} de Centralización? Se puede restaurar.`)) return;
    setBusy(true); setErr('');
    try {
      const excl = quitar ? (raw.excl || []).filter((x) => x !== oc) : [...new Set([...(raw.excl || []), oc])];
      await kvSet(KEY, JSON.stringify({ ...raw, excl, flujo: compacta(raw.flujo.length ? raw.flujo : [KEEP]) }));
      setRaw({ ...raw, excl });
    } catch (e) { setErr(`No se pudo guardar: ${e.message}`); }
    setBusy(false);
  };
  const toggleModelo = (m) => setF((p) => ({ ...p, MODELO: p.MODELO?.length === 1 && p.MODELO[0] === m ? [] : [m] }));

  const FILTROS = [['SECCION', 'Sección'], ['GOA', 'GOA'], ['TIPO', 'Tipo'], ['PROVEEDOR', 'Proveedor'], ['MARCA', 'Marca'], ['MODELO', 'Modelo'], ['MES', 'Mes compromiso'], ['ZONA', 'Zona']];
  const set = (k) => new Set(F[k] || []);
  // Cada renglón (SAP + modelos del FCST sin OC) con sus campos de filtro; las opciones se acotan con los demás filtros.
  const base = useMemo(() => {
    if (!raw) return null;
    const fcst = parseFcst(raw.fcst || []), porK = Object.fromEntries(fcst.map((f) => [K(f.modelo), f]));
    const fuera = new Set(raw.excl || []);
    const rows = vista895(rellena(raw.flujo || []).filter((r) => !fuera.has(r.OC))).map((r) => { const f = porK[K(r.MODELO)]; return { ...r, ZONA: r.TIENDA ? r.ZONA || ZONAS[r.TIENDA] || 'Sin zona' : '', MODELO: f?.modelo || r.MODELO, SECCION: f?.secD || r.SECCION, MES: String(r.COMPROMISO || '').slice(0, 7) }; });
    const conSap = new Set(rows.map((r) => K(r.MODELO)));
    return { fcst, rows, items: [...rows, ...fcst.filter((f) => !conSap.has(K(f.modelo))).map((f) => ({ MODELO: f.modelo, SECCION: f.secD, GOA: f.goaD }))] };
  }, [raw]);
  const pasa = (r, salvo) => FILTROS.every(([k]) => k === salvo || !F[k]?.length || F[k].includes(r[k])) && (!q || `${r.MODELO} ${r.PROVEEDOR || ''} ${r.GOA || ''}`.toLowerCase().includes(q.toLowerCase()));
  const V = useMemo(() => {
    if (!base) return null;
    const items = base.items.filter((r) => pasa(r)), mset = new Set(items.map((r) => K(r.MODELO)));
    // la zona solo recorta tiendas; la OC completa se conserva para saber qué sigue en bodega
    const sinZona = base.rows.filter((r) => pasa(r, 'ZONA'));
    const conZona = new Set(base.rows.filter((r) => pasa(r)).map((r) => `${r.OC}|${r.MODELO}`));
    const rows = F.ZONA?.length ? sinZona.filter((r) => conZona.has(`${r.OC}|${r.MODELO}`)) : sinZona;
    const vivos = rows.filter((r) => !(r.OC_CERRADA === 'true' && !N(r.PZS_REC_CEDIS)));
    const vista = rows.filter((r) => !F.ZONA?.length || F.ZONA.includes(r.ZONA));
    const head = vista.length ? Object.keys(vista[0]) : [];
    const A = analiza(base.fcst.filter((f) => mset.has(K(f.modelo))), head.length ? [head, ...vista.map((r) => head.map((c) => r[c]))] : []);
    return { A, B: bodega(vivos, new Set(F.ZONA || [])) };
  }, [base, F, q]);
  const A = V?.A, B = V?.B;
  const opciones = (k) => (base ? [...new Set(base.items.filter((r) => pasa(r, k)).map((r) => r[k]).filter(Boolean))].sort() : []);
  const mods = A ? A.modelos.slice().sort((a, b) => b.rec - a.rec || b.fEnt - a.fEnt) : [];
  const hall = A ? A.hallazgos : [];
  const porModelo = Object.values((B?.lotes || []).reduce((m, l) => { const x = (m[l.modelo] ||= { modelo: l.modelo, pzs: 0, dias: 0 }); x.dias = Math.round((x.dias * x.pzs + l.dias * l.pzs) / (x.pzs + l.pzs)); x.pzs += l.pzs; return m; }, {})).sort((a, b) => b[orden] - a[orden] || b.pzs - a.pzs);
  const paradoDe = Object.fromEntries(porModelo.map((x) => [K(x.modelo), x]));

  const card = `rounded-2xl border ${t.card}`;
  const muted = t.textMuted;

  if (!A) return <div className={`${card} p-10 text-center text-sm font-bold animate-pulse ${muted}`}>{err || 'Cargando centralización…'}</div>;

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
      <div className={`${card} p-5 relative z-30`}>
                <div className="flex flex-wrap items-end justify-between gap-3 relative">
          <div>
            <div className={`text-[10px] font-black tracking-[0.2em] uppercase ${t.accent2}`}>Proyecto 2027</div>
            <h2 className={`text-2xl font-black tracking-tight ${t.text}`}>Bodega de centralización · 895S</h2>
            <p className={`text-xs mt-1 ${muted}`}>{A.modelos.length} modelos · {A.conOc} con OC hacia 895S · actualizado {raw.actualizado ? new Date(raw.actualizado).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' }) : '—'}</p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <div className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border ${t.input}`}><Search size={13} className={muted} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Modelo, proveedor…" className="bg-transparent outline-none text-xs w-36" /></div>
            <button onClick={cargar} className={`p-2 rounded-lg ${t.btnGhost}`} title="Volver a leer"><RefreshCw size={14} className={busy ? 'animate-spin' : ''} /></button>
            {admin && <label className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-black cursor-pointer ${t.btn}`} title="CSV de q_centralizacion.sql y/o CSV del FCST"><Upload size={13} /> Publicar CSV<input type="file" accept=".csv" multiple hidden onChange={(e) => { subir([...e.target.files]); e.target.value = ''; }} /></label>}
            <button onClick={candado} className={`p-2 rounded-lg ${t.btnGhost}`} title={admin ? 'Salir de edición' : 'Editar (PIN)'}>{admin ? <Unlock size={14} className="text-amber-400" /> : <Lock size={14} />}</button>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 mt-3 relative z-20">
          {FILTROS.map(([k, l]) => <MS key={k} label={l} options={opciones(k)} selected={[...set(k)]} onChange={(v) => setF((p) => ({ ...p, [k]: v }))} t={t} isDark={isDark} />)}
          {(q || Object.values(F).some((v) => v?.length)) && <button onClick={() => { setF({}); setQ(''); }} className={`text-xs px-3 py-1.5 rounded-lg font-bold ${t.btnGhost}`}>Limpiar</button>}
        </div>
        {err && <div className="mt-3 text-xs text-rose-400">{err}</div>}
        {!raw.flujo?.length && <div className="mt-3 px-3 py-2 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-400 text-xs">Aún no hay flujo de SAP publicado: se muestra solo el FCST. Para publicarlo: corre <b>q_centralizacion.sql</b> en BigQuery, descarga el CSV y súbelo con el candado 🔒 → Publicar CSV.</div>}
      </div>

      {/* Indicadores de bodega */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        {[
          ['Parado en bodega', `${fmt(B.parado)} pzs`, B.valor ? `$${fmt(B.valor / 1e3)} mil a PV sin IVA` : `${porModelo.length} modelos`, '#E0BB3E'],
          ['Antigüedad promedio', B.dias != null ? `${Math.round(B.dias)} d` : '—', 'ponderada por pzs', '#FB923C'],
          ['Tiempo de salida', B.mediana != null ? `${B.mediana} d` : '—', 'mediana entrada 895S → salida', '#38BDF8'],
          [`Sale en ≤ ${XD} días`, B.rapido != null ? `${Math.round(B.rapido * 100)}%` : '—', 'de las pzs ya salidas', '#34D399'],
          ['Ritmo de salida', `${fmt(B.ult4)} pzs`, B.ult4 ? `por semana · ${(B.parado / B.ult4).toFixed(1)} sem de inventario` : 'por semana (últ. 4)', '#A78BFA'],
        ].map(([l, v, sub, c]) => (
          <div key={l} className={`${card} p-4 text-center`} style={{ borderTop: `3px solid ${c}` }}>
            <div className={`text-[10px] font-black uppercase ${muted}`}>{l}</div>
            <div className={`text-2xl font-black ${t.text}`}>{v}</div>
            <div className={`text-[10px] ${muted}`}>{sub}</div>
          </div>
        ))}
      </div>
      {B.anticipado > 0 && <div className="px-3 py-2 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-500 text-xs"><b>{fmt(B.anticipado)} pzs</b> de lo parado llegaron antes de su fecha compromiso (mercancía de temporada adelantada).</div>}

      {B.prod.en880 + B.prod.transito > 0 && <div className={`${card} px-4 py-2 text-xs text-center ${muted}`}>En camino a 895S: <b className={t.text}>{fmt(B.prod.en880)}</b> pzs en 880S por enviar · <b className={t.text}>{fmt(B.prod.transito)}</b> en tránsito</div>}

      {/* Bodega 3D */}
      <div className={`${card} overflow-hidden`}>
        <Bodega3D lotes={B.lotes} prod={B.prod} tiendas={B.destinos} saliendo={B.ult4 > 0} isDark={isDark} onPick={toggleModelo} />
      </div>

      <div className="grid lg:grid-cols-5 gap-4">
        <div className={`${card} p-5 lg:col-span-2 min-w-0`}>
          <div className="flex items-center justify-between gap-2">
            <div className={`text-sm font-black ${t.text}`}>Parado por antigüedad</div>
            <div className="flex gap-1">{[['pzs', 'Piezas ↓'], ['dias', 'Días ↓']].map(([k, l]) => <button key={k} onClick={() => setOrden(k)} className={`px-2 py-1 rounded-lg text-[10px] font-black ${orden === k ? t.toggleActive : muted}`}>{l}</button>)}</div>
          </div>
          <div className="flex h-3 rounded-full overflow-hidden mt-3 bg-white/10">{B.edades.map((e) => <div key={e.l} title={`${e.l}: ${fmt(e.pzs)}`} style={{ width: `${B.parado ? (e.pzs / B.parado) * 100 : 0}%`, background: e.c }} />)}</div>
          <div className="grid grid-cols-5 gap-1 mt-2 text-center">{B.edades.map((e) => <div key={e.l}><div className="text-[10px] font-bold" style={{ color: e.c }}>{e.l}</div><div className={`text-xs font-black ${t.text}`}>{fmt(e.pzs)}</div></div>)}</div>
          <div className="mt-4 space-y-1.5 max-h-72 overflow-auto pr-1">
            {!porModelo.length && <div className={`text-xs ${muted}`}>Nada parado.</div>}
            {porModelo.map((x) => (
              <button key={x.modelo} onClick={() => toggleModelo(x.modelo)} className={`w-full flex items-center gap-3 px-3 py-1.5 rounded-lg border text-left ${t.cardInner}`}>
                <span className="w-10 text-center text-sm font-black shrink-0" style={{ color: edad(x.dias).c }}>{x.dias}d</span>
                <span className={`flex-1 truncate text-xs font-bold ${t.text}`}>{x.modelo}</span>
                <span className={`text-xs font-black ${t.text}`}>{fmt(x.pzs)}</span>
              </button>
            ))}
          </div>
        </div>
      {/* Resumen dinámico */}
      <Resumen mods={A.modelos} paradoDe={paradoDe} t={t} card={card} isDark={isDark} />
      </div>

      {/* Modelos */}
      <div className={`${card} overflow-hidden`}>
        <div className={`px-5 py-3 text-sm font-black ${t.text}`}>Modelos · {mods.length}</div>
        <div className="overflow-auto max-h-[60vh]">
          <table className="w-full text-xs">
            <thead className="sticky top-0 z-10"><tr className={`${t.tableHead} border-y text-[10px] uppercase`} style={{ background: isDark ? '#221d2a' : '#f9fafb' }}>
              {['', 'Modelo', 'Sección / GOA', 'Proveedor', 'FCST ent.', 'Pedido', 'En 895S', 'Salido', 'Tienda', 'Parado', 'Antigüedad', 'Lead time real', 'Días CEDIS', 'Frecuencia salida', 'Cumple fecha', 'O9'].map((c) => <th key={c} className="px-3 py-2 text-left font-black whitespace-nowrap">{c}</th>)}
            </tr></thead>
            <tbody>
              {mods.map((m) => (
                <Fila key={m.modelo} m={m} p0={paradoDe[K(m.modelo)]} t={t} open={open === m.modelo} onExcluir={admin ? excluir : null} onClick={() => setOpen(open === m.modelo ? '' : m.modelo)} />
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid lg:grid-cols-5 gap-4">
      {/* Validador */}
      <div className={`${card} p-5 lg:col-span-3 min-w-0`}>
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
              {admin && h.oc && <button onClick={() => excluir(h.oc)} className="text-[10px] font-black text-rose-400 border border-rose-400/40 rounded-md px-2 py-0.5">Excluir OC</button>}
            </div>
          ))}
          {!hallV.length && <div className={`text-xs py-3 ${muted}`}>Sin hallazgos.</div>}
        </div>
        <div className={`mt-3 flex flex-wrap items-center gap-1.5 text-[11px] ${muted}`}>
          {raw.excl?.length ? <><b>OCs excluidas · {raw.excl.length}:</b>{raw.excl.map((oc) => <span key={oc} className={`px-2 py-0.5 rounded-full border ${t.cardInner}`}>{oc}{admin && <button onClick={() => excluir(oc, true)} title="Restaurar" className="ml-1.5 font-black">×</button>}</span>)}</> : null}
          {!admin && <span>Para excluir OCs basura, desbloquea con el candado.</span>}
        </div>
      </div>

      {/* Entradas vs salidas */}
      <div className={`${card} p-5 lg:col-span-2 min-w-0 flex flex-col`}>
        <div className={`text-sm font-black ${t.text}`}>Entradas, salidas e inventario por semana</div>
        <div className="flex gap-3 mt-1 text-[10px] font-bold">{[['Entra', '#E0BB3E'], ['Sale', '#38BDF8'], ['Queda en bodega', '#A78BFA']].map(([l, c]) => <span key={l} className={`flex items-center gap-1 ${muted}`}><i className="w-2.5 h-2.5 rounded-sm" style={{ background: c }} />{l}</span>)}</div>
        <div className="flex gap-2 flex-1 min-h-[200px] mt-3 overflow-x-auto">
          {B.semanas.slice(-10).map((w) => {
            const max = Math.max(1, ...B.semanas.flatMap((x) => [x.ent, x.sal, x.stock]));
            return (
              <div key={w.k} className="flex-1 min-w-[30px] flex flex-col items-center gap-1 h-full" title={`Entra ${fmt(w.ent)} · Sale ${fmt(w.sal)} · Queda ${fmt(w.stock)}`}>
                <div className="flex items-end gap-0.5 flex-1">{[[w.ent, '#E0BB3E'], [w.sal, '#38BDF8'], [w.stock, '#A78BFA']].map(([v, c]) => <div key={c} className="w-2 rounded-t" style={{ height: `${v ? Math.max(2, (v / max) * 100) : 0}%`, background: c }} />)}</div>
                <div className={`text-[9px] whitespace-nowrap ${muted}`}>{fd(new Date(w.k).toISOString())}</div>
              </div>
            );
          })}
        </div>
      </div>
      </div>
    </div>
  );
}

// Tabla dinámica Sección → GOA → Marca; clic para abrir el siguiente nivel.
const COLS = [['fEnt', 'FCST'], ['ped', 'Pedido'], ['rec', 'En 895S'], ['sal', 'Salido'], ['parado', 'Parado']];
function Resumen({ mods, paradoDe, t, card, isDark }) {
  const [abierto, setAbierto] = useState({});
  const muted = t.textMuted;
  const hojas = mods.map((m) => {
    const p = paradoDe[K(m.modelo)];
    return { niveles: [m.secD || 'Sin sección', m.goaD || 'Sin GOA', Object.values(m.ocs).find((o) => o.MARCA)?.MARCA || 'Sin marca'], fEnt: m.fEnt, ped: m.ped, rec: m.rec, sal: m.sal, parado: p?.pzs || 0, pzsDias: p ? p.pzs * p.dias : 0 };
  });
  const suma = (hs) => hs.reduce((a, h) => { [...COLS.map((c) => c[0]), 'pzsDias'].forEach((k) => { a[k] = (a[k] || 0) + h[k]; }); return a; }, {});
  const filas = (hs, nivel, ruta) => Object.entries(hs.reduce((g, h) => { (g[h.niveles[nivel]] ||= []).push(h); return g; }, {}))
    .map(([nombre, sub]) => ({ nombre, sub, v: suma(sub) }))
    .sort((a, b) => b.v.parado - a.v.parado || b.v.ped - a.v.ped || b.v.fEnt - a.v.fEnt)
    .flatMap(({ nombre, sub, v }) => {
      const id = `${ruta}|${nombre}`, ab = abierto[id];
      return [{ id, nombre, nivel, v, ab }, ...(ab && nivel < 2 ? filas(sub, nivel + 1, id) : [])];
    });
  const celdas = (v) => (<>
    {COLS.map(([k]) => <td key={k} className={`px-2 py-1.5 text-right tabular-nums ${k === 'parado' ? 'font-black' : ''} ${t.text}`}>{v[k] ? fmt(v[k]) : '—'}</td>)}
    <td className="px-2 py-1.5 text-right font-black" style={{ color: v.parado ? edad(Math.round(v.pzsDias / v.parado)).c : undefined }}>{v.parado ? `${Math.round(v.pzsDias / v.parado)} d` : '—'}</td>
  </>);
  return (
    <div className={`${card} p-5 lg:col-span-3 min-w-0`}>
      <div className={`text-sm font-black ${t.text}`}>Resumen · Sección / GOA / Marca</div>
      <div className="mt-3 overflow-auto max-h-96">
        <table className="w-full text-xs whitespace-nowrap">
          <thead className="sticky top-0" style={{ background: isDark ? '#221d2a' : '#f9fafb' }}><tr className={`text-[10px] uppercase ${t.tableHead}`}>
            <th className="px-2 py-1.5 text-left font-black">Nivel</th>{[...COLS.map((c) => c[1]), 'Antig.'].map((c) => <th key={c} className="px-2 py-1.5 text-right font-black">{c}</th>)}
          </tr></thead>
          <tbody>
            {filas(hojas, 0, '').map((f) => (
              <tr key={f.id} onClick={() => f.nivel < 2 && setAbierto((p) => ({ ...p, [f.id]: !p[f.id] }))} className={`border-b ${t.border} ${t.tableRow} ${f.nivel < 2 ? 'cursor-pointer' : ''}`}>
                <td className={`py-1.5 pr-2 ${f.nivel === 0 ? `font-black ${t.text}` : f.nivel === 1 ? `font-bold ${t.text}` : muted}`} style={{ paddingLeft: 8 + f.nivel * 16 }}>
                  {f.nivel < 2 && <ChevronDown size={11} className={`inline mr-1 transition-transform ${f.ab ? '' : '-rotate-90'}`} />}{f.nombre}
                </td>
                {celdas(f.v)}
              </tr>
            ))}
            <tr className={`font-black ${t.text}`}><td className="px-2 py-1.5">Total</td>{celdas(suma(hojas))}</tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Fila({ m, p0, t, open, onClick, onExcluir }) {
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
        <td className={`px-3 py-2 font-black ${t.text}`}>{p0 ? fmt(p0.pzs) : '—'}</td>
        <td className="px-3 py-2 font-black" style={{ color: p0 ? edad(p0.dias).c : undefined }}>{p0 ? `${p0.dias} d` : '—'}</td>
        <td className={`px-3 py-2 ${t.text}`}>{m.lt != null ? `${m.lt} d` : '—'}</td>
        <td className={`px-3 py-2 ${m.enC > XD ? 'text-amber-400 font-black' : t.text}`}>{m.enC != null ? `${m.enC} d` : '—'}</td>
        <td className={`px-3 py-2 whitespace-nowrap ${t.text}`}>{m.freq != null ? `cada ${m.freq.toFixed(1)} d · ${m.olas.length} olas` : m.olas.length ? '1 ola' : '—'}</td>
        <td className={`px-3 py-2 ${m.cumple == null ? muted : m.cumple >= 0.9 ? 'text-emerald-400' : 'text-amber-400'} font-black`}>{m.cumple == null ? '—' : `${Math.round(m.cumple * 100)}%`}</td>
        <td className="px-3 py-2"><Lock size={12} style={{ color: OWN.o9.c }} /></td>
      </tr>
      {open && (
        <tr className={`border-b ${t.border}`}><td colSpan={16} className="px-5 py-4">
          {!ocs.length ? <div className={`text-xs ${muted}`}>Sin OC en SAP para este modelo. FCST entradas: {Object.entries(m.ent).filter(([, v]) => v).map(([k, v]) => `${MESES[k]} ${fmt(v)}`).join(' · ') || '—'}</div> : (
            <div className="space-y-3">
              {ocs.map((o) => {
                const s = o.tiendas.filter((x) => x.DT_SALIDA).map((x) => x.DT_SALIDA).sort();
                const hitos = [['OC', o.FCH_OC, '#A78BFA'], ['Compromiso', o.FIN_VIGENCIA || o.COMPROMISO, '#9CA3AF'], ['895S', o.DT_CEDIS, '#E0BB3E'], ['1ª salida', s[0], '#38BDF8'], ['Últ. salida', s[s.length - 1], '#38BDF8'], ['Tienda', o.tiendas.map((x) => x.DT_TIENDA).filter(Boolean).sort()[0], '#34D399']];
                const ds = hitos.map((h) => D(h[1])).filter(Boolean); const a = Math.min(...ds, +HOY), b = Math.max(...ds, +HOY); const X = (d) => `${((D(d) - a) / Math.max(1, b - a)) * 100}%`;
                return (
                  <div key={o.OC} className={`p-3 rounded-xl border ${t.cardInner}`}>
                    <div className="flex flex-wrap justify-between gap-2 text-xs">
                      <span className={`font-black ${t.text}`}>OC {o.OC}{o.OC_CERRADA === 'true' && !N(o.PZS_REC_CEDIS) ? <span className="ml-1 text-rose-400">· CERRADA SIN RECIBIR</span> : null} <span className={`font-normal ${muted}`}>· {o.TIPO} · {o.DESTINO_OC === 'TIENDA' ? `directo a tienda ${o.CENTRO_OC}` : 'Bodega 895S'} · {fmt(N(o.PZS_REC_CEDIS))}/{fmt(N(o.PZS_PEDIDAS))} pzs · {o.tiendas.length} tiendas</span></span>
                      <span className={muted}>{s.length ? `${new Set(s.map((x) => x.slice(0, 10))).size} días con salida` : 'sin salidas'}{onExcluir && <button onClick={() => onExcluir(o.OC)} className="ml-2 px-2 py-0.5 rounded-md font-black text-rose-400 border border-rose-400/40">Excluir OC</button>}</span>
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
