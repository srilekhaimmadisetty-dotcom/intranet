# Internal Portal — frontend (Vercel)

Static chat UI (plain HTML/CSS/JS, no build step). Talks to the FastAPI backend
running on a Hugging Face Space.

## Deploy on Vercel

1. Import the repo in Vercel and set **Root Directory** to `webapp/frontend`.
2. Framework preset: **Other** (it's static — no build command needed).
3. Before (or right after) deploying, set the backend URL: edit **`config.js`**:
   ```js
   window.API_BASE = "https://your-user-your-space.hf.space";
   ```
   (then redeploy). The frontend reads this at runtime — no env/build wiring.
4. Add that Vercel URL to the backend's `ALLOWED_ORIGINS` Space variable so CORS
   allows it.

## Run locally

Easiest: run the backend locally (`uvicorn ... --port 7860`) — it serves this
folder at http://localhost:7860 with `config.js` left as `""` (same origin).

Or serve standalone and point at a remote backend:
```bash
cd webapp/frontend
# set window.API_BASE in config.js to your backend URL first
python3 -m http.server 5500
# open http://localhost:5500
```
