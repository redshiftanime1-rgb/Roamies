import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const VERSION = process.env.ROAMIES_VERSION || '0.1.66';

const app = express();
app.use(express.json());

// Inject a lightweight, widely-compatible (ES5/touch-safe) browser Tauri IPC bridge
// into desktop.html when loaded with ?host=web so showcase/roamies/host.js runs
// unmodified on Android (including older WebViews) and Windows browsers.
const WEB_TAURI_SHIM = `
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<script>
(function () {
  function sendToHost(msg) {
    try {
      if (window.__roamieHost) window.__roamieHost(msg);
    } catch (err) {
      if (window.console) console.error(err);
    }
  }
  function notifyParent(payload) {
    try {
      if (window.parent && window.parent.postMessage) {
        var out = { source: 'roamies-desktop' };
        for (var k in payload) {
          if (Object.prototype.hasOwnProperty.call(payload, k)) out[k] = payload[k];
        }
        window.parent.postMessage(out, '*');
      }
    } catch (e) {}
  }
  function getParam(name) {
    try {
      var m = new RegExp('[?&]' + name + '=([^&#]*)').exec(location.search);
      return m ? decodeURIComponent(m[1].replace(/\\+/g, ' ')) : '';
    } catch (e) {
      return '';
    }
  }
  var fakeResponses = {
    ui_ready: function () {
      setTimeout(function () {
        sendToHost({ kind: 'sound', on: true });
        sendToHost({ kind: 'look', look: getParam('look') || 'classic' });
        sendToHost({ kind: 'size', size: getParam('size') || 'default' });
        sendToHost({ kind: 'summon', show: true });
        notifyParent({ type: 'ready' });
      }, 80);
    },
    answer: function (msg) {
      if (!msg.text) return;
      notifyParent({ type: 'answer', text: msg.text });
      setTimeout(function () {
        sendToHost({ kind: 'agent', e: { type: 'start', agentish: false } });
        sendToHost({ kind: 'agent', e: { type: 'text', text: 'Preview mode: "' + msg.text + '" — connect the desktop app for live AI actions, screen reading, and voice.' } });
        sendToHost({ kind: 'agent', e: { type: 'done', speech: null } });
      }, 180);
    }
  };

  window.__TAURI__ = {
    core: {
      invoke: function (cmd, args) {
        args = args || {};
        if (cmd === 'sidecar_send' && args.msg) {
          var handler = fakeResponses[args.msg.type];
          if (handler) handler(args.msg);
          notifyParent({ type: 'sidecar_send', msg: args.msg });
        }
        return Promise.resolve(null);
      }
    }
  };

  // Pointer and touch tracking for desktop mice (Windows) and touchscreens (Android).
  function sendPtr(x, y) {
    if (window.__roamiePtr) {
      window.__roamiePtr(x, y, (window.performance && performance.now) ? performance.now() : Date.now());
    }
  }
  window.addEventListener('pointermove', function (e) {
    sendPtr(e.clientX, e.clientY);
  }, { passive: true });
  window.addEventListener('mousemove', function (e) {
    sendPtr(e.clientX, e.clientY);
  }, { passive: true });
  window.addEventListener('touchstart', function (e) {
    if (e.touches && e.touches[0]) sendPtr(e.touches[0].clientX, e.touches[0].clientY);
  }, { passive: true });
  window.addEventListener('touchmove', function (e) {
    if (e.touches && e.touches[0]) sendPtr(e.touches[0].clientX, e.touches[0].clientY);
  }, { passive: true });

  // Allow the parent launcher shell to drive the live Roamie companion.
  window.addEventListener('message', function (e) {
    var data = e.data;
    if (!data || data.target !== 'roamies-desktop') return;
    if (data.kind === 'host' && data.msg) {
      sendToHost(data.msg);
    } else if (data.kind === 'ptr') {
      sendPtr(data.x, data.y);
    } else if (data.kind === 'act' && data.action) {
      var tiles = (window.Roamie && window.Roamie.tiles) || [];
      for (var i = 0; i < tiles.length; i++) {
        var agent = tiles[i].creature && tiles[i].creature.agent;
        if (agent && agent.act) { agent.act(data.action); break; }
      }
    } else if (data.kind === 'demo_card') {
      sendToHost({ kind: 'agent', e: { type: 'start' } });
      sendToHost({ kind: 'agent', e: { type: 'text', text: 'Here is a quick preview:\\n- Drag me around or tap my buttons\\n- Switch looks between all 8 companions\\n- Open Panel or Setup guide above' } });
      sendToHost({ kind: 'agent', e: { type: 'done', speech: null } });
    }
  });
})();
</script>
`;

// Fallback hex palette for older Android WebViews & browsers without oklch() support.
const PANEL_COMPAT_CSS = `
@supports not (color: oklch(50% 0.1 180)) {
  :root {
    --bg: #0c1f21;
    --rail: #09181a;
    --panel: #183233;
    --hover: #214041;
    --line: #213d3f;
    --ink-3: #99bab5;
    --line-hi: #559c93;
    --selected: #163d3a;
  }
}
`;

// Proper headers for service worker and manifest.
app.get('/sw.js', (_req, res) => {
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Service-Worker-Allowed', '/');
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'public', 'sw.js'));
});

app.get('/manifest.webmanifest', (_req, res) => {
  res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
  res.sendFile(path.join(__dirname, 'public', 'manifest.webmanifest'));
});

app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, mode: 'web-preview', version: VERSION, platforms: ['android', 'windows', 'macos', 'linux'] });
});

app.get('/showcase/desktop.html', (req, res, next) => {
  if (req.query.host !== 'web') return next();
  const filePath = path.join(__dirname, 'showcase', 'desktop.html');
  fs.readFile(filePath, 'utf-8', (err, html) => {
    if (err) return next(err);
    const patched = html.replace('</head>', `${WEB_TAURI_SHIM}</head>`);
    res.type('html').send(patched);
  });
});

app.get('/showcase/panel/panel.css', (_req, res, next) => {
  const filePath = path.join(__dirname, 'showcase', 'panel', 'panel.css');
  fs.readFile(filePath, 'utf-8', (err, css) => {
    if (err) return next(err);
    res.type('text/css').send(`${css}\n${PANEL_COMPAT_CSS}`);
  });
});

app.use('/showcase', express.static(path.join(__dirname, 'showcase')));
app.use('/docs', express.static(path.join(__dirname, 'docs')));

app.get('/', (_req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, HOST, () => {
  console.log(`Roamies running at http://${HOST}:${PORT}`);
});
