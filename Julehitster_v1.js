'use strict';
const $=s=>document.querySelector(s);
const state={token:null,refreshToken:null,expiresAt:0,player:null,deviceId:null,songs:[],unused:[],current:null,revealed:[],volume:1,round:0,roundReady:false,roundStarted:false,answerShown:false,nextTransition:false,finished:false,auditing:false,backgroundMode:false,timerId:null,basePosition:0,baseTimestamp:0,isPlaying:false};
function playlistId(value){return value.match(/playlist\/([\w]+)/)?.[1]||value.trim()}
function playlistKey(id=playlistId(localStorage.hsPlaylist||$('#playlistId').value)){return `hsPlaylistConfig:${id}`}
function playlistConfig(id){return JSON.parse(localStorage.getItem(playlistKey(id))||'{}')}
const cfg=()=>{const id=playlistId(localStorage.hsPlaylist||$('#playlistId').value),pc=playlistConfig(id);return{clientId:localStorage.hsClient||$('#clientId').value.trim(),playlistId:id,theme:pc.theme||'normal',mode:pc.mode||'all',background:+(pc.background||18)/100,min:+(pc.min||1950),max:+(pc.max||2026),redirect:location.origin+location.pathname}};
function toast(m,b=false){const e=$('#toast');e.textContent=m;e.classList.toggle('bad',b);e.classList.remove('hidden');clearTimeout(toast.t);toast.t=setTimeout(()=>e.classList.add('hidden'),4500)}function esc(v){const d=document.createElement('div');d.textContent=v||'';return d.innerHTML}function rnd(n=64){const c='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~',a=crypto.getRandomValues(new Uint8Array(n));return[...a].map(x=>c[x%c.length]).join('')}async function challenge(v){const d=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v));return btoa(String.fromCharCode(...new Uint8Array(d))).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_')}
async function login(){const c=cfg(),v=rnd(),st=rnd(24);sessionStorage.hsp=v;sessionStorage.hss=st;const u=new URL('https://accounts.spotify.com/authorize');u.search=new URLSearchParams({response_type:'code',client_id:c.clientId,scope:'streaming user-read-private user-read-email user-read-playback-state user-modify-playback-state playlist-read-private',redirect_uri:c.redirect,code_challenge_method:'S256',code_challenge:await challenge(v),state:st});location.href=u}function store(t){state.token=t.access_token;state.refreshToken=t.refresh_token||state.refreshToken;state.expiresAt=Date.now()+t.expires_in*1000;localStorage.hsTokens=JSON.stringify({token:state.token,refresh:state.refreshToken,expires:state.expiresAt})}async function exchange(code){const r=await fetch('https://accounts.spotify.com/api/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:cfg().clientId,grant_type:'authorization_code',code,redirect_uri:cfg().redirect,code_verifier:sessionStorage.hsp})});if(!r.ok)throw Error(await r.text());store(await r.json());history.replaceState({},'',cfg().redirect)}async function refresh(){if(!state.refreshToken)return false;const r=await fetch('https://accounts.spotify.com/api/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'refresh_token',refresh_token:state.refreshToken,client_id:cfg().clientId})});if(!r.ok)return false;store(await r.json());return true}async function restore(){const x=JSON.parse(localStorage.hsTokens||'null');if(!x)return false;Object.assign(state,{token:x.token,refreshToken:x.refresh,expiresAt:x.expires});if(Date.now()>state.expiresAt-60000)await refresh();return true}async function api(url,opt={}){if(Date.now()>state.expiresAt-60000)await refresh();opt.headers={...(opt.headers||{}),Authorization:'Bearer '+state.token};const r=await fetch(url,opt);if(r.status===204)return null;if(!r.ok)throw Error(`Spotify ${r.status}: ${await r.text()}`);return r.json()}
function fasitKey(){return `hsFasit:${cfg().playlistId}`};function cache(){return JSON.parse(localStorage.getItem(fasitKey())||'{}')}function saveCache(x){localStorage.setItem(fasitKey(),JSON.stringify(x))}function bad(s){return /\b(live|acoustic|unplugged|karaoke|tribute|cover|demo|re-record(?:ed)?|rerecord(?:ed)?|instrumental)\b/i.test(s.name+' '+s.album)}function clean(v){return(v||'').replace(/[\[(].*?(remaster(?:ed)?|digital remaster|anniversary|deluxe|reissue|radio edit|single edit|album version|mono|stereo|version).*?[\])]/ig,' ').replace(/\s*[-–—]\s*(?:\d{4}\s*)?(?:digital\s*)?remaster(?:ed)?.*$/ig,' ').replace(/\s+/g,' ').trim()}function norm(v){return(v||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9æøå]+/g,' ').replace(/\s+/g,' ').trim()}function similarity(a,b){a=norm(clean(a));b=norm(clean(b));if(a===b)return 1;const A=new Set(a.split(' ')),B=new Set(b.split(' ')),i=[...A].filter(x=>B.has(x)).length;return i/new Set([...A,...B]).size}function playable(){return state.songs.filter(s=>['approved','manual'].includes(s.status)&&!bad(s))}
async function loadPlaylist(){state.songs=[];let url=`https://api.spotify.com/v1/playlists/${cfg().playlistId}/tracks?limit=100&market=from_token`;while(url){const d=await api(url);for(const r of d.items){const t=r.track;if(!t?.uri||!t.artists?.length)continue;const y=parseInt((t.album.release_date||'').slice(0,4));if(!y)continue;const b=bad({name:t.name,album:t.album.name});state.songs.push({uri:t.uri,name:t.name,displayTitle:clean(t.name),artist:t.artists.map(a=>a.name).join(', '),artistIds:t.artists.map(a=>a.id),mainArtist:t.artists[0].name,album:t.album.name,isrc:t.external_ids?.isrc||'',year:y,spotifyYear:y,duration:t.duration_ms||0,image:t.album.images?.[1]?.url||'',status:b?'excluded':'unchecked',note:b?'Uegnet versjon':'Ikke kontrollert'})}url=d.next}const c=cache();state.songs.forEach(s=>c[s.uri]&&Object.assign(s,c[s.uri]));state.unused=playable();renderAudit();controls();toast(`${state.songs.length} låter lastet`)}
function sameArtistSet(song,candidate){
  const expected=new Set(song.artistIds||[]), actual=new Set((candidate.artists||[]).map(a=>a.id));
  return expected.size===actual.size && [...expected].every(id=>actual.has(id));
}
function candidateIsStrong(song,candidate){
  const durationGap=Math.abs((candidate.duration_ms||0)-song.duration);
  const sameIsrc=Boolean(song.isrc&&candidate.external_ids?.isrc===song.isrc);
  return sameArtistSet(song,candidate)&&similarity(song.name,candidate.name)>=.92&&(sameIsrc||durationGap<=3500)&&!bad({name:candidate.name,album:candidate.album?.name||''});
}
async function searchOriginal(song){
  const q=`track:${clean(song.name)} artist:${song.mainArtist}`;
  const data=await api(`https://api.spotify.com/v1/search?type=track&limit=50&market=from_token&q=${encodeURIComponent(q)}`);
  return (data.tracks?.items||[]).filter(candidate=>candidateIsStrong(song,candidate)).map(candidate=>({year:parseInt((candidate.album?.release_date||'').slice(0,4)),sameIsrc:Boolean(song.isrc&&candidate.external_ids?.isrc===song.isrc),durationGap:Math.abs((candidate.duration_ms||0)-song.duration),name:candidate.name})).filter(x=>x.year).sort((a,b)=>a.year-b.year);
}
async function runAudit(){
  if(state.auditing)return;
  state.auditing=true;$('#runAudit').disabled=true;$('#progress').classList.remove('hidden');
  try{
    for(let i=0;i<state.songs.length;i++){
      const song=state.songs[i];
      $('#progressText').textContent=`Kontrollerer ${i+1} av ${state.songs.length}: ${song.name}`;
      $('#progress span').style.width=`${((i+1)/state.songs.length)*100}%`;
      if(!bad(song)){
        try{
          const candidates=await searchOriginal(song);
          const earliest=candidates[0];
          if(!earliest){song.year=song.spotifyYear;song.status='review';song.note='Ingen sikker alternativ utgave funnet – kontroller manuelt';}
          else if(earliest.year===song.spotifyYear){song.year=song.spotifyYear;song.status='approved';song.note='Samme artistsett og sterk match; ingen eldre sikker utgave funnet';}
          else if(earliest.year<song.spotifyYear){
            const gap=song.spotifyYear-earliest.year;
            if(earliest.sameIsrc||earliest.durationGap<=1500){song.year=earliest.year;song.status='review';song.note=`Sterkt eldre treff fra ${earliest.year} (${gap} år tidligere) – kontroller manuelt`;}
            else{song.year=song.spotifyYear;song.status='review';song.note=`Eldre treff ${earliest.year} avvist: ikke samme ISRC eller tilstrekkelig lik varighet`;}
          } else {song.year=song.spotifyYear;song.status='approved';song.note='Ingen eldre sikker utgave funnet';}
        }catch(error){song.year=song.spotifyYear;song.status='review';song.note=`Automatisk søk feilet: ${error.message}`;}
      }
      const saved=cache();saved[song.uri]={year:song.year,displayTitle:song.displayTitle,status:song.status,note:song.note};saveCache(saved);
      renderAudit();await new Promise(resolve=>setTimeout(resolve,100));
    }
    state.unused=playable();$('#progressText').textContent=`Kontroll ferdig. ${state.unused.length} låter er godkjent.`;toast('Automatisk kontroll er ferdig.');
  } finally {state.auditing=false;$('#runAudit').disabled=false;setTimeout(()=>$('#progress').classList.add('hidden'),800);}
}
const statusNo={approved:'Godkjent',manual:'Manuelt godkjent',review:'Må kontrolleres',excluded:'Utelatt',unchecked:'Ikke kontrollert'};
function renderAudit(){const n={approved:0,manual:0,review:0,excluded:0,unchecked:0};state.songs.forEach(s=>n[s.status]++);$('#summary').innerHTML=Object.entries(n).map(([k,v])=>`<div class="stat"><b>${v}</b>${statusNo[k]}</div>`).join('');const box=$('#audit');box.innerHTML='';const order={review:0,unchecked:1,excluded:2,manual:3,approved:4};[...state.songs].sort((a,b)=>order[a.status]-order[b.status]).forEach(s=>{const r=document.createElement('div');r.className='row';r.innerHTML=`<img src="${s.image}"><div class="track-meta"><strong class="track-name">${esc(s.name)}</strong><span class="track-sub">${esc(s.artist)} · ${esc(s.note)}</span><br><span class="badge">${statusNo[s.status]}</span></div><input class="title" value="${esc(s.displayTitle)}"><input class="yr" type="number" value="${s.year}"><div><button class="ok">Godkjenn</button><button class="exclude">Utelat</button></div>`;r.querySelector('.ok').onclick=()=>{s.displayTitle=r.querySelector('.title').value;s.year=+r.querySelector('.yr').value;s.status='manual';s.note='Manuelt godkjent';const c=cache();c[s.uri]={year:s.year,displayTitle:s.displayTitle,status:s.status,note:s.note};saveCache(c);state.unused=playable();renderAudit()};r.querySelector('.exclude').onclick=()=>{s.status='excluded';s.note='Manuelt utelatt';const c=cache();c[s.uri]={year:s.year,displayTitle:s.displayTitle,status:s.status,note:s.note};saveCache(c);state.unused=playable();renderAudit()};box.append(r)})}
function controls(){$('#start').disabled=!state.roundReady||state.roundStarted;$('#play').disabled=!state.roundStarted;$('#backgroundVolume').disabled=!state.roundStarted;$('#reveal').disabled=!state.roundStarted||state.answerShown;$('#next').disabled=state.finished||!state.current||state.nextTransition}
async function prepare(){if(state.songs.some(s=>s.status==='unchecked'))return toast('Kjør automatisk kontroll først',true);if(!state.unused.length)state.unused=playable().filter(s=>!state.revealed.some(r=>r.uri===s.uri));if(!state.unused.length){finish();return false}state.current=state.unused.splice(Math.floor(Math.random()*state.unused.length),1)[0];state.round++;state.roundReady=true;state.roundStarted=false;state.answerShown=false;$('#round').textContent=`RUNDE ${state.round}`;$('#clock').classList.add('clock-hidden');$('#answer').classList.add('hidden');$('#mystery').classList.remove('hidden');$('#status').textContent='Gjør dere klare.';controls();return true}async function start(){if(!state.roundReady)return;state.roundReady=false;state.roundStarted=true;await api(`https://api.spotify.com/v1/me/player/play?device_id=${state.deviceId}`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({uris:[state.current.uri]})});$('#clock').classList.remove('clock-hidden');controls()}function reveal(){if(!state.roundStarted||state.answerShown)return;state.answerShown=true;state.revealed.push(state.current);$('#mystery').classList.add('hidden');$('#answer').classList.remove('hidden');$('#cover').src=state.current.image;$('#answerYear').textContent=state.current.year;$('#answerTitle').textContent=state.current.displayTitle;$('#answerArtist').textContent=state.current.artist;$('#answerAlbum').textContent=state.current.album;timeline();historyList();controls()}function addTimelineMarkers(){
  const config=cfg(),el=$('#timeline'),span=Math.max(1,config.max-config.min);
  state.revealed.forEach((song,index)=>{const marker=document.createElement('div');marker.className='marker';marker.style.left=`${Math.max(2,Math.min(98,2+(song.year-config.min)/span*96))}%`;marker.style.top=index%2?'68px':'3px';marker.innerHTML=`<img src="${song.image}" alt=""><span>${song.year}</span>`;marker.title=`${song.displayTitle} – ${song.artist}`;el.append(marker);});
}
function timeline(){
  const config=cfg(),el=$('#timeline');el.querySelectorAll('.tick,.marker').forEach(x=>x.remove());const span=Math.max(1,config.max-config.min);
  for(let year=Math.ceil(config.min/10)*10;year<=config.max;year+=10){const tick=document.createElement('div');tick.className='tick';tick.style.left=`${2+(year-config.min)/span*96}%`;tick.innerHTML=`<span>${year}</span>`;el.append(tick);}
  addTimelineMarkers();
}
function historyList(){$('#history').innerHTML=state.revealed.length?[...state.revealed].reverse().map(song=>`<div class="hist-item"><img src="${song.image}"><div><strong>${song.year} · ${esc(song.displayTitle)}</strong><small>${esc(song.artist)}</small></div></div>`).join(''):'<div class="empty">Ingen låter avslørt ennå.</div>';}
function sleep(ms){return new Promise(resolve=>setTimeout(resolve,ms));}
async function withTimeout(promise,ms=1600){return Promise.race([promise,sleep(ms)]);}
async function next(){
  if(state.nextTransition)return;
  state.nextTransition=true;controls();
  try{
    if(!state.answerShown&&state.roundStarted){reveal();for(let sec=4;sec>0;sec--){$('#next').innerHTML=`<i class="fas fa-hourglass-half"></i>Neste låt om ${sec}`;await sleep(1000);}}
    try{await withTimeout(state.player?.pause(),1200);}catch{}
    const ready=await prepare();
    if(ready)await start();
  } catch(error){toast(`Kunne ikke starte neste låt: ${error.message}`,true);}
  finally{state.nextTransition=false;if(!state.finished){$('#next').innerHTML='<i class="fas fa-step-forward"></i>Neste låt';controls();}}
}
function finish(){state.finished=true;state.roundReady=false;state.roundStarted=false;$('#round').textContent='SPILLET ER FERDIG';$('#status').textContent='Ingen flere godkjente låter.';$('#next').innerHTML='Ingen låter igjen';$('#clock').classList.add('clock-hidden');controls();}
async function bg(){state.backgroundMode=!state.backgroundMode;await state.player.setVolume(state.backgroundMode?cfg().background:1);}
function formatTime(ms){const seconds=Math.max(0,Math.floor(ms/1000));return `${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,'0')}`;}
function updateClock(){if(!state.roundStarted)return;let position=state.basePosition;if(state.isPlaying)position+=Date.now()-state.baseTimestamp;$('#clock').textContent=formatTime(position);}
let snow=false;function applyTheme(){document.body.dataset.theme=cfg().theme;if(cfg().theme==='christmas'&&!snow){snow=true;const x=document.createElement('script');x.src='snow.js';document.body.append(x)}}function mode(){$('#modeLabel').textContent=cfg().mode==='original'?'ORIGINAL HITSTER':'ALLE SKAL MED'}
function init(){
  state.player=new Spotify.Player({name:'Andys Hitster',getOAuthToken:async cb=>{if(Date.now()>state.expiresAt-60000)await refresh();cb(state.token);},volume:1});
  state.player.addListener('ready',async({device_id})=>{state.deviceId=device_id;await api('https://api.spotify.com/v1/me/player',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({device_ids:[device_id],play:false})});await loadPlaylist();timeline();});
  state.player.addListener('player_state_changed',playerState=>{if(!playerState)return;state.basePosition=playerState.position||0;state.baseTimestamp=Date.now();state.isPlaying=!playerState.paused;$('#disc').classList.toggle('playing',state.isPlaying);$('#play i').className=state.isPlaying?'fas fa-pause':'fas fa-play';$('#play span').textContent=state.isPlaying?'Pause':'Spill';updateClock();});
  state.player.connect();
  clearInterval(state.timerId);state.timerId=setInterval(updateClock,250);
}
function openSettings(){$('#settingsModal').classList.remove('hidden');const c=cfg();$('#theme').value=c.theme;$('#gameMode').value=c.mode;$('#backgroundLevel').value=c.background*100;$('#minYear').value=c.min;$('#maxYear').value=c.max;$('#redirect').textContent=c.redirect}function saveSettings(){const id=playlistId($('#playlistId').value);localStorage.hsClient=$('#clientId').value;localStorage.hsPlaylist=id;localStorage.setItem(playlistKey(id),JSON.stringify({theme:$('#theme').value,mode:$('#gameMode').value,background:$('#backgroundLevel').value,min:$('#minYear').value,max:$('#maxYear').value}));applyTheme();mode();$('#settingsModal').classList.add('hidden');login()}
$('#home').onclick=()=>location.href='index.html';$('#settings').onclick=openSettings;$('#closeSettings').onclick=()=>$('#settingsModal').classList.add('hidden');$('#saveSettings').onclick=saveSettings;$('#logout').onclick=()=>{localStorage.removeItem('hsTokens');location.reload()};$('#auditBtn').onclick=()=>{$('#auditModal').classList.remove('hidden');renderAudit()};$('#closeAudit').onclick=()=>$('#auditModal').classList.add('hidden');$('#runAudit').onclick=runAudit;$('#clearBtn').onclick=()=>{localStorage.removeItem(fasitKey());location.reload()};$('#new').onclick=prepare;$('#start').onclick=start;$('#play').onclick=()=>state.player.togglePlay();$('#backgroundVolume').onclick=bg;$('#reveal').onclick=reveal;$('#next').onclick=next;$('#reset').onclick=()=>location.reload();
(async()=>{try{applyTheme();mode();controls();const q=new URLSearchParams(location.search);if(q.get('code')){if(q.get('state')!==sessionStorage.hss)throw Error('Ugyldig state');await exchange(q.get('code'))}await restore();if(state.token&&window.Spotify)init();else openSettings()}catch(e){toast(e.message,true)}})();window.onSpotifyWebPlaybackSDKReady=()=>{if(state.token)init()};
