"""Stands in for Claude Code: answers in its stream-json format, without any AI.

It writes what it was given to `calls.jsonl` next to the database, so tests can check it.
"""

import json
import os
import sys
from pathlib import Path

FEN = "r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3"


def emit(**event: object) -> None:
    print(json.dumps(event, ensure_ascii=False), flush=True)


def stream(**event: object) -> None:
    emit(type="stream_event", event=event)


def write(text: str) -> None:
    stream(type="message_start")
    for word in text.split(" "):
        stream(type="content_block_delta", delta={"type": "text_delta", "text": word + " "})


def use(tool: str) -> None:
    block = {"type": "tool_use", "id": tool, "name": f"mcp__teachess__{tool}"}
    stream(type="content_block_start", content_block=block)
    result = {"type": "tool_result", "tool_use_id": tool, "content": "{}"}
    emit(type="user", message={"content": [result]})


def show_position(database: str) -> None:
    from teachess.coach.backend import CoachBackend

    backend = CoachBackend(Path(database), 10, lambda: None)  # type: ignore[arg-type,return-value]
    backend.show_position(FEN, "black", None, "Contra Bob, jugada 3")


def main() -> None:
    sys.stdin.reconfigure(encoding="utf-8")  # type: ignore[union-attr]
    sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[union-attr]
    args = sys.argv[1:]
    message = sys.stdin.read()
    config = json.loads(Path(args[args.index("--mcp-config") + 1]).read_text(encoding="utf-8"))
    database = config["mcpServers"]["teachess"]["env"]["TEACHESS_DB"]
    call = {"args": args, "message": message, "api_key": "ANTHROPIC_API_KEY" in os.environ}
    with (Path(database).parent / "calls.jsonl").open("a", encoding="utf-8") as log:
        log.write(json.dumps(call) + "\n")
    if "muere" in message:
        sys.exit(1)
    if "límite" in message:
        emit(type="assistant", error="rate_limit", message={"content": []})
        emit(type="result", is_error=True, result="You've hit your limit")
        return
    if "clase" in message:
        write("Hola. En **2 de tus partidas** el rival te atacó en f7.")
        show_position(database)
        use("show_position")
        write("Aquí jugaste con negras. ¿Qué jugarías?")
    else:
        use("get_move")
        write("Con 3...Nf6 atacas la dama, pero Qxf7# es mate.")
    emit(type="result", is_error=False, result="")


if __name__ == "__main__":
    main()
