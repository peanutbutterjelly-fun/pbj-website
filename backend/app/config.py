"""Settings read from environment variables (or a local .env file)."""

from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_name: str = "PBJ API"
    environment: str = "development"
    # Website addresses allowed to call the API from a browser
    cors_origins: list[str] = ["http://localhost:5173"]
    # The API's own help pages (/docs, /redoc, /openapi.json) list every route, admin ones too. Off unless switched on
    # (API_DOCS=true in a local .env); never on the live server.
    api_docs: bool = False

    # Supabase project, e.g. https://xxxx.supabase.co (used to check login tokens)
    supabase_url: str = ""
    # Postgres connection string. Locally the direct one; on Railway the IPv4 pooler one.
    database_url: str = ""
    # Supabase secret key: admin access (e.g. managing users). Not used yet; never send it to the website.
    supabase_secret_key: str = ""

    # The back office (staff-only admin screen) login. Only a scrambled fingerprint of the password lives here, never the
    # password itself. To change it, set ADMIN_PASSWORD_HASH on Railway (make one with: python -m app.admin_auth).
    admin_username: str = "pbj-admin"
    # No default: the back office stays shut until ADMIN_PASSWORD_HASH is set in the environment.
    # (A hash committed here would be public, and anyone could crack it offline at leisure.)
    admin_password_hash: str = ""

    @property
    def supabase_issuer(self) -> str:
        return self.supabase_url.rstrip("/") + "/auth/v1"


@lru_cache
def get_settings() -> Settings:
    return Settings()
