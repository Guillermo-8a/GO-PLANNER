// GO PLANNER · Centralización — Apps Script ligado a un Google Sheet.
// Corre la consulta en BigQuery CON TU USUARIO (lgochoa@...), guarda el resultado en la hoja FLUJO
// y lo publica como JSON para la vista /centralizacion de GO PLANNER (solo lectura).
// Setup paso a paso: ver README.md de esta carpeta.

const PROYECTO = 'crp-pro-dwh-semanticagold';
const DS = PROYECTO + '.mus_pro_dwh_views_sap';
const HOJA_FCST = 'SS27';   // pega aquí la hoja BASE 2027 del FCST (debe tener la columna "Modelo Proveedor")
const HOJA_FLUJO = 'FLUJO'; // la llena refrescar()

function ss_() {
  const id = PropertiesService.getScriptProperties().getProperty('SS_ID');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActive();
}

function modelos_(fc) {
  const hi = fc.findIndex(r => r.some(c => /modelo proveedor/i.test(c)));
  if (hi < 0) throw new Error('La hoja ' + HOJA_FCST + ' no tiene la columna "Modelo Proveedor"');
  const col = fc[hi].findIndex(c => /modelo proveedor/i.test(c));
  return [...new Set(fc.slice(hi + 1).map(r => String(r[col]).trim().toUpperCase()).filter(Boolean))];
}

function refrescar() {
  const ss = ss_();
  PropertiesService.getScriptProperties().setProperty('SS_ID', ss.getId());
  const fc = ss.getSheetByName(HOJA_FCST).getDataRange().getDisplayValues();
  const mods = modelos_(fc);
  let r = BigQuery.Jobs.query({
    query: SQL.replace(/__MODELOS__/g, '@modelos'), useLegacySql: false, location: 'US', timeoutMs: 60000, parameterMode: 'NAMED',
    queryParameters: [{ name: 'modelos', parameterType: { type: 'ARRAY', arrayType: { type: 'STRING' } }, parameterValue: { arrayValues: mods.map(v => ({ value: v })) } }],
  }, PROYECTO);
  const jobId = r.jobReference.jobId;
  while (!r.jobComplete) { Utilities.sleep(2000); r = BigQuery.Jobs.getQueryResults(PROYECTO, jobId, { location: 'US', timeoutMs: 60000 }); }
  const head = r.schema.fields.map(f => f.name);
  const toRow = x => x.f.map(c => (c.v === null || c.v === undefined) ? '' : String(c.v));
  let rows = (r.rows || []).map(toRow), tok = r.pageToken;
  while (tok) { const p = BigQuery.Jobs.getQueryResults(PROYECTO, jobId, { location: 'US', pageToken: tok }); rows = rows.concat((p.rows || []).map(toRow)); tok = p.pageToken; }
  const sh = ss.getSheetByName(HOJA_FLUJO) || ss.insertSheet(HOJA_FLUJO);
  sh.clearContents();
  const all = [head, ...rows];
  sh.getRange(1, 1, all.length, head.length).setNumberFormat('@').setValues(all);
  PropertiesService.getScriptProperties().setProperty('ACTUALIZADO', new Date().toISOString());
  return rows.length + ' filas';
}

// Refresco automático cada 6 h (córrela UNA vez desde el editor).
function instalarTrigger() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'refrescar').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('refrescar').timeBased().everyHours(6).create();
}

function doGet() {
  const ss = ss_();
  const fl = ss.getSheetByName(HOJA_FLUJO);
  const out = {
    actualizado: PropertiesService.getScriptProperties().getProperty('ACTUALIZADO'),
    fcst: ss.getSheetByName(HOJA_FCST).getDataRange().getDisplayValues(),
    flujo: fl ? fl.getDataRange().getDisplayValues() : [],
  };
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

const SQL = `
WITH
dim AS (SELECT LTRIM(ARTICULO_KEY,'0') ART, ANY_VALUE(SECCION_KEY) SECCION_KEY, ANY_VALUE(SECCION) SECCION, ANY_VALUE(GRUPO_ARTICULOS) GOA, ANY_VALUE(PROVEEDOR) PROVEEDOR, ANY_VALUE(REGEXP_REPLACE(UPPER(MODELO_PROVEEDOR), r'[^A-Z0-9]', '')) MODELO
  FROM \`${DS}.VFAC_S4H_PEDIDOS_SBB\`
  WHERE FCH_PARTICION >= DATE_SUB(CURRENT_DATE(), INTERVAL 12 MONTH)
    AND REGEXP_REPLACE(UPPER(MODELO_PROVEEDOR), r'[^A-Z0-9]', '') IN (SELECT REGEXP_REPLACE(UPPER(m), r'[^A-Z0-9]', '') FROM UNNEST(__MODELOS__) m) GROUP BY 1),
pe AS (SELECT PEDIDO_PROVEEDOR PDOC, LTRIM(ARTICULO_KEY,'0') PART,
  MIN(COALESCE(SAFE.PARSE_DATE('%Y-%m-%d', FECHA_ENTREGA), SAFE.PARSE_DATE('%Y%m%d', FECHA_ENTREGA), SAFE.PARSE_DATE('%d.%m.%Y', FECHA_ENTREGA), SAFE.PARSE_DATE('%d/%m/%Y', FECHA_ENTREGA))) FE
  FROM \`${DS}.VFAC_S4H_PEDIDOS_SBB\`
  WHERE FCH_PARTICION >= DATE_SUB(CURRENT_DATE(), INTERVAL 12 MONTH)
    AND LTRIM(ARTICULO_KEY,'0') IN (SELECT ART FROM dim) GROUP BY 1,2),
mk AS (SELECT LTRIM(ARTICULO_KEY,'0') ART, ANY_VALUE(MARCA) MARCA
  FROM \`${DS}.VEIL_ANALISIS_VTAS_DIARIAS\`
  WHERE DIA_PERIODO >= DATE_SUB(CURRENT_DATE(), INTERVAL 365 DAY) AND LTRIM(ARTICULO_KEY,'0') IN (SELECT ART FROM dim) GROUP BY 1),
zn AS (SELECT LTRIM(CENTRO_KEY,'0') C, ANY_VALUE(ZONA_VENTAS) ZONA
  FROM \`${DS}.VEIL_ANALISIS_VTAS_DIARIAS\`
  WHERE DIA_PERIODO >= DATE_SUB(CURRENT_DATE(), INTERVAL 730 DAY) GROUP BY 1),
k AS (SELECT DOC_COMPRAS, CLASE_DOC, FCH_CREADO FCH_OC, COALESCE(SAFE.PARSE_DATE('%Y%m%d', FIN_PERIODO_V), SAFE.PARSE_DATE('%Y-%m-%d', FIN_PERIODO_V), SAFE.PARSE_DATE('%d.%m.%Y', FIN_PERIODO_V), NULLIF(CAB_FE_ENTREGA, DATE '1900-01-01')) FIN_V, LENGTH(IFNULL(PROVEEDOR,''))=10 ES_PROV
  FROM \`${DS}.VFAC_B4P_EKKO_TRN\`
  WHERE FCH_PARTICION >= DATE_SUB(CURRENT_DATE(), INTERVAL 450 DAY)
  QUALIFY ROW_NUMBER() OVER (PARTITION BY DOC_COMPRAS ORDER BY FCH_PARTICION DESC)=1),
p AS (SELECT NUM_DOC_COM DOC, NUM_POS_DOC_COM POS, LTRIM(NUM_MATERIAL_1,'0') ART, CENTRO, LTRIM(IFNULL(TABLA_ASIGNACI,''),'0') ASIG, CANT_PEDIDO, VAL_NETO_MON, IFNULL(IND_BORRADO,'') BORR, IFNULL(IND_ENTREGA_COMP,'') ELIK
  FROM \`${DS}.VFAC_B4P_EKPO_TRN\`
  WHERE FCH_PARTICION >= DATE_SUB(CURRENT_DATE(), INTERVAL 450 DAY) AND LTRIM(NUM_MATERIAL_1,'0') IN (SELECT ART FROM dim)
  QUALIFY ROW_NUMBER() OVER (PARTITION BY NUM_DOC_COM, NUM_POS_DOC_COM ORDER BY FCH_PARTICION DESC)=1),
t AS (SELECT DOC_COMPRAS DOC, POS_DOC_COMPRAS POS, MIN(NULLIF(FCH_ENTREGA_POS, DATE '1900-01-01')) COMPROMISO, MAX(FCH_ENTR_ANT) COMPROMISO_ANT,
    MAX(NULLIF(FCH_ENTREGA_POS, DATE '1900-01-01')) FV FROM (
    SELECT * FROM \`${DS}.VFAC_B4P_EKET_TRN\`
    WHERE FCH_PARTICION >= DATE_SUB(CURRENT_DATE(), INTERVAL 450 DAY) AND DOC_COMPRAS IN (SELECT DOC FROM p)
    QUALIFY ROW_NUMBER() OVER (PARTITION BY DOC_COMPRAS, POS_DOC_COMPRAS, CONT_REPARTOS ORDER BY FCH_PARTICION DESC)=1) GROUP BY 1,2),
pv AS (SELECT LTRIM(ARTICULO_KEY,'0') ART, MAX(SAFE_CAST(PRECIO_VENTA_INIC AS FLOAT64)) PI, MAX(SAFE_CAST(PRECIO_VENTA_ACT AS FLOAT64)) PA
  FROM \`${DS}.VEIL_TAB_VENTAS_MENSUALES_U_S\`
  WHERE LTRIM(ARTICULO_KEY,'0') IN (SELECT ART FROM dim) GROUP BY 1),
e AS (SELECT DOC_COMPRAS DOC, POSICION_1 POS, CLASE_OP, CLASE_MOV, DATETIME(FE_CONTABILIZ, IFNULL(HORA_ENTRADA, TIME '00:00:00')) DT, ABS(SAFE_CAST(CANTIDAD_ME AS NUMERIC)) Q
  FROM \`${DS}.VFAC_B4P_EKBE_TRN\`
  WHERE FCH_PARTICION >= DATE_SUB(CURRENT_DATE(), INTERVAL 450 DAY) AND CLASE_OP IN ('1','6','8') AND DOC_COMPRAS IN (SELECT DOC FROM p)),
ev AS (SELECT DOC, POS,
  MIN(IF(CLASE_OP='8', DT, NULL)) DT_PLAN,
  SUM(CASE CLASE_MOV WHEN '641' THEN Q WHEN '642' THEN -Q ELSE 0 END) SAL, MIN(IF(CLASE_MOV='641', DT, NULL)) DT_SAL,
  SUM(CASE CLASE_MOV WHEN '101' THEN Q WHEN '102' THEN -Q ELSE 0 END) REC, MIN(IF(CLASE_MOV='101', DT, NULL)) DT_REC1, MAX(IF(CLASE_MOV='101', DT, NULL)) DT_RECU
  FROM e GROUP BY 1,2),
ocx AS (SELECT p.DOC OC, LOGICAL_AND(p.ELIK='X') CERRADA, COALESCE(MAX(t.FV), MAX(k.FIN_V)) FIN_VIGENCIA
  FROM p LEFT JOIN t USING (DOC, POS) LEFT JOIN k ON k.DOC_COMPRAS=p.DOC WHERE p.BORR='' GROUP BY 1),
v AS (SELECT p.DOC, p.POS, p.ART, p.ASIG, p.CENTRO, p.CANT_PEDIDO, k.CLASE_DOC, k.FCH_OC, d.SECCION_KEY, d.SECCION, d.GOA, d.PROVEEDOR, d.MODELO, ROUND(COALESCE(pv.PI, pv.PA) / 1.16, 2) PVU, mk.MARCA,
  COALESCE(t.COMPROMISO, k.FIN_V, pe.FE) COMPROMISO, t.COMPROMISO_ANT, IFNULL(ev.REC,0) REC, ev.DT_REC1, ev.DT_RECU
  FROM p JOIN k ON p.DOC=k.DOC_COMPRAS AND k.ES_PROV JOIN dim d USING (ART) LEFT JOIN mk USING (ART)
  LEFT JOIN pe ON pe.PDOC=p.DOC AND pe.PART=p.ART LEFT JOIN t USING (DOC, POS) LEFT JOIN ev USING (DOC, POS) LEFT JOIN pv USING (ART)
  WHERE p.BORR='' AND k.CLASE_DOC NOT IN ('ZDVF','ZDEV','ZDVC')
    AND COALESCE(t.COMPROMISO, k.FIN_V, pe.FE, k.FCH_OC) >= DATE_SUB(CURRENT_DATE(), INTERVAL 12 MONTH)),
oc AS (SELECT DOC OC, CLASE_DOC, SECCION_KEY, SECCION, GOA, PROVEEDOR, MODELO, FCH_OC,
  ANY_VALUE(MARCA) MARCA, MIN(COMPROMISO) COMPROMISO, MAX(COMPROMISO_ANT) COMPROMISO_ANT, SUM(CANT_PEDIDO) PZS_PEDIDAS, SUM(REC) PZS_REC_CEDIS,
  ROUND(SUM(CANT_PEDIDO*PVU)) PV_PEDIDO, MIN(DT_REC1) DT_CEDIS, MAX(DT_RECU) DT_CEDIS_ULT, ANY_VALUE(CENTRO) CENTRO_OC
  FROM v GROUP BY 1,2,3,4,5,6,7,8),
oc2 AS (SELECT oc.*, IF(zc.C IS NULL, 'CEDIS', 'TIENDA') DESTINO_OC FROM oc LEFT JOIN (SELECT C FROM zn) zc ON zc.C=LTRIM(oc.CENTRO_OC,'0')),
tr AS (SELECT v.DOC OC, v.MODELO, tp.CENTRO TIENDA, tp.DOC TDOC, tp.CANT_PEDIDO TQ, tp.ELIK TELIK, ev.DT_PLAN, IFNULL(ev.SAL,0) SAL, ev.DT_SAL, IFNULL(ev.REC,0) LLEG, ev.DT_REC1 DT_LLEG
  FROM p tp JOIN k ON tp.DOC=k.DOC_COMPRAS AND NOT k.ES_PROV
  JOIN v ON tp.ASIG=v.ASIG AND tp.ART=v.ART
  LEFT JOIN ev ON ev.DOC=tp.DOC AND ev.POS=tp.POS
  WHERE tp.ASIG<>'' AND tp.BORR='')
SELECT o.OC, o.CLASE_DOC, IF(o.CLASE_DOC IN ('ZTIM','ZIM'),'IMPORTACION','NACIONAL') TIPO, o.SECCION_KEY, o.SECCION, o.GOA, o.PROVEEDOR, o.MARCA, o.MODELO,
  CAST(o.FCH_OC AS STRING) FCH_OC, CAST(o.COMPROMISO AS STRING) COMPROMISO, CAST(o.COMPROMISO_ANT AS STRING) COMPROMISO_ANT, CAST(x.FIN_VIGENCIA AS STRING) FIN_VIGENCIA, x.CERRADA OC_CERRADA,
  o.PZS_PEDIDAS, o.PZS_REC_CEDIS, o.PV_PEDIDO, FORMAT_DATETIME('%F %R', o.DT_CEDIS) DT_CEDIS, FORMAT_DATETIME('%F %R', o.DT_CEDIS_ULT) DT_CEDIS_ULT, o.CENTRO_OC,
  o.DESTINO_OC,
  tr.TIENDA, ANY_VALUE(zn.ZONA) ZONA, SUM(tr.TQ) PZS_ASIG, FORMAT_DATETIME('%F %R', MIN(tr.DT_PLAN)) DT_PLAN, STRING_AGG(DISTINCT tr.TDOC, ' ') NUM_TRASLADO,
  SUM(tr.SAL) PZS_SALIDA, FORMAT_DATETIME('%F %R', MIN(tr.DT_SAL)) DT_SALIDA, SUM(tr.LLEG) PZS_TIENDA, FORMAT_DATETIME('%F %R', MIN(tr.DT_LLEG)) DT_TIENDA,
  IF(COUNT(tr.TDOC)>0, LOGICAL_AND(tr.TELIK='X'), NULL) TR_CERRADO
FROM oc2 o LEFT JOIN ocx x ON x.OC=o.OC
LEFT JOIN tr ON tr.OC=o.OC AND tr.MODELO=o.MODELO
LEFT JOIN zn ON zn.C=LTRIM(tr.TIENDA,'0')
GROUP BY 1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22
ORDER BY o.MODELO, o.OC, tr.TIENDA`;
