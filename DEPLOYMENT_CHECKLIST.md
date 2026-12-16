# CSMRDA GIS Portal - Deployment Checklist

## ✅ What You Need to Do (5 Steps, ~20 minutes total)

### Step 1: Create Backend GitHub Repository
- [ ] Go to github.com and create new repository: `csmrda-gis-backend`
- [ ] Make it **public** (required for Railway)
- [ ] Do NOT add README/license
- [ ] Copy the HTTPS URL

### Step 2: Prepare Backend Files
```bash
# In your local workspace, run:
cd "e:\Drive E Data\MIPL Docs\CSMRDA\GIS"

# Initialize new git repo for backend
mkdir -p deployment/backend
cd deployment/backend
git init

# Copy all backend files
copy-item -Recurse "..\..\import-layer\server\*" .

# Configure git
git config user.name "Your Name"
git config user.email "your.email@example.com"
git add .
git commit -m "Initial backend setup for Railway"

# Add remote and push
git remote add origin https://github.com/YOUR_USERNAME/csmrda-gis-backend.git
git branch -M main
git push -u origin main
```

### Step 3: Deploy to Railway
- [ ] Go to https://railway.app
- [ ] Sign up (free account)
- [ ] Click "New Project"
- [ ] Select "Deploy from GitHub repo"
- [ ] Connect your GitHub account
- [ ] Select `csmrda-gis-backend` repository
- [ ] Let Railway auto-detect and build
- [ ] Wait for green "Active" status
- [ ] Copy the generated URL (looks like: `https://csmrda-gis-backend-prod.up.railway.app`)
- [ ] **Save this URL - you'll need it next**

### Step 4: Update Frontend API Configuration

**Find this file and update it:**

File: `import-layer/apiClient.js` (line 1)

Change from:
```javascript
const API_BASE = 'http://127.0.0.1:3927';
```

To:
```javascript
const API_BASE = 'https://your-railway-url.up.railway.app';
```

Replace `your-railway-url` with the actual URL from Step 3.

### Step 5: Deploy Frontend to GitHub Pages
- [ ] Create new GitHub repository: `csmrda-gis-portal` (public)
- [ ] Copy the HTTPS URL

```bash
# In your local workspace
cd "e:\Drive E Data\MIPL Docs\CSMRDA\GIS"

mkdir -p deployment/frontend
cd deployment/frontend
git init

# Copy frontend files
copy-item "..\..\CSMRDA Village GIS Portal (Demo).html" "index.html"
copy-item -Recurse "..\..\import-layer" "import-layer"
copy-item -Recurse "..\..\*.geojson" .
copy-item "..\..\*.png" .

# Commit and push
git config user.name "Your Name"
git config user.email "your.email@example.com"
git add .
git commit -m "Frontend deployment to GitHub Pages"

git remote add origin https://github.com/YOUR_USERNAME/csmrda-gis-portal.git
git branch -M main
git push -u origin main
```

### Step 6: Enable GitHub Pages
- [ ] Go to your `csmrda-gis-portal` repository
- [ ] Settings → Pages
- [ ] Under "Source", select "main" branch
- [ ] Click Save
- [ ] Wait 1-2 minutes
- [ ] Your site will be live at: `https://YOUR_USERNAME.github.io/csmrda-gis-portal/`

## ✅ Verification Checklist

After deployment, verify everything works:

- [ ] Frontend loads at GitHub Pages URL
- [ ] Can select Sawangi village
- [ ] Can import a KML file
- [ ] Can check "Sanctioned layouts" checkbox
- [ ] Layouts appear on the map
- [ ] Can click on plots to see details
- [ ] No "Cannot reach backend" errors in browser console

## 🚀 Final URLs for Presentation

**Frontend URL** (share this with everyone):
```
https://YOUR_USERNAME.github.io/csmrda-gis-portal/
```

**Backend URL** (backend only, frontend connects automatically):
```
https://your-railway-url.up.railway.app
```

## ⚠️ Important Notes

1. **Data Storage**: Currently stores data in memory + JSON files
   - Data persists while app is running
   - Resets when Railway restarts (usually automatic weekly)
   - For production: add PostgreSQL database

2. **Performance**: 
   - First load may take 5-10 seconds (Railway cold start)
   - Subsequent loads are fast
   - Import of large KML files may take 10-30 seconds

3. **Sharing with Others**:
   - Just share the GitHub Pages URL
   - Works on any device with internet
   - No installation required
   - Works on mobile devices

## 🔧 If Something Goes Wrong

**Frontend not loading?**
- Check GitHub Pages is enabled in Settings → Pages
- Verify URL is correct (check repo name spelling)
- Wait 2-3 minutes for first deployment to complete

**Backend error when importing?**
- Check Railway dashboard for errors
- Verify API URL in `apiClient.js` is correct
- Look at browser console (F12) for error messages

**Layouts not showing?**
- Backend may be restarting (wait 1-2 minutes)
- Check you're using the correct Sawangi village
- Try importing the sample KML file first

## ✅ Ready to Present?

Once all checkboxes above are marked:
- ✅ You can present the live portal to stakeholders
- ✅ Share the GitHub Pages URL with anyone
- ✅ They can test it from any device
- ✅ No local setup needed!

**Timeline**: Following this checklist should take about 15-20 minutes total.
