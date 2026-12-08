#!/usr/bin/env python3
"""客户端档案专项验证：卡片表单 payload → 校验 → 落盘 → 读回形状。

档案只在两处被读：`mapping/image_policy.resolve_from_request`（演员条目类型、
播放列表形态）。这里验的是「管理界面能写进去、写进去的是规范化后的形状」。
"""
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
from stashtool.settings import Settings  # noqa: E402


class ClientProfileApiTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="stashtool-client-profiles-")
        self.settings = Settings(self.tmp.name)
        app = FastAPI()
        app.include_router(build_admin_router())
        app.state.settings = self.settings
        app.state.stash = None
        app.state.started_at = time.time()
        self.client = TestClient(app)

    def tearDown(self):
        self.client.close()
        self.tmp.cleanup()

    def test_form_payload_roundtrip_and_validation(self):
        with patch.dict(os.environ, {"ADMIN_AUTH_ENABLED": "false"}):
            rows = [
                {"match": " Yamby ", "performer_type": "BoxSet", "playlist_native": True},
                {"match": "Dalvik", "playlist_native": "false"},
            ]
            response = self.client.patch("/admin/api/settings",
                                         json={"EMBY_CLIENT_PROFILES": rows})
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(self.settings.get("EMBY_CLIENT_PROFILES"), [
                {"match": "Yamby", "performer_type": "BoxSet", "playlist_native": True},
                {"match": "Dalvik", "performer_type": "Person", "playlist_native": False},
            ])
            # 读回（管理界面重新渲染卡片时吃这个形状）
            settings = self.client.get("/admin/api/settings").json()
            self.assertEqual(settings["EMBY_CLIENT_PROFILES"][0]["performer_type"], "BoxSet")

            # 旧 JSON 里的 poster_format 不再保留（海报形态只按 POSTER_CROP_TAGS 判定）
            response = self.client.patch("/admin/api/settings", json={
                "EMBY_CLIENT_PROFILES": [
                    {"match": "Infuse", "poster_format": "portrait",
                     "performer_type": "Person"},
                ],
            })
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(self.settings.get("EMBY_CLIENT_PROFILES"),
                             [{"match": "Infuse", "performer_type": "Person",
                               "playlist_native": False}])

            bad_rows = [
                "not a list",
                [{"match": "  "}],
                [{"match": "A"}, {"match": "a"}],
                [{"match": "A", "performer_type": "Series"}],
                ["plain string"],
            ]
            for value in bad_rows:
                response = self.client.patch("/admin/api/settings",
                                             json={"EMBY_CLIENT_PROFILES": value})
                self.assertEqual(response.status_code, 400, value)

            # 清空是合法状态：所有客户端走默认口径
            response = self.client.patch("/admin/api/settings",
                                         json={"EMBY_CLIENT_PROFILES": []})
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(self.settings.get("EMBY_CLIENT_PROFILES"), [])


if __name__ == "__main__":
    unittest.main(verbosity=2)
