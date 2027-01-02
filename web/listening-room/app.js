(() => {
 'use strict';
 const $=id=>document.getElementById(id),webapp=window.Telegram?.WebApp,initData=webapp?.initData||'';
 const icons={home:'<path d="m3 10 9-7 9 7v10H5V10"/><path d="M9 20v-6h6v6"/>',search:'<circle cx="11" cy="11" r="6"/><path d="m16 16 5 5"/>',library:'<path d="M4 4h4v16H4zM11 4h4v16h-4zM17 5l3-1 3 15-3 1z"/>',queue:'<path d="M4 6h16M4 11h16M4 16h10M18 15v6m-3-3h6"/>',rooms:'<path d="M4 9v6m4-10v14m4-16v18m4-16v14m4-10v6"/>',settings:'<circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M4.9 4.9 7 7m10 10 2.1 2.1M19.1 4.9 17 7M7 17l-2.1 2.1"/><circle cx="12" cy="12" r="7"/>',plus:'<path d="M12 5v14M5 12h14"/>',play:'<path d="m9 5 11 7-11 7z"/>',pause:'<path d="M9 5v14m6-14v14"/>',prev:'<path d="M5 5v14m14-14L8 12l11 7z"/>',next:'<path d="M19 5v14M5 5l11 7-11 7z"/>',volume:'<path d="m3 9 5 0 5-5v16l-5-5H3zM17 8c2 2 2 6 0 8m3-11c4 4 4 10 0 14"/>',heart:'<path d="M12 20 4.5 12.5C-1 7 7 1 12 7c5-6 13 0 7.5 5.5Z"/>',more:'<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',close:'<path d="m6 6 12 12M18 6 6 18"/>',music:'<path d="M9 18V5l12-2v13"/><ellipse cx="6" cy="18" rx="3" ry="2"/><ellipse cx="18" cy="16" rx="3" ry="2"/>',arrow:'<path d="M4 12h16m-6-6 6 6-6 6"/>',back:'<path d="M20 12H4m6-6-6 6 6 6"/>',shuffle:'<path d="M4 6h2c5 0 7 12 12 12h2m-4-4 4 4-4 4M4 18h2c2 0 4-2 5-5m2-2c1-3 3-5 5-5h2m-4-4 4 4-4 4"/>',repeat:'<path d="M17 2l4 4-4 4M21 6H7a4 4 0 0 0-4 4m4 12-4-4 4-4M3 18h14a4 4 0 0 0 4-4"/>',clock:'<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 3"/>',trash:'<path d="M4 7h16m-12 0V4h8v3M6 7l1 13h10l1-13m-8 3v7m4-7v7"/>',check:'<path d="m4 12 5 5L20 6"/>',share:'<path d="M12 15V3m-5 5 5-5 5 5M5 13v7h14v-7"/>',up:'<path d="m6 15 6-6 6 6"/>',down:'<path d="m6 9 6 6 6-6"/>',user:'<circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>',expand:'<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>',adult:'<circle cx="12" cy="12" r="9"/><path d="M9 15c2 2 4 2 6 0M9 9h.01M15 9h.01"/>',ai:'<path d="m12 2 2.2 6.3L21 11l-6.8 2.7L12 20l-2.2-6.3L3 11l6.8-2.7z"/>',menu:'<path d="M4 6h16M4 12h16M4 18h16"/>',image:'<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m4 17 5-5 4 4 3-3 4 4"/>',mic:'<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',code:'<path d="m8 8-4 4 4 4m8-8 4 4-4 4m-3-10-2 12"/>'};
  icons.games='<path d="M8 8h8a5 5 0 0 1 5 5l1 4a2 2 0 0 1-3 2l-4-3H9l-4 3a2 2 0 0 1-3-2l1-4a5 5 0 0 1 5-5Z"/><path d="M8 10v5m-2-2.5h4m6 0h1m2 2h1"/>';
  icons.adult='<circle cx="12" cy="12" r="9"/><path d="M12 8v5m0 3h.01"/>';
  icons.lyrics='<path d="M4 6h16M4 11h12M4 16h14M4 21h9"/>';
  icons.pip='<rect x="3" y="5" width="18" height="14" rx="2"/><rect x="12" y="12" width="7" height="5" rx="1"/>';
  icons.fullscreen='<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>';
  icons.film='<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4m-4 6h4m10-6h4m-4 6h4"/>';
  icons.fire='<path d="M12 22c4.4 0 7-3 7-7 0-3-2-5-3-7-1 2-2 3-3 3 0-3-1-6-4-9 0 4-2 6-3 8-1 1.5-1 3.5-1 5 0 4 2.6 7 7 7Z"/>';
  icons.spark='<path d="m12 2 1.8 5.2L19 9l-5.2 1.8L12 16l-1.8-5.2L5 9l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z"/>';
  icons.speed='<circle cx="12" cy="14" r="7"/><path d="m12 14 4-4M9 3h6"/>';
  icons.mute='<path d="m3 9 5 0 5-5v16l-5-5H3zM17 9l4 6m0-6-4 6"/>';
 const icon=(name)=>{const i=document.createElement('i');i.dataset.icon=name;i.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true">'+(icons[name]||icons.music)+'</svg>';return i};
 function paint(root=document){for(const i of root.querySelectorAll('i[data-icon]'))if(!i.firstChild)i.append(icon(i.dataset.icon).firstChild)}
 const el=(tag,cls='',text)=>{const node=document.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=String(text);return node};
 const add=(node,...children)=>{for(const child of children)if(child)node.append(child);return node};
 const click=(label,fn,cls='secondary',glyph)=>{const b=el('button',cls);if(glyph)b.append(icon(glyph));if(label)b.append(document.createTextNode(label));b.addEventListener('click',()=>Promise.resolve().then(fn).catch(e=>toast(e.message||'Action failed')));return b};
 const ib=(glyph,label,fn,cls='icon-button')=>{const b=click('',fn,cls,glyph);b.setAttribute('aria-label',label);b.title=label;return b};
 const line=(title,extra)=>add(el('div','section-heading'),el('h2','',title),extra);
 const empty=(heading,detail,action,glyph='music')=>add(el('div','empty'),icon(glyph),el('strong','',heading),el('p','',detail),action);
 const time=s=>Math.floor(Math.max(0,s||0)/60)+':'+String(Math.floor(Math.max(0,s||0)%60)).padStart(2,'0');
 const bytes=n=>Math.round((n||0)/1048576*10)/10+' MB';
  let session='',dashboard={tracks:[],playlists:[],recent:[],history:[]},player={queue:[],current:null,position:0,volume:.85,repeat:'off',shuffle:false,speed:1,autoplay:false,theme:'dark',mode:'audio'};
 let page='home',libraryTab='tracks',selectedPlaylist=null,searchQuery='',saveTimer,saveChain=Promise.resolve(),toastTimer,modalCleanup;
 let gameData=null,gameChallenge=null,gameTimer=null,gameBusy=false,gameAnswers=[],gameTapsStart=0,searchSerial=0;
  let privateAccess=null,privateAccessSerial=0,bufferedMedia=null;
  let adultAccess={enabled:true,consent:false},adultAccessSerial=0,adultQuery='',apiMode='audio',apiQuality=0,apiSerial=0;
  const externalTracks=new Map(),externalLinks=new Map();let externalQueue=[];
  let loadedTrack=null,fullDragging=false,dragging=false,lastHeard=null,sleepUntil=0,sleepTimer,mediaUnlocked=false;
 let roomToken=null,roomState=null,roomError=null,roomInfo={own:null,shareBase:null},roomPoll=null,roomBusy=false,roomEnabled=false,roomLoaded=null,roomLoading=false,roomBlob=null,roomReactionId=0,roomDrag=false,roomSample=0,roomChatSerial=-1,roomQueueSignature='',roomMemberSignature='',roomAdultNeeded=false,roomCoverSignature='';
  const personalAudio=$('audio'),personalVideo=$('personalVideo'),roomAudio=$('roomAudio'),roomVideo=$('roomVideo'),view=$('view');let audio=personalAudio;
  let bufferTimer=null,lastVolume=.85,lyricCache=new Map(),lyricTimer=null,lyricAbort=null,recentSearches=[],backHandler=null;
  let aiStatus=null,aiMessages=[],aiImageJob=null,aiImageUrl='',aiImagePrompt='',aiImageModel='',aiImageRatio='1:1',aiMode='chat',aiBusy=false,aiPollTimer=null;
  const mb={tab:'home',home:null,detail:null,query:'',type:0,page:1,genre:'',sort:'',serial:0,banner:0,se:0,ep:1,available:true,loading:false};
  let dashReady=null;
  function toast(text){const n=$('toast');n.textContent=text;n.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>n.hidden=true,3600)}
  const clientLogs=[],pendingLogs=[];
  let logFlushBusy=false,logFlushAt=0,logFlushTimer=null;
  function flushClientLogs(){
   if(logFlushBusy||Date.now()-logFlushAt<1500||!initData)return;
   if(!pendingLogs.length)return;
   logFlushBusy=true;logFlushAt=Date.now();
   const entries=pendingLogs.splice(0,12);
   fetch('/api/moviebox/log',{method:'POST',cache:'no-store',
    headers:{authorization:'TMA '+initData,'content-type':'application/json'},
    body:JSON.stringify({entries})}).catch(()=>{}).finally(()=>{logFlushBusy=false;if(pendingLogs.length)scheduleLogFlush()});
  }
  function scheduleLogFlush(){if(logFlushTimer)return;logFlushTimer=setTimeout(()=>{logFlushTimer=null;flushClientLogs()},400)}
  function logClient(level,scope,msg,error){
   try{
    const clean=String(msg).replace(/([?&](?:t|token|sig)=)[^&\s]+/gi,'$1[redacted]').replace(/https?:\/\/\S+/gi,'[url]').slice(0,600);
    const entry={ts:new Date().toISOString(),level,scope,msg:clean};
    if(error!==undefined)entry.error=String(error?.stack||error?.message||error).slice(0,800).replace(/https?:\/\/\S+/gi,'[url]');
    clientLogs.push(entry);if(clientLogs.length>200)clientLogs.shift();
    window.__vynoxLogs=clientLogs;
    (console[level]||console.log)('[vynox:'+scope+']',clean,error===undefined?'':error);
    if((level==='warn'||level==='error')&&scope!=='api'){
     pendingLogs.push(entry);if(pendingLogs.length>40)pendingLogs.shift();scheduleLogFlush();
    }
   }catch{}
  }
  window.addEventListener?.('error',e=>logClient('error','client',`${e.message||'error'} @ ${e.filename||''}:${e.lineno||0}`,e.error));
  window.addEventListener?.('unhandledrejection',e=>logClient('error','client','unhandled rejection',e.reason));
  function haptic(style='light'){try{webapp?.HapticFeedback?.impactOccurred?.(style)}catch{}}
  function mediaStatus(text,busy=false){const pill=$('connection');if(!pill)return;const label=pill.querySelectorAll('span')[1];if(label)label.textContent=text||'Connected';pill.classList.toggle('busy',!!busy)}
  function delayBuffer(text){clearTimeout(bufferTimer);bufferTimer=setTimeout(()=>{bufferTimer=null;if(audio&&!audio.paused&&audio.readyState<3)mediaStatus(text,true)},400)}
  function clearBuffer(){clearTimeout(bufferTimer);bufferTimer=null;mediaStatus('Connected')}
  function syncTelegramChrome(){try{
   const dark=document.documentElement.dataset.theme!=='light',color=dark?'#080c17':'#f4f8ff';
   for(const method of ['setHeaderColor','setBackgroundColor','setBottomBarColor'])webapp?.[method]?.(color);
  }catch{}}
  function syncBackButton(){const back=webapp?.BackButton;if(!back?.show||!back?.hide)return;
   const visible=!$('modal').hidden||page!=='home';
   try{if(visible){if(!backHandler){backHandler=()=>{if(!$('modal').hidden)closeModal();else show('home')};back.onClick?.(backHandler)}back.show();}
    else{back.hide();if(backHandler){back.offClick?.(backHandler);backHandler=null}}}catch{}}
 function gate(title,text,denied=false){closeModal();clearBufferedMedia();$('gate').hidden=false;$('app').hidden=true;$('gateTitle').textContent=title;$('gateText').textContent=text;$('gate').classList.toggle('denied',denied);audio.pause();roomAudio.pause();roomVideo.pause()}
  async function api(path,opts={},retried=false){
   const {body,raw,headers={},...rest}=opts;
   const res=await fetch(path,{method:body!==undefined||raw!==undefined?'POST':'GET',cache:'no-store',
    headers:{authorization:'TMA '+initData,...(session?{'x-vynox-session':session}:{}),...(body!==undefined?{'content-type':'application/json'}:{}),...headers},
    ...(body!==undefined?{body:JSON.stringify(body)}:raw!==undefined?{body:raw}:{}),...rest});
   if(!res.ok){const error=await res.json().catch(()=>({error:'Connection unavailable'}));
    if(path.startsWith('/api/player/')&&res.status===409&&!retried&&path!=='/api/player/bootstrap'){
     try{const boot=await fetch('/api/player/bootstrap',{cache:'no-store',headers:{authorization:'TMA '+initData,...(session?{'x-vynox-session':session}:{})}});
      if(boot.ok){const data=await boot.json();session=data.session;apply(data);return api(path,opts,true);}
     }catch{}
    }
    if(path.startsWith('/api/player/')&&(res.status===401||res.status===409)){gate('Access denied — open in Telegram',error.error||'Your session expired.',true);session='';}
     logClient('warn','api',`${path.split('?')[0]} status=${res.status} ${error.error||''}`);
     const e=new Error(error.error||'Action failed');e.status=res.status;e.data=error;throw e;}
   return res;
  }
  async function keepAlive(){if(!session)return;try{const data=await json('/api/player/bootstrap');session=data.session;apply(data);if(page==='adult')void refreshAdultAccess()}catch{}}
 async function json(path,body){return (await api(path,body===undefined?{}:{body})).json()}
  const own=id=>dashboard.tracks.find(t=>t.id===id)||externalTracks.get(id);
  const localTrack=id=>dashboard.tracks.some(t=>t.id===id);
  const activeQueue=()=>player.current&&externalTracks.has(player.current)?externalQueue.filter(id=>own(id)):player.queue.filter(id=>own(id));
  function registerHistory(){for(const item of dashboard.history||[])
   if(item&&typeof item==='object'&&typeof item.id==='string'&&item.resultId&&!externalTracks.has(item.id))
    externalTracks.set(item.id,{...item,audio:true,streams:{},streamsReady:false});}
  function apply(data){if(data.tracks)dashboard.tracks=data.tracks;if(data.playlists)dashboard.playlists=data.playlists;if(data.recent)dashboard.recent=data.recent;
    if(Array.isArray(data.history))dashboard.history=data.history;registerHistory();
    player.queue=player.queue.filter(id=>localTrack(id));if(player.current&&!own(player.current)){audio.pause();clearBufferedMedia();loadedTrack=null;player.current=null;player.position=0;player.mode='audio';}
    updateDock();renderRail();}
  const recentTracks=()=>(Array.isArray(dashboard.history)&&dashboard.history.length?dashboard.history:dashboard.recent)
    .map(item=>typeof item==='string'?own(item):item&&typeof item==='object'?own(item.id)||item:null)
    .filter(t=>t&&typeof t.id==='string');
  function setTheme(){document.documentElement.dataset.theme=player.theme;syncTelegramChrome()}
  function scheduleSave(delay=400){
   if(!session)return;clearTimeout(saveTimer);saveTimer=setTimeout(()=>{
    if(loadedTrack===player.current&&audio.readyState>=1&&Number.isFinite(audio.currentTime))player.position=audio.currentTime;
    const data={...player,queue:player.queue.filter(localTrack),current:player.current&&localTrack(player.current)?player.current:null};
    saveChain=saveChain.catch(()=>{}).then(()=>json('/api/player/state',data)).catch(e=>{if(session)toast(e.message)});
   },delay);
  }
  function art(t,large=false){const a=el('div','art');a.dataset.tone=String((t?.title||'V').split('').reduce((sum,c)=>sum+c.charCodeAt(0),0)%5);a.append(el('span','','V'));
   const src=t?.thumb||(t?.art?'/api/player/media?kind=art&id='+encodeURIComponent(t.id):'');
   if(src){const img=document.createElement('img');img.alt='';img.src=src;img.loading=large?'eager':'lazy';img.onerror=()=>img.remove();a.append(img)}
   return a;
  }
 function metadata(t){return add(el('div','track-meta'),el('strong','',t.title),el('small','',(t.artist||(t.kind==='video'?'Private video':'Private audio'))+' · '+time(t.seconds)))}
 function trackRow(t,options={}){
  const row=el('div','track-row'+(player.current===t.id?' current':''));
  const artwork=art(t);const play=el('button');play.className='track-meta';play.append(metadata(t));
   play.setAttribute('aria-label','Play '+t.title);play.addEventListener('click',()=>t.resultId&&options.history?playTrack(t.id,options.collection):chooseLocal(t,options.collection));
   artwork.addEventListener('click',()=>t.resultId&&options.history?playTrack(t.id,options.collection):chooseLocal(t,options.collection));if(t.kind==='video')artwork.classList.add('video-art');
   const actions=el('div','track-actions');
   if(!options.compact&&localTrack(t.id)){actions.append(ib('heart',t.favorite?'Remove favorite':'Favorite',()=>favorite(t),t.favorite?'icon-button liked':'icon-button'));
    if(options.queue){const i=player.queue.indexOf(t.id);if(i>0)actions.append(ib('up','Move up',()=>moveQueue(i,-1)));
     if(i>=0&&i<player.queue.length-1)actions.append(ib('down','Move down',()=>moveQueue(i,1)));
     actions.append(ib('close','Remove from queue',()=>removeQueue(t.id)));
    }else actions.append(ib('more','Track actions',()=>trackMenu(t,options.playlist,options.history)));
   }else if(!options.compact)actions.append(ib('more','Track actions',()=>trackMenu(t,options.playlist,options.history)));
  row.append(artwork,play,actions);return row;
 }
 function list(items,options={}){
  if(!items.length)return empty(options.emptyTitle||'Nothing here yet',options.emptyText||'Add your own audio and make this space yours.',options.action);
  const wrap=el('div','listbox');for(const t of items)wrap.append(trackRow(t,options));return wrap;
 }
  function tiles(items){const grid=el('div','tiles');for(const t of items){const b=el('button','tile');b.setAttribute('aria-label','Play '+t.title);b.append(art(t,true),el('b','',t.title),el('small','',(t.artist||(t.kind==='video'?'Private video':'Private audio'))+' · '+time(t.seconds)));b.onclick=()=>t.resultId?playTrack(t.id):chooseLocal(t);grid.append(b);}return grid}
  function trackMenu(t,playlist,history){
   const local=localTrack(t.id),body=el('div','stack');
   body.append(trackRow(t,{compact:true}),click('Play now',()=>{closeModal();local?chooseLocal(t):playTrack(t.id)},'primary','play'));
   if(local)body.append(saveMediaLink(t.id,t.kind==='video'?'video':'audio'));
   body.append(click('Play next',()=>{playNext(t.id);closeModal()},'secondary','queue'),
    click('Add to queue',()=>{local?enqueue([t.id]):enqueueApiResult(t);closeModal();toast('Added to queue')},'secondary','queue'));
   if(local)body.append(click('Add to playlist',()=>playlistPicker(t),'secondary','plus'),
    click(t.favorite?'Remove from favorites':'Add to favorites',async()=>{await favorite(t);closeModal()},'secondary','heart'),
    ...(t.audio!==false?[click('Make a Listening Room',()=>{closeModal();show('rooms');createRoomDialog()},'secondary','rooms')]:[]),
    ...(roomToken&&roomState?.host?[click('Play in room',()=>roomPlayLocal(t.id),'secondary','rooms')]:[]));
   if(playlist)body.append(click('Remove from this playlist',async()=>{apply(await json('/api/player/playlist',{action:'remove',id:playlist,track:t.id}));closeModal();render()},'secondary','close'));
   if(history)body.append(click('Remove from history',async()=>{apply(await json('/api/player/history',{id:t.id}));closeModal();render()},'secondary','clock'));
   if(local)body.append(click('Delete from my library',()=>confirmDialog('Delete this media?','Removes this track, its queue entries, favorites and playlist references.',async()=>{apply(await json('/api/player/delete',{id:t.id}));closeModal();render();toast('Removed from your library') }),'secondary danger','trash'));
   modal('Track actions',body)
  }
 async function favorite(t){apply(await json('/api/player/favorite',{id:t.id,on:!t.favorite}));render();toast(t.favorite?'Removed from favorites':'Saved to favorites')}
  function enqueue(ids){for(const id of ids)if(own(id)&&!player.queue.includes(id)&&player.queue.length<100)player.queue.push(id);scheduleSave();renderRail();if(page==='queue')render()}
  function playNext(id){const t=own(id);if(!t)return;
   if(externalTracks.has(id)){const from=externalQueue.indexOf(id);if(from>=0)externalQueue.splice(from,1);
    const pos=player.current&&externalTracks.has(player.current)?externalQueue.indexOf(player.current):-1;
    externalQueue.splice(pos<0?0:pos+1,0,id);}
   else{const from=player.queue.indexOf(id);if(from>=0)player.queue.splice(from,1);
    const pos=player.current&&localTrack(player.current)?player.queue.indexOf(player.current):-1;
    if(pos<0)player.queue.unshift(id);else player.queue.splice(pos+1,0,id);
    if(player.queue.length>100)player.queue.length=100;}
   scheduleSave();renderRail();if(page==='queue')render();haptic();toast('Playing next');}
  function moveQueue(index,delta){const next=index+delta;if(next<0||next>=player.queue.length)return;[player.queue[index],player.queue[next]]=[player.queue[next],player.queue[index]];scheduleSave();render()}
 function removeQueue(id){const index=player.queue.indexOf(id);if(index<0)return;player.queue.splice(index,1);
  if(player.current===id){audio.pause();clearBufferedMedia();audio.removeAttribute('src');audio.load();loadedTrack=null;player.current=null;player.position=0;player.mode='audio';}scheduleSave();render();updateDock()}
 function selectTrack(id,collection,requestedMode,sourceChoice){const t=own(id);if(!t)return false;
   if(collection&&externalTracks.has(id))externalQueue=[...new Set(collection.filter(i=>externalTracks.has(i)))];
   else{if(collection)player.queue=[...new Set(collection.filter(i=>localTrack(i)))];if(localTrack(id)&&!player.queue.includes(id))player.queue.push(id);}
  const same=player.current===id,preferred=requestedMode||(same?player.mode:null);
  const mode=t.kind==='video'&&(t.audio===false||preferred!=='audio')?'video':'audio';
  const target=mode==='video'?personalVideo:personalAudio;
  const previousBuffer=bufferedMedia;
  const nextBuffer=sourceChoice&&sourceChoice!=='stream'?sourceChoice:sourceChoice==='stream'?null:previousBuffer?.id===id&&previousBuffer.mode===mode?previousBuffer:null;
  const mediaUrl=nextBuffer?.url||t.streams?.[mode]||localMediaUrl(id,mode);
  if(!same){player.current=id;player.position=0;lastHeard=null}
  else if(loadedTrack===id&&audio.readyState>=1&&Number.isFinite(audio.currentTime))player.position=audio.currentTime;
  player.mode=mode;
    if(loadedTrack!==id||audio!==target||audio.getAttribute('src')!==mediaUrl){if(audio!==target){audio.pause();audio.removeAttribute('src');audio.load();audio=target}if(loadedTrack!==id)for(const m of [personalAudio,personalVideo]){delete m.dataset.unlock;m.dataset.recoveries='0';m.dataset.lastRecover='0'}loadedTrack=id;audio.src=mediaUrl;audio.volume=player.volume;audio.playbackRate=player.speed;
   const offset=player.position,source=audio;source.addEventListener('loadedmetadata',()=>{if(audio===source&&loadedTrack===id&&offset>0)source.currentTime=Math.min(offset,source.duration||offset)},{once:true});audio.load();}
  bufferedMedia=nextBuffer;if(previousBuffer&&previousBuffer!==nextBuffer)URL.revokeObjectURL(previousBuffer.url);
  return true;
 }
  function playTrack(id,collection,automatic=false,mode,sourceChoice){if($('modalBody').querySelector('.provider-embed'))closeModal();if(roomToken)leaveRoom(false);
   const ext=externalTracks.get(id),wanted=mode||(ext?.section==='adult'?'video':ext?.kind==='video'?'video':'audio');
   if(ext?.resultId&&!ext.streams?.[wanted]&&!sourceChoice){void ensureExternalStream(ext,wanted)
    .then(()=>playTrack(id,collection,automatic,mode,sourceChoice)).catch(e=>toast(e.message||'This track has expired. Search again.'));return;}
   if(!selectTrack(id,collection,mode,sourceChoice))return;haptic();
    if((!automatic&&player.mode==='video')||$('fullProgress'))fullPlayer();void resumeMedia(audio);scheduleSave();updateDock();renderRail();if(page==='queue')render()}
   function togglePersonal(){if($('modalBody').querySelector('.provider-embed'))closeModal();if(!player.current){const first=externalQueue.find(id=>own(id))||player.queue.find(id=>own(id))||dashboard.tracks[0]?.id;if(first)playTrack(first);else{show('search');toast('Search for music to start playing.');}return;}
   if(!selectTrack(player.current))return;if(audio.paused){if(player.mode==='video'&&!$('fullProgress'))fullPlayer();void resumeMedia(audio);}else audio.pause();}
 function nextPersonal(automatic=false){
  if(automatic&&player.repeat==='one'&&player.current){audio.currentTime=0;audio.play().catch(()=>{});return}
  const queue=activeQueue(),index=queue.indexOf(player.current);let next;
  if(player.shuffle&&queue.length>1){const choices=queue.filter(id=>id!==player.current);next=choices[Math.floor(Math.random()*choices.length)]}
  else next=queue[index+1];
  if(!next&&player.repeat==='all')next=queue[0];
  if(!next&&player.autoplay&&!externalTracks.has(player.current)){const choices=dashboard.tracks.filter(t=>!queue.includes(t.id));next=choices[0]?.id}
  if(next)playTrack(next,undefined,automatic);else{audio.pause();player.position=audio.duration||0;scheduleSave();updateDock();if(!automatic)toast('End of queue')}
 }
  function previousPersonal(){if(audio.currentTime>3){audio.currentTime=0;return}const queue=activeQueue(),i=queue.indexOf(player.current);if(i>0)playTrack(queue[i-1]);else if(player.repeat==='all')playTrack(queue.at(-1));else if(player.current)audio.currentTime=0}
  function setVolume(v){player.volume=Math.max(0,Math.min(1,Number(v)));if(player.volume>0)lastVolume=player.volume;
    personalAudio.volume=personalVideo.volume=audio.volume=roomAudio.volume=roomVideo.volume=player.volume;
   scheduleSave();$('volume').value=player.volume;const full=$('fullVolume');if(full)full.value=player.volume;
   const mute=$('mute');if(mute){setIcon(mute,player.volume?'volume':'mute');mute.setAttribute('aria-label',player.volume?'Mute':'Unmute');mute.title=player.volume?'Mute':'Unmute';}}
  function toggleMute(){haptic();setVolume(player.volume?0:lastVolume||.85)}
 function seekPersonal(v){if(loadedTrack&&Number.isFinite(audio.duration)){audio.currentTime=Math.min(Number(v),audio.duration);player.position=audio.currentTime;scheduleSave()}}
 function nowProgress(){
  const r=roomToken&&roomState,t=own(player.current),duration=r?r.duration:t?.seconds||0;
  const pos=r?Math.min(r.duration,r.position+(r.playing?(performance.now()-roomSample)/1000:0)):loadedTrack===player.current&&audio.readyState>=1&&Number.isFinite(audio.currentTime)?audio.currentTime:player.position;
  $('elapsed').textContent=time(pos);$('length').textContent=time(duration);$('progress').max=duration||1;
  if(!dragging)$('progress').value=pos||0;$('progress').disabled=!!r&&!r.host;
  const full=$('fullProgress');if(full){full.max=duration||1;if(!fullDragging)full.value=pos||0;$('fullElapsed').textContent=time(pos);$('fullLength').textContent=time(duration)}
  const roomSeek=$('roomSeek');if(roomSeek&&r&&!roomDrag){roomSeek.max=duration;roomSeek.value=pos;$('roomTime').textContent=time(pos)+' / '+time(duration)}
  const fullPanel=$('modalBody').querySelector('.full-player');if(fullPanel)fullPanel.classList.toggle('playing',!audio.paused&&!r);
  const dockArt=$('nowArtwork');if(dockArt)dockArt.classList.toggle('playing',!audio.paused||!!r?.playing);
 }
 function setIcon(node,name){node.replaceChildren(icon(name))}
 function updateDock(){
  const r=roomToken&&roomState,t=own(player.current),title=r?r.title:t?.title||'No track selected';
  $('nowTitle').textContent=title;$('nowArtist').textContent=r?'Shared Listening Room':(t?(t.artist||'Private media')+' · '+(player.mode==='video'?'Video':'Audio'):'Your music, your space');
  const key=r?'room:'+r.track:t?.id||'empty';const currentArt=$('nowArtwork');
  if(currentArt&&currentArt.dataset.key!==key){currentArt.dataset.key=key;const src=art(r?null:t);currentArt.replaceChildren(...src.childNodes);currentArt.dataset.tone=src.dataset.tone}
   setIcon($('togglePlay'),r?(r.playing?'pause':'play'):audio.paused?'play':'pause');$('togglePlay').setAttribute('aria-label',r?r.host?(r.playing?'Pause room':'Play room'):'Open room':audio.paused?'Play':'Pause');
   const fullPanel=$('modalBody').querySelector('.full-player');if(fullPanel)fullPanel.classList.toggle('playing',!audio.paused&&!r);
   const dockArt=$('nowArtwork');if(dockArt)dockArt.classList.toggle('playing',!audio.paused||r?.playing);
  $('prev').disabled=!!r&&!r.host;$('next').disabled=!!r&&!r.host;
  const full=$('fullPlay');if(full)setIcon(full,audio.paused?'play':'pause');
  nowProgress();
 }
 function renderRail(){const container=$('railQueue');container.replaceChildren(list(player.queue.map(own).filter(Boolean).slice(0,6),{compact:true,emptyTitle:'Your queue is quiet',emptyText:'Tap a track to start.'}))}
  function modal(title,body,cleanup){if(modalCleanup)modalCleanup();modalCleanup=cleanup;$('modalTitle').textContent=title;$('modalBody').replaceChildren(body);$('modal').hidden=false;syncBackButton()}
  function closeModal(){fullDragging=false;if(modalCleanup)modalCleanup();modalCleanup=null;$('modal').hidden=true;$('modalBody').replaceChildren();syncBackButton()}
 function confirmDialog(title,description,fn){modal(title,add(el('div','stack'),el('p','subheading',description),click('Confirm',fn,'primary'),click('Cancel',closeModal)))}
  function fullPlayer(){if(roomToken){show('rooms');return}const t=own(player.current);if(!t){show('library');return}
   if(loadedTrack!==t.id)selectTrack(t.id);const p=el('div','full-player');let cleanup;
   if(player.mode==='video'){const host=el('div','video-host');p.append(host);cleanup=()=>{$('mediaParking').append(personalVideo);personalVideo.controls=false};}
    else p.append(add(el('div','vinyl-wrap'),art(t,true),el('div','vinyl-arm')));
   p.append(el('h2','',t.title),el('p','',t.artist||(t.kind==='video'?(t.audio===false?'18+ video':'Private video'):'Private audio')));
   const range=document.createElement('input');range.type='range';range.step='.1';range.min='0';range.id='fullProgress';range.setAttribute('aria-label','Full player seek');range.onpointerdown=()=>fullDragging=true;range.onpointercancel=()=>fullDragging=false;range.onchange=()=>{fullDragging=false;seekPersonal(range.value)};
   const elapsed=el('span','','0:00');elapsed.id='fullElapsed';const length=el('span','','0:00');length.id='fullLength';p.append(range,add(el('div','time-row'),elapsed,length));
   const play=ib(audio.paused?'play':'pause','Play or pause',togglePersonal,'play-btn');play.id='fullPlay';
   const shuffle=ib('shuffle','Shuffle',()=>{player.shuffle=!player.shuffle;scheduleSave();closeModal();fullPlayer()},'icon-button'+(player.shuffle?' liked':''));
   const repeat=ib('repeat','Repeat '+player.repeat,()=>{cycleRepeat();closeModal();fullPlayer()});
   p.append(add(el('div','big-transport'),shuffle,ib('prev','Previous',previousPersonal),play,ib('next','Next',()=>nextPersonal()),repeat));
   p.append(add(el('div','time-row'),el('span','','Repeat: '+player.repeat),el('span','','Shuffle: '+(player.shuffle?'on':'off'))));
   const volume=document.createElement('input');volume.type='range';volume.min='0';volume.max='1';volume.step='.01';volume.value=player.volume;volume.id='fullVolume';volume.setAttribute('aria-label','Volume');volume.oninput=()=>setVolume(volume.value);
   const extras=el('div','button-row');extras.append(add(el('label','field'),el('strong','','Volume'),volume));
    extras.append(choose([['.75','0.75×'],['1','1×'],['1.25','1.25×'],['1.5','1.5×']],String(player.speed),v=>{player.speed=Number(v);personalAudio.playbackRate=personalVideo.playbackRate=audio.playbackRate=player.speed;scheduleSave()}));
     extras.append(click('Lyrics',()=>openLyrics(t),'secondary','lyrics'));
     if(t.resultId)extras.append(ib('share','Copy permalink',()=>copyPermalink(t),'icon-button','share'));
   if(player.mode==='video')extras.append(ib('fullscreen','Fullscreen',()=>fullscreenVideo(),'icon-button','fullscreen'));
   if(player.mode==='video'&&t.resultId)extras.append(ib('pip','Picture in picture',()=>pictureInPicture(),'icon-button','pip'));
   p.append(extras);
   if(localTrack(t.id))p.append(click(t.favorite?'Remove favorite':'Favorite',()=>favorite(t),'secondary','heart'));
   if(t.kind==='video'&&t.audio!==false&&!t.resultId)p.append(add(el('div','mode-switch button-row'),click('Audio',()=>switchLocalMode('audio'),'chip'+(player.mode==='audio'?' active':''),'music'),click('Video',()=>switchLocalMode('video'),'chip'+(player.mode==='video'?' active':''),'play')));
    if(t.resultId&&player.mode==='video'&&t.section==='youtube'){
     const qualities=el('div','chips quality-bar');qualities.append(el('span','eyebrow','VIDEO QUALITY · '+(t.quality||(apiQuality?apiQuality+'p':'AUTO'))));
     for(const [height,label] of [[0,'Auto'],[360,'360p'],[480,'480p'],[720,'720p']])qualities.append(click(label,()=>switchApiQuality(height),'chip'+(apiQuality===height?' active':'')));
     p.append(qualities);
    }
   modal(player.mode==='video'?'Now watching':'Now playing',p,cleanup);if(player.mode==='video'){p.querySelector('.video-host').append(personalVideo);personalVideo.controls=true;}nowProgress()
  }
  async function fullscreenVideo(){try{if(personalVideo.requestFullscreen)await personalVideo.requestFullscreen();else if(personalVideo.webkitEnterFullscreen)personalVideo.webkitEnterFullscreen();else toast('Use the video controls for fullscreen.')}catch{toast('Use the video controls for fullscreen.')}}
  async function pictureInPicture(){try{if(document.pictureInPictureElement)await document.exitPictureInPicture();else if(personalVideo.requestPictureInPicture)await personalVideo.requestPictureInPicture();else toast('Picture in picture is unavailable here.')}catch{toast('Picture in picture is unavailable here.')}}
   const lrcTime=s=>{const m=/^\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/.exec(s.trim());return m?Number(m[1])*60+Number(m[2])+Number((m[3]||'0').padEnd(3,'0'))/1000:null};
   function parseLyrics(data){
    const offset=Number.isFinite(Number(data?.offset))?Math.round(Number(data.offset)):0;
    const raw=Array.isArray(data?.lines)?data.lines:typeof data?.lyrics==='string'?data.lyrics.split(/\r?\n/):typeof data?.text==='string'?data.text.split(/\r?\n/):[];
    const lines=[];let synced=false;
    for(const item of raw){const value=typeof item==='string'?item:item?.text;if(typeof value!=='string')continue;
     const stamp=lrcTime(value),at=typeof item==='object'?Number(item.time??item.at??0):0;
     const text=value.replace(/^\[[^\]]+\]\s*/g,'').trim();if(!text)continue;
     if(stamp!==null)synced=true;
     lines.push({at:Math.max(0,(stamp===null?Number.isFinite(at)?at:0:stamp)+offset/1000),text});}
    return {lines,synced};
   }
   function openLyrics(t){
    clearInterval(lyricTimer);lyricTimer=null;lyricAbort?.abort();lyricAbort=null;
    const body=el('div','stack'),status=el('p','notice','Looking up timed lyrics…');body.append(status);
    const key=t.id||t.title+'|'+(t.artist||'');
    modal('Lyrics · '+t.title,body,()=>{clearInterval(lyricTimer);lyricTimer=null;lyricAbort?.abort();lyricAbort=null});
    const params=new URLSearchParams({title:t.title});if(t.artist)params.set('artist',t.artist);if(t.seconds)params.set('duration',String(t.seconds));
    const show=data=>{
     if(!body.isConnected)return;const {lines,synced}=parseLyrics(data);
     if(!lines.length){body.replaceChildren(el('p','subheading','No lyrics found for this track.'));return}
     const rows=el('div','lyrics-list'),nodes=[];
     for(const line of lines){const row=click(line.text,()=>{if(synced&&line.at>0){seekPersonal(line.at);haptic()}},'lyric-line'+(synced?'':' plain'));
      if(synced)row.dataset.at=String(line.at);nodes.push(row);rows.append(row)}
     body.replaceChildren(rows);if(!synced)return;
     const sync=()=>{if(!body.isConnected){clearInterval(lyricTimer);lyricTimer=null;return}
      const current=loadedTrack===player.current&&Number.isFinite(audio.currentTime)?audio.currentTime:player.position||0;
      let active=0;for(let i=0;i<nodes.length;i++)if(Number(nodes[i].dataset.at)<=current)active=i;
      nodes.forEach((n,i)=>{n.classList.toggle('active',i===active);n.classList.toggle('near',i!==active&&Math.abs(i-active)<=1)});
      if(nodes[active]?.scrollIntoView)nodes[active].scrollIntoView({block:'center',behavior:'smooth'});};
     sync();lyricTimer=setInterval(sync,400);
    };
    if(lyricCache.has(key)){show(lyricCache.get(key));return}
    const controller=new AbortController();lyricAbort=controller;
    void api('/api/player/api-lyrics?'+params,{signal:controller.signal}).then(r=>r.json()).then(data=>{
     if(!body.isConnected)return;lyricCache.set(key,data);show(data);
    }).catch(e=>{if(e?.name==='AbortError')return;if(body.isConnected)body.replaceChildren(el('p','notice',e.message||'Lyrics unavailable.'))});
   }
   async function switchApiQuality(height){
   const t=own(player.current);if(!t?.resultId)return;apiQuality=height;
   const at=audio.currentTime||0,wasPlaying=!audio.paused;
   try{const link=await json('/api/player/api-link',{id:t.resultId,mode:'video',height:height||undefined});
    t.streams.video=link.stream;if(link.seconds)t.seconds=link.seconds;if(link.quality)t.quality=link.quality;
    loadedTrack=null;selectTrack(t.id,undefined,'video','stream');
    const source=audio;source.addEventListener('loadedmetadata',()=>{if(audio===source&&at>0)source.currentTime=Math.min(at,source.duration||at)},{once:true});
    if(wasPlaying)audio.play().catch(()=>toast('Tap Play to continue.'));closeModal();fullPlayer();toast(height?link.quality||height+'p':'Automatic quality');}
   catch(e){toast(e.message)}
  }
  async function recoverApiMedia(media){
    const t=own(player.current);if(!t?.resultId||audio!==media||media.dataset.recovering==='1')return false;
    const now=Date.now(),attempts=Number(media.dataset.recoveries||0);
    if(attempts>=3||now-Number(media.dataset.lastRecover||0)<5000)return false;
    media.dataset.lastRecover=String(now);media.dataset.recoveries=String(attempts+1);
    media.dataset.recovering='1';const at=media.currentTime||player.position||0,wasPlaying=!media.paused;
   try{
    const link=await json('/api/player/api-link',{id:t.resultId,mode:player.mode,...(player.mode==='video'&&apiQuality?{height:apiQuality}:{})});
    t.streams[player.mode]=link.stream;if(link.seconds)t.seconds=link.seconds;
    loadedTrack=null;selectTrack(t.id,undefined,player.mode,'stream');
    const source=audio;source.addEventListener('loadedmetadata',()=>{if(audio===source&&at>0)source.currentTime=Math.min(at,source.duration||at)},{once:true});
    if(wasPlaying)source.play().catch(()=>toast('Tap Play to resume.'));
    return true;
   }catch{return false}finally{delete media.dataset.recovering}
  }
  function silentPreviewUrl(){const rate=8000,count=80,bytes=new Uint8Array(44+count*2),view=new DataView(bytes.buffer),write=(offset,text)=>{for(let i=0;i<text.length;i++)bytes[offset+i]=text.charCodeAt(i)};
   write(0,'RIFF');view.setUint32(4,36+count*2,true);write(8,'WAVEfmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);
   view.setUint32(24,rate,true);view.setUint32(28,rate*2,true);view.setUint16(32,2,true);view.setUint16(34,16,true);write(36,'data');view.setUint32(40,count*2,true);
    return URL.createObjectURL(new Blob([bytes],{type:'audio/wav'}));
   }
   function unlockMedia(){if(mediaUnlocked||player.current)return;mediaUnlocked=true;const url=silentPreviewUrl();
    for(const media of [personalAudio,personalVideo]){
     if(!media||media.getAttribute('src'))continue;
      const wasMuted=media.muted,restore=()=>{media.muted=wasMuted;if(media.dataset.unlock==='1'){delete media.dataset.unlock;if(media.src===url){media.removeAttribute('src');media.load()}}};
     media.dataset.unlock='1';media.muted=true;media.src=url;Promise.resolve(media.play()).then(restore,restore);
    }
   }
  function resumeMedia(media){return media.play().catch(async()=>{if(await recoverApiMedia(media))return;toast('Tap Play to enable playback.')})}
 function mediaOption(label,description,glyph,handler,disabled=false){const b=click('',handler,'media-choice-option',glyph);b.append(add(el('span',''),el('strong','',label),el('small','',description)));b.disabled=disabled;return b}
 function localMediaUrl(id,mode,restricted=false,download=false){return (restricted?'/api/private-player/media':'/api/player/media')+'?id='+encodeURIComponent(id)+(mode==='video'?'&kind=video':'')+(download?'&download=1':'')}
 function clearBufferedMedia(){if(bufferedMedia){const url=bufferedMedia.url;bufferedMedia=null;if(audio.getAttribute('src')===url){audio.pause();audio.removeAttribute('src');audio.load();loadedTrack=null}URL.revokeObjectURL(url)}}
 function saveMediaLink(id,mode,restricted=false){const a=el('a','secondary save-media','Save '+mode);a.href=localMediaUrl(id,mode,restricted,true);a.setAttribute('download','');a.setAttribute('aria-label','Save '+mode+' file to device');return a;}
 async function downloadBlob(url,signal,limit){const response=await fetch(url,{method:'GET',credentials:'same-origin',cache:'no-store',signal});
  if(!response.ok)throw new Error('Download unavailable. Reopen the library and try again.');
  const length=Number(response.headers.get('content-length')||0);if(length>limit)throw new Error('File is too large to buffer on this device.');
  const mime=response.headers.get('content-type')||'';if(!['audio/mpeg','video/mp4'].includes(mime))throw new Error('Unexpected media type.');
  const reader=response.body?.getReader();if(!reader)throw new Error('This device cannot buffer streamed media.');
  const chunks=[];let bytes=0;
  try{while(true){const next=await reader.read();if(next.done)break;bytes+=next.value.byteLength;if(bytes>limit)throw new Error('File is too large to buffer on this device.');chunks.push(next.value)}}finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
  if(!bytes)throw new Error('Empty media.');return new Blob(chunks,{type:mime})
 }
 function chooseLocal(t,collection){
  const choices=el('div','media-choice'),status=el('p','notice','Stream now, buffer the file for playback, or save a copy. Device saves depend on Telegram’s browser.');
  let controller=null;
  for(const mode of [...(t.kind==='video'?['video']:[]),...(t.audio!==false?['audio']:[])]){
   const title=mode==='video'?'Video':'Audio';
   const stream=mediaOption(title,'Stream '+mode+' directly in Vynox',mode==='video'?'play':'music',()=>{closeModal();playTrack(t.id,collection,false,mode,'stream')});
   const buffer=click('Download & play',async()=>{if(controller)return;const task=new AbortController();controller=task;buffer.disabled=true;status.textContent='Buffering '+mode+' for playback…';
    try{const blob=await downloadBlob(localMediaUrl(t.id,mode),task.signal,mode==='video'?40*1024*1024:8*1024*1024);if(task.signal.aborted||!session)return;
     const source={id:t.id,mode,url:URL.createObjectURL(blob)};controller=null;closeModal();playTrack(t.id,collection,false,mode,source);
    }catch(e){if(!task.signal.aborted){status.textContent=e.message;buffer.disabled=false;}}finally{if(controller===task)controller=null;}
   },'secondary');
   choices.append(add(el('div','local-media-choice'),stream,add(el('div','button-row local-media-actions'),buffer,saveMediaLink(t.id,mode))));
  }
  modal('Choose playback',add(el('div','stack'),add(el('div','track-summary'),art(t),metadata(t)),choices,status),()=>{controller?.abort();controller=null});
 }
  function switchLocalMode(mode){const t=own(player.current);if(!t||t.kind!=='video'||mode==='audio'&&t.audio===false||mode===player.mode)return;
   const wasPlaying=!audio.paused;if(!selectTrack(t.id,undefined,mode))return;fullPlayer();if(wasPlaying)void resumeMedia(audio);scheduleSave();updateDock();
  }
  async function playApiResult(r,mode,results){
   const selected=r.section==='adult'?'video':mode;
   const id='ext:'+r.id;
   let t=externalTracks.get(id);
   if(!t){t={id,title:r.title,artist:r.channel||r.site,kind:selected==='video'||r.section==='adult'?'video':'audio',
     audio:true,seconds:r.seconds,thumb:r.thumbnail,section:r.section,resultId:r.id,url:r.url,modes:r.modes,streams:{},streamsReady:false};
    externalTracks.set(id,t);}
   const link=await json('/api/player/api-link',{id:r.id,mode:selected,...(selected==='video'&&apiQuality?{height:apiQuality}:{})});
     t.streams[selected]=link.stream;t.streamsReady=true;if(selected==='video')t.kind='video';t.audio=true;if(link.seconds)t.seconds=link.seconds;if(link.quality)t.quality=link.quality;
     if(link.permalink)t.permalink=link.permalink;if(link.share)t.share=link.share;
   const collection=(results||[r]).map(x=>'ext:'+x.id);
   playTrack(id,collection,false,selected);
   if(r.section==='adult'||selected==='video')toast('Playing video with audio from '+t.artist);
  }
   function enqueueApiResult(r){const id=r.id.startsWith('ext:')?r.id:'ext:'+r.id;if(!externalTracks.has(id))externalTracks.set(id,{id,title:r.title,artist:r.channel||r.site||r.artist||'',
    kind:r.section==='adult'||player.mode==='video'?'video':'audio',audio:true,seconds:r.seconds,thumb:r.thumbnail||r.thumb||'',section:r.section,resultId:r.resultId||r.id,url:r.url,modes:r.modes,streams:{},streamsReady:false});
    if(!externalQueue.includes(id))externalQueue.push(id);toast('Added to playback queue');renderRail();if(page==='queue')render();}
  async function ensureExternalStream(t,wanted){
   const key=t.id+':'+wanted+':'+(apiQuality||0);
   if(externalLinks.has(key))return externalLinks.get(key);
   const task=json('/api/player/api-link',{id:t.resultId,mode:wanted,...(wanted==='video'&&apiQuality?{height:apiQuality}:{})}).then(link=>{
    t.streams=t.streams||{};t.streams[wanted]=link.stream;t.streamsReady=true;
     if(link.seconds)t.seconds=link.seconds;if(link.quality)t.quality=link.quality;if(link.permalink)t.permalink=link.permalink;if(link.share)t.share=link.share;return link;
   }).finally(()=>externalLinks.delete(key));
   externalLinks.set(key,task);return task;
  }
  function apiResultRow(r,results,adult=false){
   const row=el('div','discovery-result api-result');
   if(r.thumbnail){const thumb=el('div','discovery-thumb');const img=document.createElement('img');img.alt='';img.src=r.thumbnail;img.loading='lazy';thumb.append(img);row.append(thumb);}
   else row.append(add(el('span','discovery-thumb'),icon(adult?'adult':'play')));
   const meta=add(el('div','track-meta'),el('strong','',r.title),el('small','',(r.channel||r.site)+(r.seconds?' · '+time(r.seconds):'')+' · '+(r.section==='adult'?'18+ video':'API')));
   const actions=el('div','api-result-actions');
   if(adult)actions.append(click('Watch',()=>playApiResult(r,'video',results),'chip','play'),ib('queue','Add to queue',()=>enqueueApiResult(r),'icon-button','queue'));
   else{
    actions.append(click('Audio',()=>playApiResult(r,'audio',results),'chip','music'),
      click('Video'+(apiQuality?' · '+apiQuality+'p':''),()=>playApiResult(r,'video',results),'chip','play'),
     ib('queue','Add to queue',()=>enqueueApiResult(r),'icon-button','queue'));
     if(r.url)actions.append(ib('arrow','Open on YouTube',()=>openProvider(r.url),'icon-button','arrow'));
    }
      if(roomToken&&roomState?.host&&r.id)actions.append(ib('rooms','Play in room',()=>roomPlayApi(r,adult?'video':apiMode==='video'?'video':'audio',apiQuality),'icon-button','rooms'));
      if(r.id)actions.append(ib('share','Copy permalink',()=>copyPermalink({id:r.id,resultId:r.resultId||r.id,share:r.share,adult}),'icon-button','share'));
    row.append(meta,actions);return row;
   }
   function permalinkPath(value){const text=String(value||'').trim();const m=/(?:^|\/)stream\/([A-Za-z0-9_-]{6,32})(?:[/?#].*)?$/.exec(text);return m?'/stream/'+m[1]:/^\/[A-Za-z0-9_-]{6,32}$/.test(text)?'/stream/'+text.slice(1):undefined}
    async function copyPermalink(t){let url=/^\/\?api=[A-Za-z0-9_-]{6,32}$/.test(String(t.share||''))?location.origin+t.share:null;
      if(!url&&t.id&&!/^ext:/.test(String(t.id))){try{const link=await json('/api/player/api-link',{id:t.id,mode:t.adult?'video':player.mode==='video'?'video':'audio'});if(link.share)url=location.origin+link.share}catch{}}
      if(!url)url=t.share||location.origin+'/?api='+encodeURIComponent(t.resultId||String(t.id).replace(/^ext:./,''));
      try{await navigator.clipboard.writeText(url);toast('Permalink copied')}catch{openProvider(url)}}
    async function playPermalink(value){const mode=player.mode==='video'?'video':'audio';let link;
      try{link=await json('/api/player/api-permalink',{permalink:value,mode})}catch(e){if(mode!=='video'&&/video-only/i.test(e.message||''))link=await json('/api/player/api-permalink',{permalink:value,mode:'video'});else throw e}
      if(link.section==='adult'){if(!adultAccess.consent){show('adult');toast('Confirm 18+ access to open this link');return}if(link.mode!=='video')link=await json('/api/player/api-permalink',{permalink:value,mode:'video'})}
      const id='ext:'+String(link.id),t={id,title:link.title,artist:'Permalink',kind:link.mode,audio:true,seconds:link.seconds,thumb:link.thumbnail,section:link.section,resultId:link.id,url:'',modes:[],streams:{},streamsReady:false,permalink:link.permalink,share:link.share};
      externalTracks.set(id,t);playTrack(id,[id],false,link.mode);
    }
  async function refreshAdultAccess(){
   const serial=++adultAccessSerial;
   try{const data=await json('/api/player/adult/access');if(serial!==adultAccessSerial)return;adultAccess=data;}
   catch{if(serial!==adultAccessSerial)return;adultAccess={enabled:false,consent:false};}
   if(page==='adult'&&session)render();
  }
  async function changeAdultAccess(enabled){
   ++adultAccessSerial;adultAccess=await json('/api/player/adult/access',enabled?{enabled:true,confirmed:true}:{enabled:false});
   if(page==='adult')render();if(page==='settings')render();
  }
 function cycleRepeat(){player.repeat=player.repeat==='off'?'all':player.repeat==='all'?'one':'off';scheduleSave();toast('Repeat: '+player.repeat);if(page==='queue'||page==='settings')render()}
 function formField(label,control){return add(el('label','field'),el('strong','',label),control)}
 function input(placeholder,type='text'){const i=document.createElement('input');i.type=type;i.placeholder=placeholder;return i}

 function playlistDialog(item){const name=input('Playlist name');name.maxLength=50;if(item)name.value=item.name;
  const body=add(el('div','stack'),formField('Name',name),click(item?'Save name':'Create playlist',async()=>{if(!name.value.trim())return toast('Enter a playlist name.');
   apply(await json('/api/player/playlist',{action:item?'rename':'create',id:item?.id,name:name.value.trim()}));closeModal();show('library');libraryTab='playlists';render();toast('Playlist saved')},'primary full','check'));
  modal(item?'Rename playlist':'New playlist',body)}
 function playlistPicker(t){const body=el('div','stack');if(!dashboard.playlists.length){body.append(empty('No playlists','Create a playlist first.',click('Create playlist',()=>playlistDialog(),'primary','plus')));}
  for(const p of dashboard.playlists)body.append(click(p.name,async()=>{apply(await json('/api/player/playlist',{action:'add',id:p.id,track:t.id}));closeModal();render();toast('Added to '+p.name)},'secondary full','library'));modal('Add to playlist',body)}
  const sections=[{id:'moviebox',label:'MovieBox',glyph:'film'},{id:'queue',label:'Queue',glyph:'queue'},{id:'rooms',label:'Rooms',glyph:'rooms'},{id:'games',label:'Arcade',glyph:'games'},{id:'settings',label:'Settings',glyph:'settings'}];
  function closeSectionsMenu(){const s=$('sectionMenu');if(s)s.hidden=true;}
  function buildSectionsMenu(){
    const grid=$('sectionGrid');if(!grid)return;
    grid.replaceChildren();
    for(const item of sections){const b=el('button',page===item.id?'active':'');b.setAttribute('data-page',item.id);b.append(icon(item.glyph),document.createTextNode(item.label));grid.append(b);}
  }
  function openSectionsMenu(){const s=$('sectionMenu');if(s)s.hidden=false;}
  function show(pageName){closeSectionsMenu();const modalBodyEl=$('modalBody');if(modalBodyEl&&(modalBodyEl.querySelector('.provider-embed')||modalBodyEl.querySelector('.private-area')))closeModal();if(pageName==='games'&&page!=='games'&&!gameChallenge)gameData=null;page=pageName;selectedPlaylist=null;for(const button of document.querySelectorAll('[data-page]'))button.classList.toggle('active',button.dataset.page===page);
   $('headerTitle').textContent=({home:'Discover',search:'Search',ai:'AI Studio',moviebox:'MovieBox',adult:'18+ videos',library:'Your library',queue:'Queue',rooms:'Listening Rooms',games:'Arcade',settings:'Settings'})[page]||'Music Studio';render();window.scrollTo(0,0);syncBackButton();if(page==='settings'){void refreshPrivateAccess();void refreshAdultAccess()}if(page==='adult')void refreshAdultAccess();if(page==='ai')void refreshAiStatus();if(page==='moviebox'&&!mb.home&&!mb.loading&&!mb.error)void mbLoad('home')}
 function heading(title,description){return add(el('div'),el('h1','view-title',title),el('p','subheading',description))}
 function renderHome(){
   const hero=el('section','hero'),intro=add(el('div'),el('div','eyebrow','VYNOX • STUDIO'),el('h1','',dashboard.tracks.length?'Make it sound good.':'Your sound starts here.'),
    el('p','',dashboard.tracks.length?'Pick up where you left off, queue tracks or start a private listening room.':'Stream YouTube audio and video, explore the 18+ vault and challenge friends in the arcade.'),
    add(el('div','hero-actions'),click('Explore music',()=>show('search'),'primary','search'),
     click(dashboard.tracks.length?'Play library':'Open arcade',()=>dashboard.tracks.length?playTrack(dashboard.tracks[0].id,dashboard.tracks.map(t=>t.id)):show('games'),'secondary',dashboard.tracks.length?'play':'games'),
     click('18+ videos',()=>show('adult'),'secondary','adult')));
  hero.append(el('div','hero-spark'),intro,add(el('div','hero-visual'),el('div','orb','V')));
  const stats=el('div','stats');for(const [label,value,desc]of [['LIBRARY',dashboard.tracks.length,'Tracks'],['FAVORITES',dashboard.tracks.filter(t=>t.favorite).length,'Saved tracks'],['PLAYLISTS',dashboard.playlists.length,'Collections']])
   stats.append(add(el('div','stat'),el('span','',label),el('b','',value),el('small','',desc)));
  view.append(hero,stats,line('Recently played',click('View library',()=>{show('library');libraryTab='recent';render()},'')));
  const recent=recentTracks().slice(0,4);
   view.append(recent.length?tiles(recent):empty('A fresh start','Play a track to build your listening history.',click('Explore music',()=>show('search'),'secondary','search'),'clock'));
  view.append(line('Your favorites',click('See all',()=>{show('library');libraryTab='favorites';render()},'')),list(dashboard.tracks.filter(t=>t.favorite).slice(0,4),{emptyTitle:'Save what you love',emptyText:'Tap the heart on any audio in your library.'}));
  if(dashboard.tracks.length){const heard=recentTracks().map(t=>t.id);view.append(line('From your collection',click('Browse',()=>show('library'),'')),tiles(dashboard.tracks.filter(t=>!heard.includes(t.id)).slice(0,4).length?dashboard.tracks.filter(t=>!heard.includes(t.id)).slice(0,4):dashboard.tracks.slice(0,4)))}
 }
 function openProvider(url){try{const parsed=new URL(url);if(parsed.protocol!=='https:'||parsed.username||parsed.password||!['www.youtube.com','open.spotify.com','music.apple.com','soundcloud.com','www.soundcloud.com'].includes(parsed.host))return toast('Invalid provider link.');if(webapp?.openLink)webapp.openLink(parsed.href);else window.open(parsed.href,'_blank','noopener,noreferrer');}catch{toast('Unable to open provider.')}}
 function showOfficialVideo(r){
  if(!session||r.embedAllowed!==true||!/^[A-Za-z0-9_-]{11}$/.test(r.id))return toast('Video unavailable for in-app playback.');
  if(roomToken)leaveRoom(false);audio.pause();scheduleSave();
  const wrapper=el('div','provider-embed'),frame=document.createElement('iframe');
  frame.title='Official YouTube video player';frame.referrerPolicy='origin';frame.allow='encrypted-media; fullscreen; picture-in-picture';frame.allowFullscreen=true;
  frame.src='https://www.youtube-nocookie.com/embed/'+r.id+'?playsinline=1&controls=1&rel=0&origin='+encodeURIComponent(location.origin);
  wrapper.append(frame);
  modal('Watch · YouTube',add(el('div','stack'),el('h2','',r.title),wrapper,el('p','notice','Use YouTube’s controls to play, pause, seek or enter fullscreen. If this video or your Telegram WebView blocks embedding, open it in YouTube.'),click('Open on YouTube instead',()=>openProvider(r.url),'secondary','arrow')),()=>{frame.remove();});
 }
  function renderSearch(){view.append(heading('Find your sound','Play YouTube audio or video directly from Venom Media API, or search your own library.'));
   const search=input('Song, artist or video','search');search.value=searchQuery;search.maxLength=120;search.setAttribute('aria-label','Search tracks');
    const modes=el('div','chips'),qualityBar=el('div','chips quality-bar');
    const paintQuality=()=>{qualityBar.replaceChildren();if(apiMode!=='video')return;
     qualityBar.append(el('span','eyebrow','VIDEO QUALITY'));
     for(const [height,label] of [[0,'Auto'],[360,'360p'],[480,'480p'],[720,'720p']])qualityBar.append(click(label,()=>{apiQuality=height;paintQuality();},'chip'+(apiQuality===height?' active':'')));};
    for(const [key,label] of [['audio','Audio'],['video','Video']])modes.append(click(label,()=>{apiMode=key;paintQuality();update()},'chip'+(apiMode===key?' active':''),key==='audio'?'music':'play'));
    paintQuality();
     const local=el('div'),external=el('div','stack'),recentBox=el('div','recent-searches');let queryTimer;
    const rememberSearch=q=>{const clean=q.trim().slice(0,120);if(clean.length<2)return;recentSearches=[clean,...recentSearches.filter(x=>x.toLowerCase()!==clean.toLowerCase())].slice(0,6)};
    const paintRecent=()=>{recentBox.replaceChildren();if(!recentSearches.length)return;
     recentBox.append(el('span','eyebrow','RECENT SEARCHES'));
     for(const q of recentSearches)recentBox.append(click(q,()=>{search.value=q;update()},'chip','clock'));
     recentBox.append(click('Clear',()=>{recentSearches=[];paintRecent()},'chip'))};
    const update=()=>{const serial=++searchSerial;searchQuery=search.value;const q=searchQuery.trim();const found=dashboard.tracks.filter(t=>(t.title+' '+t.artist).toLowerCase().includes(q.toLowerCase()));
      local.replaceChildren(line(q?'Your media · '+found.length:'All media'),list(found,{emptyTitle:q?'No matching local media':'Your library is empty',emptyText:q?'Search the API below or try another title.':'Your library is read-only; stream from the API below.'}));
     recentBox.hidden=!!q;paintRecent();
      clearTimeout(queryTimer);external.replaceChildren();if(!q)return;
      const linkPath=permalinkPath(q);if(linkPath){void playPermalink(linkPath);return}
      const fallback='https://www.youtube.com/results?search_query='+encodeURIComponent(q);
     external.append(line('YouTube · '+(apiMode==='audio'?'audio':'video')),add(el('div','card loading-state'),el('div','skeleton-row'),el('div','skeleton-row'),el('div','skeleton-row')));
     queryTimer=setTimeout(async()=>{if(page!=='search'||serial!==searchSerial||!external.isConnected)return;try{rememberSearch(q);paintRecent();const data=await json('/api/player/api-search?section=youtube&q='+encodeURIComponent(q));if(page!=='search'||serial!==searchSerial)return;
     const results=Array.isArray(data.results)?data.results:[];
     external.replaceChildren(line('YouTube · '+results.length),el('p','subheading',data.status==='ok'?'Venom Media API • Play audio or video with in-app controls.':'Live API search is unavailable right now. You can still open YouTube.'));
     for(const r of results)external.append(apiResultRow(r,results));
     external.append(click('Search on YouTube instead',()=>openProvider(fallback),'secondary','arrow'));
    }catch(e){if(page==='search'&&serial===searchSerial)external.replaceChildren(line('YouTube'),el('p','notice',e.message),click('Search on YouTube',()=>openProvider(fallback),'secondary','arrow'))}},450);
   };
     search.oninput=update;view.append(add(el('div','search-box'),icon('search'),search),recentBox,modes,qualityBar,local,external);update()
  }
  function renderAdult(){
   if(!adultAccess.enabled){view.append(heading('18+ videos','Adult streaming is disabled on this server.'),empty('Unavailable','The server administrator has turned off the 18+ section.',null,'adult'));return}
   if(!adultAccess.consent){
    const agreement=document.createElement('input');agreement.type='checkbox';
    const panel=add(el('section','card stack adult-gate'),el('div','eyebrow','18+ • EXPLICIT VIDEO'),el('h1','view-title','Adults only'),
     el('p','subheading','Search and watch 18+ videos with audio from Venom Media API. Video playback only — no audio extraction, downloads or mixing into your library or shared rooms.'),
     add(el('label','check'),agreement,el('span','','I confirm I am 18 or older and want to enable 18+ video search and playback for this session. I understand this is an age declaration, not identity verification.')),
     click('Enter 18+ section',async()=>{if(!agreement.checked)return toast('Confirm your age first.');await changeAdultAccess(true)},'primary full','adult'),
     click('Back to Discover',()=>show('home'),'secondary full','back'));
    view.append(panel);return;
   }
   view.append(heading('18+ videos','Search adult sites and watch videos with audio. Video-only playback, never extracted as audio.'));
   const search=input('Search 18+ videos','search');search.value=adultQuery;search.maxLength=120;search.setAttribute('aria-label','Search 18+ videos');
   const results=el('div','stack');let queryTimer;
   const update=()=>{const serial=++apiSerial;adultQuery=search.value;const q=adultQuery.trim();
    clearTimeout(queryTimer);results.replaceChildren();if(!q){results.append(el('p','subheading','Enter a keyword to search 18+ videos.'));return}
     results.append(add(el('div','card loading-state'),el('div','skeleton-row'),el('div','skeleton-row'),el('div','skeleton-row')));
    queryTimer=setTimeout(async()=>{if(page!=='adult'||serial!==apiSerial||!results.isConnected)return;try{const data=await json('/api/player/api-search?section=adult&q='+encodeURIComponent(q));if(page!=='adult'||serial!==apiSerial)return;
     const items=Array.isArray(data.results)?data.results:[];
     results.replaceChildren(line('18+ videos · '+items.length),el('p','subheading',data.status==='ok'?'Tap Watch to stream video with audio.':'Adult search is unavailable right now.'));
     for(const r of items)results.append(apiResultRow(r,items,true));
    }catch(e){if(page==='adult'&&serial===apiSerial)results.replaceChildren(el('p','notice',e.message))}},450);
   };
   search.oninput=update;
   view.append(add(el('div','button-row'),add(el('div','search-box'),icon('adult'),search),click('Leave 18+',async()=>{await changeAdultAccess(false);toast('18+ access disabled')},'secondary','close')),results);update();
  }
 function renderLibrary(){
  const collection=selectedPlaylist&&dashboard.playlists.find(p=>p.id===selectedPlaylist);
  if(collection){const tracks=collection.tracks.map(own).filter(Boolean);view.append(click('All playlists',()=>{selectedPlaylist=null;render()},'secondary','back'),heading(collection.name,tracks.length+' authorized tracks'),
    add(el('div','button-row'),click('Play all',()=>tracks.length?playTrack(tracks[0].id,tracks.map(t=>t.id)):toast('Playlist is empty'),'primary','play'),click('Queue all',()=>{enqueue(tracks.map(t=>t.id));toast('Playlist queued')},'secondary','queue'),click('Rename',()=>playlistDialog(collection)),click('Delete',()=>confirmDialog('Delete playlist?','Your audio files stay in the library.',async()=>{apply(await json('/api/player/playlist',{action:'delete',id:collection.id}));selectedPlaylist=null;closeModal();render()}),'secondary danger','trash')),
    line('Tracks'),list(tracks,{playlist:collection.id,collection:tracks.map(t=>t.id),emptyTitle:'Build this collection',emptyText:'Use the track menu to add audio to this playlist.'}));return}
  view.append(heading('Your library','Private audio and video, favorites, playlists and history.'));
  const tabs=el('div','chips');for(const [key,label]of [['tracks','All'],['audio','Audio'],['video','Video'],['favorites','Favorites'],['playlists','Playlists'],['recent','Recent']])
   tabs.append(click(label,()=>{libraryTab=key;render()},'chip'+(libraryTab===key?' active':'')));view.append(tabs);
  if(libraryTab==='playlists'){view.append(line('Collections',click('New playlist',()=>playlistDialog(),'', 'plus')));
   if(!dashboard.playlists.length)view.append(empty('Create a collection','Organize your own audio into playlists.',click('New playlist',()=>playlistDialog(),'primary','plus'),'library'));
   else{const grid=el('div','playlist-grid');for(const p of dashboard.playlists){const b=el('button','playlist-card');b.append(art(),add(el('div','track-meta'),el('b','',p.name),el('small','',p.tracks.length+' tracks')),icon('arrow'));b.onclick=()=>{selectedPlaylist=p.id;render()};grid.append(b)}view.append(grid)}return}
   const items=libraryTab==='favorites'?dashboard.tracks.filter(t=>t.favorite):libraryTab==='recent'?recentTracks():libraryTab==='audio'?dashboard.tracks.filter(t=>t.kind!=='video'):libraryTab==='video'?dashboard.tracks.filter(t=>t.kind==='video'):dashboard.tracks;
   const action=libraryTab==='recent'?click('Clear history',()=>confirmDialog('Clear listening history?','This does not affect your queue or audio files.',async()=>{apply(await json('/api/player/history',{}));closeModal();render()}),''):click('Find music',()=>show('search'),'','search');
   view.append(line(items.length+' '+(libraryTab==='tracks'?'tracks':libraryTab),action),list(items,{collection:items.map(t=>t.id),history:libraryTab==='recent',emptyTitle:'Nothing here yet',emptyText:libraryTab==='tracks'?'This library is read-only. Find music in Search.':'Play or favorite some tracks to fill this view.',action:libraryTab==='tracks'?click('Find music',()=>show('search'),'primary','search'):null}));
  if(libraryTab==='tracks')view.append(el('p','subheading',bytes(dashboard.tracks.reduce((n,t)=>n+t.bytes,0))+' / 256 MB · '+dashboard.tracks.length+' / 100 tracks'))
 }
  function renderQueue(){
   view.append(heading('Your queue','Arrange what plays next. Your library queue is saved across app restarts.'));
   view.append(add(el('div','chips'),click('Shuffle '+(player.shuffle?'on':'off'),()=>{player.shuffle=!player.shuffle;scheduleSave();render()},'chip'+(player.shuffle?' active':''),'shuffle'),
    click('Repeat '+player.repeat,cycleRepeat,'chip'+(player.repeat!=='off'?' active':''),'repeat'),
    click('Clear upcoming',()=>{player.queue=player.current&&localTrack(player.current)?[player.current]:[];externalQueue=player.current&&externalTracks.has(player.current)?[player.current]:[];scheduleSave();render();renderRail();toast('Upcoming queue cleared')},'chip','trash')));
   if(externalQueue.length){view.append(line('From API · '+externalQueue.length));
    const wrap=el('div','listbox');for(const id of externalQueue){const t=externalTracks.get(id);if(!t)continue;
     const row=el('div','track-row'+(player.current===id?' current':''));const play=el('button','track-meta');play.append(metadata(t));play.onclick=()=>playTrack(id);
     row.append(art(t),play,ib('close','Remove from queue',()=>{externalQueue=externalQueue.filter(x=>x!==id);render();renderRail()},'icon-button','close'));wrap.append(row)}
    view.append(wrap)}
   view.append(line(player.queue.length+' library tracks'),list(player.queue.map(own).filter(Boolean),{queue:true,emptyTitle:'Queue is empty',emptyText:'Add audio from your library or search the API.',action:click('Open library',()=>show('library'),'primary','library')}));
  }
 function setting(label,description,control){return add(el('div','setting-row'),add(el('div'),el('b','',label),el('small','',description)),control)}
 function choose(values,value,change){const select=document.createElement('select');for(const [key,label]of values){const op=document.createElement('option');op.value=key;op.textContent=label;op.selected=String(value)===String(key);select.append(op)}select.onchange=()=>change(select.value);return select}
 function sleep(minutes){clearTimeout(sleepTimer);sleepUntil=0;   if(minutes){sleepUntil=Date.now()+minutes*60000;sleepTimer=setTimeout(()=>{audio.pause();roomAudio.pause();roomVideo.pause();roomEnabled=false;sleepUntil=0;updateDock();if(page==='settings')render();toast('Sleep timer finished')},minutes*60000);toast('Sleep timer set for '+minutes+' min')}else toast('Sleep timer cancelled');render()}
 async function providerStatus(){const card=el('div','stack');card.append(el('p','notice','Checking providers…'));modal('Provider status',card);
  try{const data=await json('/api/player/providers');if(!card.isConnected)return;card.replaceChildren(el('p','subheading','Only sanitized readiness and available features are shown. Media API credentials remain server-side.'));
   for(const [name,key,desc] of [['Venom Media API','media','YouTube metadata search'],['YouTube Data API','youtube','Optional metadata fallback (key configuration, not live test)'],['Private library','local','Audio/video playback, search, playlists and queue']]){
    const p=data[key];if(p)card.append(add(el('div','setting-row'),add(el('div'),el('b','',name),el('small','',desc)),el('span','pill',p.readiness)));
   }
  }catch(e){if(card.isConnected)card.replaceChildren(el('p','notice',e.message));}
 }
 async function refreshPrivateAccess(){
  const serial=++privateAccessSerial;
  try{const data=await json('/api/private-player/access');if(serial!==privateAccessSerial)return;privateAccess=typeof data.enabled==='boolean'?{enabled:data.enabled}:null;}
  catch{if(serial!==privateAccessSerial)return;privateAccess=null;}
  if(page==='settings'&&session)render();
 }
 async function changePrivateAccess(enabled){
  ++privateAccessSerial;
  await json('/api/private-player/access',enabled?{enabled:true,confirmed:true}:{enabled:false});
  privateAccess={enabled};if(page==='settings')render();
 }
 function privateAccessDialog(){
  if(!privateAccess)return;
  if(privateAccess.enabled){void openPrivateLibrary();return}
  const agreement=document.createElement('input');agreement.type='checkbox';
  const status=el('p','notice','This area stays separate from Discover, search, rooms, normal queue, playback history and recommendations. Files are stored on the bot server.');
   const panel=add(el('div','stack private-area'),el('div','eyebrow','PRIVATE • OPT-IN'),el('h2','','Enable private viewing'),
    status,add(el('label','check'),agreement,el('span','','I confirm I am 18 or older and want to access stored private videos. This is my own age declaration, not identity or age verification.')));
  const enable=click('Enable private library',async()=>{
   if(!agreement.checked)return toast('Confirm before enabling access.');
   enable.disabled=true;try{await changePrivateAccess(true);if(panel.isConnected)await openPrivateLibrary();}
   catch(e){if(panel.isConnected){status.textContent=e.message;enable.disabled=false}}
  },'primary full','check');panel.append(enable,click('Cancel',closeModal,'secondary full'));modal('Private library access',panel);
 }
 function revokePrivateAccess(){
  if(!privateAccess?.enabled)return;
  const panel=add(el('div','stack private-area'),el('p','subheading','Disable access for your account and revoke your private playback sessions. Stored videos are not deleted; you can re-enable access later. To remove a video, delete it from the private library first.'));
  const status=el('p','notice','This action does not remove stored files.');
  panel.append(status,click('Disable access',async()=>{try{await changePrivateAccess(false);if(panel.isConnected){closeModal();toast('Private library access disabled.')}}catch(e){if(panel.isConnected)status.textContent=e.message}},'primary full'),click('Keep enabled',closeModal,'secondary full'));
  modal('Disable private library?',panel);
 }
 async function openPrivateLibrary(){
  if(!privateAccess?.enabled)return;
  if(roomToken)leaveRoom(false);audio.pause();roomAudio.pause();
  const panel=el('div','stack private-area'),notice=el('p','notice','Opening your private session…');
  panel.append(el('div','eyebrow','PRIVATE • SEPARATE STORAGE'),notice);
   let alive=true,sid='',playing=null,privateVideo=null,confirmId=null,tracks=[],privateBuffer=null,privateDownload=null;
  let oldMediaMetadata=null;
  const handlers=()=>{if('mediaSession' in navigator){try{
    navigator.mediaSession.setActionHandler('play',togglePersonal);navigator.mediaSession.setActionHandler('pause',()=>audio.pause());navigator.mediaSession.setActionHandler('nexttrack',()=>nextPersonal());navigator.mediaSession.setActionHandler('previoustrack',previousPersonal);navigator.mediaSession.metadata=oldMediaMetadata;
   }catch{}}};
  const stopVideo=()=>{privateDownload?.abort();privateDownload=null;if(!privateVideo)return;privateVideo.pause();try{if(document.fullscreenElement===privateVideo)void document.exitFullscreen()?.catch(()=>{});else if(privateVideo.webkitDisplayingFullscreen)privateVideo.webkitExitFullscreen?.();}catch{};privateVideo.removeAttribute('src');privateVideo.load();if(privateBuffer){URL.revokeObjectURL(privateBuffer);privateBuffer=null}playing=null;};
  const onHidden=()=>{if(document.hidden&&privateVideo)privateVideo.pause();};
   const cleanup=()=>{alive=false;sid='';stopVideo();tracks=[];document.removeEventListener('visibilitychange',onHidden);handlers()};
  modal('Private videos',panel,cleanup);
  document.addEventListener('visibilitychange',onHidden);
  if('mediaSession' in navigator){try{oldMediaMetadata=navigator.mediaSession.metadata;navigator.mediaSession.metadata=null;
   for(const action of ['play','pause','nexttrack','previoustrack','seekto','seekforward','seekbackward','stop']){try{navigator.mediaSession.setActionHandler(action,null)}catch{}}
  }catch{}}
  const request=async(path,opts={})=>api('/api/private-player/'+path,{...opts,headers:{...(opts.headers||{}),...(sid?{'x-vynox-private-session':sid}:{})}});
  const dataFor=async(path,body)=> (await request(path,body===undefined?{}:{body})).json();
  const showError=e=>{if(alive){notice.textContent=e.message||'Private library unavailable. Reopen to retry.';if([401,403,404,409].includes(e.status)){stopVideo();sid='';tracks=[];clearTimeout(timer);panel.replaceChildren(notice,click('Close',closeModal,'secondary full'));}}};
  try{
   const boot=await dataFor('bootstrap');if(!alive)return;
   if(typeof boot.session!=='string'||!boot.session)throw new Error('Private session unavailable.');
   sid=boot.session;
   tracks=(Array.isArray(boot.tracks)?boot.tracks:[]).filter(t=>t.kind==='video');
    notice.textContent='Only videos stored in your private library are shown. No uploads from this app, no external sources, no public sharing.';
   const title=el('h2','private-video-title','Select a video'),playerHost=el('div','private-video-host');playerHost.hidden=true;
   privateVideo=document.createElement('video');privateVideo.controls=true;privateVideo.playsInline=true;privateVideo.preload='metadata';privateVideo.disablePictureInPicture=true;privateVideo.setAttribute('aria-label','Private video playback');playerHost.append(privateVideo);
   privateVideo.addEventListener('error',()=>{if(alive&&playing)notice.textContent='Could not load this private video. Reopen and try again.'});
   const loop=click('Loop: off',()=>{privateVideo.loop=!privateVideo.loop;loop.textContent='Loop: '+(privateVideo.loop?'on':'off');loop.setAttribute('aria-pressed',String(privateVideo.loop));},'chip');loop.setAttribute('aria-pressed','false');
   const closeVideo=click('Stop video',()=>{stopVideo();playerHost.hidden=true;playbackActions.hidden=true;title.textContent='Select a video';},'secondary','close');
   const fullScreen=click('Fullscreen',async()=>{try{if(privateVideo.requestFullscreen)await privateVideo.requestFullscreen();else if(privateVideo.webkitEnterFullscreen)privateVideo.webkitEnterFullscreen();else toast('Use the fullscreen button in the video controls.')}catch{toast('Use the fullscreen button in the video controls.')}},'secondary','expand');
   const playbackActions=add(el('div','button-row private-video-actions'),loop,fullScreen,closeVideo);playbackActions.hidden=true;
    const listArea=el('div','stack private-track-list');
   const refresh=async()=>{const latest=await dataFor('library');if(!alive)return;tracks=(Array.isArray(latest.tracks)?latest.tracks:[]).filter(t=>t.kind==='video');renderPrivateList();};
   const resetPlayer=()=>{stopVideo();playerHost.hidden=true;playbackActions.hidden=true;title.textContent='Select a video';};
   function renderPrivateList(){
    if(!alive)return;listArea.replaceChildren();
    listArea.append(line('Stored videos · '+tracks.length,click('Refresh',async()=>{try{await refresh()}catch(e){showError(e)}},'secondary')));
     if(!tracks.length){listArea.append(empty('No videos stored','Your private library is currently empty.',null,'play'));return}
    for(const track of tracks){
     const meta=add(el('div','track-meta'),el('strong','',track.title),el('small','',time(track.seconds)+' · '+bytes(track.bytes)));
     const begin=source=>{playing=track.id;title.textContent=track.title;playerHost.hidden=false;playbackActions.hidden=false;privateVideo.src=source;privateVideo.load();privateVideo.play().catch(()=>{if(alive)notice.textContent='Tap Play in the video to begin.'});playerHost.scrollIntoView({block:'nearest',behavior:'smooth'})};
     const watch=click('Watch',()=>{if(!alive||!sid)return;stopVideo();begin(localMediaUrl(track.id,'video',true))},'secondary','play');
     const buffered=click('Download & play',async()=>{if(!alive||!sid||privateDownload)return;stopVideo();const task=new AbortController();privateDownload=task;buffered.disabled=true;notice.textContent='Buffering your video…';
      try{const blob=await downloadBlob(localMediaUrl(track.id,'video',true),task.signal,40*1024*1024);if(!alive||task.signal.aborted)return;privateBuffer=URL.createObjectURL(blob);begin(privateBuffer);notice.textContent='Buffered video is ready.'}
      catch(e){if(!task.signal.aborted&&alive)notice.textContent=e.message}finally{if(privateDownload===task)privateDownload=null;buffered.disabled=false}
     },'secondary');
     const remove=click('Delete',()=>{confirmId=track.id;renderPrivateList()},'secondary danger','trash');
     const card=add(el('div','private-video-row'),meta,add(el('div','button-row'),watch,buffered,saveMediaLink(track.id,'video',true),remove));
     if(confirmId===track.id){card.append(add(el('div','stack private-delete-confirm'),el('p','subheading','Permanently remove this video from private storage?'),add(el('div','button-row'),click('Yes, delete',async()=>{try{if(playing===track.id)resetPlayer();await dataFor('delete',{id:track.id});if(!alive)return;confirmId=null;await refresh();notice.textContent='Video deleted.';}catch(e){showError(e)}},'secondary danger'),click('Cancel',()=>{confirmId=null;renderPrivateList()},'secondary'))));}
     listArea.append(card);
    }
   }
    panel.append(title,playerHost,playbackActions,listArea,click('Close private library',closeModal,'secondary full','close'));
   renderPrivateList();
  }catch(e){showError(e)}
 }
 function renderSettings(){
  view.append(heading('Settings','Tune the player to your device.'),line('Playback'),add(el('div','card'),
   setting('Volume','Local output',(()=>{const i=document.createElement('input');i.type='range';i.min=0;i.max=1;i.step=.01;i.value=player.volume;i.setAttribute('aria-label','Playback volume');i.oninput=()=>setVolume(i.value);return i})()),
    setting('Speed','Personal playback only',choose([['.75','0.75×'],['1','1×'],['1.25','1.25×'],['1.5','1.5×']],String(player.speed),v=>{player.speed=Number(v);personalAudio.playbackRate=personalVideo.playbackRate=audio.playbackRate=player.speed;scheduleSave()})),
   setting('Autoplay','Continue from your library after queue',click(player.autoplay?'On':'Off',()=>{player.autoplay=!player.autoplay;scheduleSave();render()},'chip'+(player.autoplay?' active':''))),
   setting('Sleep timer',sleepUntil?'Ends in '+Math.ceil((sleepUntil-Date.now())/60000)+' min':'Pause this device only',choose([['0','Off'],['5','5 min'],['15','15 min'],['30','30 min'],['60','60 min'],['120','120 min']],0,v=>sleep(Number(v)))),
   ...(sleepUntil?[click('Cancel sleep timer',()=>sleep(0),'secondary','clock')]:[])),line('Appearance'),add(el('div','card'),
   setting('Theme','Applies across your session',choose([['dark','Midnight'],['light','Daylight']],player.theme,v=>{player.theme=v;setTheme();scheduleSave();render()})),
   setting('Fullscreen','Where Telegram supports it',click('Expand',()=>{try{if(webapp?.requestFullscreen)webapp.requestFullscreen();else if(document.documentElement.requestFullscreen)void document.documentElement.requestFullscreen();else toast('Fullscreen unavailable')}catch{toast('Fullscreen unavailable')}},'secondary','expand'))),
    line('Account & privacy'),add(el('div','card'),el('strong','','Telegram-verified session'),el('p','subheading','Your library and player state are stored on this bot’s server. New sessions replace prior player sessions. Shared rooms require group membership or host approval. Media is never sent to external upload providers.'),
     add(el('div','button-row'),click('View profile',profileDialog,'primary','user'),click('Provider status',providerStatus,'secondary','search'))));
    if(privateAccess)view.append(line('Private viewing'),add(el('section','card stack private-settings'),el('strong','','Private video library'),el('p','subheading','Personal opt-in viewing of stored videos; never mixed with ordinary media.'),
    click(privateAccess.enabled?'Open private library':'Enable private library',privateAccessDialog,'primary full','play'),
    ...(privateAccess.enabled?[click('Disable private access',revokePrivateAccess,'secondary danger')]:[])));
   if(adultAccess.enabled)view.append(line('18+ section'),add(el('section','card stack adult-settings'),el('strong','','Adult video streaming'),el('p','subheading','Explicit 18+ search and video-with-audio playback from Venom Media API, gated by your explicit confirmation.'),
    click(adultAccess.consent?'Disable 18+ access':'Open 18+ section',()=>adultAccess.consent?changeAdultAccess(false):show('adult'),adultAccess.consent?'secondary danger':'primary full','adult')));
 }
  async function fetchRoomInfo(){roomInfo=await json('/api/room/list');if(page==='rooms'&&!roomToken)render();}
   function createRoomDialog(){
    const title=input('Room name (optional)');title.maxLength=60;
    const open=document.createElement('input');open.type='checkbox';
    modal('Create a Listening Room',add(el('div','stack'),el('p','subheading','Start an empty room right away. Once inside, play audio, video or 18+ from your library or search — everyone watches and listens together.'),formField('Room name',title),
     add(el('label','check'),open,el('span','','Show in Active rooms so other users can join directly.')),
     click('Create room',async()=>{const r=await json('/api/room/create',{title:title.value.trim(),open:open.checked});closeModal();await openRoom(r.token)},'primary full','rooms')));
  }
   async function roomPlayLocal(id){if(!roomState?.host)return toast('Only the host can play in this room.');const r=await json(roomPath('/api/room/play'),{kind:'library',id,rights:true});roomState=r;roomSample=performance.now();closeModal();show('rooms');updateRoom();syncRoomAudio();toast('Playing in room');}
   async function roomPlayApi(result,mode,height=0){if(!roomState?.host)return toast('Only the host can play in this room.');const r=await json(roomPath('/api/room/play'),{kind:'api',id:result.id,mode,height:mode==='video'?height:0,rights:true});roomState=r;roomSample=performance.now();closeModal();show('rooms');updateRoom();syncRoomAudio();toast('Playing in room');}
  function roomAddDialog(){
    const wrap=el('div','stack');const checks=[];
    const audio=dashboard.tracks.filter(t=>t.audio!==false);
    wrap.append(el('p','subheading','Pick from your library, or open Search / 18+ and tap Play in room on any song, video or 18+ title.'));
    if(audio.length){
      const list=el('div','stack');for(const t of audio.slice(0,60)){const c=document.createElement('input');c.type='checkbox';c.value=t.id;checks.push(c);list.append(add(el('label','check'),c,el('span','',t.title)))}
      const rights=document.createElement('input');rights.type='checkbox';
      wrap.append(line('Your library'),list,add(el('label','check'),rights,el('span','','I have permission to share the selected audio in this room.')),
       add(el('div','button-row'),
         click('Play selected now',async()=>{const id=checks.find(c=>c.checked)?.value;if(!id)return toast('Select one track.');if(!rights.checked)return toast('Confirm sharing rights.');await roomPlayLocal(id)},'primary','play'),
         click('Queue selected',async()=>{const ids=checks.filter(c=>c.checked).map(c=>c.value);if(!rights.checked||!ids.length)return toast('Select audio and confirm sharing rights.');if(ids.length>12)return toast('Maximum 12 upcoming tracks.');await roomAction('/api/room/queue',{ids,rights:true});closeModal()},'secondary','queue')));
    }
    wrap.append(line('Search & 18+'),add(el('div','button-row'),
      click('Open Search',()=>{closeModal();show('search');toast('Tap Play in room on any result')},'secondary','search'),
      click('Open 18+',()=>{closeModal();show('adult');toast('Tap Play in room on any result')},'secondary','adult')));
    modal('Add anything to your room',wrap);
  }
 const roomPath=(path,extra='')=>path+'?room='+encodeURIComponent(roomToken||'')+extra;
  async function openRoom(token){if(!/^[a-f0-9]{32}$/.test(token))return toast('Invalid room code.');if(roomToken&&roomToken!==token)leaveRoom(false);
    roomToken=token;roomState=null;roomError=null;roomEnabled=false;roomLoaded=null;roomAdultNeeded=false;roomCoverSignature='';roomReactionId=0;roomChatSerial=-1;roomQueueSignature='';roomMemberSignature='';
   audio.pause();show('rooms');clearInterval(roomPoll);roomPoll=null;
   const ok=await pollRoom();if(ok&&token===roomToken&&!roomPoll)roomPoll=setInterval(pollRoom,1300);}
  async function pollRoom(){if(!roomToken||roomBusy||!session)return false;const token=roomToken;roomBusy=true;
       try{const state=await json(roomPath('/api/state'));if(token!==roomToken)return false;const newPage=!roomState;roomError=null;if(roomState&&state.track!==roomState.track)roomAdultNeeded=false;roomState=state;roomSample=performance.now();if(newPage&&page==='rooms')render();updateRoom();syncRoomAudio();return true;}
   catch(e){if(token!==roomToken)return false;const first=!roomError||roomError.message!==e.message||!!roomState;roomState=null;roomError={message:e.message,...e.data};roomAudio.pause();roomVideo.pause();if(first&&page==='rooms')render();
    if(e.status===404||e.status===401){clearInterval(roomPoll);roomPoll=null;if(e.status===401)gate('Access denied — open in Telegram','Your Telegram session expired.',true)}
    return false;}
   finally{roomBusy=false;updateDock();}
  }
   function leaveRoom(navigate=true){const old=roomToken;roomToken=null;roomState=null;roomError=null;roomEnabled=false;roomLoading=false;roomAdultNeeded=false;roomLoaded=null;clearInterval(roomPoll);if(roomVideo&&roomVideo.dataset.dash){try{roomVideo.dataset.dash.reset()}catch{}delete roomVideo.dataset.dash}for(const m of [roomAudio,roomVideo]){m.pause();m.removeAttribute('src');delete m.dataset.version;delete m.dataset.external;m.load()}if(roomBlob)URL.revokeObjectURL(roomBlob);roomBlob=null;
  if(old)void json('/api/room/leave?room='+old,{}).catch(()=>{});updateDock();if(navigate){show('rooms');void fetchRoomInfo().catch(e=>toast(e.message))}}
 async function roomAction(path,data){try{const token=roomToken,r=await json(roomPath(path),data);if(token!==roomToken)return;if(r.closed){leaveRoom();toast('Room closed');return;}if(r.pending){if(roomError)roomError.pending=true;render();return;}if(r.token){roomState=r;roomSample=performance.now();updateRoom();syncRoomAudio();updateDock();}}
  catch(e){toast(e.message)}}
 async function enableRoom(){
  if(!roomState)return;roomEnabled=true;await syncRoomAudio(true);updateRoom();
 }
  function roomMedia(){return roomState?.mode==='video'?roomVideo:roomAudio}
  async function syncRoomAudio(gesture=false){
   const r=roomState;if(!r||!roomToken||!roomEnabled)return;
   if(r.empty){roomAudio.pause();roomVideo.pause();updateRoom();return;}
   const token=roomToken,version=r.track,media=roomMedia(),other=media===roomVideo?roomAudio:roomVideo;
   other.pause();
   if(roomLoaded!==version||media.dataset.version!==version||!!r.external!==!!media.dataset.external){
    if(roomLoading)return;roomLoading=true;media.pause();updateRoom();
    try{
     if(r.external){
      if(roomBlob)URL.revokeObjectURL(roomBlob);roomBlob=null;
       const src=roomPath('/api/media','&track='+encodeURIComponent(version));
         if(r.section==='moviebox'&&r.moviebox?.format==='DASH'){
          logClient('info','moviebox-room',`dash init section=${r.section} format=${r.moviebox?.format}`);
          const st=await json('/api/moviebox/status?t='+encodeURIComponent(r.moviebox.streamToken)).catch(()=>null);
          if(st&&(st.state==='queued'||st.state==='downloading'||st.state==='encoding')){
           mediaStatus('Preparing room video…',true);
           const deadline=Date.now()+7*60*1000;
           while(Date.now()<deadline&&token===roomToken){
            await new Promise(resolve=>setTimeout(resolve,1500));
            const next=await json('/api/moviebox/status?t='+encodeURIComponent(r.moviebox.streamToken)).catch(()=>null);
            if(!next||next.state==='ready'||next.state==='error'||next.state==='none')break;
            const pct=next.total?Math.round((next.progress||0)/next.total*100):0;
            mediaStatus(`Preparing room video… ${pct}%`,true);
           }
           clearBuffer();
          }
          const dash=await ensureDash();
         if(roomVideo&&roomVideo.dataset.dash){try{roomVideo.dataset.dash.reset()}catch{}delete roomVideo.dataset.dash}
          const dashPlayer=dash.MediaPlayer().create();const events=dash.MediaPlayer.events||{};
          dashPlayer.on(events.ERROR||'error',(e)=>{logClient('error','moviebox-room','dash error',e?.error||e);toast('MovieBox stream failed: '+(e?.error?.message||'try another title'))});
         dashPlayer.on(events.STREAM_INITIALIZED||'streamInitialized',()=>{if(token===roomToken&&roomEnabled&&roomState?.playing){const s=roomState,pos=Math.min(s.duration,s.position+(s.playing?(performance.now()-roomSample)/1000:0));if(Number.isFinite(roomVideo.duration)&&roomVideo.duration>0&&Math.abs(roomVideo.currentTime-pos)>.65)roomVideo.currentTime=pos;void roomVideo.play().catch(()=>{})}});
         dashPlayer.initialize(roomVideo,src,false);roomVideo.dataset.dash=dashPlayer;
       }else{media.src=src}
       media.dataset.version=version;media.dataset.external='1';roomLoaded=version;media.volume=player.volume;
       await new Promise(resolve=>{if(media.readyState>=1)resolve();else{media.addEventListener('loadedmetadata',resolve,{once:true});media.addEventListener('error',resolve,{once:true});setTimeout(resolve,6000)}});
       if(media.error){logClient('error','moviebox-room',`media error code=${media.error.code||''} message=${media.error.message||''}`);roomLoaded=null;if(r.section==='adult'){roomAdultNeeded=true;toast('Confirm 18+ access to watch this room video')}else toast('This room stream is unavailable');updateRoom();return}
     }else{
      if(roomBlob)URL.revokeObjectURL(roomBlob);
      const response=await api(roomPath('/api/media','&track='+encodeURIComponent(version)));const blob=await response.blob();
      if(token!==roomToken||roomState?.track!==version)return;
      roomBlob=URL.createObjectURL(blob);media.src=roomBlob;media.dataset.version=version;delete media.dataset.external;roomLoaded=version;media.volume=player.volume;
      await new Promise(resolve=>{if(media.readyState>=1)resolve();else{media.addEventListener('loadedmetadata',resolve,{once:true});media.addEventListener('error',resolve,{once:true});setTimeout(resolve,4000)}});
     }
     }catch(e){logClient('error','moviebox-room','sync failed',e);if(token===roomToken)toast(e.message);return}finally{roomLoading=false;updateRoom()}
   }
   if(token!==roomToken||!roomState||roomLoaded!==roomState.track||roomAdultNeeded)return;
   const s=roomState,position=Math.min(s.duration,s.position+(s.playing?(performance.now()-roomSample)/1000:0));
   if(Number.isFinite(media.duration)&&media.duration>0&&Math.abs(media.currentTime-position)>.65)media.currentTime=position;
   if(s.playing||gesture){try{media.muted=!s.playing;await media.play();if(!s.playing)media.pause();media.muted=false}catch{media.muted=false;roomEnabled=false;updateRoom();toast('Tap Enable audio again')}}
   else media.pause();
  }
 function shareRoom(){const link=roomInfo.shareBase?roomInfo.shareBase+'?startapp='+roomToken:null;if(!link){toast('Copy the room code instead');return}
  const share='https://t.me/share/url?url='+encodeURIComponent(link)+'&text='+encodeURIComponent('Join my Vynox Listening Room');
  try{if(webapp?.openTelegramLink)webapp.openTelegramLink(share);else void navigator.clipboard.writeText(link).then(()=>toast('Invite copied'));}catch{void navigator.clipboard.writeText(link).then(()=>toast('Invite copied'))}}
 function queueRoomDialog(){const wrap=el('div','stack'),checks=[];for(const t of dashboard.tracks.filter(t=>t.audio!==false)){const c=document.createElement('input');c.type='checkbox';c.value=t.id;checks.push(c);wrap.append(add(el('label','check'),c,el('span','',t.title)))}
  const rights=document.createElement('input');rights.type='checkbox';wrap.append(add(el('label','check'),rights,el('span','','I have permission to share the selected audio in this room.')),
   click('Queue selected',async()=>{const ids=checks.filter(c=>c.checked).map(c=>c.value);if(!rights.checked||!ids.length)return toast('Select audio and confirm sharing rights.');if(ids.length>12)return toast('Maximum 12 upcoming tracks.');await roomAction('/api/room/queue',{ids,rights:true});closeModal()},'primary full','queue'));modal('Queue your audio in room',wrap)
 }
  function renderRooms(){
   if(!roomToken){
    const hero=add(el('section','card stack room-lobby-hero'),el('div','eyebrow','SYNCED LISTENING'),el('h1','view-title','Same beat, same moment'),
      el('p','subheading','Create an empty room instantly, then play audio, video or 18+ together. Invite friends or let others join from Active rooms.'),
     add(el('div','button-row'),click('Create a room',createRoomDialog,'primary','plus'),...(roomInfo.own?[click('Reopen my room',()=>openRoom(roomInfo.own.token),'secondary','rooms')]:[])));
    view.append(hero);
    const publicRooms=Array.isArray(roomInfo.public)?roomInfo.public:[];
    view.append(line('Active rooms · '+publicRooms.length,click('Refresh',()=>fetchRoomInfo().then(()=>toast('Rooms refreshed')).catch(e=>toast(e.message)),'','shuffle')));
    if(publicRooms.length){const grid=el('div','room-discover');
     for(const r of publicRooms){const card=add(el('button','room-discover-card'),
       add(el('div','room-discover-top'),el('span','room-live-dot'+(r.playing?' live':'')),el('span','pill',r.kind==='group'?'GROUP':'OPEN'),...(r.token===roomInfo.own?.token?[el('span','pill','YOURS')]:[])),
       el('strong','',r.title),el('small','',r.hostName+' · '+r.guests+' listening · '+(r.playing?'Playing':'Paused')),
       add(el('span','room-join-btn'),icon('arrow'),'Join'));card.onclick=()=>openRoom(r.token);grid.append(card)}
     view.append(grid)}
    else view.append(empty('No open rooms right now','Create a room and make it public, or join one with an invite code.',null,'rooms'));
    const code=input('Room code or Telegram invite link');code.maxLength=200;
    view.append(line('Join by code'),add(el('div','card stack'),formField('Invite link or room code',code),click('Join room',()=>{const found=code.value.match(/[a-f0-9]{32}/)?.[0];return found?openRoom(found):toast('Enter a valid room code.')},'secondary full','arrow')),
     line('Group room'),el('p','notice','Use /room own as a reply to your authorized audio in a Telegram group. Group listeners must be verified members.'));return}
   const openToggle=click(roomState?.open?'Make invite only':'Open to everyone',()=>roomAction('/api/control',{action:'open',position:!roomState.open}),'secondary','user');openToggle.id='roomOpenToggle';
   view.append(add(el('div','button-row'),click('Rooms',()=>leaveRoom(),'secondary','back'),...(roomState?[openToggle,click('Invite',shareRoom,'secondary','share')]:[])));
  if(!roomState){view.append(empty(roomError?.needsApproval?'Private invitation':roomError?'Room unavailable':'Connecting to room',roomError?.message||'Verifying access…',
    roomError?.needsApproval&&!roomError.pending?click('Request access',()=>roomAction('/api/room/request',{}),'primary','user'):roomError?.pending?click('Approval pending',()=>pollRoom(),'secondary','clock'):null,'rooms'));return}
  const cover=add(el('div','room-cover'),art(null,true),add(el('div'),el('div','eyebrow','LIVE LISTENING ROOM'),el('h2','',''),el('small','','')));cover.querySelector('h2').id='roomTitle';cover.querySelector('small').id='roomPresence';view.append(cover);
  const panel=el('div','room-panel'),transport=el('div','card stack');
   transport.append(el('div','pill',''));transport.firstChild.id='roomStatus';
   const videoWrap=el('div','room-video-wrap');videoWrap.id='roomVideoWrap';videoWrap.append(roomVideo);transport.append(videoWrap);
   const enable=click('Enable audio',enableRoom,'primary full','volume');enable.id='enableRoom';transport.append(enable);
   const adultConfirm=click('Confirm 18+ to watch',async()=>{await changeAdultAccess(true);roomAdultNeeded=false;await enableRoom()},'secondary full','adult');adultConfirm.id='roomAdultConfirm';adultConfirm.hidden=true;transport.append(adultConfirm);
   const addRow=add(el('div','button-row'),click('Add anything to play',roomAddDialog,'primary','plus'),click('Search',()=>{closeModal();show('search');toast('Tap Play in room on any result')},'secondary','search'),click('18+',()=>{closeModal();show('adult');toast('Tap Play in room on any result')},'secondary','adult'));addRow.id='roomAddRow';transport.append(addRow);
  const roomSeek=input('','range');roomSeek.id='roomSeek';roomSeek.min=0;roomSeek.step='.1';roomSeek.onpointerdown=()=>roomDrag=true;roomSeek.onchange=()=>{roomDrag=false;void roomAction('/api/control',{action:'seek',position:Number(roomSeek.value)})};
  const timeline=el('div','time-row');const roomTime=el('span','','0:00');roomTime.id='roomTime';timeline.append(roomTime,el('span','','SYNCED'));
  const controls=add(el('div','big-transport'),ib('prev','Room previous',()=>roomAction('/api/control',{action:'previous'})),ib('play','Room play or pause',()=>roomAction('/api/control',{action:roomState.playing?'pause':'play'}),'play-btn'),ib('next','Room next',()=>roomAction('/api/control',{action:'next'})));controls.id='roomControls';
  transport.append(roomSeek,timeline,controls);panel.append(transport);
  const reactions=el('div','card');reactions.append(el('h3','','Live reactions'));const stream=el('div','reaction-stream');stream.id='roomReactions';reactions.append(stream);const emoji=el('div','emoji-row');for(const e of ['🔥','❤️','👏','🎶','😍','⚡'])emoji.append(click(e,()=>roomAction('/api/react',{emoji:e}),''));reactions.append(emoji,add(el('div','setting-row'),el('strong','','Most 🔥 moment'),(()=>{const n=el('span','pill','No reactions');n.id='roomFire';return n})()));panel.append(reactions);
  const queue=el('div','card');queue.append(el('h3','','Shared queue'));const queueList=el('div');queueList.id='roomQueue';queue.append(queueList);
  const hostQueue=add(el('div','button-row'),click('Add from library',queueRoomDialog,'secondary','plus'),click('Clear queue',()=>roomAction('/api/control',{action:'clear'}),'secondary','trash'),
    click('Repeat',()=>roomAction('/api/control',{action:'repeat',position:roomState.repeat==='off'?'all':roomState.repeat==='all'?'one':'off'}),'secondary','repeat'));hostQueue.id='roomHostQueue';queue.append(hostQueue);panel.append(queue);
  const chat=el('div','card');chat.append(el('h3','','Room chat'));const history=el('div','chat-log');history.id='roomChatLog';chat.append(history);
  const message=input('Message this room');message.maxLength=500;message.id='roomMessage';const send=click('Send',async()=>{if(!message.value.trim())return;const text=message.value;message.value='';await roomAction('/api/room/chat',{text})},'primary');send.id='roomSend';message.addEventListener('keydown',e=>{if(e.key==='Enter')send.click()});
  chat.append(add(el('div','button-row'),message,send));const slow=choose([['2','2 seconds'],['5','5 seconds'],['15','15 seconds'],['30','30 seconds'],['60','60 seconds']],roomState.slow,v=>roomAction('/api/control',{action:'slow',position:Number(v)}));
  const roomChatSettings=add(el('div','setting-row'),el('span','','Host chat controls'),slow,click('Toggle chat',()=>roomAction('/api/control',{action:'chatEnabled',position:!roomState.chatEnabled})));roomChatSettings.id='roomChatSettings';chat.append(roomChatSettings);panel.append(chat);
  const members=el('div','card');members.append(el('h3','','Listeners & access'));const memberList=el('div','room-members');memberList.id='roomMembers';members.append(memberList);panel.append(members);
  panel.append(click('Close room',()=>confirmDialog('Close Listening Room?','All listeners will disconnect.',async()=>{await roomAction('/api/room/close',{});closeModal()}),'secondary danger','close'));Array.from(panel.children).at(-1).id='roomClose';view.append(panel);roomQueueSignature='';roomMemberSignature='';roomChatSerial=-1;roomReactionId=0;updateRoom();
 }
  function updateRoom(){
   if(page!=='rooms'||!roomState||!$('roomTitle'))return;const r=roomState;
   $('roomTitle').textContent=r.title;$('roomPresence').textContent=r.guests+' listening · '+(r.host?'You are host':r.kind==='private'?'Private room':'Group room');
    const coverSig=JSON.stringify([r.title,r.thumbnail]);if(coverSig!==roomCoverSignature){roomCoverSignature=coverSig;const cover=$('roomTitle')?.closest?.('.room-cover');const slot=cover?.querySelector('.art');if(slot)slot.replaceWith(art({title:r.title,thumb:r.section==='moviebox'?(mbCover(r.thumbnail)||undefined):r.thumbnail},true));}
   const tag=r.empty?'ROOM READY':r.section==='adult'?'18+ VIDEO':r.mode==='video'?'VIDEO':'AUDIO';
   $('roomStatus').textContent=r.empty?tag+' · add audio, video or 18+':tag+' · '+(r.playing?'Playing in sync':'Paused');
   $('roomVideoWrap').hidden=r.mode!=='video';roomVideo.hidden=r.mode!=='video';roomAudio.hidden=r.mode==='video';
   $('enableRoom').textContent=roomLoading?'Loading media…':roomEnabled?'Audio enabled ✓':r.empty?'Waiting for media':'Enable audio';
   $('enableRoom').disabled=roomLoading||roomEnabled||!!r.empty||roomAdultNeeded;
   const addRow=$('roomAddRow');if(addRow){addRow.hidden=!r.host;addRow.querySelector('button').textContent=r.empty?'Add anything to play':'Add more media';}
   const confirmAdult=$('roomAdultConfirm');if(confirmAdult)confirmAdult.hidden=!(r.section==='adult'&&roomAdultNeeded&&roomEnabled);
   $('roomSeek').disabled=!r.host||!!r.empty;$('roomControls').querySelectorAll('button').forEach(b=>b.disabled=!r.host||!!r.empty);setIcon($('roomControls').children[1],r.playing?'pause':'play');
    $('roomHostQueue').hidden=!r.host;$('roomChatSettings').hidden=!r.host;$('roomClose').hidden=!r.host;
   if($('roomOpenToggle')){$('roomOpenToggle').hidden=!r.host;$('roomOpenToggle').textContent=r.open?'Make invite only':'Open to everyone';}
  $('roomMessage').disabled=!r.chatEnabled;$('roomSend').disabled=!r.chatEnabled;
  $('roomFire').textContent=r.most?time(r.most.at)+' · '+r.most.count+' 🔥':'No reactions';
  for(const x of r.reactions||[])if(x.id>roomReactionId){const n=el('span','',x.emoji);$('roomReactions').append(n);setTimeout(()=>n.remove(),3000);roomReactionId=x.id;}
  const signature=JSON.stringify([r.queue,r.repeat,r.host]);if(signature!==roomQueueSignature){roomQueueSignature=signature;const q=$('roomQueue');q.replaceChildren();if(!r.queue.length)q.append(el('p','subheading','No upcoming tracks · Repeat '+r.repeat));
   else r.queue.forEach((t,index)=>{const row=add(el('div','member-row'),add(el('div'),el('b','',t.title),el('small','',time(t.duration))));
    if(r.host)row.append(add(el('div','button-row'),...(index>0?[ib('up','Move up',()=>roomAction('/api/control',{action:'up',position:index}))]:[]),ib('close','Remove',()=>roomAction('/api/control',{action:'remove',position:index}))));q.append(row)})}
  const latest=r.messages.at(-1)?.id||0;if(latest!==roomChatSerial){roomChatSerial=latest;const log=$('roomChatLog');log.replaceChildren();if(!r.messages.length)log.append(el('p','subheading','Chat is quiet. Say hello.'));
   for(const m of r.messages)log.append(add(el('div','chat-line'),el('strong','',m.name+(m.host?' · Host':'')),el('span','',m.text)));log.scrollTop=log.scrollHeight}
  const mSig=JSON.stringify([r.members,r.requests,r.host]);if(mSig!==roomMemberSignature){roomMemberSignature=mSig;const n=$('roomMembers');n.replaceChildren();
   for(const m of r.members)n.append(add(el('div','member-row'),add(el('div'),el('b','',m.name),el('small','',m.host?'Host':'Listening')),...(r.host&&r.kind==='private'&&!m.host?[click('Revoke',()=>roomAction('/api/room/approve',{user:m.id,allow:false}),'secondary danger')]:[])));
   for(const m of r.requests)n.append(add(el('div','member-row'),add(el('div'),el('b','',m.name),el('small','','Awaiting approval')),add(el('div','button-row'),click('Allow',()=>roomAction('/api/room/approve',{user:m.id,allow:true}),'primary'),click('Deny',()=>roomAction('/api/room/approve',{user:m.id,allow:false}),'secondary danger'))))}
  nowProgress()
 }
 async function refreshGames(){if(gameBusy)return;gameBusy=true;try{gameData=await json('/api/player/games');}catch(e){gameData={error:e.message};toast(e.message)}finally{gameBusy=false;if(page==='games')render();}}
  function privacyDialog(){

  const alias=input('Your arcade nickname');alias.maxLength=20;alias.value=gameData?.alias||'';
  const enable=document.createElement('input');enable.type='checkbox';enable.checked=!!gameData?.enabled;
  modal('Leaderboard privacy',add(el('div','stack'),el('p','subheading','Choose an alias and opt in to show your scores to other authenticated players. Your Telegram identity and private media remain hidden.'),formField('Display alias',alias),add(el('label','check'),enable,el('span','','Participate in leaderboards')),click('Save preference',async()=>{gameData=await json('/api/player/games/profile',{alias:alias.value,enabled:enable.checked});closeModal();render()},'primary')));
 }
  function profileInfo(){let user=webapp?.initDataUnsafe?.user;
   if(!user&&initData){try{user=JSON.parse(new URLSearchParams(initData).get('user')||'{}')}catch{user={}}}
   user=user||{};
   const name=[user.first_name,user.last_name].filter(Boolean).join(' ').trim()||'Vynox Listener';
   const parts=name.split(/\s+/u).filter(Boolean),initials=(parts[0]?.[0]||'V')+(parts[1]?.[0]||parts[0]?.[1]||'');
   return {name,username:user.username?('@'+user.username):'Telegram account',id:user.id?String(user.id):'Verified',initials:initials.toUpperCase()};
  }
  function profileDialog(){
   const info=profileInfo(),initialsNode=$('profileInitials');if(initialsNode)initialsNode.textContent=info.initials;
   const hero=el('section','profile-hero'),orbit=el('div','profile-orbit');
   const avatar=el('div','profile-avatar',info.initials),eq=el('div','profile-eq');for(let i=0;i<5;i++)eq.append(el('span'));
   orbit.append(el('div','profile-ring one'),el('div','profile-ring two'),avatar,eq);
   const best=(gameData?.scores||[]).reduce((n,r)=>n+(r.best||0),0);
   const badges=['API LISTENER',...(adultAccess.consent?['18+ VERIFIED']:[]),...(privateAccess?.enabled?['PRIVATE VIEWER']:[]),...(gameData?.enabled?['ARCADE RANKED']:[])];
   const badgeRow=el('div','profile-badges');for(const badge of badges)badgeRow.append(el('span','pill',badge));
   hero.append(orbit,add(el('div','profile-meta'),el('div','eyebrow','VYNOX • MEMBER PROFILE'),el('h2','',info.name),el('p','',info.username+' · ID '+info.id),badgeRow));
   const grid=el('div','profile-stats');
   for(const [label,value] of [['TRACKS',dashboard.tracks.length],['FAVORITES',dashboard.tracks.filter(t=>t.favorite).length],['PLAYLISTS',dashboard.playlists.length],['ARCADE BEST',best]])grid.append(add(el('div','profile-stat'),el('span','',label),el('b','',value)));
   modal('Your profile',add(el('div','stack profile-stack'),hero,grid,
    el('p','subheading','Your animated Vynox identity lives inside the Mini App. Telegram verification keeps your session private.'),
    add(el('div','button-row'),click('Privacy',privacyDialog,'secondary','user'),click('Provider status',providerStatus,'secondary','search'),click('Settings',()=>{closeModal();show('settings')},'primary','settings'))));
  }
  async function beginGame(kind){
   if(gameBusy)return;gameBusy=true;try{gameChallenge=await json('/api/player/games/start',{game:kind});const received=Date.now();gameChallenge.revealUntil=received+(kind==='pattern'?4000:0);gameChallenge.expires=received+(kind==='pattern'?34000:30000)-500;gameAnswers=[];gameTapsStart=0;render();}
   finally{gameBusy=false}
  }
 async function finishGame(answer){
  if(!gameChallenge||gameBusy)return;
  const id=gameChallenge.id;gameBusy=true;clearTimeout(gameTimer);
   try{const result=await json('/api/player/games/finish',{id,answer});gameData=result;gameChallenge=null;gameAnswers=[];gameTapsStart=0;toast(result.correct?'Correct! +'+result.score+' points':'Not this time. Try again!');}
   catch(e){gameChallenge=null;gameAnswers=[];gameTapsStart=0;toast(e.message)}
   finally{gameBusy=false;if(page==='games')render();}
  }
  function renderGames(){
   clearTimeout(gameTimer);gameTimer=null;view.append(heading('Vynox Arcade','Five original challenges. Play against yourself or opt into the global leaderboard.'));
   if(!gameData){view.append(el('p','notice','Loading your arcade…'));if(!gameBusy)void refreshGames();return}
   if(gameData.error){view.append(el('p','notice',gameData.error),click('Retry',()=>{gameData=null;void refreshGames()},'primary'));return}
   if(gameChallenge){
    const c=gameChallenge,card=el('section','card stack arcade-challenge'),exp=Number(c.expires)||0;
    const labels={pattern:'PATTERN MEMORY',math:'QUICK CALCULATE',trivia:'MUSIC TRIVIA',rhythm:'BEAT TAP',scramble:'WORD SCRAMBLE'};
    card.append(el('div','eyebrow',labels[c.game]||'ARCADE'),el('h2','',c.prompt),el('small','subheading','Challenge expires soon. One answer per round.'));
    if(Date.now()>=exp){gameChallenge=null;gameAnswers=[];gameTapsStart=0;toast('Round expired. Start another.');render();return}
    if(c.game==='pattern'){
     if(Date.now()<Number(c.revealUntil)){card.append(add(el('div','arcade-sequence'),...(c.sequence||[]).map(n=>el('span','pattern-tile',''+n))),el('p','subheading','Memorize these numbers…'));
      gameTimer=setTimeout(()=>{if(page==='games')render()},Math.max(50,Number(c.revealUntil)-Date.now()+50));
     }else{card.append(add(el('div','arcade-sequence'),...Array.from({length:c.sequence?.length||5},(_,i)=>el('span','pattern-tile',gameAnswers[i]??'·'))));
      const answers=el('div','arcade-options');for(const n of [1,2,3,4])answers.append(click(String(n),()=>{if(gameBusy)return;gameAnswers.push(n);if(gameAnswers.length===(c.sequence?.length||5))void finishGame([...gameAnswers]);else render()},'pattern-btn'));
      card.append(answers,click('Undo last',()=>{gameAnswers.pop();render()},'secondary'));
     }
    }else if(c.game==='trivia'){
     const options=el('div','stack');for(let i=0;i<(c.options||[]).length;i++)options.append(click((c.options[i]??''),()=>finishGame(i),'secondary full'));
     card.append(options);
    }else if(c.game==='rhythm'){
     card.append(el('div','arcade-sequence',el('span','pattern-tile',String(gameAnswers.length)+' / '+(c.taps||4))),el('p','subheading','Tap '+c.intervalMs+' ms apart, '+c.taps+' times.'));
     card.append(click('Tap the beat',()=>{if(gameBusy)return;const at=performance.now();if(!gameTapsStart)gameTapsStart=at;gameAnswers.push(Math.round(at-gameTapsStart));if(gameAnswers.length>=(c.taps||4))void finishGame([...gameAnswers]);else render()},'primary'));
    }else if(c.game==='scramble'){
     const guess=input('Unscrambled word');guess.autocomplete='off';guess.maxLength=24;
     const submit=click('Submit word',()=>{if(!guess.value.trim())return toast('Enter the unscrambled word.');return finishGame(guess.value.trim())},'primary');
     guess.addEventListener('keydown',e=>{if(e.key==='Enter')submit.click()});
     card.append(el('div','arcade-sequence',el('span','pattern-tile',c.scrambled||'')),el('small','subheading','Hint: '+(c.hint||'')),formField('Your word',guess),submit);
    }else{const answer=input('Whole number','number');answer.inputMode='numeric';answer.step='1';const submit=click('Submit answer',()=>{if(!answer.value.trim()||!Number.isSafeInteger(Number(answer.value)))return toast('Enter a whole number.');return finishGame(Number(answer.value))},'primary');answer.addEventListener('keydown',e=>{if(e.key==='Enter')submit.click()});card.append(formField('Your answer',answer),submit)}
    card.append(click('Leave round',()=>{gameChallenge=null;gameAnswers=[];gameTapsStart=0;render()},'secondary'));
    view.append(card);
    if(!gameTimer)gameTimer=setTimeout(()=>{if(page==='games')render()},Math.max(50,exp-Date.now()+50));return;
   }
   const actions=el('div','arcade-grid');
   for(const [game,title,desc,glyph] of [['pattern','Pattern Memory','Remember the sequence and repeat it.','◈'],['math','Quick Calculate','Solve a short equation before time runs out.','ϟ'],['trivia','Music Trivia','Answer music questions from the archive.','♪'],['rhythm','Beat Tap','Tap along to the target tempo.','◉'],['scramble','Word Scramble','Unscramble a music word.','✦']]){
    const score=gameData.scores?.find(r=>r.game===game);
    actions.append(add(el('section','card arcade-card'),el('div','arcade-emblem',glyph),el('h2','',title),el('p','subheading',desc),el('small','subheading','Personal best '+(score?.best||0)+' · '+(score?.played||0)+' rounds'),click('Play now',()=>beginGame(game),'primary','play')));
   }
   view.append(actions,line('Leaderboard',add(el('div','button-row'),click('Refresh',refreshGames,'secondary'),click('Privacy',privacyDialog,'secondary'))),el('p','notice',gameData.enabled?'Your arcade alias is visible to other authenticated players.':'You are playing privately. Opt in to display an alias and rank.'));
   for(const [game,title] of [['pattern','Pattern Memory'],['math','Quick Calculate'],['trivia','Music Trivia'],['rhythm','Beat Tap'],['scramble','Word Scramble']]){
    const listbox=el('div','listbox');let index=0;
    for(const entry of gameData.leaderboard?.[game]||[]){listbox.append(add(el('div','leader-row'),el('b','leader-rank',String(++index).padStart(2,'0')),el('strong','',entry.alias),el('span','pill',entry.score+' pts')))}
    if(!index)listbox.append(el('p','subheading','No public scores yet.'));
    view.append(line(title),listbox);
   }
  }
  async function aiLoadPreview(){
    try{const res=await api('/api/ai/image/preview',{body:{}});if(!res.ok)return;
      if(aiImageUrl.startsWith('blob:'))URL.revokeObjectURL(aiImageUrl);
      aiImageUrl=URL.createObjectURL(await res.blob());}catch{}
  }
  async function refreshAiStatus(){
    try{aiStatus=await json('/api/ai/status')}catch{aiStatus={chat:false,vision:false,asr:false,tts:false,image:false,model:'',imageModel:'',imageModels:[],imageRatios:[]}}
    const models=aiStatus.imageModels||[];
    if(models.length&&!models.some(m=>m.id===aiImageModel))aiImageModel=models[0].id;
    const ratios=aiStatus.imageRatios||[];
    if(ratios.length&&!ratios.some(r=>r.id===aiImageRatio))aiImageRatio=ratios[0].id;
    if(aiStatus.image){try{
      const job=await json('/api/ai/image/current',{});
      if(job&&job.status&&job.status!=='idle'){aiImageJob=job;aiImagePrompt=job.prompt||aiImagePrompt;aiImageModel=job.model||aiImageModel;if(job.status==='done')await aiLoadPreview();}
    }catch{}}
    if(page==='ai')render();
  }
  function aiBubble(role,text){return add(el('div','ai-msg '+role),role==='assistant'?add(el('span','ai-avatar'),'V'):null,add(el('div','ai-bubble'),el('span','ai-role',role==='user'?'You':'Venom'),el('p','',text)))}
  async function aiAsk(text){
    text=String(text||'').trim();if(!text||aiBusy)return;aiBusy=true;aiMessages.push({role:'user',text});render();
    try{const data=await json('/api/ai/chat',{message:text});aiMessages.push({role:'assistant',text:data.reply||'No answer.'})}
    catch(e){aiMessages.push({role:'assistant',text:e.message||'AI is unavailable.'})}
    finally{aiBusy=false;if(page==='ai')render()}
  }
  const aiActiveJob=()=>aiImageJob&&(aiImageJob.status==='queued'||aiImageJob.status==='running');
  async function aiSchedulePoll(){
    clearTimeout(aiPollTimer);if(!aiActiveJob())return;
    aiPollTimer=setTimeout(async()=>{
      try{
        const job=await json('/api/ai/image/status',{});aiImageJob=job;
        if(job.status==='done')await aiLoadPreview();
        else if(job.status==='failed'||job.status==='cancelled')toast(job.error||'Image generation '+job.status+'.');
      }catch{}
      if(page==='ai')render();
      if(aiActiveJob())void aiSchedulePoll();
    },1000);
  }
  async function aiGenerateImage(prompt){
    prompt=String(prompt||'').trim();if(!prompt||aiActiveJob())return;
    try{
      aiImagePrompt=prompt;aiImageJob={status:'queued',percent:3,stage:'loading',model:aiImageModel,detail:'Loading image model'};
      if(aiImageUrl.startsWith('blob:'))URL.revokeObjectURL(aiImageUrl);aiImageUrl='';render();
      const job=await json('/api/ai/image/start',{prompt,model:aiImageModel,ratio:aiImageRatio});aiImageJob=job;render();void aiSchedulePoll();
    }catch(e){aiImageJob={status:'failed',error:e.message||'Could not start image generation.'};toast(e.message||'Image generation failed.');if(page==='ai')render()}
  }
  async function aiCancelImage(){
    clearTimeout(aiPollTimer);
    try{aiImageJob=await json('/api/ai/image/cancel',{})}catch{aiImageJob={status:'cancelled'}}
    if(page==='ai')render();
  }
  async function aiDownloadImage(){
    try{const res=await api('/api/ai/image/download',{body:{}});const url=URL.createObjectURL(await res.blob());const a=document.createElement('a');a.href=url;a.download='Venom-Image.png';a.click();}
    catch(e){toast(e.message||'Download failed.')}
  }
  async function aiAnalyze(file,question){
    if(!file||aiBusy)return;aiBusy=true;render();
    try{
      const raw=await file.arrayBuffer();const blob=new Blob([raw],{type:'image/jpeg'});
      const bitmap=await createImageBitmap(blob);const scale=Math.min(1,1024/Math.max(bitmap.width,bitmap.height));
      const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
      canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close?.();
      const dataUrl=canvas.toDataURL('image/jpeg',.75);const base64=String(dataUrl).split(',')[1]||'';
      aiMessages.push({role:'user',text:'[Image] '+(question||'What is in this image?')});
      const result=await json('/api/ai/analyze',{image:base64,question:question||'What is in this image?'});
      aiMessages.push({role:'assistant',text:result.reply||'No answer.'});
    }catch(e){aiMessages.push({role:'assistant',text:e.message||'Could not analyze image.'})}
    finally{aiBusy=false;if(page==='ai')render()}
  }
  async function aiPcmFromFile(file){
    const ctx=new (window.AudioContext||window.webkitAudioContext)();
    const buf=await ctx.decodeAudioData(await file.arrayBuffer());
    const ch=buf.getChannelData(0),rate=buf.sampleRate,out=[];
    for(let i=0;i<Math.floor(buf.duration*16000);i++){
      const t=i*rate/16000,j=Math.min(ch.length-1,Math.floor(t)),f=t-j;
      const s=Math.max(-1,Math.min(1,ch[j]*(1-f)+(ch[j+1]??ch[j])*f));out.push(Math.round(s*32767));
    }
    await ctx.close();return new Int16Array(out);
  }
  async function aiTranscribe(file){
    if(!file||aiBusy)return;aiBusy=true;render();
    try{
      const pcm=await aiPcmFromFile(file);
      const data=await api('/api/ai/transcribe',{raw:pcm,headers:{'content-type':'application/octet-stream'}}).then(r=>r.json());
      aiMessages.push({role:'user',text:'[Voice] '+(data.text||'(silent)')});
    }catch(e){toast(e.message||'Could not transcribe audio.')}
    finally{aiBusy=false;if(page==='ai')render()}
  }
  async function aiSpeak(text,language){
    text=String(text||'').trim();if(!text||aiBusy)return;aiBusy=true;render();
    try{
      const res=await api('/api/ai/tts',{body:{text,language:language||'na'}});
      if(aiImageUrl.startsWith('blob:'))URL.revokeObjectURL(aiImageUrl);
      aiImageUrl=URL.createObjectURL(await res.blob());toast('Speech ready');
    }catch(e){toast(e.message||'Speech synthesis failed.')}
    finally{aiBusy=false;if(page==='ai')render()}
  }
  async function aiGenerateFile(prompt){
    prompt=String(prompt||'').trim();if(!prompt||aiBusy)return;aiBusy=true;render();
    try{
      const data=await json('/api/ai/file',{prompt});
      const url=URL.createObjectURL(new Blob([data.content],{type:'text/plain'}));
      const a=document.createElement('a');a.href=url;a.download=data.filename;a.click();
      aiMessages.push({role:'assistant',text:'Generated '+data.filename+' ('+data.content.length+' chars).'});
    }catch(e){toast(e.message||'File generation failed.')}
    finally{aiBusy=false;if(page==='ai')render()}
  }
  function aiComposer(placeholder,label,onSend,action='Send',glyph='ai',extra){
    const row=el('div','ai-composer');
    const input=el('textarea','ai-input');input.placeholder=placeholder;input.setAttribute('aria-label',label);input.rows=2;
    row.append(input,...(extra||[]),click(action,()=>onSend(input),'ai-send',glyph));return row;
  }
  function renderAi(){
    const status=aiStatus||{};
    const hero=add(el('section','ai-hero'),el('div','eyebrow','VYNOX • PRIVATE AI'),el('h1','','What do you want to create today?'),
      el('p','',status.image?status.imageModel+' · local models':'Chat, vision, voice and files on your own hardware.'));
    const options=[['chat','Chat','ai'],['image','Image','image'],['vision','Vision','image'],['voice','Voice','mic'],['file','File','code']];
    const tabs=el('nav','ai-tabs');tabs.setAttribute('aria-label','AI modes');
    for(const [id,label,glyph] of options){const b=click(label,()=>{aiMode=id;aiMessages=[];render()},'ai-tab'+(aiMode===id?' active':''),glyph);tabs.append(b);}
    const card=el('section','ai-studio');
    if(aiMode==='chat'||aiMode==='vision'){
      const log=el('div','ai-log');for(const m of aiMessages)log.append(aiBubble(m.role,m.text));
      if(!aiMessages.length)log.append(add(el('div','ai-welcome'),icon('ai'),el('strong','',aiMode==='vision'?'See it, understand it':'Ask Venom anything'),el('p','',aiMode==='vision'?'Upload a photo and ask a question.':'Hindi, English or Hinglish — your words stay on this device.')));
      card.append(log);
      let fileInput=null;
      if(aiMode==='vision'){fileInput=el('input','ai-file');fileInput.type='file';fileInput.accept='image/jpeg,image/png,image/webp';fileInput.setAttribute('aria-label','Choose image');
        card.append(add(el('div','ai-attach'),icon('image'),fileInput));}
      card.append(aiComposer(aiMode==='vision'?'What is in this image?':'Ask anything…','AI message',input=>aiMode==='vision'?aiAnalyze(fileInput?.files?.[0],input.value):aiAsk(input.value),'Send','ai'));
    }else if(aiMode==='image'){
      const models=status.imageModels||[],ratios=status.imageRatios||[];
      if(models.length||ratios.length){
        const row=el('div','ai-options');
        if(models.length){
          const wrap=el('label','ai-option');wrap.append(el('span','ai-option-label','Model'));
          const sel=el('select','ai-select');sel.setAttribute('aria-label','Image model');
          for(const m of models){const o=el('option','',m.label);o.value=m.id;sel.append(o);}
          sel.value=aiImageModel;sel.onchange=()=>{aiImageModel=sel.value;render()};wrap.append(sel);row.append(wrap);
        }
        if(ratios.length){
          const wrap=el('label','ai-option');wrap.append(el('span','ai-option-label','Size'));
          const sel=el('select','ai-select');sel.setAttribute('aria-label','Image size');
          for(const r of ratios){const o=el('option','',r.label);o.value=r.id;sel.append(o);}
          sel.value=aiImageRatio;sel.onchange=()=>{aiImageRatio=sel.value;render()};wrap.append(sel);row.append(wrap);
        }
        card.append(row);
      }
      card.append(aiComposer('Describe the scene, lighting and style…','Image prompt',input=>aiGenerateImage(input.value),'Generate','image'));
      if(aiImageJob&&aiImageJob.status!=='idle'){
        const job=aiImageJob,running=aiActiveJob(),done=job.status==='done';
        const title=done?'Ready':job.status==='failed'?'Could not generate':job.status==='cancelled'?'Cancelled':`${job.detail||'Sketching it out…'} · ${job.percent??0}%`;
        const pill=done?(job.resolution||'100%'):job.status==='failed'?'Error':String(job.percent??0)+'%';
        const jobCard=add(el('div','ai-job'),el('div','ai-job-prompt',aiImagePrompt||job.prompt||''));
        jobCard.append(el('h2','ai-job-title',title));
        const canvas=el('div','ai-canvas'+(done||!running?' still':''));canvas.append(el('span','ai-pill',pill));
        if(running){const bar=el('div','ai-progress');const fill=el('div','ai-progress-fill');fill.style.width=Math.max(2,Math.min(100,Number(job.percent)||0))+'%';bar.append(fill);canvas.append(bar);}
        if(aiImageUrl?.startsWith('blob:')){const img=el('img','ai-reveal');img.src=aiImageUrl;img.alt='Generated image';canvas.append(img);}
        jobCard.append(canvas);
        const actions=el('div','ai-job-actions');
        if(running)actions.append(click('Cancel',()=>aiCancelImage(),'secondary','close'));
        if(done||job.status==='failed'||job.status==='cancelled'){
          if(aiImagePrompt)actions.append(click('Regenerate',()=>aiGenerateImage(aiImagePrompt),'secondary','ai'));
          if(done){actions.append(click('Open',()=>{if(aiImageUrl)window.open(aiImageUrl,'_blank')},'secondary','expand'));
            actions.append(click('HD Download',()=>aiDownloadImage(),'primary','down'));}
        }
        if(actions.childNodes.length)jobCard.append(actions);
        card.append(jobCard);
      }else if(!status.image){card.append(el('p','notice','Image model not found on this host.'))}
    }else if(aiMode==='voice'){
      const file=el('input','ai-file');file.type='file';file.accept='audio/*';file.setAttribute('aria-label','Choose audio');
      card.append(el('p','ai-hint','Upload a clip to transcribe, or type text to hear it spoken.'),add(el('div','ai-attach'),icon('mic'),file),
        click('Transcribe',()=>aiTranscribe(file.files?.[0]),'secondary full','mic'));
      const lang=el('select');for(const [v,label] of [['na','Auto'],['en','English'],['hi','Hindi']]){const o=el('option','',label);o.value=v;lang.append(o);}
      card.append(aiComposer('Text to speak…','Speech text',input=>aiSpeak(input.value,lang.value),'Speak','volume',[lang]));
      if(aiImageUrl?.startsWith('blob:')){const a=el('audio','ai-audio');a.controls=true;a.src=aiImageUrl;card.append(a);}
    }else{
      card.append(el('p','ai-hint','Describe a complete file and Venom will write it for you.'),
        aiComposer('A tiny Python script that…','File prompt',input=>aiGenerateFile(input.value),'Generate file','code'));
    }
    view.append(hero,tabs,card);
  }
  const mbCover=url=>url&&/^https:\/\//.test(url)?'/api/moviebox/cover?u='+encodeURIComponent(url):null;
  function ensureDash(){if(dashReady)return dashReady;dashReady=new Promise((resolve,reject)=>{const s=document.createElement('script');s.src='/dash.min.js';s.onload=()=>{logClient('info','moviebox','dash.js loaded',window.dashjs?'':'empty');resolve(window.dashjs)};s.onerror=()=>{logClient('error','moviebox','dash.js load failed');reject(new Error('Adaptive player unavailable'))};document.head.append(s)});return dashReady}
  function mbImg(url,alt,cls=''){const wrap=el('div','mb-img '+cls);if(url){const img=document.createElement('img');img.src=mbCover(url)||'';img.alt=alt||'';img.loading='lazy';img.onerror=()=>img.remove();wrap.append(img)}else wrap.append(el('span','mb-img-fallback',(alt||'M').slice(0,1).toUpperCase()));return wrap}
  function mbCard(card,wide=false){
    const b=el('button',wide?'mb-banner':'mb-card');
    const img=mbImg(wide?(card.image||card.cover||card.thumb):(card.cover||card.image||card.thumb),card.title,wide?'mb-banner-img':'mb-card-img');
    const badge=el('div','mb-badges');if(card.corner)badge.append(el('span','mb-tag accent',card.corner));if(card.rating)badge.append(el('span','mb-tag','★ '+card.rating));
    const meta=add(el('div','mb-card-meta'),el('strong','',card.title),el('small','',[card.year,card.genre,card.type===2?'Series':card.type===7?'Short Drama':'Movie'].filter(Boolean).join(' · ').slice(0,70)));
    b.append(img,badge,meta);
    b.addEventListener('click',()=>void mbDetail(card.detailPath||card.id));
    return b;
  }
  function mbRow(title,items,action){
    if(!items?.length)return null;
    const rail=el('div','mb-rail');for(const c of items)rail.append(mbCard(c));
    return add(el('section','mb-section'),line(title,action||null),rail);
  }
  function mbGrid(items){const g=el('div','mb-grid');for(const c of items)g.append(mbCard(c));return g}
  function moviePlayer(){let v=$('moviePlayer');if(!v){v=document.createElement('video');v.id='moviePlayer';v.preload='metadata';v.playsInline=true;v.setAttribute('webkit-playsinline','');v.controls=true;($('mediaParking')||document.body).append(v)}return v}
  function mbStopVideo(){const v=$('moviePlayer');logClient('debug','moviebox','video stopped');if(v){v.pause();v.removeAttribute('src');if(window.dashjs&&v.dataset.dash){try{v.dataset.dash.reset()}catch{}delete v.dataset.dash}v.load()}}
  async function mbLoad(tab,extra={}){
    logClient('info','moviebox',`load tab=${tab} page=${extra.page||mb.page}`);
    const serial=++mb.serial;mb.loading=true;mb.tab=tab;if(extra.page)mb.page=extra.page;render();
    try{
      let data;
      if(tab==='home')data=await json('/api/moviebox/home');
      else if(tab==='trending')data=await json('/api/moviebox/trending?page='+mb.page);
      else if(tab==='search')data=await json('/api/moviebox/search',{keyword:mb.query,subjectType:mb.type,page:mb.page});
      else data=await json('/api/moviebox/browse',{channelId:mb.channelFor(tab),page:mb.page,...(mb.genre?{genre:mb.genre}:{}),...(mb.sort?{sort:mb.sort}:{})});
      if(serial!==mb.serial||page!=='moviebox')return;
      if(tab==='home')mb.home=data;
      else{mb.results=data.items||[];mb.hasMore=!!data.hasMore;mb.counts=data.counts||null}
      mb.detail=null;
    }catch(e){logClient('error','moviebox',`load failed tab=${tab} status=${e.status||''}`,e);if(serial===mb.serial&&page==='moviebox'){mb.error=e.message;if(e.status===404)mb.available=false;toast(e.message)}}
    finally{if(serial===mb.serial){mb.loading=false;render()}}
  }
  mb.channelFor=tab=>({movies:1,series:2,anime:1006,short:7})[tab]||1;
  async function mbDetail(path){
    if(!path)return;
    logClient('info','moviebox',`detail path=${path}`);
    const serial=++mb.serial;mb.loading=true;mb.detail=null;render();
    try{
      const data=await json('/api/moviebox/detail?detailPath='+encodeURIComponent(path));
      if(serial!==mb.serial||page!=='moviebox')return;
      mb.detail=data;mb.se=data.seasons.find(s=>s.maxEp>0)?.se||0;mb.ep=1;
      logClient('debug','moviebox',`detail ok seasons=${data.seasons?.length||0} resolutions=${data.resolutions?.join(',')||''}`);
    }catch(e){logClient('error','moviebox',`detail failed path=${path} status=${e.status||''}`,e);if(serial===mb.serial)toast(e.message)}
    finally{if(serial===mb.serial){mb.loading=false;render()}}
  }
  let mbPlaySerial=0;
  async function mbWaitTranscode(token,label,serial){
    const deadline=Date.now()+7*60*1000,started=Date.now();
    while(Date.now()<deadline){
      if(serial!==mbPlaySerial)return null;
      let state;
      try{state=await json('/api/moviebox/status?t='+encodeURIComponent(token))}catch(e){logClient('warn','moviebox','status poll failed',e);await new Promise(r=>setTimeout(r,2000));continue}
      if(serial!==mbPlaySerial)return null;
      if(state.state==='ready')return state;
      if(state.state==='error')throw new Error('Video preparation failed: '+(state.error||'try another title'));
      const pct=state.total?Math.round((state.progress||0)/state.total*100):0;
      const sec=Math.max(0,Math.round((Date.now()-started)/1000));
      const labelText=state.state==='encoding'?'Encoding H.264 video…':`Preparing H.264 video… ${pct}% (${sec}s)`;
      if(label)label.textContent=labelText;
      mediaStatus(labelText,true);
      await new Promise(r=>setTimeout(r,1500));
    }
    throw new Error('Video preparation is taking too long. Try again shortly.');
  }
  function mbApplyQuality(player,v,height){
    const list=player.getBitrateInfoListFor?.('video')||[];
    if(!list.length)return;
    let idx=0,best=Infinity;
    for(let i=0;i<list.length;i++){
      const diff=Math.abs((list[i].height||0)-height);
      if(diff<best){best=diff;idx=i}
    }
    player.updateSettings?.({streaming:{abr:{autoSwitchBitrate:{video:false}}}});
    player.setQualityFor?.('video',idx);
    logClient('info','moviebox',`quality selected height=${list[idx]?.height||''} bitrate=${list[idx]?.bitrate||''}`);
  }
  async function mbPlay(meta){
    const serial=++mbPlaySerial;
    logClient('info','moviebox',`play requested detailPath=${meta?.detailPath||''} subjectId=${meta?.subjectId||''} se=${meta?.se||0} ep=${meta?.ep||1}`);
    try{
      mediaStatus('Loading stream…',true);const data=await json('/api/moviebox/play',meta);
      if(serial!==mbPlaySerial)return;
      logClient('info','moviebox',`play response format=${data.format||''} duration=${data.duration??''} dash=${!!data.dash} transcoding=${!!data.transcoding} qualities=${data.qualities?.length||0}`);
      if(page!=='moviebox')return;
      mbStopVideo();const v=moviePlayer();v.dataset.title=data.card.title;
      const body=el('div','stack mb-player-wrap');
      const host=el('div','mb-video-host');host.append(v);
      const statusLabel=el('span','pill',(data.resolution?data.resolution+'p':'HD')+(data.dash?' · H.264':' · MP4'));
      const title=add(el('div','mb-player-head'),el('strong','',data.card.title),statusLabel);
      const actions=add(el('div','button-row'),
        click('Play video',()=>{const player=$('moviePlayer');if(player)void player.play().catch(e=>{logClient('warn','moviebox','manual play failed',e);toast('Tap the video to play')})},'primary','play'),
        click('Watch in room',()=>mbRoom(meta,false),'secondary','rooms'),
        click('Add to room queue',()=>mbRoom(meta,true),'secondary','queue'));
      body.append(title,host,actions);
      let qualitySelect=null;
      if(data.qualities?.length>1){
        const row=add(el('div','mb-quality-row'),el('span','','Quality'));
        qualitySelect=el('select','mb-quality-select');
        for(const q of data.qualities){
          const option=el('option','',q.label);option.value=String(q.height);
          if(q.codecs.startsWith('avc'))option.dataset.avc='1';
          qualitySelect.append(option);
        }
        const saved=localStorage.getItem('vynox_mb_quality')||String(data.qualities[0].height);
        qualitySelect.value=[...qualitySelect.options].some(o=>o.value===saved)?saved:String(data.qualities[0].height);
        qualitySelect.addEventListener('change',()=>{
          localStorage.setItem('vynox_mb_quality',qualitySelect.value);
          const player=v.dataset.dash;if(player)mbApplyQuality(player,v,Number(qualitySelect.value));
        });
        row.append(qualitySelect);body.append(row);
      }
      modal('MovieBox · '+data.card.title,body,()=>{mbPlaySerial++;mbStopVideo()});
      if(data.dash&&data.transcoding){
        const transcodeToken=new URL(data.stream,location.origin).searchParams.get('t');
        await mbWaitTranscode(transcodeToken,statusLabel,serial);
        if(serial!==mbPlaySerial)return;
        if(statusLabel)statusLabel.textContent=(data.resolution?data.resolution+'p':'HD')+' · H.264';
        logClient('info','moviebox','transcode ready, starting player');
      }
      if(data.dash){
        try{
          await ensureDash();if(serial!==mbPlaySerial)return;
          const dash=window.dashjs;const player=dash.MediaPlayer().create();
          const events=dash.MediaPlayer.events||{};
          player.on(events.ERROR||'error',e=>{logClient('error','moviebox','dash stream error',e?.error||e);clearBuffer();toast('MovieBox stream failed: '+(e?.error?.message||'try another title'))});
          player.on(events.PLAYBACK_ERROR||'playbackError',e=>{logClient('error','moviebox','dash playback error',e?.error||e);clearBuffer();toast('MovieBox playback failed: '+(e?.error?.message||'try another title'))});
          player.on(events.STREAM_INITIALIZED||'streamInitialized',()=>{
            logClient('info','moviebox','dash stream initialized');
            if(qualitySelect)mbApplyQuality(player,v,Number(qualitySelect.value));
            void v.play().catch(e=>{logClient('warn','moviebox','dash autoplay blocked',e);toast('Tap play on the video to start')});
          });
          player.initialize(v,data.stream,true);v.dataset.dash=player;
          logClient('info','moviebox','dash player initialized');
        }catch(e){logClient('error','moviebox','dash setup failed',e);clearBuffer();toast('Adaptive stream failed to load: '+e?.message);}
      }else{v.src=data.stream;v.load();void v.play().catch(e=>{logClient('warn','moviebox','mp4 autoplay blocked',e);toast('Tap play on the video to start')});}
      clearBuffer();
    }catch(e){if(serial===mbPlaySerial){logClient('error','moviebox',`play failed status=${e.status||''}`,e);clearBuffer();toast(e.message)}}
  }
   async function mbRoom(meta,queue){
     logClient('info','moviebox',`room requested queue=${!!queue} detailPath=${meta?.detailPath||''} subjectId=${meta?.subjectId||''}`);
     if(!roomToken||!roomState?.host){logClient('warn','moviebox','room rejected: no host room');return toast('Create a room first to watch together.')};
    const item={kind:'moviebox',detailPath:meta.detailPath,subjectId:meta.subjectId,se:meta.se||0,ep:meta.ep||1,rights:true};
    if(queue)await roomAction('/api/room/queue',{items:[item],rights:true});
    else{await roomAction('/api/room/play',item);await enableRoom();}
    closeModal();show('rooms');toast(queue?'Added to room queue':'Playing in room');
  }
  function renderMovieBox(){
    if(!mb.available){view.append(heading('MovieBox','Cinema, series, anime and short dramas.'),empty('MovieBox unavailable','The server could not load the MovieBox catalog.',null,'film'));return}
    const tabs=el('div','mb-tabs');
    for(const [key,label,glyph] of [['home','Home','home'],['trending','Trending','fire'],['movies','Movies','film'],['series','TV Series','queue'],['anime','Anime','spark'],['short','Short Dramas','play'],['search','Search','search']])
      tabs.append(click(label,()=>{mb.genre='';mb.sort='';mb.error=null;mb.detail=null;if(key==='search'){mb.tab='search';render()}else void mbLoad(key,{page:1})},'mb-tab'+(mb.tab===key?' active':''),glyph));
    view.append(add(el('div','mb-top'),add(el('div','mb-brand'),el('div','mb-logo','MB'),add(el('div'),el('div','eyebrow','VYNOX CINEMA'),el('h1','view-title','MovieBox'))),tabs));
    if(mb.error)view.append(el('p','notice',mb.error));
    if(mb.detail){
      const d=mb.detail,c=d.card;
      const hero=el('section','mb-detail-hero');
      hero.append(mbImg(c.image||c.cover,null,'mb-detail-back'),el('div','mb-detail-shade'));
      const info=add(el('div','mb-detail-info'),el('span','pill','MOVIEBOX'),el('h1','',c.title),
        el('p','mb-detail-meta',[c.rating?'★ '+c.rating:null,c.year,c.genre,c.duration?time(c.duration):null,c.season?c.season+' season'+(c.season>1?'s':''):null].filter(Boolean).join(' · ')),
        el('p','mb-detail-desc',d.description||c.description||'No description available.'),
        add(el('div','button-row'),click('Play',()=>void mbPlay({detailPath:c.detailPath,subjectId:c.id,se:mb.se,ep:mb.ep}),'primary full','play'),
           click('Watch in room',()=>mbRoom({detailPath:c.detailPath,subjectId:c.id,se:mb.se,ep:mb.ep},false),'secondary','rooms'),
          click('Back',()=>{mb.detail=null;render()},'secondary','back')));
      hero.append(info);view.append(hero);
      const season=d.seasons.find(s=>s.se===mb.se)||{maxEp:0};
      if(d.seasons.length>1){
        const s=el('div','chips');for(const row of d.seasons)s.append(click('Season '+(row.se+1),()=>{mb.se=row.se;mb.ep=1;render()},'chip'+(row.se===mb.se?' active':'')));
        view.append(line('Seasons'),s);
      }
      if(season.maxEp>0){
        const episodes=el('div','mb-episodes');
        for(let n=1;n<=Math.min(season.maxEp,120);n++)episodes.append(click(String(n),()=>{mb.ep=n;void mbPlay({detailPath:c.detailPath,subjectId:c.id,se:mb.se,ep:n})},'mb-ep'+(n===mb.ep?' active':'')));
        view.append(line('Episodes · Season '+(mb.se+1)),episodes);
        if(season.maxEp>120)view.append(el('p','subheading','Showing the first 120 episodes. Choose an episode to stream.'));
      }
      if(d.recs?.length)view.append(mbRow('More like this',d.recs));
      return;
    }
    if(mb.loading&&!mb.home&&mb.tab==='home'){view.append(el('div','mb-skeleton'),el('div','mb-skeleton'));return}
    if(mb.tab==='home'&&mb.home){
      const banners=mb.home.banners||[];
      if(banners.length){
        const b=banners[mb.banner%banners.length],hero=el('section','mb-hero');
        hero.append(mbImg(b.image||b.cover,null,'mb-hero-img'),el('div','mb-hero-shade'));
        hero.append(add(el('div','mb-hero-info'),el('div','eyebrow','FEATURED ON MOVIEBOX'),el('h2','',b.title),
          el('p','',[b.rating?'★ '+b.rating:null,b.year,b.genre].filter(Boolean).join(' · ')),
          add(el('div','button-row'),click('Watch now',()=>void mbPlay({detailPath:b.detailPath,subjectId:b.id,se:0,ep:1}),'primary','play'),
            click('Details',()=>void mbDetail(b.detailPath),'secondary','arrow'))));
        if(banners.length>1){
          const dots=el('div','mb-dots');for(let i=0;i<banners.length;i++)dots.append(click('',()=>{mb.banner=i;render()},'mb-dot'+(i===mb.banner%banners.length?' active':'')));
          hero.append(dots);
        }
        view.append(hero);
      }
      for(const row of mb.home.rows||[])view.append(mbRow(row.title,row.items));
      return;
    }
    if(mb.tab==='search'){
      const bar=input('Search movies, series, anime…','search');bar.value=mb.query;bar.maxLength=100;
      let timer;bar.oninput=()=>{clearTimeout(timer);timer=setTimeout(()=>{mb.query=bar.value;mb.page=1;if(mb.query.trim().length>=2)void mbLoad('search',{page:1})},400)};
      bar.addEventListener('keydown',e=>{if(e.key==='Enter'){clearTimeout(timer);mb.query=bar.value;mb.page=1;void mbLoad('search',{page:1})}});
      const types=el('div','chips');for(const [t,label] of [[0,'All'],[1,'Movies'],[2,'Series'],[5,'Music'],[6,'Education']])
        types.append(click(label,()=>{mb.type=t;if(mb.query.trim())void mbLoad('search',{page:1});else render()},'chip'+(mb.type===t?' active':'')));
      view.append(add(el('div','search-box'),icon('search'),bar),types);
    }else{
      const filters=el('div','chips');
      for(const g of ['','Action','Comedy','Drama','Romance','Thriller','Horror','Fantasy','Animation','Sci-Fi'])
        filters.append(click(g||'All genres',()=>{mb.genre=g;void mbLoad(mb.tab,{page:1})},'chip'+(mb.genre===g?' active':'')));
      const sorts=el('div','chips');
      for(const [v,label] of [['','Popular'],['latest','Latest'],['imdb','Top rated']])
        sorts.append(click(label,()=>{mb.sort=v;void mbLoad(mb.tab,{page:1})},'chip'+(mb.sort===v?' active':'')));
      view.append(filters,sorts);
    }
    const items=mb.results||[];
    view.append(line((mb.tab==='search'?'Results':mb.tab==='trending'?'Trending now':mb.tab==='movies'?'Movies':mb.tab==='series'?'TV Series':mb.tab==='anime'?'Anime':'Short dramas')+(items.length?' · '+items.length:'')));
    if(mb.loading)view.append(el('div','mb-skeleton'));
    else if(!items.length)view.append(empty('Nothing found','Try another search or filter.',null,'film'));
    else{view.append(mbGrid(items));if(mb.hasMore)view.append(click('Load more',()=>void mbLoad(mb.tab,{page:mb.page+1}),'secondary full','down'))}
  }
  function render(){if(!session)return;view.replaceChildren();if(page==='home')renderHome();if(page==='search')renderSearch();if(page==='adult')renderAdult();if(page==='moviebox')renderMovieBox();if(page==='library')renderLibrary();if(page==='queue')renderQueue();if(page==='settings')renderSettings();if(page==='rooms')renderRooms();if(page==='games')renderGames();if(page==='ai')renderAi();renderRail();updateDock()}
 buildSectionsMenu();paint();
 document.querySelectorAll('[data-page]').forEach(b=>b.onclick=()=>show(b.dataset.page));document.querySelectorAll('[data-nav]').forEach(b=>b.onclick=()=>show(b.dataset.nav));
   $('headerExplore').onclick=()=>show('search');$('settingsButton').onclick=()=>show('settings');$('profileButton').onclick=profileDialog;$('closeModal').onclick=closeModal;$('modal').onclick=e=>{if(e.target===$('modal'))closeModal()};
  document.querySelectorAll('[data-menu="sections"]').forEach(b=>b.onclick=openSectionsMenu);$('closeSectionMenu').onclick=closeSectionsMenu;$('sectionMenu').onclick=e=>{if(e.target===$('sectionMenu'))closeSectionsMenu()};
 $('nowArtwork').onclick=fullPlayer;$('expandPlayer').onclick=fullPlayer;
 $('togglePlay').onclick=()=>roomToken&&roomState?(roomState.host?roomAction('/api/control',{action:roomState.playing?'pause':'play'}):show('rooms')):togglePersonal();
 $('prev').onclick=()=>roomToken&&roomState?roomAction('/api/control',{action:'previous'}):previousPersonal();
 $('next').onclick=()=>roomToken&&roomState?roomAction('/api/control',{action:'next'}):nextPersonal();
  $('volume').oninput=e=>setVolume(e.target.value);$('mute').onclick=toggleMute;$('progress').onpointerdown=()=>dragging=true;
  $('progress').onchange=e=>{dragging=false;const pos=Number(e.target.value);if(roomToken&&roomState)void roomAction('/api/control',{action:'seek',position:pos});else seekPersonal(pos)};
        for(const media of [personalAudio,personalVideo]){let stallTimer,waitTimer;const clearStall=()=>{clearTimeout(stallTimer);stallTimer=undefined};const clearWait=()=>{clearTimeout(waitTimer);waitTimer=undefined};
         media.addEventListener('play',()=>{if(audio!==media||media.dataset.unlock==='1')return;clearBuffer();updateDock();if(player.current&&lastHeard!==player.current){lastHeard=player.current;const track=own(player.current);
    try{if('mediaSession' in navigator&&track&&typeof MediaMetadata==='function')navigator.mediaSession.metadata=new MediaMetadata({title:track.title,artist:track.artist||'Vynox',artwork:track.thumb?[{src:new URL(track.thumb,location.href||location.origin||'https://localhost').href}]:[]})}catch{};
    if(track)void json('/api/player/heard',localTrack(player.current)?{id:player.current}:{track:{id:track.id,title:track.title,artist:track.artist||'',kind:track.kind,thumb:track.thumb||'',seconds:track.seconds||0,section:track.section||'',resultId:track.resultId,url:track.url||'',modes:track.modes||[],permalink:track.permalink||''}}).then(apply).catch(()=>{})}});
   media.addEventListener('pause',()=>{if(audio===media){clearBuffer();updateDock();scheduleSave()}});media.addEventListener('ended',()=>{if(audio===media)nextPersonal(true)});media.addEventListener('timeupdate',()=>{if(audio===media)nowProgress()});
     media.addEventListener('waiting',()=>{if(audio!==media)return;delayBuffer('Buffering…');clearWait();waitTimer=setTimeout(()=>{if(audio===media&&!media.paused&&media.readyState<3)void recoverApiMedia(media)},9000)});
     media.addEventListener('stalled',()=>{if(audio!==media)return;delayBuffer('Reconnecting…');clearWait();clearStall();stallTimer=setTimeout(()=>{if(audio===media&&!media.paused&&media.readyState<3)void recoverApiMedia(media)},8000)});
     media.addEventListener('playing',()=>{if(audio===media){clearWait();clearStall();clearBuffer();updateDock()}});media.addEventListener('canplay',()=>{if(audio===media){clearWait();clearStall();clearBuffer()}});
          media.addEventListener('error',()=>{if(audio!==media||!media.getAttribute('src')||media.dataset.unlock==='1')return;clearWait();clearStall();clearBuffer();void recoverApiMedia(media).then(ok=>{if(!ok&&Number(media.dataset.recoveries||0)<3)toast('Could not load media. Try again or search once more.')})});}
   if('mediaSession' in navigator){try{navigator.mediaSession.setActionHandler('play',togglePersonal);navigator.mediaSession.setActionHandler('pause',()=>audio.pause());navigator.mediaSession.setActionHandler('nexttrack',()=>nextPersonal());navigator.mediaSession.setActionHandler('previoustrack',previousPersonal);
    navigator.mediaSession.setActionHandler('seekto',e=>{if(Number.isFinite(e?.seekTime))seekPersonal(e.seekTime)});
    navigator.mediaSession.setActionHandler('seekforward',e=>seekPersonal((audio.currentTime||0)+(e?.seekOffset||10)));
    navigator.mediaSession.setActionHandler('seekbackward',e=>seekPersonal((audio.currentTime||0)-(e?.seekOffset||10)))}catch{}}
   try{webapp?.onEvent?.('themeChanged',syncTelegramChrome)}catch{}
   document.addEventListener('visibilitychange',()=>{if(document.hidden){scheduleSave(0)}else{if(roomToken)void pollRoom();if(session)void keepAlive()}});
 window.addEventListener('pagehide',()=>{closeModal();clearBufferedMedia();clearInterval(roomPoll);if(roomBlob)URL.revokeObjectURL(roomBlob)});
  document.addEventListener('keydown',e=>{
   if(page==='games'&&gameChallenge||$('modal').hidden===false&&$('modalBody').querySelector('input'))return;
   const target=e.target;if(target&&['INPUT','TEXTAREA','SELECT'].includes(target.tagName))return;
    if(e.key==='Escape'&&!$('modal').hidden){closeModal()}
    else if(e.code==='Space'){e.preventDefault();haptic();togglePersonal()}
    else if(e.code==='ArrowRight'&&!roomToken){seekPersonal((audio.currentTime||0)+5)}
    else if(e.code==='ArrowLeft'&&!roomToken){seekPersonal((audio.currentTime||0)-5)}
    else if(e.key.toLowerCase()==='m'){toggleMute()}
    else if(e.key.toLowerCase()==='l'&&player.current&&own(player.current)?.resultId){void openLyrics(own(player.current))}
    else if(e.key.toLowerCase()==='f'&&player.mode==='video'){void fullscreenVideo()}
  });
  async function start(){
  if(!initData){gate('Access denied — open in Telegram','Launch the Vynox Mini App from the Telegram bot. This private player is not accessible in a regular browser.',true);return}
     try{webapp.ready();try{webapp.expand()}catch{};document.addEventListener('pointerdown',unlockMedia,{capture:true,once:true});document.addEventListener('keydown',unlockMedia,{capture:true,once:true});const data=await json('/api/player/bootstrap');session=data.session;dashboard=data;player=data.player;registerHistory();setTheme();setVolume(player.volume);personalAudio.playbackRate=personalVideo.playbackRate=player.speed;
     const initial=$('profileInitials');if(initial)initial.textContent=profileInfo().initials;void refreshGames();
     $('gate').hidden=true;$('app').hidden=false;void refreshAdultAccess();show('home');await fetchRoomInfo();if(roomInfo.launch)await openRoom(roomInfo.launch);
      const shared=new URL(String(location.href||location.origin+'/?'),location.origin).searchParams.get('api');
      const sharedTrack=shared&&dashboard.history.find(h=>h.id==='ext:'+shared);
      if(sharedTrack&&/^[a-f0-9]{24}$/.test(shared))void playTrack(sharedTrack.id,[sharedTrack.id],false,sharedTrack.modes?.includes('audio')?'audio':'video');
      else if(shared&&/^[A-Za-z0-9_-]{6,32}$/.test(shared))void playPermalink('/stream/'+shared).catch(e=>toast(e.message));
   setInterval(()=>{if(session&&!audio.paused)scheduleSave(0);},12000);
     setInterval(()=>{if(session)void json('/api/player/library').catch(()=>{});},30000);setInterval(()=>{if(session&&page==='rooms'&&!roomToken&&!document.hidden)void fetchRoomInfo().catch(()=>{})},8000);setInterval(()=>{if(session&&!document.hidden)void keepAlive()},20*60_000);setInterval(nowProgress,250);
  }catch(e){gate('Access denied — open in Telegram','Telegram verification failed. Close this page and launch the Mini App again.',true)}
 }
 void start();
})();
