# Query de PEDIDOS_TRACK (módulo Pedidos)

Recuperado del historial de BigQuery (JOBS_BY_USER), última corrida 2026-12-14.
Proyecto: crp-pro-dwh-semanticagold · dataset: mus_pro_dwh_views_sap.
Salida: una fila por OC × GOA × tienda (columnas en src/csvSchemas.js).
El filtro de secciones está en los CTE dim y pe (SECCION_KEY IN ...).
