import importlib.util
import os
import threading
from pathlib import Path

os.environ.setdefault("PROJECT_DIR", "/tmp/test-project")

p = Path(__file__).resolve().parents[1] / "docker/controller/controller.py"
spec = importlib.util.spec_from_file_location("controller", p)
c = importlib.util.module_from_spec(spec)
spec.loader.exec_module(c)


def reset_state(group):
    state = c.STATE[group]
    with state["lock"]:
        state["leases"].clear()
        state["idle_since"] = None
        state["managed"] = False


def test_lease_and_release():
    reset_state("media")
    calls = []

    c.healthy = lambda url: bool(calls)
    c.gateway = lambda *args, **kwargs: calls.append(args)

    lease = c.ensure_running("media")

    assert calls == [("media", "start")]
    assert c.touch("media", lease)
    assert c.release("media", lease)
    assert c.STATE["media"]["idle_since"] is not None
    assert not c.release("media", lease)


def test_parsing_starts_surya_before_marker_when_both_are_down():
    reset_state("parsing")
    calls = []
    statuses = {url: False for url in c.GROUPS["parsing"]["health"].values()}
    urls = c.GROUPS["parsing"]["health"]

    def healthy(url):
        return statuses[url]

    def gateway(service, operation):
        calls.append((service, operation))
        if operation == "start":
            statuses[urls[service]] = True

    c.healthy = healthy
    c.gateway = gateway
    c.time.sleep = lambda _seconds: None

    lease = c.ensure_running("parsing")

    assert calls == [("surya", "start"), ("marker", "start")]
    assert lease in c.STATE["parsing"]["leases"]
    assert c.release("parsing", lease)


def test_parsing_starts_only_surya_when_marker_is_already_healthy():
    reset_state("parsing")
    calls = []
    urls = c.GROUPS["parsing"]["health"]
    statuses = {urls["surya"]: False, urls["marker"]: True}

    def healthy(url):
        return statuses[url]

    def gateway(service, operation):
        calls.append((service, operation))
        if operation == "start":
            statuses[urls[service]] = True

    c.healthy = healthy
    c.gateway = gateway
    c.time.sleep = lambda _seconds: None

    lease = c.ensure_running("parsing")

    assert calls == [("surya", "start")]
    assert c.release("parsing", lease)


def test_parsing_starts_only_marker_when_surya_is_already_healthy():
    reset_state("parsing")
    calls = []
    urls = c.GROUPS["parsing"]["health"]
    statuses = {urls["surya"]: True, urls["marker"]: False}

    def healthy(url):
        return statuses[url]

    def gateway(service, operation):
        calls.append((service, operation))
        if operation == "start":
            statuses[urls[service]] = True

    c.healthy = healthy
    c.gateway = gateway
    c.time.sleep = lambda _seconds: None

    lease = c.ensure_running("parsing")

    assert calls == [("marker", "start")]
    assert c.release("parsing", lease)


def test_parsing_does_not_restart_services_when_both_are_healthy():
    reset_state("parsing")
    calls = []
    urls = c.GROUPS["parsing"]["health"]
    c.healthy = lambda url: True
    c.gateway = lambda *args, **kwargs: calls.append(args)

    lease = c.ensure_running("parsing")

    assert calls == []
    assert c.release("parsing", lease)


def test_failed_parsing_start_does_not_issue_lease():
    reset_state("parsing")
    urls = c.GROUPS["parsing"]["health"]
    original_startup = c.GROUPS["parsing"]["startup"]
    calls = []
    statuses = {urls["surya"]: False, urls["marker"]: True}

    c.GROUPS["parsing"]["startup"] = 0
    c.healthy = lambda url: statuses[url]
    c.gateway = lambda service, operation: calls.append((service, operation))
    c.time.sleep = lambda _seconds: None

    try:
        try:
            c.ensure_running("parsing")
        except TimeoutError as error:
            assert "surya did not become healthy" in str(error)
        else:
            raise AssertionError("Surya startup failure must prevent lease issuance")

        state = c.STATE["parsing"]
        assert calls == [("surya", "start")]
        assert state["leases"] == {}
        assert state["managed"] is True
        assert state["idle_since"] is not None
    finally:
        c.GROUPS["parsing"]["startup"] = original_startup
        reset_state("parsing")


def test_concurrent_single_start():
    reset_state("parsing")
    calls = []
    statuses = {url: False for url in c.GROUPS["parsing"]["health"].values()}
    urls = c.GROUPS["parsing"]["health"]

    def healthy(url):
        return statuses[url]

    def gateway(service, operation):
        calls.append((service, operation))
        if operation == "start":
            statuses[urls[service]] = True

    c.healthy = healthy
    c.gateway = gateway
    c.time.sleep = lambda _seconds: None

    ids = []
    errors = []

    def acquire():
        try:
            ids.append(c.ensure_running("parsing"))
        except Exception as error:  # surfaced after joining worker threads
            errors.append(error)

    threads = [threading.Thread(target=acquire) for _ in range(4)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()

    assert errors == []
    assert calls == [("surya", "start"), ("marker", "start")]
    assert len(ids) == 4
    assert len(set(ids)) == 4

    for lease in ids:
        assert c.release("parsing", lease)


if __name__ == "__main__":
    test_lease_and_release()
    test_parsing_starts_surya_before_marker_when_both_are_down()
    test_parsing_starts_only_surya_when_marker_is_already_healthy()
    test_parsing_starts_only_marker_when_surya_is_already_healthy()
    test_parsing_does_not_restart_services_when_both_are_healthy()
    test_failed_parsing_start_does_not_issue_lease()
    test_concurrent_single_start()
    print("controller tests passed")
