#!/usr/bin/env python3
"""数据桥专项验证：全部使用临时目录，不读写运行中的 config。"""
from __future__ import annotations

import os
from pathlib import Path
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from stashtool.admin.api import build_admin_router  # noqa: E402
from stashtool.emby import bridge_store  # noqa: E402
from stashtool.settings import Settings  # noqa: E402


class LegacySettings:
    def __init__(self, config_dir: str, values: dict):
        self.config_dir = config_dir
        self.values = dict(values)

    def get(self, key: str):
        return self.values.get(key)


class BridgeStoreTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="stashtool-bridges-")
        self.settings = LegacySettings(self.tmp.name, {
            "AVDB_API_URL": "http://legacy-avdb",
            "AVDB_API_KEY": "legacy-avdb-secret",
        })

    def tearDown(self):
        self.tmp.cleanup()

    def test_single_migration_disable_clear_and_custom(self):
        bridge_store.ensure(self.settings)
        self.assertTrue(os.path.isfile(bridge_store.store_path(self.tmp.name)))
        self.assertEqual(bridge_store.value(self.settings, "avdb", "base"),
                         "http://legacy-avdb")
        self.assertEqual(bridge_store.value(self.settings, "avdb", "key"),
                         "legacy-avdb-secret")

        # 文件建立后，旧配置不再参与取值，也不会把清空/停用覆盖回去。
        self.settings.values["AVDB_API_URL"] = "http://changed-legacy"
        self.settings.values["AVDB_API_KEY"] = "changed-legacy-secret"
        rows = bridge_store.load(self.tmp.name)
        avdb = next(row for row in rows if row["id"] == "avdb")
        avdb["enabled"] = False
        bridge_store.save(self.tmp.name, {"bridges": rows})
        self.assertEqual(bridge_store.value(self.settings, "avdb", "base"), "")
        self.assertEqual(bridge_store.value(self.settings, "avdb", "key"), "")
        avdb["enabled"] = True
        avdb["base"] = ""
        avdb["key"] = ""
        bridge_store.save(self.tmp.name, {"bridges": rows})
        bridge_store.ensure(self.settings)
        self.assertEqual(bridge_store.value(self.settings, "avdb", "base"), "")
        self.assertEqual(bridge_store.value(self.settings, "avdb", "key"), "")

        # 自定义条目按 id 直接读取，无需注册任何环境变量。
        rows.append({"id": "future-source", "name": "未来数据源",
                     "base": "http://future", "key": "future-key", "enabled": True})
        bridge_store.save(self.tmp.name, {"bridges": rows})
        self.assertEqual(bridge_store.value(self.settings, "future-source", "base"),
                         "http://future")
        self.assertEqual(bridge_store.value(self.settings, "future-source", "key"),
                         "future-key")

    def test_mask_roundtrip_preserves_secret(self):
        bridge_store.ensure(self.settings)
        rows = bridge_store.load(self.tmp.name, mask=True)
        self.assertEqual(next(r for r in rows if r["id"] == "avdb")["key"],
                         bridge_store.MASK)
        bridge_store.save(self.tmp.name, {"bridges": rows})
        raw = bridge_store.load(self.tmp.name)
        self.assertEqual(next(r for r in raw if r["id"] == "avdb")["key"],
                         "legacy-avdb-secret")
        self.assertNotIn("legacy-avdb-secret", str(bridge_store.masked(raw)))


class AdminBridgeApiTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="stashtool-bridge-api-")
        self.settings = Settings(self.tmp.name)
        bridge_store.ensure(self.settings)
        rows = bridge_store.load(self.tmp.name)
        rows[0]["base"] = "http://avdb-test"
        rows[0]["key"] = "unit-secret-do-not-use"
        rows.append({"id": "custom", "name": "自定义", "base": "http://custom",
                     "key": "custom-secret", "enabled": True, "note": "原备注"})
        bridge_store.save(self.tmp.name, {"bridges": rows})
        app = FastAPI()
        app.include_router(build_admin_router())
        app.state.settings = self.settings
        app.state.stash = None
        app.state.started_at = time.time()
        self.client = TestClient(app)

    def tearDown(self):
        self.client.close()
        self.tmp.cleanup()

    def test_masked_save_and_backup_restore(self):
        with patch.dict(os.environ, {"ADMIN_AUTH_ENABLED": "false"}):
            response = self.client.get("/admin/api/bridges")
            self.assertEqual(response.status_code, 200)
            rows = response.json()["bridges"]
            self.assertEqual(next(r for r in rows if r["id"] == "avdb")["key"],
                             bridge_store.MASK)
            next(r for r in rows if r["id"] == "custom")["note"] = "已修改"
            response = self.client.put("/admin/api/bridges", json={"bridges": rows})
            self.assertEqual(response.status_code, 200)
            self.assertNotIn("unit-secret-do-not-use", response.text)
            self.assertNotIn("custom-secret", response.text)
            self.assertEqual(bridge_store.value(self.settings, "avdb", "key"),
                             "unit-secret-do-not-use")

            response = self.client.get("/admin/api/backup")
            self.assertEqual(response.status_code, 200)
            backup = response.json()
            self.assertIn("bridges", backup)
            self.assertEqual(next(r for r in backup["bridges"] if r["id"] == "avdb")["key"],
                             "unit-secret-do-not-use")

            changed = bridge_store.load(self.tmp.name)
            next(r for r in changed if r["id"] == "custom")["name"] = "尚未恢复"
            bridge_store.save(self.tmp.name, {"bridges": changed})
            response = self.client.post("/admin/api/restore", json=backup)
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.json()["bridges_restored"], len(backup["bridges"]))
            restored = bridge_store.load(self.tmp.name)
            self.assertEqual(next(r for r in restored if r["id"] == "custom")["note"],
                             "已修改")
            self.assertEqual(next(r for r in restored if r["id"] == "avdb")["key"],
                             "unit-secret-do-not-use")


if __name__ == "__main__":
    unittest.main(verbosity=2)
