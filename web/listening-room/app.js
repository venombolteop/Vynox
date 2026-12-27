(() => {
 'use strict';
 const $=id=>document.getElementById(id),webapp=window.Telegram?.WebApp,initData=webapp?.initData||'';
 const icons={home:'<path d="m3 10 9-7 9 7v10H5V10"/><path d="M9 20v-6h6v6"/>',search:'<circle cx="11" cy="11" r="6"/><path d="m16 16 5 5"/>',library:'<path d="M4 4h4v16H4zM11 4h4v16h-4zM17 5l3-1 3 15-3 1z"/>',queue:'<path d="M4 6h16M4 11h16M4 16h10M18 15v6m-3-3h6"/>',rooms:'<path d="M4 9v6m4-10v14m4-16v18m4-16v14m4-10v6"/>',settings:'<circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M4.9 4.9 7 7m10 10 2.1 2.1M19.1 4.9 17 7M7 17l-2.1 2.1"/><circle cx="12" cy="12" r="7"/>',plus:'<path d="M12 5v14M5 12h14"/>',play:'<path d="m9 5 11 7-11 7z"/>',pause:'<path d="M9 5v14m6-14v14"/>',prev:'<path d="M5 5v14m14-14L8 12l11 7z"/>',next:'<path d="M19 5v14M5 5l11 7-11 7z"/>',volume:'<path d="m3 9 5 0 5-5v16l-5-5H3zM17 8c2 2 2 6 0 8m3-11c4 4 4 10 0 14"/>',heart:'<path d="M12 20 4.5 12.5C-1 7 7 1 12 7c5-6 13 0 7.5 5.5Z"/>',more:'<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',close:'<path d="m6 6 12 12M18 6 6 18"/>',music:'<path d="M9 18V5l12-2v13"/><ellipse cx="6" cy="18" rx="3" ry="2"/><ellipse cx="18" cy="16" rx="3" ry="2"/>',arrow:'<path d="M4 12h16m-6-6 6 6-6 6"/>',back:'<path d="M20 12H4m6-6-6 6 6 6"/>',shuffle:'<path d="M4 6h2c5 0 7 12 12 12h2m-4-4 4 4-4 4M4 18h2c2 0 4-2 5-5m2-2c1-3 3-5 5-5h2m-4-4 4 4-4 4"/>',repeat:'<path d="M17 2l4 4-4 4M21 6H7a4 4 0 0 0-4 4m4 12-4-4 4-4M3 18h14a4 4 0 0 0 4-4"/>',clock:'<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 3"/>',upload:'<path d="M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4"/>',trash:'<path d="M4 7h16m-12 0V4h8v3M6 7l1 13h10l1-13m-8 3v7m4-7v7"/>',check:'<path d="m4 12 5 5L20 6"/>',share:'<path d="M12 15V3m-5 5 5-5 5 5M5 13v7h14v-7"/>',up:'<path d="m6 15 6-6 6 6"/>',down:'<path d="m6 9 6 6 6-6"/>',user:'<circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>',expand:'<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>'};
  icons.games='<path d="M8 8h8a5 5 0 0 1 5 5l1 4a2 2 0 0 1-3 2l-4-3H9l-4 3a2 2 0 0 1-3-2l1-4a5 5 0 0 1 5-5Z"/><path d="M8 10v5m-2-2.5h4m6 0h1m2 2h1"/>';
  icons.adult='<circle cx="12" cy="12" r="9"/><path d="M12 8v5m0 3h.01"/>';
  icons.lyrics='<path d="M4 6h16M4 11h12M4 16h14M4 21h9"/>';
  icons.pip='<rect x="3" y="5" width="18" height="14" rx="2"/><rect x="12" y="12" width="7" height="5" rx="1"/>';
  icons.fullscreen='<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>';
  icons.speed='<circle cx="12" cy="14" r="7"/><path d="m12 14 4-4M9 3h6"/>';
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
 let session='',dashboard={tracks:[],playlists:[],recent:[]},player={queue:[],current:null,position:0,volume:.85,repeat:'off',shuffle:false,speed:1,autoplay:false,theme:'dark',mode:'audio'};
 let page='home',libraryTab='tracks',selectedPlaylist=null,searchQuery='',saveTimer,saveChain=Promise.resolve(),toastTimer,modalCleanup;
 let gameData=null,gameChallenge=null,gameTimer=null,gameBusy=false,gameAnswers=[],gameTapsStart=0,searchSerial=0;
  let privateAccess=null,privateAccessSerial=0,bufferedMedia=null;
  let adultAccess={enabled:true,consent:false},adultAccessSerial=0,adultQuery='',apiMode='audio',apiQuality=0,apiSerial=0;
  const externalTracks=new Map();let externalQueue=[];
 let loadedTrack=null,fullDragging=false,dragging=false,lastHeard=null,sleepUntil=0,sleepTimer,uploadJob=null,uploadPoll=null;
 let roomToken=null,roomState=null,roomError=null,roomInfo={own:null,shareBase:null},roomPoll=null,roomBusy=false,roomEnabled=false,roomLoaded=null,roomLoading=false,roomBlob=null,roomReactionId=0,roomDrag=false,roomSample=0,roomChatSerial=-1,roomQueueSignature='',roomMemberSignature='';
 const personalAudio=$('audio'),personalVideo=$('personalVideo'),roomAudio=$('roomAudio'),view=$('view');let audio=personalAudio;
 function toast(text){const n=$('toast');n.textContent=text;n.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>n.hidden=true,3600)}
 function gate(title,text,denied=false){closeModal();clearBufferedMedia();$('gate').hidden=false;$('app').hidden=true;$('gateTitle').textContent=title;$('gateText').textContent=text;$('gate').classList.toggle('denied',denied);audio.pause();roomAudio.pause()}
 async function api(path,opts={}){
  const {body,raw,headers={},...rest}=opts;
  const res=await fetch(path,{method:body!==undefined||raw!==undefined?'POST':'GET',cache:'no-store',
   headers:{authorization:'TMA '+initData,...(session?{'x-vynox-session':session}:{}),...(body!==undefined?{'content-type':'application/json'}:{}),...headers},
   ...(body!==undefined?{body:JSON.stringify(body)}:raw!==undefined?{body:raw}:{}),...rest});
  if(!res.ok){const error=await res.json().catch(()=>({error:'Connection unavailable'}));
   if(path.startsWith('/api/player/')&&(res.status===401||res.status===409)){gate('Access denied — open in Telegram',error.error||'Your session expired.',true);session='';}
   const e=new Error(error.error||'Action failed');e.status=res.status;e.data=error;throw e;}
  return res;
 }
 async function json(path,body){return (await api(path,body===undefined?{}:{body})).json()}
  const own=id=>dashboard.tracks.find(t=>t.id===id)||externalTracks.get(id);
  const localTrack=id=>dashboard.tracks.some(t=>t.id===id);
  const activeQueue=()=>player.current&&externalTracks.has(player.current)?externalQueue.filter(id=>own(id)):player.queue.filter(id=>own(id));
  function apply(data){if(data.tracks)dashboard.tracks=data.tracks;if(data.playlists)dashboard.playlists=data.playlists;if(data.recent)dashboard.recent=data.recent;
   player.queue=player.queue.filter(id=>localTrack(id));if(player.current&&!own(player.current)){audio.pause();clearBufferedMedia();loadedTrack=null;player.current=null;player.position=0;player.mode='audio';}
   updateDock();renderRail();}
  function setTheme(){document.documentElement.dataset.theme=player.theme}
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
  play.setAttribute('aria-label','Play '+t.title);play.addEventListener('click',()=>chooseLocal(t,options.collection));
  artwork.addEventListener('click',()=>chooseLocal(t,options.collection));if(t.kind==='video')artwork.classList.add('video-art');
  const actions=el('div','track-actions');
  if(!options.compact){actions.append(ib('heart',t.favorite?'Remove favorite':'Favorite',()=>favorite(t),t.favorite?'icon-button liked':'icon-button'));
   if(options.queue){const i=player.queue.indexOf(t.id);if(i>0)actions.append(ib('up','Move up',()=>moveQueue(i,-1)));
    actions.append(ib('close','Remove from queue',()=>removeQueue(t.id)));
   }else actions.append(ib('more','Track actions',()=>trackMenu(t,options.playlist,options.history)));
  }
  row.append(artwork,play,actions);return row;
 }
 function list(items,options={}){
  if(!items.length)return empty(options.emptyTitle||'Nothing here yet',options.emptyText||'Add your own audio and make this space yours.',options.action);
  const wrap=el('div','listbox');for(const t of items)wrap.append(trackRow(t,options));return wrap;
 }
 function tiles(items){const grid=el('div','tiles');for(const t of items){const b=el('button','tile');b.append(art(t,true),el('b','',t.title),el('small','',(t.artist||(t.kind==='video'?'Private video':'Private audio'))+' · '+time(t.seconds)));b.onclick=()=>chooseLocal(t);grid.append(b);}return grid}
 function trackMenu(t,playlist,history){
  const body=el('div','stack');body.append(trackRow(t,{compact:true}),click('Play now',()=>{closeModal();chooseLocal(t)},'primary','play'),
   saveMediaLink(t.id,t.kind==='video'?'video':'audio'),
   click('Add to queue',()=>{enqueue([t.id]);closeModal();toast('Added to queue')},'secondary','queue'),
   click('Add to playlist',()=>playlistPicker(t),'secondary','plus'),
   click(t.favorite?'Remove from favorites':'Add to favorites',async()=>{await favorite(t);closeModal()},'secondary','heart'),
   ...(t.audio!==false?[click('Make a Listening Room',()=>{closeModal();show('rooms');createRoomDialog(t.id)},'secondary','rooms')]:[]));
  if(playlist)body.append(click('Remove from this playlist',async()=>{apply(await json('/api/player/playlist',{action:'remove',id:playlist,track:t.id}));closeModal();render()},'secondary','close'));
  if(history)body.append(click('Remove from history',async()=>{apply(await json('/api/player/history',{id:t.id}));closeModal();render()},'secondary','clock'));
  body.append(click('Delete from my library',()=>confirmDialog('Delete this media?','Removes this track, its queue entries, favorites and playlist references.',async()=>{apply(await json('/api/player/delete',{id:t.id}));closeModal();render();toast('Removed from your library') }),'secondary danger','trash'));modal('Track actions',body)
 }
 async function favorite(t){apply(await json('/api/player/favorite',{id:t.id,on:!t.favorite}));render();toast(t.favorite?'Removed from favorites':'Saved to favorites')}
 function enqueue(ids){for(const id of ids)if(own(id)&&!player.queue.includes(id)&&player.queue.length<100)player.queue.push(id);scheduleSave();renderRail();if(page==='queue')render()}
 function moveQueue(index,delta){const next=index+delta;if(next<0||next>=player.queue.length)return;[player.queue[index],player.queue[next]]=[player.queue[next],player.queue[index]];scheduleSave();render()}
 function removeQueue(id){const index=player.queue.indexOf(id);if(index<0)return;player.queue.splice(index,1);
  if(player.current===id){audio.pause();clearBufferedMedia();audio.removeAttribute('src');audio.load();loadedTrack=null;player.current=null;player.position=0;player.mode='audio';}scheduleSave();render();updateDock()}
 function selectTrack(id,collection,requestedMode,sourceChoice){const t=own(id);if(!t)return false;
   if(collection&&externalTracks.has(id))externalQueue=[...new Set(collection.filter(i=>own(i)))];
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
  if(loadedTrack!==id||audio!==target||audio.getAttribute('src')!==mediaUrl){if(audio!==target){audio.pause();audio.removeAttribute('src');audio.load();audio=target}loadedTrack=id;audio.src=mediaUrl;audio.volume=player.volume;audio.playbackRate=player.speed;
   const offset=player.position,source=audio;source.addEventListener('loadedmetadata',()=>{if(audio===source&&loadedTrack===id&&offset>0)source.currentTime=Math.min(offset,source.duration||offset)},{once:true});audio.load();}
  bufferedMedia=nextBuffer;if(previousBuffer&&previousBuffer!==nextBuffer)URL.revokeObjectURL(previousBuffer.url);
  return true;
 }
 function playTrack(id,collection,automatic=false,mode,sourceChoice){if($('modalBody').querySelector('.provider-embed'))closeModal();if(roomToken)leaveRoom(false);if(!selectTrack(id,collection,mode,sourceChoice))return;
  if((!automatic&&player.mode==='video')||$('fullProgress'))fullPlayer();audio.play().catch(()=>toast('Tap Play to enable playback.'));scheduleSave();updateDock();renderRail();if(page==='queue')render()}
 function togglePersonal(){if($('modalBody').querySelector('.provider-embed'))closeModal();if(!player.current){const first=player.queue.find(id=>own(id))||dashboard.tracks[0]?.id;if(first)playTrack(first);else uploadDialog();return;}
  if(!selectTrack(player.current))return;if(audio.paused){if(player.mode==='video'&&!$('fullProgress'))fullPlayer();audio.play().catch(()=>toast('Tap Play again to start playback.'));}else audio.pause();}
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
 function setVolume(v){player.volume=Math.max(0,Math.min(1,Number(v)));audio.volume=roomAudio.volume=player.volume;scheduleSave();$('volume').value=player.volume;const full=$('fullVolume');if(full)full.value=player.volume}
 function seekPersonal(v){if(loadedTrack&&Number.isFinite(audio.duration)){audio.currentTime=Math.min(Number(v),audio.duration);player.position=audio.currentTime;scheduleSave()}}
 function nowProgress(){
  const r=roomToken&&roomState,t=own(player.current),duration=r?r.duration:t?.seconds||0;
  const pos=r?Math.min(r.duration,r.position+(r.playing?(performance.now()-roomSample)/1000:0)):loadedTrack===player.current&&audio.readyState>=1&&Number.isFinite(audio.currentTime)?audio.currentTime:player.position;
  $('elapsed').textContent=time(pos);$('length').textContent=time(duration);$('progress').max=duration||1;
  if(!dragging)$('progress').value=pos||0;$('progress').disabled=!!r&&!r.host;
  const full=$('fullProgress');if(full){full.max=duration||1;if(!fullDragging)full.value=pos||0;$('fullElapsed').textContent=time(pos);$('fullLength').textContent=time(duration)}
  const roomSeek=$('roomSeek');if(roomSeek&&r&&!roomDrag){roomSeek.max=duration;roomSeek.value=pos;$('roomTime').textContent=time(pos)+' / '+time(duration)}
 }
 function setIcon(node,name){node.replaceChildren(icon(name))}
 function updateDock(){
  const r=roomToken&&roomState,t=own(player.current),title=r?r.title:t?.title||'No track selected';
  $('nowTitle').textContent=title;$('nowArtist').textContent=r?'Shared Listening Room':(t?(t.artist||'Private media')+' · '+(player.mode==='video'?'Video':'Audio'):'Your music, your space');
  const key=r?'room:'+r.track:t?.id||'empty';const currentArt=$('nowArtwork');
  if(currentArt.dataset.key!==key){currentArt.dataset.key=key;const src=art(r?null:t);currentArt.replaceChildren(...src.childNodes);currentArt.dataset.tone=src.dataset.tone}
  setIcon($('togglePlay'),r?(r.playing?'pause':'play'):audio.paused?'play':'pause');$('togglePlay').setAttribute('aria-label',r?r.host?(r.playing?'Pause room':'Play room'):'Open room':audio.paused?'Play':'Pause');
  $('prev').disabled=!!r&&!r.host;$('next').disabled=!!r&&!r.host;
  const full=$('fullPlay');if(full)setIcon(full,audio.paused?'play':'pause');
  nowProgress();
 }
 function renderRail(){const container=$('railQueue');container.replaceChildren(list(player.queue.map(own).filter(Boolean).slice(0,6),{compact:true,emptyTitle:'Your queue is quiet',emptyText:'Tap a track to start.'}))}
 function modal(title,body,cleanup){if(modalCleanup)modalCleanup();modalCleanup=cleanup;$('modalTitle').textContent=title;$('modalBody').replaceChildren(body);$('modal').hidden=false}
 function closeModal(){fullDragging=false;if(modalCleanup)modalCleanup();modalCleanup=null;$('modal').hidden=true;$('modalBody').replaceChildren()}
 function confirmDialog(title,description,fn){modal(title,add(el('div','stack'),el('p','subheading',description),click('Confirm',fn,'primary'),click('Cancel',closeModal)))}
  function fullPlayer(){if(roomToken){show('rooms');return}const t=own(player.current);if(!t){show('library');return}
   if(loadedTrack!==t.id)selectTrack(t.id);const p=el('div','full-player');let cleanup;
   if(player.mode==='video'){const host=el('div','video-host');p.append(host);cleanup=()=>{$('mediaParking').append(personalVideo);personalVideo.controls=false};}
   else p.append(art(t,true));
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
   extras.append(choose([['.75','0.75×'],['1','1×'],['1.25','1.25×'],['1.5','1.5×'],['2','2×']],String(player.speed),v=>{player.speed=Number(v);audio.playbackRate=player.speed;scheduleSave()}));
   if(t.thumb||t.resultId)extras.append(click('Lyrics',()=>openLyrics(t),'secondary','lyrics'));
   if(player.mode==='video')extras.append(ib('fullscreen','Fullscreen',()=>fullscreenVideo(),'icon-button','fullscreen'));
   if(player.mode==='video'&&t.resultId)extras.append(ib('pip','Picture in picture',()=>pictureInPicture(),'icon-button','pip'));
   p.append(extras);
   if(localTrack(t.id))p.append(click(t.favorite?'Remove favorite':'Favorite',()=>favorite(t),'secondary','heart'));
   if(t.kind==='video'&&t.audio!==false&&!t.resultId)p.append(add(el('div','mode-switch button-row'),click('Audio',()=>switchLocalMode('audio'),'chip'+(player.mode==='audio'?' active':''),'music'),click('Video',()=>switchLocalMode('video'),'chip'+(player.mode==='video'?' active':''),'play')));
   if(t.resultId&&player.mode==='video'&&t.section==='youtube'){
    const qualities=el('div','chips');qualities.append(el('span','subheading','Quality'));
    for(const height of [0,360,480,720])qualities.append(click(height?height+'p':'Auto',()=>switchApiQuality(height),'chip'+(apiQuality===height?' active':'')));
    p.append(qualities);
   }
   modal(player.mode==='video'?'Now watching':'Now playing',p,cleanup);if(player.mode==='video'){p.querySelector('.video-host').append(personalVideo);personalVideo.controls=true;}nowProgress()
  }
  async function fullscreenVideo(){try{if(personalVideo.requestFullscreen)await personalVideo.requestFullscreen();else if(personalVideo.webkitEnterFullscreen)personalVideo.webkitEnterFullscreen();else toast('Use the video controls for fullscreen.')}catch{toast('Use the video controls for fullscreen.')}}
  async function pictureInPicture(){try{if(document.pictureInPictureElement)await document.exitPictureInPicture();else if(personalVideo.requestPictureInPicture)await personalVideo.requestPictureInPicture();else toast('Picture in picture is unavailable here.')}catch{toast('Picture in picture is unavailable here.')}}
  function openLyrics(t){
   const body=el('div','stack'),status=el('p','notice','Looking up timed lyrics…');body.append(status);modal('Lyrics · '+t.title,body);
   const params=new URLSearchParams({title:t.title});if(t.artist)params.set('artist',t.artist);if(t.seconds)params.set('duration',String(t.seconds));
   void json('/api/player/api-lyrics?'+params).then(data=>{
    if(!body.isConnected)return;body.replaceChildren();
    const lines=Array.isArray(data.lines)?data.lines.filter(x=>x&&typeof x.text==='string'||typeof x==='string'):[];
    if(!lines.length){body.append(el('p','subheading','No timed lyrics found for this track.'));return}
    const rows=el('div','lyrics-list'),nodes=[];
    for(const line of lines){const text=typeof line==='string'?line:line.text,row=el('p','lyric-line',text);row.dataset.at=String(typeof line==='string'?0:line.time||line.at||0);nodes.push(row);rows.append(row)}
    const sync=()=>{const current=audio.currentTime||0;let active=0;for(let i=0;i<nodes.length;i++)if(Number(nodes[i].dataset.at)<=current)active=i;nodes.forEach((n,i)=>n.classList.toggle('active',i===active));};
    body.append(rows);sync();const timer=setInterval(()=>{if(!body.isConnected){clearInterval(timer);return}sync()},400);
   }).catch(e=>{if(body.isConnected)body.replaceChildren(el('p','notice',e.message))});
  }
  async function switchApiQuality(height){
   const t=own(player.current);if(!t?.resultId)return;apiQuality=height;
   const at=audio.currentTime||0,wasPlaying=!audio.paused;
   try{const link=await json('/api/player/api-link',{id:t.resultId,mode:'video',height:height||undefined});
    t.streams.video=link.stream;if(link.seconds)t.seconds=link.seconds;
    loadedTrack=null;selectTrack(t.id,undefined,'video');audio.currentTime=Math.min(at,audio.duration||at);if(wasPlaying)audio.play().catch(()=>{});closeModal();fullPlayer();toast(height?link.quality||height+'p':'Automatic quality');}
   catch(e){toast(e.message)}
  }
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
   const wasPlaying=!audio.paused;if(!selectTrack(t.id,undefined,mode))return;fullPlayer();if(wasPlaying)audio.play().catch(()=>toast('Tap Play to continue.'));scheduleSave();updateDock();
  }
  async function playApiResult(r,mode,results){
   const selected=r.section==='adult'?'video':mode;
   const id='ext:'+r.id;
   let t=externalTracks.get(id);
   if(!t){t={id,title:r.title,artist:r.channel||r.site,kind:selected==='video'||r.section==='adult'?'video':'audio',
     audio:true,seconds:r.seconds,thumb:r.thumbnail,section:r.section,resultId:r.id,url:r.url,modes:r.modes,streams:{},streamsReady:false};
    externalTracks.set(id,t);}
   const link=await json('/api/player/api-link',{id:r.id,mode:selected,...(selected==='video'&&apiQuality?{height:apiQuality}:{})});
   t.streams[selected]=link.stream;t.streamsReady=true;if(selected==='video')t.kind='video';t.audio=true;if(link.seconds)t.seconds=link.seconds;
   const collection=(results||[r]).map(x=>'ext:'+x.id);
   playTrack(id,collection,false,selected);
   if(r.section==='adult'||selected==='video')toast('Playing video with audio from '+t.artist);
  }
  function enqueueApiResult(r){const id='ext:'+r.id;if(!externalTracks.has(id))externalTracks.set(id,{id,title:r.title,artist:r.channel||r.site,
   kind:r.section==='adult'||player.mode==='video'?'video':'audio',audio:true,seconds:r.seconds,thumb:r.thumbnail,section:r.section,resultId:r.id,url:r.url,modes:r.modes,streams:{},streamsReady:false});
   if(!externalQueue.includes(id))externalQueue.push(id);toast('Added to playback queue');renderRail();if(page==='queue')render();}
  function apiResultRow(r,results,adult=false){
   const row=el('div','discovery-result api-result');
   if(r.thumbnail){const thumb=el('div','discovery-thumb');const img=document.createElement('img');img.alt='';img.src=r.thumbnail;img.loading='lazy';thumb.append(img);row.append(thumb);}
   else row.append(add(el('span','discovery-thumb'),icon(adult?'adult':'play')));
   const meta=add(el('div','track-meta'),el('strong','',r.title),el('small','',(r.channel||r.site)+(r.seconds?' · '+time(r.seconds):'')+' · '+(r.section==='adult'?'18+ video':'API')));
   const actions=el('div','api-result-actions');
   if(adult)actions.append(click('Watch',()=>playApiResult(r,'video',results),'chip','play'),ib('queue','Add to queue',()=>enqueueApiResult(r),'icon-button','queue'));
   else{
    actions.append(click('Audio',()=>playApiResult(r,'audio',results),'chip','music'),
     click('Video',()=>playApiResult(r,'video',results),'chip','play'),
     ib('queue','Add to queue',()=>enqueueApiResult(r),'icon-button','queue'));
    if(r.url)actions.append(ib('arrow','Open on YouTube',()=>openProvider(r.url),'icon-button','arrow'));
   }
   row.append(meta,actions);return row;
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
 function uploadDialog(){
  const file=input('Choose media','file');file.accept='audio/*,video/*,.mp3,.m4a,.wav,.flac,.ogg,.opus,.aac,.webm,.mp4,.mov,.mkv';const title=input('Optional title'),artist=input('Optional artist');title.maxLength=120;artist.maxLength=80;
  const rights=document.createElement('input');rights.type='checkbox';const preview=document.createElement('video');preview.controls=true;preview.playsInline=true;preview.className='upload-preview';preview.hidden=true;let temporary;
  file.onchange=()=>{if(temporary)URL.revokeObjectURL(temporary);const f=file.files?.[0];if(!f)return;temporary=URL.createObjectURL(f);preview.src=temporary;preview.hidden=false;title.value=f.name.replace(/\.[^.]+$/,'').slice(0,120);};
  const status=el('p','notice','Audio and video (MP3, M4A, WAV, FLAC, MP4, WebM and compatible formats) • max 32 MiB / 5 minutes. Local preview does not upload media.');
  const submit=click('Upload to my library',async()=>{
   if(uploadJob){toast('An upload is already processing.');return}
   const f=file.files?.[0];if(!f||!rights.checked){status.textContent='Choose a file and confirm your right to process it.';return;}
   if(f.size>32*1024*1024){status.textContent='File is larger than 32 MiB.';return;}
   submit.disabled=true;status.textContent='Uploading private media…';
   try{
    const res=await api('/api/player/upload',{raw:f,headers:{'content-type':f.type||'application/octet-stream','x-vynox-rights':'own',
      'x-vynox-title':encodeURIComponent(title.value),'x-vynox-artist':encodeURIComponent(artist.value)}});
    uploadJob=await res.json();status.textContent=uploadJob.message;pollUpload(status);
   }catch(e){status.textContent=e.message;submit.disabled=false}
  },'primary full','upload');
  const body=add(el('div','stack'),formField('Media from this device',file),preview,formField('Title',title),formField('Artist',artist),
   add(el('label','check'),rights,el('span','','I own this media or have permission to upload, process and store it in my private library.')),
   status,submit);
  if(uploadJob){status.textContent=uploadJob.message;submit.disabled=true;pollUpload(status)}
  modal('Import media',body,()=>{preview.pause();if(temporary)URL.revokeObjectURL(temporary)})
 }
 function pollUpload(status){clearTimeout(uploadPoll);
  const poll=async()=>{if(!uploadJob)return;try{
   const job=await json('/api/player/job?id='+encodeURIComponent(uploadJob.id));uploadJob=job;if(status?.isConnected)status.textContent=job.message;
   if(job.status==='ready'){apply(await json('/api/player/library'));uploadJob=null;render();toast(job.message);if(status?.isConnected)closeModal();}
   else if(job.status==='failed'){toast(job.message);uploadJob=null;if(status?.isConnected){status.textContent=job.message;const b=$('modalBody').querySelector('button.primary');if(b)b.disabled=false}}
   else uploadPoll=setTimeout(poll,1300);
  }catch(e){toast(e.message);uploadJob=null;}};
  uploadPoll=setTimeout(poll,400)
 }
 function playlistDialog(item){const name=input('Playlist name');name.maxLength=50;if(item)name.value=item.name;
  const body=add(el('div','stack'),formField('Name',name),click(item?'Save name':'Create playlist',async()=>{if(!name.value.trim())return toast('Enter a playlist name.');
   apply(await json('/api/player/playlist',{action:item?'rename':'create',id:item?.id,name:name.value.trim()}));closeModal();show('library');libraryTab='playlists';render();toast('Playlist saved')},'primary full','check'));
  modal(item?'Rename playlist':'New playlist',body)}
 function playlistPicker(t){const body=el('div','stack');if(!dashboard.playlists.length){body.append(empty('No playlists','Create a playlist first.',click('Create playlist',()=>playlistDialog(),'primary','plus')));}
  for(const p of dashboard.playlists)body.append(click(p.name,async()=>{apply(await json('/api/player/playlist',{action:'add',id:p.id,track:t.id}));closeModal();render();toast('Added to '+p.name)},'secondary full','library'));modal('Add to playlist',body)}
  function show(pageName){if($('modalBody').querySelector('.provider-embed')||$('modalBody').querySelector('.private-area'))closeModal();if(pageName==='games'&&page!=='games'&&!gameChallenge)gameData=null;page=pageName;selectedPlaylist=null;for(const button of document.querySelectorAll('[data-page]'))button.classList.toggle('active',button.dataset.page===page);
   $('headerTitle').textContent=({home:'Discover',search:'Search',adult:'18+ videos',library:'Your library',queue:'Queue',rooms:'Listening Rooms',games:'Arcade',settings:'Settings'})[page]||'Music Studio';render();window.scrollTo(0,0);if(page==='settings'){void refreshPrivateAccess();void refreshAdultAccess()}if(page==='adult')void refreshAdultAccess()}
 function heading(title,description){return add(el('div'),el('h1','view-title',title),el('p','subheading',description))}
 function renderHome(){
  const hero=el('section','hero'),intro=add(el('div'),el('div','eyebrow','YOUR AUDIO • YOUR WORLD'),el('h1','',dashboard.tracks.length?'Make it sound good.':'Your sound starts here.'),
   el('p','',dashboard.tracks.length?'Pick up where you left off, queue tracks or start a private listening room.':'Search music and video, import your media, listen together and challenge friends.'),
   add(el('div','hero-actions'),click(dashboard.tracks.length?'Play library':'Import media',()=>dashboard.tracks.length?playTrack(dashboard.tracks[0].id,dashboard.tracks.map(t=>t.id)):uploadDialog(),'primary',dashboard.tracks.length?'play':'upload'),
    click('Search',()=>show('search'),'secondary','search'),click('Arcade',()=>show('games'),'secondary','games')));
  hero.append(el('div','hero-spark'),intro,add(el('div','hero-visual'),el('div','orb','V')));
  const stats=el('div','stats');for(const [label,value,desc]of [['LIBRARY',dashboard.tracks.length,'Tracks'],['FAVORITES',dashboard.tracks.filter(t=>t.favorite).length,'Saved tracks'],['PLAYLISTS',dashboard.playlists.length,'Collections']])
   stats.append(add(el('div','stat'),el('span','',label),el('b','',value),el('small','',desc)));
  view.append(hero,stats,line('Recently played',click('View library',()=>{show('library');libraryTab='recent';render()},'')));
  const recent=dashboard.recent.map(own).filter(Boolean).slice(0,4);
  view.append(recent.length?tiles(recent):empty('A fresh start','Play an imported track to build your listening history.',click('Open library',()=>show('library'),'secondary','library'),'clock'));
  view.append(line('Your favorites',click('See all',()=>{show('library');libraryTab='favorites';render()},'')),list(dashboard.tracks.filter(t=>t.favorite).slice(0,4),{emptyTitle:'Save what you love',emptyText:'Tap the heart on any audio in your library.'}));
  if(dashboard.tracks.length){view.append(line('From your collection',click('Browse',()=>show('library'),'')),tiles(dashboard.tracks.filter(t=>!dashboard.recent.includes(t.id)).slice(0,4).length?dashboard.tracks.filter(t=>!dashboard.recent.includes(t.id)).slice(0,4):dashboard.tracks.slice(0,4)))}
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
   const modes=el('div','chips');for(const [key,label] of [['audio','Audio'],['video','Video']])modes.append(click(label,()=>{apiMode=key;update()},'chip'+(apiMode===key?' active':''),key==='audio'?'music':'play'));
   const local=el('div'),external=el('div','stack');let queryTimer;
   const update=()=>{const serial=++searchSerial;searchQuery=search.value;const q=searchQuery.trim();const found=dashboard.tracks.filter(t=>(t.title+' '+t.artist).toLowerCase().includes(q.toLowerCase()));
    local.replaceChildren(line(q?'Your media · '+found.length:'All media'),list(found,{emptyTitle:q?'No matching local media':'Your library is empty',emptyText:q?'Search the API below or try another title.':'Upload authorized audio or video.',action:!q?click('Import media',uploadDialog,'primary','upload'):null}));
    clearTimeout(queryTimer);external.replaceChildren();if(!q)return;
    const fallback='https://www.youtube.com/results?search_query='+encodeURIComponent(q);
    external.append(line('YouTube · '+(apiMode==='audio'?'audio':'video')),add(el('div','card'),el('p','subheading','Searching Venom Media API…'),click('Search on YouTube',()=>openProvider(fallback),'secondary','arrow')));
    queryTimer=setTimeout(async()=>{if(page!=='search'||serial!==searchSerial||!external.isConnected)return;try{const data=await json('/api/player/api-search?section=youtube&q='+encodeURIComponent(q));if(page!=='search'||serial!==searchSerial)return;
     const results=Array.isArray(data.results)?data.results:[];
     external.replaceChildren(line('YouTube · '+results.length),el('p','subheading',data.status==='ok'?'Venom Media API • Play audio or video with in-app controls.':'Live API search is unavailable right now. You can still open YouTube.'));
     for(const r of results)external.append(apiResultRow(r,results));
     external.append(click('Search on YouTube instead',()=>openProvider(fallback),'secondary','arrow'));
    }catch(e){if(page==='search'&&serial===searchSerial)external.replaceChildren(line('YouTube'),el('p','notice',e.message),click('Search on YouTube',()=>openProvider(fallback),'secondary','arrow'))}},450);
   };
   search.oninput=update;view.append(add(el('div','search-box'),icon('search'),search),modes,local,external);update()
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
    results.append(add(el('div','card'),el('p','subheading','Searching 18+ video sources…')));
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
  const items=libraryTab==='favorites'?dashboard.tracks.filter(t=>t.favorite):libraryTab==='recent'?dashboard.recent.map(own).filter(Boolean):libraryTab==='audio'?dashboard.tracks.filter(t=>t.kind!=='video'):libraryTab==='video'?dashboard.tracks.filter(t=>t.kind==='video'):dashboard.tracks;
  const action=libraryTab==='recent'?click('Clear history',()=>confirmDialog('Clear listening history?','This does not affect your queue or audio files.',async()=>{apply(await json('/api/player/history',{}));closeModal();render()}),''):click('Upload media',uploadDialog,'','upload');
  view.append(line(items.length+' '+(libraryTab==='tracks'?'tracks':libraryTab),action),list(items,{collection:items.map(t=>t.id),history:libraryTab==='recent',emptyTitle:'Nothing here yet',emptyText:libraryTab==='tracks'?'Upload media you own or have permission to use.':'Play or favorite some tracks to fill this view.',action:libraryTab==='tracks'?click('Upload media',uploadDialog,'primary','upload'):null}));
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
 function sleep(minutes){clearTimeout(sleepTimer);sleepUntil=0;if(minutes){sleepUntil=Date.now()+minutes*60000;sleepTimer=setTimeout(()=>{audio.pause();roomAudio.pause();roomEnabled=false;sleepUntil=0;updateDock();if(page==='settings')render();toast('Sleep timer finished')},minutes*60000);toast('Sleep timer set for '+minutes+' min')}else toast('Sleep timer cancelled');render()}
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
   status,add(el('label','check'),agreement,el('span','','I confirm I am 18 or older and will upload only videos I own or have legal permission to upload, store and view. This is my own age declaration, not identity or age verification.')));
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
  let alive=true,sid='',timer=null,playing=null,privateVideo=null,uploadBusy=false,confirmId=null,tracks=[],privateBuffer=null,privateDownload=null;
  let oldMediaMetadata=null;
  const handlers=()=>{if('mediaSession' in navigator){try{
    navigator.mediaSession.setActionHandler('play',togglePersonal);navigator.mediaSession.setActionHandler('pause',()=>audio.pause());navigator.mediaSession.setActionHandler('nexttrack',()=>nextPersonal());navigator.mediaSession.setActionHandler('previoustrack',previousPersonal);navigator.mediaSession.metadata=oldMediaMetadata;
   }catch{}}};
  const stopVideo=()=>{privateDownload?.abort();privateDownload=null;if(!privateVideo)return;privateVideo.pause();try{if(document.fullscreenElement===privateVideo)void document.exitFullscreen()?.catch(()=>{});else if(privateVideo.webkitDisplayingFullscreen)privateVideo.webkitExitFullscreen?.();}catch{};privateVideo.removeAttribute('src');privateVideo.load();if(privateBuffer){URL.revokeObjectURL(privateBuffer);privateBuffer=null}playing=null;};
  const onHidden=()=>{if(document.hidden&&privateVideo)privateVideo.pause();};
  const cleanup=()=>{alive=false;sid='';clearTimeout(timer);timer=null;stopVideo();tracks=[];document.removeEventListener('visibilitychange',onHidden);handlers()};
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
   notice.textContent='Only videos you upload here are shown. No external source or public sharing.';
   const title=el('h2','private-video-title','Select a video'),playerHost=el('div','private-video-host');playerHost.hidden=true;
   privateVideo=document.createElement('video');privateVideo.controls=true;privateVideo.playsInline=true;privateVideo.preload='metadata';privateVideo.disablePictureInPicture=true;privateVideo.setAttribute('aria-label','Private video playback');playerHost.append(privateVideo);
   privateVideo.addEventListener('error',()=>{if(alive&&playing)notice.textContent='Could not load this private video. Reopen and try again.'});
   const loop=click('Loop: off',()=>{privateVideo.loop=!privateVideo.loop;loop.textContent='Loop: '+(privateVideo.loop?'on':'off');loop.setAttribute('aria-pressed',String(privateVideo.loop));},'chip');loop.setAttribute('aria-pressed','false');
   const closeVideo=click('Stop video',()=>{stopVideo();playerHost.hidden=true;playbackActions.hidden=true;title.textContent='Select a video';},'secondary','close');
   const fullScreen=click('Fullscreen',async()=>{try{if(privateVideo.requestFullscreen)await privateVideo.requestFullscreen();else if(privateVideo.webkitEnterFullscreen)privateVideo.webkitEnterFullscreen();else toast('Use the fullscreen button in the video controls.')}catch{toast('Use the fullscreen button in the video controls.')}},'secondary','expand');
   const playbackActions=add(el('div','button-row private-video-actions'),loop,fullScreen,closeVideo);playbackActions.hidden=true;
   const file=input('Choose video','file');file.accept='video/*,.mp4,.webm,.mov,.mkv';
   const fileTitle=input('Optional title');fileTitle.maxLength=120;
   file.onchange=()=>{const f=file.files?.[0];if(f)fileTitle.value=f.name.replace(/\.[^.]+$/,'').slice(0,120)};
   const rights=document.createElement('input');rights.type='checkbox';
   const uploadStatus=el('p','notice','Videos up to 32 MiB and 5 minutes. Video processing happens locally on the bot server.');
   const listArea=el('div','stack private-track-list');
   const refresh=async()=>{const latest=await dataFor('library');if(!alive)return;tracks=(Array.isArray(latest.tracks)?latest.tracks:[]).filter(t=>t.kind==='video');renderPrivateList();};
   const resetPlayer=()=>{stopVideo();playerHost.hidden=true;playbackActions.hidden=true;title.textContent='Select a video';};
   function renderPrivateList(){
    if(!alive)return;listArea.replaceChildren();
    listArea.append(line('Stored videos · '+tracks.length,click('Refresh',async()=>{try{await refresh()}catch(e){showError(e)}},'secondary')));
    if(!tracks.length){listArea.append(empty('No videos yet','Upload a video from your device to begin.',null,'play'));return}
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
   const submit=click('Upload private video',async()=>{
    const f=file.files?.[0];if(!f||!rights.checked){uploadStatus.textContent='Choose a video and confirm your right to store it.';return}
    if(f.size>32*1024*1024){uploadStatus.textContent='Video is larger than 32 MiB.';return}
    if(f.type&&!f.type.startsWith('video/')&&f.type!=='application/octet-stream'){uploadStatus.textContent='Choose a video file.';return}
    if(uploadBusy||!sid)return;uploadBusy=true;submit.disabled=true;uploadStatus.textContent='Uploading to separate private storage…';
    try{
     const response=await request('upload',{raw:f,headers:{'content-type':f.type||'application/octet-stream','x-vynox-rights':'own','x-vynox-title':encodeURIComponent(fileTitle.value)}});
     let job=await response.json();
     async function poll(){
      if(!alive)return;
      uploadStatus.textContent=job.message||'Processing video…';
      if(job.status==='ready'||job.status==='failed'){uploadBusy=false;submit.disabled=false;if(job.status==='ready'){file.value='';fileTitle.value='';rights.checked=false;await refresh();}return;}
      timer=setTimeout(async()=>{try{job=await dataFor('job?id='+encodeURIComponent(job.id));await poll()}catch(e){if(alive){uploadBusy=false;submit.disabled=false;uploadStatus.textContent=e.message;showError(e)}}},1200)
     }
     await poll();
    }catch(e){if(alive){uploadBusy=false;submit.disabled=false;uploadStatus.textContent=e.message;showError(e)}}
   },'primary full','upload');
   panel.append(title,playerHost,playbackActions,add(el('section','card stack private-upload'),el('h2','','Upload from this device'),formField('Video file',file),formField('Title',fileTitle),
    add(el('label','check'),rights,el('span','','I own this video or have permission to upload, process and store it privately.')),uploadStatus,submit),listArea,click('Close private library',closeModal,'secondary full','close'));
   renderPrivateList();
  }catch(e){showError(e)}
 }
 function renderSettings(){
  view.append(heading('Settings','Tune the player to your device.'),line('Playback'),add(el('div','card'),
   setting('Volume','Local output',(()=>{const i=document.createElement('input');i.type='range';i.min=0;i.max=1;i.step=.01;i.value=player.volume;i.setAttribute('aria-label','Playback volume');i.oninput=()=>setVolume(i.value);return i})()),
    setting('Speed','Personal playback only',choose([['.75','0.75×'],['1','1×'],['1.25','1.25×'],['1.5','1.5×'],['2','2×']],String(player.speed),v=>{player.speed=Number(v);personalAudio.playbackRate=personalVideo.playbackRate=audio.playbackRate=player.speed;scheduleSave()})),
   setting('Autoplay','Continue from your library after queue',click(player.autoplay?'On':'Off',()=>{player.autoplay=!player.autoplay;scheduleSave();render()},'chip'+(player.autoplay?' active':''))),
   setting('Sleep timer',sleepUntil?'Ends in '+Math.ceil((sleepUntil-Date.now())/60000)+' min':'Pause this device only',choose([['0','Off'],['5','5 min'],['15','15 min'],['30','30 min'],['60','60 min'],['120','120 min']],0,v=>sleep(Number(v)))),
   ...(sleepUntil?[click('Cancel sleep timer',()=>sleep(0),'secondary','clock')]:[])),line('Appearance'),add(el('div','card'),
   setting('Theme','Applies across your session',choose([['dark','Midnight'],['light','Daylight']],player.theme,v=>{player.theme=v;setTheme();scheduleSave();render()})),
   setting('Fullscreen','Where Telegram supports it',click('Expand',()=>{try{if(webapp?.requestFullscreen)webapp.requestFullscreen();else if(document.documentElement.requestFullscreen)void document.documentElement.requestFullscreen();else toast('Fullscreen unavailable')}catch{toast('Fullscreen unavailable')}},'secondary','expand'))),
   line('Account & privacy'),add(el('div','card'),el('strong','','Telegram-verified session'),el('p','subheading','Your private library and player state are stored on this bot’s server. New sessions replace prior player sessions. Shared rooms require group membership or host approval. Uploaded audio is not sent to external music providers.'),click('Import media',uploadDialog,'secondary','upload'),click('Provider status',providerStatus,'secondary','search')));
   if(privateAccess)view.append(line('Private viewing'),add(el('section','card stack private-settings'),el('strong','','Private video library'),el('p','subheading','Personal opt-in uploads and playback; never mixed with ordinary media.'),
    click(privateAccess.enabled?'Open private library':'Enable private library',privateAccessDialog,'primary full','play'),
    ...(privateAccess.enabled?[click('Disable private access',revokePrivateAccess,'secondary danger')]:[])));
   if(adultAccess.enabled)view.append(line('18+ section'),add(el('section','card stack adult-settings'),el('strong','','Adult video streaming'),el('p','subheading','Explicit 18+ search and video-with-audio playback from Venom Media API, gated by your explicit confirmation.'),
    click(adultAccess.consent?'Disable 18+ access':'Open 18+ section',()=>adultAccess.consent?changeAdultAccess(false):show('adult'),adultAccess.consent?'secondary danger':'primary full','adult')));
 }
 async function fetchRoomInfo(){roomInfo=await json('/api/room/list');if(page==='rooms'&&!roomToken)render();}
 function createRoomDialog(trackId){if(!dashboard.tracks.some(t=>t.audio!==false)){toast('Upload media first');uploadDialog();return}
  const select=document.createElement('select');for(const t of dashboard.tracks.filter(t=>t.audio!==false)){const op=document.createElement('option');op.value=t.id;op.textContent=t.title;select.append(op)}if(trackId)select.value=trackId;
  const rights=document.createElement('input');rights.type='checkbox';
  modal('Create private room',add(el('div','stack'),el('p','subheading','Invite people with a link. You approve each request before anyone can listen.'),formField('Starting track',select),
   add(el('label','check'),rights,el('span','','I have permission to share this audio with invited listeners.')),
   click('Create room',async()=>{if(!rights.checked)return toast('Confirm your sharing rights.');const r=await json('/api/room/create',{id:select.value,rights:true});closeModal();await openRoom(r.token)},'primary full','rooms')));
 }
 const roomPath=(path,extra='')=>path+'?room='+encodeURIComponent(roomToken||'')+extra;
 async function openRoom(token){if(!/^[a-f0-9]{32}$/.test(token))return toast('Invalid room code.');if(roomToken&&roomToken!==token)leaveRoom(false);
  roomToken=token;roomState=null;roomError=null;roomEnabled=false;roomLoaded=null;roomReactionId=0;roomChatSerial=-1;roomQueueSignature='';roomMemberSignature='';
  audio.pause();show('rooms');clearInterval(roomPoll);await pollRoom();roomPoll=setInterval(pollRoom,1300);}
 async function pollRoom(){if(!roomToken||roomBusy||!session)return;const token=roomToken;roomBusy=true;
  try{const state=await json(roomPath('/api/state'));if(token!==roomToken)return;const newPage=!roomState;roomError=null;roomState=state;roomSample=performance.now();if(newPage&&page==='rooms')render();updateRoom();syncRoomAudio();}
  catch(e){if(token!==roomToken)return;const first=!roomError||roomError.message!==e.message||!!roomState;roomState=null;roomError={message:e.message,...e.data};roomAudio.pause();if(first&&page==='rooms')render();if(e.status===404||e.status===401){clearInterval(roomPoll);if(e.status===401)gate('Access denied — open in Telegram','Your Telegram session expired.',true)}}
  finally{roomBusy=false;updateDock();}
 }
 function leaveRoom(navigate=true){const old=roomToken;roomToken=null;roomState=null;roomError=null;roomEnabled=false;roomLoading=false;clearInterval(roomPoll);roomAudio.pause();roomAudio.removeAttribute('src');roomAudio.load();if(roomBlob)URL.revokeObjectURL(roomBlob);roomBlob=null;roomLoaded=null;
  if(old)void json('/api/room/leave?room='+old,{}).catch(()=>{});updateDock();if(navigate){show('rooms');void fetchRoomInfo().catch(e=>toast(e.message))}}
 async function roomAction(path,data){try{const token=roomToken,r=await json(roomPath(path),data);if(token!==roomToken)return;if(r.closed){leaveRoom();toast('Room closed');return;}if(r.pending){if(roomError)roomError.pending=true;render();return;}if(r.token){roomState=r;roomSample=performance.now();updateRoom();syncRoomAudio();updateDock();}}
  catch(e){toast(e.message)}}
 async function enableRoom(){
  if(!roomState)return;roomEnabled=true;await syncRoomAudio(true);updateRoom();
 }
 async function syncRoomAudio(gesture=false){
  const r=roomState;if(!r||!roomToken||!roomEnabled)return;
  const token=roomToken,version=r.track;
  if(roomLoaded!==version){
   if(roomLoading)return;roomLoading=true;roomAudio.pause();updateRoom();
   try{const response=await api(roomPath('/api/media','&track='+encodeURIComponent(version)));const blob=await response.blob();
    if(token!==roomToken||roomState?.track!==version)return;
    if(roomBlob)URL.revokeObjectURL(roomBlob);roomBlob=URL.createObjectURL(blob);roomAudio.src=roomBlob;roomLoaded=version;roomAudio.volume=player.volume;
    await new Promise(resolve=>{if(roomAudio.readyState>=1)resolve();else{roomAudio.addEventListener('loadedmetadata',resolve,{once:true});setTimeout(resolve,4000)}});
   }catch(e){if(token===roomToken)toast(e.message);return}finally{roomLoading=false;updateRoom()}
  }
  if(token!==roomToken||!roomState||roomLoaded!==roomState.track)return;
  const s=roomState,position=Math.min(s.duration,s.position+(s.playing?(performance.now()-roomSample)/1000:0));
  if(Number.isFinite(roomAudio.duration)&&Math.abs(roomAudio.currentTime-position)>.65)roomAudio.currentTime=position;
  if(s.playing||gesture){try{roomAudio.muted=!s.playing;await roomAudio.play();if(!s.playing)roomAudio.pause();roomAudio.muted=false}catch{roomAudio.muted=false;roomEnabled=false;updateRoom();toast('Tap Enable audio again')}}
  else roomAudio.pause();
 }
 function shareRoom(){const link=roomInfo.shareBase?roomInfo.shareBase+'?startapp='+roomToken:null;if(!link){toast('Copy the room code instead');return}
  const share='https://t.me/share/url?url='+encodeURIComponent(link)+'&text='+encodeURIComponent('Join my Vynox Listening Room');
  try{if(webapp?.openTelegramLink)webapp.openTelegramLink(share);else void navigator.clipboard.writeText(link).then(()=>toast('Invite copied'));}catch{void navigator.clipboard.writeText(link).then(()=>toast('Invite copied'))}}
 function queueRoomDialog(){const wrap=el('div','stack'),checks=[];for(const t of dashboard.tracks.filter(t=>t.audio!==false)){const c=document.createElement('input');c.type='checkbox';c.value=t.id;checks.push(c);wrap.append(add(el('label','check'),c,el('span','',t.title)))}
  const rights=document.createElement('input');rights.type='checkbox';wrap.append(add(el('label','check'),rights,el('span','','I have permission to share the selected audio in this room.')),
   click('Queue selected',async()=>{const ids=checks.filter(c=>c.checked).map(c=>c.value);if(!rights.checked||!ids.length)return toast('Select audio and confirm sharing rights.');if(ids.length>12)return toast('Maximum 12 upcoming tracks.');await roomAction('/api/room/queue',{ids,rights:true});closeModal()},'primary full','queue'));modal('Queue your audio in room',wrap)
 }
 function renderRooms(){
  if(!roomToken){view.append(heading('Listen together','A private synchronized experience, with room chat and reactions.'),add(el('div','card stack'),el('strong','','Host a Listening Room'),el('p','subheading','Choose authorized audio from your library. Approve invited guests and control playback in sync.'),
   click(roomInfo.own?'Reopen my room':'Create room',()=>roomInfo.own?openRoom(roomInfo.own.token):createRoomDialog(),'primary full','rooms')));
   const code=input('Room code or Telegram invite link');code.maxLength=200;
   view.append(line('Join a room'),add(el('div','card stack'),formField('Invite link or room code',code),click('Join room',()=>{const found=code.value.match(/[a-f0-9]{32}/)?.[0];return found?openRoom(found):toast('Enter a valid room code.')},'secondary full','arrow')),
    line('Group room'),el('p','notice','Use /room own as a reply to your authorized audio in a Telegram group. Group listeners must be verified members.'));return}
  view.append(add(el('div','button-row'),click('Rooms',()=>leaveRoom(),'secondary','back'),...(roomState?[click('Invite',shareRoom,'secondary','share')]:[])));
  if(!roomState){view.append(empty(roomError?.needsApproval?'Private invitation':roomError?'Room unavailable':'Connecting to room',roomError?.message||'Verifying access…',
    roomError?.needsApproval&&!roomError.pending?click('Request access',()=>roomAction('/api/room/request',{}),'primary','user'):roomError?.pending?click('Approval pending',()=>pollRoom(),'secondary','clock'):null,'rooms'));return}
  const cover=add(el('div','room-cover'),art(null,true),add(el('div'),el('div','eyebrow','LIVE LISTENING ROOM'),el('h2','',''),el('small','','')));cover.querySelector('h2').id='roomTitle';cover.querySelector('small').id='roomPresence';view.append(cover);
  const panel=el('div','room-panel'),transport=el('div','card stack');
  transport.append(el('div','pill',''));transport.firstChild.id='roomStatus';
  const enable=click('Enable audio',enableRoom,'primary full','volume');enable.id='enableRoom';transport.append(enable);
  const roomSeek=input('','range');roomSeek.id='roomSeek';roomSeek.min=0;roomSeek.step='.1';roomSeek.onpointerdown=()=>roomDrag=true;roomSeek.onchange=()=>{roomDrag=false;void roomAction('/api/control',{action:'seek',position:Number(roomSeek.value)})};
  const timeline=el('div','time-row');const roomTime=el('span','','0:00');roomTime.id='roomTime';timeline.append(roomTime,el('span','','SYNCED'));
  const controls=add(el('div','big-transport'),ib('prev','Room previous',()=>roomAction('/api/control',{action:'previous'})),ib('play','Room play or pause',()=>roomAction('/api/control',{action:roomState.playing?'pause':'play'}),'play-btn'),ib('next','Room next',()=>roomAction('/api/control',{action:'next'})));controls.id='roomControls';
  transport.append(roomSeek,timeline,controls);panel.append(transport);
  const reactions=el('div','card');reactions.append(el('h3','','Live reactions'));const stream=el('div','reaction-stream');stream.id='roomReactions';reactions.append(stream);const emoji=el('div','emoji-row');for(const e of ['🔥','❤️','👏','🎶','😍','⚡'])emoji.append(click(e,()=>roomAction('/api/react',{emoji:e}),''));reactions.append(emoji,add(el('div','setting-row'),el('strong','','Most 🔥 moment'),(()=>{const n=el('span','pill','No reactions');n.id='roomFire';return n})()));panel.append(reactions);
  const queue=el('div','card');queue.append(el('h3','','Shared queue'));const queueList=el('div');queueList.id='roomQueue';queue.append(queueList);
  const hostQueue=add(el('div','button-row'),click('Add audio',queueRoomDialog,'secondary','plus'),click('Clear queue',()=>roomAction('/api/control',{action:'clear'}),'secondary','trash'),
    click('Repeat',()=>roomAction('/api/control',{action:'repeat',position:roomState.repeat==='off'?'all':roomState.repeat==='all'?'one':'off'}),'secondary','repeat'));hostQueue.id='roomHostQueue';queue.append(hostQueue);panel.append(queue);
  const chat=el('div','card');chat.append(el('h3','','Room chat'));const history=el('div','chat-log');history.id='roomChatLog';chat.append(history);
  const message=input('Message this room');message.maxLength=500;message.id='roomMessage';const send=click('Send',async()=>{if(!message.value.trim())return;const text=message.value;message.value='';await roomAction('/api/room/chat',{text})},'primary');send.id='roomSend';message.addEventListener('keydown',e=>{if(e.key==='Enter')send.click()});
  chat.append(add(el('div','button-row'),message,send));const slow=choose([['2','2 seconds'],['5','5 seconds'],['15','15 seconds'],['30','30 seconds'],['60','60 seconds']],roomState.slow,v=>roomAction('/api/control',{action:'slow',position:Number(v)}));
  const roomChatSettings=add(el('div','setting-row'),el('span','','Host chat controls'),slow,click('Toggle chat',()=>roomAction('/api/control',{action:'chatEnabled',position:!roomState.chatEnabled})));roomChatSettings.id='roomChatSettings';chat.append(roomChatSettings);panel.append(chat);
  const members=el('div','card');members.append(el('h3','','Listeners & access'));const memberList=el('div','room-members');memberList.id='roomMembers';members.append(memberList);panel.append(members);
  panel.append(click('Close room',()=>confirmDialog('Close Listening Room?','All listeners will disconnect.',async()=>{await roomAction('/api/room/close',{});closeModal()}),'secondary danger','close'));panel.lastChild.id='roomClose';view.append(panel);roomQueueSignature='';roomMemberSignature='';roomChatSerial=-1;roomReactionId=0;updateRoom();
 }
 function updateRoom(){
  if(page!=='rooms'||!roomState||!$('roomTitle'))return;const r=roomState;
  $('roomTitle').textContent=r.title;$('roomPresence').textContent=r.guests+' listening · '+(r.host?'You are host':r.kind==='private'?'Private room':'Group room');
  $('roomStatus').textContent=r.playing?'● Playing in sync':'Ⅱ Paused';$('enableRoom').textContent=roomLoading?'Loading audio…':roomEnabled?'Audio enabled ✓':'Enable audio';$('enableRoom').disabled=roomLoading||roomEnabled;
  $('roomSeek').disabled=!r.host;$('roomControls').querySelectorAll('button').forEach(b=>b.disabled=!r.host);setIcon($('roomControls').children[1],r.playing?'pause':'play');
  $('roomHostQueue').hidden=!r.host;$('roomChatSettings').hidden=!r.host;$('roomClose').hidden=!r.host;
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
 function profileDialog(){
  const alias=input('Your arcade nickname');alias.maxLength=20;alias.value=gameData?.alias||'';
  const enable=document.createElement('input');enable.type='checkbox';enable.checked=!!gameData?.enabled;
  modal('Leaderboard privacy',add(el('div','stack'),el('p','subheading','Choose an alias and opt in to show your scores to other authenticated players. Your Telegram identity and private media remain hidden.'),formField('Display alias',alias),add(el('label','check'),enable,el('span','','Participate in leaderboards')),click('Save preference',async()=>{gameData=await json('/api/player/games/profile',{alias:alias.value,enabled:enable.checked});closeModal();render()},'primary')));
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
   view.append(actions,line('Leaderboard',add(el('div','button-row'),click('Refresh',refreshGames,'secondary'),click('Privacy',profileDialog,'secondary'))),el('p','notice',gameData.enabled?'Your arcade alias is visible to other authenticated players.':'You are playing privately. Opt in to display an alias and rank.'));
   for(const [game,title] of [['pattern','Pattern Memory'],['math','Quick Calculate'],['trivia','Music Trivia'],['rhythm','Beat Tap'],['scramble','Word Scramble']]){
    const listbox=el('div','listbox');let index=0;
    for(const entry of gameData.leaderboard?.[game]||[]){listbox.append(add(el('div','leader-row'),el('b','leader-rank',String(++index).padStart(2,'0')),el('strong','',entry.alias),el('span','pill',entry.score+' pts')))}
    if(!index)listbox.append(el('p','subheading','No public scores yet.'));
    view.append(line(title),listbox);
   }
  }
  function render(){if(!session)return;view.replaceChildren();if(page==='home')renderHome();if(page==='search')renderSearch();if(page==='adult')renderAdult();if(page==='library')renderLibrary();if(page==='queue')renderQueue();if(page==='settings')renderSettings();if(page==='rooms')renderRooms();if(page==='games')renderGames();renderRail();updateDock()}
 paint();
 document.querySelectorAll('[data-page]').forEach(b=>b.onclick=()=>show(b.dataset.page));document.querySelectorAll('[data-nav]').forEach(b=>b.onclick=()=>show(b.dataset.nav));
 $('openUpload').onclick=uploadDialog;$('settingsButton').onclick=()=>show('settings');$('closeModal').onclick=closeModal;$('modal').onclick=e=>{if(e.target===$('modal'))closeModal()};
 $('nowArtwork').onclick=fullPlayer;$('expandPlayer').onclick=fullPlayer;
 $('togglePlay').onclick=()=>roomToken&&roomState?(roomState.host?roomAction('/api/control',{action:roomState.playing?'pause':'play'}):show('rooms')):togglePersonal();
 $('prev').onclick=()=>roomToken&&roomState?roomAction('/api/control',{action:'previous'}):previousPersonal();
 $('next').onclick=()=>roomToken&&roomState?roomAction('/api/control',{action:'next'}):nextPersonal();
 $('volume').oninput=e=>setVolume(e.target.value);$('progress').onpointerdown=()=>dragging=true;
 $('progress').onchange=e=>{dragging=false;const pos=Number(e.target.value);if(roomToken&&roomState)void roomAction('/api/control',{action:'seek',position:pos});else seekPersonal(pos)};
  for(const media of [personalAudio,personalVideo]){media.addEventListener('play',()=>{if(audio!==media)return;updateDock();if(player.current&&lastHeard!==player.current){lastHeard=player.current;const track=own(player.current);try{if('mediaSession' in navigator&&track)navigator.mediaSession.metadata=new MediaMetadata({title:track.title,artist:track.artist||'Vynox'});}catch{};if(localTrack(player.current))void json('/api/player/heard',{id:player.current}).then(apply).catch(()=>{})}});
 media.addEventListener('pause',()=>{if(audio===media){updateDock();scheduleSave()}});media.addEventListener('ended',()=>{if(audio===media)nextPersonal(true)});media.addEventListener('timeupdate',()=>{if(audio===media)nowProgress()});media.addEventListener('error',()=>{if(audio===media&&audio.getAttribute('src'))toast('Could not load media. Try opening the app again.')});}
 if('mediaSession' in navigator){try{navigator.mediaSession.setActionHandler('play',togglePersonal);navigator.mediaSession.setActionHandler('pause',()=>audio.pause());navigator.mediaSession.setActionHandler('nexttrack',()=>nextPersonal());navigator.mediaSession.setActionHandler('previoustrack',previousPersonal)}catch{}}
 document.addEventListener('visibilitychange',()=>{if(document.hidden){scheduleSave(0)}else if(roomToken)void pollRoom()});
 window.addEventListener('pagehide',()=>{closeModal();clearBufferedMedia();clearInterval(roomPoll);if(roomBlob)URL.revokeObjectURL(roomBlob)});
  document.addEventListener('keydown',e=>{
   if(page==='games'&&gameChallenge||$('modal').hidden===false&&$('modalBody').querySelector('input'))return;
   const target=e.target;if(target&&['INPUT','TEXTAREA','SELECT'].includes(target.tagName))return;
   if(e.code==='Space'){e.preventDefault();togglePersonal()}
   else if(e.code==='ArrowRight'&&!roomToken){seekPersonal((audio.currentTime||0)+5)}
   else if(e.code==='ArrowLeft'&&!roomToken){seekPersonal((audio.currentTime||0)-5)}
   else if(e.key.toLowerCase()==='m'){setVolume(player.volume>0?0:.85)}
   else if(e.key.toLowerCase()==='f'&&player.mode==='video'){void fullscreenVideo()}
  });
  async function start(){
  if(!initData){gate('Access denied — open in Telegram','Launch the Vynox Mini App from the Telegram bot. This private player is not accessible in a regular browser.',true);return}
   try{webapp.ready();try{webapp.expand()}catch{};const data=await json('/api/player/bootstrap');session=data.session;dashboard=data;player=data.player;setTheme();audio.volume=roomAudio.volume=player.volume;personalAudio.playbackRate=personalVideo.playbackRate=player.speed;$('volume').value=player.volume;
    $('gate').hidden=true;$('app').hidden=false;void refreshAdultAccess();show('home');await fetchRoomInfo();if(roomInfo.launch)await openRoom(roomInfo.launch);
   setInterval(()=>{if(session&&!audio.paused)scheduleSave(0);},12000);
   setInterval(()=>{if(session)void json('/api/player/library').catch(()=>{});},30000);setInterval(nowProgress,250);
  }catch(e){gate('Access denied — open in Telegram','Telegram verification failed. Close this page and launch the Mini App again.',true)}
 }
 void start();
})();
