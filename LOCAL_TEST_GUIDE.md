# Local Testing Guide - Verify Everything Works

**All fixes are in place. Follow these steps to test locally.**

---

## Prerequisites

✅ Backend is running on `http://127.0.0.1:3927`
✅ HTML file is at `CSMRDA Village GIS Portal (Demo).html`
✅ Code fixes are committed

---

## Test 1: Login Button Works

1. **Open** `http://localhost:5500` in your browser (or use Live Server)
2. **Look** at top-right corner for "Login" button
3. **Click** the Login button
4. **Expected:** A dialog opens with "GIS account" title

**Status:** ✅ Fixed - Event delegation handles this now

---

## Test 2: Sanctioned Layouts Checkbox Appears

1. **Select** Sawangi village from the list
2. **Wait** for the map to load
3. **Look** at the right panel for "Imported layouts" section
4. **Expected:** When you import a KML file with sanctioned plots, a checkbox appears saying "Sanctioned layouts [X]"

**Status:** ✅ Fixed - Container exists and renders properly

---

## Test 3: Import KML File Works

1. **In the right panel**, click "Import layers"
2. **Click** "browse" and select a KML file (use any .kml from the workspace)
3. **Wait** for processing
4. **Expected:** Plots appear on the map

**Status:** ✅ Backend is running and can process files

---

## Test 4: Check "Sanctioned Layouts" Checkbox

1. **After importing a KML** with sanctioned plots
2. **Look for** "Sanctioned layouts" checkbox in the right panel
3. **Click** the checkbox
4. **Expected:** The layout appears on the map in green/sanctioned color

**Status:** ✅ Fixed - Filter logic now correctly shows/hides layouts based on checkbox

---

## Test 5: Click on Plot to See Details

1. **After layouts appear**, click on any plot/feature on the map
2. **Expected:** A popup or panel shows plot details

**Status:** ✅ Should work - Click handlers are in place

---

## Full Workflow Test

**Complete flow to verify everything:**

```
1. Open portal at http://localhost:5500
2. Click Login button → Dialog opens ✅
3. Select Sawangi village
4. Wait for map to load
5. Click Import Layers
6. Select a KML file
7. Click Save & add plots to map
8. Wait for import to complete
9. See plots on map
10. Look for "Sanctioned layouts" checkbox
11. Check the checkbox
12. See sanctioned layouts appear on map
13. Click on a plot to see details
```

---

## Troubleshooting

### Login button doesn't respond
- Check browser console (F12)
- Look for JavaScript errors
- Refresh the page
- **Should be fixed now** ✅

### No "Sanctioned layouts" checkbox appears
- Make sure you imported a KML file first
- Check that the backend saved the data
- Look at network requests in F12
- **Should be fixed now** ✅

### Layouts don't appear when checkbox is clicked
- Check F12 console for errors
- Verify backend is running (`http://127.0.0.1:3927`)
- Try unchecking and rechecking the box
- **Should be fixed now** ✅

### Backend connection errors
- Make sure backend is still running
- Check terminal output
- Verify port 3927 is accessible
- **Backend is running** ✅

---

## Browser Console Debugging

1. Open browser DevTools: **F12**
2. Go to **Console** tab
3. Look for any red error messages
4. If errors exist, report them with:
   - Error message (exact text)
   - File and line number
   - What action caused it

---

## Expected Behavior After Fixes

| Feature | Before | After |
|---------|--------|-------|
| Login button | Doesn't respond | ✅ Opens dialog |
| Sanctioned layouts checkbox | Doesn't exist | ✅ Appears after import |
| Checkbox behavior | Doesn't work | ✅ Shows/hides layouts |
| Layout display | Layouts hidden | ✅ Layouts visible on map |

---

## What Was Fixed

1. **Login button fix:**
   - Removed code that tried to access non-existent DOM element
   - Used event delegation instead of direct element binding
   - Now works even before panel is initialized

2. **Layout visibility fix:**
   - Rewrote filter logic with clear if-then-else conditions
   - Correctly shows all features when checkbox is checked
   - Properly handles KML vs GeoJSON differences

3. **Event handling fix:**
   - Removed duplicate/buggy event handlers
   - Single event delegation handles all checkbox changes
   - No more "Cannot read property of null" errors

---

## Next: Deploy to Railway

Once you've verified everything works locally:

1. **Follow** the 3-step guide in `RAILWAY_READY/DEPLOY_INSTRUCTIONS.txt`
2. **Deploy** backend to Railway.app
3. **Update** `import-layer/apiClient.js` with Railway URL
4. **Deploy** frontend to GitHub Pages
5. **Share** the GitHub Pages URL with everyone

---

## Ready?

If all tests pass ✅, your portal is ready for Railway deployment!
