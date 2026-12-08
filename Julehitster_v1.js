'use strict';

const $ = selector => document.querySelector(selector);
const state = {
  token: null, refreshToken: null, expiresAt: 0,
  player: null, deviceId: null,
  songs: [], unused: [], current: null, revealed: [],
  volume: 1, auditing: false, round: 0,
  answerShown: false, roundReady: false, roundStarted: false,
  backgroundMode: false, nextTransition: false, finished: false
};

const cfg = () => ({
  clientId: localStorage.hsClient || $('#clientId').value.trim(),
  playlistId: (localStorage.hsPlaylist || $('#playlistId').value).match(/playlist\/([\w]+)/)?.[1] || (localStorage.hsPlaylist || $('#playlistId').value).trim(),
  mode: localStorage.hsMode || 'all',
  background: +(localStorage.hsBackground || 18) / 100,
  min: +(localStorage.hsMin || $('#minYear').value) || 1950,
  max: +(localStorage.hsMax || $('#maxYear').value) || 2026,
  redirect: location.origin + location.pathname
});

function toast(message, bad = false) {
  const element = $('#toast');
  element.textContent = message;
  element.classList.toggle('bad', bad);
  element.classList.remove('hidden');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => element.classList.add('hidden'), 4500);
}
function escapeHtml(value) { const div = document.createElement('div'); div.textContent = value || ''; return div.innerHTML; }
function randomString(length = 64) { const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~'; const data = crypto.getRandomValues(new Uint8Array(length)); return [...data].map(x => chars[x % chars.length]).join(''); }
async function challenge(verifier) { const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)); return btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_'); }

async function login() {
  const config = cfg(), verifier = randomString(), oauthState = randomString(24);
  sessionStorage.hsp = verifier; sessionStorage.hss = oauthState;
  const url = new URL('https://accounts.spotify.com/authorize');
  url.search = new URLSearchParams({ response_type:'code', client_id:config.clientId, scope:'streaming user-read-private user-read-email user-read-playback-state user-modify-playback-state playlist-read-private', redirect_uri:config.redirect, code_challenge_method:'S256', code_challenge:await challenge(verifier), state:oauthState });
  location.href = url;
}
function storeTokens(tokens) { state.token=tokens.access_token; state.refreshToken=tokens.refresh_token||state.refreshToken; state.expiresAt=Date.now()+tokens.expires_in*1000; localStorage.hsTokens=JSON.stringify({token:state.token,refresh:state.refreshToken,expires:state.expiresAt}); }
async function exchangeCode(code) { const response=await fetch('https://accounts.spotify.com/api/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:cfg().clientId,grant_type:'authorization_code',code,redirect_uri:cfg().redirect,code_verifier:sessionStorage.hsp})}); if(!response.ok) throw Error(await response.text()); storeTokens(await response.json()); history.replaceState({},'',cfg().redirect); }
async function refreshToken() { if(!state.refreshToken) return false; const response=await fetch('https://accounts.spotify.com/api/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'refresh_token',refresh_token:state.refreshToken,client_id:cfg().clientId})}); if(!response.ok) return false; storeTokens(await response.json()); return true; }
async function restoreToken() { const saved=JSON.parse(localStorage.hsTokens||'null'); if(!saved) return false; state.token=saved.token; state.refreshToken=saved.refresh; state.expiresAt=saved.expires; if(Date.now()>state.expiresAt-60000) await refreshToken(); return true; }
async function api(url, options={}) { if(Date.now()>state.expiresAt-60000) await refreshToken(); options.headers={...(options.headers||{}),Authorization:'Bearer '+state.token}; const response=await fetch(url,options); if(response.status===204) return null; if(!response.ok) throw Error('Spotify '+response.status+': '+await response.text()); return response.json(); }

const CACHE_VERSION=3;
function answerCache(){ const stored=JSON.parse(localStorage.hsFasit||'{"version":3,"items":{}}'); return stored.version===CACHE_VERSION?stored.items:{}; }
function saveCache(items){ localStorage.hsFasit=JSON.stringify({version:CACHE_VERSION,items}); }
function forbidden(song){ return /\b(live|acoustic|unplugged|karaoke|tribute|cover|demo|re-record(?:ed)?|rerecord(?:ed)?|instrumental)\b/i.test(song.name+' '+song.album); }
function cleanTitle(value){ return(value||'').replace(/[\[(].*?(remaster(?:ed)?|digital remaster|anniversary|deluxe|reissue|radio edit|single edit|album version|mono|stereo|version).*?[\])]/ig,' ').replace(/\s*[-–—]\s*(?:\d{4}\s*)?(?:digital\s*)?remaster(?:ed)?.*$/ig,' ').replace(/\s*[-–—]\s*(radio|single) edit.*$/ig,' ').replace(/\s+/g,' ').trim(); }
function normalize(value){ return(value||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9æøå]+/g,' ').replace(/\s+/g,' ').trim(); }
function similarity(a,b){ a=normalize(cleanTitle(a)); b=normalize(cleanTitle(b)); if(a===b) return 1; const A=new Set(a.split(' ')), B=new Set(b.split(' ')), intersection=[...A].filter(x=>B.has(x)).length; return intersection/new Set([...A,...B]).size; }
function applyCache(){ const cache=answerCache(); state.songs.forEach(song=>{if(cache[song.uri]) Object.assign(song,cache[song.uri]);}); }
function saveSong(song){ const cache=answerCache(); cache[song.uri]={year:song.year,displayTitle:song.displayTitle,status:song.status,note:song.note}; saveCache(cache); }
function playableSongs(){ return state.songs.filter(song=>['approved','manual'].includes(song.status)&&!forbidden(song)); }

async function loadPlaylist(){
  state.songs=[]; let url=`https://api.spotify.com/v1/playlists/${cfg().playlistId}/tracks?limit=100&market=from_token`;
  while(url){ const data=await api(url); for(const row of data.items){ const track=row.track; if(!track?.uri||!track.artists?.length) continue; const year=parseInt((track.album.release_date||'').slice(0,4)); if(!year) continue; const bad=forbidden({name:track.name,album:track.album.name}); state.songs.push({uri:track.uri,name:track.name,displayTitle:cleanTitle(track.name),artist:track.artists.map(a=>a.name).join(', '),mainArtist:track.artists[0].name,album:track.album.name,spotifyYear:year,year,duration:track.duration_ms||0,image:track.album.images?.[1]?.url||'',status:bad?'excluded':'unchecked',note:bad?'Uegnet versjon':'Ikke kontrollert'}); } url=data.next; }
  applyCache(); state.unused=playableSongs(); renderAudit(); updateMode(); $('#status').textContent=state.unused.length?'Trykk «Ny runde» for å trekke en låt':'Forbered og godkjenn spillelisten'; toast(`${state.songs.length} låter lastet`); setControls();
}
async function candidates(song){ const query=`track:${cleanTitle(song.name)} artist:${song.mainArtist}`, data=await api(`https://api.spotify.com/v1/search?type=track&limit=50&market=from_token&q=${encodeURIComponent(query)}`); return(data.tracks?.items||[]).filter(track=>normalize(track.artists?.[0]?.name)===normalize(song.mainArtist)&&similarity(song.name,track.name)>=.82&&!forbidden({name:track.name,album:track.album?.name||''})&&Math.abs((track.duration_ms||0)-song.duration)<=18000).map(track=>parseInt((track.album?.release_date||'').slice(0,4))).filter(Boolean).sort(); }
async function auditSong(song){ if(forbidden(song)){song.status='excluded';song.note='Uegnet versjon';saveSong(song);return;} let years=[]; try{years=await candidates(song);}catch{} const earliest=[...new Set(years)][0]; if(earliest===song.spotifyYear){song.year=earliest;song.status='approved';song.note='Ingen eldre troverdig studioutgave funnet';}else{song.year=earliest||song.spotifyYear;song.status='review';song.note=earliest?`Foreslått originalår ${earliest}`:'Ingen entydig originalutgave';} saveSong(song); }
async function runAudit(){ if(state.auditing)return; state.auditing=true; $('#progress').classList.remove('hidden'); try{for(let i=0;i<state.songs.length;i++){if(state.songs[i].status==='unchecked')await auditSong(state.songs[i]);$('#progress span').style.width=`${(i+1)/state.songs.length*100}%`;renderAudit();}state.unused=playableSongs();toast(`${state.unused.length} godkjente låter klare`);}finally{state.auditing=false;setTimeout(()=>$('#progress').classList.add('hidden'),600);} }
function renderAudit(){ const counts={approved:0,manual:0,review:0,excluded:0,unchecked:0}; state.songs.forEach(s=>counts[s.status]++); $('#summary').innerHTML=Object.entries(counts).map(([key,value])=>`<div class="stat"><b>${value}</b>${key}</div>`).join(''); const element=$('#audit'); element.innerHTML=''; const order={review:0,unchecked:1,excluded:2,manual:3,approved:4}; [...state.songs].sort((a,b)=>order[a.status]-order[b.status]).forEach(song=>{const row=document.createElement('div');row.className='row';row.innerHTML=`<img src="${song.image}"><div class="meta"><strong>${escapeHtml(song.name)}</strong><small>${escapeHtml(song.artist)} · Spotify ${song.spotifyYear}<br>${escapeHtml(song.note)}</small><span class="badge ${song.status}">${song.status}</span></div><input class="titleInput" value="${escapeHtml(song.displayTitle)}"><input class="yearInput" type="number" value="${song.year}"><div><button class="approve">Godkjenn</button><button class="exclude">Utelat</button></div>`;row.querySelector('.approve').onclick=()=>{song.displayTitle=row.querySelector('.titleInput').value.trim()||cleanTitle(song.name);song.year=+row.querySelector('.yearInput').value;song.status='manual';song.note='Manuelt godkjent';saveSong(song);state.unused=playableSongs();renderAudit();};row.querySelector('.exclude').onclick=()=>{song.status='excluded';song.note='Manuelt utelatt';saveSong(song);state.unused=playableSongs();renderAudit();};element.append(row);}); }

async function fadeTo(target,ms=650){ if(!state.player)return; const start=state.volume; for(let i=1;i<=12;i++){state.volume=start+(target-start)*i/12;await state.player.setVolume(state.volume);await new Promise(resolve=>setTimeout(resolve,ms/12));} }
async function playCurrent(){ await api(`https://api.spotify.com/v1/me/player/play?device_id=${state.deviceId}`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({uris:[state.current.uri]})}); }
function setControls(){ $('#start').disabled=!state.roundReady||state.roundStarted; $('#play').disabled=!state.roundStarted; $('#backgroundVolume').disabled=!state.roundStarted; $('#reveal').disabled=!state.roundStarted||state.answerShown; $('#next').disabled=state.finished||!state.current||state.nextTransition; }
async function prepareRound(){
  if(state.auditing)return;
  if(state.songs.some(song=>song.status==='unchecked'))return toast('Kjør forberedelse og godkjenn spor først',true);
  if(!state.unused.length)state.unused=playableSongs().filter(song=>!state.revealed.some(r=>r.uri===song.uri));
  if(!state.unused.length){finishGame();return false;}
  state.finished=false;
  state.current=state.unused.splice(Math.floor(Math.random()*state.unused.length),1)[0];
  state.round++; state.answerShown=false; state.roundReady=true; state.roundStarted=false; state.backgroundMode=false;
  $('#round').textContent=`RUNDE ${state.round}`; $('#clock').classList.add('clock-hidden'); $('#answer').classList.add('hidden'); $('#mystery').classList.remove('hidden'); $('#status').textContent=cfg().mode==='original'?'Kortet er trukket. Aktivt bord gjør seg klart.':'Låten er klar. Alle bord gjør seg klare.'; $('#next').innerHTML='<i class="fas fa-step-forward"></i>Neste låt'; $('#backgroundVolume span').textContent='Bakgrunnsvolum'; setControls(); return true;
}
async function startRound(){ if(!state.roundReady||state.roundStarted||!state.current)return; state.roundStarted=true;state.roundReady=false;state.volume=1;await playCurrent();await state.player.setVolume(1);$('#clock').classList.remove('clock-hidden');$('#status').textContent=cfg().mode==='original'?'Aktivt bord plasserer kortet på tidslinjen.':'Alle bord gjetter og plasserer samtidig.';setControls(); }
function showAnswer(){ const song=state.current;if(!song||state.answerShown||!state.roundStarted)return;state.answerShown=true;if(!state.revealed.some(s=>s.uri===song.uri))state.revealed.push(song);$('#mystery').classList.add('hidden');$('#answer').classList.remove('hidden');$('#cover').src=song.image;$('#answerYear').textContent=song.year;$('#answerTitle').textContent=song.displayTitle;$('#answerArtist').textContent=song.artist;$('#answerAlbum').textContent=song.album;drawTimeline();renderHistory();setControls(); }
async function nextAction(){
  if(state.nextTransition)return;
  if(!state.current){const ready=await prepareRound();if(ready)await startRound();return;}
  state.nextTransition=true;setControls();
  if(!state.answerShown&&state.roundStarted){showAnswer();for(let sec=4;sec>0;sec--){$('#next').innerHTML=`<i class="fas fa-hourglass-half"></i>Neste låt om ${sec}`;await new Promise(resolve=>setTimeout(resolve,1000));}}
  try{await state.player?.pause();}catch{}
  state.nextTransition=false;
  const ready=await prepareRound();
  if(!ready)return;
  await startRound();
}
function finishGame(){state.finished=true;state.roundReady=false;state.roundStarted=false;state.nextTransition=false;$('#status').textContent=`Alle ${state.revealed.length} godkjente låter er brukt. Spillet er ferdig.`;$('#round').textContent='SPILLET ER FERDIG';$('#next').innerHTML='<i class="fas fa-flag-checkered"></i>Ingen låter igjen';$('#clock').classList.add('clock-hidden');setControls();toast('Ingen flere godkjente låter i spillelisten.');}
async function toggleBackground(){if(!state.roundStarted||!state.player)return;state.backgroundMode=!state.backgroundMode;await fadeTo(state.backgroundMode?cfg().background:1,500);$('#backgroundVolume span').textContent=state.backgroundMode?'Fullt volum':'Bakgrunnsvolum';$('#backgroundVolume i').className=state.backgroundMode?'fas fa-volume-up':'fas fa-volume-down';}
function updateMode(){const original=cfg().mode==='original';$('#modeLabel').textContent=original?'ORIGINAL HITSTER · BORDENE BYTTER PÅ TUR':'ALLE SKAL MED · ALLE BORD GJETTER SAMTIDIG';}
function drawTimeline(){const config=cfg(),element=$('#timeline');element.querySelectorAll('.tick,.marker').forEach(x=>x.remove());const span=config.max-config.min;for(let year=Math.ceil(config.min/10)*10;year<=config.max;year+=10){const tick=document.createElement('div');tick.className='tick';tick.style.left=`${2+(year-config.min)/span*96}%`;tick.innerHTML=`<span>${year}</span>`;element.append(tick);}state.revealed.forEach((song,index)=>{const marker=document.createElement('div');marker.className='marker';marker.style.left=`${Math.max(2,Math.min(98,2+(song.year-config.min)/span*96))}%`;marker.style.top=index%2?'68px':'3px';marker.innerHTML=`<img src="${song.image}"><span>${song.year}</span>`;marker.title=song.displayTitle;element.append(marker);});}
function renderHistory(){const element=$('#history');if(!state.revealed.length){element.innerHTML='<div class="empty">Ingen låter avslørt ennå.</div>';return;}element.innerHTML=[...state.revealed].reverse().map(song=>`<div class="hist-item"><img src="${song.image}"><div><strong>${song.year} · ${escapeHtml(song.displayTitle)}</strong><small>${escapeHtml(song.artist)}</small></div></div>`).join('');}

function initPlayer(){if(!state.token||state.player)return;state.player=new Spotify.Player({name:'Andys Hitster',getOAuthToken:async callback=>{if(Date.now()>state.expiresAt-60000)await refreshToken();callback(state.token);},volume:1});[['initialization_error','Initialisering'],['authentication_error','Autentisering'],['account_error','Spotify-konto'],['playback_error','Avspilling']].forEach(([event,name])=>state.player.addListener(event,({message})=>toast(`${name}: ${message}`,true)));state.player.addListener('ready',async({device_id})=>{state.deviceId=device_id;await api('https://api.spotify.com/v1/me/player',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({device_ids:[device_id],play:false})});await state.player.pause();await loadPlaylist();});state.player.addListener('player_state_changed',playerState=>{if(!playerState)return;const playing=!playerState.paused;$('#disc').classList.toggle('playing',playing);$('#play i').className=playing?'fas fa-pause':'fas fa-play';$('#play span').textContent=playing?'Pause':'Spill';});state.player.connect();setInterval(async()=>{const playerState=await state.player?.getCurrentState();if(playerState&&state.roundStarted)$('#clock').textContent=`${Math.floor(playerState.position/60000)}:${String(Math.floor(playerState.position/1000)%60).padStart(2,'0')}`;},1000);}
function openSettings(){$('#settingsModal').classList.remove('hidden');$('#clientId').value=localStorage.hsClient||$('#clientId').value;$('#playlistId').value=localStorage.hsPlaylist||$('#playlistId').value;$('#gameMode').value=cfg().mode;$('#backgroundLevel').value=Math.round(cfg().background*100);$('#minYear').value=localStorage.hsMin||$('#minYear').value;$('#maxYear').value=localStorage.hsMax||$('#maxYear').value;$('#redirect').textContent=cfg().redirect;}
function saveSettings(){localStorage.hsClient=$('#clientId').value.trim();localStorage.hsPlaylist=$('#playlistId').value.trim();localStorage.hsMode=$('#gameMode').value;localStorage.hsBackground=$('#backgroundLevel').value;localStorage.hsMin=$('#minYear').value;localStorage.hsMax=$('#maxYear').value;updateMode();$('#settingsModal').classList.add('hidden');login();}

$('#home').onclick=()=>location.href='index.html';$('#settings').onclick=openSettings;$('#closeSettings').onclick=()=>$('#settingsModal').classList.add('hidden');$('#saveSettings').onclick=saveSettings;$('#logout').onclick=()=>{localStorage.removeItem('hsTokens');location.reload();};$('#auditBtn').onclick=()=>{$('#auditModal').classList.remove('hidden');renderAudit();};$('#closeAudit').onclick=()=>$('#auditModal').classList.add('hidden');$('#runAudit').onclick=runAudit;$('#new').onclick=prepareRound;$('#start').onclick=startRound;$('#play').onclick=()=>state.roundStarted&&state.player?.togglePlay();$('#backgroundVolume').onclick=toggleBackground;$('#reveal').onclick=showAnswer;$('#next').onclick=nextAction;$('#reset').onclick=async()=>{await state.player?.pause();state.unused=playableSongs();state.revealed=[];state.current=null;state.answerShown=false;state.roundReady=false;state.roundStarted=false;state.nextTransition=false;state.finished=false;state.round=0;$('#round').textContent='KLAR FOR MUSIKKTIDSLINJE';$('#clock').classList.add('clock-hidden');$('#status').textContent='Trykk «Ny runde» for å trekke en låt';$('#next').innerHTML='<i class="fas fa-step-forward"></i>Neste låt';$('#answer').classList.add('hidden');$('#mystery').classList.remove('hidden');drawTimeline();renderHistory();setControls();};$('#clearBtn').onclick=()=>{localStorage.removeItem('hsFasit');state.songs.forEach(song=>{song.status=forbidden(song)?'excluded':'unchecked';song.displayTitle=cleanTitle(song.name);song.year=song.spotifyYear;});renderAudit();};$('#exportBtn').onclick=()=>{const blob=new Blob([JSON.stringify({version:CACHE_VERSION,items:answerCache()},null,2)],{type:'application/json'}),anchor=document.createElement('a');anchor.href=URL.createObjectURL(blob);anchor.download='hitster-fasit.json';anchor.click();};$('#importBtn').onclick=()=>$('#importFile').click();$('#importFile').onchange=async event=>{localStorage.hsFasit=await event.target.files[0].text();applyCache();state.unused=playableSongs();renderAudit();};

(async()=>{try{updateMode();setControls();const query=new URLSearchParams(location.search);if(query.get('code')){if(query.get('state')!==sessionStorage.hss)throw Error('Ugyldig state');await exchangeCode(query.get('code'));}await restoreToken();if(state.token&&window.Spotify)initPlayer();else openSettings();}catch(error){toast(error.message,true);}})();
window.onSpotifyWebPlaybackSDKReady=()=>{if(state.token)initPlayer();};
