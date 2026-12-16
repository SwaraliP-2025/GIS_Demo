# Railway Deployment Guide for CSMRDA GIS Portal

This guide explains how to deploy the backend API to Railway and host the frontend on GitHub Pages.

## What Gets Deployed Where

### Backend (Node.js + Python) → Railway
- `/import-layer/server/` directory
- Handles KML/SHP file imports, plot data, authentication
- Database: JSON file storage (automatically persisted)

### Frontend (HTML + JavaScript) → GitHub Pages
- Main HTML file: `CSMRDA Village GIS Portal (Demo).html`
- All supporting JS files and assets
- Configuration will automatically point to Railway backend URL

## Prerequisites

1. **Railway Account**: Sign up at https://railway.app (free tier available)
2. **GitHub Account**: For hosting frontend
3. **Git**: Installed on your machine

## Step 1: Create GitHub Repository for Backend

```bash
# Create a new repo on GitHub called "csmrda-gis-backend"
# Then push the backend code:

git clone <your-csmrda-repo-url>
cd "CSMRDA GIS"

# Create a new directory for Railway backend
mkdir csmrda-gis-backend
cd csmrda-gis-backend

# Copy backend files
cp -r ../import-layer/server/* .

# Initialize git
git init
git add .
git commit -m "Initial backend deployment setup"
git remote add origin https://github.com/YOUR_USERNAME/csmrda-gis-backend.git
git branch -M main
git push -u origin main
```

## Step 2: Deploy Backend to Railway

1. Go to https://railway.app
2. Click "Create New Project"
3. Select "Deploy from GitHub repo"
4. Connect your GitHub account
5. Select `csmrda-gis-backend` repository
6. Railway will auto-detect Node.js environment
7. Wait for deployment (~2-3 minutes)
8. Copy the generated URL (e.g., `https://csmrda-gis-backend-prod.up.railway.app`)

### Environment Variables to Set in Railway:
- `NODE_ENV`: `production`
- `PORT`: Leave blank (Railway assigns automatically)

## Step 3: Get Backend URL

After deployment completes:
1. Go to Railway Dashboard
2. Click your project
3. Find "Deployments" section
4. Copy the generated URL

**Important**: This URL is what your frontend will use to connect to the backend.

## Step 4: Update Frontend Configuration

Before pushing frontend to GitHub, update the API base URL in your code:

In `CSMRDA Village GIS Portal (Demo).html`, find the API client initialization and update:

```javascript
// Look for this line in importLayerMain.js or apiClient.js
const API_BASE = 'https://your-railway-url.up.railway.app';
// Instead of: http://127.0.0.1:3927
```

## Step 5: Deploy Frontend to GitHub Pages

1. Create a new GitHub repository called `csmrda-gis-portal` (or similar)
2. Push the frontend files:

```bash
mkdir csmrda-gis-portal
cd csmrda-gis-portal

# Copy frontend files
cp ../CSMRDA\ Village\ GIS\ Portal\ \(Demo\).html index.html
cp -r ../import-layer .

# Initialize git
git init
git add .
git commit -m "Initial frontend deployment"
git remote add origin https://github.com/YOUR_USERNAME/csmrda-gis-portal.git
git branch -M main
git push -u origin main
```

3. Enable GitHub Pages:
   - Go to repository Settings → Pages
   - Under "Source", select "main" branch
   - Save
   - Your site will be live at `https://YOUR_USERNAME.github.io/csmrda-gis-portal/`

## Step 6: Test the Live Deployment

1. Open your GitHub Pages URL
2. The frontend should load
3. Import a KML file
4. Check "Sanctioned layouts"
5. You should see the imported layouts on the map

## Troubleshooting

### "Cannot reach backend" error
- Verify Railway deployment completed successfully
- Check that the API URL in frontend matches your Railway URL
- Ensure CORS is enabled (it should be by default)

### Python dependency error on Railway
- Railway should auto-install from `requirements.txt`
- If it fails, check Railway logs in dashboard

### File uploads not persisting
- Railway's default storage is ephemeral (temporary)
- For persistent data, upgrade Railway plan or set up a database
- Currently, data persists for the session duration

## Data Persistence Options

### Current (Session-based, free):
- JSON file storage in `/import-layer/server/data/`
- Data persists while app is running
- Lost on deployment restart

### Recommended (Persistent, paid):
1. **Railway PostgreSQL**: Add database from Railway marketplace
2. **AWS S3**: Store uploaded files in S3
3. **MongoDB Atlas**: Free tier available

For now, the session-based storage works for demos and presentations.

## Next Steps After Deployment

1. Test all functionality with the live URLs
2. Share the GitHub Pages link with stakeholders
3. Backend API is only accessible from frontend (intentional - no public API)
4. For production: implement user authentication, database persistence, and backups

## Important Notes

- **Frontend URL**: Public, shareable (GitHub Pages)
- **Backend URL**: Public, accessible by frontend (Railway)
- **Data**: Currently not persisted after app restart
- **For tomorrow's presentation**: This setup is ready to go!
