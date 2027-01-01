"""Internal-only lifecycle coordinator for optional Compose services.

Docker socket access is powerful: isolate this container and do not publish its port.
"""

import json
import logging
import os
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import urlopen

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
LOG = logging.getLogger("service-controller")
IDLE_SECONDS = int(os.getenv("IDLE_SECONDS", "300"))
LEASE_SECONDS = int(os.getenv("LEASE_SECONDS", "90"))
GATEWAY_URL = os.getenv("GATEWAY_URL", "http://gateway:8091")
GROUPS = {
    "media": {
        "services": ("media",),
        "health": {"media": "http://media:8082/health"},
        "startup": 300,
    },
    "parsing": {
        # Surya must be ready before Marker begins parsing documents.
        "services": ("surya", "marker"),
        "health": {
            "surya": "http://surya:8000/health",
            "marker": "http://marker:8002/health",
        },
        "startup": 600,
    },
}
STATE = {
    key: {"lock": threading.RLock(), "leases": {}, "idle_since": None, "managed": False}
    for key in GROUPS
}


def gateway(service, operation):
    import json as _json
    from urllib.request import Request

    if service not in ("media", "marker", "surya") or operation not in (
        "start",
        "stop",
    ):
        raise ValueError("invalid gateway operation")
    req = Request(f"{GATEWAY_URL}/{operation}/{service}", data=b"", method="POST")
    with urlopen(req, timeout=60) as response:
        if response.status != 200:
            raise RuntimeError(f"Gateway returned {response.status}")
        return _json.loads(response.read())


def gateway_logs(service: str, tail: int = 200):
    if tail < 1 or tail > 1000:
        raise ValueError("Tail must be between 1 and 1000")

    parameters = urlencode({"tail": tail})
    url = f"{GATEWAY_URL}/logs/{service}?{parameters}"

    with urlopen(url, timeout=20) as response:
        result = json.load(response)

    return result


def healthy(url):
    try:
        with urlopen(url, timeout=3) as response:
            return response.status == 200
    except (URLError, TimeoutError, OSError):
        return False


def wait_until_healthy(service, url, timeout):
    """Wait for one service to become healthy, within its startup allowance."""
    deadline = time.monotonic() + timeout
    while not healthy(url):
        if time.monotonic() >= deadline:
            raise TimeoutError(f"{service} did not become healthy")
        time.sleep(2)


def ensure_running(group):
    spec = GROUPS[group]
    state = STATE[group]
    with state["lock"]:
        try:
            # Check every member, not only the group's primary API. A healthy
            # Marker endpoint does not mean its Surya inference dependency is ready.
            for service in spec["services"]:
                health_url = spec["health"][service]
                if healthy(health_url):
                    continue

                LOG.info("Starting %s service for %s", service, group)
                gateway(service, "start")
                # Mark the group as managed immediately. If startup fails after
                # one member starts, the reaper can eventually clean up the partial group.
                state["managed"] = True
                wait_until_healthy(service, health_url, spec["startup"])

            # A lease is issued only after every service in the group is healthy.
            state["managed"] = True
            lease = uuid.uuid4().hex
            state["leases"][lease] = time.monotonic() + LEASE_SECONDS
            state["idle_since"] = None
            return lease
        except Exception:
            if state["managed"] and not state["leases"]:
                state["idle_since"] = time.monotonic()
            raise


def touch(group, lease):
    state = STATE[group]
    with state["lock"]:
        if lease not in state["leases"]:
            return False
        state["leases"][lease] = time.monotonic() + LEASE_SECONDS
        return True


def release(group, lease):
    state = STATE[group]
    with state["lock"]:
        if lease not in state["leases"]:
            return False
        del state["leases"][lease]
        if not state["leases"]:
            state["idle_since"] = time.monotonic()
        return True


def recover_running_services():
    """Adopt partially or fully healthy optional service groups after restart."""
    now = time.monotonic()
    for group, spec in GROUPS.items():
        state = STATE[group]
        with state["lock"]:
            healthy_services = [
                service
                for service in spec["services"]
                if healthy(spec["health"][service])
            ]
            if healthy_services:
                state["managed"] = True
                state["idle_since"] = now
                LOG.info(
                    "Recovered running %s services: %s; waiting for leases or idle timeout",
                    group,
                    ", ".join(healthy_services),
                )


def reap_once(now=None):
    now = time.monotonic() if now is None else now
    for group, state in STATE.items():
        with state["lock"]:
            for lease, expiry in list(state["leases"].items()):
                if expiry <= now:
                    LOG.warning("Expired stale lease for %s", group)
                    del state["leases"][lease]
            if state["leases"] or not state["managed"]:
                continue
            if state["idle_since"] is None:
                state["idle_since"] = now
            if now - state["idle_since"] < IDLE_SECONDS:
                continue
            try:
                LOG.info("Stopping idle %s", group)

                if group == "parsing":
                    gateway("marker", "stop")
                    gateway("surya", "stop")
                else:
                    gateway("media", "stop")
                state["managed"] = False
                state["idle_since"] = None
            except Exception:
                LOG.exception("Failed to stop %s; will retry", group)


def reaper():
    while True:
        time.sleep(5)
        reap_once()


class Handler(BaseHTTPRequestHandler):
    def respond(self, status, data):
        raw = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        parsed = urlsplit(self.path)

        if parsed.path == "/health":
            return self.respond(200, {"status": "ok"})

        parts = parsed.path.strip("/").split("/")

        if len(parts) != 2 or parts[0] != "logs":
            return self.respond(404, {"error": "not found"})

        service = parts[1]

        try:
            parameters = parse_qs(parsed.query, keep_blank_values=True)
            tail_values = parameters.get("tail", ["200"])

            if len(tail_values) != 1:
                raise ValueError("Provide exactly one tail value")

            tail = int(tail_values[0])

            if tail < 1 or tail > 1000:
                raise ValueError("Tail must be between 1 and 1000")

        except ValueError as error:
            return self.respond(400, {"error": str(error)})

        try:
            result = gateway_logs(service, tail=tail)
            return self.respond(200, result)

        except HTTPError as error:
            status = 404 if error.code == 404 else 503
            message = (
                "Log service not found" if status == 404 else "Log gateway unavailable"
            )
            error.close()
            return self.respond(status, {"error": message})

        except (URLError, TimeoutError):
            LOG.exception("Log gateway request failed")
            return self.respond(503, {"error": "Log gateway unavailable"})

        except Exception:
            LOG.exception("Reading logs failed")
            return self.respond(503, {"error": "Unable to read service logs"})

    def log_request(self, code="-", size="-"):
        if self.path == "/health" and str(code) == "200":
            return

        super().log_request(code, size)

    def do_POST(self):
        if self.path not in ("/acquire", "/heartbeat", "/release"):
            return self.respond(404, {"error": "not found"})
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length > 2048 or length <= 0:
                return self.respond(400, {"error": "invalid request size"})
            body = json.loads(self.rfile.read(length))
            group = body.get("group")
            if group not in GROUPS:
                return self.respond(400, {"error": "unknown group"})
            if self.path == "/acquire":
                return self.respond(200, {"lease": ensure_running(group)})
            lease = body.get("lease", "")
            success = (
                touch(group, lease)
                if self.path == "/heartbeat"
                else release(group, lease)
            )
            return self.respond(200 if success else 404, {"ok": success})
        except Exception as exc:
            LOG.exception("Request failed")
            self.respond(503, {"error": str(exc)[:200]})


if __name__ == "__main__":
    recover_running_services()
    threading.Thread(target=reaper, daemon=True).start()
    ThreadingHTTPServer(("0.0.0.0", 8090), Handler).serve_forever()
