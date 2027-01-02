# Teachess

Entrenador personal de ajedrez con IA que aprende del jugador: analiza sus partidas con Stockfish y, en fases posteriores, recuerda cómo juega y cómo piensa para ofrecer un aprendizaje personalizado.

Estado: Fase 1 (importar y analizar), Fase 2 (coach con Claude), **aplicación web** y **Teacher** (profesor que abre la clase solo a partir de tus estadísticas) implementados. Ver `CLAUDE.md` para la visión y las fases.

## Puesta en marcha

Requiere [uv](https://docs.astral.sh/uv/).

```
uv sync
copy .env.example .env   # y rellenar valores
uv run teachess --help
```

## Aplicación web

Requiere además [Node.js](https://nodejs.org/) para compilar la web (solo la primera vez y tras cambiarla).

```
cd web && npm install && npm run build && cd ..
uv run teachess serve
```

Se abre en `http://127.0.0.1:8000`:

- **Inicio**: la portada. Tu perfil de un vistazo: ELO y su curva, últimas partidas, precisión, aperturas, qué días juegas y lo que más te cuesta. Desde ahí entras en los ejercicios del día: resuelves en el tablero un error de tus propias partidas (Stockfish valora tu respuesta y te explica el fallo), y los que fallas vuelven a los pocos días.
- **Teacher**: tu profesor. Le escribes lo que quieras, también sobre la jugada que estás mirando, y contesta con tus partidas y Stockfish. Lo responde el Claude Code instalado en tu equipo con tu suscripción: no gasta créditos de la API. También puedes elegir una IA gratuita, conectando una cuenta de OpenRouter; en la versión con instalador y en la página web pública es la única opción.
- **Partidas**: cada partida en el tablero (insignia de cada jugada, por qué falla cada error, mejor jugada, cómo cambió tu probabilidad de ganar, explorador para probar jugadas).
- **Progreso**: resultados, ELO, aperturas, errores, tiempo, conversión… y lo que ve el profesor.
- **Importar** (botón en Partidas). Además, mientras la web está abierta, tus partidas nuevas de Chess.com/Lichess se importan y analizan solas: al arrancar, cada 5 minutos con la web abierta y cada 6 h si no hay ninguna página abierta (`TEACHESS_SYNC_HOURS`; con 0, solo a mano). Cada una se puede ver a los pocos segundos con un análisis rápido, que se afina después en segundo plano (`TEACHESS_WORKERS`: procesadores que usa); las ya analizadas quedan guardadas y no se repiten.

Sin la web, la misma clase se da desde Claude Code en esta carpeta: `/mcp__teachess__teacher` (o `/mcp__teachess__coach <id>` para una partida concreta). El chat por partida dentro de la web usa la API de pago de Anthropic y solo se activa si pones `ANTHROPIC_API_KEY` en `.env`.

## Para usarlo sin el repositorio (Windows)

El instalador `Teachess-instalador.exe` lo trae todo. Lo monta GitHub Actions («Instalador de Windows»). Al abrirlo, escribe tu usuario de Chess.com o Lichess.

## Compartirlo con amigos desde tu PC

1. Instala [Tailscale](https://tailscale.com/download) y entra con tu cuenta (plan gratuito Personal).
2. Haz doble clic en `scripts/compartir.cmd`: elige tu usuario y contraseña, acepta el permiso que abre Tailscale y copia la invitación.
3. Envía la invitación. Tus amigos solo necesitan el navegador, y tu PC tiene que estar encendido con Teachess abierto.

Para dejar de compartir: `uv run teachess share --off`.

## Uso desde la terminal

```
# 1. Importar partidas (usa CHESSCOM_USER / LICHESS_USER si no pasas --user)
uv run teachess import --platform lichess --max-games 20
uv run teachess import --platform chesscom --user <usuario>
uv run teachess import --platform pgn --file partidas.pgn --user <tu nombre en el PGN>

# 2. Analizar con Stockfish (solo las partidas pendientes; requiere STOCKFISH_PATH)
uv run teachess analyze --user <usuario> --depth 14

# 3. Ver el informe de errores
uv run teachess report --user <usuario>
uv run teachess report --game <id>
```

## Desarrollo

```
uv run pytest
uv run ruff check .
uv run mypy src
cd web && npm test && npm run typecheck   # frontend
cd web && npm run dev                     # web en modo desarrollo (con `teachess serve` en marcha)
```

## Licencia

Teachess es software libre con licencia [GPL v3 o posterior](LICENSE). Incluye `python-chess` (GPL v3 o posterior) y, en el instalador de Windows, [Stockfish](https://github.com/official-stockfish/Stockfish) (GPL v3).
