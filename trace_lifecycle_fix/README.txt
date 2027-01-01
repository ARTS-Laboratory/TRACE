TRACE parsing-service lifecycle fix

Base revision inspected: 1064d587f5b4bea5db72e194fba10b7575cab13b

Files in this bundle:
  docker/controller/controller.py
  docker/gateway/gateway.py
  tests/test_controller.py
  tests/test_gateway.py

What changes:
- The parsing service group checks both Surya and Marker health endpoints.
- Surya is started and awaited before Marker; already healthy services are not restarted.
- A parsing lease is issued only after every service in the group is healthy.
- A partial startup remains marked as managed and receives an idle timestamp if startup fails, allowing normal cleanup/retry behavior.
- Gateway Docker API timeout is 45 seconds, leaving 15 seconds of overhead beyond the 30-second Docker stop grace period.
- No model versions, GPU settings, IDLE_SECONDS, LEASE_SECONDS, Compose settings, or font mounts are changed.

Validation performed against this isolated bundle:
  python3 tests/test_controller.py  -> passed
  python3 tests/test_gateway.py     -> passed

The bundle contains replacement files only. Copy them into the matching paths in your TRACE checkout. Review your working tree first; do not overwrite unrelated local edits to these four files.
