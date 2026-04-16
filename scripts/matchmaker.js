#!/usr/bin/env node
// matchmaker.js — Runs in GitHub Actions, reads pool, writes daily matches, prunes old files

const fs   = require('fs');
const path = require('path');

const today = new Date().toISOString().split('T')[0];

// ── Read pool ────────────────────────────────────────────────────────────────

const poolPath = path.join('pools', 'active.json');
if (!fs.existsSync(poolPath)) {
  console.log('No pool file. Exiting.');
  process.exit(0);
}

let pool;
try { pool = JSON.parse(fs.readFileSync(poolPath, 'utf8')); }
catch { console.error('Could not parse pool.'); process.exit(1); }

// ── Filter active users ──────────────────────────────────────────────────────

const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
const activeUsers = Object.entries(pool)
  .filter(([, data]) => data.wantsMatch && data.lastPing > cutoff)
  .map(([userId, data]) => ({ userId, ...data }));

console.log(`Active users in pool: ${activeUsers.length}`);

if (activeUsers.length < 2) {
  console.log('Not enough users to match. Skipping match file generation.');
} else {
  // ── Shuffle (date-seeded so it's deterministic for re-runs) ───────────────

  function seededShuffle(arr, seed) {
    const out = [...arr];
    let h = seed.split('').reduce((a, c) => (Math.imul(31, a) + c.charCodeAt(0)) | 0, 0);
    for (let i = out.length - 1; i > 0; i--) {
      h = (Math.imul(h, 1664525) + 1013904223) | 0;
      const j = Math.abs(h) % (i + 1);
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  const shuffled = seededShuffle(activeUsers, today);

  // ── Assign matches: circular — each user gets up to 2 neighbours ──────────

  const pairs = {};
  activeUsers.forEach(u => { pairs[u.userId] = []; });

  for (let i = 0; i < shuffled.length; i++) {
    const user = shuffled[i];
    if (shuffled.length === 2) {
      pairs[user.userId] = [shuffled[1 - i].userId];
    } else {
      const prev = shuffled[(i - 1 + shuffled.length) % shuffled.length];
      const next = shuffled[(i + 1) % shuffled.length];
      pairs[user.userId] = [prev.userId, next.userId].filter(id => id !== user.userId);
    }
  }

  // ── Write match file ──────────────────────────────────────────────────────

  const matchFile = {
    date:        today,
    generatedAt: new Date().toISOString(),
    totalUsers:  activeUsers.length,
    pairs,
  };

  fs.mkdirSync('matches', { recursive: true });
  fs.writeFileSync(
    path.join('matches', `${today}.json`),
    JSON.stringify(matchFile, null, 2)
  );
  console.log(`Match file written: matches/${today}.json`);
}

// ── Prune match files older than 8 days ──────────────────────────────────────

const keepFrom = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000)
  .toISOString().split('T')[0];

if (fs.existsSync('matches')) {
  fs.readdirSync('matches')
    .filter(f => f.endsWith('.json'))
    .forEach(file => {
      const fileDate = file.replace('.json', '');
      if (fileDate < keepFrom) {
        fs.unlinkSync(path.join('matches', file));
        console.log(`Pruned: matches/${file}`);
      }
    });
}

// ── Prune message files older than 7 days ────────────────────────────────────

const msgKeepFrom = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
  .toISOString().split('T')[0];

if (fs.existsSync('messages')) {
  fs.readdirSync('messages').forEach(userId => {
    const userDir = path.join('messages', userId);
    if (!fs.statSync(userDir).isDirectory()) return;
    fs.readdirSync(userDir)
      .filter(f => f.endsWith('.json'))
      .forEach(file => {
        const fileDate = file.replace('.json', '');
        if (fileDate < msgKeepFrom) {
          fs.unlinkSync(path.join(userDir, file));
          console.log(`Pruned: messages/${userId}/${file}`);
        }
      });
  });
}

// ── Prune pool entries not pinged in 30 days ─────────────────────────────────

const poolCutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
let poolChanged  = false;

Object.keys(pool).forEach(userId => {
  if (pool[userId].lastPing < poolCutoff) {
    delete pool[userId];
    poolChanged = true;
    console.log(`Pruned from pool: ${userId}`);
  }
});

if (poolChanged) {
  fs.writeFileSync(poolPath, JSON.stringify(pool, null, 2));
}

console.log('Matchmaker done.');
