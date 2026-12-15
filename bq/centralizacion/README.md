# Centralización SS27 — fuente de datos

`Code.gs` (Apps Script ligado a un Google Sheet) corre `q_centralizacion.sql` en BigQuery con el usuario de Mems,
guarda el resultado en la hoja **FLUJO** y lo publica como JSON. GO PLANNER lo lee en `/centralizacion` y en Pedidos → Centralización.

Hojas del Sheet:
- **SS27**: la hoja BASE 2027 del FCST de entradas y salidas, tal cual (necesita la columna "Modelo Proveedor").
- **FLUJO**: la llena `refrescar()`; no se edita a mano.

`q_centralizacion.sql` es la misma consulta con los modelos ya puestos, para probarla en la consola de BigQuery.
