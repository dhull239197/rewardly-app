'use strict';
/* Rewardly — bundled web app (Capacitor). Backend: owner's Firebase project rewardly-e42cd.
   Economy constants mirror the live Rewardly app exactly — do not change numbers here. */
const ECO = {
  COINS_PER_RUPEE: 10, SIGNUP_BONUS: 50, REFERRAL_BONUS: 100, DAILY_BONUS: 25,
  AD_REWARD: 10, MAX_ADS_PER_DAY: 10, AD_SECONDS: 15,
  MAX_SPINS_PER_DAY: 5, SPIN_PRIZES: [5, 10, 15, 20, 25, 50, 75, 100],
  MIN_WITHDRAWAL_COINS: 1000, SESSION_MIN_SECONDS: 15, MAX_COUNTED_SESSIONS: 10
};
const MISSIONS = [
  { key: 'runs',   label: 'Play 3 runs today',              target: 3,    reward: 15, prog: d => d.runs },
  { key: 'metres', label: 'Run 2,000 metres in total today', target: 2000, reward: 25, prog: d => d.metres },
  { key: 'games',  label: 'Play 3 games today',             target: 3,    reward: 15, prog: d => d.gamesPlayed }
];
const firebaseConfig = {
  apiKey: 'AIzaSyCaLXZlQkOQDgZV7FKYgyHrgRBi9Ur24YA',
  authDomain: 'rewardly-e42cd.firebaseapp.com',
  projectId: 'rewardly-e42cd',
  storageBucket: 'rewardly-e42cd.firebasestorage.app',
  messagingSenderId: '402676185768',
  appId: '1:402676185768:web:b4755049d6ca6e5e8b609d'
};
firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();
const db = firebase.firestore();
auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL).catch(() => {});

let ME = null;            // user doc data
let MEUID = null;
let unsubUser = null, unsubTx = null;
let authMode = 'signup';

const $ = id => document.getElementById(id);
const todayKey = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const rupees = coins => Math.floor(coins / ECO.COINS_PER_RUPEE);
function toast(msg, bad) { const t = $('toast'); t.textContent = msg; t.className = 'toast show' + (bad ? ' bad' : ''); setTimeout(() => t.classList.remove('show'), 2600); }
function freshDaily() {
  return { date: todayKey(), runs: 0, metres: 0, gamesPlayed: 0, countedSessions: 0,
    bonusClaimed: false, adsWatched: 0, spinsUsed: 0, missionsClaimed: { runs: false, metres: false, games: false } };
}
function genRefCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let s = 'RK';
  for (let i = 0; i < 6; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}
function ensureDaily(data) { if (!data.daily || data.daily.date !== todayKey()) data.daily = freshDaily(); return data; }

/* ---------------- Auth ---------------- */
function authTab(mode) {
  authMode = mode;
  $('tab-login').classList.toggle('active', mode === 'login');
  $('tab-signup').classList.toggle('active', mode === 'signup');
  $('f-username').classList.toggle('hidden', mode === 'login');
  $('f-referral').classList.toggle('hidden', mode === 'login');
  $('auth-submit').textContent = mode === 'login' ? 'Log In' : 'Create account \u2014 50 coins free';
  $('auth-note').textContent = mode === 'login' ? 'Welcome back!' : 'You get 50 Kamai Coins free the moment you sign up.';
  $('auth-err').textContent = '';
}
async function submitAuth() {
  const email = $('in-email').value.trim(), pass = $('in-password').value;
  const err = $('auth-err'); err.textContent = '';
  if (!email || !pass) { err.textContent = 'Enter your email and password.'; return; }
  $('auth-submit').disabled = true;
  try {
    if (authMode === 'login') {
      await auth.signInWithEmailAndPassword(email, pass);
    } else {
      const username = $('in-username').value.trim();
      if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) throw new Error('Username must be 3\u201320 letters, numbers or underscores.');
      if (pass.length < 6) throw new Error('Password must be at least 6 characters.');
      const ref = $('in-referral').value.trim().toUpperCase();
      const cred = await auth.createUserWithEmailAndPassword(email, pass);
      const uid = cred.user.uid;
      const startCoins = ECO.SIGNUP_BONUS + (ref ? ECO.REFERRAL_BONUS : 0);
      const doc = {
        username, email, kamaiCoins: startCoins, referralCode: genRefCode(),
        referredByCode: ref || null, createdAt: new Date().toISOString(),
        stats: { runnerBest: 0, gamesPlayedTotal: 0, bestScores: { runner: 0, candy: 0, puzzle: 0, bubble: 0, g2048: 0 } },
        daily: freshDaily(), withdrawals: []
      };
      const batch = db.batch();
      batch.set(db.doc('users/' + uid), doc);
      const tx1 = db.collection('users/' + uid + '/transactions').doc();
      batch.set(tx1, { type: 'earn', amount: ECO.SIGNUP_BONUS, reason: 'Welcome bonus', balanceAfter: ECO.SIGNUP_BONUS, createdAt: new Date().toISOString() });
      if (ref) {
        const tx2 = db.collection('users/' + uid + '/transactions').doc();
        batch.set(tx2, { type: 'earn', amount: ECO.REFERRAL_BONUS, reason: 'Referral join bonus', balanceAfter: startCoins, createdAt: new Date().toISOString() });
      }
      await batch.commit();
    }
  } catch (e) {
    err.textContent = (e && e.message) ? e.message.replace('Firebase: ', '') : 'Something went wrong. Check your connection.';
  }
  $('auth-submit').disabled = false;
}
function logout() { auth.signOut(); }

auth.onAuthStateChanged(async user => {
  if (unsubUser) { unsubUser(); unsubUser = null; }
  if (unsubTx) { unsubTx(); unsubTx = null; }
  if (!user) {
    ME = null; MEUID = null;
    $('app').classList.add('hidden'); $('auth').classList.remove('hidden'); hideSplash();
    return;
  }
  MEUID = user.uid;
  const ref = db.doc('users/' + user.uid);
  const snap = await ref.get();
  if (!snap.exists) { // account exists in Auth but profile doc missing (e.g. interrupted signup)
    await ref.set({ username: 'player', email: user.email, kamaiCoins: 0, referralCode: genRefCode(),
      referredByCode: null, createdAt: new Date().toISOString(),
      stats: { runnerBest: 0, gamesPlayedTotal: 0, bestScores: { runner: 0, candy: 0, puzzle: 0, bubble: 0, g2048: 0 } },
      daily: freshDaily(), withdrawals: [] });
  }
  unsubUser = ref.onSnapshot(s => { if (s.exists) { ME = ensureDaily(s.data()); renderAll(); } });
  unsubTx = db.collection('users/' + user.uid + '/transactions').orderBy('createdAt', 'desc').limit(25)
    .onSnapshot(s => renderLedger(s.docs.map(d => d.data())));
  $('auth').classList.add('hidden'); $('app').classList.remove('hidden');
  hideSplash(); goTab('home');
});
function hideSplash() { const s = $('splash'); if (s) { s.style.opacity = '0'; setTimeout(() => s.remove(), 450); } }
setTimeout(hideSplash, 6000); // safety

/* ---------------- Navigation ---------------- */
let currentTab = 'home', screenStack = [];
function showOnly(id) {
  document.querySelectorAll('#app > section').forEach(s => s.classList.add('hidden'));
  $(id).classList.remove('hidden');
  window.scrollTo(0, 0);
}
function goTab(tab) {
  currentTab = tab; screenStack = [];
  document.querySelectorAll('nav.tabbar button').forEach(b => b.classList.remove('active'));
  $('nav-' + tab).classList.add('active');
  showOnly('scr-' + tab);
  if (tab === 'home') renderHome(); if (tab === 'earn') renderEarn();
  if (tab === 'wallet') renderWallet(); if (tab === 'invite') renderInvite(); if (tab === 'profile') renderProfile();
}
function openScreen(name) { screenStack.push(name); showOnly('scr-' + name); if (name === 'missions') renderMissions(); if (name === 'spin') drawWheel(); if (name === 'ads') renderAds(); if (name === 'withdraw') wdPreview(); }
function closeScreen() { screenStack.pop(); goTab(currentTab); }

/* ---------------- Rendering ---------------- */
function greetWord() { const h = new Date().getHours(); return h < 12 ? 'Good Morning!' : h < 17 ? 'Good Afternoon!' : 'Good Evening!'; }
function renderAll() { if (!ME) return; renderHome(); renderEarn(); renderWallet(); renderInvite(); renderProfile(); if (!$('scr-missions').classList.contains('hidden')) renderMissions(); }
function renderHome() {
  if (!ME) return; const d = ME.daily, c = ME.kamaiCoins;
  $('avatar-initial').textContent = (ME.username || 'R')[0].toUpperCase();
  $('greet-hi').textContent = greetWord();
  $('greet-name').textContent = 'Welcome back, ' + ME.username + '!';
  $('home-coins').textContent = c.toLocaleString();
  $('home-rupees').textContent = rupees(c);
  const pct = Math.min(100, Math.floor(c / ECO.MIN_WITHDRAWAL_COINS * 100));
  $('home-progress').style.width = pct + '%';
  $('home-progress-text').textContent = c >= ECO.MIN_WITHDRAWAL_COINS ? 'Ready to withdraw \u2014 tap to open your wallet' : '1,000 coins needed to withdraw \u00b7 tap for wallet';
  $('tile-spins').textContent = (ECO.MAX_SPINS_PER_DAY - d.spinsUsed) + ' spins left';
  $('tile-ads').textContent = (ECO.MAX_ADS_PER_DAY - d.adsWatched) + ' ads left';
  $('tile-bonus').textContent = d.bonusClaimed ? 'Claimed today' : '+25 coins';
  const ready = MISSIONS.filter(m => m.prog(d) >= m.target && !d.missionsClaimed[m.key]).length;
  $('tile-missions').textContent = ready ? ready + ' ready to claim!' : "Today's missions";
  $('home-missions').innerHTML = MISSIONS.map(m => missionRow(m, d)).join('');
}
function missionRow(m, d) {
  const p = Math.min(m.prog(d), m.target), done = p >= m.target, claimed = d.missionsClaimed[m.key];
  const right = claimed ? '<span class="badge ok">Claimed</span>'
    : done ? '<button class="badge" style="border:none" onclick="claimMission(\'' + m.key + '\')">Claim +' + m.reward + '</button>'
    : '<span class="badge dim">' + p.toLocaleString() + ' / ' + m.target.toLocaleString() + '</span>';
  return '<div class="listrow" style="cursor:default"><span class="ic">&#127942;</span><span class="tx"><span class="t">' + m.label +
    '</span><span class="s">Reward: +' + m.reward + ' Kamai Coins</span><span class="missionbar"><div style="width:' + Math.floor(p / m.target * 100) + '%"></div></span></span>' + right + '</div>';
}
function renderMissions() { if (!ME) return; $('missions-list').innerHTML = MISSIONS.map(m => missionRow(m, ME.daily)).join(''); }
function renderEarn() {
  if (!ME) return; const d = ME.daily;
  $('earn-spins').textContent = ECO.MAX_SPINS_PER_DAY - d.spinsUsed;
  $('earn-spins2').textContent = ECO.MAX_SPINS_PER_DAY - d.spinsUsed;
  $('earn-ads').textContent = ECO.MAX_ADS_PER_DAY - d.adsWatched;
  $('earn-ads2').textContent = ECO.MAX_ADS_PER_DAY - d.adsWatched;
  $('earn-bonus').textContent = d.bonusClaimed ? 'Claimed today \u2014 come back tomorrow' : '25 free Kamai Coins, every day';
}
function renderWallet() {
  if (!ME) return; const c = ME.kamaiCoins;
  $('wallet-rupees').textContent = rupees(c);
  $('wallet-coins').textContent = c.toLocaleString();
  const reqs = (ME.withdrawals || []).slice().reverse();
  $('wallet-requests').innerHTML = reqs.length ? '<div class="sectiontitle">My Withdrawal Requests</div>' + reqs.map(w =>
    '<div class="listrow" style="cursor:default"><span class="ic">&#128179;</span><span class="tx"><span class="t">&#8377;' + w.rupees +
    ' \u00b7 ' + w.method + '</span><span class="s">' + w.destination + ' \u00b7 ' + new Date(w.createdAt).toLocaleDateString() +
    ' \u00b7 ' + w.coins + ' coins</span></span><span class="badge dim">' + w.status + '</span></div>').join('') : '';
}
function renderLedger(txs) {
  const body = $('ledger-body'); if (!body) return;
  $('ledger-empty').style.display = txs.length ? 'none' : 'block';
  body.innerHTML = txs.map(t => '<tr><td>' + t.reason + '<br><span style="color:var(--muted);font-size:11px">' +
    new Date(t.createdAt).toLocaleString() + '</span></td><td class="amt ' + (t.amount >= 0 ? 'pos' : 'neg') + '">' +
    (t.amount >= 0 ? '+' : '') + t.amount + '</td></tr>').join('');
}
function renderInvite() {
  if (!ME) return;
  $('my-refcode').textContent = ME.referralCode || 'RK------';
}
function renderProfile() {
  if (!ME) return;
  $('profile-avatar').textContent = (ME.username || 'R')[0].toUpperCase();
  $('profile-username').textContent = ME.username;
  $('profile-email').textContent = ME.email || '';
  $('profile-since').textContent = ME.createdAt ? 'Member since ' + new Date(ME.createdAt).toLocaleDateString() : '';
}
function copyRefCode() {
  const code = ME.referralCode;
  if (navigator.clipboard) navigator.clipboard.writeText(code).then(() => toast('Code copied: ' + code));
  else toast('Your code: ' + code);
}
function shareRefCode() {
  const text = 'Join Rewardly \u2014 watch ads, spin the wheel, play games and earn Kamai Coins every day! Use my referral code: ' +
    ME.referralCode + ' \u2014 you get a 100-coin bonus when you sign up!';
  if (navigator.share) navigator.share({ title: 'Rewardly', text }).catch(() => {});
  else if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => toast('Invite message copied'));
}
function contactSupport() { window.location.href = 'mailto:info@nexglobe.ca?subject=Rewardly%20Support'; }
function requestDeletion() {
  if (!confirm('Request deletion of your Rewardly account and all its data? This cannot be undone once processed.')) return;
  db.doc('users/' + MEUID).update({ deletionRequestedAt: new Date().toISOString() })
    .then(() => toast('Deletion request recorded. We will email you to confirm.'))
    .catch(() => toast('Could not record the request \u2014 email info@nexglobe.ca', true));
}

/* ---------------- Economy engine ---------------- */
/* One atomic transaction: optional coin delta + ledger entry + daily/doc mutations. */
async function economy(opts) {
  const ref = db.doc('users/' + MEUID);
  const txRef = db.collection('users/' + MEUID + '/transactions').doc();
  await db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    const data = ensureDaily(Object.assign({}, snap.data()));
    if (opts.check) opts.check(data);
    const newBalance = data.kamaiCoins + (opts.amount || 0);
    const updates = { kamaiCoins: newBalance, daily: data.daily };
    if (opts.mutate) opts.mutate(data, updates);
    updates.daily = data.daily;
    tx.update(ref, updates);
    if (opts.amount) tx.set(txRef, { type: opts.amount >= 0 ? 'earn' : 'spend', amount: opts.amount, reason: opts.reason, balanceAfter: newBalance, createdAt: new Date().toISOString() });
  });
}
async function claimDailyBonus() {
  if (!ME) return;
  if (ME.daily.bonusClaimed) { toast('Daily bonus already claimed \u2014 come back tomorrow'); return; }
  try {
    await economy({ amount: ECO.DAILY_BONUS, reason: 'Daily bonus', check: d => { if (d.daily.bonusClaimed) throw new Error('claimed'); }, mutate: d => { d.daily.bonusClaimed = true; } });
    toast('+25 Kamai Coins \u2014 daily bonus!');
  } catch (e) { toast('Already claimed today'); }
}
async function claimMission(key) {
  const m = MISSIONS.find(x => x.key === key); if (!m || !ME) return;
  try {
    await economy({ amount: m.reward, reason: 'Mission reward',
      check: d => { if (d.daily.missionsClaimed[key] || m.prog(d.daily) < m.target) throw new Error('not-ready'); },
      mutate: d => { d.daily.missionsClaimed[key] = true; } });
    toast('Mission complete: +' + m.reward + ' coins!');
    renderMissions();
  } catch (e) { toast('Mission not ready yet', true); }
}

/* ---------------- Spin wheel ---------------- */
let wheelAngle = 0, spinning = false;
function drawWheel() {
  const cv = $('wheel'); if (!cv || cv.dataset.drawn) { if (ME) $('spin-left').textContent = ECO.MAX_SPINS_PER_DAY - ME.daily.spinsUsed; return; }
  cv.dataset.drawn = '1';
  const ctx = cv.getContext('2d'), cx = 280, cy = 280, r = 270;
  const colors = ['#7C3AED', '#F5C542', '#5B21B6', '#E8792D', '#9D6BFF', '#3DDC97', '#4A148C', '#FF6B81'];
  const seg = Math.PI * 2 / ECO.SPIN_PRIZES.length;
  for (let i = 0; i < ECO.SPIN_PRIZES.length; i++) {
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, r, i * seg, (i + 1) * seg);
    ctx.fillStyle = colors[i]; ctx.fill();
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(i * seg + seg / 2);
    ctx.fillStyle = '#fff'; ctx.font = '900 44px Arial'; ctx.textAlign = 'right';
    ctx.fillText(String(ECO.SPIN_PRIZES[i]), r - 26, 15); ctx.restore();
  }
  ctx.beginPath(); ctx.arc(cx, cy, 52, 0, Math.PI * 2); ctx.fillStyle = '#1B0533'; ctx.fill();
  ctx.fillStyle = '#F5C542'; ctx.font = '900 30px Arial'; ctx.textAlign = 'center'; ctx.fillText('\u2605', cx, cy + 11);
  if (ME) $('spin-left').textContent = ECO.MAX_SPINS_PER_DAY - ME.daily.spinsUsed;
}
async function doSpin() {
  if (spinning || !ME) return;
  if (ME.daily.spinsUsed >= ECO.MAX_SPINS_PER_DAY) { toast('No spins left today \u2014 come back tomorrow'); return; }
  spinning = true; $('spin-btn').disabled = true;
  const idx = Math.floor(Math.random() * ECO.SPIN_PRIZES.length);
  const prize = ECO.SPIN_PRIZES[idx];
  const seg = 360 / ECO.SPIN_PRIZES.length;
  // segment i is drawn starting at angle i*seg going clockwise in canvas coords; CSS rotate is clockwise too.
  const target = 360 * 6 + (360 - (idx * seg + seg / 2));
  wheelAngle = target;
  $('wheel').style.transform = 'rotate(' + target + 'deg)';
  setTimeout(async () => {
    try {
      await economy({ amount: prize, reason: 'Spin wheel win', check: d => { if (d.daily.spinsUsed >= ECO.MAX_SPINS_PER_DAY) throw new Error('none'); }, mutate: d => { d.daily.spinsUsed++; } });
      toast('You won ' + prize + ' Kamai Coins!');
    } catch (e) { toast('No spins left today', true); }
    spinning = false; $('spin-btn').disabled = false;
    if (ME) $('spin-left').textContent = ECO.MAX_SPINS_PER_DAY - ME.daily.spinsUsed;
  }, 4400);
}

/* ---------------- Watch ad (sponsored break) ---------------- */
let adTimer = null;
function renderAds() { if (ME) $('ads-left').textContent = ECO.MAX_ADS_PER_DAY - ME.daily.adsWatched; $('ad-stage').classList.add('hidden'); $('ad-btn').disabled = false; $('ad-btn').textContent = 'Watch \u2014 earn +10'; }
function watchAd() {
  if (!ME) return;
  if (ME.daily.adsWatched >= ECO.MAX_ADS_PER_DAY) { toast('No ads left today'); return; }
  $('ad-btn').disabled = true; $('ad-stage').classList.remove('hidden');
  let left = ECO.AD_SECONDS;
  $('ad-timer').textContent = left + 's'; $('ad-progress').style.width = '0%';
  clearInterval(adTimer);
  adTimer = setInterval(async () => {
    left--;
    $('ad-timer').textContent = Math.max(0, left) + 's';
    $('ad-progress').style.width = ((ECO.AD_SECONDS - left) / ECO.AD_SECONDS * 100) + '%';
    if (left <= 0) {
      clearInterval(adTimer);
      try {
        await economy({ amount: ECO.AD_REWARD, reason: 'Ad reward', check: d => { if (d.daily.adsWatched >= ECO.MAX_ADS_PER_DAY) throw new Error('none'); }, mutate: d => { d.daily.adsWatched++; } });
        toast('+10 Kamai Coins \u2014 ad reward!');
      } catch (e) { toast('No ads left today', true); }
      renderAds();
    }
  }, 1000);
}

/* ---------------- Withdraw ---------------- */
let wdCurMethod = 'UPI';
function wdMethod(m) {
  wdCurMethod = m;
  $('wd-upi').classList.toggle('active', m === 'UPI');
  $('wd-paytm').classList.toggle('active', m === 'Paytm');
  $('wd-method-note').textContent = m === 'UPI' ? 'Straight to your UPI ID' : 'Transfer to your Paytm number';
  $('wd-dest-label').textContent = m === 'UPI' ? 'UPI ID' : 'PAYTM NUMBER';
  $('wd-dest').placeholder = m === 'UPI' ? 'yourname@upi' : '10-digit mobile number';
}
function wdPreview() {
  const v = parseInt($('wd-coins').value || '0', 10);
  $('wd-receive').textContent = isNaN(v) ? 0 : (v / ECO.COINS_PER_RUPEE).toFixed(v % 10 === 0 ? 0 : 1);
}
async function submitWithdrawal() {
  const err = $('wd-err'); err.textContent = '';
  const coins = parseInt($('wd-coins').value || '0', 10);
  const dest = $('wd-dest').value.trim();
  if (!ME) return;
  if (isNaN(coins) || coins < ECO.MIN_WITHDRAWAL_COINS) { err.textContent = 'Minimum withdrawal is 1,000 coins (\u20B9100).'; return; }
  if (coins % 10 !== 0) { err.textContent = 'Coins must be a multiple of 10.'; return; }
  if (coins > ME.kamaiCoins) { err.textContent = 'Not enough coins in your wallet.'; return; }
  if (dest.length < 5) { err.textContent = 'Enter your ' + (wdCurMethod === 'UPI' ? 'UPI ID' : 'Paytm number') + '.'; return; }
  try {
    await economy({ amount: -coins, reason: 'Withdrawal',
      check: d => { if (d.kamaiCoins < coins) throw new Error('funds'); },
      mutate: (d, updates) => { const w = (d.withdrawals || []).slice(); w.push({ coins, rupees: coins / ECO.COINS_PER_RUPEE, method: wdCurMethod, destination: dest, status: 'Pending', createdAt: new Date().toISOString() }); updates.withdrawals = w; } });
    toast('Withdrawal request recorded');
    closeScreen(); goTab('wallet');
  } catch (e) { err.textContent = 'Could not submit \u2014 check your balance and connection.'; }
}

/* ---------------- Legal (same text as the hosted public pages) ---------------- */
const LEGAL_URLS = { privacy: 'https://dhull239197.github.io/rewardly-app/privacy.html', terms: 'https://dhull239197.github.io/rewardly-app/terms.html' };
const PRIVACY_HTML = '<h4>Rewardly Privacy Policy</h4><p>Last updated: 17 December 2026. Rewardly is operated by ISHAIL PRODUCTIONS ("we"). Contact: info@nexglobe.ca.</p>' +
'<h4>What we collect</h4><p>When you create an account we collect your email address and the username you choose. While you use Rewardly we store your Kamai Coins balance, a ledger of coin earnings and spending, your game scores and progress, daily mission and bonus activity, any referral code you used or share, and any withdrawal requests you submit (including the UPI ID or Paytm number you provide for a request).</p>' +
'<h4>How we store it</h4><p>Account and app data are stored in Google Firebase (Authentication and Cloud Firestore) under your account ID. Your password is handled only by Firebase Authentication \u2014 we never see or store it in plain text.</p>' +
'<h4>How we use it</h4><p>We use this data only to run Rewardly: signing you in, keeping your coin balance and ledger accurate, running missions and games, preventing abuse, and processing withdrawal requests. We do not sell your personal data.</p>' +
'<h4>Sharing</h4><p>We share data only with the service providers needed to operate the app (Google Firebase). We may disclose information if required by law.</p>' +
'<h4>Your choices</h4><p>You can request deletion of your account and all associated data at any time from the Profile tab in the app, or by emailing info@nexglobe.ca. We process deletion requests and confirm by email.</p>' +
'<h4>Children</h4><p>Rewardly is not directed at children under 13.</p>' +
'<h4>Changes</h4><p>If this policy changes, the updated version will be posted at this page and in the app.</p>' +
'<p>Full policy: <a href="' + LEGAL_URLS.privacy + '">' + LEGAL_URLS.privacy + '</a></p>';
const TERMS_HTML = '<h4>Rewardly Terms of Use</h4><p>Last updated: 17 December 2026. Rewardly is operated by ISHAIL PRODUCTIONS. Contact: info@nexglobe.ca. By using Rewardly you agree to these terms.</p>' +
'<h4>The service</h4><p>Rewardly lets you earn virtual "Kamai Coins" by completing activities such as daily bonuses, missions, a spin wheel, sponsored breaks and playing free games.</p>' +
'<h4>Kamai Coins</h4><p>Kamai Coins are earned only. They are never sold, and you can never deposit money or buy coins. Coins have no cash value except through the withdrawal feature described in the app (10 coins = \u20B91, minimum withdrawal 1,000 coins = \u20B9100). Withdrawal requests are recorded and reviewed manually; payouts begin once Rewardly\u2019s advertising revenue goes live, as stated in the app. We may correct balances obtained through bugs, fraud or abuse.</p>' +
'<h4>No gambling</h4><p>Rewardly contains no real-money gambling. No activity in the app requires payment, a wager, or an entry fee, and no prize is awarded for staking anything of value. Games pay nothing for score or winning; rewards come only from the earning activities listed in the app.</p>' +
'<h4>Accounts</h4><p>You are responsible for your account and password. One account per person. Usernames must not impersonate others or contain offensive material. We may suspend accounts that cheat, automate activity, or abuse referrals.</p>' +
'<h4>Account deletion</h4><p>You may request deletion of your account and data at any time from the Profile tab or by emailing info@nexglobe.ca.</p>' +
'<h4>Liability</h4><p>The app is provided "as is". To the extent permitted by law, we are not liable for indirect losses arising from use of the app.</p>' +
'<p>Full terms: <a href="' + LEGAL_URLS.terms + '">' + LEGAL_URLS.terms + '</a></p>';
function showLegal(kind) {
  let ov = $('legal-overlay');
  if (!ov) {
    ov = document.createElement('div');
    ov.id = 'legal-overlay';
    ov.style.cssText = 'position:fixed;inset:0;background:var(--bg);z-index:400;overflow-y:auto;padding:0 14px 40px;';
    ov.innerHTML = '<div class="subhead" style="max-width:520px;margin:0 auto;"><button class="back" onclick="document.getElementById(\'legal-overlay\').remove()">\u2190</button><h2 id="legal-overlay-title"></h2></div><div class="card legaltext" style="max-width:520px;margin:10px auto;" id="legal-overlay-body"></div>';
    document.body.appendChild(ov);
  }
  $('legal-overlay-title').textContent = kind === 'privacy' ? 'Privacy Policy' : 'Terms of Use';
  $('legal-overlay-body').innerHTML = kind === 'privacy' ? PRIVACY_HTML : TERMS_HTML;
}

/* ---------------- Game session framework ---------------- */
let G = null, gameTimer = null;
const GAME_DEFS = {
  runner: { title: 'Bhaag Bhai Bhaag', hint: 'Tap or press SPACE to jump. Tap the lower half to slide under banners. Gold coins are in-game pickups only \u2014 the run pays in metres toward your missions.', start: startRunner },
  candy:  { title: 'Candy Match', hint: 'Tap two neighbouring candies to swap them. Match 3 or more in a row. You have 30 moves.', start: startCandy },
  puzzle: { title: 'Puzzle Adventure', hint: 'Tap a tile next to the empty space to slide it. Put tiles 1\u20138 back in order \u2014 fewest moves wins.', start: startPuzzle },
  bubble: { title: 'Bubble Shooter', hint: 'Drag on the screen to aim, release to shoot. Match 3 or more bubbles of the same colour to pop them.', start: startBubble },
  g2048:  { title: '2048 Deluxe', hint: 'Swipe on the board (or use the arrow pad) to slide and merge matching tiles. Reach 2048!', start: start2048 }
};
function openGame(key) {
  if (G) cleanupGame();
  screenStack = ['games'];
  showOnly('scr-game');
  const def = GAME_DEFS[key];
  $('game-title').textContent = def.title;
  $('game-hint').textContent = def.hint;
  $('game-restart').classList.add('hidden');
  G = { key, start: Date.now(), score: 0, moves: 0, solved: false, recorded: false, cleanup: null, restart: null };
  updateGameHud();
  const best = ME && ME.stats ? (key === 'runner' ? (ME.stats.bestScores.runner || 0) : (ME.stats.bestScores[key] || 0)) : 0;
  $('game-best').textContent = key === 'puzzle' ? (best ? best + ' moves' : '\u2014') : best;
  clearInterval(gameTimer);
  gameTimer = setInterval(updateGameHud, 500);
  def.start();
}
function updateGameHud() {
  if (!G) return;
  $('game-score').textContent = G.key === 'puzzle' ? G.moves + ' moves' : Math.floor(G.score).toLocaleString();
  $('game-time').textContent = Math.floor((Date.now() - G.start) / 1000) + 's';
}
function cleanupGame() { if (G && G.cleanup) { try { G.cleanup(); } catch (e) {} } clearInterval(gameTimer); }
function finishSession() {
  if (!G || G.recorded) return;
  recordSession();
  $('game-restart').classList.remove('hidden');
}
async function recordSession() {
  if (!G) return; G.recorded = true;
  const secs = Math.floor((Date.now() - G.start) / 1000);
  const key = G.key, score = Math.floor(G.score || 0), moves = G.moves, solved = G.solved;
  if (!MEUID) return;
  const ref = db.doc('users/' + MEUID);
  try {
    await db.runTransaction(async tx => {
      const snap = await tx.get(ref);
      const data = ensureDaily(JSON.parse(JSON.stringify(snap.data())));
      const stats = data.stats || { runnerBest: 0, gamesPlayedTotal: 0, bestScores: { runner: 0, candy: 0, puzzle: 0, bubble: 0, g2048: 0 } };
      stats.bestScores = stats.bestScores || {};
      if (key === 'puzzle') { if (solved && moves > 0 && (!stats.bestScores.puzzle || moves < stats.bestScores.puzzle)) stats.bestScores.puzzle = moves; }
      else if (score > (stats.bestScores[key] || 0)) stats.bestScores[key] = score;
      if (key === 'runner' && score > (stats.runnerBest || 0)) stats.runnerBest = score;
      if (secs >= ECO.SESSION_MIN_SECONDS && data.daily.countedSessions < ECO.MAX_COUNTED_SESSIONS) {
        data.daily.countedSessions++;
        stats.gamesPlayedTotal = (stats.gamesPlayedTotal || 0) + 1;
        if (key === 'runner') { data.daily.runs++; data.daily.metres += score; }
        else data.daily.gamesPlayed++;
      }
      tx.update(ref, { stats, daily: data.daily });
    });
  } catch (e) { /* offline etc. \u2014 session simply does not count */ }
}
function exitGame() { if (G && !G.recorded) recordSession(); cleanupGame(); G = null; screenStack = ['games']; showOnly('scr-games'); }
function restartGame() { if (G && G.restart) { const key = G.key; cleanupGame(); openGame(key); } }

/* ---------------- Bhaag Bhai Bhaag (endless runner) ---------------- */
function startRunner() {
  const host = $('game-host');
  host.innerHTML = '<canvas id="runnercv" class="gamecanvas" width="720" height="480"></canvas>';
  const cv = $('runnercv'), ctx = cv.getContext('2d');
  const W = 720, H = 480, FLOOR = 396; // FLOOR = y of the ground surface; player bottom rests on it
  const PW = 50, PH = 84;
  let px = 110, py = FLOOR, vy = 0, sliding = false, dead = false;
  let dist = 0, speed = 380, coins = 0, obs = [], coinArr = [], spawnT = 0, raf = null, last = performance.now();
  function jump() { if (py >= FLOOR && !dead) { vy = -1180; sliding = false; } }
  function slide() { if (!dead) { sliding = true; setTimeout(() => sliding = false, 420); } }
  function onTouch(e) { e.preventDefault(); const r = cv.getBoundingClientRect(); const y = (e.touches ? e.touches[0].clientY : e.clientY) - r.top; if (y > r.height * 0.55) slide(); else jump(); }
  cv.addEventListener('touchstart', onTouch, { passive: false });
  cv.addEventListener('mousedown', onTouch);
  function spawn() {
    const kind = Math.random() < 0.55 ? 'box' : 'banner';
    obs.push({ x: W + 60, kind, w: kind === 'box' ? 46 : 96, h: kind === 'box' ? 52 + Math.random() * 26 : 46 });
    if (Math.random() < 0.7) coinArr.push({ x: W + 220 + Math.random() * 160, y: FLOOR - 140 - Math.random() * 70, got: false });
    spawnT = 0.95 + Math.random() * 0.85;
  }
  function frame(now) {
    if (dead) return;
    const dt = Math.min(0.033, (now - last) / 1000); last = now;
    speed = Math.min(800, speed + 7 * dt);
    dist += speed * dt; G.score = dist / 50;
    spawnT -= dt; if (spawnT <= 0) spawn();
    vy += 2600 * dt; py += vy * dt; if (py > FLOOR) { py = FLOOR; vy = 0; }
    const ph = sliding && py >= FLOOR ? 46 : PH;
    obs.forEach(o => o.x -= speed * dt); obs = obs.filter(o => o.x > -120);
    coinArr.forEach(c => c.x -= speed * dt); coinArr = coinArr.filter(c => c.x > -40);
    const pbox = { x: px + 7, y: py - ph + 6, w: PW - 14, h: ph - 8 };
    for (const o of obs) {
      const bb = o.kind === 'box'
        ? { x: o.x + 5, y: FLOOR - o.h, w: o.w - 10, h: o.h }
        : { x: o.x + 4, y: FLOOR - 118, w: o.w - 8, h: 46 };
      if (pbox.x < bb.x + bb.w && pbox.x + pbox.w > bb.x && pbox.y < bb.y + bb.h && pbox.y + pbox.h > bb.y) dead = true;
    }
    for (const c of coinArr) { if (!c.got && Math.abs(c.x - (px + PW / 2)) < 44 && Math.abs(c.y - (py - ph / 2)) < 62) { c.got = true; coins++; } }
    // draw
    ctx.fillStyle = '#2A0A4A'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#4A148C'; ctx.fillRect(0, FLOOR, W, H - FLOOR);
    ctx.fillStyle = '#F5C542'; ctx.fillRect(0, FLOOR, W, 5);
    ctx.fillStyle = '#F5C542'; ctx.beginPath(); ctx.arc(px + PW / 2, py - ph - 13, 14, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#7C3AED'; ctx.fillRect(px + 6, py - ph, PW - 12, ph - 14);
    ctx.fillStyle = '#F5F0FF'; ctx.fillRect(px + 10, py - 14, 12, 14); ctx.fillRect(px + PW - 22, py - 14, 12, 14);
    for (const o of obs) {
      if (o.kind === 'box') { ctx.fillStyle = '#C62F45'; ctx.fillRect(o.x, FLOOR - o.h, o.w, o.h); ctx.fillStyle = '#FF8FA0'; ctx.fillRect(o.x, FLOOR - o.h, o.w, 8); }
      else { ctx.fillStyle = '#0E9F6E'; ctx.fillRect(o.x, FLOOR - 118, o.w, 46); ctx.fillStyle = '#fff'; ctx.font = '700 19px Arial'; ctx.textAlign = 'center'; ctx.fillText('SALE', o.x + o.w / 2, FLOOR - 88); }
    }
    for (const c of coinArr) { if (c.got) continue; ctx.fillStyle = '#F5C542'; ctx.beginPath(); ctx.arc(c.x, c.y, 13, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = '#92600A'; ctx.font = '900 15px Arial'; ctx.textAlign = 'center'; ctx.fillText('\u2605', c.x, c.y + 5); }
    ctx.fillStyle = '#F5F0FF'; ctx.font = '700 21px Arial'; ctx.textAlign = 'right'; ctx.fillText('\u2605 ' + coins, W - 16, 30);
    ctx.textAlign = 'left'; ctx.fillText(Math.floor(G.score) + ' m', 16, 30);
    updateGameHud();
    if (dead) { ctx.fillStyle = 'rgba(10,0,25,.72)'; ctx.fillRect(0, 0, W, H); ctx.fillStyle = '#fff'; ctx.font = '900 40px Arial'; ctx.textAlign = 'center'; ctx.fillText('Game Over', W / 2, H / 2 - 10); ctx.font = '700 22px Arial'; ctx.fillText(Math.floor(G.score) + ' metres \u00b7 \u2605 ' + coins + ' coins collected', W / 2, H / 2 + 30); finishSession(); return; }
    raf = requestAnimationFrame(frame);
  }
  raf = requestAnimationFrame(frame);
  G.cleanup = () => { cancelAnimationFrame(raf); dead = true; };
  G.restart = () => {};
}

/* ---------------- Candy Match ---------------- */
function startCandy() {
  const host = $('game-host');
  host.innerHTML = '<div id="candyboard"></div><p class="smallnote">Moves left: <b id="candy-moves">30</b></p>';
  const N = 7, COLORS = ['#FF5D73', '#F5C542', '#3DDC97', '#4EA8FF', '#9D6BFF', '#FF9F43'];
  const GLYPH = ['\u2665', '\u2605', '\u25cf', '\u2666', '\u2726', '\u25b2'];
  let board = [], moves = 30, sel = null, busy = false;
  function rand() { return Math.floor(Math.random() * COLORS.length); }
  function matches() {
    const s = new Set();
    for (let r = 0; r < N; r++) for (let c = 0; c < N - 2; c++) { const v = board[r * N + c]; if (v === board[r * N + c + 1] && v === board[r * N + c + 2]) { s.add(r * N + c); s.add(r * N + c + 1); s.add(r * N + c + 2); } }
    for (let c = 0; c < N; c++) for (let r = 0; r < N - 2; r++) { const v = board[r * N + c]; if (v === board[(r + 1) * N + c] && v === board[(r + 2) * N + c]) { s.add(r * N + c); s.add((r + 1) * N + c); s.add((r + 2) * N + c); } }
    return s;
  }
  function render() {
    $('candyboard').innerHTML = board.map((v, i) => '<button class="candy' + (sel === i ? ' sel' : '') + '" data-i="' + i + '" style="background:' + COLORS[v] + ';color:rgba(255,255,255,.92);font-size:17px;">' + GLYPH[v] + '</button>').join('');
    document.querySelectorAll('#candyboard .candy').forEach(b => b.onclick = () => tap(parseInt(b.dataset.i, 10)));
    const mv = $('candy-moves'); if (mv) mv.textContent = moves;
  }
  function resolve(chain) {
    const s = matches();
    if (!s.size) { busy = false; render(); return; }
    G.score += s.size * 10 * chain;
    s.forEach(i => board[i] = -1);
    for (let c = 0; c < N; c++) { const col = []; for (let r = 0; r < N; r++) if (board[r * N + c] >= 0) col.push(board[r * N + c]); while (col.length < N) col.unshift(rand()); for (let r = 0; r < N; r++) board[r * N + c] = col[r]; }
    render(); updateGameHud();
    setTimeout(() => resolve(chain + 1), 180);
  }
  function tap(i) {
    if (busy || moves <= 0) return;
    if (sel === null) { sel = i; render(); return; }
    const a = sel, b = i; sel = null;
    const ar = Math.floor(a / N), ac = a % N, br = Math.floor(b / N), bc = b % N;
    if (Math.abs(ar - br) + Math.abs(ac - bc) !== 1) { sel = i; render(); return; }
    [board[a], board[b]] = [board[b], board[a]];
    if (!matches().size) { [board[a], board[b]] = [board[b], board[a]]; render(); return; }
    moves--; busy = true; render(); resolve(1);
    if (moves <= 0) setTimeout(() => { toast('Out of moves! Score: ' + Math.floor(G.score)); finishSession(); }, 700);
  }
  do { board = Array.from({ length: N * N }, rand); } while (matches().size);
  render();
  G.cleanup = () => {}; G.restart = () => {};
}

/* ---------------- Puzzle Adventure (sliding puzzle) ---------------- */
function startPuzzle() {
  const host = $('game-host');
  host.innerHTML = '<div id="puzzleboard"></div><p class="smallnote">Moves: <b id="puzzle-moves">0</b></p>';
  let tiles = [1, 2, 3, 4, 5, 6, 7, 8, 0];
  // shuffle with random legal slides from the solved state (always solvable)
  let empty = 8;
  for (let i = 0; i < 90; i++) {
    const r = Math.floor(empty / 3), c = empty % 3, opts = [];
    if (r > 0) opts.push(empty - 3); if (r < 2) opts.push(empty + 3);
    if (c > 0) opts.push(empty - 1); if (c < 2) opts.push(empty + 1);
    const pick = opts[Math.floor(Math.random() * opts.length)];
    [tiles[empty], tiles[pick]] = [tiles[pick], tiles[empty]]; empty = pick;
  }
  if (tiles.every((v, i) => v === (i + 1) % 9)) { [tiles[0], tiles[1]] = [tiles[1], tiles[0]]; }
  function render() {
    $('puzzleboard').innerHTML = tiles.map((v, i) => v === 0
      ? '<button class="ptile empty" data-i="' + i + '"></button>'
      : '<button class="ptile" data-i="' + i + '">' + v + '</button>').join('');
    document.querySelectorAll('#puzzleboard .ptile').forEach(b => b.onclick = () => tap(parseInt(b.dataset.i, 10)));
    const mv = $('puzzle-moves'); if (mv) mv.textContent = G.moves;
  }
  function tap(i) {
    if (G.solved) return;
    const e = tiles.indexOf(0);
    const er = Math.floor(e / 3), ec = e % 3, r = Math.floor(i / 3), c = i % 3;
    if (Math.abs(er - r) + Math.abs(ec - c) !== 1) return;
    [tiles[e], tiles[i]] = [tiles[i], tiles[e]]; G.moves++;
    render(); updateGameHud();
    if (tiles.every((v, idx) => v === (idx + 1) % 9)) {
      G.solved = true; G.score = Math.max(100, 1000 - G.moves * 10);
      toast('Puzzle solved in ' + G.moves + ' moves!');
      finishSession();
    }
  }
  render();
  G.cleanup = () => {}; G.restart = () => {};
}

/* ---------------- Bubble Shooter ---------------- */
function startBubble() {
  const host = $('game-host');
  host.innerHTML = '<canvas id="bubblecv" class="gamecanvas" width="720" height="880"></canvas>';
  const cv = $('bubblecv'), ctx = cv.getContext('2d');
  const W = 720, H = 880, R = 33, COLS = 10, ROWH = 58, TOP = 46, LINE = H - 170;
  const COLORS = ['#FF5D73', '#F5C542', '#3DDC97', '#4EA8FF', '#9D6BFF'];
  let grid = []; // grid[row][col] = colorIdx or -1 ; odd rows shifted half a cell
  let shots = 0, flying = null, cur = randColor(), next = randColor(), aim = null, over = false;
  function randColor() {
    const present = new Set(); grid.forEach(row => row.forEach(v => { if (v >= 0) present.add(v); }));
    const pool = present.size ? [...present] : COLORS.map((_, i) => i);
    return pool[Math.floor(Math.random() * pool.length)];
  }
  function cellXY(r, c) { return { x: R + 6 + c * (R * 2 + 4) + (r % 2 ? R + 2 : 0), y: TOP + r * ROWH + R }; }
  for (let r = 0; r < 5; r++) { grid.push(Array.from({ length: COLS }, () => Math.floor(Math.random() * 4))); }
  function neighbors(r, c) {
    const odd = r % 2 === 1;
    const d = odd ? [[-1, 0], [-1, 1], [0, -1], [0, 1], [1, 0], [1, 1]] : [[-1, -1], [-1, 0], [0, -1], [0, 1], [1, -1], [1, 0]];
    return d.map(([dr, dc]) => [r + dr, c + dc]).filter(([nr, nc]) => nr >= 0 && nc >= 0 && nc < COLS);
  }
  function cluster(r, c, color, seen) {
    const key = r + ',' + c; if (seen.has(key)) return; seen.add(key);
    for (const [nr, nc] of neighbors(r, c)) if (grid[nr] && grid[nr][nc] === color) cluster(nr, nc, color, seen);
  }
  function dropFloating() {
    const anchored = new Set();
    for (let c = 0; c < COLS; c++) if (grid[0] && grid[0][c] >= 0) cluster(0, c, grid[0][c], anchored);
    let dropped = 0;
    grid.forEach((row, r) => row.forEach((v, c) => { if (v >= 0 && !anchored.has(r + ',' + c)) { grid[r][c] = -1; dropped++; } }));
    return dropped;
  }
  function placeBubble(x, y, color) {
    let best = null, bd = 1e9;
    for (let r = 0; r < grid.length + 1; r++) for (let c = 0; c < COLS; c++) {
      if (grid[r] && grid[r][c] >= 0) continue;
      const p = cellXY(r, c), d = (p.x - x) ** 2 + (p.y - y) ** 2;
      if (d < bd) { bd = d; best = [r, c]; }
    }
    if (!best) return;
    const [r, c] = best;
    while (grid.length <= r) grid.push(Array(COLS).fill(-1));
    grid[r][c] = color;
    const seen = new Set(); cluster(r, c, color, seen);
    if (seen.size >= 3) {
      seen.forEach(k => { const [rr, cc] = k.split(',').map(Number); grid[rr][cc] = -1; });
      G.score += seen.size * 10;
      G.score += dropFloating() * 20;
    }
    shots++;
    if (shots % 6 === 0) grid.unshift(Array.from({ length: COLS }, () => Math.floor(Math.random() * COLORS.length)));
    if (grid.every(row => row.every(v => v < 0))) { G.score += 500; toast('Board cleared! +500'); for (let r = 0; r < 4; r++) grid.push(Array.from({ length: COLS }, () => Math.floor(Math.random() * 4))); }
    for (let r = 0; r < grid.length; r++) for (let c = 0; c < COLS; c++) if (grid[r][c] >= 0 && cellXY(r, c).y + R > LINE) { over = true; }
    cur = next; next = randColor();
    updateGameHud();
    if (over) { draw(); ctx.fillStyle = 'rgba(10,0,25,.72)'; ctx.fillRect(0, 0, W, H); ctx.fillStyle = '#fff'; ctx.font = '900 40px Arial'; ctx.textAlign = 'center'; ctx.fillText('Game Over', W / 2, H / 2); finishSession(); }
  }
  function draw() {
    ctx.fillStyle = '#2A0A4A'; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = '#FF6B81'; ctx.setLineDash([8, 8]); ctx.beginPath(); ctx.moveTo(0, LINE); ctx.lineTo(W, LINE); ctx.stroke(); ctx.setLineDash([]);
    grid.forEach((row, r) => row.forEach((v, c) => { if (v < 0) return; const p = cellXY(r, c); bubble(p.x, p.y, COLORS[v]); }));
    // shooter
    ctx.fillStyle = '#341060'; ctx.fillRect(W / 2 - 60, H - 92, 120, 14);
    bubble(W / 2, H - 130, COLORS[cur]);
    ctx.fillStyle = '#F5F0FF'; ctx.font = '700 19px Arial'; ctx.textAlign = 'left'; ctx.fillText('Next', W / 2 + 52, H - 118);
    bubble(W / 2 + 118, H - 126, COLORS[next], 20);
    if (aim) {
      ctx.strokeStyle = 'rgba(245,240,255,.55)'; ctx.beginPath(); ctx.moveTo(W / 2, H - 130);
      ctx.lineTo(W / 2 + Math.cos(aim) * 130, H - 130 + Math.sin(aim) * 130); ctx.stroke();
    }
    if (flying) bubble(flying.x, flying.y, COLORS[flying.color]);
  }
  function bubble(x, y, color, r) {
    r = r || R;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill();
    ctx.beginPath(); ctx.arc(x - r * 0.3, y - r * 0.3, r * 0.32, 0, Math.PI * 2); ctx.fillStyle = 'rgba(255,255,255,.5)'; ctx.fill();
  }
  let raf = null, last = performance.now();
  function frame(now) {
    const dt = Math.min(0.033, (now - last) / 1000); last = now;
    if (flying && !over) {
      flying.x += flying.vx * dt; flying.y += flying.vy * dt;
      if (flying.x < R + 6 || flying.x > W - R - 6) flying.vx *= -1;
      let hit = flying.y <= TOP + R;
      if (!hit) outer: for (let r = 0; r < grid.length; r++) for (let c = 0; c < COLS; c++) {
        if (grid[r][c] < 0) continue; const p = cellXY(r, c);
        if ((p.x - flying.x) ** 2 + (p.y - flying.y) ** 2 < (R * 1.9) ** 2) { hit = true; break outer; }
      }
      if (hit) { const f = flying; flying = null; placeBubble(f.x, f.y, f.color); }
    }
    draw();
    raf = requestAnimationFrame(frame);
  }
  function pos(e) { const r = cv.getBoundingClientRect(); const t = e.touches ? e.touches[0] : e; return { x: (t.clientX - r.left) * (W / r.width), y: (t.clientY - r.top) * (H / r.height) }; }
  function setAim(e) { const p = pos(e); aim = Math.atan2(p.y - (H - 130), p.x - W / 2); if (aim > -0.15) aim = -0.15; if (aim < -Math.PI + 0.15) aim = -Math.PI + 0.15; }
  function shoot() {
    if (flying || over || aim === null) return;
    const sp = 950;
    flying = { x: W / 2, y: H - 130, vx: Math.cos(aim) * sp, vy: Math.sin(aim) * sp, color: cur };
    aim = null;
  }
  cv.addEventListener('touchstart', e => { e.preventDefault(); setAim(e); }, { passive: false });
  cv.addEventListener('touchmove', e => { e.preventDefault(); setAim(e); }, { passive: false });
  cv.addEventListener('touchend', e => { e.preventDefault(); shoot(); }, { passive: false });
  cv.addEventListener('mousedown', setAim); cv.addEventListener('mousemove', e => { if (e.buttons) setAim(e); });
  cv.addEventListener('mouseup', shoot);
  raf = requestAnimationFrame(frame);
  G.cleanup = () => cancelAnimationFrame(raf);
  G.restart = () => {};
}

/* ---------------- 2048 Deluxe ---------------- */
function start2048() {
  const host = $('game-host');
  host.innerHTML = '<div id="g2048board"></div>' +
    '<div class="dpad"><span></span><button data-d="up">\u25b2</button><span></span>' +
    '<button data-d="left">\u25c0</button><button data-d="down">\u25bc</button><button data-d="right">\u25b6</button></div>';
  const TILE_COLORS = { 2: '#4A148C', 4: '#5B21B6', 8: '#7C3AED', 16: '#9D6BFF', 32: '#E8792D', 64: '#F0762B', 128: '#F5C542', 256: '#EDB213', 512: '#3DDC97', 1024: '#0E9F6E', 2048: '#FFD700' };
  let b = Array(16).fill(0), done = false;
  function addRandom() { const e = b.map((v, i) => v ? -1 : i).filter(i => i >= 0); if (!e.length) return; b[e[Math.floor(Math.random() * e.length)]] = Math.random() < 0.9 ? 2 : 4; }
  function render() {
    $('g2048board').innerHTML = b.map(v => '<div class="cell" style="background:' + (v ? TILE_COLORS[v] || '#FFD700' : '#22063F') + ';color:' + (v >= 128 ? '#3A2703' : '#fff') + ';font-size:' + (v >= 1024 ? 16 : 20) + 'px">' + (v || '') + '</div>').join('');
    updateGameHud();
  }
  function slide(row) {
    const arr = row.filter(v => v); let gained = 0;
    for (let i = 0; i < arr.length - 1; i++) if (arr[i] === arr[i + 1]) { arr[i] *= 2; gained += arr[i]; arr.splice(i + 1, 1); }
    while (arr.length < 4) arr.push(0);
    return { arr, gained };
  }
  function move(dir) {
    if (done) return;
    let nb = b.slice(), gained = 0, changed = false;
    for (let i = 0; i < 4; i++) {
      let idx;
      if (dir === 'left') idx = [i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 3];
      if (dir === 'right') idx = [i * 4 + 3, i * 4 + 2, i * 4 + 1, i * 4];
      if (dir === 'up') idx = [i, i + 4, i + 8, i + 12];
      if (dir === 'down') idx = [i + 12, i + 8, i + 4, i];
      const { arr, gained: g } = slide(idx.map(j => b[j])); gained += g;
      idx.forEach((j, k) => { if (nb[j] !== arr[k]) changed = true; nb[j] = arr[k]; });
    }
    if (!changed) return;
    b = nb; G.score += gained; addRandom(); render();
    if (b.includes(2048) && !G.solved) { G.solved = true; toast('You reached 2048!'); }
    const canMove = b.some((v, i) => v === 0 || (i % 4 < 3 && b[i + 1] === v) || (i < 12 && b[i + 4] === v));
    if (!canMove) { done = true; toast('No moves left! Score: ' + Math.floor(G.score)); finishSession(); }
  }
  document.querySelectorAll('.dpad button').forEach(btn => btn.onclick = () => move(btn.dataset.d));
  let tx = null, ty = null;
  const board = $('g2048board');
  board.addEventListener('touchstart', e => { tx = e.touches[0].clientX; ty = e.touches[0].clientY; }, { passive: true });
  board.addEventListener('touchend', e => {
    if (tx === null) return;
    const dx = e.changedTouches[0].clientX - tx, dy = e.changedTouches[0].clientY - ty;
    if (Math.max(Math.abs(dx), Math.abs(dy)) > 24) move(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up'));
    tx = ty = null;
  }, { passive: true });
  addRandom(); addRandom(); render();
  G.cleanup = () => {}; G.restart = () => {};
}
