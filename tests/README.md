# Testing GlorpCat

All commands must be executed from the repository root, not from the tests/ directory.

GlorpCat provides an independent Docker testing environment through
`compose.test.yaml`. This allows developers to run tests against local,
uncommitted source code without starting the inference engine, downloading
model weights, or modifying the live conversation database.

### Prerequisites

- Docker and Docker Compose
- Docker Desktop with the WSL 2 backend (Windows)
- A local clone of the repository

### Build the Testing Environment

```bash
docker compose -f compose.test.yaml build
```

The testing environment reuses the GlorpCat application image.
Rebuilding is only necessary when dependencies or the Dockerfile change.

### Run All Tests

```bash
docker compose -f compose.test.yaml run --rm tests
```

### Run a Specific Test File

```bash
docker compose -f compose.test.yaml run --rm tests tests/test_executionContext.py -v
```

### Run a Specific Test Function

```bash
docker compose -f compose.test.yaml run --rm tests tests/test_controller.py::test_lease_and_release -v
```

### Stop at the First Failure

```bash
docker compose -f compose.test.yaml run --rm tests tests -x -v
```

### Display a Short Test Summary

```bash
docker compose -f compose.test.yaml run --rm tests tests -q
```

### Linux Permissions

On Linux systems where Docker requires elevated permissions, prefix the
commands with `sudo`.

### Testing Environment

- Uses the same Python environment and dependencies as the application.
- Mounts the local repository as read-only.
- Stores test-generated runtime data in an isolated temporary directory.
- Tests local source changes without requiring a Git commit or image rebuild.
- Does not require GPU or NPU access.
- Does not require a production `.env` file.
- Automatically removes the test container after execution.

Hardware-dependent inference and live service integration tests should be
performed separately on a compatible deployment machine.