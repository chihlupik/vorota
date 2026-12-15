"""Authentication, token rotation and role-based access tests."""

from __future__ import annotations

from typing import Any

from fastapi.testclient import TestClient

API = "/api/v1"


def test_register_creates_visitor_and_returns_tokens(client: TestClient) -> None:
    response = client.post(
        f"{API}/auth/register",
        json={
            "email": "new-user@example.com",
            "password": "StrongPass123!",
            "name": "Новый посетитель",
        },
    )

    assert response.status_code == 201
    body = response.json()
    assert body["access_token"]
    assert body["refresh_token"]
    assert body["user"]["email"] == "new-user@example.com"
    assert body["user"]["role"] == "visitor"
    assert "password" not in body["user"]


def test_register_rejects_duplicate_email(client: TestClient) -> None:
    payload = {
        "email": "duplicate@example.com",
        "password": "StrongPass123!",
        "name": "Первый",
    }
    assert client.post(f"{API}/auth/register", json=payload).status_code == 201

    response = client.post(f"{API}/auth/register", json=payload)

    assert response.status_code == 409
    assert response.json()["error"]["code"] == "email_taken"


def test_login_returns_tokens_and_me_works(client: TestClient) -> None:
    client.post(
        f"{API}/auth/register",
        json={
            "email": "login-user@example.com",
            "password": "StrongPass123!",
            "name": "Логин",
        },
    )

    response = client.post(
        f"{API}/auth/login",
        json={"email": "login-user@example.com", "password": "StrongPass123!"},
    )
    assert response.status_code == 200
    tokens = response.json()

    me = client.get(
        f"{API}/me",
        headers={"Authorization": f"Bearer {tokens['access_token']}"},
    )
    assert me.status_code == 200
    assert me.json()["email"] == "login-user@example.com"


def test_login_with_wrong_password_returns_401(client: TestClient) -> None:
    client.post(
        f"{API}/auth/register",
        json={
            "email": "wrong-pass@example.com",
            "password": "StrongPass123!",
            "name": "Ошибка",
        },
    )

    response = client.post(
        f"{API}/auth/login",
        json={"email": "wrong-pass@example.com", "password": "not-the-password"},
    )

    assert response.status_code == 401
    assert response.json()["error"]["code"] == "invalid_credentials"


def test_refresh_rotates_tokens_and_rejects_access_token(client: TestClient) -> None:
    registered = client.post(
        f"{API}/auth/register",
        json={
            "email": "refresh@example.com",
            "password": "StrongPass123!",
            "name": "Refresh",
        },
    ).json()

    refreshed = client.post(
        f"{API}/auth/refresh",
        json={"refresh_token": registered["refresh_token"]},
    )
    assert refreshed.status_code == 200
    assert refreshed.json()["access_token"]
    assert refreshed.json()["refresh_token"]

    rejected = client.post(
        f"{API}/auth/refresh",
        json={"refresh_token": registered["access_token"]},
    )
    assert rejected.status_code == 401


def test_profile_patch_updates_notification_settings(
    client: TestClient, visitor_headers: dict[str, str]
) -> None:
    response = client.patch(
        f"{API}/me",
        headers=visitor_headers,
        json={
            "name": "Обновлённое имя",
            "phone": "+7 921 111-22-33",
            "notify_email": False,
            "notify_telegram": True,
        },
    )

    assert response.status_code == 200
    body = response.json()
    assert body["name"] == "Обновлённое имя"
    assert body["phone"] == "+7 921 111-22-33"
    assert body["notify_email"] is False
    assert body["notify_telegram"] is True


def test_admin_endpoints_require_auth_and_admin_role(
    client: TestClient,
    visitor_headers: dict[str, str],
    admin_headers: dict[str, str],
) -> None:
    unauthenticated = client.get(f"{API}/admin/pages")
    assert unauthenticated.status_code == 401

    forbidden = client.get(f"{API}/admin/pages", headers=visitor_headers)
    assert forbidden.status_code == 403

    allowed = client.get(f"{API}/admin/pages", headers=admin_headers)
    assert allowed.status_code == 200
    assert allowed.json()["total"] == 0


def test_admin_requires_bearer_token_even_without_credentials(
    client: TestClient,
) -> None:
    response: Any = client.post(f"{API}/admin/check-in", json={"code": "whatever"})
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "unauthorized"
