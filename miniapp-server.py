#!/usr/bin/env python3
"""Domotique Bot — Mini App server.

Serves the static Mini App and relays its API calls to Homey over a
WebSocket opened by the Homey app itself. No inbound access to Homey is
required and no Homey cloud ID is exposed to the browser.

Layout:
  GET  /ws                              WebSocket opened by Homey (register + RPC)
  *    /api/app/fr.tools.telegram/<p>   Relayed to Homey over the WebSocket
  GET  /*                               Static files from the Mini App directory

Configuration (environment):
  MINIAPP_BIND        bind address (default 127.0.0.1)
  MINIAPP_PORT        listen port (default 8787)
  MINIAPP_ROOT        static directory (default: ./miniapp if present, else script directory)
  MINIAPP_SECRET      shared secret expected from Homey
  MINIAPP_SECRET_FILE file holding the secret (default: ./secret)

If no secret is configured, one is generated on first start, written to the
secret file and printed so it can be pasted into the Homey app settings.
"""

from __future__ import annotations

import asyncio
import json
import os
import secrets
import signal
import time
from pathlib import Path

from aiohttp import WSMsgType, web

API_PREFIX = "/api/app/fr.tools.telegram"
REQUEST_TIMEOUT = 20.0
PING_INTERVAL = 30.0
SHUTDOWN_TIMEOUT = 5.0
MAX_BODY = 2 * 1024 * 1024
PRIVATE_FILES = {"secret", "miniapp.env", "miniapp-server.py"}
PRIVATE_SUFFIXES = {".py", ".env", ".log", ".service", ".conf"}
PRIVATE_DIRS = {"venv", ".venv", "__pycache__"}

SCRIPT_DIR = Path(__file__).resolve().parent
DEFAULT_ROOT = SCRIPT_DIR / "miniapp" if (SCRIPT_DIR / "miniapp").is_dir() else SCRIPT_DIR
ROOT = Path(os.environ.get("MINIAPP_ROOT", DEFAULT_ROOT)).resolve()
BIND = os.environ.get("MINIAPP_BIND", "127.0.0.1")
PORT = int(os.environ.get("MINIAPP_PORT", "8787"))
SECRET_FILE = Path(os.environ.get("MINIAPP_SECRET_FILE", SCRIPT_DIR / "secret")).resolve()


def load_secret() -> tuple[str, bool]:
    """Return the shared secret and whether it was generated just now."""
    secret = os.environ.get("MINIAPP_SECRET", "").strip()
    if secret:
        return secret, False
    if SECRET_FILE.is_file():
        stored = SECRET_FILE.read_text(encoding="utf-8").strip()
        if stored:
            return stored, False
    generated = secrets.token_urlsafe(32)
    SECRET_FILE.parent.mkdir(parents=True, exist_ok=True)
    SECRET_FILE.write_text(generated + "\n", encoding="utf-8")
    try:
        SECRET_FILE.chmod(0o600)
    except OSError:
        pass
    return generated, True


SECRET, SECRET_GENERATED = load_secret()


class Relay:
    """Single Homey connection with pending request tracking."""

    def __init__(self) -> None:
        self.ws: web.WebSocketResponse | None = None
        self.cloud_id: str | None = None
        self.pending: dict[str, asyncio.Future] = {}
        self.counter = 0
        self.lock = asyncio.Lock()

    @property
    def connected(self) -> bool:
        return self.ws is not None and not self.ws.closed

    def attach(self, ws: web.WebSocketResponse, cloud_id: str | None) -> None:
        previous = self.ws
        self.ws = ws
        self.cloud_id = cloud_id
        if previous is not None and previous is not ws and not previous.closed:
            asyncio.create_task(previous.close(code=4000, message=b"replaced"))

    def detach(self, ws: web.WebSocketResponse) -> None:
        if self.ws is ws:
            self.ws = None
            self.cloud_id = None
        for future in self.pending.values():
            if not future.done():
                future.set_exception(ConnectionError("homey_disconnected"))
        self.pending.clear()

    async def close(self) -> None:
        """Close the Homey WebSocket so the server can stop on SIGTERM."""
        ws = self.ws
        if ws is not None and not ws.closed:
            try:
                await ws.close(code=1001, message=b"going_away")
            except Exception:
                pass

    def resolve(self, request_id: str, status: int, body) -> None:
        future = self.pending.pop(request_id, None)
        if future is not None and not future.done():
            future.set_result((status, body))

    async def call(self, method: str, path: str, body) -> tuple[int, object]:
        async with self.lock:
            if not self.connected:
                raise ConnectionError("homey_offline")
            self.counter += 1
            request_id = f"{self.counter:x}"
            future: asyncio.Future = asyncio.get_running_loop().create_future()
            self.pending[request_id] = future
            try:
                await self.ws.send_json({
                    "type": "request",
                    "id": request_id,
                    "method": method,
                    "path": path,
                    "body": body,
                })
            except Exception:
                self.pending.pop(request_id, None)
                raise ConnectionError("homey_offline")
        try:
            return await asyncio.wait_for(future, REQUEST_TIMEOUT)
        except asyncio.TimeoutError:
            self.pending.pop(request_id, None)
            raise TimeoutError("homey_timeout")


RELAY = Relay()


async def handle_ws(request: web.Request) -> web.StreamResponse:
    ws = web.WebSocketResponse(heartbeat=None, max_msg_size=MAX_BODY)
    await ws.prepare(request)
    try:
        return await _serve_ws(request, ws)
    except asyncio.CancelledError:
        await ws.close(code=1001, message=b"going_away")
        raise


async def _serve_ws(request: web.Request, ws: web.WebSocketResponse) -> web.StreamResponse:
    try:
        first = await asyncio.wait_for(ws.receive(), 10.0)
    except asyncio.TimeoutError:
        await ws.close(code=4008, message=b"register_timeout")
        return ws

    if first.type is not WSMsgType.TEXT:
        await ws.close(code=4002, message=b"register_expected")
        return ws
    try:
        hello = json.loads(first.data)
    except ValueError:
        await ws.close(code=4002, message=b"register_expected")
        return ws
    if not isinstance(hello, dict) or hello.get("type") != "register":
        await ws.close(code=4002, message=b"register_expected")
        return ws

    provided = str(hello.get("secret") or "")
    if not SECRET or not secrets.compare_digest(provided, SECRET):
        await ws.close(code=4001, message=b"secret_rejected")
        return ws

    cloud_id = hello.get("cloudId")
    RELAY.attach(ws, str(cloud_id) if cloud_id else None)
    await ws.send_json({"type": "registered"})
    print(f"[{time.strftime('%H:%M:%S')}] Homey connecté ({cloud_id or 'sans id'})", flush=True)

    pinger = asyncio.create_task(ping_loop(ws))
    try:
        async for message in ws:
            if message.type is WSMsgType.TEXT:
                try:
                    payload = json.loads(message.data)
                except ValueError:
                    continue
                if isinstance(payload, dict) and payload.get("type") == "response":
                    RELAY.resolve(str(payload.get("id")), int(payload.get("status") or 500), payload.get("body"))
            elif message.type is WSMsgType.ERROR:
                break
    finally:
        pinger.cancel()
        RELAY.detach(ws)
        print(f"[{time.strftime('%H:%M:%S')}] Homey déconnecté", flush=True)
    return ws


async def ping_loop(ws: web.WebSocketResponse) -> None:
    try:
        while not ws.closed:
            await asyncio.sleep(PING_INTERVAL)
            if ws.closed:
                return
            await ws.send_json({"type": "ping"})
    except (asyncio.CancelledError, ConnectionError):
        return


async def handle_api(request: web.Request) -> web.Response:
    path = request.match_info.get("tail", "")
    method = request.method.upper()
    body = None
    if method in ("POST", "PUT", "PATCH", "DELETE"):
        raw = await request.read()
        if raw:
            try:
                body = json.loads(raw)
            except ValueError:
                return web.json_response({"error": "invalid_json"}, status=400)
    try:
        status, payload = await RELAY.call(method, f"/{path}", body)
    except ConnectionError:
        return web.json_response({"error": "homey_offline"}, status=503)
    except TimeoutError:
        return web.json_response({"error": "homey_timeout"}, status=504)
    return web.json_response(payload if payload is not None else {}, status=status)


async def handle_status(_: web.Request) -> web.Response:
    # The Homey cloud ID is deliberately not exposed: it is the only secret
    # protecting the native webhook.homey.app flows.
    return web.json_response({
        "connected": RELAY.connected,
        "pending": len(RELAY.pending),
    })


async def handle_static(request: web.Request) -> web.StreamResponse:
    relative = request.match_info.get("tail", "") or "index.html"
    candidate = (ROOT / relative).resolve()
    if ROOT not in candidate.parents and candidate != ROOT:
        raise web.HTTPNotFound()
    if candidate.is_dir():
        candidate = candidate / "index.html"
    if not candidate.is_file():
        raise web.HTTPNotFound()
    # Never expose server-side files (secret, env, venv, sources).
    if candidate.name in PRIVATE_FILES or candidate.suffix in PRIVATE_SUFFIXES:
        raise web.HTTPNotFound()
    if any(part in PRIVATE_DIRS for part in candidate.relative_to(ROOT).parts[:-1]):
        raise web.HTTPNotFound()
    response = web.FileResponse(candidate)
    response.headers["Cache-Control"] = "no-cache"
    return response


def build_app() -> web.Application:
    app = web.Application(client_max_size=MAX_BODY)
    app.router.add_get("/ws", handle_ws)
    app.router.add_get("/status", handle_status)
    app.router.add_route("*", f"{API_PREFIX}/{{tail:.*}}", handle_api)
    app.router.add_get("/{tail:.*}", handle_static)
    app.on_shutdown.append(_shutdown)
    return app


async def _shutdown(_: web.Application) -> None:
    # Homey keeps its WebSocket open: close it so the server can stop promptly.
    await RELAY.close()


async def _run(app: web.Application) -> None:
    loop = asyncio.get_running_loop()
    stop = asyncio.Event()
    for sig in (signal.SIGTERM, signal.SIGINT):
        try:
            loop.add_signal_handler(sig, stop.set)
        except NotImplementedError:  # pragma: no cover - not on Windows
            pass
    runner = web.AppRunner(app, shutdown_timeout=SHUTDOWN_TIMEOUT)
    await runner.setup()
    site = web.TCPSite(runner, BIND, PORT)
    await site.start()
    try:
        await stop.wait()
    finally:
        await runner.cleanup()


def main() -> int:
    print(f"Mini App sur http://{BIND}:{PORT} (statique: {ROOT})", flush=True)
    if SECRET_GENERATED:
        print("Secret généré et enregistré dans " + str(SECRET_FILE), flush=True)
        print("Secret partagé à recopier dans les réglages Homey : " + SECRET, flush=True)
    try:
        asyncio.run(_run(build_app()))
    except KeyboardInterrupt:  # pragma: no cover
        pass
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
