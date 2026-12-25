# Parley artwork

The two speech bubbles are the same mark in the README and the local UI.
The 72 by 72 transparent `logo.png` is also the browser icon. Its editable
source, `logo.svg`, comes from Parley's original artwork in
[`vhata/particle`](https://github.com/vhata/particle/blob/ff9d3b3ddb03706d49c34cec1e33ecc0985c2e9c/maintenance/previews/parley/logo.svg).
For a new icon, render that SVG at 288 by 288 on a transparent background
and downsample to 72 by 72 with a Lanczos filter. Check it at 16, 33 and
72 pixels against light and dark backgrounds.

The social preview illustrates a conversation about a login bug. Edit
`social-preview.svg`, then export the 1280 by 640 PNG from the repository
root using Node.js, Playwright and Chrome. This uses the same Playwright
installation as the optional browser checks.

```sh
node <<'NODE'
const { chromium } = require('playwright')
const { pathToFileURL } = require('node:url')
;(async () => {
  const browser = await chromium.launch({ channel: 'chrome', args: ['--disable-gpu'] })
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 640 } })
    await page.goto(pathToFileURL(process.cwd() + '/assets/social-preview.svg').href)
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: 'assets/social-preview.png' })
  } finally {
    await browser.close()
  }
})()
NODE
```

The card uses Helvetica Neue and Menlo on macOS. Fonts and browser
versions affect the result. Check the line lengths and bubble edges,
then confirm the PNG is under 1 MB before uploading it in GitHub's
**Settings > General > Social preview**. Committing the file alone
does not update GitHub's preview.
