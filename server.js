import express from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath, pathToFileURL } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true }));

// Static frontend files (public/)
app.use(express.static(path.join(__dirname, 'public')));

// Auto-load all routes from api/ folder
const apiDir = path.join(__dirname, 'api');
function walk(dir) {
  let results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results = results.concat(walk(full));
    else if (entry.name.endsWith('.js')) results.push(full);
  }
  return results;
}

if (fs.existsSync(apiDir)) {
  for (const file of walk(apiDir)) {
    const rel = path.relative(apiDir, file).replace(/\\/g, '/').replace(/\.js$/, '');
    const route = '/api/' + rel.replace(/\/index$/, '');
    const mod = await import(pathToFileURL(file).href);
    const handler = mod.default;
    if (typeof handler === 'function') {
      app.all(route, (req, res) => handler(req, res));
      console.log('Loaded API route:', route);
    }
  }
}

// Health check
app.get('/health', (req, res) => res.json({ status: 'ok', app: 'Drexi 10 Offerwall' }));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Drexi 10 running on port ${PORT}`));
