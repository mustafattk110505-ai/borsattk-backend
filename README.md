Borsattk Advanced Backend
------------------------
1. Copy .env.example to .env and fill API keys (TwelveData, NewsAPI, WhaleAlert optional)
2. npm install
3. npm start
Endpoints:
- GET /signals    -> current computed signals for tracked pairs
- Socket.io emits 'signal' events with real-time signal objects

Notes:
- This is a starter scaffold for a multi-source signal generator. For production, add
  robust error handling, connection pooling, request caching, rate-limit handling.
- WhaleAlert & News API integrations are placeholders. Add actual provider keys in .env
