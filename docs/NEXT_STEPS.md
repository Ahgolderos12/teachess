# Próximos pasos

Última actualización: 2026-12-30 (PR #1-#5 fusionados en `main`; análisis en paralelo, rediseño y entrenamiento en la PR #6).

## Dónde estamos

- **Todo está en `main`**: Fase 1, Fase 2 (coach por MCP y por API), aplicación web (`uv run teachess serve`, ver `docs/WEB_PLAN.md`) y Teacher.
- 308 tests de backend pasan (en Linux, 4 omitidos) y 32 de frontend, igual que `ruff` y la compilación web (2026-12-30).
- **Clasificación por probabilidad de victoria implementada** (2026-11-25). La base local se migró a la versión 2 del esquema: con tus 10 partidas, errores graves 19 → 7, errores 56 → 9, imprecisiones 33 → 27 (igual que la simulación). Un `analyze --reanalyze --depth 14` desde caché da exactamente lo mismo que la migración.
- Probado de punta a punta con Stockfish real usando un archivo PGN local.
- **Chess.com probado con datos reales** (2026-10-28, Mac personal, usuario `ahgolderos`): 10 partidas importadas, reimportar no duplica, color/rival/resultado coinciden con la API, análisis a profundidad 14 en ~1 min. Falta comparar los errores graves con el análisis de Chess.com.
- **Lichess sigue sin probar con datos reales.** Desde el equipo de trabajo no había conexión con las APIs (error SSL de la red corporativa).

## Casillas en rojo (2027-01-02)

- [x] Clic derecho sobre una casilla la marca en rojo, como en Chess.com, en todos los tableros. Versión web 48.

## Progreso: dos cifras mal (2027-01-02)

- [x] La duración de las partidas: en las antiguas de Chess.com (1316 de 1492 del usuario) la posición final de su PGN dice que es la jugada 1, 2 o 3. El número sale ahora de las jugadas. Las diarias de 1, 3 y 7 días ya se distinguen. Versión web 45.
- [x] Simplificar Progreso como en la maqueta que eligió (decisiones en `CLAUDE.md`). Versión web 47.
- [ ] Su opinión con sus partidas.

## Aperturas en el iPhone: flecha gigante (2027-01-02)

- [x] La flecha de cada fila no tenía tamaño y Safari la hacía de casi 340 px. Reproducido y corregido con WebKit; las 14 pantallas, medidas también en WebKit a tamaño de móvil y ordenador. De lo que borró la PR 84 no falta ningún otro estilo. Versión web 52.

## Aperturas: tablero gigante (2027-01-02)

- [x] Al quitar de Partidas la partida para repasar se borraron estilos que también usaba Aperturas, y su tablero llenaba la pantalla. Ahora Aperturas tiene los suyos (`.opening-highlight`) y un test los vigila. Versión web 44.

## Correcciones sobre la maqueta (2027-01-02)

- [x] Las 29 del usuario (decisiones en `CLAUDE.md`). Versión web 43.
- [ ] Que las pruebe en su PC y en su móvil, sobre todo el tablero del móvil y las animaciones.

## Tablero de análisis y editor (2027-01-02)

- [x] Sección «Tablero»: analizar desde cualquier posición y montar una a mano. Decisiones en `CLAUDE.md`. Versión web 38.
- [ ] Que el usuario lo pruebe en su PC y en su móvil.

## Inicio: cómo estás jugando y ELO por áreas (2027-01-02)

- [x] ELO estimado, últimas 30 partidas y ELO por áreas en Inicio. Decisiones en `CLAUDE.md`. Probado con una copia de las partidas del usuario. Versión web 37.
- [ ] Que el usuario diga si las notas de cada área le cuadran (constantes en `patterns/skills.py`).

## Análisis animado (2027-01-02)

- [x] Abrir una partida sin analizar la juega en el tablero mientras Stockfish la analiza (decisiones en `CLAUDE.md`). Probado con Stockfish real en el servidor local y en la versión web, en ordenador y móvil, con partidas simuladas.
- [ ] Falta la opinión del usuario: ritmo y paradas (`web/src/replay.ts`).
- Importar (página, ↻ o aviso de partida nueva) abre la partida y la juega en el tablero (pedido por el usuario, que no llegaba a ver la animación). Falta su opinión.

## ELO ganado o perdido en el análisis (2027-01-02)

- [x] El mismo triángulo de Partidas, junto al ELO del jugador en el análisis. Versión web 27; en la 29, también cuenta el ELO que dicen las partidas no evaluadas.

## Sonidos y jugadas brillantes (2027-01-02)

- [x] Sonidos nuevos de las jugadas y destello con campanillas en las brillantes. Decisiones en `CLAUDE.md`. Versión web 25.
- [x] Le gusta el de las brillantes. Los demás son ahora grabaciones de licencia libre. Versión web 32.
- [x] Cargar sonidos propios en Ajustes, solo en ese navegador. Versión web 34.
- [x] Golpes de madera grave, elegidos por el usuario entre dos muestras. Versión web 36.
- [x] Tras oírlos puestos, prefirió los secos. Versión web 43.
- [ ] Sonido en el iPhone, también en silencio. Versión web 50; falta que el usuario lo pruebe.
- [x] El sonido vuelve a estar encendido en todos los dispositivos. Versión web 53.
- [ ] Que el usuario cargue los suyos y diga si le vale así.

## Pegar una partida recién jugada (2027-01-02)

- [x] «Pegar partida» con el PGN copiado de Chess.com, y el enlace en espera. Decisiones en `CLAUDE.md`. Versión web 24.
- [ ] Que el usuario lo pruebe en su móvil con una partida recién acabada.

## Previsualización de Partidas (2027-01-02)

- [x] El tablero de cada partida (en Partidas y en Inicio) es el final, con la insignia de la última jugada más pequeña. Versión web 23.

## Filtros, favoritas, enlace y lección (2027-01-01)

- [x] Filtros de Partidas, favoritas, compartir el análisis con un enlace y una lección por partida. Decisiones en `CLAUDE.md`. Versión web 20.
- [ ] Que el usuario lo vea con sus partidas y pruebe un enlace en un móvil real.

## Aperturas (2027-01-01)

- [x] Rediseño, sin repetidas y con los nombres en español. Decisiones en `CLAUDE.md`.
- [ ] Que el usuario lo vea con sus partidas.
- [x] Árbol de aperturas, «Paso a paso» y «Mapa» con un tablero en cada casilla.
- [ ] Que el usuario diga si el mapa se entiende sin saber notación.

## Fallos vistos con las partidas del usuario (2027-01-01)

- [x] Un solo «Ahgolderos», patrones con las partidas recientes, cifras de Progreso con su rango y nada tapado en el móvil ni en ventanas medianas. Decisiones en `CLAUDE.md`.
- [ ] Que el usuario lo vea en su móvil.

## Metas, comparación y Ajustes (2027-01-01)

- [x] «Tu semana» y «Tu meta» en Inicio, últimos 3 meses y sesiones en Progreso, Ajustes a dos columnas. Decisiones en `CLAUDE.md`. Versión web 19 (compara con la última etapa jugada si hubo un parón; cada precisión se calcula una vez).
- [ ] Que el usuario lo vea con sus partidas.

## Personalizar el aspecto (2027-01-01)

- [x] Fondo, tablero, piezas, diseño y color de las flechas a elegir en Ajustes, y fondo de entrada que no es blanco. Decisiones en `CLAUDE.md`.
- [x] Aprobado por el usuario; en la versión web 14.
- [ ] Que lo vea y decidir si quiere también un tema oscuro.

## Inicio con el perfil del jugador (2027-01-01)

- [x] Hecho y probado en Chromium, ordenador y tamaño móvil, con partidas inventadas. Decisiones en `CLAUDE.md`.
- [x] Aprobado por el usuario; en la versión web 11.
- [ ] Que lo vea con sus partidas.
- Comentarios del usuario sobre las capturas (PR 50, web versión 12): apertura, ritmo y fecha se distinguen por su aspecto en Inicio y en Partidas, y «Últimas partidas» de Inicio deja fuera las no evaluadas si no las cuenta. El resto de Inicio ya lo respetaba.
- Las no evaluadas no cuentan de entrada (pedido por el usuario el 2027-01-01); quien ya tocó sus Ajustes conserva lo que eligió.
- De su Notion (2027-01-01): filtro «Evaluadas» en Partidas en lugar de «No evaluadas», y ritmo, fecha y color en el análisis con el diseño de Partidas.

## Aviso para instalar en el móvil (2027-01-01)

- [x] Hecho y probado en Chromium con tamaño de iPhone y de Android. Decisiones en `CLAUDE.md`.
- [ ] Publicarlo y probar la instalación en un iPhone y un Android de verdad.

## Insignias en Progreso (2027-01-01)

- [x] «Tus insignias de cada mes» en Progreso. Decisiones en `CLAUDE.md`.
- [ ] Que el usuario la vea con sus partidas y publicar la versión web.

## Parecerse al análisis de Chess.com (2027-01-01)

- [x] Límites de error de Chess.com, «Genial» al castigar un error, precisión y ELO de la partida ajustados con datos reales. Decisiones en `CLAUDE.md`.
- [x] ELO de la partida: una victoria ya no tapa una partida llena de errores (1050 → 250 en la que señaló el usuario).
- [x] ELO de la partida: las jugadas hechas con la partida ya perdida no cuentan (1150 → 250 contra michailfisch, como Chess.com).
- [ ] Que el usuario diga si ahora cuadra. Con más capturas de revisiones se afina el ELO de la partida.

## Ajustes y partidas no evaluadas (2027-01-01)

- [x] Página de Ajustes y opción para no contar las partidas no evaluadas. Decisiones en `CLAUDE.md`.
- [ ] Que el usuario diga si echa en falta algún ajuste.

## Barra flotante de cristal en el móvil (2026-12-31)

- [x] Hecha y probada en Chromium con tamaño de iPhone. Decisiones en `CLAUDE.md`.
- [ ] Publicarla y que el usuario la vea en su iPhone (Safari, con y sin la barra del navegador).

## Todas las partidas, no solo 50 (2026-12-31)

- [x] El historial entero se descarga y analiza en segundo plano, en el PC y en la versión web. Decisiones en `CLAUDE.md`.
- [ ] Comprobarlo con el historial real del usuario y publicar la versión web.

## Análisis en una sola pantalla (2026-12-31)

- [x] Notas del usuario en Notion y sus comentarios sobre la muestra, en `claude/project-thread-ekzmsm`. Decisiones en `CLAUDE.md`.
- [x] Pidió subirlo el 2026-12-31. Se junta en `claude/project-thread-thdtvr` y se publica en la web.
- [x] Calibrar `scoring.game_rating` con la puntuación que le da Chess.com (dos partidas, 2027-01-01).

## Partidas, Aperturas y carga instantánea (2026-12-30)

- [x] Partidas y Aperturas rediseñadas, tablas ordenables, secciones cargadas de antemano y logo reducido. Decisiones en `CLAUDE.md`.
- [x] Aprobadas y fusionadas en `claude/project-thread-thdtvr` (PR #27).
- [ ] Comprobar los tiempos en el PC del usuario, con sus partidas.
- [x] El mismo repaso a Progreso, Hoy y Teacher (decisiones en `CLAUDE.md`).
- [x] Aprobadas y fusionadas (PR #29).

## Versión web sin servidor para los amigos (2026-12-30, en la PR #10)

- [x] El programa entero corre en el navegador (`npm run build:browser`, `src/teachess/browser.py`, `web/src/local/`). Probado en Chromium, escritorio y tamaño móvil, con Chess.com simulado.
- [x] Chess.com y Lichess dejan descargar partidas desde otra página: comprobado con `fetch` en el PC del usuario (falta repetirlo desde una dirección pública).
- [ ] Que el usuario la vea; probarla en un móvil de verdad y en Safari y Firefox.
- [x] Publicada el 2026-12-30 en https://ahgolderos12.github.io/teachess/ (aprobado por el usuario). Para publicar una versión nueva: probarla y subir el número de `packaging/web-release.txt`. El entorno `github-pages` permite `main` y `claude/project-thread-thdtvr`; otra rama necesita su regla.
- [ ] Probarla en un iPhone de verdad y con partidas reales de Chess.com y Lichess.
- [x] Chat del Teacher con la IA gratuita, cada persona con su cuenta de OpenRouter (2026-12-31). Probado en Chromium con un OpenRouter simulado.
- [x] OpenRouter admite llamadas desde cualquier página web (CORS `*`, comprobado el 2026-12-31 desde el PC del usuario, sin clave).
- [ ] Probar ese chat una vez en la página publicada, con una cuenta real.
- El instalador de Windows queda guardado, sin probar en un Windows.

## Rediseño «Verde torneo» (terminado, en la PR #6)

- [x] Análisis en paralelo (`TEACHESS_WORKERS`): unas 5 veces más rápido en el equipo Windows.
- [x] Base: colores, fuente, menú, tablero y piezas propias en toda la web.
- [x] Pantalla **Hoy** con ejercicios de tus propios errores.
- [x] **Insignias** en cada jugada (tablero, lista, detalle y resumen por partida) y **motor** a profundidad 18 con segunda mejor jugada; las partidas antiguas se rehacen solas al sincronizar. Copia previa de la base en `data/teachess.antes-v4.sqlite` (se puede borrar cuando todo esté comprobado).
- [x] Partidas, Una partida, Progreso y Profesor con el diseño de la maqueta.
- [x] **Explicación de cada fallo** (`engine/explain.py`): qué permite la jugada o qué dejaba pasar.
- [x] **Repetición espaciada**: los ejercicios fallados vuelven a los 2, 7 y 21 días.
- [x] Precisión y ELO de los dos jugadores en Partidas y en el análisis, material (piezas capturadas y ventaja) en cada posición, y ↑/↓ para ir al inicio y al final. Precisión recalibrada con la de Chess.com (antes salía unos 15 puntos alta).

## Plan acordado con el usuario (2026-12-30)

Cuatro hilos, cada uno con su rama y su PR. La lista viva está en la página «Teachess» de Notion.

1. **[Hecho el 2026-12-30, en la PR #6]** **Pantalla de análisis y Partidas** (`web/src/pages/GamePage.tsx`, `GamesPage.tsx`): quitar el bloque de texto de la jugada (quita sitio a la lista de jugadas y explica poco); llevar la probabilidad de ganar a otro sitio; botón «Mejor» que señale la mejor jugada en el tablero, como en Chess.com; frase resumen de la partida (error decisivo y precisión frente a la media del jugador); «Practicar esta partida»; buscar y ordenar por rival, apertura, precisión o ELO. Decisiones en `CLAUDE.md`. Falta que el usuario lo pruebe y diga si la probabilidad de ganar está bien en la franja junto al tablero.
2. **Analizador** (`engine/`): más motivos (clavadas, descubiertas, peones débiles, cambios malos) y datos para dibujarlos en el tablero, como en Chessigma; libro de aperturas con la jugada en que se sale; doble comprobación de las jugadas dudosas; errores al nivel del jugador.
   **[Hecho el 2026-12-30, en la PR #6]**: ver «Analizador» abajo.
3. **Teacher**: presente desde Hoy, con icono propio y minimizable a un botón en todas las pantallas; integrado por API para cualquiera que abra la web (sustituye a la terminal); «¿Qué estabas pensando?» con memoria.
4. **Nube y amigos**: publicar la web, y una cuenta por persona con los datos separados.

El dibujo en el tablero del hilo 2 va después del hilo 1 (tocan los mismos archivos), y abrir el Teacher a los amigos necesita antes las cuentas del hilo 4 para limitar el gasto. Por decidir: cómo se paga la IA y dónde se publica.

## Rediseño del análisis de partida (2026-12-30)

- [x] Cabecera, historia en tres partes, relojes, gráfica e insignias junto al tablero, estadísticas, Aperturas y menú minimizable.
- [ ] Que el usuario dé el visto bueno al diseño (se le enseñó una muestra interactiva) y lo pruebe con sus partidas.
- [ ] La versión que funcione solo en el navegador tiene que portar `story.py`, `insights.py` y `openings.py`.

## Tablero y variantes (2026-12-30, lista del usuario en Notion)

- [x] Flechas del jugador en amarillo, movimientos posibles en todos los tableros, secuencia completa en «¿Por qué?», flecha constante de la mejor jugada y variantes en la lista de jugadas. Decisiones en `CLAUDE.md`.
- [x] Clavadas y demás dibujadas como en Chessigma, con sus seis capturas de referencia (2026-12-31).
- [x] Flechas con diseño propio, «Estela», en lugar de las de Chessigma; también las que dibuja el jugador (2027-01-01).
- [ ] Que el usuario lo pruebe con sus partidas.

## Análisis rápido (hilo 4, primer paso)

- [x] Primera pasada en segundos y afinado a profundidad completa en segundo plano (cifras en `CLAUDE.md`).
- [ ] Que el usuario lo pruebe en su PC con sus partidas.
- [x] Cómo lo prueban los amigos: cada uno se lo descarga (instalador de Windows, `packaging/`). Oracle falló al registrarse y el usuario no quiere que su PC sea un servidor (2026-12-30).
- [x] Licencia GPL v3 o posterior y permiso del usuario para publicar la descarga cuando el instalador pase la prueba en GitHub (2026-12-30). Falta la prueba: después, etiqueta `v0.1.0`.
- [ ] Publicar la descarga (etiqueta `v…`), con el visto bueno del usuario. Después: avisar dentro del programa cuando haya versión nueva.
- [x] Cuentas con contraseña, invitaciones y datos separados (decisiones en `CLAUDE.md`).
- [ ] Si se retoma Oracle, publicarlo allí, con el visto bueno del usuario: servidor, dominio con https, Stockfish para ARM, copias de seguridad automáticas y `TEACHESS_WORKERS=2`.
- Botón de opiniones: descartado por el usuario (2027-01-01).
- [ ] Teacher con IA para los amigos: programado con OpenRouter en el instalador, cada uno con su cuenta gratuita (decisiones en `CLAUDE.md`). Probado con una cuenta real: responde en 5-7 s, pero mete algún dato falso; sirve de respaldo. El usuario también la quiere para él: selector en la página Teacher.

## Analizador (hilo 2)

- [x] Más motivos en las explicaciones. En las 50 partidas reales, la frase genérica pasa de 94 a 55 de 370 fallos; en tus fallos, de 46 a 30 de 183, y en tus errores de 20 puntos o más, de 7 a 6 de 84.
- [x] Datos de dibujo en `explanation.marks` y sus tipos en `web/src/types.ts`.
- [x] Libro de aperturas, insignia «De libro» y jugada en que se sale (`book` en `GET /api/games/{id}`).
- [x] Repaso de jugadas dudosas: medido y descartado (cifras en `CLAUDE.md`).
- [x] Teacher en toda la web, «¿Qué estabas pensando?» y memoria editable (decisiones en `CLAUDE.md`). Falta que el usuario lo pruebe con sus partidas.
- [x] Escribirle libremente al Teacher en la web, también en Windows, con el Claude Code del usuario y su plan (decisiones en `CLAUDE.md`).
- [x] Pintar en el tablero los `marks` (botón «¿Por qué?») y enseñar la salida del libro en la lista de jugadas. En los ejercicios, desde la primera pantalla. Falta que el usuario lo pruebe con sus partidas.
- [x] El análisis dibuja solo la clavada, el ataque doble y demás que crea cada jugada (`engine/created.py`). Falta que el usuario lo pruebe. La versión que funcione solo en el navegador tiene que portarlo.
- [x] «Errores a tu nivel» (`engine/level.py`, decisiones en `CLAUDE.md`): etiquetas en la partida y en los ejercicios, y Hoy empieza por los que podías ver.
- [x] El nivel también en los fallos del rival, e insignia «Astuta» (Tricky, `!?`). Falta ver cuántas salen en las partidas del usuario.
- [ ] Ajustar los límites de «Errores a tu nivel» cuando el usuario lo pruebe con sus partidas (en el repositorio solo hay 47 fallos suyos de muestra).

## Partidas importadas a mano

- [x] Una partida en la que juega tu cuenta es siempre tuya; si aun así sale mal, en la propia partida se cambia de jugador o se elimina. No se duplica cuando Chess.com la publica (decisiones en `CLAUDE.md`).
- [x] Las partidas recién jugadas se buscan también en las otras listas oficiales de Chess.com, porque el archivo mensual tarda en incluirlas (2026-12-30, detalle en `CLAUDE.md`, «Fuentes de datos»). Si aun así falta alguna, es que ninguna lista la tiene todavía.

## ELO ganado o perdido

- [x] Triángulo verde o rojo con los puntos en Partidas (decisiones en `CLAUDE.md`). Falta comprobarlo con las partidas reales del usuario.

## Puesta en marcha en otro equipo

```
git clone https://github.com/Ahgolderos12/teachess.git
cd teachess
uv sync
copy .env.example .env
```

Después, rellenar en `.env` al menos `STOCKFISH_PATH` (ruta al binario de Stockfish) y `CHESSCOM_USER`. El `.env` y la base de datos `data/teachess.sqlite` no están en git, así que no viajan entre equipos: en un equipo nuevo hay que volver a crear el `.env` y a importar las partidas.

## 1. Probar con mis partidas reales de Chess.com

```
uv run teachess import --platform chesscom --max-games 10
uv run teachess analyze --user <usuario> --depth 14
uv run teachess report --user <usuario>
uv run teachess report --game <id>
```

- Si las tildes se ven mal en Git Bash: `export PYTHONIOENCODING=utf-8`, o usar PowerShell.

Comprobar:
- Que color, rival, resultado y fecha de cada partida sean correctos.
- Que los errores graves tengan sentido comparados con el análisis de Chess.com o Lichess. Los umbrales son distintos, pero los errores grandes deben coincidir.
- Que reimportar no duplique partidas (debe mostrar `ya importadas: N`).
- Si falla el parseo de la respuesta de Chess.com (por ejemplo, un `KeyError`), revisar `src/teachess/ingest/chesscom.py`: es la parte menos probada.

## 2. Cerrar la Fase 1

- [x] Prueba real con Chess.com correcta (falta Lichess, opcional).
- [x] Clasificar errores por probabilidad de victoria (`engine/scoring.py`, esquema v2 con `win_loss`, columnas «Pérdida %» y «Pérdida cp» en el informe por partida).
- [x] Comparado con Chess.com en la partida #6 (2026-11-25), ver abajo.
- [x] Fusionada en `main` (PR #1).

### Comparación con Chess.com (partida #6)

| Jugada | Chess.com | Teachess | Pérdida % |
|---|---|---|---|
| 7 | imprecisión | imprecisión | 12,4 |
| 10 | error | imprecisión | 15,9 |
| 11 | error grave | error grave | 46,9 |
| 12 | imprecisión | — | 7,9 |
| 13 | error | imprecisión | 12,7 |
| 15 | error | — | 8,4 |
| 23 | error grave | imprecisión | 16,9 |
| 27 | imprecisión | — | 4,1 |
| 29 | imprecisión | — | 5,6 |
| 40 | imprecisión | imprecisión | 10,2 |
| 43 | error | error | 20,3 |
| 53 | oportunidad perdida | error grave | 33,9 |
| 68 | error grave | error grave | 43,2 |

- Todo lo que marca Teachess lo marca también Chess.com (ningún falso positivo), y los errores decisivos (11, 53, 68) coinciden.
- Teachess es más indulgente: no marca 4 jugadas pequeñas (4-8 %) en posiciones ya perdidas (−3,4 a −5), y baja un nivel 10, 13 y 23.
- Chess.com usa umbrales de «puntos esperados» que equivalen más o menos a la mitad (≈ 5/10/20) y un modelo que depende del rating. Con 5/10/20 en las 10 partidas: graves 16, errores 27, imprecisiones 36. En la partida #6 no mejora el acuerdo (6 de 12 frente a 5 de 12): sube unas jugadas y pasa de largo otras.
- La 23 (−2,7 → −5,9) es la mayor discrepancia: probablemente es la evaluación de Chess.com, no el umbral.
- **Sin decidir**: mantener 10/20/30 (más humano y coherente con el principio de no castigar posiciones decididas) o bajar a 5/10/20 (más parecido a Chess.com). Es un cambio de tres constantes en `engine/scoring.py` y una reclasificación sin motor.

Opcional, propuesto y sin decidir: mostrar en el informe la profundidad de la refutación de cada error (principio «Juzgar con criterio humano» de `CLAUDE.md`).

## 3. Fase 2: coach conversacional sobre una partida

**Implementada y fusionada en `main`** (PR #2). 83 tests (sin llamadas a la API), `ruff` y `mypy` sin errores. Plan, decisiones y coste estimado en `docs/PHASE_2_PLAN.md`.

Dos vías:
- **Claude Code + servidor MCP (coste 0, la elegida)**: probada de punta a punta con el cliente MCP oficial, tu base de datos y Stockfish real. Falta probarla dentro de Claude Code: abrir Claude Code en esta carpeta, aprobar el servidor `teachess` y escribir `/mcp__teachess__coach 6`.
- **`teachess coach` por API (de pago)**: lista para cuando haya más usuarios; sin probar con la API real (no se gasta sin permiso).

Falta:
- [ ] Primera sesión real con `/mcp__teachess__coach 6` en Claude Code: comprobar que no inventa jugadas, que usa `evaluate_move` en las preguntas «¿y si…?» y que pasa el `game_id`.
- [ ] Ajustar el prompt (`coach/prompts.py`) según esa prueba.

## 4. Aplicación web

Implementada y verificada en Chrome (headless) con tu base de datos real y Stockfish: partidas, importación con análisis, partida (tablero, teclado, gráfica, momentos críticos, explorador con arrastre real), informe, chat del coach (con un cliente falso, sin API), modo claro/oscuro y móvil. Sin errores de consola.

Falta:
- [ ] Usarla tú: `cd web && npm install && npm run build`, después `uv run teachess serve`.

Ideas para después (sin decidir): mostrar en la web la profundidad de la refutación de cada error, filtros por apertura y ritmo, gráfica de evolución del ACPL, y la memoria del jugador (Fase 3).

## 5. Teacher: profesor proactivo (siguiente gran bloque)

El usuario quiere que la app deje de ser un analizador más: una pestaña **Teacher** con
Claude Code (MCP) que abre la lección solo a partir de las estadísticas, importación
automática de Chess.com y una pestaña de **estadísticas masivas** con muchas más métricas.
Ideas, arquitectura y orden en `docs/TEACHER_PLAN.md` (orden confirmado).

Hecho y fusionado en `main` (PR #4): pasos 1-5 del plan.
- Diagnóstico de patrones (`patterns/`) + prompt MCP `teacher` + `get_player_diagnosis` y
  `show_position`.
- Pestaña **Estadísticas** (sustituye al Informe) con `patterns/stats.py`.
- **Sincronización automática** (`TEACHESS_SYNC_HOURS`, 6 h por defecto) con indicador en la
  cabecera. Probada contra Chess.com real.
- (Sustituido el 2026-12-30 por el chat) Pestaña **Teacher**: Claude Code en una terminal en la web + tablero de la clase. Probada
  de punta a punta con Claude Code real en Chrome headless.
- 137 tests de backend y 8 de frontend; `ruff`, `mypy` y `tsc` sin errores.

Después (2026-11-25, a petición del usuario tras probarlo):
- ELO **antes** de la partida estimado (Chess.com guarda el de después; confirmado).
- Estadísticas **filtrables y comparables** (grupo A frente a B, comparaciones rápidas,
  clic en gráficas para filtrar, lista de partidas del filtro).
- **Tablero interactivo** en Teacher: responder moviendo una pieza y modo «Analizar».

Para usarlo: `cd web && npm install && npm run build`, `uv sync` (nueva dependencia
`websockets`) y reiniciar `uv run teachess serve`. Opcional en `.env`:
`TEACHESS_TEACHER_MODEL=claude-opus-5-5` (con Haiku el profesor es flojo).

Siguiente:
- [ ] Dar clases reales y ajustar el prompt (`coach/prompts.py`) y los umbrales de
      `patterns/diagnosis.py` con lo que se vea.
- [ ] Paso 6: **memoria de lecciones** (Fase 3): guardar al final de cada clase un resumen
      estructurado (tema, lo que dijo el jugador, deberes) y empezar la siguiente por ahí.
- [ ] Paso 7: ejercicios desde tus partidas y plan semanal (Fase 4).

## Mejoras abiertas (sin decidir)

- **Heurística de fase**: es simple (apertura hasta la jugada 10, final por material). Afinarla si los recuentos por fase no cuadran con la intuición.
