from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_db_connection():
    res = client.get("/api/health/db")
    assert res.status_code == 200
    assert res.json() == {"database": "ok"}