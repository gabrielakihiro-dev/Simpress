"""Local connection policy using synthetic ASGI clients and no operational data."""

import asyncio
from contextlib import redirect_stdout
import importlib.util
import io
import threading
import unittest
from unittest.mock import patch

with (
    patch("core.integrity.recover_pending_transactions", return_value=None),
    patch("openpyxl.load_workbook", side_effect=RuntimeError("operational data blocked")),
    redirect_stdout(io.StringIO()),
):
    import main

HTTP_TEST_AVAILABLE = importlib.util.find_spec("httpx") is not None
if HTTP_TEST_AVAILABLE:
    from fastapi.testclient import TestClient
from core.integrity import FileBusyError
from domains.frontend_assets import CONTENT_SECURITY_POLICY
from core.inventory_requests import InventoryUpdateMiddleware
from security import local_requests, sessao_local
from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware

SESSION_HEADERS = [(nome.lower().encode("ascii"), valor.encode("ascii")) for nome, valor in sessao_local.cabecalhos_sessao(main.SERVER_PORT).items()]


def run_boundary(
    client, *, headers=(), proxy=False,
    path="/api/stats", method="GET", session=True,
):
    messages = []
    reached = []

    async def endpoint(scope, receive, send):
        reached.append(True)
        await send({"type": "http.response.start", "status": 200, "headers": []})
        await send({"type": "http.response.body", "body": b"ok"})

    async def receive():
        raise AssertionError("Rejected requests must not consume the body")

    async def send(message):
        messages.append(message)

    app = main.LocalRequestSafetyMiddleware(InventoryUpdateMiddleware(endpoint))
    if proxy:
        # Even an accidentally trusted proxy must not turn a spoofed header into access.
        app = ProxyHeadersMiddleware(app, trusted_hosts="*")
    scope = {"type": "http", "path": path, "method": method,
             "scheme": "http", "client": client,
             "headers": [(b"host", f"localhost:{main.SERVER_PORT}".encode()), *(SESSION_HEADERS if session else []), *headers]}
    asyncio.run(app(scope, receive, send))
    return next(message["status"] for message in messages
                if message["type"] == "http.response.start"), bool(reached)


def run_endpoint(endpoint, *, headers=(), path="/api/stats", method="GET", client=("127.0.0.1", 1234), session=True):
    messages = []

    async def receive():
        return {"type": "http.request", "body": b"", "more_body": False}

    async def send(message):
        messages.append(message)

    scope = {"type": "http", "path": path, "method": method,
             "scheme": "http", "client": client,
             "headers": [(b"host", f"localhost:{main.SERVER_PORT}".encode()), *(SESSION_HEADERS if session else []), *headers]}
    asyncio.run(main.LocalRequestSafetyMiddleware(endpoint)(scope, receive, send))
    start = next(message for message in messages if message["type"] == "http.response.start")
    body = b"".join(message.get("body", b"") for message in messages if message["type"] == "http.response.body")
    return start["status"], {name.lower(): value for name, value in start["headers"]}, body


async def ok_endpoint(scope, receive, send):
    await send({"type": "http.response.start", "status": 200, "headers": []})
    await send({"type": "http.response.body", "body": b"ok"})


class LocalRequestSecurityTests(unittest.TestCase):
    @unittest.skipUnless(HTTP_TEST_AVAILABLE, "Optional httpx test dependency is not installed")
    def test_sebrae_upload_routes_pass_a_body_larger_than_the_general_api_limit(self):
        from fastapi import FastAPI, Request

        app = FastAPI()
        app.add_middleware(main.LocalRequestSafetyMiddleware)

        async def consume(request: Request):
            return {"bytes": len(await request.body())}

        for path in ("/api/sebrae/dashboard", "/api/sebrae/chamados/{numero}/anexo"):
            app.add_api_route(path, consume, methods=["POST"])
        client = TestClient(app, base_url=f"http://127.0.0.1:{main.SERVER_PORT}", client=("127.0.0.1", 1234),
                            headers=sessao_local.cabecalhos_sessao(main.SERVER_PORT))
        self.addCleanup(client.close)
        for path in ("/api/sebrae/dashboard", "/api/sebrae/chamados/UTIC-2026-1/anexo"):
            with self.subTest(path=path):
                response = client.post(path, content=b"x" * (1536 * 1024), headers={"Content-Type": "application/octet-stream"})
                self.assertEqual(response.status_code, 200, response.text)
                self.assertEqual(response.json(), {"bytes": 1536 * 1024})

    def test_sebrae_upload_limits_remain_bounded_and_apply_only_to_post_routes(self):
        limits = main._local_request_safety_services.body_limits()
        for path, limit in (
            ("/api/sebrae/dashboard", limits.upload_bytes + 1024 * 1024),
            ("/api/sebrae/chamados/UTIC-2026-1/anexo", limits.assistant_attachment_request_bytes),
        ):
            with self.subTest(path=path):
                self.assertEqual(run_boundary(("127.0.0.1", 1234), path=path, method="POST", headers=[(b"content-length", str(1536 * 1024).encode())]), (200, True))
                self.assertEqual(run_boundary(("127.0.0.1", 1234), path=path, method="POST", headers=[(b"content-length", str(limit + 1).encode())]), (413, False))
                self.assertEqual(run_boundary(("127.0.0.1", 1234), path=path, method="PUT", headers=[(b"content-length", str(main.MAX_API_REQUEST_BYTES + 1).encode())]), (413, False))

    def test_outlook_email_limit_sits_above_the_router_limit_and_applies_only_to_post(self):
        from domains import outlook_anexos

        limit = main._local_request_safety_services.body_limits().outlook_email_request_bytes
        self.assertGreater(limit, outlook_anexos.MAX_CORPO_FORMULARIO)
        path = "/api/outlook/email"
        # Between the router's limit and the middleware's, the router answers its own 413 with ``codigo``.
        self.assertEqual(run_boundary(("127.0.0.1", 1234), path=path, method="POST", headers=[(b"content-length", str(outlook_anexos.MAX_CORPO_FORMULARIO + 1).encode())]), (200, True))
        self.assertEqual(run_boundary(("127.0.0.1", 1234), path=path, method="POST", headers=[(b"content-length", str(limit + 1).encode())]), (413, False))
        self.assertEqual(run_boundary(("127.0.0.1", 1234), path=path, method="PUT", headers=[(b"content-length", str(main.MAX_API_REQUEST_BYTES + 1).encode())]), (413, False))
        self.assertEqual(run_boundary(("127.0.0.1", 1234), path=path + "/modelos", method="POST", headers=[(b"content-length", str(main.MAX_API_REQUEST_BYTES + 1).encode())]), (413, False))

    def test_every_response_carries_the_browser_hardening_headers(self):
        for client, expected in ((("127.0.0.1", 1234), 200), (("192.0.2.1", 1234), 403)):
            with self.subTest(client=client):
                status, headers, _ = run_endpoint(ok_endpoint, client=client)
                self.assertEqual(status, expected)
                for name, value in local_requests.SECURITY_RESPONSE_HEADERS:
                    self.assertEqual(headers[name], value)

    def test_api_responses_default_to_no_store_but_keep_route_cache_headers(self):
        _, headers, _ = run_endpoint(ok_endpoint, path="/api/stats")
        self.assertEqual(headers[b"cache-control"], b"no-store")
        _, headers, _ = run_endpoint(ok_endpoint, path="/static/app.css", session=False)
        self.assertNotIn(b"cache-control", headers)

        async def cached(scope, receive, send):
            await send({"type": "http.response.start", "status": 200, "headers": [(b"cache-control", b"no-cache")]})
            await send({"type": "http.response.body", "body": b""})

        _, headers, _ = run_endpoint(cached, path="/api/stats")
        self.assertEqual(headers[b"cache-control"], b"no-cache")

    @unittest.skipUnless(HTTP_TEST_AVAILABLE, "Optional httpx test dependency is not installed")
    def test_static_html_pages_carry_the_content_security_policy(self):
        client = TestClient(main.app, base_url=f"http://127.0.0.1:{main.SERVER_PORT}", client=("127.0.0.1", 1234))
        self.addCleanup(client.close)
        page = client.get("/static/index.html")
        self.assertEqual(page.status_code, 200)
        self.assertEqual(page.headers["content-security-policy"], CONTENT_SECURITY_POLICY)
        self.assertNotIn("content-security-policy", client.get("/static/favicon.svg").headers)

    @unittest.skipUnless(HTTP_TEST_AVAILABLE, "Optional httpx test dependency is not installed")
    def test_validation_errors_name_the_field_without_echoing_the_input(self):
        client = TestClient(main.app, base_url=f"http://127.0.0.1:{main.SERVER_PORT}",
                            client=("127.0.0.1", 1234),
                            headers=sessao_local.cabecalhos_sessao(main.SERVER_PORT))
        self.addCleanup(client.close)
        response = client.post("/api/automacao/executar", json={"rotina": "senha-que-nao-volta"})
        self.assertEqual(response.status_code, 422)
        self.assertNotIn("senha-que-nao-volta", response.text)
        detail = response.json()["detail"]
        self.assertEqual([set(item) for item in detail], [{"campo", "msg"}])
        self.assertEqual(detail[0]["campo"], "rotina")

    def test_route_headers_take_precedence_over_defaults(self):
        async def framed(scope, receive, send):
            await send({"type": "http.response.start", "status": 200,
                        "headers": [(b"X-Frame-Options", b"SAMEORIGIN")]})
            await send({"type": "http.response.body", "body": b""})

        _, headers, _ = run_endpoint(framed)
        self.assertEqual(headers[b"x-frame-options"], b"SAMEORIGIN")

    def test_entra_csv_upload_has_file_limit_without_raising_general_api_limit(self):
        headers = [(b"content-length", str(main.MAX_API_REQUEST_BYTES + 1).encode("ascii"))]
        status, reached = run_boundary(
            ("127.0.0.1", 1234), headers=headers,
            path="/api/usuarios-entra/importar", method="POST",
        )
        self.assertEqual(status, 200)
        self.assertTrue(reached)

        status, reached = run_boundary(
            ("127.0.0.1", 1234), headers=headers,
            path="/api/stats", method="POST",
        )
        self.assertEqual(status, 413)
        self.assertFalse(reached)

    def test_api_body_limit_applies_to_every_method_including_delete(self):
        headers = [(b"content-length", str(main.MAX_API_REQUEST_BYTES + 1).encode("ascii"))]
        for method in ("POST", "PUT", "PATCH", "DELETE"):
            with self.subTest(method=method):
                self.assertEqual(
                    run_boundary(("127.0.0.1", 1234), headers=headers, path="/api/stats", method=method),
                    (413, False),
                )

    def test_entra_csv_upload_rejects_content_length_above_its_limit(self):
        limit = main.entra_users.MAX_CSV_BYTES + main.MAX_API_REQUEST_BYTES
        for size, expected in ((limit, (200, True)), (limit + 1, (413, False))):
            with self.subTest(size=size):
                self.assertEqual(
                    run_boundary(
                        ("127.0.0.1", 1234),
                        headers=[(b"content-length", str(size).encode("ascii"))],
                        path="/api/usuarios-entra/importar", method="POST",
                    ),
                    expected,
                )

    def test_entra_csv_stream_enforces_limit_without_trusting_content_length(self):
        async def invoke(size, declared_size):
            messages = []
            consumed = []
            chunks = iter((b"x" * 1024, b"x" * (size - 1024)))

            async def endpoint(scope, receive, send):
                while True:
                    message = await receive()
                    consumed.append(len(message["body"]))
                    if not message.get("more_body", False):
                        break
                await ok_endpoint(scope, receive, send)

            async def receive():
                chunk = next(chunks)
                return {"type": "http.request", "body": chunk,
                        "more_body": len(consumed) == 0}

            async def send(message):
                messages.append(message)

            headers = [(b"host", f"localhost:{main.SERVER_PORT}".encode()), *SESSION_HEADERS]
            if declared_size is not None:
                headers.append((b"content-length", str(declared_size).encode("ascii")))
            scope = {"type": "http", "path": "/api/usuarios-entra/importar",
                     "method": "POST", "client": ("127.0.0.1", 1234), "headers": headers}
            await main.LocalRequestSafetyMiddleware(endpoint)(scope, receive, send)
            status = next(message["status"] for message in messages
                          if message["type"] == "http.response.start")
            return status, sum(consumed)

        # Smaller limits exercise the same boundary without allocating a 60 MiB CSV.
        with (patch.object(main.entra_users, "MAX_CSV_BYTES", 1024),
              patch.object(main, "MAX_API_REQUEST_BYTES", 1024)):
            for declared_size in (None, 100):
                for size, expected in ((2048, (200, 2048)), (2049, (413, 1024))):
                    with self.subTest(declared_size=declared_size, size=size):
                        self.assertEqual(asyncio.run(invoke(size, declared_size)), expected)

    def _upload_with_chunks(self, chunk_delays, *, path="/api/operacoes/chamados/importar"):
        """Run an upload whose chunks arrive after the given delays; returns the status."""
        messages = []
        chunks = iter(chunk_delays)

        async def endpoint(scope, receive, send):
            while True:
                message = await receive()
                if not message.get("more_body", False):
                    break
            await ok_endpoint(scope, receive, send)

        async def receive():
            delay = next(chunks)
            if delay is None:
                await asyncio.Event().wait()
            await asyncio.sleep(delay)
            return {"type": "http.request", "body": b"x", "more_body": chunks.__length_hint__() > 0}

        async def send(message):
            messages.append(message)

        scope = {"type": "http", "path": path, "method": "POST", "client": ("127.0.0.1", 1234),
                 "headers": [(b"host", f"localhost:{main.SERVER_PORT}".encode()), *SESSION_HEADERS]}
        asyncio.run(main.LocalRequestSafetyMiddleware(endpoint)(scope, receive, send))
        return next(m["status"] for m in messages if m["type"] == "http.response.start")

    def test_stalled_upload_body_answers_408_and_frees_the_upload_slot(self):
        with patch.object(local_requests, "REQUEST_BODY_IDLE_TIMEOUT_SECONDS", 0.05):
            self.assertEqual(self._upload_with_chunks([None]), 408)
        self.assertTrue(main.UPLOAD_ADMISSION.acquire(blocking=False))
        main.UPLOAD_ADMISSION.release()

    def test_slow_upload_within_the_idle_deadline_still_succeeds(self):
        with patch.object(local_requests, "REQUEST_BODY_IDLE_TIMEOUT_SECONDS", 0.2):
            # Total time (0.36 s) exceeds the deadline; each gap (0.12 s) does not.
            self.assertEqual(self._upload_with_chunks([0.12, 0.12, 0.12]), 200)

    def test_size_limit_still_answers_413_with_idle_deadline_active(self):
        with patch.object(main, "MAX_API_REQUEST_BYTES", 1):
            self.assertEqual(self._upload_with_chunks([0, 0, 0], path="/api/stats"), 413)

    def test_api_rejects_requests_that_the_browser_marks_as_cross_site(self):
        for value, expected in ((b"cross-site", 403), (b"same-site", 403), (b"Cross-Site", 403),
                                (b"same-origin", 200), (b"none", 200)):
            with self.subTest(sec_fetch_site=value):
                status, _, _ = run_endpoint(ok_endpoint, headers=[(b"sec-fetch-site", value)])
                self.assertEqual(status, expected)
        status, _, _ = run_endpoint(ok_endpoint, headers=[(b"sec-fetch-site", b"none"),
                                                         (b"sec-fetch-site", b"none")])
        self.assertEqual(status, 403)
        # A link from another site may still open the page itself.
        status, _, _ = run_endpoint(ok_endpoint, path="/", headers=[(b"sec-fetch-site", b"cross-site")])
        self.assertEqual(status, 200)

    def test_unmapped_busy_file_answers_409_with_its_message(self):
        async def busy(scope, receive, send):
            raise FileBusyError("A planilha ou configuração está ocupada por outra operação local.")

        status, headers, body = run_endpoint(busy, path="/api/prontidao")
        self.assertEqual(status, 409)
        self.assertEqual(headers[b"retry-after"], b"2")
        self.assertIn("ocupada por outra operação local", body.decode("utf-8"))

    def test_unexpected_failure_logs_the_stack_without_the_exception_message(self):
        private_value = "PRIVATE_CELL_VALUE"

        async def failing(scope, receive, send):
            raise ValueError(private_value)

        with self.assertLogs(local_requests.logger, level="ERROR") as captured:
            status, _, body = run_endpoint(failing, path="/api/stats")
        self.assertEqual(status, 500)
        self.assertNotIn("PRIVATE_CELL_VALUE", body.decode("utf-8"))
        text = "\n".join(captured.output)
        self.assertIn("/api/stats", text)
        self.assertIn("ValueError", text)
        self.assertIn("in failing", text)
        self.assertNotIn("PRIVATE_CELL_VALUE", text)

    def test_keyed_inventory_retry_waits_for_in_flight_upload_admission(self):
        admission = threading.BoundedSemaphore(1)
        self.assertTrue(admission.acquire(blocking=False))
        messages = []

        async def endpoint(scope, receive, send):
            await send({"type": "http.response.start", "status": 200, "headers": []})
            await send({"type": "http.response.body", "body": b"ok"})

        async def receive():
            raise AssertionError("The safety middleware must not consume the upload body")

        async def send(message):
            messages.append(message)

        async def release_admission():
            await asyncio.sleep(0.03)
            admission.release()

        async def invoke():
            scope = {
                "type": "http",
                "path": "/api/planilhas/atualizar",
                "method": "POST",
                "scheme": "http",
                "client": ("127.0.0.1", 1234),
                "headers": [
                    (b"host", f"localhost:{main.SERVER_PORT}".encode()),
                    (b"idempotency-key", b"retry-01"),
                    *SESSION_HEADERS,
                ],
            }
            app = main.LocalRequestSafetyMiddleware(endpoint)
            release_task = asyncio.create_task(release_admission())
            await app(scope, receive, send)
            await release_task

        with (
            patch.object(main, "UPLOAD_ADMISSION", admission),
            patch.object(main, "IDEMPOTENT_UPLOAD_ADMISSION_WAIT_SECONDS", 0.5),
        ):
            asyncio.run(invoke())

        self.assertEqual(
            next(message["status"] for message in messages if message["type"] == "http.response.start"),
            200,
        )

    def test_file_inventory_update_validates_one_compatible_idempotency_key(self):
        update_path = "/api/planilhas/atualizar"
        self.assertEqual(
            run_boundary(
                ("127.0.0.1", 1234),
                path=update_path,
                method="POST",
                headers=[(b"idempotency-key", b"upload-01:A_b.c")],
            ),
            (200, True),
        )
        for headers in (
            [(b"idempotency-key", b"first"), (b"Idempotency-Key", b"second")],
            [(b"idempotency-key", b"invalid key")],
            [(b"idempotency-key", b"k" * 129)],
            [(b"idempotency-key", b"")],
        ):
            with self.subTest(headers=headers):
                self.assertEqual(
                    run_boundary(
                        ("127.0.0.1", 1234),
                        path=update_path,
                        method="POST",
                        headers=headers,
                    ),
                    (422, False),
                )

    def test_file_mode_idempotency_validation_is_scoped_to_inventory_update(self):
        self.assertEqual(
            run_boundary(
                ("127.0.0.1", 1234),
                headers=[(b"idempotency-key", b"first"), (b"idempotency-key", b"second")],
            ),
            (200, True),
        )

    def test_remote_peer_with_local_host_is_denied(self):
        for address in ("192.0.2.1", "10.0.0.1", "2001:db8::1", "::ffff:192.0.2.1"):
            with self.subTest(address=address):
                self.assertEqual(run_boundary((address, 1234)), (403, False))

    def test_ipv4_ipv6_and_mapped_loopback_are_accepted_consistently(self):
        for address in ("127.0.0.1", "127.1.2.3", "::1", "0:0:0:0:0:0:0:1",
                        "::ffff:127.0.0.1", "::ffff:7f00:1"):
            with self.subTest(address=address):
                self.assertEqual(run_boundary((address, 1234)), (200, True))

    def test_absent_malformed_or_scoped_client_fails_closed(self):
        clients = (None, (), ("127.0.0.1",), "127.0.0.1", {}, (None, 1234),
                   (2130706433, 1234), ("localhost", 1234), ("invalid", 1234),
                   ("127.0.0.1:1234", 1234), ("[::1]", 1234), ("::1%lo", 1234),
                   (" 127.0.0.1", 1234), ("127.0.0.1", "bad-port"))
        for client in clients:
            with self.subTest(client=client):
                self.assertEqual(run_boundary(client), (403, False))

    def test_forwarded_headers_are_denied_even_for_loopback_connections(self):
        for name in (b"forwarded", b"x-forwarded-for", b"X-Forwarded-Host",
                     b"x-forwarded-proto", b"x-forwarded-port", b"x-real-ip"):
            for address in ("127.0.0.1", "192.0.2.1"):
                with self.subTest(header=name, address=address):
                    self.assertEqual(run_boundary((address, 1234),
                        headers=[(name, b"127.0.0.1")]), (403, False))

    def test_uvicorn_proxy_rewriting_cannot_bypass_connection_policy(self):
        self.assertEqual(run_boundary(("192.0.2.1", 1234),
            proxy=True, headers=[(b"x-forwarded-for", b"127.0.0.1")]), (403, False))

    @unittest.skipUnless(HTTP_TEST_AVAILABLE, "Optional httpx test dependency is not installed")
    def test_actual_application_local_public_routes_remain_available(self):
        origin = f"http://127.0.0.1:{main.SERVER_PORT}"
        for address, expected in (("127.0.0.1", 200), ("::1", 200),
                                  ("::ffff:127.0.0.1", 200), ("192.0.2.1", 403)):
            client = TestClient(main.app, base_url=origin, client=(address, 1234))
            self.addCleanup(client.close)
            for path in ("/", "/static/favicon.svg"):
                with self.subTest(address=address, path=path):
                    self.assertEqual(client.get(path).status_code, expected)

    @unittest.skipUnless(HTTP_TEST_AVAILABLE, "Optional httpx test dependency is not installed")
    def test_removed_login_and_pilot_routes_are_unavailable(self):
        client = TestClient(main.app, base_url=f"http://127.0.0.1:{main.SERVER_PORT}",
                            client=("127.0.0.1", 1234),
                            headers=sessao_local.cabecalhos_sessao(main.SERVER_PORT))
        self.addCleanup(client.close)
        for path in ("/login", "/api/auth/session", "/api/piloto/operacoes",
                     "/static/pages/login.html", "/static/js/auth/auth-session.js"):
            with self.subTest(path=path):
                self.assertEqual(client.get(path).status_code, 404)
        for path in ("/api/auth/login", "/api/auth/logout", "/api/auth/logout-all"):
            with self.subTest(path=path):
                self.assertEqual(client.post(path, json={}).status_code, 404)

    @unittest.skipUnless(HTTP_TEST_AVAILABLE, "Optional httpx test dependency is not installed")
    def test_interactive_docs_are_disabled_by_default(self):
        self.assertFalse(main.API_DOCS_ENABLED)
        client = TestClient(main.app, base_url=f"http://127.0.0.1:{main.SERVER_PORT}",
                            client=("127.0.0.1", 1234))
        self.addCleanup(client.close)
        for path in ("/docs", "/redoc", "/openapi.json"):
            with self.subTest(path=path):
                self.assertEqual(client.get(path).status_code, 404)
        self.assertIn("/api/buscar", main.app.openapi()["paths"])

    def test_api_requires_the_local_session_cookie_and_header(self):
        nome = sessao_local.nome_cookie(main.SERVER_PORT)
        cookie = sessao_local.cookie_derivado()
        cabecalho = sessao_local.cabecalho_derivado()
        outro = "segredo-sintetico-de-outro-servidor"
        ok_cookie = (b"cookie", f"outro=1; {nome}={cookie}".encode())
        ok_cabecalho = (b"x-simpress-sessao", cabecalho.encode())
        cases = (
            ("nada", [], 401),
            ("cookie errado", [(b"cookie", f"{nome}=errado".encode()), ok_cabecalho], 401),
            ("cookie de outra porta", [(b"cookie", f"simpress_sessao_1={cookie}".encode()), ok_cabecalho], 401),
            ("so cookie", [ok_cookie], 401),
            ("so cabecalho", [ok_cabecalho], 401),
            ("cookie e cabecalho", [ok_cookie, ok_cabecalho], 200),
            ("cookie e cabecalho em maiusculas no nome", [ok_cookie, (b"X-Simpress-Sessao", cabecalho.encode())], 200),
            ("cabecalho de outro segredo", [ok_cookie, (b"x-simpress-sessao", sessao_local.cabecalho_derivado(outro).encode())], 401),
            ("cookie de outro segredo", [(b"cookie", f"{nome}={sessao_local.cookie_derivado(outro)}".encode()), ok_cabecalho], 401),
            ("cookie no formato antigo", [(b"cookie", f"{nome}={sessao_local.SEGREDO}".encode()), ok_cabecalho], 401),
            ("cabecalho igual ao segredo", [ok_cookie, (b"x-simpress-sessao", sessao_local.SEGREDO.encode())], 401),
            ("cabecalho no lugar do cookie", [(b"cookie", f"{nome}={cabecalho}".encode()), (b"x-simpress-sessao", cookie.encode())], 401),
            ("cabecalho duplicado", [ok_cookie, ok_cabecalho, ok_cabecalho], 401),
            ("cabecalho duplicado com um errado", [ok_cookie, (b"x-simpress-sessao", b"0" * 64), ok_cabecalho], 401),
            ("cabecalho 63", [ok_cookie, (b"x-simpress-sessao", cabecalho[:-1].encode())], 401),
            ("cabecalho 65", [ok_cookie, (b"x-simpress-sessao", (cabecalho + "0").encode())], 401),
            ("cabecalho com quebra", [ok_cookie, (b"x-simpress-sessao", (cabecalho + "\n").encode())], 401),
            ("cabecalho maiusculo", [ok_cookie, (b"x-simpress-sessao", cabecalho.upper().encode())], 401),
            ("cabecalho nao ascii", [ok_cookie, (b"x-simpress-sessao", "çã".encode() + cabecalho[2:].encode())], 401),
            ("cookie nao ascii", [(b"cookie", f"{nome}=çã{cookie[2:]}".encode()), ok_cabecalho], 401),
            ("cabecalho vazio", [ok_cookie, (b"x-simpress-sessao", b"")], 401),
        )
        for nome_caso, headers, expected in cases:
            with self.subTest(caso=nome_caso):
                status, _, body = run_endpoint(ok_endpoint, headers=headers, session=False)
                self.assertEqual(status, expected)
                if expected == 401:
                    self.assertIn("Sessão local ausente ou expirada".encode(), body)
                    for valor in (sessao_local.SEGREDO, cookie, cabecalho):
                        self.assertNotIn(valor.encode(), body)
        # Pages and static files stay reachable so /bootstrap can be opened first.
        self.assertEqual(run_endpoint(ok_endpoint, path="/", session=False)[0], 200)
        self.assertEqual(run_endpoint(ok_endpoint, path="/static/index.html", session=False)[0], 200)

    def test_derived_values_are_distinct_lowercase_hex(self):
        cookie, cabecalho = sessao_local.cookie_derivado(), sessao_local.cabecalho_derivado()
        for valor in (cookie, cabecalho):
            self.assertRegex(valor, r"\A[0-9a-f]{64}\Z")
        self.assertEqual(len({cookie, cabecalho, sessao_local.SEGREDO}), 3)
        self.assertEqual(
            sessao_local.cabecalhos_sessao(8123),
            {"Cookie": f"simpress_sessao_8123={cookie}", "X-Simpress-Sessao": cabecalho},
        )

    def test_session_secret_validation_is_exact(self):
        self.assertTrue(sessao_local.valido(sessao_local.SEGREDO))
        for valor in (None, "", sessao_local.SEGREDO[:-1], sessao_local.SEGREDO + "x", "çã"):
            with self.subTest(valor=valor):
                self.assertFalse(sessao_local.valido(valor))

    def test_child_scripts_read_the_secret_for_their_port_only(self):
        import os
        import tempfile

        with tempfile.TemporaryDirectory() as pasta, patch.dict(os.environ, {"LOCALAPPDATA": pasta}):
            self.assertIsNone(sessao_local.ler_segredo(8123))
            caminho = sessao_local.gravar_segredo(8123)
            self.assertEqual(caminho.parent.name, "Simpress")
            self.assertEqual(sessao_local.ler_segredo(8123), sessao_local.SEGREDO)
            self.assertIsNone(sessao_local.ler_segredo(8124))

    @unittest.skipUnless(HTTP_TEST_AVAILABLE, "Optional httpx test dependency is not installed")
    def test_bootstrap_sets_a_strict_httponly_cookie_and_hides_from_schema(self):
        origin = f"http://127.0.0.1:{main.SERVER_PORT}"
        client = TestClient(main.app, base_url=origin, client=("127.0.0.1", 1234), follow_redirects=False)
        self.addCleanup(client.close)
        self.assertEqual(client.get("/api/stats").status_code, 401)
        # Neither derived value opens /bootstrap: a leaked cookie or header never yields a new session.
        for url in ("/bootstrap", "/bootstrap?t=errado", f"/bootstrap?t={sessao_local.cookie_derivado()}",
                    f"/bootstrap?t={sessao_local.cabecalho_derivado()}"):
            with self.subTest(url=url):
                response = client.get(url)
                self.assertEqual(response.status_code, 403)
                self.assertNotIn("set-cookie", response.headers)
        response = client.get(f"/bootstrap?t={sessao_local.SEGREDO}")
        self.assertEqual(response.status_code, 303)
        self.assertEqual(response.headers["location"], f"/#sessao={sessao_local.cabecalho_derivado()}")
        self.assertEqual(response.headers["cache-control"], "no-store")
        cookie = response.headers["set-cookie"].lower()
        self.assertIn(f"{sessao_local.nome_cookie(main.SERVER_PORT)}={sessao_local.cookie_derivado()};", cookie)
        for flag in ("httponly", "samesite=strict", "path=/"):
            self.assertIn(flag, cookie)
        bruto = "".join(f"{nome}: {valor}\n" for nome, valor in response.headers.items()) + response.text
        self.assertNotIn(sessao_local.SEGREDO, bruto)
        # The cookie set by /bootstrap is not enough by itself; with the header from the fragment it is.
        self.assertEqual(client.get("/api/stats").status_code, 401)
        cabecalho = response.headers["location"].split("#sessao=", 1)[1]
        self.assertNotEqual(client.get("/api/stats", headers={"X-Simpress-Sessao": cabecalho}).status_code, 401)
        self.assertNotIn("/bootstrap", main.app.openapi()["paths"])

    @unittest.skipUnless(HTTP_TEST_AVAILABLE, "Optional httpx test dependency is not installed")
    def test_download_needs_cookie_and_header(self):
        from fastapi import FastAPI
        from routers.entra_users import EntraUserServices, create_entra_users_router

        app = FastAPI()
        app.add_middleware(main.LocalRequestSafetyMiddleware)
        app.include_router(create_entra_users_router(EntraUserServices(
            import_csv=lambda conteudo: {}, status=lambda: {}, export_xlsx=lambda: b"xlsx-sintetico",
            save_manual_name=lambda *args: {},
        )))
        client = TestClient(app, base_url=f"http://127.0.0.1:{main.SERVER_PORT}", client=("127.0.0.1", 1234))
        self.addCleanup(client.close)
        sessao = sessao_local.cabecalhos_sessao(main.SERVER_PORT)
        self.assertEqual(client.get("/api/usuarios-entra/exportar", headers={"Cookie": sessao["Cookie"]}).status_code, 401)
        response = client.get("/api/usuarios-entra/exportar", headers=sessao)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.content, b"xlsx-sintetico")
        self.assertIn("Nomes_Entra_PR.xlsx", response.headers["content-disposition"])

    @unittest.skipUnless(HTTP_TEST_AVAILABLE, "Optional httpx test dependency is not installed")
    def test_new_routes_need_cookie_and_header(self):
        # Rotas que chegaram depois (Pacote local #400, Tendências do F8 #397) não ganham isenção: o cookie sozinho ou o cabeçalho sozinho dão 401.
        client = TestClient(main.app, base_url=f"http://127.0.0.1:{main.SERVER_PORT}", client=("127.0.0.1", 1234))
        self.addCleanup(client.close)
        sessao = sessao_local.cabecalhos_sessao(main.SERVER_PORT)
        for metodo, caminho in (("GET", "/api/pacote-local"), ("POST", "/api/pacote-local/exportar"),
                                ("GET", "/api/pacote-local/x.zip/previa"), ("POST", "/api/pacote-local/x.zip/restaurar"),
                                ("GET", "/api/relatorio-mensal/tendencias?dias=30")):
            for parcial in ({"Cookie": sessao["Cookie"]}, {"X-Simpress-Sessao": sessao["X-Simpress-Sessao"]}, {}):
                with self.subTest(metodo=metodo, caminho=caminho, cabecalhos=sorted(parcial)):
                    self.assertEqual(client.request(metodo, caminho, headers=parcial).status_code, 401)
        self.assertNotEqual(client.get("/api/pacote-local", headers=sessao).status_code, 401)
        self.assertNotEqual(client.get("/api/relatorio-mensal/tendencias?dias=30", headers=sessao).status_code, 401)

    @unittest.skipUnless(HTTP_TEST_AVAILABLE, "Optional httpx test dependency is not installed")
    def test_internal_clients_authenticate_with_cookie_and_header(self):
        import os
        import tempfile

        from domains import assistant_api
        from scripts import automacao_rotinas_chrome

        status, _ = assistant_api.asgi_transport(lambda: main.app, main.SERVER_PORT)("GET", "/api/automacao/estado", None, None)
        self.assertEqual(status, 200)
        with tempfile.TemporaryDirectory() as pasta, \
                patch.dict(os.environ, {"LOCALAPPDATA": pasta, "SIMPRESS_PORT": str(main.SERVER_PORT)}):
            self.assertEqual(automacao_rotinas_chrome.cabecalho_sessao_simpress(), {})
            sessao_local.gravar_segredo(main.SERVER_PORT)
            headers = automacao_rotinas_chrome.cabecalho_sessao_simpress()
        self.assertEqual(headers, sessao_local.cabecalhos_sessao(main.SERVER_PORT))
        client = TestClient(main.app, base_url=f"http://127.0.0.1:{main.SERVER_PORT}", client=("127.0.0.1", 1234))
        self.addCleanup(client.close)
        self.assertEqual(client.get("/api/automacao/estado", headers=headers).status_code, 200)

    def test_websocket_handshake_requires_loopback_host_and_same_origin(self):
        authority = f"localhost:{main.SERVER_PORT}".encode()
        same_origin = (b"origin", b"http://" + authority)
        cases = (
            (("127.0.0.1", 1234), [(b"host", authority), same_origin], True),
            (("127.0.0.1", 1234), [(b"host", authority)], False),
            (("127.0.0.1", 1234), [(b"host", authority), (b"origin", b"http://evil.example")], False),
            (("127.0.0.1", 1234), [(b"host", b"evil.example:80"), (b"origin", b"http://evil.example:80")], False),
            (("192.0.2.1", 1234), [(b"host", authority), same_origin], False),
            # /api/* over WebSocket needs the session like HTTP: cookie and X-Simpress-Sessao.
            (("127.0.0.1", 1234), [(b"host", authority), same_origin], False, "/api/ws"),
            (("127.0.0.1", 1234), [(b"host", authority), same_origin, *SESSION_HEADERS[:1]], False, "/api/ws"),
            (("127.0.0.1", 1234), [(b"host", authority), same_origin, *SESSION_HEADERS], True, "/api/ws"),
        )
        for client, headers, allowed, *caminho in cases:
            with self.subTest(client=client, headers=headers, caminho=caminho):
                messages = []
                reached = []

                async def endpoint(scope, receive, send):
                    reached.append(True)
                    await send({"type": "websocket.accept"})

                async def receive():
                    return {"type": "websocket.connect"}

                async def send(message):
                    messages.append(message)

                scope = {"type": "websocket", "path": caminho[0] if caminho else "/ws", "scheme": "ws",
                         "client": client, "headers": headers}
                asyncio.run(main.LocalRequestSafetyMiddleware(endpoint)(scope, receive, send))
                self.assertEqual(bool(reached), allowed)
                self.assertEqual(messages[0]["type"], "websocket.accept" if allowed else "websocket.close")


if __name__ == "__main__":
    unittest.main()
