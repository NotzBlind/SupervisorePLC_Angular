from __future__ import annotations

from .mysql import MySqlArchiveDb


def get_archive_backend(config: dict[str, object] | None):
    settings = dict(config or {})
    if not bool(settings.get("enabled")):
        return None

    provider = str(settings.get("provider") or "mysql").strip().lower()
    if provider == "mysql":
        return MySqlArchiveDb(settings)
    raise RuntimeError(f"Provider archivio non supportato: {provider}")


__all__ = ["MySqlArchiveDb", "get_archive_backend"]
