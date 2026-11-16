import httpx
import pytest

from app.services.tiktok import TikTokAPIError, parse_api_response


def _resp(status, body):
    return httpx.Response(status, json=body, request=httpx.Request("POST", "https://open.tiktokapis.com/x"))


def test_ok_returns_data():
    assert parse_api_response(_resp(200, {"data": {"a": 1}, "error": {"code": "ok"}})) == {"a": 1}


@pytest.mark.parametrize("code", ["spam_risk_too_many_posts", "spam_risk_user_banned_from_posting", "reached_active_user_cap"])
def test_posting_blocked_codes_on_200(code):
    with pytest.raises(TikTokAPIError) as exc_info:
        parse_api_response(_resp(200, {"data": {}, "error": {"code": code, "message": "m"}}))
    err = exc_info.value
    assert err.posting_blocked
    assert "try again" in err.user_message().lower() or "banned" in err.user_message().lower()


def test_error_code_read_from_4xx_body():
    with pytest.raises(TikTokAPIError) as exc_info:
        parse_api_response(_resp(403, {"error": {"code": "url_ownership_unverified", "message": "x"}}))
    assert exc_info.value.code == "url_ownership_unverified"
    assert exc_info.value.http_status == 403


def test_auth_and_transient_classification():
    auth = TikTokAPIError("access_token_invalid", http_status=401)
    assert auth.auth_error and not auth.transient
    assert TikTokAPIError("rate_limit_exceeded", http_status=429).transient
    assert TikTokAPIError("", http_status=503).transient


def test_non_json_5xx():
    resp = httpx.Response(502, text="bad gateway", request=httpx.Request("POST", "https://x"))
    with pytest.raises(TikTokAPIError) as exc_info:
        parse_api_response(resp)
    assert exc_info.value.code == "http_502"
    assert exc_info.value.transient


def test_auth_url_always_shows_consent_screen():
    from app.services.tiktok import tiktok_client

    url = tiktok_client.build_auth_url(state="s")
    assert url.startswith("https://www.tiktok.com/v2/auth/authorize/?")
    assert "disable_auto_auth=1" in url
    assert "scope=video.publish,user.info.basic" in url
