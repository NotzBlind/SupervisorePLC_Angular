from __future__ import annotations

from typing import Any


class MySqlArchiveDb:
    def __init__(self, settings: dict[str, object]) -> None:
        self.settings = dict(settings or {})

    def _connect(self):
        try:
            import pymysql
        except Exception as exc:
            raise RuntimeError("PyMySQL non installato. Aggiungi la dipendenza per usare l'archivio storico MySQL.") from exc

        required = ("host", "user", "database")
        missing = [key for key in required if not self.settings.get(key)]
        if missing:
            raise RuntimeError(f"Configurazione MySQL storico incompleta: {', '.join(missing)}")

        return pymysql.connect(
            host=str(self.settings["host"]),
            port=int(self.settings.get("port") or 3306),
            user=str(self.settings["user"]),
            password=str(self.settings.get("password") or ""),
            database=str(self.settings["database"]),
            charset="utf8mb4",
            cursorclass=pymysql.cursors.DictCursor,
            autocommit=False,
        )

    def ensure_ready(self) -> None:
        table = self.table_name()
        conn = self._connect()
        try:
            with conn.cursor() as cur:
                cur.execute(
                    f"""
                    CREATE TABLE IF NOT EXISTS `{table}` (
                      source_id BIGINT NOT NULL,
                      plc_id VARCHAR(64) NOT NULL,
                      ts DATETIME NOT NULL,
                      tcm DOUBLE NULL,
                      oee DOUBLE NULL,
                      good_count BIGINT NULL,
                      scrap_count BIGINT NULL,
                      planned_value DOUBLE NULL,
                      run_value DOUBLE NULL,
                      down_value DOUBLE NULL,
                      PRIMARY KEY (source_id),
                      KEY ix_prod_archive_plc_ts (plc_id, ts)
                    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
                    """
                )
            conn.commit()
        finally:
            conn.close()

    def table_name(self) -> str:
        return str(self.settings.get("table") or "production_samples_archive")

    def archive_rows(self, rows: list[dict[str, Any]]) -> int:
        if not rows:
            return 0

        payload = [
            (
                int(row["id"]),
                row["plc_id"],
                row["ts"],
                row.get("tcm"),
                row.get("oee"),
                row.get("good_count"),
                row.get("scrap_count"),
                row.get("planned_value"),
                row.get("run_value"),
                row.get("down_value"),
            )
            for row in rows
        ]
        conn = self._connect()
        try:
            with conn.cursor() as cur:
                cur.executemany(
                    f"""
                    INSERT INTO `{self.table_name()}`(
                      source_id, plc_id, ts, tcm, oee, good_count, scrap_count, planned_value, run_value, down_value
                    )
                    VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                    ON DUPLICATE KEY UPDATE
                      plc_id=VALUES(plc_id),
                      ts=VALUES(ts),
                      tcm=VALUES(tcm),
                      oee=VALUES(oee),
                      good_count=VALUES(good_count),
                      scrap_count=VALUES(scrap_count),
                      planned_value=VALUES(planned_value),
                      run_value=VALUES(run_value),
                      down_value=VALUES(down_value);
                    """,
                    payload,
                )
            conn.commit()
            return len(rows)
        except Exception:
            try:
                conn.rollback()
            except Exception:
                pass
            raise
        finally:
            conn.close()

    def get_production_baselines(self, *, plc_ids: list[str], at_ts: str) -> dict[str, dict]:
        out: dict[str, dict] = {}
        conn = self._connect()
        try:
            with conn.cursor() as cur:
                for plc_id in plc_ids:
                    key = str(plc_id or "").strip()
                    if not key or key in out:
                        continue

                    cur.execute(
                        f"""
                        SELECT plc_id, ts, tcm, oee, good_count, scrap_count, planned_value, run_value, down_value
                        FROM `{self.table_name()}`
                        WHERE plc_id=%s AND ts <= %s
                        ORDER BY ts DESC, source_id DESC
                        LIMIT 1;
                        """,
                        (key, at_ts),
                    )
                    row = cur.fetchone()
                    if row is None:
                        cur.execute(
                            f"""
                            SELECT plc_id, ts, tcm, oee, good_count, scrap_count, planned_value, run_value, down_value
                            FROM `{self.table_name()}`
                            WHERE plc_id=%s AND ts >= %s
                            ORDER BY ts ASC, source_id ASC
                            LIMIT 1;
                            """,
                            (key, at_ts),
                        )
                        row = cur.fetchone()
                    if row is not None:
                        out[key] = dict(row)
        finally:
            conn.close()
        return out

    def list_production_samples(
        self,
        *,
        plc_ids: list[str] | None = None,
        since_ts: str | None = None,
        until_ts: str | None = None,
        limit: int = 5000,
    ) -> list[dict]:
        where_parts: list[str] = []
        params: list[object] = []

        cleaned_plc_ids = [str(item or "").strip() for item in (plc_ids or []) if str(item or "").strip()]
        if cleaned_plc_ids:
            placeholders = ",".join("%s" for _ in cleaned_plc_ids)
            where_parts.append(f"plc_id IN ({placeholders})")
            params.extend(cleaned_plc_ids)

        if since_ts:
            where_parts.append("ts >= %s")
            params.append(str(since_ts))

        if until_ts:
            where_parts.append("ts <= %s")
            params.append(str(until_ts))

        where_sql = f"WHERE {' AND '.join(where_parts)}" if where_parts else ""
        conn = self._connect()
        try:
            with conn.cursor() as cur:
                cur.execute(
                    f"""
                    SELECT plc_id, ts, tcm, oee, good_count, scrap_count, planned_value, run_value, down_value
                    FROM `{self.table_name()}`
                    {where_sql}
                    ORDER BY ts DESC, source_id DESC
                    LIMIT %s
                    """,
                    (*params, limit),
                )
                return list(cur.fetchall() or [])
        finally:
            conn.close()

    def clear_production_samples(self) -> None:
        conn = self._connect()
        try:
            with conn.cursor() as cur:
                cur.execute(f"DELETE FROM `{self.table_name()}`;")
            conn.commit()
        finally:
            conn.close()
