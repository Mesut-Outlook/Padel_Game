import * as THREE from 'three';
import venues from '../data/venues.json';
import characters from '../data/characters.json';
import { isActive, resolvePick, aiSeatChar, withOwnColour } from './roster.js';
import { patchPicks } from './friendlypicks.js';
import rackets from '../data/rackets.json';
import { newWorld, stepWorld, snapshot, serveX, REPLAY } from './game.js';
import { scoreText, serverId } from './rules.js';
import { buildVenue, buildBall } from './court.js';
import { createAvatar } from './player.js';
import { ballScale, createCameraRig } from './camera.js';
import { createReplay } from './replay.js';
import { aiInput } from './ai.js';
import { readLocal, readGamepad, consumePressed, clearPressed, localControl } from './input.js';
import { connect, listRooms, scheduleCall } from './net.js';
import { scheduleToken, clockOffset } from './schedule.js';
import { debugFrame } from './debug.js';
import { serverUrl, NO_SERVER, allowServer, NOT_CONNECTED, trustedServer, playRoute } from './serverurl.js';
import { track, trackOnce } from './track.js';
import { predict } from './physics.js';
import { createFx } from './fx.js';
import { unlockAudio, isAudioSuspended, toggleMute, setMusicDuck, sfxHit, sfxContact, sfxCrowd, sfxCrowdReact, sfxReward, sfxWhoosh, sfxSmashSlowMo, sfxSmashImpact, callout } from './audio.js';
import { initMenu, setWizardWhere, setWizardLobby, disposeMenu } from './menu.js';
import { lobbyView, lobbyHtml, aloneOnline, roomEndCard, countdownText } from './lobbyview.js';
import { initCareer, openCareer } from './careerui.js';
import { createTutorial } from './tutorial.js';
import { padText, isPlayStation } from './padstyle.js';
import { mountKeyHelp } from './helpkeys.js';
import { parseRoute } from './route.js';
import { loadSettings } from './settings.js';
import { initSplash } from './splash.js';
import { initHome, showHome, hideHome, setOpenGames, getOnlineName, getQuickPick, setSchedule, setCalendarNotice, myLevel } from './home.js';
import { inviteUrl, shareInvite, INVITE_TEXT } from './invite.js';
import { initSettingsModal, openSettingsModal } from './settingsmodal.js';
import { bindFullscreenKey, toggleFullscreen, isFullscreen } from './fullscreen.js';
import { padDir } from './padnav.js';
import { pointCall } from './pointcall.js';
import { tipCycle } from './tips.js';
import { newTally, tallyEvents, tallyFrame } from './matchstats.js';
import { isTouch, mountTouch, offerKeyLabel, showTouchTips } from './touch.js';
import { keepAwake } from './wakelock.js';
import { t, N_ } from './i18n.js';

const $ = (id) => document.getElementById(id);
const matchOpts = () => ({ sets: parseInt($('sets').value), superTiebreak: $('sets').value === '3s', goldenPoint: $('golden').value === '1', starPoint: $('golden').value === 'star' });
const fill = (sel, items, label) => { sel.innerHTML = items.map((x, i) => `<option value="${i}">${label(x)}</option>`).join(''); };
fill($('char'), characters, c => `${c.name} (${c.countryCode}, ${c.gender === 'f' ? 'F' : 'M'})`);
$('char').value = resolvePick(-1, characters);  // a different starting player on every visit, one of the active ones
fill($('venue'), venues, v => `${v.name} — ${v.city}`);
fill($('racket'), rackets, r => `${r.name} · ${r.shape} · P${r.stats.power}/C${r.stats.control}`);
initMenu();
initCareer({ startMatch, startOnline });
mountKeyHelp($('help'));
mountTouch($('touchUi'));
if (isTouch()) document.body.classList.add('touch');  // CSS: no key help, rotate-to-landscape overlay
addEventListener('pointerdown', unlockAudio, { once: true });
addEventListener('touchend', unlockAudio, { once: true });
addEventListener('keydown', unlockAudio, { once: true });
addEventListener('pointerdown', (e) => {
  // a tap on the controls help (move / hide it) keeps the pad mode; any other tap brings the touch controls back
  if (isTouch() && document.body.classList.contains('pad') && !e.target.closest?.('#help')) {
    document.body.classList.remove('pad');
    if ((world || net) && !loadingScene) {
      const t = $('touchUi');
      if (t) t.hidden = false;
    }
    if (offers.size) renderOffers();
  }
}, { passive: true });
$('unmuteBadge')?.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  unlockAudio();
  const b = $('unmuteBadge');
  if (b) b.hidden = true;
});
function updateUnmuteBadge() {
  const b = $('unmuteBadge');
  if (!b) return;
  b.hidden = !isAudioSuspended();
}
// which input devices visitors use (once per session each)
addEventListener('keydown', () => trackOnce('input/keyboard'), { once: true });
addEventListener('touchstart', () => trackOnce('input/touch'), { once: true, passive: true });
addEventListener('gamepadconnected', (e) => trackOnce(`input/${isPlayStation(e.gamepad.id) ? 'playstation' : /xbox|xinput|045e/i.test(e.gamepad.id) ? 'xbox' : 'other'}`));

function applyRoute() {
  const route = parseRoute(location.hash, window.__padelRoom ? `?room=${window.__padelRoom}` : location.search);  // index.html moved ?room= out of the URL
  const menuEl = $('menu');
  if (route.screen === 'home') {
    hideHome();
    if (menuEl) menuEl.hidden = true;
    showHome();
    refreshOpenGames();  // the list at once, not on the next 10 s tick
  } else if (route.screen === 'career') {
    hideHome();
    if (menuEl) menuEl.hidden = false;
    openCareer();
  } else {
    hideHome();
    if (menuEl) menuEl.hidden = false;
    if (route.room) {  // an invite link: straight into that room (the tap on the link was the Join), no menus
      window.__padelRoom = null;
      if (menuEl) menuEl.hidden = true;
      if (!playNow({ code: route.room, name: getOnlineName() })) setWizardWhere('online', route.room);  // no server: the wizard explains
    }
  }
}

// the invite card over the warm-up: the link to send (WhatsApp, copy, the phone's share sheet) until the friend comes or the room closes
function showInvitePanel(url) {
  const el = $('invitePanel'); if (!el) return;
  const text = t(INVITE_TEXT);
  el.innerHTML = `<button type="button" class="ip-close" aria-label="${t('Close')}">✕</button>
    <b>${t('Waiting for your friend')}</b>
    <span class="ip-sub">${t('The match starts by itself when your friend opens the link.')}</span>
    <input class="ip-link" readonly aria-label="${t('Invite a friend')}">
    <div class="ip-row">
      <a class="ip-btn ip-wa" target="_blank" rel="noopener">WhatsApp</a>
      <button type="button" class="ip-btn ip-copy">${t('Copy Link')}</button>
      ${navigator.share ? `<button type="button" class="ip-btn ip-share">${t('Share…')}</button>` : ''}
    </div>`;
  const link = el.querySelector('.ip-link');
  link.value = url;
  link.onfocus = () => link.select();
  el.querySelector('.ip-wa').href = `https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`;  // opens WhatsApp only on this tap: nothing is loaded from it before
  el.querySelector('.ip-copy').onclick = async () => {
    try { await navigator.clipboard.writeText(url); flash(t('Invite link copied: send it to your friend.'), 3); } catch { link.focus(); }
  };
  el.querySelector('.ip-share')?.addEventListener('click', () => navigator.share({ title: 'Padel Legends', text, url }).catch(() => {}));
  el.querySelector('.ip-close').onclick = () => hideInvitePanel();
  el.hidden = false;
}
function hideInvitePanel() { const el = $('invitePanel'); if (el) { el.hidden = true; el.innerHTML = ''; } }

function sendInviteLink(h, tries = 0) {
  if (!h || tries > 300) return;  // 30 s: on a first visit the warm-up scene loads while the room answers, so the lobby can come late
  const send = async () => {
    if (!h.lobby) {
      if (h.ws && h.ws.readyState > 1) return;
      return setTimeout(() => sendInviteLink(h, tries + 1), 100);
    }
    const url = inviteUrl(h.lobby.code, location, window.__padelServer);
    showInvitePanel(url);
    const how = await shareInvite(url, t(INVITE_TEXT), navigator, isTouch());
    if (how === 'copied') flash(t('Invite link copied: send it to your friend.'), 4);
    else if (how === 'failed') flash(t('Room code: {code}', { code: h.lobby.code }), 8);  // no share, no clipboard: the code still works
  };
  send();
}

initSettingsModal();
initHome({
  online: !!serverUrl(location),  // no game server (static build): HOME leaves out Invite a friend
  getPick: () => +$('char').value,
  onPick: (i) => {  // HOME's lanes / cards are the Friendly pick
    $('char').value = i;
    $('char').dispatchEvent(new Event('change'));
    try { patchPicks({ char: i }, localStorage, { charCount: characters.length, venueCount: venues.length, racketCount: rackets.length }); } catch { /* storage blocked: this visit only */ }
  },
  onPlayNow: ({ players, mode }) => {
    if (playRoute({ url: serverUrl(location) }) === 'online') track('online-click');
    playNow({ players, mode, name: getOnlineName() });
  },
  onInvite: ({ players, mode }) => {  // the room opens, the link goes out (share sheet / clipboard) while the warm-up starts
    track('online-click');
    const h = playNow({ players, mode, invite: true, name: getOnlineName() });
    sendInviteLink(h);
  },
  onJoin: (code) => { track('online-click'); playNow({ code, name: getOnlineName() }); },
  onPost: ({ at, players, mode, open }) => { track('schedule-post'); scheduleAct({ type: 'schedule:post', at, players, mode, open }); },
  onAsk: (id) => { track('schedule-ask'); scheduleAct({ type: 'schedule:ask', id }); },
  onAnswer: (id, reqId, accept) => scheduleAct({ type: 'schedule:answer', id, reqId, accept }),
  onCancel: (id) => scheduleAct({ type: 'schedule:cancel', id }),
  onDelete: (id) => scheduleAct({ type: 'schedule:delete', id }),
  onEnter: (id) => { track('schedule-enter'); playNow({ enter: id, name: getOnlineName() }); },  // a posted game's room: warm up until it starts
  onCustomize: () => {
    location.hash = '#friendly';
  },
  onCareer: () => {
    location.hash = '#career';
  },
  onTraining: () => {
    hideHome();
    $('menu').hidden = false;
    $('start').dataset.tutorial = '1';
    $('start').click();
  },
  onOpenSettings: () => {
    openSettingsModal();
  },
  onOpenControls: () => {
    window.open('kontroller.html', '_blank', 'noopener');
  },
});

// the open games list on HOME: refreshed while HOME is on screen; only our own (or a local) server is asked without a click
async function refreshOpenGames() {
  const home = $('home');
  if (!home || home.hidden || document.hidden || net || pend) return;
  const url = serverUrl(location);
  if (!url || !trustedServer(url, location)) { setOpenGames([], false); setSchedule({ serverReady: false }); return; }
  try { setOpenGames(await listRooms(url), true); } catch { setOpenGames([], false); }
  await refreshSchedule(url);
}
// the Match calendar: posted games, the player count and the server clock (one short socket per poll, like the open games list)
let schedOffset = 0;  // server clock − this device's clock, from the last calendar answer (posted games' countdown)
const showSchedule = (r) => { schedOffset = clockOffset(r.now, Date.now()); setSchedule({ games: r.games, clients: r.clients, offset: schedOffset, serverReady: true }); };
async function refreshSchedule(url) {
  try { const r = await scheduleCall(url, { type: 'schedule:list', token: scheduleToken(undefined, { create: false }) }); if (r.type === 'schedule') showSchedule(r); } catch { setSchedule({ serverReady: false }); }
}
async function scheduleAct(msg) {  // post / ask / answer / cancel / delete: the answer is either the new list or a fixed sentence (translated)
  const url = serverUrl(location);
  if (!url || !trustedServer(url, location)) return;
  try {
    const who = msg.type === 'schedule:post' || msg.type === 'schedule:ask' ? { name: getOnlineName(), char: +$('char').value || 0, level: myLevel() } : {};  // only a posting or a request shows who you are
    const r = await scheduleCall(url, { ...msg, token: scheduleToken(), ...who });
    if (r.type === 'error') setCalendarNotice(t(r.msg)); else { setCalendarNotice(''); showSchedule(r); }
  } catch (e) { setCalendarNotice(t(e.message)); }
}
// ponytail: fixed 10 s; the home Pi answers every open HOME, lengthen it if that shows in its status line
const pollOpenGames = () => { refreshOpenGames(); setTimeout(pollOpenGames, 10000); };

window.addEventListener('hashchange', () => {
  if (menuDisposed) return toMenu();  // browser Back mid-match: the wizard is gone, so leave like pause → Main menu (reloads)
  applyRoute();
});

// after the whole module has run: a splash already seen this session completes at once, and an invite link then starts a match,
// which needs everything below (net, scene, renderer) to exist
setTimeout(() => {
  initSplash({ onComplete: () => applyRoute() });
  pollOpenGames();
});

bindFullscreenKey(window, document, () => $('hud').hidden);  // menus only: in a match F is the slice shot
if ($('fsBtn')) $('fsBtn').onclick = () => toggleFullscreen();
if ($('hudBtn')) { $('hudBtn').onclick = () => nextHudMode(); $('hudBtn').setAttribute('aria-label', t('Scoreboard: auto / hidden / always on')); }
if ($('exitBtn')) {
  $('exitBtn').innerHTML = `<span aria-hidden="true">✕</span> <span>${t('Exit')}</span>`;
  $('exitBtn').onclick = () => {
    if (replay.playing) endReplay();
    if ((world?.match.winner != null || net?.winner != null) && !tut) { toMenu(); return; }
    setPaused(!paused);
  };
}

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.25));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 250);
camera.position.set(0, 7, 17);
const resize = () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); };
addEventListener('resize', resize); resize();

window.__padel = () => ({ world, avatars, scene, camera, rig, renderer, stepWorld, inputs, tut, humans, fx });
const rig = createCameraRig(camera, renderer.domElement);
const replay = createReplay(15, 60);
let onEnd = null, pointsWon = [0, 0], lastCfg = null, bagLeft = null, tally = null;  // tally: the career player's match for XP and the coach tip  // bagLeft: the career player's bag, counted down from 'consume' events
let pend = null;  // an online room waiting for players while a warm-up match runs offline
let world, avatars = [], ballView, humans = [], aiLevel = 'club', venueGroup, msgTimer = 0, hypeTimer = 0, net = null, marker, loadingScene = false, control = 'auto', gameSpeed = 0.85;
let styleStats = { pts: 0, streak: 0, maxRally: 0, smashes: 0, medals: [] };
const MEDALS = {
  wall:   ['🧱', N_('WALL WIZARD')],
  smash:  ['⚡', N_('SMASH MASTER')],
  iron:   ['🔥', N_('IRON LUNG')],
  clutch: ['👑', N_('CLUTCH KING')],
};

function resetStyleStats() {
  styleStats = { pts: 0, streak: 0, maxRally: 0, smashes: 0, medals: [] };
  renderStyleHud();
  if ($('hypeToast')) $('hypeToast').hidden = true;
}

function renderStyleHud() {
  const ptsEl = $('hsPts'), strEl = $('hsStreak'), medEl = $('hsMedals');
  if (!ptsEl) return;
  ptsEl.innerHTML = t('STYLE <b>{pts}</b> PTS', { pts: styleStats.pts });
  if ($('hudStyle')) $('hudStyle').hidden = !styleStats.pts && styleStats.streak < 2 && !styleStats.medals.length;  // no style row until there is something to show
  if (strEl) {
    strEl.hidden = styleStats.streak < 2;
    if (styleStats.streak >= 2) strEl.textContent = t('🔥 x{mult} ON FIRE', { mult: styleStats.streak >= 3 ? '2.0' : '1.5' });
  }
  if (medEl) medEl.textContent = styleStats.medals.map(k => MEDALS[k][0]).join(' ');
}

function showHype(text, pts = 0, sec = 1.05) {
  if (tut) return;
  const el = $('hypeToast');
  if (!el) return;
  $('htText').textContent = text;
  const pEl = $('htPts');
  pEl.hidden = !pts;
  if (pts) pEl.textContent = t('+{pts} PTS', { pts });
  el.hidden = false;
  el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '';
  hypeTimer = sec;
}

function awardStyle(basePts, label = '', medalKey = null, tier = 1) {
  if (tut) return 0;
  const mult = styleStats.streak >= 3 ? 2 : styleStats.streak >= 2 ? 1.5 : 1;
  const gained = Math.round(basePts * mult);
  styleStats.pts += gained;
  let newMedal = null;
  if (medalKey && !styleStats.medals.includes(medalKey)) {
    styleStats.medals.push(medalKey);
    newMedal = MEDALS[medalKey];
  }
  renderStyleHud();
  sfxReward(newMedal ? 2 : tier);
  if (newMedal) showHype(t('{icon} {name} UNLOCKED!', { icon: newMedal[0], name: t(newMedal[1]) }), gained, 1.35);
  else if (label) showHype(label, gained, 0.95);
  return gained;
}

let sceneGen = 0;  // a newer setupScene (warm-up → online) makes an older one still loading stop
async function setupScene(venue, ids, roster, rk) {
  const gen = ++sceneGen;
  loadingScene = true;
  $('menu').hidden = true;
  disposeMenu();
  menuDisposed = true;
  $('msg').textContent = t('Loading…');
  scene.clear();
  const playerFlags = ids.map(id => roster[id]?.countryCode).filter(Boolean);
  venueGroup = buildVenue(scene, venue, { crowd: true, flags: playerFlags });
  ballView = buildBall(scene);
  fx = createFx(scene);
  marker = new THREE.Mesh(new THREE.RingGeometry(0.12, 0.17, 24), new THREE.MeshBasicMaterial({ color: 0xd8f53a, transparent: true, opacity: 0.8 }));
  marker.rotation.x = -Math.PI / 2; scene.add(marker);
  avatars = [];
  for (const id of ids) {
    const a = await createAvatar(scene, roster[id], rk[id].color, rk[id].shape);
    if (gen !== sceneGen) { scene.remove(a.holder); return; }  // superseded: its scene was already cleared
    avatars[id] = a;
  }
  const name = (t) => ids.filter(id => (id < 2 ? 0 : 1) === t).map(id => roster[id].name.split(' ').pop()).join(' / ');
  $('t0').textContent = name(0); $('t1').textContent = name(1);
  hideLeftCard();
  for (const id of ['exitBtn', 'hud', 'cam', 'help', 'fsBtn']) $(id).hidden = false;
  clearPressed();  // a D-pad ↓ / key pressed in the menus must not act in the match
  $('touchUi').hidden = !isTouch() || document.body.classList.contains('pad');
  if (!$('touchUi').hidden) showTouchTips($('touchUi'));
  updateUnmuteBadge();
  keepAwake(true);
  $('msg').textContent = '';
  acc = 0; freeze = 0; slow = 0; shake = 0; approach = 0; bannerMode = ''; rallyFlags = {};
  tiredWarned = false; emptyFoodWarned = false; clearOffers();
  resetStyleStats();
  updateSmashBanner();
  setMusicDuck('point');
  last = performance.now();
  loadingScene = false;
  if (!looping) { looping = true; requestAnimationFrame(loop); }  // a restart reuses the running loop
}

// Online entry for the menu button and for Career. url defaults to serverUrl() (?server= / static build: none / :8080 / same host). look = remote-visible appearance (its stats are ignored).
// status(text, lobby?) mirrors the #lobby line for callers that show their own panel; returns the net handle (or null if it did not connect).
// quick: the server finds or opens an open room of this kind (mode: Team up 'team' / Face off 'face'); warmup(): an offline match vs AI that runs until the room starts
export function startOnline({ url, code, enter = null, create = false, quick = false, mode = 'face', warmup = null, players = 4, venue = 0, ai = 'club', match = {}, char = 0, stats, racket, public: isPublic, name, look, shoes, ball, bag, onEnd: end, status } = {}) {
  unlockAudio();
  updateUnmuteBadge();
  keepAwake(true);
  const settings = loadSettings();
  gameSpeed = $('speed') ? +$('speed').value : settings.speed;
  control = $('control') ? $('control').value : settings.control;
  const say = (t, l, err = false) => {  // the legacy #lobby line is hidden behind the menu: mirror it into the menu's visible status lines
    $('lobby').innerHTML = t; document.querySelectorAll('.pl-lobby-status').forEach(e => { e.innerHTML = t; }); status?.(t, l, err);
  };
  url ||= serverUrl(location);  // null on the static web build unless ?server= points at one
  if (!url) { trackOnce('online-noserver'); say(t(NO_SERVER), null, true); return null; }
  if (!allowServer(url)) { say(t(NOT_CONNECTED), null, true); return null; }
  code = String(code || '').trim().toUpperCase();
  if (!code && !create && !quick && !enter) { say(t('Enter a room code first.'), null, true); return null; }  // create: the server picks the code
  onEnd = end || null; pointsWon = [0, 0]; bagLeft = bag ? { ...bag } : null; tally = end ? newTally() : null;
  let me, joinedSeen = false;
  me = connect({
    url, code, enter, create, quick, char, stats, racket, public: isPublic, name, look, shoes, ball, bag,
    cfg: { players, mode, ...match, ai, venue, outdoor: venues[venue]?.type === 'outdoor' },
    onError: (e) => {  // server texts are fixed English sentences (marked in net.js), so they translate
      if (me && net !== me && pend !== me) return;  // a connection this page already replaced
      say(escapeText(t(e)), null, true);
      if (pend === me) {
        pend = null; hideInvitePanel();  // the room is gone: its link no longer works
        const which = roomEndCard(e, { code: me.lobby?.code || code, started: !!me.lobby?.started });
        if (which) { showRoomEndCard(which); return; }
        flash(t(e), 4);
        return;
      }
      if (!me.lobby?.started) { net = null; setWizardLobby(null); } else flash(t(e), 4);  // not in a match yet: START can try again
    },
    onLeft: ({ seat, name }) => {  // 'left' comes before the lobby update, so the leaver is still in taken: aloneOnline skips them
      const leftName = name || avatars[seat]?.ch?.name || '?';
      if (net === me && aloneOnline(me.lobby, me.seat, seat)) showLeftCard(leftName);  // no human left to play: stay vs AI or go
      else flash(t('{name} left the match. The AI plays for them.', { name: leftName }), 4);
    },
    onStatus: (s) => flash(s === 'back' ? t('You are back in the match.') : t('Connection lost. Getting you back into the match…'), s === 'back' ? 2.5 : 30),
    onLobby: (l) => {
      // in the match: tell the others when a player drops (the AI plays their seat) and when they come back
      const nameOf = (id) => avatars[id]?.ch?.name || '?';
      if (pend === me && !l.started && l.startsAt && !joinedSeen) {  // warming up: someone joined, the room starts itself
        joinedSeen = true;
        const other = (l.taken || []).find(s => s !== me.seat);
        flash(t('{name} joined! The match starts in a few seconds.', { name: l.names?.[other] || characters[l.chars?.[other]]?.name || '?' }), 5);
      }
      if (pend === me && !l.startsAt) joinedSeen = false;
      if (l.started && pend === me) {  // the warm-up ends here: its score counts nowhere
        hideInvitePanel(); pend = null; net = me; world = null; tut = null; lastCfg = null; avatars = [];
        if (replay.playing) endReplay();
        if (paused) setPaused(false);
        hideLeftCard();
      }
      if (l.started && avatars.length) {
        for (const id of l.away || []) if (!awaySeats.includes(id) && id !== me.seat) flash(t('{name} lost connection. The AI plays for them until they are back.', { name: nameOf(id) }), 4);
        for (const id of awaySeats) if (!(l.away || []).includes(id) && l.taken?.includes(id)) flash(t('{name} is back.', { name: nameOf(id) }), 2.5);
      }
      awaySeats = l.away || [];
      const view = lobbyView(l, me.seat, characters, venues, Date.now() + schedOffset);
      setWizardLobby(view);
      say(lobbyHtml(view), l);
      if (l.started && !avatars.length) {
        const ids = l.cfg?.players === 2 ? [0, 2] : [0, 1, 2, 3], roster = {}, rk = {};  // Team up rooms seat humans in 0 and 1 only: the AI pair still needs its players
        for (const id of ids) {
          const c = l.chars?.[id], base = (Number.isInteger(c) && characters[c]) || characters[aiSeatChar(id, characters)], { stats: _ignored, ...lk } = l.looks?.[id] || {};  // the server may be anyone's: an index out of range falls back
          roster[id] = { ...base, ...lk, ...(l.names?.[id] ? { name: l.names[id] } : {}) };
          const foundRk = (lk.racket && rackets.find(r => r.id === lk.racket)) || rackets[id % rackets.length];
          rk[id] = {
            ...foundRk,
            color: lk.racketColor || foundRk.color,
            shape: lk.racketShape || foundRk.shape,
          };
        }
        humans = [me.seat];
        setupScene(venues[l.cfg.venue] || venues[0], ids, roster, rk);
      }
    },
  });
  // the creator alone: a second START used to begin a match against AI before the friend could join
  const start = me.start;
  me.start = () => (me.lobby?.taken?.length || 0) < 2 ? say(t('Nobody has joined yet: send your friend the invite link first.'), null, true) : start();
  if (warmup) { pend = me; warmup(); } else net = me;
  if (enter) {  // a posted game: the warm-up shows how long until it starts (the lobby text sits behind the match)
    const tickCountdown = () => {
      if (pend !== me) return;
      const v = me.lobby && lobbyView(me.lobby, me.seat, characters, venues, Date.now() + schedOffset);
      if (v?.countdown) flash(countdownText(v.countdown), 1.2);
      setTimeout(tickCountdown, 1000);
    };
    tickCountdown();
  }
  return me;
}

let lastPlayNow = null;

function reopen(last = lastPlayNow) {
  const pick = getQuickPick();
  const players = last?.players || pick.players || 2;
  const mode = last?.mode || pick.mode || 'face';
  const name = getOnlineName();
  if (last?.invite) {
    const h = playNow({ players, mode, invite: true, name });
    sendInviteLink(h);
    return h;
  }
  return playNow({ players, mode, name });
}

// PLAY NOW / Invite a friend / a Join from the open list: the player's saved picks, no menus. While the room waits, a warm-up match vs AI runs here.
export function playNow({ players = 2, mode = 'face', invite = false, code = '', enter = '', name } = {}) {
  if (net || pend) return null;
  lastPlayNow = { players, mode, invite, code, name };
  const me = +$('char').value, myRk = rackets[+$('racket').value], venue = +$('venue').value || 0;
  const vsAI = (n) => {  // you in seat 0, other active players (never your own character) in the AI seats
    const ids = n === 2 ? [0, 2] : [0, 2, 1, 3], others = characters.filter(c => c !== characters[me] && isActive(c)).sort(() => Math.random() - 0.5);
    const roster = {}, rk = {};
    ids.forEach((id, i) => {
      roster[id] = i ? others[i - 1] : characters[me];
      rk[id] = withOwnColour(i ? rackets[Math.floor(Math.random() * rackets.length)] : myRk, roster[id]);
    });
    startMatch({ players: n, humans: 1, ai: 'club', match: { sets: 1, goldenPoint: true }, roster, rackets: rk, venue: venues[venue] });
  };
  if (playRoute({ url: serverUrl(location), code, enter, invite }) === 'ai') { hideHome(); vsAI(players); return null; }
  const warmup = () => { if (!world || world.match?.winner != null) vsAI(2); };
  const h = startOnline({
    quick: !invite && !code && !enter, create: invite, enter: enter ? { id: enter, token: scheduleToken() } : null, public: false, code, mode, players, venue, warmup, match: { auto: true },  // invite rooms start themselves too: the host is busy warming up
    char: me, stats: characters[me].stats, racket: myRk.stats, name,
    look: { racket: myRk.id, racketColor: withOwnColour(myRk, characters[me]).color, racketShape: myRk.shape },
  });
  if (h || !code) hideHome();
  if (!h && !code) { vsAI(players); flash(t(NO_SERVER), 6); }  // no server (static build): play the AI instead of a blank page; a room code stays on HOME / the wizard explains
  return h;
}
const escapeText = (t) => String(t).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);

const onlineName = () => document.getElementById('pl-online-name')?.value.trim().slice(0, 16) || undefined;  // Friendly: optional, shown to the others
$('online').onclick = () => {
  if (net) { net.start(); return; }  // already in the room: START again starts the match (host only, the server checks)
  track('online-click');
  const me = +$('char').value;
  const myRk = rackets[+$('racket').value];
  startOnline({
    code: $('room').value, create: !$('room').value, char: me, stats: characters[me].stats, racket: myRk.stats, name: onlineName(),
    look: { racket: myRk.id, racketColor: myRk.color, racketShape: myRk.shape },
    players: +$('mode').value, match: matchOpts(), ai: $('ai').value, venue: +$('venue').value,
  });
};

let starting = false;  // a double tap must not start two matches (or two training panels)
$('start').onclick = async () => {
  if (net) { net.start(); return; }
  if (starting) return;
  starting = true;
  try { await startFromMenu(); } finally { starting = false; }
};
async function startFromMenu() {
  const tutorial = $('start').dataset.tutorial === '1';  // training mode: singles, you vs the ball machine
  const players = tutorial ? 2 : +$('mode').value;
  gameSpeed = +$('speed').value;
  control = $('control').value;
  const me = characters[+$('char').value];
  const myRacket = rackets[+$('racket').value];

  // roster: humans first fill team 0 then team 1 (P1 per menu choice, the others take the remaining pads)
  const ids = players === 2 ? [0, 2] : [0, 2, 1, 3];
  const others = characters.filter(c => c !== me && isActive(c)).sort(() => Math.random() - 0.5);
  const roster = {}, rk = {};
  ids.forEach((id, i) => { roster[id] = i === 0 ? me : others[i]; rk[id] = i === 0 ? myRacket : rackets[Math.floor(Math.random() * rackets.length)]; });

  await startMatch({
    players, humans: tutorial ? 1 : Math.min(+$('humans').value, players), ai: tutorial ? 'rookie' : $('ai').value,
    sameTeam: !tutorial && players === 4 && $('sides').value === 'same',
    match: matchOpts(), roster, rackets: rk, venue: venues[+$('venue').value],
  });
  if (tutorial) {
    tut = createTutorial({ world, scene, hand: roster[0].hand, camName: () => rig.name, replaying: () => replay.playing, consumePressed, onExit: () => { track('tutorial-end'); toMenu(); } });
  }
}

// One entry for every offline match. cfg = { players, humans, ai, match, roster: {id: Character}, rackets: {id: racket}, venue, shoes?: {id: {speed, agility}}, ball?: {speed, bounce}, bag?: {id: {bag_water: n, …}} (career; others get the unlimited default bag), sameTeam?, onEnd? }.
// onEnd gets team 0's MatchResult (+ score text) once; the menu key then returns to #career instead of the plain menu.
export async function startMatch(cfg) {
  lastCfg = cfg;
  track($('start').dataset.tutorial === '1' ? 'tutorial-start' : `match-start/${cfg.players === 2 ? 'singles' : 'doubles'}/${cfg.ai}/${cfg.venue?.id || 'unknown'}`);
  unlockAudio();
  const settings = loadSettings();
  gameSpeed = $('speed') ? +$('speed').value : settings.speed;
  control = $('control') ? $('control').value : settings.control;
  aiLevel = cfg.ai;
  onEnd = cfg.onEnd || null; pointsWon = [0, 0]; bagLeft = cfg.bag?.[0] ? { ...cfg.bag[0] } : null; tally = cfg.onEnd ? newTally() : null;
  const ids = cfg.players === 2 ? [0, 2] : [0, 2, 1, 3];
  humans = (cfg.sameTeam && cfg.humans === 2 ? [0, 1] : ids).slice(0, cfg.humans);  // P2 partners P1 instead of facing them
  world = newWorld({
    players: cfg.players,
    match: cfg.match,
    stats: Object.fromEntries(ids.map(id => [id, cfg.roster[id].stats])),
    rackets: Object.fromEntries(ids.map(id => [id, cfg.rackets[id].stats])),
    shoes: cfg.shoes, ball: cfg.ball, bag: cfg.bag, form: cfg.form, outdoor: cfg.venue?.type === 'outdoor',
  });
  await setupScene(cfg.venue, ids, cfg.roster, cfg.rackets);
}

// back to the menu after a match; career matches return to the career hub
function toMenu() {
  hideLeftCard(); hideInvitePanel();
  keepAwake(false);
  const ub = $('unmuteBadge'); if (ub) ub.hidden = true;
  const isCareer = !!onEnd;
  if (!tut && world?.match.winner == null && net?.winner == null && (world || net)) {
    track('match-quit');  // left before the end (pause → Main menu)
    if (onEnd) {
      const done = onEnd;
      onEnd = null;
      const isRally = !!world?.match?.opts?.pointsTo;
      const ptsTarget = world?.match?.opts?.pointsTo || 16;
      const forfeitResult = {
        won: false,
        forfeit: true,
        bag: bagLeft,  // what was eaten and drunk is gone even when quitting
        gamesWon: 0,
        pointsWon: 0,
        points: isRally ? [0, ptsTarget] : [0, 0],
        games: [0, 6],
        scoring: isRally ? 'rally' : 'sets',
        ai: aiLevel,
        style: 0,
        score: { sets: isRally ? `0-${ptsTarget} (forfeit)` : '0-6 0-6 (forfeit)', pts: '', board: null },
      };
      try { done(forfeitResult); } catch (err) { console.error('Forfeit onEnd failed', err); }
    }
  }
  (net || pend)?.leave();  // online: the seat goes to the AI now and the others are told, instead of waiting a minute for a rejoin
  if (isCareer) history.replaceState(history.state, '', '#career');  // replace, not push: history.state carries the career backup when storage is blocked
  else history.replaceState(history.state, '', '#home');
  location.reload();
}

function flash(text, sec = 1.8, kicker = '', sub = '') {
  const el = $('msg');
  if (kicker || sub) {
    el.innerHTML = (kicker ? `<span class="msg-kicker">${kicker}</span>\n` : '') + escapeText(text) + (sub ? `<span class="msg-sub">${sub}</span>` : '');  // text can carry player names
  } else {
    el.textContent = text;
  }
  msgTimer = sec;
}

const STEP = 1 / 60;
let last = 0, acc = 0, rallyFlags = {}, awaySeats = [];  // awaySeats: online seats whose player dropped (AI plays them)
// game feel: slower-than-real default pace, a short hit-stop on contact, camera kick on smashes
// pace follows the chosen level and creeps up as the match goes on; low levels also get a positioning assist
// (when you are not steering, your player drifts to where the AI would stand — you still choose every shot)
const LEVEL_PACE = { rookie: 0.85, club: 0.95, pro: 1.0, legend: 1.08 };
const ASSIST = { rookie: 0.8, club: 0.5, pro: 0.25, legend: 0 };
const pace = () => {
  const games = world.match.sets.reduce((n, s) => n + s[0] + s[1], 0);
  return Math.min(1.05, gameSpeed * (LEVEL_PACE[aiLevel] || 1) * (1 + Math.min(0.12, games * 0.015)));
};
let fx = null, tut = null, looping = false, menuDisposed = false;
let freeze = 0, shake = 0, lastHitter = null;
const shakeOff = new THREE.Vector3(), ballHold = new THREE.Vector3(), tmpV = new THREE.Vector3();
// smash: brief slow motion + smash cam (for your own smashes, or every smash when only AIs play)
let slow = 0, punchPid = null, bannerMode = '';
// whoosh when the ball flies past the focus player
const prevB = new THREE.Vector3();
let lastD = Infinity, nearD = Infinity;

// Shot coach (offline, for your player). An overhead you can take inside the service line slows the ball's
// approach and shows it from behind your player; every overhead / glass rebound / lob chance gets key hints.
const SHOT_KEYS = { kb: { smash: 'L', vibora: 'I', bandeja: 'Space', bajada: 'Space', lob: 'K' }, pad: { smash: 'Y', vibora: 'RB', bandeja: 'A', bajada: 'A', lob: 'B' } };
const SHOT_NAME = { smash: N_('SMASH'), vibora: N_('VÍBORA'), bandeja: N_('BANDEJA'), bajada: N_('BAJADA'), lob: N_('LOB') };
const nextTip = tipCycle();
const CAM_NAME = { tv: N_('TV view'), behind: N_('Behind player'), side: N_('Side view'), top: N_('Top-down'), ball: N_('Follow ball'), drone: N_('Drone'), free: N_('Free camera') };
let camShown = '';
let device = 'kb', approach = 0, armed = true, hintKey = '';  // armed: the next overhead chance may start a slow approach
addEventListener('keydown', () => { device = 'kb'; if (offers.size) renderOffers(); });
function showHint(list, title = '') {
  const key = device + title + list.join();
  if (key === hintKey) return;
  hintKey = key;
  const el = $('shotHint');
  el.hidden = !list.length;
  if (list.length) el.innerHTML = `<span class="sh-t">${t(title)}</span>` + list.map((s, i) => `<span class="sh${i ? '' : ' best'}">${t(SHOT_NAME[s])} <kbd>${device === 'pad' ? padText(SHOT_KEYS.pad[s]) : SHOT_KEYS.kb[s]}</kbd></span>`).join('');
}

function setSmashBanner(mode, kicker = '', title = '', sub = '') {
  const b = $('smashBanner'), v = $('smashVignette');
  if (!b || !v) return;
  if (!mode) {
    b.hidden = true; v.hidden = true; b.classList.remove('hit'); bannerMode = '';
    return;
  }
  v.hidden = false;
  b.hidden = false;
  b.classList.toggle('hit', mode === 'hit');
  if (bannerMode !== mode) {
    b.style.animation = 'none'; void b.offsetWidth; b.style.animation = '';
  }
  bannerMode = mode;
  $('sbKicker').textContent = kicker;
  $('sbTitle').textContent = title;
  $('sbSub').innerHTML = sub;
}

function updateSmashBanner() {
  if (approach <= 0 && slow <= 0 && bannerMode) {
    setSmashBanner('');
    if (world?.state === 'play') setMusicDuck('rally');
  }
}

function coach(dt) {
  if (approach > 0) approach -= dt;
  const pid = humans[0];
  if (!world || net || pid == null || replay.playing || world.state !== 'play') {
    approach = 0; armed = true; updateSmashBanner(); return showHint([]);
  }
  const me = world.players[pid], b = world.ball, r = world.match.rally, zs = me.team === 0 ? 1 : -1;
  if (!b.live || r.lastHitTeam === me.team) {
    approach = 0; armed = true; updateSmashBanner(); return showHint([]);
  }
  // came off your back glass and is rising toward you: attack it
  if (r.bouncesSinceHit === 1 && b.p[2] * zs > 7 && b.v[2] * zs < 0 && b.p[1] > 1.5) return showHint(['bajada'], t('Glass rebound'));
  if (r.bouncesSinceHit !== 0) return showHint([]);
  // where will the ball be high and within reach, before it bounces on your side?
  const { pts, contacts } = predict(b, 1.6);
  const land = contacts.find(c => c.kind === 'floor' && c.p[2] * zs > 0), tEnd = land ? land.t : 1.6;
  const hit = pts.find(q => q.t < tEnd && q.p[2] * zs > 0 && q.p[1] > 1.8 && q.p[1] < 2.9 && Math.hypot(q.p[0] - me.p[0], q.p[2] - me.p[1]) < 2.2);
  if (!hit) {
    const opps = world.players.filter(p => p.active && p.team !== me.team);
    if (opps.length && opps.every(o => Math.abs(o.p[1]) < 4.5) && Math.abs(me.p[1]) > 5) return showHint(['lob'], t('Opponents at net'));
    if (approach <= 0) updateSmashBanner();
    return showHint([]);
  }
  const dist = (p) => Math.hypot(hit.p[0] - p.p[0], hit.p[2] - p.p[1]);
  if (world.players.some(p => p.active && p.team === me.team && p !== me && dist(p) < dist(me) - 0.3)) return showHint([]);  // partner's ball
  const depth = Math.abs(hit.p[2]);
  if (depth >= 6.95) return showHint(['bandeja', 'vibora', 'lob'], t('High ball'));
  if (armed) {
    armed = false; approach = 1.6; rig.pov(1.6);
    sfxSmashSlowMo();
    const k = device === 'pad' ? Object.fromEntries(Object.entries(SHOT_KEYS.pad).map(([s, b]) => [s, padText(b)])) : SHOT_KEYS.kb;
    setSmashBanner(
      'approach',
      t('⚡ SLOW MOTION · OVERHEAD LOCKED ⚡'),
      depth < 4.5 ? t('SMASH TIME!') : t('OVERHEAD ZONE!'),
      t('PRESS <b>{smash}</b> SMASH · <b>{vibora}</b> VÍBORA · <b>{bandeja}</b> BANDEJA', { smash: k.smash, vibora: k.vibora, bandeja: k.bandeja })
    );
  }
  showHint(depth < 4.5 ? ['smash', 'vibora', 'bandeja'] : ['vibora', 'bandeja', 'smash'], depth < 4.5 ? t('SMASH CHANCE') : t('Overhead shot'));
}
const teamOf = (pid) => (pid < 2 ? 0 : 1);
const speak = (pid, good) => { const a = avatars[pid]; if (a) a.say(callout(a.ch, good)); };

// human not steering -> borrow the AI's positioning, scaled by the level's assist
function assisted(pl, inp) {
  const k = tut ? 0 : ASSIST[aiLevel] || 0;  // no help in training: the lessons test you
  if (!k || inp.move[0] || inp.move[1]) return inp;
  const m = aiInput(world, pl.id, aiLevel).move;
  return { ...inp, move: [m[0] * k, m[1] * k] };
}

const vCamRight = new THREE.Vector3();
const vCamFwd = new THREE.Vector3();
function getCamPlane() {
  if (!camera) return null;
  vCamRight.set(1, 0, 0).applyQuaternion(camera.quaternion);
  vCamFwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
  const rLen = Math.hypot(vCamRight.x, vCamRight.z) || 1;
  const fLen = Math.hypot(vCamFwd.x, vCamFwd.z) || 1;
  return {
    right: [vCamRight.x / rLen, vCamRight.z / rLen],
    forward: [vCamFwd.x / fLen, vCamFwd.z / fLen],
  };
}

function inputs() {
  const inp = {};
  const cp = getCamPlane(), ctl = localControl(control, humans.length);
  for (const pl of world.players) {
    if (!pl.active) continue;
    const h = humans.indexOf(pl.id);
    if (h === 0) inp[pl.id] = assisted(pl, readLocal(pl.team, ctl, cp));
    else if (h > 0) { const pad = readGamepad(ctl === 'kb' ? h - 1 : h, pl.team, cp); inp[pl.id] = pad ? assisted(pl, pad) : aiInput(world, pl.id, aiLevel); }
    else inp[pl.id] = aiInput(world, pl.id, aiLevel);
    if (eatReq.delete(pl.id) && h >= 0) inp[pl.id] = { ...inp[pl.id], eat: true };
  }
  return inp;
}

// eating: a tap or click on the offer box asks for the next input of that player (key E / LT go through input.js)
const eatReq = new Set(), FOOD_NAME = { bag_banana: N_('a banana'), bag_gel: N_('an energy gel') };
let emptyFoodWarned = false, changeMsgs = [];
const offers = new Map();  // pid -> { item, energy, timer }
export const requestEat = (pid) => eatReq.add(pid);
const localPid = () => net ? net.seat : humans[0];
const isLocal = (pid) => net ? pid === net.seat : humans.includes(pid);
const energyOf = (pid) => world ? (world.players[pid]?.energy ?? 1) : (net?.view()?.pl[pid]?.[7] ?? 1);
function renderOffers() {
  const box = $('eatOffers');
  if (!box) return;
  const two = humans.length > 1 && !net;
  box.innerHTML = [...offers].map(([pid, o]) => {
    const h = humans.indexOf(pid), pad = offerKeyLabel({ pid, humans, device, control, touch: isTouch() });
    return `<button type="button" class="eat-offer" data-pid="${+pid}">${two ? `P${h + 1} ` : ''}⚡ ${Math.round(o.energy * 100)}% — ${t('eat {food}?', { food: t(FOOD_NAME[o.item]) })} <kbd>${pad}</kbd></button>`;
  }).join('');
}
function hideOffer(pid) { const o = offers.get(pid); if (o) { clearTimeout(o.timer); offers.delete(pid); renderOffers(); } }
function clearOffers() { for (const o of offers.values()) clearTimeout(o.timer); offers.clear(); renderOffers(); }
function showOffer(e) {
  hideOffer(e.pid);
  offers.set(e.pid, { item: e.item, energy: e.energy, timer: net ? setTimeout(() => hideOffer(e.pid), 6000) : null });  // offline the world's offer closes it (game time)
  renderOffers();
}
$('eatOffers')?.addEventListener('pointerdown', (e) => { const b = e.target.closest('[data-pid]'); if (b) { e.preventDefault(); requestEat(+b.dataset.pid); } });

function handleEvents(events, score, winner) {
  const myTeam = humans.length ? teamOf(humans[0]) : 0;
  if (tally) tallyEvents(tally, events, localPid());
  for (const e of events) {
    if (e.type === 'hit') {
      replay.markHit();
      const wasAfterGlass = rallyFlags.afterGlass;
      rallyFlags.bounced = false;
      rallyFlags.afterGlass = false;
      rallyFlags.hits = (rallyFlags.hits || 0) + 1;
      rallyFlags.lastShot = e.shot;
      rallyFlags.lastQuality = e.quality;
      rallyFlags.lastWasGlassSave = !!(wasAfterGlass || e.shot === 'contra' || e.shot === 'bajada');
      if (e.shot === 'serve') setMusicDuck('rally');
      const power = e.speed ? (e.speed - 6) / 22 : e.shot === 'smash' ? 1 : 0.5;
      sfxHit(power);
      if (world) fx?.impact(world.ball.p, power, e.quality === 'perfect');
      sfxWhoosh(0.25 + 0.4 * power, 0, 0.18);  // racket swing through the air
      freeze = power > 0.7 ? 0.08 : 0.03;
      lastHitter = e.pid;
      const isHumanHit = humans.includes(e.pid) || (!humans.length && teamOf(e.pid) === 0);
      if (humans.includes(e.pid)) {  // your stroke ends the slow approach; overheads get the smash cam treatment
        const wasApproach = approach > 0;
        approach = 0; rig.pov(0);
        if (['smash', 'vibora', 'bandeja', 'bajada'].includes(e.shot)) {
          punchPid = e.pid; slow = 0.9; shake = 0.25;
          sfxSmashImpact(e.quality === 'perfect');
          const kmh = Math.round((e.speed || 22) * 3.6);
          setSmashBanner(
            'hit',
            e.quality === 'perfect' ? t('🔥 PERFECT TIMING 🔥') : t('💥 POWER OVERHEAD 💥'),
            e.shot === 'smash' ? t('SUPER SMASH!') : t('{shot}!', { shot: t(SHOT_NAME[e.shot] || 'OVERHEAD') }),
            t('<b>{speed} KM/H</b> UNSTOPPABLE SHOT', { speed: kmh })
          );
        } else if (wasApproach) {
          setSmashBanner('');
          setMusicDuck('rally');
        }
      }
      // Mid-rally motivational micro-callouts & style points (tasteful: only on special shots or perfect timing)
      if (isHumanHit && e.shot !== 'serve') {
        if (e.shot === 'contra') awardStyle(50, t('🧱 CONTRAPARED SAVE!'), 'wall', 1);
        else if (e.shot === 'bajada') awardStyle(45, t('💥 GLASS BAJADA!'), 'wall', 1);
        else if (wasAfterGlass && e.quality === 'perfect') awardStyle(40, t('🧱 OFF THE GLASS!'), 'wall', 1);
        else if (e.quality === 'perfect' && e.shot === 'chiquita') awardStyle(35, t('🎯 SILKY CHIQUITA!'), null, 1);
        else if (e.quality === 'perfect' && e.shot === 'volley') awardStyle(30, t('⚡ LASER VOLLEY!'), null, 1);
        else if (e.quality === 'perfect' && power > 0.55) awardStyle(25, t('✨ PERFECT TIMING!'), null, 1);
      }
      // Realistic crowd reactions + 3D stand wave during exciting shots
      if (e.shot === 'smash' || e.shot === 'vibora') {
        rallyFlags.smash = true; replay.mark(e.shot); shake = 0.25;
        sfxCrowdReact('ooh');
        venueGroup?.userData.exciteCrowd?.(0.65);
        if (e.shot === 'smash' && !humans.length) { punchPid = e.pid; slow = 0.9; sfxSmashImpact(false); }
        if (Math.random() < 0.45) speak(e.pid, true);
      } else if (e.shot === 'contra' || e.shot === 'bajada' || wasAfterGlass) {
        sfxCrowdReact('gasp');
        venueGroup?.userData.exciteCrowd?.(0.5);
      } else if (rallyFlags.hits >= 10 && rallyFlags.hits % 3 === 1) {
        sfxCrowdReact('gasp');
        venueGroup?.userData.exciteCrowd?.(0.55);
      } else if (rallyFlags.hits >= 6 && rallyFlags.hits % 4 === 2) {
        sfxCrowdReact('cheer');
        venueGroup?.userData.exciteCrowd?.(0.35);
      }
    } else if (e.type === 'contact') {
      const speed = world?.ball ? Math.hypot(...world.ball.v) : 8;
      const wall = e.kind === 'glass' || e.kind === 'mesh', direct = wall && !rallyFlags.bounced && rallyFlags.hits > 0;  // no bounce since the last stroke
      sfxContact(e.kind, speed, direct);
      if (wall && e.p) fx?.wallHit(e.p, e.kind, direct, speed / 20);
      if (direct) shake = Math.max(shake, 0.12);
      if (e.kind === 'floor') rallyFlags.bounced = true;
      else if (e.kind === 'glass' && rallyFlags.bounced) { rallyFlags.glass = true; rallyFlags.afterGlass = true; }
    }
    else if (e.type === 'consume') {
      if (bagLeft && e.pid === localPid()) bagLeft[e.item] = Math.max(0, (bagLeft[e.item] || 0) - 1);
      if (FOOD_NAME[e.item]) hideOffer(e.pid);
    }
    else if (e.type === 'offer') { if (isLocal(e.pid)) showOffer(e); }
    else if (e.type === 'nowater') { if (bagLeft && e.pid === localPid()) changeMsgs.push(t('💧 Out of water — buy more in the Shop after the match')); }
    else if (e.type === 'fault') { flash(t('SERVE FAULT'), 1); sfxCrowdReact('murmur'); }
    else if (e.type === 'let') flash(t('LET'), 1);
    else if (e.type === 'drink') {  // after the point call; then one tip, so they come every other game at most
      setTimeout(() => showHype(t('💧 CHANGEOVER — water break, energy back up'), 0, 2.4), 1300);
      const pid = localPid();
      if (bagLeft && !emptyFoodWarned && energyOf(pid) < 0.5 && !bagLeft.bag_banana && !bagLeft.bag_gel) { emptyFoodWarned = true; changeMsgs.push(t('🍌 Your bag is empty — buy food in the Shop')); }
      let at = 4000;  // bag messages queue after the changeover hype, the tip after them
      for (const m of changeMsgs.splice(0)) { setTimeout(() => showHype(m, 0, 2.6), at); at += 2800; }
      if (humans.length && loadSettings().tips) setTimeout(() => showHype('💡 ' + (device === 'pad' ? padText(nextTip('pad')) : nextTip('kb')), 0, 5), at);
    }
    else if (e.type === 'point') {
      pointsWon[e.team]++;
      approach = 0; slow = 0; setSmashBanner('');
      setMusicDuck('point');
      const rallyLen = e.rally || rallyFlags.hits || 1;
      if (rallyLen > styleStats.maxRally) styleStats.maxRally = rallyLen;
      const myWin = e.team === myTeam;
      if (myWin) styleStats.streak++; else styleStats.streak = 0;
      const cleanWinner = lastHitter != null && teamOf(lastHitter) === e.team && e.why === 'double bounce';
      const wasClutch = score?.board?.label && /GOLDEN|STAR|TIE/i.test(score.board.label);
      const isEpicPoint = rallyLen >= 8 || (cleanWinner && (rallyFlags.smash || rallyFlags.lastWasGlassSave)) || wasClutch;

      if (isEpicPoint) {
        sfxCrowdReact('roar');
        sfxCrowd(1.0);
        venueGroup?.userData.exciteCrowd?.(1.0);
      } else {
        sfxCrowd(Math.min(1, 0.35 + rallyLen / 10));
        venueGroup?.userData.exciteCrowd?.(Math.min(0.85, 0.35 + rallyLen / 14));
      }

      // Motivational point-end headline & style reward
      let kicker = '', bonus = 0;
      if (myWin && !tut) {
        if (wasClutch) {
          bonus = awardStyle(200, '', 'clutch', 2);
          kicker = t('👑 CLUTCH POINT! · +{bonus} PTS', { bonus });
        } else if (rallyLen >= 10) {
          bonus = awardStyle(160, '', 'iron', 2);
          kicker = t('🔥 MARATHON RALLY! ({shots} SHOTS) · +{bonus} PTS', { shots: rallyLen, bonus });
        } else if (cleanWinner && (rallyFlags.lastShot === 'smash' || rallyFlags.lastShot === 'vibora')) {
          styleStats.smashes++;
          bonus = awardStyle(120, '', styleStats.smashes >= 2 ? 'smash' : null, 2);
          kicker = t('💥 UNSTOPPABLE WINNER! · +{bonus} PTS', { bonus });
        } else if (cleanWinner && rallyFlags.lastWasGlassSave) {
          bonus = awardStyle(130, '', 'wall', 2);
          kicker = t('🧱 GLASS MASTERPIECE! · +{bonus} PTS', { bonus });
        } else if (cleanWinner) {
          bonus = awardStyle(80, '', null, 1);
          kicker = t('⚡ CLEAN WINNER! · +{bonus} PTS', { bonus });
        } else if (rallyLen >= 7) {
          bonus = awardStyle(90, '', null, 1);
          kicker = t('👏 GREAT RALLY! ({shots} SHOTS) · +{bonus} PTS', { shots: rallyLen, bonus });
        } else {
          awardStyle(40, '', null, 1);
        }
      } else {
        renderStyleHud();
        if (!myWin && rallyLen >= 10) kicker = t('🔥 EPIC {shots}-SHOT RALLY', { shots: rallyLen });
      }

      // last hitter reacts: celebrates a winner, groans at an error
      const hitter = lastHitter;
      if (lastHitter != null && Math.random() < 0.75) speak(lastHitter, teamOf(lastHitter) === e.team);
      lastHitter = null;
      const call = pointCall(e.why, e.team, hitter);
      const subject = (call.pid != null && avatars[call.pid]?.ch?.name)
        ? avatars[call.pid].ch.name
        : (call.team === 0 ? $('t0').textContent : $('t1').textContent);
      if (!tut) flash(`${subject}\n${t(call.text)}`, 2.1, kicker);
      // auto highlight (game.js decides: long rally, smash, a ball played back off the glass); online the server waits for it
      if (!tut && e.replay) setTimeout(() => startReplay(e.replay, e.team), REPLAY.delay * 1000);
      rallyFlags = {};
      if (!tut && winner != null) {
        keepAwake(false);
        const ub = $('unmuteBadge'); if (ub) ub.hidden = true;
        track(`match-end/${!humans.length ? 'watch' : winner === myTeam ? 'win' : 'loss'}`);
        if (onEnd && net) {  // online: no local world, the server's score decides
          const done = onEnd; onEnd = null;
          const sets = net.score?.board?.sets || [], aiMode = (net.lobby?.taken?.length || 0) > 1 ? 'online' : (net.lobby?.cfg?.ai || 'club'), ids = avatars.map((a, id) => (a ? id : -1)).filter(id => id >= 0);
          const lv = (id) => avatars[id].ch.level ?? null;  // career players share their level in the lobby look
          done({ won: winner === myTeam, gamesWon: sets.reduce((n, g) => n + g[myTeam], 0), pointsWon: pointsWon[myTeam], scoring: 'sets', ai: aiMode, style: styleStats.pts, score: net.score,
            games: [sets.reduce((n, g) => n + g[myTeam], 0), sets.reduce((n, g) => n + g[1 - myTeam], 0)],
            mates: ids.filter(id => teamOf(id) === myTeam && id !== net.seat).map(lv), opps: ids.filter(id => teamOf(id) !== myTeam).map(lv), bag: bagLeft, tally });
          onEnd = () => {};
        } else if (onEnd && world) {
          const done = onEnd; onEnd = null;
          done({ won: winner === 0, gamesWon: world.match.sets.reduce((n, g) => n + g[0], 0), pointsWon: pointsWon[0], points: [...pointsWon], style: styleStats.pts, games: world.match.sets.reduce((g, s) => [g[0] + s[0], g[1] + s[1]], [0, 0]), scoring: world.match.opts.pointsTo ? 'rally' : 'sets', ai: aiLevel, score: scoreText(world.match), bag: bagLeft, tally });
          onEnd = () => {};  // keeps toMenu pointed at #career without paying twice
        }
        const winningTeam = winner === 0 ? $('t0').textContent : $('t1').textContent;
        const medalsStr = styleStats.medals.length
          ? t('Medals: ') + styleStats.medals.map(k => `${MEDALS[k][0]} ${t(MEDALS[k][1])}`).join(' · ')
          : t('Best Rally: {shots} shots', { shots: styleStats.maxRally });
        flash(
          t('🏆 {winner} WINS!', { winner: winningTeam }),
          999,
          t('FINAL STYLE SCORE: {pts} PTS', { pts: styleStats.pts }),
          t('{medals} · Press Enter / Start for {target}', { medals: medalsStr, target: onEnd ? t('Career') : t('Main Menu') })
        );
      }
    }
  }
  events.length = 0;
  const s = score;
  if (!s) return;
  renderHud(s);
}

// energy and hydration bars live in the players' name tags (player.js makeLabel); here only offers and the TIRED warning
let tiredWarned = false;
function renderEnergy(view) {
  if (world) for (const pid of offers.keys()) if (!world.players[pid]?.offer) hideOffer(pid);
  const id = humans[0];
  if (id === undefined) return;
  const e = world ? (world.players[id]?.energy ?? 1) : (view.pl[id]?.[7] ?? 1);
  if (e < 0.25 && !tiredWarned) { tiredWarned = true; showHype(t('😮‍💨 TIRED — catch your breath between points'), 0, 2.2); }
  if (e > 0.4) tiredWarned = false;
}

// scoreboard mode, cycled with B / pad D-pad ↓ / touch 📊 and remembered: auto = hidden from the serve until the point ends
const HUD_MODES = ['auto', 'on', 'off'], HUD_MODE_KEY = 'padel.hudMode';  // auto hides the board most of the time, so the first press shows it
const HUD_NAME = { auto: N_('SCOREBOARD: AUTO (HIDDEN DURING POINTS)'), off: N_('SCOREBOARD: HIDDEN'), on: N_('SCOREBOARD: ALWAYS ON') };
let hudMode = 'auto';
try { const m = localStorage.getItem(HUD_MODE_KEY); if (HUD_MODES.includes(m)) hudMode = m; } catch { /* storage blocked: auto */ }
function nextHudMode() {
  hudMode = HUD_MODES[(HUD_MODES.indexOf(hudMode) + 1) % HUD_MODES.length];
  try { localStorage.setItem(HUD_MODE_KEY, hudMode); } catch { /* not kept */ }
  flash('📊 ' + t(HUD_NAME[hudMode]), 1.4);
}
const hudAway = (state) => $('hud').classList.toggle('away', hudMode === 'off' || (hudMode === 'auto' && (state === 'serve' || state === 'toss' || state === 'play')));

// scoreline at the top centre: ● name  15 – 30  name, and under it the set, games and earlier sets
let hudKey = '';
function renderHud(s) {
  $('setsHud').textContent = s.sets; $('pts').textContent = s.pts;  // plain text kept for flashes and tools
  const b = s.board;
  if (!b) return;
  const names = [$('t0').textContent, $('t1').textContent], key = JSON.stringify(b) + names;
  if (key === hudKey) return;
  hudKey = key;
  const n = b.sets.length, side = (i) => `<span class="nm${b.server === i ? ' srv' : ''}">${escapeText(names[i])}</span>`;
  $('hudGrid').innerHTML = side(0) + `<span class="pt">${escapeText(b.pts[0])}</span><span class="dash">–</span><span class="pt">${escapeText(b.pts[1])}</span>` + side(1);  // online: board values come from the server
  const sub = [];
  if (n) {
    const g = b.sets[n - 1];
    sub.push(t('SET {n}', { n: b.setNo }), t('Games {a}–{b}', { a: g[0], b: g[1] }));
    if (n > 1) sub.push(b.sets.slice(0, -1).map(st => `${st[0]}–${st[1]}`).join(' '));
  }
  if (b.label) sub.push(t(b.label));
  $('hudLabel').textContent = sub.join(' · ');  // rally scoring has no sets
}

// Pause menu: Esc (when no replay is running) or pad Start. Freezes the match; online games keep running.
let paused = false, pauseSel = 0;
let lastPadNavY = 0, padRepeatTimer = 0;
let lastPadNavA = false, lastPadNavB = false, lastPadNavStart = false;

function pauseItems() {
  const items = [[t('Keep playing'), () => setPaused(false)]];
  if (tut) items.push([t('Skip lesson'), () => { setPaused(false); tut.skip(); }]);
  else if (!net) items.push([t('Restart match'), () => { setPaused(false); if (replay.playing) endReplay(); lastCfg?.onEnd ? startMatch(lastCfg.bag && bagLeft ? { ...lastCfg, bag: { ...lastCfg.bag, 0: { ...bagLeft } } } : lastCfg) : $('start').click(); }]);  // career matches restart as career matches, with what is left in the bag
  items.push([isFullscreen() ? t('Exit Fullscreen') : t('Fullscreen'), async () => { await toggleFullscreen(); drawPause(); }]);
  items.push([t('Leave'), toMenu]);
  return items;
}
document.addEventListener('fullscreenchange', () => { if (paused) drawPause(); });

function updatePauseSel() {
  const box = $('pzItems');
  box.querySelectorAll('.pz-item').forEach((b, i) => {
    b.classList.toggle('sel', i === pauseSel);
  });
}

function drawPause() {
  const titleEl = document.querySelector('#pause .pz-title');
  if (titleEl) titleEl.textContent = t('Leave the match?');
  const lossEl = $('pzLoss');
  if (lossEl) {
    lossEl.hidden = !onEnd;
    lossEl.textContent = onEnd ? t('Leaving counts as a loss.') : '';
  }
  const box = $('pzItems');
  const items = pauseItems();
  box.innerHTML = items.map(([itemText], i) => `<button type="button" class="pz-item${i === pauseSel ? ' sel' : ''}" data-i="${i}" tabindex="-1">${itemText}</button>`).join('');
  box.querySelectorAll('.pz-item').forEach(b => {
    b.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const idx = +b.dataset.i;
      const act = pauseItems()[idx]?.[1];
      if (act) act();
    };
    b.onmousemove = () => {
      pauseSel = +b.dataset.i;
      updatePauseSel();
    };
  });
  $('pzNote').textContent = net ? t('Online match continues in the background.') : '';
  const hintEl = document.querySelector('#pause .pz-hint');
  if (hintEl) {
    hintEl.textContent = padText(t('↑ ↓ / Left Stick select · Enter / A confirm · Esc / Start resume'));
  }
}

$('pause').onclick = (e) => {
  if (e.target === $('pause')) setPaused(false);
};

function setPaused(on) {
  if (on && leftCardOpen) hideLeftCard();
  paused = on;
  pauseSel = 0;
  $('pause').hidden = !on;
  if (on) {
    drawPause();
    // Arm edge guards so the button pressed to trigger pause doesn't immediately fire an action
    const pads = (navigator.getGamepads ? Array.from(navigator.getGamepads()) : []).filter(Boolean);
    lastPadNavA = pads.some(p => p.buttons[0]?.pressed);
    lastPadNavB = pads.some(p => p.buttons[1]?.pressed);
    lastPadNavStart = true;
    lastPadNavY = 0;
    padRepeatTimer = 0;
  }
  clearPressed();
  if (!on) last = performance.now();
}

function pauseInput() {
  const items = pauseItems(), n = items.length;
  const pads = (navigator.getGamepads ? Array.from(navigator.getGamepads()) : []).filter(Boolean);

  let padUp = false, padDown = false, padPick = false, padBack = false;
  let currentY = 0;
  let currentA = false;
  let currentB = false;
  let currentStart = false;

  const now = performance.now();

  for (const pad of pads) {
    const [, dy] = padDir(pad);
    if (dy === -1) currentY = -1;
    else if (dy === 1) currentY = 1;

    if (pad.buttons[0]?.pressed) currentA = true;
    if (pad.buttons[1]?.pressed) currentB = true;
    if (pad.buttons[9]?.pressed) currentStart = true;
  }

  // Vertical navigation with auto-repeat for left stick / d-pad
  if (currentY !== 0) {
    if (currentY !== lastPadNavY) {
      if (currentY === -1) padUp = true;
      if (currentY === 1) padDown = true;
      padRepeatTimer = now + 280;
    } else if (now > padRepeatTimer) {
      if (currentY === -1) padUp = true;
      if (currentY === 1) padDown = true;
      padRepeatTimer = now + 150;
    }
  } else {
    padRepeatTimer = 0;
  }
  lastPadNavY = currentY;

  // Controller buttons
  if (currentA && !lastPadNavA) padPick = true;
  if (currentB && !lastPadNavB) padBack = true;
  if (currentStart && !lastPadNavStart) {
    padBack = true;
  }
  lastPadNavA = currentA;
  lastPadNavB = currentB;
  lastPadNavStart = currentStart;

  const up = consumePressed('ArrowUp') | consumePressed('KeyW') | padUp;
  const down = consumePressed('ArrowDown') | consumePressed('KeyS') | padDown;
  const pick = consumePressed('Enter') | consumePressed('Space') | padPick;
  const back = consumePressed('Escape') | consumePressed('Pause') | padBack;

  if (up || down) {
    pauseSel = (pauseSel + (down ? 1 : n - 1)) % n;
    updatePauseSel();
  }
  if (pick) {
    const act = items[pauseSel]?.[1];
    if (act) act();
  } else if (back) {
    setPaused(false);
  }
}

// Floating dialog card over a running match: opponent left / room ended / nobody came. Match keeps running behind.
let leftCardOpen = false, leftCardSel = 0, leftCardName = '', leftCardMode = 'opponent-left';
let lastPadNavLeftCard = 0;

function leftCardItems() {
  if (leftCardMode === 'ended') {
    return [
      [t('PLAY NOW'), () => {
        hideLeftCard();
        const pick = getQuickPick();
        playNow({ players: pick?.players || 2, mode: pick?.mode || 'face', name: getOnlineName() });
      }],
      [t('Keep warming up'), () => hideLeftCard()],
    ];
  }
  if (leftCardMode === 'nobody') {
    return [
      [t('Reopen'), () => {
        hideLeftCard();
        reopen();
      }],
      [t('Keep warming up'), () => hideLeftCard()],
    ];
  }
  return [
    [t('Continue vs AI'), () => hideLeftCard()],
    [t('Back to lobby'), toMenu],
  ];
}

function updateLeftCardSel() {
  const box = $('lcItems');
  if (!box) return;
  box.querySelectorAll('.pz-item').forEach((b, i) => {
    b.classList.toggle('sel', i === leftCardSel);
  });
}

function drawLeftCard() {
  const titleEl = $('lcTitle');
  if (titleEl) {
    if (leftCardMode === 'ended') titleEl.textContent = t('This game has ended.');
    else if (leftCardMode === 'nobody') titleEl.textContent = t('Nobody came.');
    else titleEl.textContent = t('{name} left the match.', { name: leftCardName });
  }
  const box = $('lcItems');
  if (!box) return;
  const items = leftCardItems();
  box.innerHTML = items.map(([itemText], i) => `<button type="button" class="pz-item${i === leftCardSel ? ' sel' : ''}" data-i="${i}" tabindex="-1">${itemText}</button>`).join('');
  box.querySelectorAll('.pz-item').forEach(b => {
    b.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const idx = +b.dataset.i;
      const act = leftCardItems()[idx]?.[1];
      if (act) act();
    };
    b.onmousemove = () => {
      leftCardSel = +b.dataset.i;
      updateLeftCardSel();
    };
  });
}

function openLeftCard() {
  leftCardSel = 0;
  leftCardOpen = true;
  const card = $('leftCard');
  if (card) {
    drawLeftCard();
    card.hidden = false;
  }
  const pads = (navigator.getGamepads ? Array.from(navigator.getGamepads()) : []).filter(Boolean);
  lastPadNavA = pads.some(p => p.buttons[0]?.pressed);
  lastPadNavB = pads.some(p => p.buttons[1]?.pressed);
  lastPadNavStart = true;
  lastPadNavY = 0;
  lastPadNavLeftCard = 0;
  padRepeatTimer = 0;
  clearPressed();
}

function showLeftCard(name) {
  leftCardMode = 'opponent-left';
  leftCardName = name || '?';
  openLeftCard();
}

function showRoomEndCard(type) {
  leftCardMode = type;
  openLeftCard();
}

function hideLeftCard() {
  leftCardOpen = false;
  const card = $('leftCard');
  if (card) card.hidden = true;
  clearPressed();
}

if ($('leftCard')) {
  $('leftCard').onclick = (e) => {
    if (e.target === $('leftCard')) hideLeftCard();
  };
}

function leftCardInput() {
  const items = leftCardItems(), n = items.length;
  const pads = (navigator.getGamepads ? Array.from(navigator.getGamepads()) : []).filter(Boolean);

  let padPrev = false, padNext = false, padPick = false, padBack = false;
  let currentNav = 0;
  let currentA = false;
  let currentB = false;
  let currentStart = false;

  const now = performance.now();

  for (const pad of pads) {
    const [dx, dy] = padDir(pad);
    if (dy === -1 || dx === -1) currentNav = -1;
    else if (dy === 1 || dx === 1) currentNav = 1;

    if (pad.buttons[0]?.pressed) currentA = true;
    if (pad.buttons[1]?.pressed) currentB = true;
    if (pad.buttons[9]?.pressed) currentStart = true;
  }

  if (currentNav !== 0) {
    if (currentNav !== lastPadNavLeftCard) {
      if (currentNav === -1) padPrev = true;
      if (currentNav === 1) padNext = true;
      padRepeatTimer = now + 280;
    } else if (now > padRepeatTimer) {
      if (currentNav === -1) padPrev = true;
      if (currentNav === 1) padNext = true;
      padRepeatTimer = now + 150;
    }
  } else {
    padRepeatTimer = 0;
  }
  lastPadNavLeftCard = currentNav;

  if (currentA && !lastPadNavA) padPick = true;
  if (currentB && !lastPadNavB) padBack = true;
  if (currentStart && !lastPadNavStart) padBack = true;
  lastPadNavA = currentA;
  lastPadNavB = currentB;
  lastPadNavStart = currentStart;

  const prev = consumePressed('ArrowUp') | consumePressed('ArrowLeft') | consumePressed('KeyW') | consumePressed('KeyA') | padPrev;
  const next = consumePressed('ArrowDown') | consumePressed('ArrowRight') | consumePressed('KeyS') | consumePressed('KeyD') | padNext;
  const pick = consumePressed('Enter') | consumePressed('Space') | padPick;
  const back = consumePressed('Escape') | consumePressed('Pause') | padBack;

  if (prev || next) {
    leftCardSel = (leftCardSel + (next ? 1 : n - 1)) % n;
    updateLeftCardSel();
  }
  if (pick) {
    const act = items[leftCardSel]?.[1];
    if (act) act();
  } else if (back) {
    hideLeftCard();
  }
}


// auto: the point's replay window from game.js + the team that won it (only they may skip it); none = R, the last shots, yours to end
let replayCamBefore = null, replayWho = null;
function startReplay(auto, team = null) {
  if (replay.playing) return;
  replayCamBefore = rig.name;
  replayWho = auto ? team : null;
  rig.set(auto ? (Math.random() < 0.5 ? 'side' : 'ball') : rig.name);
  if (auto) replay.play(auto); else replay.playLastShots(REPLAY.shots, { speed: 0.6 });
  $('replayTag').hidden = false;
}
function endReplay() { replay.stop(); $('replayTag').hidden = true; if (replayCamBefore) rig.set(replayCamBefore); replayCamBefore = null; replayWho = null; clearPressed(); }
// a key ('kb') or a pad (its index) asks to skip: a highlight ends early only for a human of the team that won the point
function trySkip(dev) {
  if (replayWho != null) {
    const ctl = localControl(control, humans.length);
    const pid = net ? net.seat : humans[dev === 'kb' ? 0 : ctl === 'kb' ? dev + 1 : dev];
    if (pid == null || teamOf(pid) !== replayWho) return;  // the others watch it to the end
    net?.send({ move: [0, 0], swing: null, aim: 0, skip: true });  // the server then starts the next point sooner
  }
  endReplay();
}
// any key or pad button asks to skip a replay (H = key help and M = mute keep their own job)
let skipBy = null, padWas = [];
addEventListener('keydown', (e) => { if (replay.playing && !e.repeat && !['KeyH', 'KeyM', 'ShiftLeft', 'ShiftRight'].includes(e.code)) skipBy = 'kb'; });
// index of a pad with a newly pressed button, else -1
function padButtonDown() {
  const pads = [...(navigator.getGamepads?.() || [])];
  let edge = -1;
  pads.forEach((gp, i) => { const d = !!gp?.buttons.some(b => b.pressed); if (d && !padWas[i] && edge < 0) edge = i; padWas[i] = d; });
  // hints follow P1's own controller: when P1 is on the keyboard, P2's pad must not switch them to pad buttons
  const mine = localControl(control, humans.length) === 'kb' ? [] : pads.filter(Boolean).slice(0, 1);
  if (mine.some(gp => gp.buttons.some(b => b.pressed) || gp.axes.some(a => Math.abs(a) > 0.5))) {
    const padActive = isTouch() && !document.body.classList.contains('pad');
    if (device !== 'pad' || padActive) {
      device = 'pad';
      if (isTouch()) {
        document.body.classList.add('pad');
        const t = $('touchUi');
        if (t) t.hidden = true;
      }
      if (offers.size) renderOffers();
    }
  }
  return edge;
}

function loop(now) {
  if (loadingScene) {
    last = now;
    renderer.render(scene, camera);
    requestAnimationFrame(loop);
    return;
  }
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (paused) {
    pauseInput();
    // offline the world freezes; an online match can't be stopped, so it keeps running behind the menu
    if (paused && !net) { renderer.render(scene, camera); requestAnimationFrame(loop); return; }
    if (!paused) { requestAnimationFrame(loop); return; }
  } else if (leftCardOpen) {
    leftCardInput();
  }
  const over = world?.match.winner != null || net?.winner != null;
  if (over && leftCardOpen) hideLeftCard();
  if (consumePressed('Pause') | (!replay.playing && consumePressed('Escape'))) {
    if (over && !tut) { toMenu(); return; }  // Start / Esc on the final score: back to the menu
    setPaused(true); requestAnimationFrame(loop); return;
  }
  // skip first, so the press that starts a replay (R / R3) can't also end it
  const padPress = padButtonDown();
  if (padPress >= 0 || skipBy != null) { if (replay.playing) trySkip(skipBy ?? padPress); skipBy = null; }
  if (replay.playing && net && ['serve', 'toss', 'play'].includes(net.snaps.at(-1)?.s)) endReplay();  // online: the server has moved on to the next point
  if (consumePressed('KeyC')) rig.next();
  const st = world ? world.state : net?.snaps.at(-1)?.s;
  if (consumePressed('KeyR') && (tut || st === 'dead' || st === 'over')) startReplay();  // between points only: a replay freezes the match
  if (consumePressed('KeyM')) flash(toggleMute() ? t('🔇 SOUND OFF') : t('🔊 SOUND ON'), 1);
  if (consumePressed('KeyB')) nextHudMode();
  if (!tut && consumePressed('Enter') && (world?.match.winner != null || net?.winner != null)) { toMenu(); return; }
  let view;
  if (replay.playing) {
    view = replay.update(dt);
    if (!view) { endReplay(); view = snapshot(world); }
  } else if (net) {
    const pl = net.seat < 2 ? 0 : 1;
    const inp = leftCardOpen ? { move: [0, 0], swing: null, aim: 0 } : readLocal(pl, control, getCamPlane());
    if (!leftCardOpen && eatReq.delete(net.seat)) inp.eat = true;
    net.send(inp);
    view = net.view();
    if (!view) { requestAnimationFrame(loop); return; }
    replay.record(view);
    handleEvents(net.events, net.score, net.winner);
    const row = tally && view.pl[net.seat];
    if (row) tallyFrame(tally, { p: [row[0], row[1]], energy: row[7] ?? 1, hyd: row[8] ?? 1 }, dt);
  } else {
    if (freeze > 0) freeze -= dt; else acc += dt * pace() * (slow > 0 ? 0.35 : approach > 0 ? 0.45 : 1);
    if (slow > 0) slow -= dt;
    while (acc >= STEP) { stepWorld(world, inputs(), STEP); tut?.onStep(); if (tally) { const me = world.players[humans[0]]; tallyFrame(tally, { p: me.p, energy: me.energy, hyd: me.hyd }, STEP); } replay.record(snapshot(world)); handleEvents(world.events, scoreText(world.match), world.match.winner); acc -= STEP; }
    view = snapshot(world);
  }
  updateSmashBanner();
  // landing marker: where the ball will bounce next (offline only; online uses ball shadow)
  const srvAim = world && (world.state === 'serve' || world.state === 'toss') ? serverId(world.match) : -1;
  if (!net && !replay.playing && humans.includes(srvAim)) {  // a human serving: show where the serve is aimed (hold left/right)
    marker.visible = true; marker.position.set(serveX(world.match, world.serveAim), 0.01, (srvAim < 2 ? -1 : 1) * 5.6);
  } else if (world && !net && world.ball.live && !replay.playing) {
    const c = predict(world.ball, 2).contacts.find(c => c.kind === 'floor');
    marker.visible = !!c; if (c) marker.position.set(c.p[0], 0.01, c.p[2]);
  } else if (marker) marker.visible = false;
  renderEnergy(view);
  view.pl.forEach((s, id) => {
    avatars[id]?.update(dt, s, view.b, id === humans[0] && approach > 0);
    if (avatars[id]) fx.trail(id, avatars[id], !!s[4]);
  });
  fx.update(dt);
  tut?.onFrame(dt);
  // serve: the ball sits in the server's hand, then eases onto the simulated drop
  const srv = view.pl.findIndex(s => s[3] === 'serveReady');
  hudAway(view.s);
  if (view.s === 'serve' && avatars[srv]) avatars[srv].ballHand(ballHold).sub(tmpV.set(...view.b));
  else if (view.s === 'toss') ballHold.multiplyScalar(Math.exp(-dt / 0.08));
  else ballHold.set(0, 0, 0);
  ballView.set([view.b[0] + ballHold.x, view.b[1] + ballHold.y, view.b[2] + ballHold.z],
    isTouch() ? ballScale(camera.position.distanceTo(tmpV.set(...view.b)), camera.fov, innerHeight) : 1);
  const focus = humans[0] ?? 0;
  coach(dt);
  if (punchPid != null) { const h = view.pl[punchPid]; if (h) rig.punch([h[0], h[1]], punchPid < 2 ? 0 : 1, 1.0); punchPid = null; }
  // ball flying past "you": fire a whoosh at the closest approach, louder when faster and nearer, panned to its side
  const sp = prevB.distanceTo(tmpV.set(...view.b)) / dt; prevB.copy(tmpV);
  const fp = view.pl[focus];
  if (fp && !replay.playing && sp < 60) {
    const d = Math.hypot(tmpV.x - fp[0], tmpV.y - 1.3, tmpV.z - fp[1]);
    if (d < lastD) nearD = d;
    else if (nearD < 3.5) { if (sp > 8) sfxWhoosh(Math.min(1, sp / 25) * (1 - nearD / 3.5), tmpV.project(camera).x); nearD = Infinity; }
    lastD = d;
  }
  venueGroup?.userData.updateCrowd?.(dt);
  venueGroup?.userData.fadeEnds?.(camera.position.z);
  rig.update(dt, { ball: view.b, players: view.pl.map(s => ({ p: [s[0], s[1]], f: s[2] })), focus, team: focus < 2 ? 0 : 1 });
  if (camShown !== rig.name + device) {  // also follows the replay's camera and the input device
    camShown = rig.name + device;
    $('cam').innerHTML = `🎥 ${t(CAM_NAME[rig.name] || rig.name)} <kbd>${device === 'pad' ? padText('View') : 'C'}</kbd>`;
  }
  if (msgTimer > 0 && (msgTimer -= dt) <= 0) $('msg').textContent = '';
  if (hypeTimer > 0 && (hypeTimer -= dt) <= 0 && $('hypeToast')) $('hypeToast').hidden = true;
  shakeOff.set(0, 0, 0);
  if (shake > 0) { shake -= dt; shakeOff.set(Math.random() - 0.5, Math.random() - 0.5, 0).multiplyScalar(shake * 0.5); }
  camera.position.add(shakeOff);
  renderer.render(scene, camera);
  debugFrame(now, renderer, net);  // read right after the render: info resets on the next one
  camera.position.sub(shakeOff);
  requestAnimationFrame(loop);
}
