FROM python:3.12-slim

# 只装依赖，不 COPY 源码：源码由 compose 挂载进 /app，
# 改代码后自动重载（--reload），无需重建镜像。
ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONPATH=/app \
    STASHTOOL_CONFIG_DIR=/app/config

WORKDIR /app

# 兜底文字图标（generate_text_icon / compose_library_card）依赖系统字体：
# `util/images.py` 的 _FONT_PATHS / _CJK_FONT_PATHS 按这些绝对路径找，缺字体时
# Pillow 会退回内置位图字体——图标变成一小撮像素点、中文全是豆腐块。
RUN apt-get update \
 && apt-get install -y --no-install-recommends fonts-dejavu-core fonts-noto-cjk \
 && rm -rf /var/lib/apt/lists/*

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

EXPOSE 8096 8097

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD python -c "import os,sys,urllib.request; \
port=os.environ.get('PORT','18098'); \
sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:%s/emby/System/Info/Public' % port, timeout=3).status == 200 else 1)"

# 双端口：8096 = Emby 兼容，8097 = 管理界面（ADMIN_PORT 与 PORT 相同则并回单端口）
# STASHTOOL_RELOAD=1 时自建热重载监督（uvicorn --reload 只支持单 app 单端口）
ENV ADMIN_PORT=8097 \
    STASHTOOL_RELOAD=1 \
    STASHTOOL_WATCH_DIR=/app/stashtool
CMD ["python", "-m", "stashtool"]
