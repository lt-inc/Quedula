from pydantic_settings import BaseSettings, SettingsConfigDict
from pydantic import Field


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = "postgresql+asyncpg://naeb:password@localhost:5432/naeb"
    s3_endpoint: str = "minio:9000"
    s3_access_key: str = "minioadmin"
    s3_secret_key: str = "minioadmin"
    s3_bucket: str = "naeb"
    tiktok_client_key: str = ""
    tiktok_client_secret: str = ""
    tiktok_redirect_uri: str = "https://www.quedula.me/api/auth/tiktok/callback"
    frontend_url: str = "https://www.quedula.me"
    encryption_key: str = ""  # Fernet key (base64-encoded 32 bytes)
    scheduler_interval_sec: int = 30
    otel_service_name: str = "naebalus"
    otel_exporter_otlp_endpoint: str = "http://tempo.monitoring.svc:4317"
    jwt_secret_key: str = "change-me-in-production"
    jwt_access_token_expire_minutes: int = 15
    jwt_refresh_token_expire_days: int = 7
    smtp_host: str = "mailserver-mail.mail.svc"
    smtp_port: int = 587
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_from_email: str = "noreply@legendary-trio.me"
    smtp_use_tls: bool = True
    # Refresh the TikTok access token when it expires within this many seconds.
    token_refresh_buffer_sec: int = Field(default=600, ge=0)
    # Public URL prefix that TikTok pulls videos from (PULL_FROM_URL).
    # Must be verified in the TikTok developer portal (Manage URL properties)
    # and must be served directly, without redirects.
    media_public_base_url: str = "https://www.quedula.me/api/media/"
    media_url_ttl_hours: int = Field(default=24, ge=1)
    # Worker: how long a claimed schedule is leased before it is considered stuck.
    publish_claim_lease_sec: int = Field(default=600, ge=60)
    publish_batch_size: int = Field(default=5, ge=1)
    # How long to keep polling TikTok before marking a post as unconfirmed.
    publish_status_timeout_hours: int = Field(default=24, ge=1)


settings = Settings()
