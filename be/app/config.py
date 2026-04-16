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
    tiktok_redirect_uri: str = "https://www.legendary-trio.me/api/auth/tiktok/callback"
    frontend_url: str = "https://www.legendary-trio.me"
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
    publish_api_key: str = ""
    publish_endpoint_max_video_mb: int = Field(default=256, ge=1)
    publish_endpoint_rate_limit_sec: int = Field(default=10, ge=0)
    publish_poll_interval_sec: int = Field(default=10, ge=1)
    publish_poll_max_attempts: int = Field(default=30, ge=1)
    publish_token_refresh_buffer_sec: int = Field(default=30, ge=0)


settings = Settings()
