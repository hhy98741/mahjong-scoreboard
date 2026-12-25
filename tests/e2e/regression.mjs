#!/usr/bin/env node
// UI-driven regression smoke test — docs-initial-build/PLAN.md's ten phases are all built;
// this exercises the real frontend (clicks + keyboard shortcuts, not the API
// directly) end to end: Setup player creation, New game at N=4/3/2, hand
// entry (draw, penalty, self-pick, discard, both 包 flavours, editing, a natural
// round-wrap and a natural game completion), then the Tier 1 history reports.
//
// Self-asserting: after every UI action this independently re-fetches
// GET /api/games/{id} (the same payload the scoreboard renders from) and
// diffs the DOM against it. The scoring/dealer math itself is already
// covered by tests/ScoringTest.php, GameStateTest.php and
// GamesIntegrationTest.php — this script's job is to catch UI/API wiring
// regressions, not to re-verify the math.
//
// Run (see CLAUDE.md § End-to-end regression tests):
//   bun run test:e2e
//
// Requires: bun run serve:api (8080), bun run dev (5173), the local DB
// reachable, and one login account (php bin/create-user.php --admin). Set
// MJSB_E2E_USER / MJSB_E2E_PASS if the default 'e2e' account doesn't exist,
// or MJSB_E2E_BASE for a non-default Vite URL.
//
// MJSB_E2E_HEADED=1 runs with a visible browser window (plus slowMo, default
// 150ms/step — override with MJSB_E2E_SLOWMO) instead of headless, to watch
// the run happen.

import { chromium } from 'playwright';

const BASE = process.env.MJSB_E2E_BASE ?? 'http://localhost:5173';
const USERNAME = process.env.MJSB_E2E_USER ?? 'e2e';
const PASSWORD = process.env.MJSB_E2E_PASS ?? 'E2eTest#2026';
const RUN_ID = Date.now().toString(36);

const WIND_LETTERS = ['E', 'S', 'W', 'N'];
const WIND_NAMES = ['East', 'South', 'West', 'North'];
const WINNER_KEYS = ['q', 'w', 'e', 'r'];
const DISCARD_KEYS = ['a', 's', 'd', 'f'];
const LIABLE_KEYS = ['z', 'x', 'c', 'v'];

let passCount = 0;
const failures = [];

function check(name, cond, detail) {
  if (cond) {
    passCount++;
  } else {
    failures.push({ name, detail });
    console.error(`FAIL: ${name}${detail !== undefined ? ` — ${detail}` : ''}`);
  }
}

function must(cond, msg) {
  if (!cond) throw new Error(`ABORT: ${msg}`);
}

// ------------------------------------------------------------- API helpers

async function apiFetch(page, method, path, body) {
  return page.evaluate(
    async ({ method, path, body }) => {
      const init = { method, credentials: 'same-origin' };
      if (body !== undefined || method !== 'GET') init.headers = { 'Content-Type': 'application/json' };
      if (body !== undefined) init.body = JSON.stringify(body);
      const res = await fetch(path, init);
      const json = await res.json().catch(() => null);
      return { status: res.status, ok: res.ok, json };
    },
    { method, path, body }
  );
}

async function apiGet(page, path) {
  const res = await apiFetch(page, 'GET', path);
  must(res.ok, `GET ${path} failed: ${res.status} ${JSON.stringify(res.json)}`);
  return res.json.data;
}

async function getGameState(page, id) {
  return apiGet(page, `/api/games/${id}`);
}

// ------------------------------------------------------------ DOM asserters

async function assertDiamond(page, api, label) {
  const chairs = await page.$$eval('.diamond-svg text.chair-wind', (nodes) =>
    nodes.map((n) => ({ cls: n.getAttribute('class') || '', text: n.textContent.trim() }))
  );
  check(`${label}: diamond renders 4 chairs`, chairs.length === 4, `got ${chairs.length}`);

  for (let chair = 0; chair < 4; chair++) {
    const seat = api.seats.find((s) => s.chair === chair);
    const cls = chairs[chair]?.cls ?? '';
    check(`${label}: chair ${chair} empty=${!seat}`, cls.includes('empty') === !seat, `class="${cls}"`);

    const windIndex = seat ? seat.current_wind_index : (chair - api.state.dealer_wind_index + 4) % 4;
    check(`${label}: chair ${chair} dealer=${windIndex === 0}`, cls.includes('dealer') === (windIndex === 0), `class="${cls}"`);
    check(
      `${label}: chair ${chair} glyph`,
      chairs[chair]?.text === WIND_LETTERS[windIndex],
      `got "${chairs[chair]?.text}" want "${WIND_LETTERS[windIndex]}"`
    );
  }

  // Seats show initials over the default avatar (suite players never have an
  // uploaded one), not a name label.
  const names = await page.$$eval('.diamond-svg text.avatar-initials', (nodes) => nodes.map((n) => n.textContent.trim()));
  const occupied = [...api.seats].sort((a, b) => a.chair - b.chair);
  check(`${label}: occupied initials count`, names.length === occupied.length, `${names.length} vs ${occupied.length}`);
  occupied.forEach((seat, i) => {
    const [first, second] = seat.player.name.split(' ');
    check(`${label}: chair ${seat.chair} initials`, names[i] === `${first[0]}${second[0]}`.toUpperCase(), `got "${names[i]}"`);
  });

  const dealPos = (await page.locator('.deal-position').innerText()).trim();
  const wantDealPos = `Deal ${api.state.deal_in_round} of ${api.game.player_count}`;
  check(`${label}: deal position`, dealPos === wantDealPos, `got "${dealPos}" want "${wantDealPos}"`);

  const roundText = await page
    .locator('.round-label')
    .first()
    .evaluate((el) => el.childNodes[0]?.textContent?.trim() ?? '');
  const wantRound = `${WIND_NAMES[api.state.round_wind]} Round`;
  check(`${label}: round label`, roundText === wantRound, `got "${roundText}" want "${wantRound}"`);
}

function isOver(api) {
  return api.state.is_complete || api.game.status !== 'in_progress';
}

// D31: a running game is an unranked hands-won tally in seat order; a finished
// one is ranked by net points. Totals are only on screen once it is over, or
// while peeking; each hand's own points always show in the hand history.
async function assertStandings(page, api, label, showPoints, over) {
  const wonBy = (seat) => api.hands.filter((h) => h.winner_player_id === seat.player.id).length;
  const heading = await page.locator('.standings-heading span').first().textContent();
  check(`${label}: standings heading`, heading === (over ? 'Final standings' : 'Hands won'), heading);
  const rows = await page.$$eval('.standings-row', (nodes) =>
    nodes.map((n) => ({
      name: n.querySelector('.standings-name')?.textContent.trim(),
      handsWon: n.querySelector('.standings-hands-won')?.textContent.trim(),
      total: n.querySelector('.standings-total')?.textContent.trim() ?? null,
      rank: n.querySelector('.standings-rank')?.textContent.trim() ?? null,
    }))
  );
  const expected = [...api.seats].sort((a, b) => (over ? b.total - a.total : a.chair - b.chair));
  check(`${label}: standings row count`, rows.length === expected.length, `${rows.length} vs ${expected.length}`);
  expected.forEach((seat, i) => {
    const row = rows[i];
    if (!row) return;
    check(`${label}: standings[${i}] name`, row.name === seat.player.name, row.name);
    check(`${label}: standings[${i}] hands won`, row.handsWon === String(wonBy(seat)), row.handsWon);
    const wantTotal = showPoints ? `(${api.game.starting_points + seat.total})` : null;
    check(`${label}: standings[${i}] total`, row.total === wantTotal, `got "${row.total}" want "${wantTotal}"`);
    const wantRank = over ? String(seat.rank) : null;
    check(`${label}: standings[${i}] rank`, row.rank === wantRank, row.rank);
  });
}

async function assertLastHandRow(page, api, label) {
  if (api.hands.length === 0) return;
  const hand = api.hands[0];
  const firstRow = page.locator('.hand-row').first();
  const numText = (await firstRow.locator('.hand-number').innerText()).trim();
  check(`${label}: newest hand row number`, numText === `#${hand.hand_number}`, `got "${numText}"`);

  // D36: every hand is editable while the game runs, none once it has ended.
  const editButtons = await page.locator('.hand-row .hand-edit-btn').count();
  const wantButtons = isOver(api) ? 0 : api.hands.length;
  check(`${label}: edit buttons`, editButtons === wantButtons, `${editButtons} vs ${wantButtons}`);

  const deltasText = await firstRow.locator('.hand-deltas').innerText();
  for (const seat of api.seats) {
    const delta = hand.scores[String(seat.player.id)] ?? 0;
    const sign = delta < 0 ? '−' : '+';
    const token = `${seat.player.name} ${sign}${Math.abs(delta)}`;
    check(`${label}: hand delta shown for ${seat.player.name}`, deltasText.includes(token), `"${token}" not in "${deltasText}"`);
  }
}

async function assertGameState(page, gameId, label, { peeking = false, awaitingReveal = false } = {}) {
  const api = await getGameState(page, gameId);
  const over = isOver(api) && !awaitingReveal; // D32: last hand not accepted yet
  const showPoints = peeking || over;
  // The scoreboard nulls its store and re-fetches on every mount/update, so
  // there's a brief window where the DOM still reflects a previous render.
  // Poll until it catches up to the shape our independent fetch already
  // has, rather than racing a single synchronous read against it.
  await page
    .waitForFunction(
      (n) =>
        document.querySelectorAll('.diamond-svg text.chair-wind').length === 4 &&
        document.querySelectorAll('.standings-row').length > 0 &&
        (n === 0 || document.querySelectorAll('.hand-row').length === n),
      api.hands.length,
      { timeout: 5000 }
    )
    .catch(() => {});
  await assertDiamond(page, api, label);
  await assertStandings(page, api, label, showPoints, over);
  await assertLastHandRow(page, api, label);
  // The DOM shape (row/element counts) can already match while EntryBar's
  // own `submitting` flag and form reset are still one tick behind — give
  // it a beat before the caller's next action.
  await page.waitForTimeout(150);
  return api;
}

// ------------------------------------------------------------------- flows

async function login(page) {
  await page.goto(BASE + '/');
  await page.locator('#username').fill(USERNAME);
  await page.locator('#password').fill(PASSWORD);
  await Promise.all([page.waitForResponse((r) => r.url().includes('/api/auth/login')), page.click('button:has-text("Sign in")')]);
  await page.waitForURL(/#\/($|new|history|setup|game)/, { timeout: 5000 }).catch(() => {});
  must(page.url() !== BASE + '/#/login', `still on login page after submit (url=${page.url()})`);
}

async function setEnglish(page) {
  // Default lang mode is 'both' (zh+en glyphs mixed) — switch to 'en' once
  // so every downstream text assertion is unambiguous. The toggle now lives
  // on the #/profile page (AppNav's Profile item), not a top-bar button.
  await page.click('.profile-menu-trigger');
  await page.waitForSelector('.profile-page');
  const btn = page.locator('button[title="Language"]').first();
  for (let i = 0; i < 3; i++) {
    const label = (await btn.innerText()).trim();
    if (label === 'Language: EN') return;
    await btn.click();
    await page.waitForTimeout(50);
  }
  must(false, 'could not switch language to EN');
}

async function goHome(page) {
  // AppNav's brand logo (top-left, every authenticated page) is the only way
  // home now — the nav's own link list is New game / History / Setup only.
  await page.click('.app-nav-brand');
  await page.waitForTimeout(100);
}

async function goToSetup(page) {
  if ((await page.locator('.setup-tabs').count()) > 0 && page.url().includes('#/setup')) return;
  await page.click('a:has-text("Setup")');
  await page.waitForSelector('.setup-tabs');
}

async function createPlayer(page, name) {
  await goToSetup(page);
  await page.locator('button:has-text("Players")').click();
  await page.click('button:has-text("+ Add player")');
  await page.locator('input[placeholder="Player name"]').fill(name);
  const [resp] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/api/players') && r.request().method() === 'POST'),
    page.click('.inline-create-form button:has-text("Add")'),
  ]);
  must(resp.ok(), `create player "${name}" failed: ${resp.status()}`);
  const json = await resp.json();
  const cardLocator = page.locator('.player-card-name', { hasText: name });
  await cardLocator.first().waitFor({ timeout: 3000 }).catch(() => {});
  check(`setup: player card shows "${name}"`, (await cardLocator.count()) > 0, name);
  return json.data.id;
}

async function startGame(page, { playerCount, minFaan, maxFaan, seats }) {
  await page.click('a:has-text("New game")');
  await page.waitForSelector('.new-game-layout');

  const countIndex = [2, 3, 4].indexOf(playerCount);
  must(countIndex >= 0, `bad playerCount ${playerCount}`);
  await page.locator('.radio-group .radio-label').nth(countIndex).click();

  if (minFaan !== undefined) await page.locator('.faan-range-row select').nth(0).selectOption(String(minFaan));
  if (maxFaan !== undefined) await page.locator('.faan-range-row select').nth(1).selectOption(String(maxFaan));

  for (const { chair, name, expectUsual } of seats) {
    const row = page.locator('.seat-rows .seat-row').nth(chair);
    if (expectUsual !== undefined) {
      const hasUsual = (await row.locator('.seat-row-usual').count()) > 0;
      check(`new game: chair ${chair} usual hint = ${expectUsual}`, hasUsual === expectUsual, `got ${hasUsual}`);
    }
    await row.locator('select').selectOption({ label: name });
  }

  const [resp] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/api/games') && r.request().method() === 'POST'),
    page.click('button:has-text("Start game")'),
  ]);
  must(resp.ok(), `create game failed: ${resp.status()} ${await resp.text()}`);
  await page.waitForURL(/#\/game\/\d+/, { timeout: 5000 });
  const json = await resp.json();
  // Scoreboard nulls its store on mount and re-fetches independently of the
  // navigation — wait past that gap so seat/entry data is actually present
  // before the caller starts asserting or pressing entry-bar shortcuts.
  await page.waitForFunction(
    (n) => document.querySelectorAll('.standings-row').length === n,
    json.data.game.player_count,
    { timeout: 5000 }
  );
  return json.data.game.id;
}

// EntryBar's keydown handler is re-subscribed by a `useEffect` whose
// dependency array includes every piece of form state — pressing keys
// faster than Preact's commit-and-resubscribe cycle lets a later key (e.g.
// Enter) land on a stale closure that still sees the pre-keypress state and
// silently no-ops (canRecord false, no request). A human typing these keys
// would never hit this; a real settle delay between presses avoids it.
async function settledPress(page, key) {
  await page.keyboard.press(key);
  await page.waitForTimeout(120);
}

async function recordWinKeyboard(page, gameId, { winnerChair, winType, discarderChair, liableChair, bao, faan }) {
  await settledPress(page, WINNER_KEYS[winnerChair]);
  if (winType === 'discard') {
    await settledPress(page, DISCARD_KEYS[discarderChair]);
    if (bao) await settledPress(page, 'b');
  } else {
    await settledPress(page, 'g');
    if (bao) await settledPress(page, LIABLE_KEYS[liableChair]);
  }
  for (const d of String(faan)) await settledPress(page, d);

  const [resp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes(`/api/games/${gameId}/hands`) && r.request().method() === 'POST', { timeout: 10000 }),
    page.keyboard.press('Enter'),
  ]);
  must(resp.ok(), `record hand (keyboard) failed: ${resp.status()} ${await resp.text()}`);
}

async function recordWinClicks(page, gameId, { winnerName, winType, faan }) {
  await page.locator('.entry-row-winner .player-btn', { hasText: winnerName }).click();
  if (winType === 'self_pick') {
    await page.locator('.entry-row-wintype .radio-label', { hasText: 'Self' }).click();
  }
  await page.locator('.faan-picker .faan-btn', { hasText: String(faan) }).click();
  const [resp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes(`/api/games/${gameId}/hands`) && r.request().method() === 'POST'),
    page.click('.record-btn'),
  ]);
  must(resp.ok(), `record hand (click) failed: ${resp.status()} ${await resp.text()}`);
}

async function recordDrawClick(page, gameId) {
  const [resp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes(`/api/games/${gameId}/hands`) && r.request().method() === 'POST'),
    page.click('.entry-row-actions button:has-text("Draw")'),
  ]);
  must(resp.ok(), `record draw failed: ${resp.status()}`);
}

async function recordPenalty(page, gameId, { offenderName, note, points }) {
  await page.click('.entry-row-actions button:has-text("Penalty")');
  await page.locator('.penalty-card .player-btn', { hasText: offenderName }).click();
  if (note) await page.locator('#penalty-note').fill(note);
  if (points !== undefined) {
    await page.locator('#penalty-points').fill('');
    check('penalty: blank points cannot be recorded', await page.locator('.penalty-card .primary-btn').isDisabled(), '');
    await page.locator('#penalty-points').fill(String(points));
  }
  const [resp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes(`/api/games/${gameId}/hands`) && r.request().method() === 'POST'),
    page.click('.penalty-card button:has-text("Record penalty")'),
  ]);
  must(resp.ok(), `record penalty failed: ${resp.status()}`);
}

async function deleteLastHand(page, gameId) {
  await page.locator('.hand-row .hand-edit-btn').first().click();
  await page.click('.edit-hand-delete');
  const [resp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes(`/api/games/${gameId}/hands/last`) && r.request().method() === 'DELETE'),
    page.click('.confirm-card button:has-text("Delete hand")'),
  ]);
  must(resp.ok(), `delete hand failed: ${resp.status()}`);
}

async function saveHandEdit(page, gameId) {
  const [resp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes(`/api/games/${gameId}/hands/`) && r.request().method() === 'PUT'),
    page.click('.edit-hand-card button:has-text("Save changes")'),
  ]);
  must(resp.ok(), `edit hand failed: ${resp.status()} ${await resp.text()}`);
}

// D37: the podium opens once a game ends, places everyone by rank, and closes.
async function checkPodium(page, gameId) {
  await page.waitForSelector('.podium-card');
  const api = await getGameState(page, gameId);
  const ORDINALS = ['1st', '2nd', '3rd', '4th'];
  const places = await page.$$eval('.podium-place', (nodes) =>
    nodes.map((n) => ({
      step: n.querySelector('.podium-step').textContent,
      players: [...n.querySelectorAll('.podium-player')].map((p) => p.innerText.split('\n').filter(Boolean).slice(-2).join(' ')),
    }))
  );
  const want = [2, 1, 3, 4]
    .map((rank) => ({
      step: ORDINALS[rank - 1],
      players: api.seats.filter((s) => s.rank === rank).map((s) => `${s.player.name} ${api.game.starting_points + s.total}`),
    }))
    .filter((p) => p.players.length > 0);
  check('podium: everyone on the right step', JSON.stringify(places) === JSON.stringify(want), JSON.stringify(places));
  await page.click('.podium-card button:has-text("See final standings")');
  check('podium: closes', (await page.locator('.podium-card').count()) === 0, '');
}

async function endGame(page, gameId) {
  await page.click('.scoreboard-menu button:has-text("End game")');
  const [resp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes(`/api/games/${gameId}/end`) && r.request().method() === 'POST'),
    page.click('.confirm-card button:has-text("End game")'),
  ]);
  must(resp.ok(), `end game failed: ${resp.status()}`);
  await checkPodium(page, gameId);
}

// ---------------------------------------------------------------- reports

// History/PlayerDetail tables use plain formatSigned() (JS's native "-"),
// unlike Standings/HandHistory which build the sign with U+2212 explicitly —
// match whichever the component under test actually renders.
function formatSignedAscii(n) {
  const rounded = Math.round(n);
  return rounded > 0 ? `+${rounded}` : String(rounded);
}

async function setAllTimeAllPlayersFilter(page) {
  await page.click('.stats-filter-group button:has-text("All time")');
  await page.waitForTimeout(150);
  await page.locator('.stats-filter-select select').selectOption('all');
  await page.waitForTimeout(150);
  await page.locator('.stats-filter-checkbox input[type="checkbox"]').check();
  await page.waitForTimeout(150);
}

// D31: a running game's History card shows hands won in seat order, no points.
async function checkInProgressCard(page, gameId) {
  const api = await getGameState(page, gameId);
  await page.click('a:has-text("History")');
  const card = page.locator('.game-card', { has: page.locator(`a[href="#/history/game/${gameId}"]`) });
  await card.waitFor();
  const seats = (await card.locator('.game-card-seat').allInnerTexts()).map((s) => s.trim());
  const want = api.seats.map((s) => `${s.player.name} · ${api.hands.filter((h) => h.winner_player_id === s.player.id).length} won`);
  check('history: in-progress card shows hands won in seat order', JSON.stringify(seats) === JSON.stringify(want), JSON.stringify(seats));
  check('history: in-progress card has no margin', !(await card.innerText()).includes('won by'), '');
  await card.locator('a:has-text("Board")').click();
  await page.waitForSelector('.standings-row');
}

// The History delete button, on a game started "by accident": Cancel keeps it,
// confirming removes it (and only it), and non-admins never see the button.
async function checkDeleteGame(page, gameId, otherIds) {
  const cardOf = (id) => page.locator('.game-card', { has: page.locator(`a[href="#/history/game/${id}"]`) });
  await page.click('a:has-text("History")');
  await cardOf(gameId).waitFor();

  await cardOf(gameId).locator('.game-card-delete').click();
  const dialog = await page.locator('.confirm-card').innerText();
  check('delete game: dialog warns it is permanent', dialog.includes("can't be undone"), dialog);
  const focused = await page.evaluate(() => document.activeElement?.textContent?.trim());
  check('delete game: Cancel is the default button', focused === 'Cancel', `focused "${focused}"`);
  await page.click('.confirm-card button:has-text("Cancel")');
  check('delete game: cancel keeps the game', (await apiFetch(page, 'GET', `/api/games/${gameId}`)).ok, '');

  await cardOf(gameId).locator('.game-card-delete').click();
  const [resp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes(`/api/games/${gameId}`) && r.request().method() === 'DELETE'),
    page.click('.confirm-card button:has-text("Delete game")'),
  ]);
  check('delete game: request succeeded', resp.ok(), String(resp.status()));
  await cardOf(gameId).waitFor({ state: 'detached' });
  check('delete game: gone from the API', (await apiFetch(page, 'GET', `/api/games/${gameId}`)).status === 404, '');
  for (const id of otherIds) check(`delete game: game ${id} still listed`, (await cardOf(id).count()) === 1, '');

  const asPlayer = async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    await route.fulfill({ response: res, json: { ...json, data: { ...json.data, is_admin: false } } });
  };
  await page.route('**/api/auth/me', asPlayer);
  await page.reload();
  await cardOf(otherIds[0]).waitFor();
  check('delete game: hidden from non-admins', (await page.locator('.game-card-delete').count()) === 0, '');
  await page.unroute('**/api/auth/me', asPlayer);
  await page.reload();
  await cardOf(otherIds[0]).waitFor();
}

async function checkHistoryReports(page, players, gameIds) {
  await page.click('a:has-text("History")');
  await page.waitForSelector('.history-page');
  await setAllTimeAllPlayersFilter(page);

  // Games tab: our three games should be listed.
  await page.locator('.setup-tabs button', { hasText: 'Games' }).click();
  await page.waitForTimeout(150);
  for (const id of Object.values(gameIds)) {
    const count = await page.locator(`a.game-card-action[href="#/history/game/${id}"]`).count();
    check(`history games tab: game ${id} listed`, count === 1, `count=${count}`);

    const api = await getGameState(page, id);
    const card = page.locator('.game-card', { has: page.locator(`a[href="#/history/game/${id}"]`) });
    const seats = (await card.locator('.game-card-seat').allInnerTexts()).map((s) => s.trim());
    const want = [...api.seats]
      .sort((a, b) => b.total - a.total)
      .map((s) => {
        const won = api.hands.filter((h) => h.winner_player_id === s.player.id).length;
        return `${s.player.name} · ${won} won (${api.game.starting_points + s.total})`;
      });
    check(`history games tab: game ${id} shows hands won and points`, JSON.stringify(seats) === JSON.stringify(want), JSON.stringify(seats));
  }

  // Each preset must list today's games, including straight after "Last
  // session", whose end date must not leak into the next one.
  for (const preset of ['Last session', 'All time', 'Last session', 'This year', 'Last session', 'Last 90 days']) {
    await page.click(`.stats-filter-group button:has-text("${preset}")`);
    const link = page.locator(`a.game-card-action[href="#/history/game/${gameIds.n4}"]`);
    await page.waitForTimeout(200);
    await link.waitFor({ timeout: 3000 }).catch(() => {});
    check(`history preset "${preset}" lists today's game`, (await link.count()) === 1, '');
  }

  // Game detail for game 1.
  await page.click(`a.game-card-action[href="#/history/game/${gameIds.n4}"]`);
  await page.waitForSelector('.history-page');
  const detailApi = await getGameState(page, gameIds.n4);
  await assertLastHandRow(page, detailApi, 'game detail n4');
  const rowCount = await page.locator('.hand-row').count();
  check('game detail: hand row count matches API', rowCount === detailApi.hands.length, `${rowCount} vs ${detailApi.hands.length}`);

  const lengths = await page.locator('.hand-row .hand-length').allInnerTexts();
  check('game detail: every hand shows its length', lengths.length === rowCount && lengths.every((l) => /min(ute)?$/.test(l)), JSON.stringify(lengths));

  // One label per round played, a dotted line at each change of round.
  await page.waitForSelector('.score-chart-section');
  const wantRounds = [...new Set(detailApi.hands.map((h) => h.round_wind))].sort().map((w) => `${WIND_NAMES[w]} Round`);
  const sections = await page.$$eval('.score-chart-section', (nodes) => nodes.map((n) => n.textContent.trim()));
  check(
    'game detail: chart names each round with its time',
    sections.length === wantRounds.length && sections.every((s, k) => s.startsWith(wantRounds[k]) && /\d+ min$/.test(s)),
    JSON.stringify(sections)
  );
  // Pointing at the left end shows the start, then the first and last hand.
  const chart = page.locator('.score-chart');
  const box = await chart.boundingBox();
  await chart.hover({ position: { x: box.width * 0.03, y: box.height / 2 } });
  const startText = await page.locator('.score-chart-detail').innerText();
  check('game detail: chart starts level', startText.includes(`Start · ${detailApi.game.starting_points} each`), startText);
  // Hands seconds apart are each drawn a minute wide, i.e. evenly.
  const firstHandX = box.width * (44 + 744 / detailApi.hands.length) / 800;
  for (const [x, hand] of [[firstHandX, detailApi.hands.at(-1)], [box.width * 0.98, detailApi.hands[0]]]) {
    await chart.hover({ position: { x, y: box.height / 2 } });
    const text = await page.locator('.score-chart-detail').innerText();
    const shown = detailApi.seats.every((s) => {
      const delta = hand.scores[String(s.player.id)];
      return text.includes(s.player.name) && text.includes(`${delta < 0 ? '−' : '+'}${Math.abs(delta)}`);
    });
    check(`game detail: chart pop-up for hand ${hand.hand_number}`, text.includes(`Hand #${hand.hand_number} `) && shown, text);
    check('game detail: one dot per player', (await page.locator('.score-chart-hover circle').count()) === detailApi.seats.length, '');
  }
  const lastText = await page.locator('.score-chart-detail').innerText();
  check(
    'game detail: pop-up on the last hand shows final totals',
    detailApi.seats.every((s) => lastText.includes(String(detailApi.game.starting_points + s.total))),
    lastText
  );
  await page.mouse.move(0, 0);
  check('game detail: pop-up closes', (await page.locator('.score-chart-detail').count()) === 0, '');
  check('game detail: chart round lines', (await page.locator('.score-chart-boundary').count()) === wantRounds.length - 1, '');

  await page.click('a:has-text("History")');
  await page.waitForSelector('.history-page');
  await setAllTimeAllPlayersFilter(page);

  // A break is a labelled band on the graph. Game 2's lasted seconds, too short
  // to draw, so stretch it to 9 hours on the way to the page.
  const longBreak = async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    for (const p of json.data.pauses) p.resumed_at = new Date(Date.parse(p.paused_at) + 9 * 3600000).toISOString();
    await route.fulfill({ response: res, json });
  };
  await page.click(`a.game-card-action[href="#/history/game/${gameIds.n3}"]`);
  await page.waitForSelector('.score-chart');
  check('game detail: seconds-long break not drawn', (await page.locator('.score-chart-gap').count()) === 0, '');
  await page.route(`**/api/games/${gameIds.n3}`, longBreak);
  await page.reload();
  await page.waitForSelector('.score-chart-gap');
  const gaps = await page.locator('.score-chart-gap text').allTextContents();
  check('game detail: break labelled on the graph', JSON.stringify(gaps) === '["Dinner · 9h 0m"]', JSON.stringify(gaps));
  // Drawn as 30 minutes beside one minute for each hand.
  const { hands: g2hands } = await getGameState(page, gameIds.n3);
  const bandWidth = Number(await page.locator('.score-chart-gap rect').getAttribute('width'));
  const wantWidth = (744 * 30) / (30 + g2hands.length);
  check('game detail: overnight break shortened to scale', Math.abs(bandWidth - wantWidth) < 1, `${bandWidth} vs ${wantWidth}`);
  check('game detail: shortened break marked', (await page.locator('.score-chart-cut').count()) === 1 && (await page.locator('.chart-cut-note').count()) === 1, '');
  await page.unroute(`**/api/games/${gameIds.n3}`, longBreak);
  await page.click('a:has-text("History")');
  await page.waitForSelector('.history-page');
  await setAllTimeAllPlayersFilter(page);

  // Leaderboard tab, filtered to 'all' + abandoned included, checked against
  // the stats API for the same filter.
  await page.locator('.setup-tabs button', { hasText: 'Leaderboard' }).click();
  await page.waitForTimeout(150);
  const board = await apiGet(page, '/api/stats/leaderboard?player_count=all&include_abandoned=1');
  for (const p of players) {
    const apiRow = board.find((r) => r.player.id === p.id);
    check(`leaderboard: API has row for ${p.name}`, !!apiRow, p.name);
    if (!apiRow) continue;
    const domRow = page.locator('.leaderboard-table tbody tr', { hasText: p.name });
    check(`leaderboard: DOM has row for ${p.name}`, (await domRow.count()) === 1, p.name);
    const rowText = await domRow.innerText();
    const wantNet = formatSignedAscii(apiRow.net_points);
    check(`leaderboard: ${p.name} net points`, rowText.includes(wantNet), `want "${wantNet}" in "${rowText}"`);
    check(`leaderboard: ${p.name} games count`, rowText.includes(String(apiRow.games)), String(apiRow.games));
  }

  // Player detail for the first player.
  const target = players[0];
  await page.locator('.leaderboard-table a', { hasText: target.name }).click();
  await page.waitForSelector('.history-page');
  await setAllTimeAllPlayersFilter(page);
  const playerApi = await apiGet(page, `/api/stats/players/${target.id}?player_count=all&include_abandoned=1`);
  const gamesText = (await page.locator('.stat-grid dt', { hasText: 'Games' }).locator('xpath=following-sibling::dd[1]').innerText()).trim();
  check('player detail: games count', gamesText === String(playerApi.games), `got "${gamesText}" want "${playerApi.games}"`);
  const netText = (await page.locator('.stat-grid dt', { hasText: 'Net points' }).locator('xpath=following-sibling::dd[1]').innerText()).trim();
  const wantNet = playerApi.net_points === 0 ? '0' : formatSignedAscii(playerApi.net_points);
  check('player detail: net points', netText === wantNet, `got "${netText}" want "${wantNet}"`);

  // Bonus smoke: the remaining report tabs render without an error banner.
  await page.click('a:has-text("History")');
  await page.waitForSelector('.history-page');
  for (const tabName of ['Points flow', 'Seat luck', 'Streaks & records', 'Feeder stats', 'Win types']) {
    await page.locator('.setup-tabs button', { hasText: tabName }).click();
    await page.waitForTimeout(200);
    const errCount = await page.locator('.history-body > .form-error').count();
    check(`history tab "${tabName}" has no error`, errCount === 0, `errCount=${errCount}`);
  }
}

// ---------------------------------------------------------------------- main

async function main() {
  const headed = process.env.MJSB_E2E_HEADED === '1';
  const browser = await chromium.launch({
    headless: !headed,
    slowMo: headed ? Number(process.env.MJSB_E2E_SLOWMO ?? 150) : 0,
  });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  page.setDefaultTimeout(10000); // everything is local — fail fast on a missing element
  const pageErrors = [];
  page.on('pageerror', (e) => {
    pageErrors.push(e.message);
    console.error('PAGE ERROR:', e.message);
  });

  try {
    await login(page);
    await setEnglish(page);

    const names = {
      ann: `E2E Ann ${RUN_ID}`,
      ben: `E2E Ben ${RUN_ID}`,
      cat: `E2E Cat ${RUN_ID}`,
      dan: `E2E Dan ${RUN_ID}`,
    };
    const ids = {};
    for (const [key, name] of Object.entries(names)) {
      ids[key] = await createPlayer(page, name);
    }
    const allPlayers = [
      { id: ids.ann, name: names.ann },
      { id: ids.ben, name: names.ben },
      { id: ids.cat, name: names.cat },
      { id: ids.dan, name: names.dan },
    ];

    const gameIds = {};

    // ---------------------------------------------------------- Game 1: N=4
    console.log('\n=== Game 1: N=4, full seating, round wrap, edit, delete ===');
    await goHome(page);
    const g1 = await startGame(page, {
      playerCount: 4,
      minFaan: 1,
      maxFaan: 13,
      seats: [
        { chair: 0, name: names.ann, expectUsual: true },
        { chair: 1, name: names.ben, expectUsual: true },
        { chair: 2, name: names.cat, expectUsual: true },
        { chair: 3, name: names.dan, expectUsual: true },
      ],
    });
    gameIds.n4 = g1;
    let api = await getGameState(page, g1);
    check('game1: starts at East/dealer0', api.state.round_wind === 0 && api.state.dealer_wind_index === 0, JSON.stringify(api.state));
    await assertGameState(page, g1, 'game1 initial');

    await recordDrawClick(page, g1); // draw — dealer stays
    await assertGameState(page, g1, 'game1 after draw');

    await recordPenalty(page, g1, { offenderName: names.ben, note: 'e2e test penalty' }); // dead hand — dealer stays
    await assertGameState(page, g1, 'game1 after penalty');

    // Dealer (Ann, chair0) wins by mouse clicks, full faan-picker range test.
    await recordWinClicks(page, g1, { winnerName: names.ann, winType: 'self_pick', faan: 13 });
    api = await assertGameState(page, g1, 'game1 after dealer win');
    check('game1: dealer stays after dealer win', api.state.dealer_wind_index === 0, JSON.stringify(api.state));

    // Ben (chair1) wins by discard from Cat (chair2), discard-bao (Cat pays all).
    await recordWinKeyboard(page, g1, { winnerChair: 1, winType: 'discard', discarderChair: 2, bao: true, faan: 5 });
    api = await assertGameState(page, g1, 'game1 after Ben discard-bao win');
    check('game1: dealer moved to chair1', api.state.dealer_wind_index === 1, JSON.stringify(api.state));
    const h1 = api.hands[0];
    check('game1: discard-bao liable is discarder', h1.liable_player_id === ids.cat, JSON.stringify(h1));

    // Cat (chair2) wins self-pick, self-pick-bao naming Dan.
    await recordWinKeyboard(page, g1, { winnerChair: 2, winType: 'self_pick', liableChair: 3, bao: true, faan: 3 });
    api = await assertGameState(page, g1, 'game1 after Cat self-pick-bao win');
    check('game1: dealer moved to chair2', api.state.dealer_wind_index === 2, JSON.stringify(api.state));
    const h2 = api.hands[0];
    check('game1: self-pick-bao liable is named player, not discarder', h2.liable_player_id === ids.dan, JSON.stringify(h2));

    // Dan (chair3) wins discard from Ann, no bao.
    await recordWinKeyboard(page, g1, { winnerChair: 3, winType: 'discard', discarderChair: 0, bao: false, faan: 2 });
    api = await assertGameState(page, g1, 'game1 after Dan win');
    check('game1: dealer moved to chair3', api.state.dealer_wind_index === 3, JSON.stringify(api.state));

    // Ann (chair0) wins discard from Ben — 4th consecutive non-dealer win from
    // dealer0 (docs-initial-build/02-scoring-engine.md S6): wraps East -> South, dealer -> 0.
    await recordWinKeyboard(page, g1, { winnerChair: 0, winType: 'discard', discarderChair: 1, bao: false, faan: 12 });
    api = await assertGameState(page, g1, 'game1 after round wrap');
    check('game1: round wrapped to South', api.state.round_wind === 1 && api.state.dealer_wind_index === 0, JSON.stringify(api.state));

    // Delete the wrapping hand, confirm it reverts, then record it again. Only
    // the newest hand offers Delete, and Ctrl+Z does nothing.
    await settledPress(page, 'Control+z');
    check('game1: no undo left', (await page.locator('.undo-btn, .confirm-card').count()) === 0, '');
    await page.click('button[aria-label="Edit hand 1"]');
    check('game1: older hands cannot be deleted', (await page.locator('.edit-hand-delete').count()) === 0, '');
    await page.waitForTimeout(120); // the dialog's own Esc listener attaches after paint
    await settledPress(page, 'Escape');
    await deleteLastHand(page, g1);
    api = await assertGameState(page, g1, 'game1 after delete');
    check('game1: delete reverted round wrap', api.state.round_wind === 0 && api.state.dealer_wind_index === 3, JSON.stringify(api.state));

    await recordWinKeyboard(page, g1, { winnerChair: 0, winType: 'discard', discarderChair: 1, bao: false, faan: 12 });
    api = await assertGameState(page, g1, 'game1 after redo');
    check('game1: redo reached South round again', api.state.round_wind === 1 && api.state.dealer_wind_index === 0, JSON.stringify(api.state));

    // Correct an early hand (D36): hand 4 becomes a dealer win, so the deal never
    // passed there and every later hand's dealer shifts; then put it back.
    const wrapped = api.state;
    await page.click('button[aria-label="Edit hand 4"]');
    await page.locator('.edit-hand-card [aria-label="Winner"] .player-btn', { hasText: names.ann }).click();
    check('game1: edit warns that the deal shifts', (await page.locator('.edit-hand-notice').count()) === 1, '');
    await settledPress(page, 'y'); // board shortcuts are off behind the dialog
    await saveHandEdit(page, g1);
    api = await assertGameState(page, g1, 'game1 after edit');
    const edited = api.hands.find((h) => h.hand_number === 4);
    check('game1: edit saved', edited.winner_player_id === ids.ann && edited.discarder_player_id === ids.cat, JSON.stringify(edited));
    check('game1: edit shifted the deal back', api.state.round_wind === 0 && api.hands.length === 7, JSON.stringify(api.state));

    await page.click('button[aria-label="Edit hand 4"]');
    await page.locator('.edit-hand-card [aria-label="Winner"] .player-btn', { hasText: names.ben }).click();
    await saveHandEdit(page, g1);
    api = await assertGameState(page, g1, 'game1 after edit back');
    check('game1: edit back restored the table', JSON.stringify(api.state) === JSON.stringify(wrapped), JSON.stringify(api.state));

    await checkInProgressCard(page, g1);
    await page.click('.scoreboard-menu button:has-text("Show points")');
    await assertGameState(page, g1, 'game1 peeking', { peeking: true });
    await page.click('.scoreboard-menu button:has-text("Hide points")');
    await assertGameState(page, g1, 'game1 after peek');

    await endGame(page, g1);
    api = await assertGameState(page, g1, 'game1 ended');
    check('game1: no points toggle once over', (await page.locator('.scoreboard-menu button:has-text("points")').count()) === 0, '');
    check('game1: status abandoned', api.game.status === 'abandoned', api.game.status);
    check('game1: "Game ended" banner shown', (await page.locator('.complete-message').innerText()).includes('Game ended'), '');

    // ---------------------------------------------------------- Game 2: N=3
    console.log('\n=== Game 2: N=3, one empty chair, round wrap ===');
    await goHome(page);
    const g2 = await startGame(page, {
      playerCount: 3,
      minFaan: 1,
      maxFaan: 8,
      seats: [
        { chair: 0, name: names.ann, expectUsual: true },
        { chair: 1, name: names.ben, expectUsual: true },
        { chair: 2, name: names.cat, expectUsual: true },
      ],
    });
    gameIds.n3 = g2;
    await assertGameState(page, g2, 'game2 initial');

    // The shortcut strip names this game's players, and stays hidden once hidden.
    const strip = await page.locator('.shortcut-strip').innerText();
    check('game2: strip lists Q/W/E, not the empty chair', /Q\s+E2E Ann/.test(strip) && /E\s+E2E Cat/.test(strip) && !/\bR\b/.test(strip), strip);
    await page.click('.shortcuts-toggle');
    await page.reload();
    await page.waitForSelector('.shortcuts-toggle');
    check('game2: strip stays hidden after a reload', (await page.locator('.shortcut-strip').count()) === 0, '');
    await page.click('.shortcuts-toggle');
    check('game2: strip comes back', (await page.locator('.shortcut-strip').count()) === 1, '');

    // A friendly penalty: on the record, but nobody pays.
    await recordPenalty(page, g2, { offenderName: names.ben, points: 0 });
    api = await assertGameState(page, g2, 'game2 after 0-point penalty');
    check('game2: 0-point penalty moved nothing', api.hands[0].penalty_per_player === 0 && api.seats.every((s) => s.total === 0), JSON.stringify(api.hands[0]));

    await recordWinKeyboard(page, g2, { winnerChair: 0, winType: 'self_pick', bao: false, faan: 2 });
    await assertGameState(page, g2, 'game2 after dealer win');

    await recordWinKeyboard(page, g2, { winnerChair: 1, winType: 'discard', discarderChair: 2, bao: true, faan: 6 });
    api = await assertGameState(page, g2, 'game2 after Ben discard-bao win');
    check('game2: dealer moved to chair1', api.state.dealer_wind_index === 1, JSON.stringify(api.state));

    await recordWinKeyboard(page, g2, { winnerChair: 2, winType: 'self_pick', liableChair: 0, bao: true, faan: 8 });
    api = await assertGameState(page, g2, 'game2 after Cat self-pick-bao win');
    check('game2: dealer moved to chair2', api.state.dealer_wind_index === 2, JSON.stringify(api.state));

    // 3rd consecutive non-dealer win from dealer0 at N=3 (S10): wraps to South.
    await recordWinKeyboard(page, g2, { winnerChair: 0, winType: 'discard', discarderChair: 1, bao: false, faan: 1 });
    api = await assertGameState(page, g2, 'game2 after round wrap');
    check('game2: round wrapped to South (3 deals/round)', api.state.round_wind === 1 && api.state.dealer_wind_index === 0, JSON.stringify(api.state));

    const handsBefore = api.hands.length;
    // Pause (D38): survives a reload with its note, blocks the board, resumes.
    const clickAndWait = (path, selector) =>
      Promise.all([page.waitForResponse((r) => r.url().endsWith(`/api/games/${g2}/${path}`)), page.click(selector)]);
    await clickAndWait('pause', '.pause-btn');
    await clickAndWait('pause', '.pause-card button:has-text("Cancel pause")');
    await page.waitForSelector('.pause-card', { state: 'detached' });
    check('game2: cancelled pause leaves no trace', (await getGameState(page, g2)).pauses.length === 0 && (await page.locator('.break-row').count()) === 0, '');

    await clickAndWait('pause', '.pause-btn');
    await page.fill('#pause-note', 'Dinner');
    await page.reload();
    await page.waitForSelector('.pause-card');
    check('game2: pause note survives a reload', (await page.inputValue('#pause-note')) === 'Dinner', '');
    await settledPress(page, 'Escape');
    await page.locator('.pause-card').focus();
    await settledPress(page, 'y'); // would record a draw if the board were live
    check('game2: still paused', (await page.locator('.pause-card').count()) === 1, '');
    await clickAndWait('resume', '.pause-card button:has-text("Resume game")');
    api = await assertGameState(page, g2, 'game2 after resume');
    check('game2: break saved, no hand recorded', api.pauses.length === 1 && api.pauses[0].note === 'Dinner' && api.hands.length === handsBefore, JSON.stringify(api.pauses));

    // The break is a line above the hand before it, and below the next one.
    const historyRows = () => page.$$eval('.hand-history-list > li', (n) => n.map((li) => li.querySelector('.hand-number')?.textContent ?? li.innerText));
    let rows = await historyRows();
    check('game2: break line on top of the hand history', rows[0].startsWith('Dinner · under a minute') && rows[1] === `#${handsBefore}`, JSON.stringify(rows));
    await page.waitForTimeout(1100); // stored times are whole seconds
    await recordDrawClick(page, g2);
    api = await assertGameState(page, g2, 'game2 after post-break draw');
    rows = await historyRows();
    check('game2: next hand goes above the break line', rows[0] === `#${handsBefore + 1}` && rows[1].startsWith('Dinner'), JSON.stringify(rows));

    // Ending during a second break discards that break.
    await clickAndWait('pause', '.pause-btn');
    await page.click('.pause-card button:has-text("End game")');
    await clickAndWait('end', '.confirm-card button:has-text("End game")');
    await checkPodium(page, g2);
    check('game2: pause dialog gone', (await page.locator('.pause-card').count()) === 0, '');
    api = await getGameState(page, g2);
    check('game2: open break dropped on ending', api.pauses.length === 1, JSON.stringify(api.pauses));
    check('game2: status abandoned', api.game.status === 'abandoned', api.game.status);

    // ---------------------------------------------------------- Game 3: N=2
    console.log('\n=== Game 3: N=2, non-default East+South pair, natural completion ===');
    await goHome(page);
    const g3 = await startGame(page, {
      playerCount: 2,
      seats: [
        { chair: 0, name: names.ann, expectUsual: true }, // East is always "usual"
        { chair: 1, name: names.ben, expectUsual: false }, // East+South is NOT the usual N=2 pair (East+West is)
      ],
    });
    gameIds.n2 = g3;
    api = await assertGameState(page, g3, 'game3 initial');
    check('game3: chairs 2,3 unoccupied', api.seats.every((s) => s.chair === 0 || s.chair === 1), JSON.stringify(api.seats));

    // 8 consecutive non-dealer wins (S14): completes exactly on the 8th.
    for (let i = 0; i < 8; i++) {
      const dealerChair = i % 2 === 0 ? 0 : 1;
      const winnerChair = dealerChair === 0 ? 1 : 0;
      await recordWinKeyboard(page, g3, { winnerChair, winType: 'self_pick', bao: false, faan: 2 });
      api = await assertGameState(page, g3, `game3 hand ${i + 1}`, { awaitingReveal: i === 7 });
    }
    check('game3: naturally completed after 8 hands', api.state.is_complete === true && api.game.status === 'completed', JSON.stringify(api.state));

    // The Enter that recorded the hand must not also accept it, nor may Esc.
    await settledPress(page, 'Enter');
    await settledPress(page, 'Escape');
    check('game3: last-hand dialog still open', (await page.locator('.last-hand-card').count()) === 1, '');

    // Correct it from the dialog: a new faan keeps the game over...
    await page.click('.last-hand-card .hand-edit-btn');
    await page.locator('.edit-hand-card .faan-btn', { hasText: '3' }).click();
    await saveHandEdit(page, g3);
    api = await assertGameState(page, g3, 'game3 after editing the last hand', { awaitingReveal: true });
    check('game3: last hand corrected', api.hands[0].faan === 3 && (await page.locator('.last-hand-card').innerText()).includes('3 Faan'), JSON.stringify(api.hands[0]));

    // ...a draw means it is not over after all...
    await page.click('.last-hand-card .hand-edit-btn');
    await page.locator('.edit-hand-card .radio-label', { hasText: 'Draw' }).click();
    await saveHandEdit(page, g3);
    api = await assertGameState(page, g3, 'game3 last hand changed to a draw');
    check('game3: play carries on', api.game.status === 'in_progress' && (await page.locator('.last-hand-card').count()) === 0, api.game.status);

    // ...and deleting that draw leaves the final deal still to play (S9).
    await deleteLastHand(page, g3);
    api = await assertGameState(page, g3, 'game3 after deleting the last hand');
    check(
      'game3: back to the last deal',
      api.hands.length === 7 && api.state.round_wind === 3 && api.state.dealer_wind_index === 1,
      JSON.stringify(api.state)
    );
    await recordWinKeyboard(page, g3, { winnerChair: 0, winType: 'self_pick', bao: false, faan: 2 });
    await assertGameState(page, g3, 'game3 completing hand again', { awaitingReveal: true });

    await page.click('.last-hand-card button:has-text("End game")');
    await checkPodium(page, g3);
    await assertGameState(page, g3, 'game3 result accepted');
    check(
      'game3: "Game complete" banner shown',
      (await page.locator('.complete-message').innerText()).includes('Game complete'),
      ''
    );

    await page.reload();
    await page.waitForSelector('.standings-row');
    check('podium: not shown when opening a finished game', (await page.locator('.podium-card').count()) === 0, '');

    api = await getGameState(page, g3);
    await settledPress(page, 'Control+z');
    check('game3: a finished game cannot be undone', api.game.status === 'completed' && (await page.locator('.confirm-card').count()) === 0, api.game.status);

    // ---------------------------------------------- Delete an accidental game
    console.log('\n=== Delete a game in progress from History ===');
    await goHome(page);
    const accidental = await startGame(page, {
      playerCount: 2,
      seats: [
        { chair: 0, name: names.ann },
        { chair: 2, name: names.ben },
      ],
    });
    await checkDeleteGame(page, accidental, Object.values(gameIds));

    // -------------------------------------------------------------- Reports
    console.log('\n=== History / Tier 1 reports ===');
    await checkHistoryReports(page, allPlayers, gameIds);

    // -------------------------------------------------------------- Cleanup
    console.log('\n=== Cleanup ===');
    for (const id of Object.values(gameIds)) {
      const del = await apiFetch(page, 'DELETE', `/api/games/${id}?confirm=1`);
      check(`cleanup: deleted game ${id}`, del.ok, JSON.stringify(del));
    }
    for (const p of allPlayers) {
      const ret = await apiFetch(page, 'DELETE', `/api/players/${p.id}`);
      check(`cleanup: retired player ${p.name}`, ret.ok, JSON.stringify(ret));
    }

    check('no uncaught frontend errors during the run', pageErrors.length === 0, pageErrors.join(' | '));
  } finally {
    await browser.close();
  }

  console.log(`\n${'='.repeat(60)}`);
  console.log(`PASS: ${passCount}   FAIL: ${failures.length}`);
  if (failures.length > 0) {
    console.log('\nFailures:');
    for (const f of failures) console.log(`  - ${f.name}${f.detail ? ` (${f.detail})` : ''}`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('\nFATAL:', err);
  process.exitCode = 1;
});
