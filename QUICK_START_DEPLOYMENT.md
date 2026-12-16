# Quick Start: Deploy to Railway in 5 Minutes

## For Tomorrow's Presentation - Do This Now:

### Part 1: Backend to Railway (3 minutes)

1. **Create GitHub repo** `csmrda-gis-backend` at github.com
2. **Copy backend files to new folder:**
   ```powershell
   mkdir csmrda-gis-backend
   cd csmrda-gis-backend
   # Copy everything from import-layer/server/ here
   ```

3. **Push to GitHub:**
   ```powershell
   git init
   git add .
   git commit -m "Backend"
   git branch -M main
   git remote add origin https://github.com/YOUR_USERNAME/csmrda-gis-backend.git
   git push -u origin main
   ```

4. **Go to railway.app:**
   - Sign up (free)
   - New Project → Deploy from GitHub
   - Select your repo
   - **Wait for "Active" status**
   - **Copy the URL** it generates

### Part 2: Update Frontend API URL (1 minute)

**Edit `import-layer/apiClient.js` line 1:**

Change:
```javascript
const API_BASE = (typeof window !== 'undefined' && window.CSMRDA_IMPORT_API) || 'http://127.0.0.1:3927';
```

To:
```javascript
const API_BASE = (typeof window !== 'undefined' && window.CSMRDA_IMPORT_API) || 'https://your-railway-url.up.railway.app';
```

(Replace `your-railway-url` with the actual URL from Railway)

### Part 3: Frontend to GitHub Pages (1 minute)

1. **Create GitHub repo** `csmrda-gis-portal` at github.com
2. **Copy files:**
   ```powershell
   mkdir csmrda-gis-portal
   cd csmrda-gis-portal
   # Copy: CSMRDA Village GIS Portal (Demo).html as index.html
   # Copy: entire import-layer folder
   # Copy: all .geojson files
   # Copy: all .png files
   ```

3. **Push to GitHub:**
   ```powershell
   git init
   git add .
   git commit -m "Frontend"
   git branch -M main
   git remote add origin https://github.com/YOUR_USERNAME/csmrda-gis-portal.git
   git push -u origin main
   ```

4. **Enable Pages:**
   - Repo Settings → Pages
   - Source: main branch
   - **Your site is now at:** `https://YOUR_USERNAME.github.io/csmrda-gis-portal/`

## ✅ Done! 

Your live URLs:
- **Frontend (share this):** `https://YOUR_USERNAME.github.io/csmrda-gis-portal/`
- **Backend (auto-connected):** `https://your-railway-url.up.railway.app`

## Test It:
1. Open frontend URL
2. Select Sawangi
3. Import KML file
4. Check "Sanctioned layouts"
5. See layouts on map

That's it! Works anywhere on the internet, no installation needed.
