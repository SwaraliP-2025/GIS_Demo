# Railway Deployment - Ready to Push

**Everything is prepared. Just follow these 3 steps.**

---

## Step 1: Create GitHub Repo for Backend

1. Go to github.com
2. New Repository
3. Name: `csmrda-gis-backend`
4. Public ✓
5. Create (don't add README)

---

## Step 2: Push Backend Files to GitHub

```powershell
cd "RAILWAY_READY\server"

git init
git config user.name "Your Name"
git config user.email "your@email.com"
git add .
git commit -m "CSMRDA GIS Backend"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/csmrda-gis-backend.git
git push -u origin main
```

Replace `YOUR_USERNAME` with your GitHub username.

---

## Step 3: Deploy on Railway

1. Go to railway.app
2. Sign up (free)
3. New Project
4. Deploy from GitHub repo
5. Select `csmrda-gis-backend`
6. Wait for green "Active" status
7. Copy the generated URL (looks like: `https://csmrda-gis-backend-prod.up.railway.app`)

**Save this URL!**

---

## Step 4: Update Frontend API (Critical!)

**Edit:** `import-layer/apiClient.js` (line 1)

Change from:
```javascript
const API_BASE = (typeof window !== 'undefined' && window.CSMRDA_IMPORT_API) || 'http://127.0.0.1:3927';
```

To (using the Railway URL from Step 3):
```javascript
const API_BASE = (typeof window !== 'undefined' && window.CSMRDA_IMPORT_API) || 'https://your-railway-url.up.railway.app';
```

---

## Step 5: Deploy Frontend to GitHub Pages

1. Create GitHub repo: `csmrda-gis-portal` (public)
2. Copy these files:
   - `CSMRDA Village GIS Portal (Demo).html` → rename to `index.html`
   - `import-layer/` (entire folder)
   - All `.geojson` files
   - All `.png` files

3. Push to GitHub:
```powershell
git init
git config user.name "Your Name"
git config user.email "your@email.com"
git add .
git commit -m "CSMRDA GIS Portal"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/csmrda-gis-portal.git
git push -u origin main
```

4. Enable Pages:
   - Go to repo → Settings → Pages
   - Source: main branch
   - Wait 2 minutes

Your site: `https://YOUR_USERNAME.github.io/csmrda-gis-portal/`

---

## Done!

Share this URL: `https://YOUR_USERNAME.github.io/csmrda-gis-portal/`

Backend connects automatically!

---

## What's Inside

**RAILWAY_READY/server/** contains:
- ✅ server.js (ready for Railway)
- ✅ auth.js (authentication)
- ✅ gdb_worker.py (geospatial processing)
- ✅ package.json (Node dependencies)
- ✅ requirements.txt (Python dependencies)
- ✅ .railway.json (Railway configuration)
- ✅ nixpacks.toml (build config)
- ✅ app.json (deployment config)

That's everything needed!
