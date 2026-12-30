FROM python:3.13-alpine
WORKDIR /studio
RUN pip install --no-cache-dir --only-binary=:all: aiohttp==3.14.5 tzdata
COPY history81.py monitor.py bridge.py app.js index.html icon.png ./
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
CMD ["python","bridge.py"]
