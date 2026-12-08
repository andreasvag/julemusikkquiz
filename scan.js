'use strict';
const $=s=>document.querySelector(s);
const state={token:null,refresh:null,expires:0,card:null,devices:[],quiet:false,currentVolume:1,fadeGeneration:0,transitioning:false,scanner:null,scanning:false,cardId:'',playlistId:''};
function queryValues(){const q=new URLSearchParams(location.search);return{card:q.get('card')||'',playlist:q.get('playlist')||'',code:q.get('code')||'',oauthState:q.get('state')||''}}
function toast(m,b=false){const e=$('#toast');e.textContent=m;e.classList.toggle('bad',b);e.classList.remove('hidden');clearTimeout(toast.t);toast.t=setTimeout(()=>e.classList.add('hidden'),4200)}
function randomString(n=64){const c='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~',a=crypto.getRandomValues(new Uint8Array(n));return[...a].map(x=>c[x%c.length]).join('')}
async function challenge(v){const d=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v));return btoa(String.fromCharCode(...new Uint8Array(d))).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_')}
function scannerUrl(){const u=new URL(location.origin+location.pathname);if(state.cardId)u.searchParams.set('card',state.cardId);if(state.playlistId)u.searchParams.set('playlist',state.playlistId);return u.href}
async function login(){localStorage.scanClient=$('#clientId').value.trim();const v=randomString(),st=randomString(24);sessionStorage.scanVerifier=v;sessionStorage.scanState=st;sessionStorage.scanReturn=scannerUrl();const u=new URL('https://accounts.spotify.com/authorize');u.search=new URLSearchParams({response_type:'code',client_id:localStorage.scanClient,scope:'user-read-playback-state user-modify-playback-state',redirect_uri:location.origin+location.pathname,code_challenge_method:'S256',code_challenge:await challenge(v),state:st});location.href=u}
function save(t){state.token=t.access_token;state.refresh=t.refresh_token||state.refresh;state.expires=Date.now()+t.expires_in*1000;localStorage.scanTokens=JSON.stringify({token:state.token,refresh:state.refresh,expires:state.expires})}
async function exchange(code){const r=await fetch('https://accounts.spotify.com/api/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:localStorage.scanClient,grant_type:'authorization_code',code,redirect_uri:location.origin+location.pathname,code_verifier:sessionStorage.scanVerifier})});if(!r.ok)throw Error(await r.text());save(await r.json());location.href=sessionStorage.scanReturn||scannerUrl()}
async function refresh(){if(!state.refresh)return false;const r=await fetch('https://accounts.spotify.com/api/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'refresh_token',refresh_token:state.refresh,client_id:localStorage.scanClient})});if(!r.ok)return false;save(await r.json());return true}
async function restore(){const x=JSON.parse(localStorage.scanTokens||'null');if(!x)return false;state.token=x.token;state.refresh=x.refresh;state.expires=x.expires;if(Date.now()>state.expires-60000)await refresh();return true}
async function api(url,opt={}){if(Date.now()>state.expires-60000)await refresh();opt.headers={...(opt.headers||{}),Authorization:`Bearer ${state.token}`};const r=await fetch(url,opt);if(r.status===204)return null;if(!r.ok)throw Error(`Spotify ${r.status}: ${await r.text()}`);return r.json()}
function parseScannedText(text){try{const u=new URL(text,location.href);if(u.pathname.endsWith('/scan.html')||u.pathname===location.pathname){return{card:u.searchParams.get('card')||'',playlist:u.searchParams.get('playlist')||''}}}catch{}const match=String(text).trim().match(/^([A-Z0-9]+)[|:]([A-Za-z0-9]+)$/i);return match?{card:match[1],playlist:match[2]}:null}
async function acceptScan(text){const parsed=parseScannedText(text);if(!parsed?.card||!parsed?.playlist){toast('QR-koden er ikke et gyldig Hitster-kort.',true);return}state.cardId=parsed.card;state.playlistId=parsed.playlist;await stopCamera();history.replaceState({},'',scannerUrl());await continueWithCard()}
async function startCamera(){if(!window.isSecureContext)return toast('Kamera krever HTTPS. Åpne GitHub Pages-adressen, ikke en lokal fil.',true);if(!navigator.mediaDevices?.getUserMedia)return toast('Nettleseren støtter ikke kameratilgang.',true);if(!window.Html5Qrcode)return toast('QR-biblioteket ble ikke lastet.',true);$('#reader').classList.remove('hidden');$('#startCamera').classList.add('hidden');$('#stopCamera').classList.remove('hidden');$('#cameraMessage').textContent='Ber om kameratilgang …';try{state.scanner=new Html5Qrcode('reader',{formatsToSupport:[Html5QrcodeSupportedFormats.QR_CODE]});const cameras=await Html5Qrcode.getCameras();if(!cameras.length)throw Error('Fant ingen kameraer.');const rear=cameras.find(c=>/back|rear|environment|bak/i.test(c.label));await state.scanner.start(rear?.id||{facingMode:'environment'},{fps:10,qrbox:(w,h)=>{const size=Math.floor(Math.min(w,h)*.72);return{width:size,height:size}},aspectRatio:1.0},decoded=>acceptScan(decoded),()=>{});state.scanning=true;$('#cameraMessage').textContent='Hold QR-koden rolig innenfor rammen.'}catch(e){console.error(e);$('#cameraMessage').textContent='Kamera kunne ikke startes. Kontroller kameratillatelsen i nettleseren.';toast(e.message||String(e),true);await stopCamera()}}
async function stopCamera(){if(state.scanner&&state.scanning){try{await state.scanner.stop()}catch{}state.scanning=false}if(state.scanner){try{state.scanner.clear()}catch{}state.scanner=null}$('#reader').classList.add('hidden');$('#startCamera').classList.remove('hidden');$('#stopCamera').classList.add('hidden')}
async function scanFile(file){if(!file)return;if(!window.Html5Qrcode)return toast('QR-biblioteket ble ikke lastet.',true);const reader=new Html5Qrcode('reader');try{$('#reader').classList.remove('hidden');const decoded=await reader.scanFile(file,true);await acceptScan(decoded)}catch(e){toast('Fant ingen lesbar QR-kode i bildet.',true)}finally{try{reader.clear()}catch{}}}
async function getPlaybackVolume() {
    try {
        const playback = await api('https://api.spotify.com/v1/me/player');
        const percent = playback?.device?.volume_percent;
        if (Number.isFinite(percent)) state.currentVolume = Math.max(0, Math.min(1, percent / 100));
    } catch (error) {
        console.warn('Kunne ikke hente gjeldende volum:', error);
    }
    return state.currentVolume;
}

async function setApiVolume(deviceId, volume) {
    const percent = Math.max(0, Math.min(100, Math.round(volume * 100)));
    const devicePart = deviceId ? `&device_id=${encodeURIComponent(deviceId)}` : '';
    await api(`https://api.spotify.com/v1/me/player/volume?volume_percent=${percent}${devicePart}`, {method:'PUT'});
    state.currentVolume = percent / 100;
}

async function fadeApiVolume(deviceId, targetVolume, duration = 850) {
    const generation = ++state.fadeGeneration;
    const from = Math.max(0, Math.min(1, state.currentVolume));
    const target = Math.max(0, Math.min(1, targetVolume));
    if (Math.abs(from - target) < .01) {
        await setApiVolume(deviceId, target);
        return;
    }
    /* Færre trinn enn PC-SDK-en for å unngå rate limit på nettverkskall. */
    const steps = 10;
    const wait = Math.max(45, Math.round(duration / steps));
    for (let step = 1; step <= steps; step++) {
        if (generation !== state.fadeGeneration) return;
        const progress = step / steps;
        const eased = progress * progress * (3 - 2 * progress);
        await setApiVolume(deviceId, from + (target - from) * eased);
        await new Promise(resolve => setTimeout(resolve, wait));
    }
    if (generation === state.fadeGeneration) await setApiVolume(deviceId, target);
}

function targetListeningVolume() {
    return state.quiet ? .18 : 1;
}

async function loadManifest(){const r=await fetch(`hitster-kort-${encodeURIComponent(state.playlistId)}.json`,{cache:'no-store'});if(!r.ok)throw Error(`Mangler hitster-kort-${state.playlistId}.json i rotmappen.`);const manifest=await r.json();state.card=manifest.cards.find(c=>c.cardId===state.cardId);if(!state.card)throw Error(`Kort ${state.cardId} finnes ikke i manifestet.`);$('#cardBadge').textContent=state.cardId;$('#cardStatus').textContent='Kortet er klart';$('#manifestStatus').textContent=`Spilleliste: ${state.playlistId}`}
async function loadDevices(){const d=await api('https://api.spotify.com/v1/me/player/devices');state.devices=d.devices||[];const select=$('#deviceSelect');select.innerHTML='';const remembered=localStorage.scanDevice;for(const device of state.devices){const o=document.createElement('option');o.value=device.id;o.textContent=`${device.name}${device.is_active?' · aktiv':''}`;select.append(o)}const preferred=state.devices.find(d=>d.id===remembered)||state.devices.find(d=>/andys hitster/i.test(d.name))||state.devices.find(d=>d.is_active)||state.devices[0];if(preferred){select.value=preferred.id;localStorage.scanDevice=preferred.id}else select.innerHTML='<option value="">Ingen Spotify-enhet funnet</option>'}
async function playCard() {
    if (!state.card || state.transitioning) return;
    const device = $('#deviceSelect').value;
    if (!device) return toast('Velg PC-enheten Andys Hitster.', true);

    localStorage.scanDevice = device;
    state.transitioning = true;
    $('#playCard').disabled = true;
    $('#refreshDevices').disabled = true;
    $('#result').innerHTML = 'Fader ut gjeldende låt …';

    try {
        await getPlaybackVolume();
        await fadeApiVolume(device, 0, 800);

        /* Behold PC-en som aktiv Connect-enhet uten å starte gammel lyd igjen. */
        await api('https://api.spotify.com/v1/me/player', {
            method:'PUT',
            headers:{'Content-Type':'application/json'},
            body:JSON.stringify({device_ids:[device], play:false})
        });
        await new Promise(resolve => setTimeout(resolve, 260));

        /* Volumet er allerede 0, så neste spor kan startes uten et lydhopp. */
        await api(`https://api.spotify.com/v1/me/player/play?device_id=${encodeURIComponent(device)}`, {
            method:'PUT',
            headers:{'Content-Type':'application/json'},
            body:JSON.stringify({uris:[state.card.spotifyUri], position_ms:0})
        });

        await new Promise(resolve => setTimeout(resolve, 180));
        $('#result').innerHTML = `Starter <b>${state.cardId}</b> og fader inn …`;
        await fadeApiVolume(device, targetListeningVolume(), 1000);

        $('#result').innerHTML = `<b>${state.cardId}</b> er sendt til PC-en.<br>${state.quiet ? 'Bakgrunnsvolum' : 'Fullt volum'} er aktivt.`;
        toast('Låten er startet på PC-en.');
    } catch (error) {
        console.error(error);
        toast(`Kunne ikke bytte låt: ${error.message}`, true);
        /* Forsøk å unngå at anlegget blir stående lydløst etter en feil. */
        try { await fadeApiVolume(device, targetListeningVolume(), 450); } catch {}
    } finally {
        state.transitioning = false;
        $('#playCard').disabled = false;
        $('#refreshDevices').disabled = false;
    }
}

async function pausePlayback() {
    if (state.transitioning) return;
    try {
        await api('https://api.spotify.com/v1/me/player/pause', {method:'PUT'});
        toast('Avspillingen er pauset.');
    } catch (error) {
        toast(error.message, true);
    }
}

async function toggleQuiet() {
    if (state.transitioning) return;
    const device = $('#deviceSelect').value;
    if (!device) return toast('Velg Spotify-enhet først.', true);
    const button = $('#quiet');
    button.disabled = true;
    state.transitioning = true;
    try {
        await getPlaybackVolume();
        state.quiet = !state.quiet;
        await fadeApiVolume(device, targetListeningVolume(), 700);
        button.innerHTML = state.quiet
            ? '<i class="fas fa-volume-up"></i> Fullt volum'
            : '<i class="fas fa-volume-down"></i> Demp';
        toast(state.quiet ? 'Bakgrunnsvolum aktivert.' : 'Fullt volum aktivert.');
    } catch (error) {
        state.quiet = !state.quiet;
        toast(`Kunne ikke endre volum: ${error.message}`, true);
    } finally {
        state.transitioning = false;
        button.disabled = false;
    }
}

async function continueWithCard(){if(!state.cardId||!state.playlistId){$('#scanPanel').classList.remove('hidden');$('#setup').classList.add('hidden');$('#control').classList.add('hidden');return}$('#scanPanel').classList.add('hidden');const authenticated=await restore();if(!authenticated){$('#setup').classList.remove('hidden');$('#control').classList.add('hidden');return}$('#setup').classList.add('hidden');$('#control').classList.remove('hidden');await loadManifest();await loadDevices()}
$('#clientId').value=localStorage.scanClient||$('#clientId').value;$('#login').onclick=login;$('#startCamera').onclick=startCamera;$('#stopCamera').onclick=stopCamera;$('#qrImage').onchange=e=>scanFile(e.target.files?.[0]);$('#scanAgain').onclick=()=>{state.card=null;state.cardId='';state.playlistId='';history.replaceState({},'',location.origin+location.pathname);continueWithCard()};$('#refreshDevices').onclick=loadDevices;$('#playCard').onclick=playCard;$('#pause').onclick=pausePlayback;$('#quiet').onclick=toggleQuiet;
(async()=>{try{const q=queryValues();if(q.code){if(q.oauthState!==sessionStorage.scanState)throw Error('Ugyldig OAuth state');await exchange(q.code);return}state.cardId=q.card;state.playlistId=q.playlist;await continueWithCard()}catch(e){console.error(e);toast(e.message,true);$('#result').textContent=e.message}})();
