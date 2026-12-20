---
title: "Roadmap completo de Atlas Logistics — de principio a fin"
source: "roadmap-atlas-logistics.pdf (versión ampliada, 18 páginas)"
language: "es"
version: "Markdown para CLI — a partir del PDF vigente"
repository_target: "docs/roadmap.md"
---

# Roadmap completo de Atlas Logistics — de principio a fin

El sistema operativo de toda la cadena logística, para cada departamento y cada cargo.

Este roadmap amplía el anterior, centrado en el operativo de tráfico, hasta cubrir el proceso logístico completo: desde que nace una necesidad en un cliente hasta que se entrega, se factura, se cobra y, si hace falta, se devuelve. Cada fase indica quién la lidera, quién participa, qué entra, qué sale y cómo se sabe que está hecha.

> **Idea central:** un solo expediente por envío —el Shipment 360— recorrido por todos los departamentos sin re-teclear datos, gobernado por excepciones con responsable y medido en cada fase. Atlas ya aporta la base: multimodal, aduana, CBAM y FuelEU, financiación, Operations Cockpit, comparador de tarifas y warehouse-ops.

## Cómo usar este archivo con un agente CLI de IA

Este archivo está pensado para dárselo tal cual a Claude CLI, a la IA de Antigravity CLI o a un agente similar, junto con acceso al repositorio de Atlas-Logistics.

1. Coloca el archivo en el repositorio como `docs/roadmap.md`, o pásalo como contexto al inicio de la sesión.
2. Pide primero un análisis contra el código real, no una implementación inmediata: qué existe ya, qué falta y qué sobra por cada ID de iniciativa (`F0.1`, `F5.2`, `C.1`, etc.).
3. Trabaja fase a fase y en orden de horizontes (sección «Implantación»). No abras una fase nueva sin cerrar los criterios de «Hecho cuando» de la anterior.
4. Usa los IDs como referencia estable en commits, issues y pull requests: por ejemplo, `F5.4 — Gestión de excepciones`.
5. Al terminar una iniciativa, marca su casilla (`- [ ]` → `- [x]`) y anota debajo la evidencia: enlace a la PR, a la prueba o a la pantalla que lo cumple.
6. Si el agente propone algo que contradice los cinco principios de gobernanza, los principios mandan sobre la propuesta.

### Prompts recomendados

**Para analizar el roadmap contra el repositorio:**

```text
Lee docs/roadmap.md completo. Para cada iniciativa (F0.1 a F8.4 y C.1 a C.4),
indica: 1) qué existe ya en este repositorio que la cubre total o parcialmente,
con rutas de archivos; 2) qué falta; 3) una estimación de esfuerzo (S/M/L);
4) dependencias entre iniciativas. No modifiques código todavía.
Entrega el resultado como una tabla y una lista de riesgos.
```

**Para implementar una fase:**

```text
Lee docs/roadmap.md y céntrate solo en la Fase [N] y en sus iniciativas.
Propón un plan de implementación paso a paso reutilizando lo que ya existe
en el repo, ejecútalo paso a paso y, al final, verifica cada criterio
«Hecho cuando» de la fase con evidencia concreta (tests, pantallas o datos).
No empieces la fase siguiente.
```

**Para convertir el roadmap en tareas:**

```text
Convierte cada iniciativa de docs/roadmap.md en una issue con: título con su ID,
descripción, responsable por rol, dependencias, horizonte asignado y el criterio
«Hecho cuando» como lista de aceptación. Agrúpalas por fase y por horizonte.
```

### Cómo convertir las casillas en tareas

- Cada iniciativa ya es una unidad de trabajo: su casilla es la tarea y su «Hecho cuando» es el criterio de aceptación.
- Crea una issue por ID, no por fase completa; enlaza las issues que dependen de otra con el ID correspondiente.
- Etiqueta cada issue con su fase (`fase-5`), su horizonte (`oleada-1`) y su rol líder.
- Una iniciativa solo se cierra cuando el criterio «Hecho cuando» se cumple con evidencia, no cuando el código está escrito.

## Índice

- [Qué cambia respecto al roadmap anterior](#qué-cambia-respecto-al-roadmap-anterior)
- [Mapa del proceso de principio a fin](#mapa-del-proceso-de-principio-a-fin)
- [Principios y gobernanza](#principios-y-gobernanza)
- [Fase 0 · Fundamentos](#fase-0--fundamentos)
- [Fase 1 · Demanda, comercial y cotización](#fase-1--demanda-comercial-y-cotización)
- [Fase 2 · Planificación](#fase-2--planificación)
- [Fase 3 · Compras y proveedores](#fase-3--compras-y-proveedores)
- [Fase 4 · Origen](#fase-4--origen)
- [Fase 5 · Ejecución](#fase-5--ejecución)
- [Fase 6 · Destino y entrega](#fase-6--destino-y-entrega)
- [Fase 7 · Post-entrega](#fase-7--post-entrega)
- [Fase 8 · Control y mejora](#fase-8--control-y-mejora)
- [Ejes transversales A y B](#ejes-transversales-a-y-b)
- [Eje transversal C](#eje-transversal-c)
- [Implantación en cuatro horizontes](#implantación-en-cuatro-horizontes)
- [Matriz por departamento y cargo](#matriz-por-departamento-y-cargo)
- [Indicadores por fase](#indicadores-por-fase)
- [Riesgos, arranque y cierre](#riesgos-arranque-y-cierre)

## Qué cambia respecto al roadmap anterior

- De 3 fases de producto a 8 fases de proceso + 3 ejes transversales y un plan de implantación en 4 horizontes.
- De un rol protagonista a todos los roles: dirección, comercial, tráfico, almacén, aduanas, finanzas, atención al cliente, compras, calidad, tecnología, datos y personas.
- De criterios de hecho por iniciativa a indicadores por fase, matriz de responsabilidades y plan de los primeros 90 días.

### Resultado cuando está completo

- Ningún envío vive en correos, hojas sueltas o mensajes fuera del expediente.
- Cada departamento ve la misma verdad, en su vista: turno, muelle, aduana, caja o cliente.
- Dirección decide con margen, nivel de servicio y emisiones por cliente, ruta y modo, no con intuiciones.

## Mapa del proceso de principio a fin

Toda la cadena, de la demanda al aprendizaje. Las ocho fases son secuenciales para un envío concreto, pero en la empresa ocurren a la vez para cientos de envíos. Los ejes transversales no son una fase más: atraviesan todas.

```text
0 Fundamentos → 1 Demanda y cotización → 2 Planificación → 3 Compras
→ 4 Origen → 5 Ejecución → 6 Entrega → 7 Post-entrega → 8 Control y mejora
```

| Fase | Pregunta que responde | Entra | Sale |
| --- | --- | --- | --- |
| 0 Fundamentos | ¿Con qué datos y reglas trabajamos? | Clientes, rutas, tarifas, productos | Datos maestros fiables y gobierno |
| 1 Demanda | ¿Qué nos piden y a qué precio? | Solicitud, previsión, historial | Cotización aceptada y contrato |
| 2 Planificación | ¿Cómo lo haremos y con qué capacidad? | Pedido confirmado | Plan de transporte, carga e inventario |
| 3 Compras | ¿Quién lo mueve y a qué coste? | Plan y necesidad de capacidad | Carrier y agente asignados con tarifa |
| 4 Origen | ¿Está la mercancía lista y documentada? | Mercancía y documentos | Expedición lista para salida |
| 5 Ejecución | ¿Va el envío según lo previsto? | Reserva y salida | Hitos, aduana despachada, ETA viva |
| 6 Entrega | ¿Llegó bien, a tiempo y confirmado? | Llegada a destino | Prueba de entrega y cliente avisado |
| 7 Post-entrega | ¿Cobramos bien y aprendemos del fallo? | Prueba de entrega y costes | Factura, cobro, reclamación cerrada o devolución |
| 8 Control | ¿Qué mejoramos la próxima vez? | Datos de todas las fases | Decisiones, mejoras y nuevos estándares |

Ejes transversales: A) Tecnología, integraciones y dato. B) Personas, formación y gestión del cambio. C) Sostenibilidad, cumplimiento, seguridad y continuidad. Ninguna fase se da por cerrada si falla en un eje: un flujo rápido pero no conforme, o conforme pero que nadie sabe usar, no está hecho.

## Principios y gobernanza

Cinco principios que ningún departamento negocia por su cuenta.

### 1. Un envío, un expediente, un dato

Shipment 360 es la única fuente. Si un dato nace en cotización, vive en reserva, aduana, factura y portal sin volver a teclearse. Toda corrección se hace en origen y queda trazada: quién, cuándo y por qué.

### 2. Se trabaja por excepciones, no por listas

Lo que va bien fluye solo. Personas y pantallas se ocupan de lo que se desvía: retraso, falta de documento, retención aduanera, sobrecoste, falta de capacidad o riesgo de incumplimiento. Toda excepción tiene tipo, responsable, acción y plazo.

### 3. Cada fase tiene un dueño y un criterio de salida

Nadie «participa en general». Cada fase tiene un responsable nominal por rol, un entregable y una condición verificable para pasar el testigo a la siguiente fase.

### 4. La decisión se toma en el nivel más bajo competente

El operativo resuelve lo operativo, el jefe de tráfico lo táctico y dirección solo lo que afecta a margen, riesgo o estrategia. Escalar es una acción del sistema, no una llamada buscando a alguien.

### 5. Lo que no se mide no se mejora

Cada fase publica pocos indicadores, siempre los mismos, visibles para todos los roles afectados. Un indicador sin revisión periódica se retira.

### Gobierno mínimo

| Foro | Cadencia | Quién | Decide |
| --- | --- | --- | --- |
| Briefing de turno | Diario, 15 min | Tráfico, almacén, aduanas | Excepciones del día y prioridades |
| Revisión operativa | Semanal | Jefes de área + calidad | Capacidad, SLA, reclamaciones |
| Comité de cadena | Mensual | Dirección + todas las áreas | Margen, red, proveedores, inversiones |
| Revisión del roadmap | Trimestral | Dirección + tecnología | Prioridades, oleadas y retirada de funciones |

## Fase 0 · Fundamentos

Datos maestros limpios antes de automatizar nada.

- **Lidera:** Dirección de Operaciones con Tecnología y Datos.
- **Participan:** todos los departamentos, porque cada uno es dueño de sus datos.

### - [ ] F0.1 · Catálogos maestros únicos

Cliente y sus sedes, consignatarios, productos y mercancía peligrosa, rutas y tiempos de tránsito, puertos, aeropuertos y terminales, Incoterms, divisas, tipos de equipo y de vehículo, agentes y carriers. Un registro por entidad, con alias controlados para buscar sin duplicar.

- **Hecho cuando:** no existen dos fichas activas para el mismo cliente, ruta o proveedor, y toda alta nueva pasa validación de duplicados.

### - [ ] F0.2 · Tarifas, costes tipo y reglas de negocio

Tarifario versionado con vigencia, recargos (combustible, congestión, temporada), costes tipo por ruta y modo, reglas de redondeo, de margen mínimo y de aprobación por importe. Ninguna cotización usa una tarifa fuera de vigencia sin aprobación registrada.

- **Hecho cuando:** toda tarifa en uso muestra versión, vigencia y quién la aprobó.

### - [ ] F0.3 · Roles, permisos y segregación de funciones

Quién puede cotizar, aprobar margen, confirmar reserva, modificar un DUA (documento único aduanero), anular una factura o ver costes. Permisos por rol y por ámbito (delegación, cliente, modo), con registro de acciones sensibles.

- **Hecho cuando:** ninguna acción sensible es anónima ni compartida entre usuarios.

### - [ ] F0.4 · Diccionario de estados e hitos

Un solo lenguaje para toda la empresa y para el cliente: cotizado, reservado, recogido, en tránsito, en aduana, liberado, en reparto, entregado, incidido, facturado, cerrado. Cada estado define qué lo activa, quién puede ponerlo y qué dispara.

- **Hecho cuando:** operaciones, atención al cliente y portal muestran el mismo estado con el mismo nombre para el mismo envío.

## Fase 1 · Demanda, comercial y cotización

El proceso empieza antes del envío: vender bien lo que se puede operar.

- **Lidera:** Comercial.
- **Participan:** Tráfico (viabilidad), Finanzas (riesgo y margen), Aduanas (viabilidad regulatoria).

### - [ ] F1.1 · Captación, cualificación y ficha comercial completa

Origen de la oportunidad, tipo de mercancía, volúmenes y estacionalidad, rutas, requisitos regulatorios, solvencia y condiciones de pago antes de cotizar. Lo que comercial promete queda escrito en la ficha, no en un correo.

- **Hecho cuando:** ninguna cotización se emite sin ficha cualificada y comprobación de riesgo de cliente.

### - [ ] F1.2 · Cotización en dos pasos, reutilizando el comparador

El comparador de tarifas propone opciones por modo y ruta con coste, tiempo de tránsito, emisiones estimadas y margen. La aceptación del cliente crea, sin re-teclear, la orden de servicio que alimentará planificación y reserva.

- **Hecho cuando:** una cotización aceptada genera orden con cliente, ruta, modo, precio, vigencia y SLA ya cargados.

### - [ ] F1.3 · Contrato, SLA y condiciones operativas

Niveles de servicio por tipo de envío, ventanas de recogida y entrega, penalizaciones y bonificaciones, procedimiento de incidencias, documentación exigida y canal oficial de comunicación. Todo vinculado a la ficha del cliente y visible para tráfico y atención al cliente.

- **Hecho cuando:** el operativo ve, dentro del expediente, el compromiso concreto asumido con ese cliente.

### - [ ] F1.4 · Previsión de demanda

Historial, estacionalidad y cartera comercial alimentan una previsión rodante por ruta, modo y semana que consume Planificación. Comercial revisa desviaciones: prever mal se trata como una excepción más.

- **Hecho cuando:** existe previsión semanal publicada y su desviación se revisa en la revisión operativa.

## Fase 2 · Planificación

Decidir con antelación para no improvisar en la ejecución.

- **Lidera:** Planificación / Jefe de Tráfico.
- **Participan:** Almacén, Compras, Comercial, Finanzas.

### - [ ] F2.1 · Plan de capacidad por ruta, modo y semana

Demanda prevista frente a capacidad propia y contratada: cupos con navieras y aerolíneas, flota propia y subcontratada, turnos de almacén y muelles. Los huecos y excesos se ven con semanas de margen, no el día anterior.

- **Hecho cuando:** toda semana muestra demanda, capacidad comprometida y capacidad libre por ruta y modo.

### - [ ] F2.2 · Diseño y revisión de red

Hubs, cross-docking, rutas directas frente a consolidadas, ubicación de stock y puntos de ruptura de carga. La red se revisa cuando cambian volúmenes, costes o tiempos, con simulación antes de decidir.

- **Hecho cuando:** cada cambio de red nace de una simulación comparada en coste, tiempo y emisiones, guardada en el expediente de la decisión.

### - [ ] F2.3 · Planificación de carga y consolidación

Agrupar envíos compatibles —carga consolidada marítima (LCL), camión completo y grupaje (FTL/LTL), consolidación aérea— respetando compatibilidades, pesos, volúmenes, plazos y mercancía peligrosa. Conecta directamente con warehouse-ops y con las citas de muelle.

- **Hecho cuando:** el planificador agrupa, comprueba capacidad y confirma el plan sin salir de Atlas.

### - [ ] F2.4 · Inventario y posicionamiento

Para clientes con stock: niveles por ubicación, rotación, obsoletos, reposición y preparación anticipada de pedidos recurrentes. El envío nace muchas veces de una posición de inventario, no de una llamada.

- **Hecho cuando:** las órdenes recurrentes se preparan desde el plan de inventario y no desde solicitudes sueltas.

## Fase 3 · Compras y proveedores

Un panel homologado que operaciones puede usar sin dudar.

- **Lidera:** Compras.
- **Participan:** Tráfico, Finanzas, Calidad y Cumplimiento, Legal.

### - [ ] F3.1 · Homologación y panel por servicio

Carriers marítimos, aéreos y de carretera, agentes en origen y destino, almacenes, transportistas de última milla y agentes de aduanas: documentación, seguros, certificaciones, cobertura y referencias verificadas antes de la primera asignación.

- **Hecho cuando:** ningún proveedor no homologado recibe una asignación sin excepción aprobada y fechada.

### - [ ] F3.2 · Contratación, tarifas negociadas y SLA de proveedor

Acuerdos marco con tarifas, recargos, tiempos de tránsito comprometidos, capacidad garantizada, procedimiento de incidencias y penalizaciones. Las tarifas negociadas alimentan directamente el comparador y el coste tipo de la Fase 0.

- **Hecho cuando:** toda asignación usa tarifa de acuerdo vigente o registra el motivo de compra fuera de acuerdo.

### - [ ] F3.3 · Asignación y compra puntual (spot)

Reglas de asignación por ruta y servicio, y circuito ágil para compras spot cuando no hay acuerdo o capacidad: petición, comparación, aprobación por importe y registro del precio final en el expediente.

- **Hecho cuando:** el coste spot queda en el expediente el mismo día y entra en el margen del envío.

### - [ ] F3.4 · Evaluación continua de proveedores

Puntualidad, daños, documentación correcta, respuesta a incidencias y exactitud de facturación, por proveedor y ruta. La evaluación alimenta la homologación: quién falla de forma repetida sale del panel o pasa a plan de mejora.

- **Hecho cuando:** cada proveedor activo tiene puntuación vigente visible al asignar.

## Fase 4 · Origen

Mercancía lista, controlada y documentada antes de salir.

- **Lidera:** Almacén y Operaciones de origen.
- **Participan:** Tráfico, Aduanas, Calidad, Cliente.

### - [ ] F4.1 · Orden de recogida y cita

Recogida propia o del cliente con ventana, vehículo adecuado, medios de carga y confirmación. La falta de confirmación a tiempo genera excepción en el cockpit, no una sorpresa en el muelle.

- **Hecho cuando:** toda recogida tiene cita confirmada y su cumplimiento se registra.

### - [ ] F4.2 · Recepción, control y preparación en almacén

Recepción con conteo, peso y medidas verificados, control de daños y de mercancía peligrosa, fotografías, embalaje y reembalaje, etiquetado por bulto y por envío, y ubicación trazada en warehouse-ops. Las diferencias contra lo declarado se resuelven antes de consolidar.

- **Hecho cuando:** peso, medidas y bultos del expediente son los medidos en almacén, no solo los declarados.

### - [ ] F4.3 · Lista de comprobación documental por modo

Por modo y tipo de operación: conocimiento de embarque electrónico (eBL), guía aérea (AWB), carta de porte electrónica (e-CMR), lista de contenido (packing list), factura comercial, certificados de origen, licencias y documentos de mercancía peligrosa. Qué falta, qué caduca y qué bloquea la salida, visible en el expediente.

- **Hecho cuando:** un documento bloqueante genera excepción automática y ninguna expedición sale con la lista incompleta sin autorización registrada.

### - [ ] F4.4 · Salida y traspaso de responsabilidad

Precintado, carga fotografiada, firma de entrega al carrier y hito de salida con hora real. El traspaso queda probado: quién entregó, quién recibió, en qué estado.

- **Hecho cuando:** toda salida tiene evidencia y hora real registrada el mismo turno.

## Fase 5 · Ejecución

Transporte principal, aduana y seguimiento: el corazón diario.

- **Lidera:** Tráfico / Operaciones.
- **Participan:** Aduanas, Atención al Cliente, Agentes, Almacén destino.

### - [ ] F5.1 · Cockpit de turno como pantalla inicial

«Mi día» por persona y equipo: salidas y llegadas de hoy, entregas pendientes, tareas vencidas y excepciones ordenadas por urgencia e impacto. Al abrirlo se sabe en 30 segundos qué resolver primero. Aprovecha el Operations Cockpit existente, reorientado a turno.

- **Hecho cuando:** el briefing diario se hace sobre el cockpit, sin listas paralelas.

### - [ ] F5.2 · Shipment 360 como expediente único en ejecución

Cronología de hitos, documentos, costes, aduana, comunicaciones y responsables en una pantalla. Búsqueda global por BL, contenedor, matrícula, cliente, ruta o estado, con filtros guardados por usuario y atajos de teclado.

- **Hecho cuando:** cualquier pregunta habitual sobre un envío se responde desde esa pantalla.

### - [ ] F5.3 · Aduana integrada en el flujo

Estado del DUA, clasificación TARIC, controles de sanciones y dual-use, regímenes especiales y CBAM dentro del propio envío, con aviso anticipado de bloqueo. El agente de aduanas trabaja sobre el mismo expediente que tráfico.

- **Hecho cuando:** un bloqueo aduanero se ve en expediente y cockpit antes de afectar a la salida o a la entrega.

### - [ ] F5.4 · Gestión de excepciones y comunicación proactiva

Retraso, cambio de ETA, roll-over, falta de documento, retención, daño o desviación de coste: cada excepción trae acción rápida —reprogramar, re-rutar, escalar, pedir documento, avisar al cliente con plantilla desde el expediente— y toda comunicación queda registrada en el Shipment 360.

- **Hecho cuando:** el 100 % de las excepciones tiene responsable, acción y estado, y el cliente recibe aviso antes de preguntar en los casos definidos.

## Fase 6 · Destino y entrega

La última parte del viaje es la que el cliente recuerda.

- **Lidera:** Operaciones de destino / Última milla.
- **Participan:** Almacén destino, Aduanas, Atención al Cliente.

### - [ ] F6.1 · Preaviso de llegada y preparación de destino

Aviso anticipado con ETA viva, documentación de llegada, instrucciones del consignatario, medios de descarga y requisitos de acceso. El almacén destino prepara hueco, turno y equipo antes de que llegue el vehículo.

- **Hecho cuando:** ninguna llegada relevante pilla a destino sin preaviso registrado.

### - [ ] F6.2 · Aduana de importación y liberación

Despacho, pago o garantía de derechos e impuestos, inspecciones y liberación, con el mismo circuito de excepciones de la Fase 5. Los costes aduaneros reales entran en el expediente para facturación y margen.

- **Hecho cuando:** el tiempo de liberación se mide por envío y sus bloqueos tienen causa codificada.

### - [ ] F6.3 · Reparto, cita de entrega e instalación si aplica

Ruta de reparto optimizada, cita confirmada con el destinatario, avisos de ventana, y servicios de valor añadido cuando el contrato los incluye: desembalaje, instalación, retirada de embalaje o de equipo usado.

- **Hecho cuando:** toda entrega tiene cita o ventana comunicada y su resultado registrado en el primer intento o con causa de fallo.

### - [ ] F6.4 · Prueba de entrega y cierre operativo

Firma, nombre, fotografía, geoposición y observaciones en el momento de entregar, con aplicación móvil incluso sin cobertura. Las reservas en la entrega abren reclamación potencial de inmediato, no días después.

- **Hecho cuando:** la prueba de entrega está en el expediente el mismo día y dispara el cierre operativo del envío.

## Fase 7 · Post-entrega

Facturar bien, cobrar, resolver y recuperar.

- **Lidera:** Finanzas con Atención al Cliente.
- **Participan:** Tráfico, Compras, Calidad, Almacén.

### - [ ] F7.1 · Costes reales y margen por expediente

Al cierre operativo, el expediente reúne coste cotizado frente a real: flete, recargos, aduana, almacenaje, extras y compras spot. Las desviaciones relevantes generan excepción para tráfico y finanzas antes de facturar.

- **Hecho cuando:** todo envío cerrado muestra su margen y las desviaciones tienen causa codificada.

### - [ ] F7.2 · Facturación a la primera y control de facturas de proveedor

Factura al cliente generada desde el expediente, con conceptos trazables a tarifa y a coste, y conciliación de las facturas de carriers y agentes contra lo acordado. Las diferencias se reclaman con evidencia del expediente.

- **Hecho cuando:** el porcentaje de facturas rectificadas y de facturas de proveedor disputadas se publica cada mes y baja de forma sostenida.

### - [ ] F7.3 · Cobro, crédito y disputas

Vencimientos, riesgo por cliente, avisos de impago y bloqueo operativo de clientes en mora según política de la Fase 0. Una disputa comercial congela solo el concepto disputado, no toda la relación.

- **Hecho cuando:** finanzas y comercial ven la misma posición de riesgo por cliente dentro de Atlas.

### - [ ] F7.4 · Reclamaciones y logística inversa

Reclamación con plazo, evidencia, responsable y resolución —cargo, seguro, proveedor o cliente— y circuito de devoluciones: autorización, recogida, inspección, reacondicionado, reentrada en stock, reciclaje o destrucción certificada.

- **Hecho cuando:** toda reclamación y devolución tiene estado, plazo y coste en su expediente, y alimenta la evaluación de proveedores y de embalaje.

## Fase 8 · Control y mejora

Torre de control: ver toda la cadena y mejorarla cada semana.

- **Lidera:** Dirección de Operaciones / Calidad.
- **Participan:** todas las áreas.

### - [ ] F8.1 · Torre de control y vistas por rol

Una vista de conjunto —envíos en riesgo hoy, capacidad, aduanas retenidas, entregas fallidas, margen en riesgo— y vistas recortadas por rol: turno, muelle, aduana, atención al cliente, finanzas y dirección. Mismo dato, distinta pregunta.

- **Hecho cuando:** la revisión semanal y el comité mensual trabajan sobre estas vistas, sin hojas extraídas a mano.

### - [ ] F8.2 · Portal de cliente y autoservicio

El cliente consulta hitos, documentos, prueba de entrega y facturas, pide recogidas y abre reclamaciones en el portal, con permisos por usuario y por sede. Cada consulta resuelta en el portal es una llamada que no llega a operaciones.

- **Hecho cuando:** los clientes activos usan el portal y el volumen de consultas de estado por teléfono o correo se mide y desciende.

### - [ ] F8.3 · Análisis de causas y mejora continua

Las excepciones, reclamaciones y desviaciones de margen se agrupan por causa raíz: proveedor, ruta, documentación, embalaje, dato maestro o proceso. Cada causa repetida genera una acción de mejora con dueño y fecha, revisada en el comité de cadena.

- **Hecho cuando:** las cinco causas principales de excepción tienen acción en curso o decisión registrada de aceptarlas.

### - [ ] F8.4 · Auditoría interna y trazabilidad completa

Reconstruir cualquier envío meses después: quién cotizó, aprobó, reservó, modificó, despachó y facturó, con documentos y comunicaciones. Es la base para auditorías de cliente, de calidad y regulatorias.

- **Hecho cuando:** un expediente elegido al azar se reconstruye entero solo desde Atlas.

## Ejes transversales A y B

Tecnología, dato, personas y cambio: lo que sostiene todo lo anterior.

### Eje A · Tecnología, integraciones y dato

- **Integraciones prioritarias:** carriers y terminales (reservas, hitos, ETA), aduana, clientes (pedidos y estados), proveedores de última milla, banca y facturación, y sensores o telemática cuando apliquen.
- **Arquitectura local-first y PWA de campo:** la base con SQLite permite trabajar en muelle, almacén y ruta sin cobertura, con foto, escaneo y firma, sincronizando al recuperar conexión.
- **Calidad del dato en continuo:** controles automáticos de duplicados, campos obligatorios por fase y alertas de dato caducado —tarifas, certificados, licencias—.
- **Seguridad de la información:** accesos por rol de la Fase 0, copias, registro de actividad y protección de datos personales de consignatarios y conductores.

### Eje B · Personas, formación y gestión del cambio

- **Matriz de competencias por cargo:** qué debe saber hacer cada rol en Atlas y en el proceso, y qué formación lo cubre.
- **Formación por rol, no genérica:** tráfico aprende excepciones y cockpit; almacén, recepción y PWA; aduanas, su circuito integrado; finanzas, margen y conciliación.
- **Superusuarios por delegación:** primera línea de ayuda y canal de mejoras hacia el comité del roadmap.
- **Adopción medida:** uso real por equipo, procesos que siguen fuera del sistema y sus motivos. Un proceso que la gente evita es un defecto del proceso, no solo de la gente.

> **Regla transversal:** ninguna fase se implanta solo como software. Cada entrega incluye proceso escrito, formación del rol afectado y un indicador de adopción.

## Eje transversal C

Sostenibilidad, cumplimiento, seguridad y continuidad.

### - [ ] C.1 · Emisiones y regulación ambiental

Cálculo de emisiones por envío, modo y ruta desde la cotización, aprovechando los módulos CBAM y FuelEU existentes, e informes por cliente y por periodo. La elección modal muestra coste, tiempo y emisiones juntos, para decidir con los tres datos.

- **Hecho cuando:** todo cliente puede recibir su informe de emisiones desde Atlas sin trabajo manual.

### - [ ] C.2 · Cumplimiento aduanero, sancionador y sectorial

Control de sanciones y uso dual, mercancía peligrosa, productos regulados, licencias y origen preferencial. Los bloqueos por cumplimiento no se levantan por urgencia comercial: los levanta el responsable de cumplimiento, y queda registrado.

- **Hecho cuando:** ninguna expedición supera un control de cumplimiento sin resolución registrada.

### - [ ] C.3 · Seguridad laboral, de la carga y vial

Procedimientos de muelle, estiba y trincaje, formación de conductores, custodia de precintos y de carga de alto valor, e investigación de incidentes con la misma lógica de causa raíz de la Fase 8.

- **Hecho cuando:** todo incidente tiene expediente, causa y acción, vinculado al envío y al proveedor si aplica.

### - [ ] C.4 · Continuidad y planes de contingencia

Escenarios previstos con respuesta diseñada: huelga portuaria, cierre de aeropuerto, avería de sistema, pico de demanda, insolvencia de un carrier clave. Rutas y proveedores alternativos ya homologados, no improvisados durante la crisis.

- **Hecho cuando:** cada escenario crítico tiene plan probado al menos una vez al año en simulacro.

> **Criterio común del eje:** cumplir no es el departamento de al lado. Cada fase anterior lleva sus controles dentro del flujo; este eje pone las reglas, forma y audita.

## Implantación en cuatro horizontes

Primero el día a día, después la cadena completa. Las oleadas reutilizan la priorización anterior: el P0/P1/P2 del roadmap del operativo es la Oleada 1 y parte de la 2. Después se avanza hacia atrás (comercial, compras) y hacia delante (entrega, finanzas, cliente).

| Horizonte | Foco | Entregas principales |
| --- | --- | --- |
| 0–3 meses · Oleada 1 | El día bajo control | Fase 0 mínima (datos, estados, permisos), Shipment 360 único, excepciones, cockpit de turno, checklist documental (Fases 4–5) |
| 3–6 meses · Oleada 2 | No perder tiempo | Cotización a reserva en dos pasos, búsqueda global, comunicación en expediente, aduana integrada, prueba de entrega móvil (Fases 1, 5, 6) |
| 6–12 meses · Oleada 3 | Cadena conectada | Planificación de capacidad y consolidación, panel y evaluación de proveedores, costes y margen, facturación y conciliación, portal de cliente (Fases 2, 3, 7, 8) |
| 12–24 meses · Oleada 4 | Optimizar y escalar | Diseño de red con simulación, previsión avanzada, torre de control completa, emisiones por cliente, inversa optimizada, contingencias probadas |

### Dependencias que mandan en la secuencia

- La Fase 0 precede a todo: sin estados y datos comunes, cada integración multiplica el desorden.
- El expediente único precede a cockpit, aduana integrada, margen y portal: todos leen de él.
- El margen por expediente necesita costes de compras y de aduana dentro del expediente; por eso Finanzas llega en la Oleada 3, no antes.
- El portal se abre al cliente solo cuando hitos y documentos ya son fiables dentro; publicar datos malos destruye confianza.

## Matriz por departamento y cargo

Qué hace cada quién, en qué fase y con qué vista de Atlas.

| Departamento / cargo | Fases que lidera | Entregables clave | Su vista diaria |
| --- | --- | --- | --- |
| Dirección — Dirección general y de operaciones | 0, 8 y gobierno | Red, margen global, decisiones de inversión y de panel | Torre de control y comité mensual |
| Comercial — Comercial y KAM | 1 | Ficha cualificada, cotización, contrato y SLA, previsión | Cartera, cotizaciones y riesgo de cliente |
| Tráfico / Operaciones — Operativo, jefe de tráfico, planificador | 2, 5 | Plan de capacidad y carga, reservas, excepciones resueltas | Cockpit de turno y Shipment 360 |
| Almacén — Jefe de almacén, operario, carretillero | 4, 6 (destino) | Recepción verificada, preparación, citas de muelle, salidas probadas | Warehouse-ops y PWA de muelle |
| Aduanas y Cumplimiento — Agente / responsable de aduanas | 5 y 6 (despacho), eje C | DUA, clasificación, controles, liberaciones | Bandeja aduanera del expediente |
| Compras — Responsable de compras / procurement | 3 | Panel homologado, acuerdos, evaluación de proveedores | Panel, tarifas y puntuaciones |
| Finanzas — Administración, controller, tesorería | 7 | Margen, facturación, conciliación, cobro y riesgo | Cierres, margen y vencimientos |
| Atención al Cliente — Customer service | 5, 6, 7 (relación) | Avisos proactivos, reclamaciones, portal acompañado | Expedientes de sus clientes y alertas |
| Calidad y Mejora | 8, eje C | Causas raíz, acciones de mejora, auditorías | Análisis de excepciones y reclamaciones |
| Tecnología y Datos | 0, eje A | Integraciones, permisos, calidad del dato, soporte | Salud de integraciones y de datos |
| Personas / RR. HH. | Eje B | Competencias, formación, superusuarios, adopción | Matriz de competencias y uso por equipo |
| Conductores y repartidores | 4, 6 | Recogidas y entregas probadas, incidencias en ruta | PWA móvil de ruta |

Lectura de la matriz: liderar una fase no es hacerla en solitario; es responder de su criterio de salida ante el resto. Las fases compartidas nombran siempre un único líder.

## Indicadores por fase

Cómo se sabe, con números, si cada fase funciona.

| Fase | Indicadores principales | Señal de alarma |
| --- | --- | --- |
| 0 | Duplicados de datos maestros; tarifas caducadas en uso | Cualquier cotización con tarifa fuera de vigencia |
| 1 | Tiempo de respuesta a cotizar; conversión; margen cotizado; desviación de previsión | Cotizaciones sin ficha cualificada |
| 2 | Utilización de capacidad; envíos replanificados tarde; coste de urgencia | Capacidad descubierta el día anterior |
| 3 | Porcentaje en acuerdo marco; puntualidad y daños por proveedor; compras spot | Proveedor sin puntuación recibiendo carga |
| 4 | Diferencias declarado frente a medido; salidas bloqueadas por documento; tiempo de muelle | Salida con checklist incompleta sin autorización |
| 5 | OTIF en tránsito; excepciones por envío; tiempo de resolución; despacho a tiempo | Excepción sin responsable más de un turno |
| 6 | Entrega a la primera; prueba de entrega el mismo día; fallo de cita por causa | Entregas sin prueba al cierre del día |
| 7 | Margen real frente a cotizado; facturas rectificadas; días de cobro; reclamaciones y su plazo | Envíos cerrados sin margen calculado |
| 8 | Consultas de estado por canal; causas raíz con acción; mejoras cerradas por trimestre | Revisiones hechas con hojas fuera de Atlas |

### Señales de éxito globales

- **30 s** — Para saber qué resolver. Tiempo del operativo al abrir el cockpit hasta identificar su primera tarea.
- **0** — Datos tecleados dos veces entre cotización, reserva, aduana y factura, al cerrar la Oleada 3.
- **100 %** — De excepciones con responsable y acción, y de envíos con expediente completo y trazable.
- **1** — Sola verdad por envío, compartida por operaciones, finanzas, atención al cliente y el propio cliente.

## Riesgos, arranque y cierre

Los primeros 90 días, sin intentar hacerlo todo a la vez.

### Riesgos a vigilar

- **Dispersión:** abrir fases nuevas sin cerrar criterios de salida de las anteriores repite el problema de origen: mucha base, poco uso diario.
- **Excepciones sin dueño:** una alerta sin responsable se convierte en ruido y destruye la credibilidad del cockpit en una semana.
- **Dato maestro descuidado:** cada duplicado o tarifa caducada contamina cotización, margen y portal a la vez.
- **Portal prematuro:** mostrar al cliente datos internos poco fiables es peor que no mostrar nada todavía.
- **Cambio sin formación por rol:** implantar pantallas sin proceso ni práctica devuelve a cada equipo a sus hojas y mensajes de siempre.

### Plan de 90 días

| Días | Foco | Resultado verificable |
| --- | --- | --- |
| 1–15 | Fase 0 mínima y gobierno | Estados e hitos únicos publicados; roles y permisos activos; briefing de turno funcionando |
| 16–45 | Expediente único y excepciones | Shipment 360 completo en los envíos nuevos; 100 % de excepciones con responsable y acción |
| 46–75 | Cockpit y documental | Briefing diario sobre el cockpit; checklist por modo bloqueando salidas incompletas |
| 76–90 | Medir y ajustar | Primer cuadro de indicadores por fase publicado; causas principales de excepción con acción asignada; decisión de Oleada 2 tomada con datos |

> En una frase: Atlas Logistics deja de ser un conjunto de módulos cuando un pedido puede nacer en comercial, viajar por planificación, compras, almacén, aduana y reparto, y cerrarse en finanzas y ante el cliente, sin salir nunca de un mismo expediente.

Este roadmap conserva íntegra la priorización anterior —cockpit de turno, Shipment 360, excepciones y checklist como núcleo P0— y la sitúa dentro del proceso completo. Lo que ya existía en el repositorio sigue siendo el motor; lo que cambia es el recorrido entero que lo atraviesa.
