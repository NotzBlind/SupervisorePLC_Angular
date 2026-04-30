from __future__ import annotations

from typing import Any


class OpcUaClient:
    def __init__(
        self,
        endpoint_url: str,
        *,
        security_mode: str = "None",
        security_policy: str = "None",
        username: str | None = None,
        password: str | None = None,
        session_timeout_ms: int = 60000,
    ) -> None:
        self.endpoint_url = str(endpoint_url or "").strip()
        self.security_mode = str(security_mode or "None").strip() or "None"
        self.security_policy = str(security_policy or "None").strip() or "None"
        self.username = (username or "").strip() or None
        self.password = password if password is not None else None
        self.session_timeout_ms = int(session_timeout_ms or 60000)
        self._client = None

    def _ensure_connected(self):
        if self._client is not None:
            return self._client
        try:
            from asyncua.sync import Client as SyncClient
        except Exception as exc:
            raise RuntimeError("Pacchetto asyncua non installato. Aggiungi la dipendenza per usare OPC UA.") from exc

        client = SyncClient(url=self.endpoint_url, timeout=max(1, int(self.session_timeout_ms / 1000)))
        if self.username:
            client.set_user(self.username)
            client.set_password(self.password or "")
        if self.security_mode != "None" or self.security_policy != "None":
            try:
                client.set_security_string(f"{self.security_policy},{self.security_mode}")
            except Exception as exc:
                raise RuntimeError(f"Configurazione security OPC UA non valida: {exc}") from exc
        client.connect()
        self._client = client
        return client

    def close(self) -> None:
        client = self._client
        self._client = None
        if client is None:
            return
        try:
            client.disconnect()
        except Exception:
            pass

    def read_node_value(self, node_id: str) -> Any:
        client = self._ensure_connected()
        node = client.get_node(str(node_id))
        return node.read_value()

    def write_node_value(self, node_id: str, value: Any) -> None:
        client = self._ensure_connected()
        node = client.get_node(str(node_id))
        node.write_value(value)

    def __del__(self) -> None:
        self.close()
