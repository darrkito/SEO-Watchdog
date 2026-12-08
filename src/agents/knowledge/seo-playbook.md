# Playbook de SEO, búsqueda con IA y SEO local (revisado 2026-12-08)

Fuentes, de mayor a menor peso: (1) la guía oficial de Google para funciones de IA (developers.google.com/search/docs/fundamentals/ai-optimization-guide, 2026-12); (2) lo que hemos medido en nuestros sitios; (3) el libro "Get Found" (HeyTony); (4) Whitespark "2026 Local Search Ranking Factors" (encuesta a expertos: opinión informada, no ley). Si chocan, gana la de más arriba.

## A. Lo que dice Google hoy

- Lo que más pesa es contenido **no genérico**: experiencia y datos de primera mano que no están en otras páginas.
- **No existe una longitud ideal.** No hace falta partir el texto en trozos ni escribir distinto para la IA.
- llms.txt y marcado "especial para IA" no cuentan. Los datos estructurados no son requisito; si se usan, marcan solo lo que se ve en la página. Los resultados enriquecidos de FAQ ya no existen: una FAQ solo sirve si le sirve a quien lee.
- Crear una página por cada variación de una búsqueda es **abuso de contenido a escala** (spam).
- Las menciones falsas o compradas no ayudan.
- Para salir en AI Overviews y AI Mode la página solo necesita estar indexada y permitir fragmento (sin `nosnippet`). En otros asistentes: no bloquear OAI-SearchBot, Claude-SearchBot ni PerplexityBot.

## B. Contenido

- **Empieza por la necesidad:** qué quiere saber o decidir quien busca. Responde primero y explica después.
- **Di algo que solo este negocio puede decir:** precio o rango, cuánto tarda, cómo es el proceso, qué no incluye, límites, casos y fotos propias, preguntas reales de clientes. Si no hay nada propio que aportar, es mejor no publicar.
- **Sin relleno:** una idea se dice una vez (no en la introducción, la FAQ y el cierre). Un texto más corto y completo es mejor.
- **Una página por necesidad:** si ya tenemos una página que recibe impresiones para esa búsqueda, se mejora esa; no se crea otra que compita.
- La búsqueda principal va de forma natural en title, H1, URL y meta description. No repetirla a propósito.
- Preferir búsquedas específicas (3 o más palabras, con intención o ciudad). Una pregunta de un cliente (WhatsApp, correo, ventas) es el mejor tema.
- **Los posts empujan las páginas que venden:** cada post enlaza al menos una vez a la página de producto o servicio con ancla descriptiva.
- Cifras, normas y comparaciones solo con una fuente primaria que se abrió.

## C. Etiquetas y estructura

- **Title:** ~60 caracteres (por truncamiento y clics, no por ranking), lo importante al inicio, único.
- **Meta description:** 80 a ~156 caracteres, única, que diga qué encontrará la persona; Google a veces la reescribe.
- **URL:** corta y clara, en subdirectorios (`/blog/`, `/productos/`, `/servicios/`). No cambiar una URL que ya existe.
- **H1:** uno por página. **H2** que digan de qué trata la sección, a menudo como la pregunta del cliente.
- **Anclas:** descriptivas, de 1 a 5 palabras; nunca "haz clic aquí".
- **Enlaces internos:** dentro del texto, al menos 3 y uno a producto o servicio. Ninguna página importante sin enlaces que lleguen a ella.
- **Imágenes:** las que expliquen algo; propias antes que de banco; WebP, menos de 250 KB, con alt descriptivo.
- **Páginas de producto:** H1 y title con el nombre que la gente busca; descripción original; arriba foto, nombre, precio y comprar.
- **Categorías:** H1 específico; el contenido va debajo de la cuadrícula de productos.
- **Páginas de servicio:** una por servicio, con qué es, para quién, proceso, costo o rango, cuánto tarda, qué lo distingue, prueba social y llamada a la acción.
- **Técnico:** velocidad y Core Web Vitals reales, móvil, texto visible en el HTML sin ejecutar JavaScript, sitemap, robots.txt, canónicas, sin enlaces rotos.

## D. Antes de tocar algo que ya existe

- **Página que gana** (clics, buena posición): no se toca; se enlaza.
- **Muchas impresiones y pocos clics:** solo title y description.
- **Posición 11 a 20:** agregar la información que falta y enlaces internos.
- Después de un cambio, **6 semanas sin volver a tocarla**, o no se puede saber qué funcionó.
- No cambiar la fecha sin un cambio real.
- Si baja: no revertir antes de 6 semanas ni durante una actualización de Google (status.search.google.com); primero comparar contra páginas que no se tocaron en las mismas fechas.
- Medido en nuestros sitios (2026-12, ventana corta y con una actualización de Google en medio): las reescrituras alargaron los posts entre 1.5 y 2.3 veces; de 18 con tráfico suficiente, solo 2 superaron a las páginas no tocadas. **Reescribir y alargar no mejoró nada medible.**

## E. SEO local (libro + Whitespark 2026)

**Dónde se aparece:** el *Map Pack* (3 negocios con mapa) y los resultados orgánicos. Hay que estar en ambos.

**Map Pack, factores mejor calificados:** categoría principal de Google Business Profile (GBP), cercanía a quien busca, palabras clave en el nombre real del negocio, dirección física en la ciudad buscada, abierto al momento de buscar, calificaciones de 4 a 5, categorías adicionales, cantidad de reseñas con texto, pin bien colocado.

**Orgánico local:** página dedicada por servicio, relevancia geográfica (ciudad o colonia) en el contenido, enlaces de calidad y del sector, enlazado interno, sitio enfocado en un nicho.

**Visibilidad en IA:** presencia en listas "lo mejor de" hechas por terceros, página dedicada por servicio, menciones en blogs, prensa y eventos, reseñas en más de un sitio, no bloquear rastreadores de búsqueda, contenido fácil de escanear. Los posts de relleno para "autoridad temática" no ayudan y canibalizan.

**Reseñas:** pesan la recencia y la constancia. Responderlas. Nunca comprarlas, inventarlas ni filtrar a quién se le piden.

**GBP:** categoría correcta, servicios, horarios reales, descripción sin relleno, teléfono, sitio, fotos. Importar el perfil a Bing Places. Riesgos de suspensión: oficina virtual o PO box, reseñas falsas, relleno de palabras clave en el nombre.

**NAP:** nombre, dirección y teléfono idénticos en todas partes.

## F. Reglas para los agentes

1. Antes de proponer un tema: comprobar intención y que ninguna página nuestra ya cubra esa necesidad (si la cubre, se fusiona).
2. Antes de escribir: tener al menos un dato propio del negocio que aporte algo.
3. Local: ciudad o colonia donde sea verdad, y página por servicio.
4. **Nunca** inventar reseñas, cifras, listas "lo mejor de", precios ni resultados de clientes.
5. Medir contra páginas no tocadas, en clics y contactos (WhatsApp), no en posts publicados.

## G. Lecciones operativas

1. **Un dato de negocio vive en un solo lugar del repo** (precio, ubicación, garantía, plazo, teléfono). El contenido nuevo lo copia de ahí. Si cambia, se actualiza en todo lo derivado (FAQ, JSON-LD, gemelos .md, llms.txt, posts que lo citan).
2. **Lo que el dueño llama "hipótesis" no se amplía:** se publica tal cual, sin variantes ni descuentos.
3. **Cambiar el negocio propio no cambia los datos de los clientes:** un caso de éxito conserva la ubicación y los resultados reales de ese cliente.
4. **Subir a main no es estar en vivo.** Algunos sitios publican desde otro panel (Luvory: Lovable).
5. **Sitios con generador de páginas** (Dizayn SEO): editar solo las fuentes en `_src/`; nunca el HTML generado ni los gemelos markdown, el sitemap o llms.txt.
6. **Donde el dueño no vende, no se escribe.** El brief de cada sitio manda sobre estas reglas: mercado, idioma y oferta aprobados.
