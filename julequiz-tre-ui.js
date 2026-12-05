/* Julequiz tre-UI: flytter løsningsord til bunnen og gjør avspillingsknappene til julekuler på treet. */
(() => {
  'use strict';
  const style = document.createElement('style');
  style.textContent = `
    .stage { min-height: calc(100vh - 277px); }
    .neon { top: 45%; width: min(590px, 62vw); height: min(650px, 67vh); z-index: 3; }

    /* Løsningsord/fasit helt nederst, løsrevet fra treet */
    .word-panel {
      position: absolute !important;
      left: 50% !important;
      bottom: 1.8% !important;
      transform: translateX(-50%) !important;
      width: min(1100px, 94vw) !important;
      z-index: 30 !important;
      padding: 11px 22px 10px;
      border-radius: 14px;
      background: rgba(0,0,0,.62);
      border: 1px solid rgba(255,255,255,.16);
      box-shadow: 0 7px 25px rgba(0,0,0,.55);
      backdrop-filter: blur(4px);
      pointer-events: none;
    }
    .word { font-size: clamp(24px, 3.5vw, 52px) !important; line-height: 1.15; }
    .anagram { margin-top: 5px !important; font-size: clamp(14px, 1.7vw, 23px) !important; }

    /* Kontroller som store julekuler på selve treet */
    .controls {
      position: absolute !important;
      left: 50% !important;
      top: 46% !important;
      bottom: auto !important;
      transform: translate(-50%, -50%) !important;
      width: min(390px, 42vw);
      height: 245px;
      display: block !important;
      z-index: 18 !important;
      pointer-events: none;
    }
    .controls .round {
      position: absolute;
      width: 61px !important;
      height: 61px !important;
      border: 3px solid rgba(255,255,255,.42) !important;
      color: #080808 !important;
      font-size: 21px !important;
      box-shadow: inset -7px -9px 13px rgba(0,0,0,.22), 0 0 18px currentColor, 0 7px 12px rgba(0,0,0,.55) !important;
      pointer-events: auto;
      transition: transform .18s ease, filter .18s ease;
    }
    .controls .round::before {
      content: '';
      position: absolute;
      width: 19px;
      height: 9px;
      left: 50%;
      top: -10px;
      transform: translateX(-50%);
      border-radius: 4px 4px 1px 1px;
      background: #d3b45a;
      box-shadow: inset 0 0 3px #7f651e;
    }
    .controls .round::after {
      content: '';
      position: absolute;
      width: 15px;
      height: 9px;
      left: 50%;
      top: -18px;
      transform: translateX(-50%);
      border: 2px solid #d3b45a;
      border-bottom: 0;
      border-radius: 9px 9px 0 0;
    }
    #prevBtn { left: 14%; top: 37%; background: #d20d18 !important; }
    #playBtn { left: 50%; top: 65%; transform: translateX(-50%); background: #13bd55 !important; }
    #nextBtn { right: 14%; top: 37%; background: #ffcd08 !important; }
    #playBtn:hover { transform: translateX(-50%) scale(1.13) !important; }
    #prevBtn:hover, #nextBtn:hover { transform: scale(1.13) !important; }

    /* Små dekorasjonskuler */
    .tree-baubles { position:absolute; inset:0; z-index:10; pointer-events:none; }
    .tree-bauble {
      position:absolute; border-radius:50%;
      border:2px solid rgba(255,255,255,.36);
      box-shadow: inset -4px -5px 7px rgba(0,0,0,.25), 0 0 12px var(--glow), 0 5px 8px rgba(0,0,0,.4);
      animation: baubleGlow 2.8s ease-in-out infinite alternate;
    }
    .tree-bauble::before { content:''; position:absolute; width:8px; height:5px; background:#d3b45a; border-radius:2px; left:50%; top:-5px; transform:translateX(-50%); }
    .tree-bauble.red { background:#d20d18; --glow:#ff3141; }
    .tree-bauble.green { background:#1db954; --glow:#45ff89; }
    .tree-bauble.yellow { background:#ffcc00; --glow:#ffe96b; }
    @keyframes baubleGlow { from { filter:brightness(.88) } to { filter:brightness(1.25) } }

    @media(max-width:900px){
      .controls { width: min(360px, 62vw); height:220px; }
      .controls .round { width:54px !important; height:54px !important; }
      .word-panel { bottom:1% !important; }
      .neon { width:78vw; }
    }
  `;
  document.head.appendChild(style);

  const stage = document.querySelector('.stage');
  if (!stage || document.querySelector('.tree-baubles')) return;
  const layer = document.createElement('div');
  layer.className = 'tree-baubles';
  const ornaments = [
    ['red',46.2,31,20],['yellow',53.6,32.5,17],['green',49.2,36,14],
    ['yellow',43.8,40,15],['red',56.3,41,20],['green',51.8,44,16],
    ['red',40.8,48,18],['yellow',59.1,49,15],['green',46.2,52,19],
    ['yellow',54.4,55,18],['red',37.5,59,20],['green',61.9,60,17],
    ['red',49.7,62,15],['yellow',43.2,67,21],['green',57.4,68,18],
    ['yellow',34.8,72,16],['red',64.8,73,20],['green',50.5,76,15]
  ];
  ornaments.forEach(([color,left,top,size],i) => {
    const b = document.createElement('span');
    b.className = `tree-bauble ${color}`;
    b.style.left = `${left}%`; b.style.top = `${top}%`;
    b.style.width = b.style.height = `${size}px`;
    b.style.animationDelay = `${(i%6)*.22}s`;
    layer.appendChild(b);
  });
  stage.appendChild(layer);
})();
