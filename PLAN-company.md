# PLAN-company: SEO-Watchdog como empresa autónoma (2026-12-11)

Objetivo: pasar de "agentes que corren a su hora" a una **empresa de búsqueda** con expertos por disciplina, un despachador que siempre está buscando qué hacer, un Director que audita la calidad y los resultados, y Watchdog como el único HUB para ver y aprobar todo.

Este plan se construye **sobre lo que ya existe** (scheduler, hybrid Claude-cerebro/Codex-manos, aprobaciones en Today, Auto mode por sitio, ledger de tokens, effects/measuring, crawl/collect/analyst/fixer/index/speed/answers/ai/researcher/writer). No se tira nada.

> Nota: `/home/darrkito/Multi Agents plan/SEO, GEO, AIO, AEO, SXO Explained.md` está vacío (0 bytes). Las definiciones de abajo son las de uso común en 2026; si ese archivo tenía otras, se ajustan.

---

## 1. Las disciplinas (qué optimiza cada una y cómo se mide)

| Sigla | Qué es | Dónde se gana | KPI que la mide |
|---|---|---|---|
| **SEO** | Posicionar páginas en resultados orgánicos de Google/Bing | Técnico (rastreo, índice, velocidad), contenido, enlaces internos, autoridad | Clics no-marca, posiciones top-3 de las búsquedas objetivo |
| **AEO** (Answer Engine Optimization) | Ser **la respuesta directa**: fragmento destacado, "Otras preguntas", asistentes de voz | Respuesta de 40-60 palabras bajo cada pregunta, tablas, listas, datos propios | Búsquedas donde somos el fragmento / PAA |
| **AIO** (AI Overviews Optimization) | Aparecer y ser citado en **Google AI Overviews / AI Mode** | Estar indexado, permitir snippet, contenido no genérico (guía oficial de Google, playbook §A) | Impresiones/clics "IA" del reporte de Search Console |
| **GEO** (Generative Engine Optimization) | Ser **citado/mencionado** por ChatGPT, Perplexity, Gemini, Claude, Copilot | Menciones en las fuentes que esos motores leen (directorios, reseñas, foros, prensa), entidad clara, datos únicos, no bloquear sus bots | "Share of answer": % de un set fijo de preguntas donde nos nombran |
| **SXO** (Search Experience Optimization) | Que la visita **desde búsqueda convierta**: CTR, intención correcta, velocidad, CTA | Título/meta que ganan el clic, página que responde a la intención, WhatsApp visible, CWV | CTR por búsqueda, leads de WhatsApp por visita orgánica |
| **Local SEO** | Mapa de Google y "cerca de mí" | Perfil de Google Business, reseñas, NAP consistente, páginas por ciudad reales | Posición en Maps, reseñas/mes |

Regla que sale de 8 Fases del bot de trading y aplica aquí igual: **sólo cuenta lo que se mide**. Cada disciplina tiene un número; si un experto no mueve su número en 8 semanas, pierde autonomía.

---

## 2. Organigrama

```
                        DUEÑO (tú) — aprueba en Today, decide en "Preguntas"
                                     │
                    ┌────────────────┴────────────────┐
              DIRECTOR (auditor)                 JEFE DE OPERACIONES
         calidad + resultados, veto,             (despachador / "siempre pensando")
         autonomía de cada experto               backlog, presupuesto, disparadores
                    │                                  │
   ┌────────┬───────┼───────┬────────┬────────┬────────┼─────────┬──────────┬──────────┐
 Técnico  Contenido  AEO     AIO      GEO      SXO     Local    Autoridad  Competencia  Explorador
  SEO     /keywords                                     SEO     / PR        (intel)    (R&D, mejores
                                                                                         prácticas)
                    │
              Analista de medición (¿funcionó? 28/56 días, compartido)
                    │
              Codex = manos (TODO cambio de archivos/código, vía órdenes de trabajo)
```

**Decisión de diseño (perezosa a propósito):** un experto **no es un proceso nuevo**. Es un archivo de rol (`src/agents/roles/<id>.md`: misión, KPI, reglas, qué puede proponer, qué no) + entradas de datos + el mismo `runner`. Así 11 expertos cuestan 11 archivos de texto, no 11 servicios corriendo en la Pi.

### Mapa experto → agentes que ya existen

| Experto | Ya existe | Nuevo |
|---|---|---|
| Técnico SEO | crawl, analyst, fixer, index, speed | — |
| Contenido / keywords | researcher (v2 demanda), writer, improver | refresh de posts que pierden posición |
| AEO | parte del writer (bloques de respuesta) | auditoría PAA/fragmentos por búsqueda objetivo |
| AIO | ai (reporte GSC IA semanal) | cruce: página con impresiones IA vs sin ellas → qué las diferencia |
| GEO | answers (chequeo semanal de respuestas IA), researcher sembrado por huecos IA | **set fijo de preguntas por sitio** + qué dominios citan los motores → lista de dónde conseguir mención |
| SXO | Clarity (Luvory), speed, selling-page report | CTR vs posición esperada → reescribir title/meta; recorrido a WhatsApp |
| Local | — | GBP: reseñas, posts, fotos, Q&A, NAP (Whitespark: reseñas = palanca #1) |
| Autoridad / PR | — | menciones y enlaces reales: directorios del giro, proveedores, prensa local, Wikidata. **Nunca comprados** (playbook §A) |
| Competencia | competitors, "How to win", diffs | alerta cuando un rival cambia una página que nos gana |
| Explorador (R&D) | — | lee fuentes cada semana y propone cambios al playbook |
| Medición | effects.ts, measuring.ts | resultado obligatorio en cada tarea enviada |

---

## 3. Cómo se vuelve proactivo (el "siempre pensando")

Hoy: horario fijo → el agente corre aunque no haya nada útil, y no corre cuando pasa algo importante.

Nuevo: **backlog de oportunidades + despachador + presupuesto**.

1. **Toda ejecución termina emitiendo oportunidades** a una tabla `opportunities`:
   `{site, expert, hypothesis, evidence (datos reales con fuente), kpi, expected_impact 1-5, confidence 1-5, effort 1-5, status}`.
   Sin evidencia medible → no entra (mismo principio que "no draft without a fact only the business can say").
2. **Disparadores por evento** (deterministas, sin LLM, baratos): caída de posición >3 en búsqueda con clics, página desindexada, CTR muy bajo para su posición, rival cambió página que nos gana, update de Google confirmado (ya existe `googleupdates.ts` → congela), pregunta IA donde dejamos de aparecer, reseña nueva sin responder, post nuevo con 28 días (hora de medir).
3. **Despachador** (el Jefe de Operaciones) cada 2 h en horario de baja carga: ordena el backlog por `impact × confidence / effort`, respeta presupuesto y reglas (una tarea a la vez, `nice 19`, pausa global, congelamiento por core update, autonomía por sitio) y ejecuta la siguiente. Si no hay nada que valga la pena, **no gasta**. "Siempre pensando" ≠ quemar tokens en bucle.
4. **Presupuesto de tokens** por día y por sitio/experto, leído del ledger que ya existe. Al tocar el límite de la suscripción, ya existe el "parking" de la cola.
5. El horario actual se queda como **piso** (crawl/collect/index diarios son datos; no se tocan).

---

## 4. El Director (que todo sea de nivel mundial)

Independiente de los expertos: modelo más fuerte (Opus), contexto propio, **nunca revisa su propio trabajo**.

- **Puerta de calidad antes de publicar** (cada borrador/cambio): rúbrica fija + comparación contra las 3 páginas que hoy ganan esa búsqueda (SERP real vía Serper): ¿respondemos mejor, con algo propio que ellos no tienen? Si no → regresa con lista concreta (máx. 3 rondas, como el ciclo hybrid actual) o rechaza. Sólo pasa a Today lo que el Director aprobó.
- **Standup diario** (barato: datos deterministas + 1 llamada): qué se hizo, qué se gastó, qué está bloqueado, qué necesita al dueño.
- **Junta semanal** (domingo, Opus): por experto → tareas enviadas, resultados medidos a 28/56 días vs lo prometido, tokens gastados, % aprobado a la primera. Produce el **scorecard** y decide:
  - experto con resultados medidos positivos 2 ciclos seguidos → propone subir autonomía (Manual → Auto con límites) — el dueño confirma;
  - experto que no mueve su KPI o tiene rechazos → baja a Manual y abre tarea de "por qué".
- **Auditoría aleatoria**: 1 de cada 5 cosas ya publicadas se re-audita a las 2 semanas (¿sigue siendo correcto? ¿rompió algo? ¿ES=EN?).
- **Guardián de reglas del dueño** (checklist que el Director verifica siempre): no nombrar competidores en Yume, paridad ES/EN, no afirmar specs no verificadas, producto/servicio = reportar primero, todo a `main` sin ramas, esperar 200 real antes de indexar, sólo herramientas gratuitas.

Honestidad: nadie puede garantizar "top 1 siempre". La meta operativa es: **más búsquedas objetivo en top-3 cada mes, más clics no-marca, más leads de WhatsApp, más share-of-answer en IA**. El Director reporta eso, no "posts publicados".

---

## 5. Mantenerse al día (Explorador / R&D)

Semanal, una sola llamada con búsqueda web cacheada (`research_cache`):
- Fuentes: Google Search Central blog + docs de IA, Search Engine Roundtable, Search Engine Land, Bing Webmaster blog, Whitespark, Ahrefs/Semrush estudios, papers de GEO (arXiv), changelogs de ChatGPT/Perplexity sobre búsqueda.
- Salida: **propuesta de cambio al playbook** (`knowledge/seo-playbook.md`) como diff, con fuente y fecha, clasificada: "confirmado por Google" / "estudio" / "opinión".
- El Director la revisa; el dueño ve el diff en el Hub y aprueba. Nada entra al playbook sin fuente. (Ejemplo real: el playbook ya dice que llms.txt NO cuenta para Google; el Explorador no puede reintroducir mitos.)
- Cuando algo nuevo es testeable (p. ej. "tablas comparativas suben citas IA"), se convierte en **experimento**: aplicar a N páginas, dejar N de control, medir a 28 días. Igual que las Fases del bot.

---

## 6. Modelo híbrido y tokens (enrutado)

| Trabajo | Quién | Por qué |
|---|---|---|
| Recolectar datos (GSC, Bing, crawl, SERP, CWV, disparadores) | **Código determinista** | 0 tokens |
| Director: puerta de calidad, junta semanal | **Claude Opus** | criterio, pocas llamadas |
| Expertos: analizar, decidir qué hacer, planear la orden | **Claude Sonnet** | buen criterio, más barato |
| Clasificar/etiquetar a volumen (clusters, deduplicar) | **Claude Haiku** | barato (sólo donde ya se probó que alcanza) |
| Escribir archivos, código, posts, schema, cambios de página | **Codex** (plan ChatGPT) | regla del dueño: Claude cerebro, Codex manos |

Todo en suscripción (`claude -p` con env limpio, sin API) — regla existente. El ledger ya registra tokens por agente: se añade `expert` para ver el gasto **por experto y por resultado** ("tokens por clic ganado"), que es lo que pide el video de referencia.

---

## 7. El HUB (Watchdog como front de la empresa)

Pantallas nuevas dentro del shell actual (Today / Sites / Activity / Settings):

1. **Equipo** — una tarjeta por experto: estado (trabajando / esperando / bloqueado), tarea actual, KPI con tendencia, autonomía, tokens de la semana, nota del Director.
2. **Backlog** — tablero: Idea → Aprobada → En curso → Publicada → Medida (✅/❌). Botones: subir prioridad, descartar, "hazlo ahora".
3. **Director** — standup de hoy, reporte semanal, scorecards, vetos con su porqué.
4. **Conocimiento** — propuestas del Explorador como diff con fuente; aprobar/rechazar.
5. **Gasto** — tokens por experto/sitio/resultado (sobre el ledger).
6. **Today** sigue siendo la única bandeja de "necesito tu OK". Nada nuevo pide aprobación fuera de ahí.

La "oficina visual" estilo video (agentes caminando) se salta: no agrega información que la pantalla Equipo no dé. Se añade sólo si se pide.

---

## 8. Fases de entrega (cada ticket a Codex, Claude verifica)

| Fase | Entregable | Hecho cuando |
|---|---|---|
| **C0 Cimientos** (1 sem) | `src/agents/roles/*.md` (11 roles), tabla `opportunities`, columna `expert` en ledger y runs, cada agente actual emite oportunidades | tests pasan; el backlog se llena con datos reales en 1 ciclo diario |
| **C1 Despachador** (1 sem) | disparadores por evento, ranking ICE, presupuesto diario, ejecución en huecos libres | 7 días corriendo: ≥1 tarea por evento real, 0 corridas sin oportunidad, gasto ≤ presupuesto |
| **C2 Director** (1 sem) | puerta de calidad vs top-3 SERP, standup, junta semanal, scorecards, auditoría aleatoria, checklist de reglas | 100% de lo que llega a Today pasó por el Director; primer reporte semanal entregado |
| **C3 Expertos nuevos** (2 sem) | GEO (set de preguntas + fuentes citadas), SXO (CTR vs posición, recorrido WhatsApp), Local (GBP/reseñas — necesita acceso), Autoridad/PR (lista de menciones reales a conseguir), Explorador | cada uno produjo ≥3 oportunidades con evidencia por sitio |
| **C4 Hub** (1-2 sem) | pantallas Equipo, Backlog, Director, Conocimiento, Gasto | se ve todo desde el teléfono; nada requiere terminal |
| **C5 Medición y autonomía** (semanas 4 y 8) | resultados medidos, primeras subidas/bajadas de autonomía | decisión del dueño con números |

Orden: C0 → C1 → C2 antes de añadir expertos (sin Director, más expertos = más ruido).

---

## 9. Lo que necesito del dueño

1. **Presupuesto**: ¿cuántas horas/tokens de suscripción al día puede usar la empresa? (Claude y Codex por separado.)
2. **Prioridad de sitios**: ¿orden? (propuesta: Yume, Luvory, Vexon, Dizayn/dizaynseo, blockchains.click).
3. **Accesos**: Google Business Profile de cada negocio (para Local), Clarity en los sitios que no lo tienen, Vexon en GSC/Bing (pendiente desde octubre), login de Bing del perfil expirado.
4. **Autonomía inicial**: todos empiezan en Manual (como hoy) — ¿de acuerdo?
5. **Datos de pago**: Serper free alcanza para la puerta de calidad a este volumen; si no, ¿se permite pagar SERP API? (regla actual: sólo gratis.)
6. **Fuentes del Explorador**: ¿alguna que quieras sí o sí (canales, newsletters, HeyTony)?
