import pytest
from mcp.server.transport_security import TransportSecurityMiddleware
from starlette.requests import HTTPConnection


@pytest.mark.parametrize(("host", "origin", "status"), [
    ("localhost:14800", None, None),
    ("127.0.0.1:8000", "http://localhost:3000", None),
    ("[::1]:14800", None, None),
    ("api.example.invalid", "https://api.example.invalid", None),
    ("api.example.invalid:443", "https://work.example.invalid:8443", None),
    ("api.example.invalid:444", None, 421),
    ("work.example.invalid:8443", None, 421),
    ("other.example.invalid", None, 421),
    ("localhost:14800", "https://other.example.invalid", 403),
    ("localhost:14800", "http://work.example.invalid:8443", 403),
    ("localhost:14800", "null", 403),
    (None, None, 421),
])
async def test_mcp_transport_validates_host_and_origin(host, origin, status):
    from app.config import Settings
    from app.mcp.server import _transport_security

    settings = Settings(
        _env_file=None,
        public_api_url="https://api.example.invalid:443/edge",
        public_base_url="https://work.example.invalid:8443/ui",
    )
    middleware = TransportSecurityMiddleware(_transport_security(settings))
    headers = [(key.encode(), value.encode()) for key, value in (("host", host), ("origin", origin)) if value]
    response = await middleware.validate_request(HTTPConnection({"type": "http", "headers": headers}))
    assert (None if response is None else response.status_code) == status


def test_unconfigured_api_has_only_loopback_and_mcp_instances_enable_protection():
    from app.config import Settings
    from app.mcp.server import _transport_security, mcp, mcp_git, mcp_work

    settings = Settings(_env_file=None, public_api_url=None, public_base_url="https://*.example.invalid")
    policy = _transport_security(settings)
    assert "*" not in policy.allowed_hosts
    assert set(policy.allowed_hosts) == {"localhost", "localhost:*", "127.0.0.1", "127.0.0.1:*", "[::1]", "[::1]:*"}
    assert not any("example.invalid" in origin for origin in policy.allowed_origins)
    assert all(instance.settings.transport_security.enable_dns_rebinding_protection
               for instance in (mcp, mcp_work, mcp_git))
