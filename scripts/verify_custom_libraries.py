#!/usr/bin/env python3
"""自定义媒体库专项验证：表单 payload → 校验 → 自动排序 → 客户端库清单。"""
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


class CustomLibraryApiTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="stashtool-custom-libraries-")
        self.settings = Settings(self.tmp.name)
        self.settings.update({"LIBRARY_ORDER": ["stash-scenes"]})
        app = FastAPI()
        app.include_router(build_admin_router())
        app.state.settings = self.settings
        app.state.stash = None
        app.state.started_at = time.time()
        self.client = TestClient(app)

    def tearDown(self):
        self.client.close()
        self.tmp.cleanup()

    def test_visual_payload_add_edit_delete_and_validation(self):
        with patch.dict(os.environ, {"ADMIN_AUTH_ENABLED": "false"}):
            row = {"id": "clib-1", "name": "测试库", "tags": "标签甲，标签乙", "logic": "any"}
            response = self.client.patch("/admin/api/settings", json={"CUSTOM_LIBRARIES": [row]})
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(self.settings.get("CUSTOM_LIBRARIES"), [{
                "id": "clib-1", "name": "测试库", "tags": ["标签甲", "标签乙"], "logic": "any",
            }])
            self.assertEqual(self.settings.get("LIBRARY_ORDER"), ["stash-scenes", "clib-1"])
            libraries = self.client.get("/admin/api/libraries").json()["items"]
            self.assertIn("clib-1", [lib["id"] for lib in libraries])

            row = {"id": "clib-1", "name": "测试库（改名）", "tags": ["标签甲"], "logic": "all"}
            response = self.client.patch("/admin/api/settings", json={"CUSTOM_LIBRARIES": [row]})
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(self.settings.get("LIBRARY_ORDER"), ["stash-scenes", "clib-1"])
            self.assertEqual(self.settings.get("CUSTOM_LIBRARIES")[0]["logic"], "all")

            response = self.client.patch("/admin/api/settings", json={"CUSTOM_LIBRARIES": []})
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(self.settings.get("LIBRARY_ORDER"), ["stash-scenes"])
            self.assertNotIn("clib-1", [lib["id"] for lib in
                                        self.client.get("/admin/api/libraries").json()["items"]])

            bad_rows = [
                [{"id": "clib-1", "name": "", "tags": ["标签"], "logic": "any"}],
                [{"id": "clib-1", "name": "空标签", "tags": [], "logic": "any"}],
                [{"id": "clib-1", "name": "重复", "tags": ["甲"]},
                 {"id": "clib-2", "name": "重复", "tags": ["乙"]}],
                [{"id": "clib-1", "name": "甲", "tags": ["甲"]},
                 {"id": "clib-1", "name": "乙", "tags": ["乙"]}],
            ]
            for rows in bad_rows:
                response = self.client.patch("/admin/api/settings", json={"CUSTOM_LIBRARIES": rows})
                self.assertEqual(response.status_code, 400, rows)


class TagGroupMergeTests(unittest.TestCase):
    """旧的「标签组库」（TAG_GROUPS）启动时并入自定义媒体库。"""

    def _write(self, tmp, payload):
        import json
        with open(os.path.join(tmp, "config.json"), "w", encoding="utf-8") as fh:
            json.dump(payload, fh, ensure_ascii=False)

    def test_tag_groups_expand_into_custom_libraries(self):
        with tempfile.TemporaryDirectory(prefix="stashtool-tag-groups-") as tmp:
            self._write(tmp, {
                "TAG_GROUPS": ["甲组", "乙组"],
                "CUSTOM_LIBRARIES": [
                    {"id": "clib-vr", "name": "VR", "tags": ["3D"], "logic": "any"},
                ],
                "LIBRARY_ORDER": ["stash-scenes", "clib-vr", "tag_groups", "stash-performers"],
                "PUBLIC_HIDE_LIBRARIES": ["tag-乙组", "stash-performers"],
            })
            settings = Settings(tmp)
            self.assertNotIn("TAG_GROUPS", settings._data)
            libs = settings.get("CUSTOM_LIBRARIES")
            # 现有库原样保留；新库按名字排序展开（乙组 U+4E59 < 甲组 U+7532）
            self.assertEqual(libs[0], {"id": "clib-vr", "name": "VR", "tags": ["3D"], "logic": "any"})
            self.assertEqual([(l["name"], l["tags"], l["logic"]) for l in libs[1:]],
                             [("乙组", ["乙组"], "any"), ("甲组", ["甲组"], "any")])
            self.assertEqual(settings.get("LIBRARY_ORDER"),
                             ["stash-scenes", "clib-vr", "clib-1", "clib-2", "stash-performers"])
            self.assertEqual(settings.get("PUBLIC_HIDE_LIBRARIES"), ["clib-1", "stash-performers"])
            # 挂到客户端库清单里就是普通自定义库，不再有 tag-* 磁贴
            from stashtool.emby.router import libraries
            tiles = {lib["id"] for lib in libraries(settings, include_hidden=True)}
            self.assertIn("clib-1", tiles)
            self.assertFalse(any(t.startswith("tag-") for t in tiles))
            # 幂等：再启动一次不重复迁移
            again = Settings(tmp)
            self.assertEqual(again.get("CUSTOM_LIBRARIES"), libs)
            self.assertEqual(again.get("LIBRARY_ORDER"), settings.get("LIBRARY_ORDER"))

    def test_tag_group_name_reuses_existing_library(self):
        with tempfile.TemporaryDirectory(prefix="stashtool-tag-groups-") as tmp:
            self._write(tmp, {
                "TAG_GROUPS": ["乙组", "丙组"],
                "CUSTOM_LIBRARIES": [
                    {"id": "clib-x", "name": "乙组", "tags": ["甲", "乙"], "logic": "all"},
                ],
                "LIBRARY_ORDER": ["tag_groups"],
            })
            settings = Settings(tmp)
            libs = {l["name"]: l for l in settings.get("CUSTOM_LIBRARIES")}
            self.assertEqual(set(libs), {"乙组", "丙组"})
            self.assertEqual(libs["乙组"]["id"], "clib-x")
            self.assertEqual(libs["乙组"]["tags"], ["甲", "乙"])
            # 展开顺序照旧按名字排序（丙组 U+4E19 < 乙组 U+4E59）
            self.assertEqual(settings.get("LIBRARY_ORDER"), ["clib-1", "clib-x"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
