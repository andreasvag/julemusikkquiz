'use strict';

const $ = selector => document.querySelector(selector);

const PREDEFINED_PLAYLISTS = [
    {id: '5QqOmAJerut7ouj0FDV4uu', fallbackName: 'Spilleliste 1'},
    {id: '0xvA7KR8ivIBOxs79d7YMV', fallbackName: 'Spilleliste 2'}
];

const state = {
    token: null,
    refreshToken: null,
    expiresAt: 0,
    player: null,
    deviceId: null,
    songs: [],
    unused: [],
    current: null,
    revealed: [],
    volume: 1,
    round: 0,
    roundReady: false,
    roundStarted: false,
    answerShown: false,
    nextTransition: false,
    finished: false,
    auditing: false,
    backgroundMode: false,
    timerId: null,
    basePosition: 0,
    baseTimestamp: 0,
    isPlaying: false,
    fadeGeneration: 0,
    teams: [], activeTeamIndex: 0, guessYear: null, placementCorrect: null, decisionPending: false, gameLog: [], winnerTeamId: null
};

function extractPlaylistId(value) {
    return value?.match(/playlist\/([\w]+)/)?.[1] || value?.trim() || '';
}

function selectedPlaylistId() {
    const selected = $('#playlistSelect')?.value;
    return selected || localStorage.hsPlaylist || PREDEFINED_PLAYLISTS[0].id;
}

function playlistKey(id = selectedPlaylistId()) {
    return `hsPlaylistConfig:${id}`;
}

function playlistConfig(id) {
    return JSON.parse(localStorage.getItem(playlistKey(id)) || '{}');
}

function cfg() {
    const id = selectedPlaylistId();
    const saved = playlistConfig(id);
    return {
        clientId: localStorage.hsClient || $('#clientId').value.trim(),
        playlistId: id,
        theme: saved.theme || 'normal',
        mode: saved.mode || 'all',
        background: +(saved.background || 18) / 100,
        min: +(saved.min || 1950),
        max: +(saved.max || 2026),
        teamCount: Math.max(2, Math.min(8, +(saved.teamCount || 4))),
        teamNames: Array.isArray(saved.teamNames) ? saved.teamNames : ['Lag 1','Lag 2','Lag 3','Lag 4'],
        victoryTarget: Math.max(3, +(saved.victoryTarget || 8)),
        bonusMode: saved.bonusMode || 'either',
        bonusRequiresPlacement: saved.bonusRequiresPlacement !== false,
        redirect: location.origin + location.pathname
    };
}

function toast(message, bad = false) {
    const element = $('#toast');
    element.textContent = message;
    element.classList.toggle('bad', bad);
    element.classList.remove('hidden');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => element.classList.add('hidden'), 5000);
}

function escapeHtml(value) {
    const div = document.createElement('div');
    div.textContent = value || '';
    return div.innerHTML;
}

function sleep(milliseconds) {
    return new Promise(resolve => setTimeout(resolve, milliseconds));
}

function randomString(length = 64) {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
    const data = crypto.getRandomValues(new Uint8Array(length));
    return [...data].map(value => chars[value % chars.length]).join('');
}

async function challenge(verifier) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    return btoa(String.fromCharCode(...new Uint8Array(digest)))
        .replace(/=/g, '')
        .replace(/\+/g, '-')
        .replace(/\//g, '_');
}

async function login() {
    const config = cfg();
    const verifier = randomString();
    const oauthState = randomString(24);
    sessionStorage.hsp = verifier;
    sessionStorage.hss = oauthState;
    const url = new URL('https://accounts.spotify.com/authorize');
    url.search = new URLSearchParams({
        response_type: 'code',
        client_id: config.clientId,
        scope: 'streaming user-read-private user-read-email user-read-playback-state user-modify-playback-state playlist-read-private',
        redirect_uri: config.redirect,
        code_challenge_method: 'S256',
        code_challenge: await challenge(verifier),
        state: oauthState
    });
    location.href = url;
}

function storeTokens(tokens) {
    state.token = tokens.access_token;
    state.refreshToken = tokens.refresh_token || state.refreshToken;
    state.expiresAt = Date.now() + tokens.expires_in * 1000;
    localStorage.hsTokens = JSON.stringify({
        token: state.token,
        refresh: state.refreshToken,
        expires: state.expiresAt
    });
}

async function exchangeCode(code) {
    const response = await fetch('https://accounts.spotify.com/api/token', {
        method: 'POST',
        headers: {'Content-Type': 'application/x-www-form-urlencoded'},
        body: new URLSearchParams({
            client_id: cfg().clientId,
            grant_type: 'authorization_code',
            code,
            redirect_uri: cfg().redirect,
            code_verifier: sessionStorage.hsp
        })
    });
    if (!response.ok) throw Error(await response.text());
    storeTokens(await response.json());
    history.replaceState({}, '', cfg().redirect);
}

async function refreshToken() {
    if (!state.refreshToken) return false;
    const response = await fetch('https://accounts.spotify.com/api/token', {
        method: 'POST',
        headers: {'Content-Type': 'application/x-www-form-urlencoded'},
        body: new URLSearchParams({
            grant_type: 'refresh_token',
            refresh_token: state.refreshToken,
            client_id: cfg().clientId
        })
    });
    if (!response.ok) return false;
    storeTokens(await response.json());
    return true;
}

async function restoreToken() {
    const saved = JSON.parse(localStorage.hsTokens || 'null');
    if (!saved) return false;
    state.token = saved.token;
    state.refreshToken = saved.refresh;
    state.expiresAt = saved.expires;
    if (Date.now() > state.expiresAt - 60000) await refreshToken();
    return true;
}

async function api(url, options = {}) {
    if (Date.now() > state.expiresAt - 60000) await refreshToken();
    options.headers = {...(options.headers || {}), Authorization: `Bearer ${state.token}`};
    const response = await fetch(url, options);
    if (response.status === 204) return null;
    if (!response.ok) throw Error(`Spotify ${response.status}: ${await response.text()}`);
    return response.json();
}

function answerKey() {
    return `hsFasit:${cfg().playlistId}`;
}

function answerCache() {
    return JSON.parse(localStorage.getItem(answerKey()) || '{}');
}

function saveAnswerCache(cache) {
    localStorage.setItem(answerKey(), JSON.stringify(cache));
}

function forbiddenVersion(song) {
    return /\b(live|acoustic|unplugged|karaoke|tribute|cover|demo|re-record(?:ed)?|rerecord(?:ed)?|instrumental)\b/i
        .test(`${song.name} ${song.album}`);
}

function cleanTitle(value) {
    return (value || '')
        .replace(/[\[(].*?(remaster(?:ed)?|digital remaster|anniversary|deluxe|reissue|radio edit|single edit|album version|mono|stereo|version).*?[\])]/ig, ' ')
        .replace(/\s*[-–—]\s*(?:\d{4}\s*)?(?:digital\s*)?remaster(?:ed)?.*$/ig, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function normalize(value) {
    return (value || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9æøå]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function similarity(a, b) {
    a = normalize(cleanTitle(a));
    b = normalize(cleanTitle(b));
    if (a === b) return 1;
    const setA = new Set(a.split(' '));
    const setB = new Set(b.split(' '));
    const intersection = [...setA].filter(word => setB.has(word)).length;
    return intersection / new Set([...setA, ...setB]).size;
}

function playableSongs() {
    return state.songs.filter(song => ['approved', 'manual'].includes(song.status) && !forbiddenVersion(song));
}

async function loadPlaylist() {
    state.songs = [];
    let url = `https://api.spotify.com/v1/playlists/${cfg().playlistId}/tracks?limit=100&market=from_token`;
    while (url) {
        const data = await api(url);
        for (const row of data.items) {
            const track = row.track;
            if (!track?.uri || !track.artists?.length) continue;
            const year = parseInt((track.album.release_date || '').slice(0, 4));
            if (!year) continue;
            const unsuitable = forbiddenVersion({name: track.name, album: track.album.name});
            state.songs.push({
                uri: track.uri,
                name: track.name,
                displayTitle: cleanTitle(track.name),
                artist: track.artists.map(artist => artist.name).join(', '),
                artistIds: track.artists.map(artist => artist.id),
                mainArtist: track.artists[0].name,
                album: track.album.name,
                isrc: track.external_ids?.isrc || '',
                year,
                spotifyYear: year,
                duration: track.duration_ms || 0,
                image: track.album.images?.[1]?.url || track.album.images?.[0]?.url || '',
                status: unsuitable ? 'excluded' : 'unchecked',
                note: unsuitable ? 'Uegnet versjon' : 'Ikke kontrollert'
            });
        }
        url = data.next;
    }
    const cache = answerCache();
    state.songs.forEach(song => cache[song.uri] && Object.assign(song, cache[song.uri]));
    state.unused = playableSongs();
    initializeOriginalGame();
    updateRoundHeader();
    renderAudit();
    timeline();
    controls();
    toast(`${state.songs.length} låter lastet`);
}

function sameArtistSet(song, candidate) {
    const expected = new Set(song.artistIds || []);
    const actual = new Set((candidate.artists || []).map(artist => artist.id));
    return expected.size === actual.size && [...expected].every(id => actual.has(id));
}

function candidateIsStrong(song, candidate) {
    const durationGap = Math.abs((candidate.duration_ms || 0) - song.duration);
    const sameIsrc = Boolean(song.isrc && candidate.external_ids?.isrc === song.isrc);
    return sameArtistSet(song, candidate)
        && similarity(song.name, candidate.name) >= 0.92
        && (sameIsrc || durationGap <= 3500)
        && !forbiddenVersion({name: candidate.name, album: candidate.album?.name || ''});
}

async function searchOriginal(song) {
    const query = `track:${cleanTitle(song.name)} artist:${song.mainArtist}`;
    const data = await api(`https://api.spotify.com/v1/search?type=track&limit=50&market=from_token&q=${encodeURIComponent(query)}`);
    return (data.tracks?.items || [])
        .filter(candidate => candidateIsStrong(song, candidate))
        .map(candidate => ({
            year: parseInt((candidate.album?.release_date || '').slice(0, 4)),
            sameIsrc: Boolean(song.isrc && candidate.external_ids?.isrc === song.isrc),
            durationGap: Math.abs((candidate.duration_ms || 0) - song.duration)
        }))
        .filter(candidate => candidate.year)
        .sort((a, b) => a.year - b.year);
}

async function runAudit() {
    if (state.auditing) return;
    state.auditing = true;
    $('#runAudit').disabled = true;
    $('#progress').classList.remove('hidden');
    try {
        for (let index = 0; index < state.songs.length; index++) {
            const song = state.songs[index];
            $('#progressText').textContent = `Kontrollerer ${index + 1} av ${state.songs.length}: ${song.name}`;
            $('#progress span').style.width = `${((index + 1) / state.songs.length) * 100}%`;
            if (!forbiddenVersion(song)) {
                try {
                    const candidates = await searchOriginal(song);
                    const earliest = candidates[0];
                    if (!earliest) {
                        song.year = song.spotifyYear;
                        song.status = 'review';
                        song.note = 'Ingen sikker alternativ utgave funnet – kontroller manuelt';
                    } else if (earliest.year === song.spotifyYear) {
                        song.year = song.spotifyYear;
                        song.status = 'approved';
                        song.note = 'Ingen eldre sikker utgave funnet';
                    } else if (earliest.year < song.spotifyYear && (earliest.sameIsrc || earliest.durationGap <= 1500)) {
                        song.year = earliest.year;
                        song.status = 'review';
                        song.note = `Sterkt eldre treff fra ${earliest.year} – kontroller manuelt`;
                    } else {
                        song.year = song.spotifyYear;
                        song.status = 'review';
                        song.note = 'Eldre treff avvist: ikke samme ISRC eller tilstrekkelig lik varighet';
                    }
                } catch (error) {
                    song.year = song.spotifyYear;
                    song.status = 'review';
                    song.note = `Automatisk søk feilet: ${error.message}`;
                }
            }
            const cache = answerCache();
            cache[song.uri] = {year: song.year, displayTitle: song.displayTitle, status: song.status, note: song.note};
            saveAnswerCache(cache);
            renderAudit();
            await sleep(100);
        }
        state.unused = playableSongs();
        updateRoundHeader();
        $('#progressText').textContent = `Kontroll ferdig. ${state.unused.length} låter er godkjent.`;
        toast('Automatisk kontroll er ferdig.');
    } finally {
        state.auditing = false;
        $('#runAudit').disabled = false;
        setTimeout(() => $('#progress').classList.add('hidden'), 800);
    }
}

const statusNo = {
    approved: 'Godkjent',
    manual: 'Manuelt godkjent',
    review: 'Må kontrolleres',
    excluded: 'Utelatt',
    unchecked: 'Ikke kontrollert'
};

function renderAudit() {
    const counts = {approved: 0, manual: 0, review: 0, excluded: 0, unchecked: 0};
    state.songs.forEach(song => counts[song.status]++);
    $('#summary').innerHTML = Object.entries(counts).map(([key, value]) => `<div class="stat"><b>${value}</b>${statusNo[key]}</div>`).join('');
    const box = $('#audit');
    box.innerHTML = '';
    const order = {review: 0, unchecked: 1, excluded: 2, manual: 3, approved: 4};
    [...state.songs].sort((a, b) => order[a.status] - order[b.status]).forEach(song => {
        const row = document.createElement('div');
        row.className = 'row';
        row.innerHTML = `<img src="${song.image}"><div class="track-meta"><strong class="track-name">${escapeHtml(song.name)}</strong><span class="track-sub">${escapeHtml(song.artist)} · ${escapeHtml(song.note)}</span><br><span class="badge">${statusNo[song.status]}</span></div><input class="title" value="${escapeHtml(song.displayTitle)}"><input class="yr" type="number" value="${song.year}"><div><button class="ok">Godkjenn</button><button class="exclude">Utelat</button></div>`;
        row.querySelector('.ok').onclick = () => {
            song.displayTitle = row.querySelector('.title').value;
            song.year = +row.querySelector('.yr').value;
            song.status = 'manual';
            song.note = 'Manuelt godkjent';
            const cache = answerCache();
            cache[song.uri] = {year: song.year, displayTitle: song.displayTitle, status: song.status, note: song.note};
            saveAnswerCache(cache);
            state.unused = playableSongs();
            updateRoundHeader();
            renderAudit();
        };
        row.querySelector('.exclude').onclick = () => {
            song.status = 'excluded';
            song.note = 'Manuelt utelatt';
            const cache = answerCache();
            cache[song.uri] = {year: song.year, displayTitle: song.displayTitle, status: song.status, note: song.note};
            saveAnswerCache(cache);
            state.unused = playableSongs();
            updateRoundHeader();
            renderAudit();
        };
        box.append(row);
    });
}

async function fadeTo(targetVolume, duration = 900) {
    if (!state.player) return;
    const generation = ++state.fadeGeneration;
    const startVolume = Math.max(0, Math.min(1, state.volume));
    const target = Math.max(0, Math.min(1, targetVolume));
    if (duration <= 0 || Math.abs(startVolume - target) < 0.001) {
        await state.player.setVolume(target);
        state.volume = target;
        return;
    }
    const stepDuration = 40;
    const steps = Math.max(1, Math.round(duration / stepDuration));
    for (let step = 1; step <= steps; step++) {
        if (generation !== state.fadeGeneration) return;
        const progress = step / steps;
        const eased = progress * progress * (3 - 2 * progress);
        const volume = startVolume + (target - startVolume) * eased;
        await state.player.setVolume(volume);
        state.volume = volume;
        await sleep(stepDuration);
    }
    if (generation === state.fadeGeneration) {
        await state.player.setVolume(target);
        state.volume = target;
    }
}

function remainingCount() {
    return state.unused.length;
}

function updateRoundHeader() {
    if (state.finished) {
        $('#round').textContent = 'SPILLET ER FERDIG';
        return;
    }
    if (!state.round) {
        $('#round').textContent = `KLAR · ${remainingCount()} LÅTER`;
        return;
    }
    $('#round').textContent = `RUNDE ${state.round} · ${remainingCount()} IGJEN`;
}

function controls() {
    const original = cfg().mode === 'original';
    $('#start').disabled = !state.roundReady || state.roundStarted;
    $('#play').disabled = !state.roundStarted;
    $('#backgroundVolume').disabled = !state.roundStarted;
    $('#reveal').disabled = !state.roundStarted || state.answerShown || (original && state.guessYear === null);
    $('#next').disabled = original || state.finished || !state.current || state.nextTransition;
    $('#resolveRound').disabled = !original || !state.decisionPending;
}

async function prepare() {
    if (state.songs.some(song => song.status === 'unchecked')) {
        toast('Kjør automatisk kontroll først', true);
        return false;
    }
    if (!state.unused.length) {
        state.unused = playableSongs().filter(song => !state.revealed.some(revealed => revealed.uri === song.uri));
    }
    if (!state.unused.length) {
        finishGame();
        return false;
    }
    state.current = state.unused.splice(Math.floor(Math.random() * state.unused.length), 1)[0];
    state.round++;
    state.roundReady = true;
    state.roundStarted = false;
    state.answerShown = false;
    state.backgroundMode = false;
    state.guessYear = null;
    state.placementCorrect = null;
    state.decisionPending = false;
    $('#originalDecision').classList.toggle('hidden', cfg().mode !== 'original');
    $('#preAnswerGuess').classList.remove('hidden');
    $('#guessResult').className = 'guess-result';
    $('#guessResult').textContent = 'Klikk på tidslinjen for å markere lagets plassering.';
    $('#roundPoints').classList.add('hidden');
    $('#resolveRound').classList.add('hidden');
    $('#exactYearGuess').value = '';
    $('#artistCorrect').checked = false;
    $('#titleCorrect').checked = false;
    updateBonusRuleHint();
    updateRoundHeader();
    $('#clock').classList.add('clock-hidden');
    $('#answer').classList.add('hidden');
    $('#mystery').classList.remove('hidden');
    $('#status').textContent = cfg().mode === 'original' ? `${activeTeam().name} gjør seg klar og plasserer kortet.` : 'Gjør dere klare.';
    $('#next').innerHTML = '<i class="fas fa-step-forward"></i>Neste låt';
    controls();
    return true;
}

async function startRound() {
    if (!state.roundReady || !state.current || !state.deviceId) return;
    state.roundReady = false;
    state.roundStarted = true;
    state.backgroundMode = false;
    state.fadeGeneration++;
    await state.player.setVolume(0);
    state.volume = 0;
    await api(`https://api.spotify.com/v1/me/player/play?device_id=${state.deviceId}`, {
        method: 'PUT',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({uris: [state.current.uri]})
    });
    $('#clock').classList.remove('clock-hidden');
    $('#status').textContent = cfg().mode === 'original' ? 'Aktivt bord plasserer kortet på tidslinjen.' : 'Alle bord gjetter og plasserer samtidig.';
    $('#backgroundVolume span').textContent = 'Bakgrunnsvolum';
    $('#backgroundVolume i').className = 'fas fa-volume-down';
    controls();
    await sleep(120);
    await fadeTo(1, 1000);
}

function reveal() {
    if (!state.roundStarted || state.answerShown) return;
    if (cfg().mode === 'original' && state.guessYear === null) {
        toast('Marker først lagets plassering på tidslinjen.', true);
        return;
    }
    state.answerShown = true;
    $('#mystery').classList.add('hidden');
    $('#answer').classList.remove('hidden');
    $('#cover').src = state.current.image;
    $('#answerYear').textContent = state.current.year;
    $('#answerTitle').textContent = state.current.displayTitle;
    $('#answerArtist').textContent = state.current.artist;
    $('#answerAlbum').textContent = state.current.album;

    if (cfg().mode === 'original') {
        state.placementCorrect = checkPlacement(activeTeam(), state.guessYear, state.current.year);
        state.decisionPending = true;
        const result = $('#guessResult');
        result.className = `guess-result ${state.placementCorrect ? 'correct' : 'wrong'}`;
        result.textContent = state.placementCorrect
            ? `Riktig plassert! ${state.current.year} passer i valgt intervall.`
            : `Feil plassert. Låten er fra ${state.current.year} og går i skrotebunken.`;
        $('#originalDecision').classList.remove('hidden');
        $('#preAnswerGuess').classList.add('hidden');
        updateRoundPointsPreview();
        $('#roundPoints').classList.remove('hidden');
        $('#resolveRound').classList.remove('hidden');
    } else {
        if (!state.revealed.some(song => song.uri === state.current.uri)) state.revealed.push(state.current);
        timeline();
        historyList();
    }
    controls();
}

async function nextRound() {
    if (state.nextTransition) return;
    state.nextTransition = true;
    controls();
    try {
        if (!state.answerShown && state.roundStarted) {
            reveal();
            for (let seconds = 4; seconds > 0; seconds--) {
                $('#next').innerHTML = `<i class="fas fa-hourglass-half"></i>Neste låt om ${seconds}`;
                await sleep(1000);
            }
        }
        if (state.roundStarted) await fadeTo(0, 900);
        try { await state.player?.pause(); } catch (error) { console.warn(error); }
        state.isPlaying = false;
        state.roundStarted = false;
        state.backgroundMode = false;
        const ready = await prepare();
        if (ready) await startRound();
    } catch (error) {
        toast(`Kunne ikke starte neste låt: ${error.message}`, true);
    } finally {
        state.nextTransition = false;
        if (!state.finished) $('#next').innerHTML = '<i class="fas fa-step-forward"></i>Neste låt';
        controls();
    }
}

function finishGame() {
    state.finished = true;
    state.roundReady = false;
    state.roundStarted = false;
    $('#round').textContent = 'SPILLET ER FERDIG';
    $('#status').textContent = 'Ingen flere godkjente låter.';
    $('#next').innerHTML = '<i class="fas fa-flag-checkered"></i>Ingen låter igjen';
    $('#clock').classList.add('clock-hidden');
    controls();
}

async function toggleBackgroundVolume() {
    if (!state.player || !state.roundStarted) return;
    const button = $('#backgroundVolume');
    button.disabled = true;
    try {
        state.backgroundMode = !state.backgroundMode;
        await fadeTo(state.backgroundMode ? cfg().background : 1, 700);
        $('#backgroundVolume span').textContent = state.backgroundMode ? 'Fullt volum' : 'Bakgrunnsvolum';
        $('#backgroundVolume i').className = state.backgroundMode ? 'fas fa-volume-up' : 'fas fa-volume-down';
    } catch (error) {
        toast(`Kunne ikke endre volum: ${error.message}`, true);
    } finally {
        button.disabled = false;
    }
}

function timeline() {
    const config = cfg();
    const element = $('#timeline');
    element.querySelectorAll('.tick,.marker,.timeline-callout,.guess-marker').forEach(item => item.remove());
    const span = Math.max(1, config.max - config.min);
    for (let year = Math.ceil(config.min / 10) * 10; year <= config.max; year += 10) {
        const tick = document.createElement('div');
        tick.className = 'tick';
        tick.style.left = `${2 + ((year - config.min) / span) * 96}%`;
        tick.innerHTML = `<span>${year}</span>`;
        element.append(tick);
    }
    const songs = cfg().mode === 'original' ? activeTeam().cards : state.revealed;
    [...songs].sort((a,b)=>a.year-b.year).forEach((song,index) => {
        const x = Math.max(2, Math.min(98, 2 + ((song.year - config.min) / span) * 96));
        const marker = document.createElement('div');
        marker.className = `marker ${cfg().mode === 'original' ? 'team-card' : ''}`;
        marker.style.left = `${x}%`;
        marker.style.top = index % 3 === 0 ? '3px' : index % 3 === 1 ? '119px' : '151px';
        marker.innerHTML = `<img src="${song.image}" alt=""><span class="marker-year">${song.year}</span>`;
        marker.title = `${song.displayTitle} – ${song.artist}`;
        element.append(marker);
    });
    if (cfg().mode === 'original' && state.guessYear !== null && state.roundStarted) {
        const guess = document.createElement('div');
        guess.className = 'guess-marker';
        guess.style.left = `${Math.max(2, Math.min(98, 2 + ((state.guessYear - config.min) / span) * 96))}%`;
        guess.title = `Gjettet plassering: ${state.guessYear}`;
        element.append(guess);
    }
    $('#timelineTitle').textContent = cfg().mode === 'original' ? `${activeTeam().name.toUpperCase()} SIN TIDSLINJE` : 'TIDSLINJE';
    $('#timelineHint').textContent = cfg().mode === 'original' && state.roundStarted && !state.answerShown ? 'Klikk for å markere plassering' : '';
}

function historyList() {
    const items = cfg().mode === 'original' ? state.gameLog : state.revealed;
    $('#history').innerHTML = items.length
        ? [...items].reverse().map(item => {
            const song = item.song || item;
            const outcome = item.outcome || 'correct';
            return `<div class="hist-item"><img src="${song.image}" alt=""><div class="history-year">${song.year}</div><div class="history-details"><strong>${escapeHtml(song.displayTitle)}</strong><small>${escapeHtml(song.artist)}</small>${item.teamName ? `<span class="history-team">${escapeHtml(item.teamName)}</span><span class="history-outcome ${outcome}">${outcome === 'correct' ? 'Riktig plassert' : 'Feil plassert'}</span>` : ''}</div></div>`;
        }).join('')
        : '<div class="empty">Ingen avspilte låter ennå.</div>';
}

function formatTime(milliseconds) {
    const seconds = Math.max(0, Math.floor(milliseconds / 1000));
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function updateClock() {
    if (!state.roundStarted) return;
    let position = state.basePosition;
    if (state.isPlaying) position += Date.now() - state.baseTimestamp;
    $('#clock').textContent = formatTime(position);
}

let snowLoaded = false;
function applyTheme() {
    document.body.dataset.theme = cfg().theme;
    if (cfg().theme === 'christmas' && !snowLoaded) {
        snowLoaded = true;
        const script = document.createElement('script');
        script.src = 'snow.js';
        document.body.append(script);
    }
}

function updateMode() {
    $('#modeLabel').textContent = cfg().mode === 'original' ? 'ORIGINAL HITSTER' : 'ALLE SKAL MED';
}

function archivePreviousScannedSong(nextUri) {
    const previous = state.current;
    if (!previous || previous.uri === nextUri) return;

    /* Et nytt fysisk kort betyr at forrige runde er avsluttet.
       Legg derfor forrige låt i historikk og tidslinje før current byttes. */
    if (cfg().mode === 'original') {
        if (state.decisionPending) toast('Avgjør forrige runde før neste kort skannes.', true);
        return;
    }
    if (!state.revealed.some(song => song.uri === previous.uri)) state.revealed.push(previous);
    state.answerShown = true;
    timeline();
    historyList();
}

function handleExternallySelectedTrack(playerState) {
    const uri = playerState?.track_window?.current_track?.uri;
    if (!uri) return;

    const song = state.songs.find(candidate => candidate.uri === uri);
    if (!song || state.current?.uri === uri) return;

    archivePreviousScannedSong(uri);

    state.current = song;
    state.unused = state.unused.filter(candidate => candidate.uri !== uri);
    state.round++;
    state.roundReady = false;
    state.roundStarted = true;
    state.answerShown = false;
    state.finished = false;
    state.backgroundMode = false;
    state.basePosition = playerState.position || 0;
    state.baseTimestamp = Date.now();
    state.isPlaying = !playerState.paused;

    updateRoundHeader();
    $('#clock').textContent = formatTime(state.basePosition);
    $('#clock').classList.remove('clock-hidden');
    $('#answer').classList.add('hidden');
    $('#mystery').classList.remove('hidden');
    $('#status').textContent = cfg().mode === 'original'
        ? 'Kortet er skannet. Aktivt bord plasserer kortet.'
        : 'Kortet er skannet. Alle bord gjetter samtidig.';
    $('#next').innerHTML = '<i class="fas fa-step-forward"></i>Neste låt';
    controls();
}

function initPlayer() {
    state.player = new Spotify.Player({
        name: 'Andys Hitster',
        getOAuthToken: async callback => {
            if (Date.now() > state.expiresAt - 60000) await refreshToken();
            callback(state.token);
        },
        volume: 1
    });
    state.player.addListener('ready', async ({device_id}) => {
        state.deviceId = device_id;
        await api('https://api.spotify.com/v1/me/player', {
            method: 'PUT',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({device_ids: [device_id], play: false})
        });
        await loadPlaylist();
    });
    state.player.addListener('player_state_changed', playerState => {
        if (!playerState) return;
        handleExternallySelectedTrack(playerState);
        state.basePosition = playerState.position || 0;
        state.baseTimestamp = Date.now();
        state.isPlaying = !playerState.paused;
        $('#disc').classList.toggle('playing', state.isPlaying);
        document.body.classList.toggle('is-playing', state.isPlaying);
        $('#play i').className = state.isPlaying ? 'fas fa-pause' : 'fas fa-play';
        $('#play span').textContent = state.isPlaying ? 'Pause' : 'Spill';
        updateClock();
    });
    state.player.connect();
    clearInterval(state.timerId);
    state.timerId = setInterval(updateClock, 250);
}

async function getPlaylistMetadata(id) {
    return api(`https://api.spotify.com/v1/playlists/${encodeURIComponent(id)}?fields=id,name,owner(display_name),tracks(total)`);
}

function updatePlaylistInfo() {
    const select = $('#playlistSelect');
    const info = $('#playlistInfo');
    if (!select || !info) return;
    const option = select.options[select.selectedIndex];
    if (!option) { info.textContent = ''; return; }
    if (option.dataset.error) {
        info.textContent = 'Kunne ikke hente spillelisten. Kontroller tilgang og ID.';
        return;
    }
    const parts = [];
    if (option.dataset.owner) parts.push(`Eier: ${option.dataset.owner}`);
    if (option.dataset.total) parts.push(`${option.dataset.total} spor`);
    info.textContent = parts.join(' · ');
}

function loadPlaylistSettings(id) {
    const saved = playlistConfig(id);
    $('#theme').value = saved.theme || 'normal';
    $('#gameMode').value = saved.mode || 'all';
    $('#backgroundLevel').value = saved.background || 18;
    $('#minYear').value = saved.min || 1950;
    $('#maxYear').value = saved.max || 2026;
    $('#teamCount').value = saved.teamCount || 4;
    renderTeamNameInputs(saved.teamNames || ['Lag 1','Lag 2','Lag 3','Lag 4']);
    $('#victoryTarget').value = saved.victoryTarget || 8;
    $('#bonusMode').value = saved.bonusMode || 'either';
    $('#bonusRequiresPlacement').checked = saved.bonusRequiresPlacement !== false;
    toggleOriginalSettings();
}

async function populatePlaylistSelect() {
    const select = $('#playlistSelect');
    if (!select) return;
    const previouslySelected = localStorage.hsPlaylist || PREDEFINED_PLAYLISTS[0].id;
    select.innerHTML = '';
    for (const playlist of PREDEFINED_PLAYLISTS) {
        const option = document.createElement('option');
        option.value = playlist.id;
        option.textContent = `${playlist.fallbackName} – laster …`;
        select.append(option);
        try {
            const metadata = await getPlaylistMetadata(playlist.id);
            option.textContent = metadata.name || playlist.fallbackName;
            option.dataset.owner = metadata.owner?.display_name || '';
            option.dataset.total = String(metadata.tracks?.total || 0);
        } catch (error) {
            option.textContent = `${playlist.fallbackName} (${playlist.id})`;
            option.dataset.error = error.message;
        }
    }
    select.value = PREDEFINED_PLAYLISTS.some(p => p.id === previouslySelected)
        ? previouslySelected : PREDEFINED_PLAYLISTS[0].id;
    loadPlaylistSettings(select.value);
    updatePlaylistInfo();
}

async function openSettings() {
    $('#settingsModal').classList.remove('hidden');
    $('#clientId').value = localStorage.hsClient || $('#clientId').value;
    $('#redirect').textContent = location.origin + location.pathname;
    await populatePlaylistSelect();
}

function saveSettings() {
    const id = $('#playlistSelect').value;
    if (!id) return toast('Velg en Spotify-spilleliste.', true);
    localStorage.hsClient = $('#clientId').value.trim();
    localStorage.hsPlaylist = id;
    const oldConfig = playlistConfig(id);
    const newConfig = {
        theme: $('#theme').value,
        mode: $('#gameMode').value,
        background: $('#backgroundLevel').value,
        min: $('#minYear').value,
        max: $('#maxYear').value,
        teamCount: +$('#teamCount').value,
        teamNames: [...document.querySelectorAll('.team-name-input')].map(input => input.value.trim()).filter(Boolean),
        victoryTarget: +$('#victoryTarget').value,
        bonusMode: $('#bonusMode').value,
        bonusRequiresPlacement: $('#bonusRequiresPlacement').checked
    };
    const teamRulesChanged = oldConfig.mode !== newConfig.mode
        || +(oldConfig.teamCount || 4) !== newConfig.teamCount
        || JSON.stringify(oldConfig.teamNames || []) !== JSON.stringify(newConfig.teamNames)
        || +(oldConfig.victoryTarget || 8) !== newConfig.victoryTarget
        || (oldConfig.bonusMode || 'either') !== newConfig.bonusMode
        || (oldConfig.bonusRequiresPlacement !== false) !== newConfig.bonusRequiresPlacement;
    localStorage.setItem(playlistKey(id), JSON.stringify(newConfig));
    if (teamRulesChanged) localStorage.removeItem(`hsGameSession:${id}`);
    applyTheme();
    updateMode();
    $('#settingsModal').classList.add('hidden');
    if (state.token) location.reload();
    else login();
}

$('#home').onclick = () => location.href = 'index.html';
$('#settings').onclick = openSettings;
$('#closeSettings').onclick = () => $('#settingsModal').classList.add('hidden');
$('#saveSettings').onclick = saveSettings;
$('#playlistSelect').onchange = event => { updatePlaylistInfo(); loadPlaylistSettings(event.target.value); };
$('#gameMode').onchange = toggleOriginalSettings;
$('#bonusMode').onchange = updateBonusRuleHint;
$('#bonusRequiresPlacement').onchange = updateBonusRuleHint;
$('#teamCount').oninput = () => renderTeamNameInputs([...document.querySelectorAll('.team-name-input')].map(input => input.value));
$('#timeline').onclick = handleTimelineClick;
$('#resolveRound').onclick = resolveOriginalRound;
$('#logout').onclick = () => { localStorage.removeItem('hsTokens'); location.reload(); };
$('#auditBtn').onclick = () => { $('#auditModal').classList.remove('hidden'); renderAudit(); };
$('#closeAudit').onclick = () => $('#auditModal').classList.add('hidden');
$('#runAudit').onclick = runAudit;
$('#clearBtn').onclick = () => { localStorage.removeItem(answerKey()); location.reload(); };
$('#new').onclick = prepare;
$('#start').onclick = startRound;
$('#play').onclick = () => state.roundStarted && state.player?.togglePlay();
$('#backgroundVolume').onclick = toggleBackgroundVolume;
$('#reveal').onclick = reveal;
$('#next').onclick = nextRound;
$('#reset').onclick = () => { if(confirm('Nullstille hele spillet, lagpoeng og tidslinjer?')) { localStorage.removeItem(gameSessionKey()); location.reload(); } };

(async () => {
    try {
        applyTheme();
        updateMode();
        document.body.classList.toggle('original-mode', cfg().mode === 'original');
        controls();
        const query = new URLSearchParams(location.search);
        if (query.get('code')) {
            if (query.get('state') !== sessionStorage.hss) throw Error('Ugyldig state');
            await exchangeCode(query.get('code'));
        }
        await restoreToken();
        if (state.token && window.Spotify) initPlayer();
        else openSettings();
    } catch (error) {
        toast(error.message, true);
    }
})();

window.onSpotifyWebPlaybackSDKReady = () => {
    if (state.token) initPlayer();
};

function gameSessionKey() { return `hsGameSession:${cfg().playlistId}`; }
function activeTeam() { return state.teams[state.activeTeamIndex] || {id:'team-1',name:'Lag 1',score:0,cards:[]}; }
function renderTeamNameInputs(existing = []) {
    const count = Math.max(2, Math.min(8, +$('#teamCount').value || 4));
    const box = $('#teamNames'); box.innerHTML = '';
    for (let i=0;i<count;i++) { const input=document.createElement('input'); input.className='team-name-input'; input.value=existing[i]||`Lag ${i+1}`; input.placeholder=`Lag ${i+1}`; box.append(input); }
}
function toggleOriginalSettings() { $('#originalSettings').classList.toggle('hidden', $('#gameMode').value !== 'original'); }
function initializeOriginalGame() {
    document.body.classList.toggle('original-mode', cfg().mode === 'original');
    if (cfg().mode !== 'original') { $('#activeTeamBanner').classList.add('hidden'); $('#teamOverview').classList.add('hidden'); $('#history').classList.remove('hidden'); $('#sidePanelTitle').textContent='AVSPILTE LÅTER'; return; }
    const saved=JSON.parse(localStorage.getItem(gameSessionKey())||'null');
    if(saved?.teams?.length){state.teams=saved.teams;state.activeTeamIndex=saved.activeTeamIndex||0;state.gameLog=saved.gameLog||[];state.winnerTeamId=saved.winnerTeamId||null;}
    else{const c=cfg();state.teams=Array.from({length:c.teamCount},(_,i)=>({id:`team-${i+1}`,name:c.teamNames[i]||`Lag ${i+1}`,score:0,cards:[],bonusPoints:0}));state.activeTeamIndex=0;state.gameLog=[];state.winnerTeamId=null;saveGameSession();}
    $('#activeTeamBanner').classList.remove('hidden'); $('#teamOverview').classList.remove('hidden'); $('#history').classList.remove('hidden'); $('#sidePanelTitle').textContent='LAG OG AVSPILTE'; renderOriginalUI();
}
function saveGameSession(){if(cfg().mode!=='original')return;localStorage.setItem(gameSessionKey(),JSON.stringify({teams:state.teams,activeTeamIndex:state.activeTeamIndex,gameLog:state.gameLog,winnerTeamId:state.winnerTeamId}))}
function renderOriginalUI(){if(cfg().mode!=='original')return;const team=activeTeam();$('#activeTeamBanner').textContent=state.winnerTeamId?`${state.teams.find(t=>t.id===state.winnerTeamId)?.name} HAR VUNNET!`:`${team.name.toUpperCase()} SIN TUR`;$('#teamOverview').innerHTML=state.teams.map((t,i)=>`<div class="team-row ${i===state.activeTeamIndex?'active':''} ${t.id===state.winnerTeamId?'winner':''}"><span class="team-name">${escapeHtml(t.name)}</span><span class="team-score">${t.score}/${cfg().victoryTarget}</span><span class="team-cards">${t.cards.length} kort · ${t.bonusPoints||0} bonuspoeng</span></div>`).join(''); timeline(); historyList();}
function handleTimelineClick(event){if(cfg().mode!=='original'||!state.roundStarted||state.answerShown)return;const rect=$('#timeline').getBoundingClientRect();const ratio=Math.max(0,Math.min(1,(event.clientX-rect.left)/rect.width));state.guessYear=Math.round(cfg().min+ratio*(cfg().max-cfg().min));$('#guessResult').className='guess-result';$('#guessResult').textContent=`Valgt plassering: omtrent ${state.guessYear}. Trykk Vis fasit når laget har bestemt seg.`;timeline();controls();}
function checkPlacement(team,guessYear,actualYear){if(!team.cards.length)return true;const years=team.cards.map(c=>c.year).sort((a,b)=>a-b);let lower=-Infinity,upper=Infinity;for(const year of years){if(year<=guessYear)lower=Math.max(lower,year);if(year>guessYear){upper=year;break;}}return actualYear>=lower&&actualYear<=upper;}
function exactYearCorrect() {
    const guessed = Number($('#exactYearGuess').value);
    return Number.isFinite(guessed) && guessed === state.current?.year;
}

function artistTitleCorrect() {
    return $('#artistCorrect').checked && $('#titleCorrect').checked;
}

function calculateRoundPoints() {
    const placement = Boolean(state.placementCorrect);
    const exact = exactYearCorrect();
    const artistTitle = artistTitleCorrect();
    const mode = cfg().bonusMode;
    const bonusAllowed = placement || !cfg().bonusRequiresPlacement;
    let bonus = 0;
    let bonusReason = '';

    if (bonusAllowed) {
        if (mode === 'either' && (exact || artistTitle)) {
            bonus = 1;
            bonusReason = exact && artistTitle ? 'Eksakt år og artist+tittel (maks +1)' : exact ? 'Eksakt år' : 'Riktig artist og tittel';
        } else if (mode === 'exact' && exact) {
            bonus = 1;
            bonusReason = 'Eksakt år';
        } else if (mode === 'artistTitle' && artistTitle) {
            bonus = 1;
            bonusReason = 'Riktig artist og tittel';
        } else if (mode === 'stacked') {
            bonus = (exact ? 1 : 0) + (artistTitle ? 1 : 0);
            bonusReason = [exact ? 'eksakt år' : '', artistTitle ? 'artist+tittel' : ''].filter(Boolean).join(' og ');
        }
    }

    return {
        placement,
        exact,
        artistTitle,
        base: placement ? 1 : 0,
        bonus,
        total: (placement ? 1 : 0) + bonus,
        bonusReason
    };
}

function updateBonusRuleHint() {
    const hint = $('#bonusRuleHint');
    if (!hint) return;
    const mode = $('#bonusMode')?.value || cfg().bonusMode;
    const labels = {
        either: 'Bonus: +1 for eksakt år eller både artist og tittel. Maks +1.',
        exact: 'Bonus: +1 bare for eksakt år.',
        artistTitle: 'Bonus: +1 bare når både artist og tittel er riktig.',
        stacked: 'Bonus: eksakt år og artist+tittel kan gi +1 hver. Maks +2.',
        none: 'Ingen bonuspoeng.'
    };
    const strict = $('#bonusRequiresPlacement')?.checked ?? cfg().bonusRequiresPlacement;
    hint.textContent = `${labels[mode]} ${strict ? 'Bonus krever riktig plassering.' : 'Bonus kan også gis ved feil plassering.'}`;
}

function updateRoundPointsPreview() {
    const points = calculateRoundPoints();
    const rows = [
        `<span>Plassering</span><strong>${points.placement ? '+1' : '+0'}</strong>`,
        `<span>Eksakt år</span><strong>${points.exact ? 'Ja' : 'Nei'}</strong>`,
        `<span>Artist og tittel</span><strong>${points.artistTitle ? 'Ja' : 'Nei'}</strong>`,
        `<span>Bonus${points.bonusReason ? ` – ${escapeHtml(points.bonusReason)}` : ''}</span><strong>+${points.bonus}</strong>`,
        `<span>Rundepoeng</span><strong>${points.total}</strong>`
    ];
    $('#roundPoints').innerHTML = rows.map(row => `<div>${row}</div>`).join('');
}

function resolveOriginalRound() {
    if (cfg().mode !== 'original' || !state.decisionPending) return;
    const team = activeTeam();
    const points = calculateRoundPoints();

    if (points.placement) {
        team.cards.push({...state.current});
        team.cards.sort((a, b) => a.year - b.year);
    }
    team.score += points.total;
    team.bonusPoints = (team.bonusPoints || 0) + points.bonus;
    state.gameLog.push({
        song: {...state.current},
        teamId: team.id,
        teamName: team.name,
        outcome: points.placement ? 'correct' : 'wrong',
        bonus: points.bonus,
        totalPoints: points.total,
        exactYear: points.exact,
        artistTitle: points.artistTitle,
        guessedYear: Number($('#exactYearGuess').value) || null
    });

    state.decisionPending = false;
    state.revealed.push(state.current);
    saveGameSession();

    if (team.score >= cfg().victoryTarget) {
        state.winnerTeamId = team.id;
        state.finished = true;
        saveGameSession();
        $('#status').textContent = `${team.name} vinner med ${team.score} poeng!`;
        try { state.player?.pause(); } catch {}
    } else {
        state.activeTeamIndex = (state.activeTeamIndex + 1) % state.teams.length;
        saveGameSession();
        $('#status').textContent = `Neste lag: ${activeTeam().name}. Skann et nytt kort.`;
    }

    $('#originalDecision').classList.add('hidden');
    state.roundStarted = false;
    state.answerShown = true;
    state.guessYear = null;
    state.placementCorrect = null;
    renderOriginalUI();
    controls();
}

/* -------------------------------------------------------------------------
 * Utskriftsvennlige Hitster-kort
 * 9 kort per A4. Først QR-sider, deretter speilvendte fasitsider for duplex.
 * QR-adressen forbereder en senere scan.html, men selve skanneren bygges senere.
 * ---------------------------------------------------------------------- */
function stableCardId(uri) {
    let hash = 2166136261;
    for (const char of uri) {
        hash ^= char.charCodeAt(0);
        hash = Math.imul(hash, 16777619);
    }
    return `H${(hash >>> 0).toString(36).toUpperCase().padStart(7, '0').slice(-7)}`;
}

function approvedCardSongs() {
    return state.songs
        .filter(song => ['approved', 'manual'].includes(song.status) && !forbiddenVersion(song))
        .sort((a, b) => a.year - b.year || a.displayTitle.localeCompare(b.displayTitle, 'nb'));
}

function roundedRect(context, x, y, width, height, radius) {
    context.beginPath();
    context.roundRect(x, y, width, height, radius);
}

function wrapCanvasText(context, text, maxWidth, maxLines = 3) {
    const words = String(text || '').split(/\s+/);
    const lines = [];
    let line = '';
    for (const word of words) {
        const candidate = line ? `${line} ${word}` : word;
        if (context.measureText(candidate).width <= maxWidth || !line) line = candidate;
        else { lines.push(line); line = word; if (lines.length === maxLines - 1) break; }
    }
    if (line && lines.length < maxLines) lines.push(line);
    const consumed = lines.join(' ').split(/\s+/).length;
    if (consumed < words.length) {
        let last = lines[lines.length - 1] || '';
        while (last && context.measureText(`${last}…`).width > maxWidth) last = last.slice(0, -1);
        lines[lines.length - 1] = `${last.trim()}…`;
    }
    return lines;
}

async function qrCanvas(value, size = 520) {
    const holder = document.createElement('div');
    holder.style.position = 'fixed';
    holder.style.left = '-10000px';
    holder.style.top = '0';
    document.body.append(holder);
    new QRCode(holder, {text: value, width: size, height: size, correctLevel: QRCode.CorrectLevel.M, colorDark: '#000000', colorLight: '#ffffff'});
    await sleep(30);
    const source = holder.querySelector('canvas') || holder.querySelector('img');
    const canvas = document.createElement('canvas');
    canvas.width = size; canvas.height = size;
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff'; context.fillRect(0, 0, size, size);
    context.drawImage(source, 0, 0, size, size);
    holder.remove();
    return canvas;
}

async function renderQrCard(song, cardId, scanUrl) {
    const canvas = document.createElement('canvas');
    canvas.width = 756; canvas.height = 1056; // 63 x 88 mm at 304.8 dpi
    const context = canvas.getContext('2d');
    context.fillStyle = '#111'; context.fillRect(0, 0, canvas.width, canvas.height);
    context.strokeStyle = '#ffcc00'; context.lineWidth = 12;
    roundedRect(context, 20, 20, 716, 1016, 40); context.stroke();
    context.fillStyle = '#1db954'; context.font = '800 44px Orbitron, sans-serif'; context.textAlign = 'center';
    context.fillText('ANDYS HITSTER', 378, 100);
    const qr = await qrCanvas(scanUrl, 520);
    context.fillStyle = '#fff'; roundedRect(context, 98, 170, 560, 560, 24); context.fill();
    context.drawImage(qr, 118, 190, 520, 520);
    context.fillStyle = '#fff'; context.font = '600 31px Orbitron, sans-serif';
    context.fillText('SKANN FOR Å SPILLE', 378, 805);
    context.fillStyle = '#ffcc00'; context.font = '800 58px Orbitron, sans-serif'; context.fillText(cardId, 378, 892);
    context.fillStyle = '#aaa'; context.font = '24px Orbitron, sans-serif'; context.fillText('Ikke snu kortet før fasiten vises', 378, 965);
    return canvas;
}

function renderAnswerCard(song, cardId) {
    const canvas = document.createElement('canvas');
    canvas.width = 756; canvas.height = 1056;
    const context = canvas.getContext('2d');
    const christmas = cfg().theme === 'christmas';
    context.fillStyle = '#111'; context.fillRect(0, 0, canvas.width, canvas.height);
    const gradient = context.createLinearGradient(0, 0, 0, 1056);
    gradient.addColorStop(0, christmas ? '#b91520' : '#087b36'); gradient.addColorStop(1, '#080808');
    context.fillStyle = gradient; roundedRect(context, 20, 20, 716, 1016, 40); context.fill();
    context.strokeStyle = christmas ? '#ff263d' : '#1db954'; context.lineWidth = 10; roundedRect(context, 20, 20, 716, 1016, 40); context.stroke();
    context.textAlign = 'center'; context.fillStyle = '#ffcc00'; context.font = '800 150px Orbitron, sans-serif'; context.fillText(String(song.year), 378, 265);
    context.fillStyle = '#fff'; context.font = '800 53px Orbitron, sans-serif';
    const titleLines = wrapCanvasText(context, song.displayTitle, 650, 3);
    titleLines.forEach((line, index) => context.fillText(line, 378, 440 + index * 70));
    const artistStart = 440 + titleLines.length * 70 + 54;
    context.fillStyle = '#d7e8dc'; context.font = '600 36px Orbitron, sans-serif';
    wrapCanvasText(context, song.artist, 640, 3).forEach((line, index) => context.fillText(line, 378, artistStart + index * 52));
    context.fillStyle = '#fff'; context.globalAlpha = .65; context.font = '24px Orbitron, sans-serif'; context.fillText(cardId, 378, 965); context.globalAlpha = 1;
    return canvas;
}

function pageSlots(mirror = false) {
    const pageW = 210, pageH = 297, cardW = 63, cardH = 88;
    const gapX = 3.5, gapY = 4.5;
    const totalW = cardW * 3 + gapX * 2, totalH = cardH * 3 + gapY * 2;
    const startX = (pageW - totalW) / 2, startY = (pageH - totalH) / 2;
    const slots = [];
    for (let row = 0; row < 3; row++) for (let column = 0; column < 3; column++) {
        const effectiveColumn = mirror ? 2 - column : column;
        slots.push({x: startX + effectiveColumn * (cardW + gapX), y: startY + row * (cardH + gapY), w: cardW, h: cardH});
    }
    return slots;
}

function loadExternalScript(url, globalTest) {
    return new Promise((resolve, reject) => {
        if (globalTest()) return resolve();
        const existing = document.querySelector(`script[data-library-url="${url}"]`);
        if (existing) {
            existing.addEventListener('load', () => globalTest() ? resolve() : reject(new Error(`Bibliotek lastet, men global variabel mangler: ${url}`)), {once:true});
            existing.addEventListener('error', () => reject(new Error(`Kunne ikke laste ${url}`)), {once:true});
            return;
        }
        const script = document.createElement('script');
        script.src = url;
        script.async = true;
        script.dataset.libraryUrl = url;
        script.onload = () => globalTest() ? resolve() : reject(new Error(`Bibliotek lastet, men global variabel mangler: ${url}`));
        script.onerror = () => reject(new Error(`Kunne ikke laste ${url}`));
        document.head.appendChild(script);
    });
}

async function ensureCardLibraries() {
    if (!window.QRCode) {
        await loadExternalScript(
            'https://cdn.jsdelivr.net/npm/qrcodejs@1.0.0/qrcode.min.js',
            () => Boolean(window.QRCode)
        );
    }
    if (!window.jspdf?.jsPDF) {
        await loadExternalScript(
            'https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js',
            () => Boolean(window.jspdf?.jsPDF)
        );
    }
}

async function generateCardSet() {
    const songs = approvedCardSongs();
    if (!songs.length) return toast('Ingen godkjente låter å lage kort av.', true);
    const button = $('#generateCardsBtn'); button.disabled = true;
    const oldText = button.innerHTML; button.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Lager kort…';
    try {
        await ensureCardLibraries();
        await document.fonts.ready;
        const baseUrl = new URL('scan.html', location.href);
        const cards = songs.map(song => ({song, cardId: stableCardId(song.uri)}));
        const qrImages = [], answerImages = [];
        for (let index = 0; index < cards.length; index++) {
            const item = cards[index];
            const scanUrl = new URL(baseUrl); scanUrl.searchParams.set('card', item.cardId); scanUrl.searchParams.set('playlist', cfg().playlistId);
            button.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Kort ${index + 1}/${cards.length}`;
            qrImages.push((await renderQrCard(item.song, item.cardId, scanUrl.href)).toDataURL('image/png'));
            answerImages.push(renderAnswerCard(item.song, item.cardId).toDataURL('image/png'));
        }
        const {jsPDF} = window.jspdf;
        const pdf = new jsPDF({orientation: 'portrait', unit: 'mm', format: 'a4', compress: true});
        const cardsPerPage = 9, pages = Math.ceil(cards.length / cardsPerPage);
        let first = true;
        /* Hvert ark kommer som et sidepar: QR-forside, deretter speilvendt fasitside.
           Skriv ut tosidig med vending på langside og faktisk størrelse 100 %. */
        for (let page = 0; page < pages; page++) {
            if (!first) pdf.addPage();
            first = false;
            const frontSlots = pageSlots(false);
            for (let i = 0; i < cardsPerPage; i++) {
                const index = page * cardsPerPage + i;
                if (index >= cards.length) break;
                const slot = frontSlots[i];
                pdf.addImage(qrImages[index], 'PNG', slot.x, slot.y, slot.w, slot.h, undefined, 'FAST');
            }
            pdf.addPage();
            const backSlots = pageSlots(true);
            for (let i = 0; i < cardsPerPage; i++) {
                const index = page * cardsPerPage + i;
                if (index >= cards.length) break;
                const slot = backSlots[i];
                pdf.addImage(answerImages[index], 'PNG', slot.x, slot.y, slot.w, slot.h, undefined, 'FAST');
            }
        }
        const safeName = ($('#playlistSelect option:checked')?.textContent || 'hitster').replace(/[^a-z0-9æøå_-]+/gi, '_');
        pdf.save(`hitster-kort_${safeName}.pdf`);
        const manifest = {version: 1, playlistId: cfg().playlistId, generatedAt: new Date().toISOString(), cards: cards.map(({song, cardId}) => ({cardId, spotifyUri: song.uri, year: song.year, title: song.displayTitle, artist: song.artist, image: song.image}))};
        const blob = new Blob([JSON.stringify(manifest, null, 2)], {type: 'application/json'});
        const anchor = document.createElement('a'); anchor.href = URL.createObjectURL(blob); anchor.download = `hitster-kort-${cfg().playlistId}.json`; anchor.click(); setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
        toast(`${cards.length} kort er generert som PDF og manifest.`);
    } catch (error) {
        console.error(error); toast(`Kortgeneratoren feilet: ${error.message}`, true);
    } finally { button.disabled = false; button.innerHTML = oldText; }
}

$('#generateCardsBtn').onclick = generateCardSet;
