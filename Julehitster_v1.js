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
    fadeGeneration: 0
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
    $('#start').disabled = !state.roundReady || state.roundStarted;
    $('#play').disabled = !state.roundStarted;
    $('#backgroundVolume').disabled = !state.roundStarted;
    $('#reveal').disabled = !state.roundStarted || state.answerShown;
    $('#next').disabled = state.finished || !state.current || state.nextTransition;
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
    updateRoundHeader();
    $('#clock').classList.add('clock-hidden');
    $('#answer').classList.add('hidden');
    $('#mystery').classList.remove('hidden');
    $('#status').textContent = 'Gjør dere klare.';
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
    state.answerShown = true;
    if (!state.revealed.some(song => song.uri === state.current.uri)) state.revealed.push(state.current);
    $('#mystery').classList.add('hidden');
    $('#answer').classList.remove('hidden');
    $('#cover').src = state.current.image;
    $('#answerYear').textContent = state.current.year;
    $('#answerTitle').textContent = state.current.displayTitle;
    $('#answerArtist').textContent = state.current.artist;
    $('#answerAlbum').textContent = state.current.album;
    timeline();
    historyList();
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
    element.querySelectorAll('.tick,.marker,.timeline-callout').forEach(item => item.remove());
    const span = Math.max(1, config.max - config.min);
    for (let year = Math.ceil(config.min / 10) * 10; year <= config.max; year += 10) {
        const tick = document.createElement('div');
        tick.className = 'tick';
        tick.style.left = `${2 + ((year - config.min) / span) * 96}%`;
        tick.innerHTML = `<span>${year}</span>`;
        element.append(tick);
    }

    const sorted = [...state.revealed].sort((a, b) => a.year - b.year);
    const recentPositions = [];
    sorted.forEach(song => {
        const x = Math.max(2, Math.min(98, 2 + ((song.year - config.min) / span) * 96));
        const nearby = recentPositions.filter(previous => Math.abs(previous.x - x) < 7);
        const usedLanes = new Set(nearby.map(previous => previous.lane));
        const lane = [0, 1, 2].find(candidate => !usedLanes.has(candidate)) ?? (nearby.length % 3);
        recentPositions.push({x, lane});

        const marker = document.createElement('div');
        marker.className = `marker marker-lane-${lane}`;
        marker.style.left = `${x}%`;
        marker.innerHTML = `<img src="${song.image}" alt=""><span class="marker-year">${song.year}</span>`;
        marker.title = `${song.displayTitle} – ${song.artist}`;
        element.append(marker);

        const callout = document.createElement('div');
        callout.className = `timeline-callout callout-lane-${lane}`;
        callout.style.left = `${x}%`;
        element.append(callout);
    });
}

function historyList() {
    $('#history').innerHTML = state.revealed.length
        ? [...state.revealed].reverse().map(song => `
            <div class="hist-item">
                <img src="${song.image}" alt="">
                <div class="history-year">${song.year}</div>
                <div class="history-details">
                    <strong>${escapeHtml(song.displayTitle)}</strong>
                    <small>${escapeHtml(song.artist)}</small>
                </div>
            </div>`).join('')
        : '<div class="empty">Ingen låter avslørt ennå.</div>';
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
    localStorage.setItem(playlistKey(id), JSON.stringify({
        theme: $('#theme').value,
        mode: $('#gameMode').value,
        background: $('#backgroundLevel').value,
        min: $('#minYear').value,
        max: $('#maxYear').value
    }));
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
$('#reset').onclick = () => location.reload();

(async () => {
    try {
        applyTheme();
        updateMode();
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
