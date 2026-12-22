# AirTrack

Мини-проект для предзащиты: React + Vite на фронтенде, FastAPI на backend.
Карта показывает самолёты из OpenSky Network; при недоступности источника API возвращает демонстрационные точки и помечает режим в интерфейсе.

## Запуск (Python 3.10+ и Node.js 18+)

### 1. Backend
```bash
cd backend
python -m venv .venv
# Windows: .venv\\Scripts\\activate
# macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --reload
```
API: http://localhost:8000/api/health и http://localhost:8000/api/aircraft

### 2. Frontend (в новом терминале)
```bash
cd frontend
npm install
npm run dev
```
Откройте http://localhost:5173

Backend обновляет данные по запросу; интерфейс автоматически запрашивает их каждые 15 секунд.
Для OpenSky можно задать OPENSKY_USERNAME и OPENSKY_PASSWORD в окружении. Без учётной записи публичный API может ограничивать частоту запросов.
