from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_health():
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_api_help_pages_are_off_unless_switched_on(monkeypatch):
    from app import config
    from app.main import create_app

    def pages(on: str) -> list[int]:
        monkeypatch.setenv("API_DOCS", on)
        config.get_settings.cache_clear()
        try:
            local = TestClient(create_app())
            return [local.get(path).status_code for path in ("/docs", "/redoc", "/openapi.json")]
        finally:
            config.get_settings.cache_clear()

    assert pages("false") == [404, 404, 404]  # the live server never lists its routes
    assert pages("true") == [200, 200, 200]  # a local .env can switch them on


def test_browser_remembers_the_permission_check():
    from app.main import create_app

    with TestClient(create_app()) as c:
        r = c.options("/api/health", headers={"Origin": "http://localhost:5173", "Access-Control-Request-Method": "GET"})
        assert r.headers["access-control-max-age"] == "7200"


def test_large_replies_are_compressed():
    from app.main import create_app

    app = create_app()
    app.add_api_route("/big", lambda: {"text": "pbj " * 1000})
    with TestClient(app) as c:
        assert c.get("/big", headers={"Accept-Encoding": "gzip"}).headers["content-encoding"] == "gzip"
        assert "content-encoding" not in c.get("/api/health", headers={"Accept-Encoding": "gzip"}).headers
