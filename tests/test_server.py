import asyncio
import importlib.util
import json
import os
import tempfile
import unittest
from pathlib import Path

from aiohttp import WSMsgType, web
from aiohttp.test_utils import TestClient, TestServer

ROOT = Path(__file__).resolve().parent.parent
SECRET = "test-secret-0123456789abcdefghijklmnopqrstuvwxyz"


def load_server():
    os.environ["MINIAPP_SECRET"] = SECRET
    spec = importlib.util.spec_from_file_location("miniapp_server", ROOT / "miniapp-server.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


server = load_server()


class RelayTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.relay = server.Relay()

    async def test_call_without_connection_raises_offline(self):
        with self.assertRaises(ConnectionError):
            await self.relay.call("POST", "/state", None)

    async def test_call_sends_request_and_resolves_response(self):
        sent = []

        class FakeWs:
            closed = False

            async def send_json(self, payload):
                sent.append(payload)

        self.relay.attach(FakeWs(), "cloud-id")
        task = asyncio.create_task(self.relay.call("POST", "/state", {"initData": "x"}))
        await asyncio.sleep(0)
        self.assertEqual(sent[0]["type"], "request")
        self.assertEqual(sent[0]["method"], "POST")
        self.assertEqual(sent[0]["path"], "/state")
        self.assertEqual(sent[0]["body"], {"initData": "x"})
        self.relay.resolve(sent[0]["id"], 200, {"ok": True})
        self.assertEqual(await task, (200, {"ok": True}))

    async def test_detach_fails_pending_requests(self):
        class FakeWs:
            closed = False

            async def send_json(self, payload):
                pass

        ws = FakeWs()
        self.relay.attach(ws, "cloud-id")
        task = asyncio.create_task(self.relay.call("POST", "/state", None))
        await asyncio.sleep(0)
        self.relay.detach(ws)
        with self.assertRaises(ConnectionError):
            await task

    async def test_attach_replaces_previous_connection(self):
        closed = []

        class FakeWs:
            def __init__(self, name):
                self.name = name
                self.closed = False

            async def close(self, code=1000, message=b""):
                closed.append((self.name, code, message))
                self.closed = True

        first = FakeWs("first")
        second = FakeWs("second")
        self.relay.attach(first, "a")
        self.relay.attach(second, "b")
        await asyncio.sleep(0)
        self.assertEqual(closed, [("first", 4000, b"replaced")])
        self.assertIs(self.relay.ws, second)


class WebSocketTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        server.RELAY = server.Relay()
        self.client = TestClient(TestServer(server.build_app()))
        await self.client.start_server()

    async def asyncTearDown(self):
        await self.client.close()

    async def test_register_with_valid_secret_is_acknowledged(self):
        ws = await self.client.ws_connect("/ws")
        await ws.send_json({"type": "register", "cloudId": "homey-1", "secret": SECRET})
        message = await ws.receive_json()
        self.assertEqual(message, {"type": "registered"})
        self.assertTrue(server.RELAY.connected)
        self.assertEqual(server.RELAY.cloud_id, "homey-1")
        await ws.close()

    async def test_register_with_wrong_secret_is_rejected(self):
        ws = await self.client.ws_connect("/ws")
        await ws.send_json({"type": "register", "secret": "wrong"})
        message = await ws.receive()
        self.assertEqual(message.type, WSMsgType.CLOSE)
        self.assertEqual(message.data, 4001)
        self.assertFalse(server.RELAY.connected)

    async def test_non_register_first_message_is_rejected(self):
        ws = await self.client.ws_connect("/ws")
        await ws.send_json({"type": "request"})
        message = await ws.receive()
        self.assertEqual(message.type, WSMsgType.CLOSE)
        self.assertEqual(message.data, 4002)

    async def test_response_message_resolves_pending_request(self):
        ws = await self.client.ws_connect("/ws")
        await ws.send_json({"type": "register", "secret": SECRET})
        await ws.receive_json()

        async def respond():
            request = await ws.receive_json()
            await ws.send_json({"type": "response", "id": request["id"], "status": 200, "body": {"ok": True}})

        responder = asyncio.create_task(respond())
        status, body = await server.RELAY.call("POST", "/state", None)
        await responder
        self.assertEqual((status, body), (200, {"ok": True}))
        await ws.close()


class ApiTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        server.RELAY = server.Relay()
        self.client = TestClient(TestServer(server.build_app()))
        await self.client.start_server()

    async def asyncTearDown(self):
        await self.client.close()

    async def test_api_returns_offline_when_homey_not_connected(self):
        response = await self.client.post(f"{server.API_PREFIX}/state", json={"initData": "x"})
        self.assertEqual(response.status, 503)
        self.assertEqual(await response.json(), {"error": "homey_offline"})

    async def test_api_rejects_invalid_json(self):
        response = await self.client.post(
            f"{server.API_PREFIX}/state",
            data="{not json",
            headers={"Content-Type": "application/json"},
        )
        self.assertEqual(response.status, 400)
        self.assertEqual(await response.json(), {"error": "invalid_json"})

    async def test_api_relays_request_and_status(self):
        calls = []

        async def fake_call(method, path, body):
            calls.append((method, path, body))
            return 200, {"ok": True}

        server.RELAY.call = fake_call
        response = await self.client.post(f"{server.API_PREFIX}/run", json={"actionId": "a_1"})
        self.assertEqual(response.status, 200)
        self.assertEqual(await response.json(), {"ok": True})
        self.assertEqual(calls, [("POST", "/run", {"actionId": "a_1"})])

    async def test_status_does_not_expose_cloud_id(self):
        response = await self.client.get("/status")
        self.assertEqual(response.status, 200)
        self.assertEqual(await response.json(), {"connected": False, "pending": 0})


class StaticTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name).resolve()
        (self.root / "index.html").write_text("<html>ok</html>", encoding="utf-8")
        (self.root / "app.js").write_text("console.log('ok')", encoding="utf-8")
        (self.root / "secret").write_text("s3cr3t", encoding="utf-8")
        (self.root / "miniapp.env").write_text("MINIAPP_SECRET=x", encoding="utf-8")
        (self.root / "server.py").write_text("print('x')", encoding="utf-8")
        (self.root / "venv").mkdir()
        (self.root / "venv" / "file.txt").write_text("x", encoding="utf-8")
        self.previous_root = server.ROOT
        server.ROOT = self.root
        self.client = TestClient(TestServer(server.build_app()))
        await self.client.start_server()

    async def asyncTearDown(self):
        await self.client.close()
        server.ROOT = self.previous_root
        self.temp.cleanup()

    async def test_serves_index_and_static_files(self):
        response = await self.client.get("/")
        self.assertEqual(response.status, 200)
        self.assertEqual(await response.text(), "<html>ok</html>")
        response = await self.client.get("/app.js")
        self.assertEqual(response.status, 200)

    async def test_private_files_are_not_served(self):
        for path in ("/secret", "/miniapp.env", "/server.py", "/venv/file.txt"):
            response = await self.client.get(path)
            self.assertEqual(response.status, 404, path)

    async def test_path_traversal_is_rejected(self):
        response = await self.client.get("/../outside.txt")
        self.assertEqual(response.status, 404)


if __name__ == "__main__":
    unittest.main()
