// Render a small PNG for catalog clients that cannot display inline SVG.
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 128, height: 128 } });
  await page.setContent('<style>body{margin:0}</style>' + readFileSync('src/icon.svg', 'utf8'));
  await page.screenshot({ path: 'src/icon.png', omitBackground: true });
} finally {
  await browser.close();
}
