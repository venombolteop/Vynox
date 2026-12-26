(() => {
 'use strict';
 const $=id=>document.getElementById(id),webapp=window.Telegram?.WebApp,initData=webapp?.initData||'';
 const icons={home:'<path d="m3 10 9-7 9 7v10H5V10"/><path d="M9 20v-6h6v6"/>',search:'<circle cx="11" cy="11" r="6"/><path d="m16 16 5 5"/>',library:'<path d="M4 4h4v16H4zM11 4h4v16h-4zM17 5l3-1 3 15-3 1z"/>',queue:'<path d="M4 6h16M4 11h16M4 16h10M18 15v6m-3-3h6"/>',rooms:'<path d="M4 9v6m4-10v14m4-16v18m4-16v14m4-10v6"/>',settings:'<circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M4.9 4.9 7 7m10 10 2.1 2.1M19.1 4.9 17 7M7 17l-2.1 2.1"/><circle cx="12" cy="12" r="7"/>',plus:'<path d="M12 5v14M5 12h14"/>',play:'<path d="m9 5 11 7-11 7z"/>',pause:'<path d="M9 5v14m6-14v14"/>',prev:'<path d="M5 5v14m14-14L8 12l11 7z"/>',next:'<path d="M19 5v14M5 5l11 7-11 7z"/>',volume:'<path d="m3 9 5 0 5-5v16l-5-5H3zM17 8c2 2 2 6 0 8m3-11c4 4 4 10 0 14"/>',heart:'<path d="M12 20 4.5 12.5C-1 7 7 1 12 7c5-6 13 0 7.5 5.5Z"/>',more:'<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',close:'<path d="m6 6 12 12M18 6 6 18"/>',music:'<path d="M9 18V5l12-2v13"/><ellipse cx="6" cy="18" rx="3" ry="2"/><ellipse cx="18" cy="16" rx="3" ry="2"/>',arrow:'<path d="M4 12h16m-6-6 6 6-6 6"/>',back:'<path d="M20 12H4m6-6-6 6 6 6"/>',shuffle:'<path d="M4 6h2c5 0 7 12 12 12h2m-4-4 4 4-4 4M4 18h2c2 0 4-2 5-5m2-2c1-3 3-5 5-5h2m-4-4 4 4-4 4"/>',repeat:'<path d="M17 2l4 4-4 4M21 6H7a4 4 0 0 0-4 4m4 12-4-4 4-4M3 18h14a4 4 0 0 0 4-4"/>',clock:'<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 3"/>',upload:'<path d="M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4"/>',trash:'<path d="M4 7h16m-12 0V4h8v3M6 7l1 13h10l1-13m-8 3v7m4-7v7"/>',check:'<path d="m4 12 5 5L20 6"/>',share:'<path d="M12 15V3m-5 5 5-5 5 5M5 13v7h14v-7"/>',up:'<path d="m6 15 6-6 6 6"/>',down:'<path d="m6 9 6 6 6-6"/>',user:'<circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>',expand:'<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>'};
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
 let session='',dashboard={tracks:[],playlists:[],recent:[]},player={queue:[],current:null,position:0,volume:.85,repeat:'off',shuffle:false,speed:1,autoplay:false,theme:'dark'};
 let page='home',libraryTab='tracks',selectedPlaylist=null,searchQuery='',saveTimer,saveChain=Promise.resolve(),toastTimer,modalCleanup;
 let loadedTrack=null,dragging=false,lastHeard=null,sleepUntil=0,sleepTimer,uploadJob=null,uploadPoll=null;
 let roomToken=null,roomState=null,roomError=null,roomInfo={own:null,shareBase:null},roomPoll=null,roomBusy=false,roomEnabled=false,roomLoaded=null,roomLoading=false,roomBlob=null,roomReactionId=0,roomDrag=false,roomSample=0,roomChatSerial=-1,roomQueueSignature='',roomMemberSignature='';
 const audio=$('audio'),roomAudio=$('roomAudio'),view=$('view');
 function toast(text){const n=$('toast');n.textContent=text;n.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>n.hidden=true,3600)}
 function gate(title,text,denied=false){$('gate').hidden=false;$('app').hidden=true;$('gateTitle').textContent=title;$('gateText').textContent=text;$('gate').classList.toggle('denied',denied);audio.pause();roomAudio.pause()}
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
 const own=id=>dashboard.tracks.find(t=>t.id===id);
 function apply(data){if(data.tracks)dashboard.tracks=data.tracks;if(data.playlists)dashboard.playlists=data.playlists;if(data.recent)dashboard.recent=data.recent;
  player.queue=player.queue.filter(id=>own(id));if(player.current&&!own(player.current)){audio.pause();loadedTrack=null;player.current=null;player.position=0;}
  updateDock();renderRail();}
 function setTheme(){document.documentElement.dataset.theme=player.theme}
 function scheduleSave(delay=400){
  if(!session)return;clearTimeout(saveTimer);saveTimer=setTimeout(()=>{
   if(loadedTrack===player.current&&Number.isFinite(audio.currentTime))player.position=audio.currentTime;
   const data={...player,queue:[...player.queue]};
   saveChain=saveChain.catch(()=>{}).then(()=>json('/api/player/state',data)).catch(e=>{if(session)toast(e.message)});
  },delay);
 }
 function art(t,large=false){const a=el('div','art');a.dataset.tone=String((t?.title||'V').split('').reduce((sum,c)=>sum+c.charCodeAt(0),0)%5);a.append(el('span','','V'));
  if(t?.art){const img=document.createElement('img');img.alt='';img.src='/api/player/media?kind=art&id='+encodeURIComponent(t.id);img.loading=large?'eager':'lazy';img.onerror=()=>img.remove();a.append(img)}
  return a;
 }
 function metadata(t){return add(el('div','track-meta'),el('strong','',t.title),el('small','',(t.artist||'Private audio')+' · '+time(t.seconds)))}
 function trackRow(t,options={}){
  const row=el('div','track-row'+(player.current===t.id?' current':''));
  const artwork=art(t);const play=el('button');play.className='track-meta';play.append(metadata(t));
  play.setAttribute('aria-label','Play '+t.title);play.addEventListener('click',()=>playTrack(t.id,options.collection));
  artwork.addEventListener('click',()=>playTrack(t.id,options.collection));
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
 function tiles(items){const grid=el('div','tiles');for(const t of items){const b=el('button','tile');b.append(art(t,true),el('b','',t.title),el('small','',(t.artist||'Private audio')+' · '+time(t.seconds)));b.onclick=()=>playTrack(t.id);grid.append(b);}return grid}
 function trackMenu(t,playlist,history){
  const body=el('div','stack');body.append(trackRow(t,{compact:true}),click('Play now',()=>{closeModal();playTrack(t.id)},'primary','play'),
   click('Add to queue',()=>{enqueue([t.id]);closeModal();toast('Added to queue')},'secondary','queue'),
   click('Add to playlist',()=>playlistPicker(t),'secondary','plus'),
   click(t.favorite?'Remove from favorites':'Add to favorites',async()=>{await favorite(t);closeModal()},'secondary','heart'),
   click('Make a Listening Room',()=>{closeModal();show('rooms');createRoomDialog(t.id)},'secondary','rooms'));
  if(playlist)body.append(click('Remove from this playlist',async()=>{apply(await json('/api/player/playlist',{action:'remove',id:playlist,track:t.id}));closeModal();render()},'secondary','close'));
  if(history)body.append(click('Remove from history',async()=>{apply(await json('/api/player/history',{id:t.id}));closeModal();render()},'secondary','clock'));
  body.append(click('Delete from my library',()=>confirmDialog('Delete this audio?','Removes this track, its queue entries, favorites and playlist references.',async()=>{apply(await json('/api/player/delete',{id:t.id}));closeModal();render();toast('Removed from your library') }),'secondary danger','trash'));modal('Track actions',body)
 }
 async function favorite(t){apply(await json('/api/player/favorite',{id:t.id,on:!t.favorite}));render();toast(t.favorite?'Removed from favorites':'Saved to favorites')}
 function enqueue(ids){for(const id of ids)if(own(id)&&!player.queue.includes(id)&&player.queue.length<100)player.queue.push(id);scheduleSave();renderRail();if(page==='queue')render()}
 function moveQueue(index,delta){const next=index+delta;if(next<0||next>=player.queue.length)return;[player.queue[index],player.queue[next]]=[player.queue[next],player.queue[index]];scheduleSave();render()}
 function removeQueue(id){const index=player.queue.indexOf(id);if(index<0)return;player.queue.splice(index,1);
  if(player.current===id){audio.pause();audio.removeAttribute('src');audio.load();loadedTrack=null;player.current=null;player.position=0;}scheduleSave();render();updateDock()}
 function selectTrack(id,collection){const t=own(id);if(!t)return false;
  if(collection)player.queue=[...new Set(collection.filter(i=>own(i)))];if(!player.queue.includes(id))player.queue.push(id);
  if(player.current!==id){player.current=id;player.position=0;lastHeard=null}
  if(loadedTrack!==id){loadedTrack=id;audio.src='/api/player/media?id='+encodeURIComponent(id);audio.volume=player.volume;audio.playbackRate=player.speed;audio.load();
   const offset=player.position;audio.addEventListener('loadedmetadata',()=>{if(loadedTrack===id&&offset>0)audio.currentTime=Math.min(offset,audio.duration||offset)},{once:true});}
  return true;
 }
 function playTrack(id,collection){if(roomToken)leaveRoom(false);if(!selectTrack(id,collection))return;
  audio.play().catch(()=>toast('Tap Play to enable audio.'));scheduleSave();updateDock();renderRail();if(page==='queue')render()}
 function togglePersonal(){if(!player.current){const first=player.queue.find(id=>own(id))||dashboard.tracks[0]?.id;if(first)playTrack(first);else uploadDialog();return;}
  if(!selectTrack(player.current))return;if(audio.paused)audio.play().catch(()=>toast('Tap Play again to start audio.'));else audio.pause();}
 function nextPersonal(automatic=false){
  if(automatic&&player.repeat==='one'&&player.current){audio.currentTime=0;audio.play().catch(()=>{});return}
  const queue=player.queue.filter(id=>own(id)),index=queue.indexOf(player.current);let next;
  if(player.shuffle&&queue.length>1){const choices=queue.filter(id=>id!==player.current);next=choices[Math.floor(Math.random()*choices.length)]}
  else next=queue[index+1];
  if(!next&&player.repeat==='all')next=queue[0];
  if(!next&&player.autoplay){const choices=dashboard.tracks.filter(t=>!queue.includes(t.id));next=choices[0]?.id}
  if(next)playTrack(next);else{audio.pause();player.position=audio.duration||0;scheduleSave();updateDock();if(!automatic)toast('End of queue')}
 }
 function previousPersonal(){if(audio.currentTime>3){audio.currentTime=0;return}const i=player.queue.indexOf(player.current);if(i>0)playTrack(player.queue[i-1]);else if(player.repeat==='all')playTrack(player.queue.at(-1));else if(player.current)audio.currentTime=0}
 function setVolume(v){player.volume=Math.max(0,Math.min(1,Number(v)));audio.volume=roomAudio.volume=player.volume;scheduleSave();$('volume').value=player.volume;const full=$('fullVolume');if(full)full.value=player.volume}
 function seekPersonal(v){if(loadedTrack&&Number.isFinite(audio.duration)){audio.currentTime=Math.min(Number(v),audio.duration);player.position=audio.currentTime;scheduleSave()}}
 function nowProgress(){
  const r=roomToken&&roomState,t=own(player.current),duration=r?r.duration:t?.seconds||0;
  const pos=r?Math.min(r.duration,r.position+(r.playing?(performance.now()-roomSample)/1000:0)):loadedTrack===player.current&&Number.isFinite(audio.currentTime)?audio.currentTime:player.position;
  $('elapsed').textContent=time(pos);$('length').textContent=time(duration);$('progress').max=duration||1;
  if(!dragging)$('progress').value=pos||0;$('progress').disabled=!!r&&!r.host;
  const full=$('fullProgress');if(full){full.max=duration||1;full.value=pos||0;$('fullElapsed').textContent=time(pos);$('fullLength').textContent=time(duration)}
  const roomSeek=$('roomSeek');if(roomSeek&&r&&!roomDrag){roomSeek.max=duration;roomSeek.value=pos;$('roomTime').textContent=time(pos)+' / '+time(duration)}
 }
 function setIcon(node,name){node.replaceChildren(icon(name))}
 function updateDock(){
  const r=roomToken&&roomState,t=own(player.current),title=r?r.title:t?.title||'No track selected';
  $('nowTitle').textContent=title;$('nowArtist').textContent=r?'Shared Listening Room':t?.artist||'Your music, your space';
  const key=r?'room:'+r.track:t?.id||'empty';const currentArt=$('nowArtwork');
  if(currentArt.dataset.key!==key){currentArt.dataset.key=key;const src=art(r?null:t);currentArt.replaceChildren(...src.childNodes);currentArt.dataset.tone=src.dataset.tone}
  setIcon($('togglePlay'),r?(r.playing?'pause':'play'):audio.paused?'play':'pause');$('togglePlay').setAttribute('aria-label',r?r.host?(r.playing?'Pause room':'Play room'):'Open room':audio.paused?'Play':'Pause');
  $('prev').disabled=!!r&&!r.host;$('next').disabled=!!r&&!r.host;
  const full=$('fullPlay');if(full)setIcon(full,audio.paused?'play':'pause');
  nowProgress();
 }
 function renderRail(){const container=$('railQueue');container.replaceChildren(list(player.queue.map(own).filter(Boolean).slice(0,6),{compact:true,emptyTitle:'Your queue is quiet',emptyText:'Tap a track to start.'}))}
 function modal(title,body,cleanup){if(modalCleanup)modalCleanup();modalCleanup=cleanup;$('modalTitle').textContent=title;$('modalBody').replaceChildren(body);$('modal').hidden=false}
 function closeModal(){if(modalCleanup)modalCleanup();modalCleanup=null;$('modal').hidden=true;$('modalBody').replaceChildren()}
 function confirmDialog(title,description,fn){modal(title,add(el('div','stack'),el('p','subheading',description),click('Confirm',fn,'primary'),click('Cancel',closeModal)))}
 function fullPlayer(){if(roomToken){show('rooms');return}const t=own(player.current);if(!t){show('library');return}
  const p=el('div','full-player');p.append(art(t,true),el('h2','',t.title),el('p','',t.artist||'Private audio'));
  const range=document.createElement('input');range.type='range';range.step='.1';range.min='0';range.id='fullProgress';range.setAttribute('aria-label','Full player seek');range.onchange=()=>seekPersonal(range.value);
  const elapsed=el('span','','0:00');elapsed.id='fullElapsed';const length=el('span','','0:00');length.id='fullLength';p.append(range,add(el('div','time-row'),elapsed,length));
  const play=ib(audio.paused?'play':'pause','Play or pause',togglePersonal,'play-btn');play.id='fullPlay';
  const shuffle=ib('shuffle','Shuffle',()=>{player.shuffle=!player.shuffle;scheduleSave();closeModal();fullPlayer()},'icon-button'+(player.shuffle?' liked':''));
  const repeat=ib('repeat','Repeat '+player.repeat,()=>{cycleRepeat();closeModal();fullPlayer()});
  p.append(add(el('div','big-transport'),shuffle,ib('prev','Previous',previousPersonal),play,ib('next','Next',()=>nextPersonal()),repeat));
  p.append(add(el('div','time-row'),el('span','','Repeat: '+player.repeat),el('span','','Shuffle: '+(player.shuffle?'on':'off'))));
  const volume=document.createElement('input');volume.type='range';volume.min='0';volume.max='1';volume.step='.01';volume.value=player.volume;volume.id='fullVolume';volume.setAttribute('aria-label','Volume');volume.oninput=()=>setVolume(volume.value);
  p.append(add(el('label','field'),el('strong','','Volume'),volume),click(t.favorite?'Remove favorite':'Favorite',()=>favorite(t),'secondary','heart'));
  modal('Now playing',p);nowProgress()
 }
 function cycleRepeat(){player.repeat=player.repeat==='off'?'all':player.repeat==='all'?'one':'off';scheduleSave();toast('Repeat: '+player.repeat);if(page==='queue'||page==='settings')render()}
 function formField(label,control){return add(el('label','field'),el('strong','',label),control)}
 function input(placeholder,type='text'){const i=document.createElement('input');i.type=type;i.placeholder=placeholder;return i}
 function uploadDialog(){
  const file=input('Choose audio','file');file.accept='audio/*,.mp3,.m4a,.wav,.flac,.ogg,.opus,.aac,.webm';const title=input('Optional title'),artist=input('Optional artist');title.maxLength=120;artist.maxLength=80;
  const rights=document.createElement('input');rights.type='checkbox';const preview=document.createElement('audio');preview.controls=true;preview.hidden=true;let temporary;
  file.onchange=()=>{if(temporary)URL.revokeObjectURL(temporary);const f=file.files?.[0];if(!f)return;temporary=URL.createObjectURL(f);preview.src=temporary;preview.hidden=false;title.value=f.name.replace(/\.[^.]+$/,'').slice(0,120);};
  const status=el('p','notice','MP3, M4A, WAV, FLAC and compatible audio • max 32 MiB / 5 minutes. Local preview does not upload audio.');
  const submit=click('Upload to my library',async()=>{
   if(uploadJob){toast('An upload is already processing.');return}
   const f=file.files?.[0];if(!f||!rights.checked){status.textContent='Choose a file and confirm your right to process it.';return;}
   if(f.size>32*1024*1024){status.textContent='File is larger than 32 MiB.';return;}
   submit.disabled=true;status.textContent='Uploading private audio…';
   try{
    const res=await api('/api/player/upload',{raw:f,headers:{'content-type':f.type||'application/octet-stream','x-vynox-rights':'own',
      'x-vynox-title':encodeURIComponent(title.value),'x-vynox-artist':encodeURIComponent(artist.value)}});
    uploadJob=await res.json();status.textContent=uploadJob.message;pollUpload(status);
   }catch(e){status.textContent=e.message;submit.disabled=false}
  },'primary full','upload');
  const body=add(el('div','stack'),formField('Audio from this device',file),preview,formField('Title',title),formField('Artist',artist),
   add(el('label','check'),rights,el('span','','I own this audio or have permission to upload, process and store it in my private library.')),
   status,submit);
  if(uploadJob){status.textContent=uploadJob.message;submit.disabled=true;pollUpload(status)}
  modal('Import audio',body,()=>{preview.pause();if(temporary)URL.revokeObjectURL(temporary)})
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
 function show(pageName){page=pageName;selectedPlaylist=null;for(const button of document.querySelectorAll('[data-page]'))button.classList.toggle('active',button.dataset.page===page);
  $('headerTitle').textContent=({home:'Discover',search:'Search',library:'Your library',queue:'Queue',rooms:'Listening Rooms',settings:'Settings'})[page]||'Music Studio';render();window.scrollTo(0,0)}
 function heading(title,description){return add(el('div'),el('h1','view-title',title),el('p','subheading',description))}
 function renderHome(){
  const hero=el('section','hero'),intro=add(el('div'),el('div','eyebrow','YOUR AUDIO • YOUR WORLD'),el('h1','',dashboard.tracks.length?'Make it sound good.':'Your sound starts here.'),
   el('p','',dashboard.tracks.length?'Pick up where you left off, queue tracks or start a private listening room.':'Import your audio, build a collection and listen together. No external catalogue, no noise.'),
   add(el('div','hero-actions'),click(dashboard.tracks.length?'Play library':'Import audio',()=>dashboard.tracks.length?playTrack(dashboard.tracks[0].id,dashboard.tracks.map(t=>t.id)):uploadDialog(),'primary',dashboard.tracks.length?'play':'upload'),
    click('Rooms',()=>show('rooms'),'secondary','rooms')));
  hero.append(el('div','hero-spark'),intro,add(el('div','hero-visual'),el('div','orb','V')));
  const stats=el('div','stats');for(const [label,value,desc]of [['LIBRARY',dashboard.tracks.length,'Tracks'],['FAVORITES',dashboard.tracks.filter(t=>t.favorite).length,'Saved tracks'],['PLAYLISTS',dashboard.playlists.length,'Collections']])
   stats.append(add(el('div','stat'),el('span','',label),el('b','',value),el('small','',desc)));
  view.append(hero,stats,line('Recently played',click('View library',()=>{show('library');libraryTab='recent';render()},'')));
  const recent=dashboard.recent.map(own).filter(Boolean).slice(0,4);
  view.append(recent.length?tiles(recent):empty('A fresh start','Play an imported track to build your listening history.',click('Open library',()=>show('library'),'secondary','library'),'clock'));
  view.append(line('Your favorites',click('See all',()=>{show('library');libraryTab='favorites';render()},'')),list(dashboard.tracks.filter(t=>t.favorite).slice(0,4),{emptyTitle:'Save what you love',emptyText:'Tap the heart on any audio in your library.'}));
  if(dashboard.tracks.length){view.append(line('From your collection',click('Browse',()=>show('library'),'')),tiles(dashboard.tracks.filter(t=>!dashboard.recent.includes(t.id)).slice(0,4).length?dashboard.tracks.filter(t=>!dashboard.recent.includes(t.id)).slice(0,4):dashboard.tracks.slice(0,4)))}
 }
 function renderSearch(){view.append(heading('Find your sound','Search titles and artists in your own authorized audio library.'));
  const search=input('Search your library','search');search.value=searchQuery;search.setAttribute('aria-label','Search tracks');
  const results=el('div');const update=()=>{searchQuery=search.value;const q=searchQuery.trim().toLowerCase();const found=dashboard.tracks.filter(t=>(t.title+' '+t.artist).toLowerCase().includes(q));results.replaceChildren(line(q?'Search results · '+found.length:'All tracks'),list(found,{emptyTitle:q?'No matching audio':'Your library is empty',emptyText:q?'Try a different title or artist.':'Import audio to search your collection.',action:!q?click('Import audio',uploadDialog,'primary','upload'):null}))};
  search.oninput=update;view.append(add(el('div','search-box'),icon('search'),search),results);update()
 }
 function renderLibrary(){
  const collection=selectedPlaylist&&dashboard.playlists.find(p=>p.id===selectedPlaylist);
  if(collection){const tracks=collection.tracks.map(own).filter(Boolean);view.append(click('All playlists',()=>{selectedPlaylist=null;render()},'secondary','back'),heading(collection.name,tracks.length+' authorized tracks'),
    add(el('div','button-row'),click('Play all',()=>tracks.length?playTrack(tracks[0].id,tracks.map(t=>t.id)):toast('Playlist is empty'),'primary','play'),click('Queue all',()=>{enqueue(tracks.map(t=>t.id));toast('Playlist queued')},'secondary','queue'),click('Rename',()=>playlistDialog(collection)),click('Delete',()=>confirmDialog('Delete playlist?','Your audio files stay in the library.',async()=>{apply(await json('/api/player/playlist',{action:'delete',id:collection.id}));selectedPlaylist=null;closeModal();render()}),'secondary danger','trash')),
    line('Tracks'),list(tracks,{playlist:collection.id,collection:tracks.map(t=>t.id),emptyTitle:'Build this collection',emptyText:'Use the track menu to add audio to this playlist.'}));return}
  view.append(heading('Your library','Private audio, favorites, playlists and history.'));
  const tabs=el('div','chips');for(const [key,label]of [['tracks','Tracks'],['favorites','Favorites'],['playlists','Playlists'],['recent','Recent']])
   tabs.append(click(label,()=>{libraryTab=key;render()},'chip'+(libraryTab===key?' active':'')));view.append(tabs);
  if(libraryTab==='playlists'){view.append(line('Collections',click('New playlist',()=>playlistDialog(),'', 'plus')));
   if(!dashboard.playlists.length)view.append(empty('Create a collection','Organize your own audio into playlists.',click('New playlist',()=>playlistDialog(),'primary','plus'),'library'));
   else{const grid=el('div','playlist-grid');for(const p of dashboard.playlists){const b=el('button','playlist-card');b.append(art(),add(el('div','track-meta'),el('b','',p.name),el('small','',p.tracks.length+' tracks')),icon('arrow'));b.onclick=()=>{selectedPlaylist=p.id;render()};grid.append(b)}view.append(grid)}return}
  const items=libraryTab==='favorites'?dashboard.tracks.filter(t=>t.favorite):libraryTab==='recent'?dashboard.recent.map(own).filter(Boolean):dashboard.tracks;
  const action=libraryTab==='recent'?click('Clear history',()=>confirmDialog('Clear listening history?','This does not affect your queue or audio files.',async()=>{apply(await json('/api/player/history',{}));closeModal();render()}),''):click('Upload audio',uploadDialog,'','upload');
  view.append(line(items.length+' '+(libraryTab==='tracks'?'tracks':libraryTab),action),list(items,{collection:items.map(t=>t.id),history:libraryTab==='recent',emptyTitle:'Nothing here yet',emptyText:libraryTab==='tracks'?'Upload audio you own or have permission to use.':'Play or favorite some tracks to fill this view.',action:libraryTab==='tracks'?click('Upload audio',uploadDialog,'primary','upload'):null}));
  if(libraryTab==='tracks')view.append(el('p','subheading',bytes(dashboard.tracks.reduce((n,t)=>n+t.bytes,0))+' / 256 MB · '+dashboard.tracks.length+' / 100 tracks'))
 }
 function renderQueue(){
  view.append(heading('Your queue','Arrange what plays next. This queue is saved across app restarts.'));
  view.append(add(el('div','chips'),click('Shuffle '+(player.shuffle?'on':'off'),()=>{player.shuffle=!player.shuffle;scheduleSave();render()},'chip'+(player.shuffle?' active':''),'shuffle'),
   click('Repeat '+player.repeat,cycleRepeat,'chip'+(player.repeat!=='off'?' active':''),'repeat'),
   click('Clear upcoming',()=>{player.queue=player.current?[player.current]:[];scheduleSave();render();renderRail();toast('Upcoming queue cleared')},'chip','trash')),
   line(player.queue.length+' tracks'),list(player.queue.map(own).filter(Boolean),{queue:true,emptyTitle:'Queue is empty',emptyText:'Add audio from your library.',action:click('Open library',()=>show('library'),'primary','library')}));
 }
 function setting(label,description,control){return add(el('div','setting-row'),add(el('div'),el('b','',label),el('small','',description)),control)}
 function choose(values,value,change){const select=document.createElement('select');for(const [key,label]of values){const op=document.createElement('option');op.value=key;op.textContent=label;op.selected=String(value)===String(key);select.append(op)}select.onchange=()=>change(select.value);return select}
 function sleep(minutes){clearTimeout(sleepTimer);sleepUntil=0;if(minutes){sleepUntil=Date.now()+minutes*60000;sleepTimer=setTimeout(()=>{audio.pause();roomAudio.pause();roomEnabled=false;sleepUntil=0;updateDock();if(page==='settings')render();toast('Sleep timer finished')},minutes*60000);toast('Sleep timer set for '+minutes+' min')}else toast('Sleep timer cancelled');render()}
 function renderSettings(){
  view.append(heading('Settings','Tune the player to your device.'),line('Playback'),add(el('div','card'),
   setting('Volume','Local output',(()=>{const i=document.createElement('input');i.type='range';i.min=0;i.max=1;i.step=.01;i.value=player.volume;i.setAttribute('aria-label','Playback volume');i.oninput=()=>setVolume(i.value);return i})()),
   setting('Speed','Personal playback only',choose([['.75','0.75×'],['1','1×'],['1.25','1.25×'],['1.5','1.5×']],player.speed===.75?'.75':player.speed,v=>{player.speed=Number(v);audio.playbackRate=player.speed;scheduleSave()})),
   setting('Autoplay','Continue from your library after queue',click(player.autoplay?'On':'Off',()=>{player.autoplay=!player.autoplay;scheduleSave();render()},'chip'+(player.autoplay?' active':''))),
   setting('Sleep timer',sleepUntil?'Ends in '+Math.ceil((sleepUntil-Date.now())/60000)+' min':'Pause this device only',choose([['0','Off'],['5','5 min'],['15','15 min'],['30','30 min'],['60','60 min'],['120','120 min']],0,v=>sleep(Number(v)))),
   ...(sleepUntil?[click('Cancel sleep timer',()=>sleep(0),'secondary','clock')]:[])),line('Appearance'),add(el('div','card'),
   setting('Theme','Applies across your session',choose([['dark','Midnight'],['light','Daylight']],player.theme,v=>{player.theme=v;setTheme();scheduleSave();render()})),
   setting('Fullscreen','Where Telegram supports it',click('Expand',()=>{try{if(webapp?.requestFullscreen)webapp.requestFullscreen();else if(document.documentElement.requestFullscreen)void document.documentElement.requestFullscreen();else toast('Fullscreen unavailable')}catch{toast('Fullscreen unavailable')}},'secondary','expand'))),
   line('Account & privacy'),add(el('div','card'),el('strong','','Telegram-verified session'),el('p','subheading','Your private library and player state are stored on this bot’s server. New sessions replace prior player sessions. Shared rooms require group membership or host approval. Uploaded audio is not sent to external music providers.'),click('Import audio',uploadDialog,'secondary','upload')));
 }
 async function fetchRoomInfo(){roomInfo=await json('/api/room/list');if(page==='rooms'&&!roomToken)render();}
 function createRoomDialog(trackId){if(!dashboard.tracks.length){toast('Upload audio first');uploadDialog();return}
  const select=document.createElement('select');for(const t of dashboard.tracks){const op=document.createElement('option');op.value=t.id;op.textContent=t.title;select.append(op)}if(trackId)select.value=trackId;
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
 function queueRoomDialog(){const wrap=el('div','stack'),checks=[];for(const t of dashboard.tracks){const c=document.createElement('input');c.type='checkbox';c.value=t.id;checks.push(c);wrap.append(add(el('label','check'),c,el('span','',t.title)))}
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
 function render(){if(!session)return;view.replaceChildren();if(page==='home')renderHome();if(page==='search')renderSearch();if(page==='library')renderLibrary();if(page==='queue')renderQueue();if(page==='settings')renderSettings();if(page==='rooms')renderRooms();renderRail();updateDock()}
 paint();
 document.querySelectorAll('[data-page]').forEach(b=>b.onclick=()=>show(b.dataset.page));document.querySelectorAll('[data-nav]').forEach(b=>b.onclick=()=>show(b.dataset.nav));
 $('openUpload').onclick=uploadDialog;$('settingsButton').onclick=()=>show('settings');$('closeModal').onclick=closeModal;$('modal').onclick=e=>{if(e.target===$('modal'))closeModal()};
 $('nowArtwork').onclick=fullPlayer;$('expandPlayer').onclick=fullPlayer;
 $('togglePlay').onclick=()=>roomToken&&roomState?(roomState.host?roomAction('/api/control',{action:roomState.playing?'pause':'play'}):show('rooms')):togglePersonal();
 $('prev').onclick=()=>roomToken&&roomState?roomAction('/api/control',{action:'previous'}):previousPersonal();
 $('next').onclick=()=>roomToken&&roomState?roomAction('/api/control',{action:'next'}):nextPersonal();
 $('volume').oninput=e=>setVolume(e.target.value);$('progress').onpointerdown=()=>dragging=true;
 $('progress').onchange=e=>{dragging=false;const pos=Number(e.target.value);if(roomToken&&roomState)void roomAction('/api/control',{action:'seek',position:pos});else seekPersonal(pos)};
 audio.addEventListener('play',()=>{updateDock();if(player.current&&lastHeard!==player.current){lastHeard=player.current;const track=own(player.current);try{if('mediaSession' in navigator&&track)navigator.mediaSession.metadata=new MediaMetadata({title:track.title,artist:track.artist||'Vynox'});}catch{};void json('/api/player/heard',{id:player.current}).then(apply).catch(()=>{})}});
 audio.addEventListener('pause',()=>{updateDock();scheduleSave()});audio.addEventListener('ended',()=>nextPersonal(true));audio.addEventListener('timeupdate',nowProgress);audio.addEventListener('error',()=>{if(audio.src)toast('Could not load audio. Try opening the app again.')});
 if('mediaSession' in navigator){try{navigator.mediaSession.setActionHandler('play',togglePersonal);navigator.mediaSession.setActionHandler('pause',()=>audio.pause());navigator.mediaSession.setActionHandler('nexttrack',()=>nextPersonal());navigator.mediaSession.setActionHandler('previoustrack',previousPersonal)}catch{}}
 document.addEventListener('visibilitychange',()=>{if(document.hidden){scheduleSave(0)}else if(roomToken)void pollRoom()});
 window.addEventListener('pagehide',()=>{clearInterval(roomPoll);if(roomBlob)URL.revokeObjectURL(roomBlob)});
 async function start(){
  if(!initData){gate('Access denied — open in Telegram','Launch the Vynox Mini App from the Telegram bot. This private player is not accessible in a regular browser.',true);return}
  try{webapp.ready();try{webapp.expand()}catch{};const data=await json('/api/player/bootstrap');session=data.session;dashboard=data;player=data.player;setTheme();audio.volume=roomAudio.volume=player.volume;$('volume').value=player.volume;
   $('gate').hidden=true;$('app').hidden=false;show('home');await fetchRoomInfo();if(roomInfo.launch)await openRoom(roomInfo.launch);
   setInterval(()=>{if(session&&!audio.paused)scheduleSave(0);},12000);
   setInterval(()=>{if(session)void json('/api/player/library').catch(()=>{});},30000);setInterval(nowProgress,250);
  }catch(e){gate('Access denied — open in Telegram','Telegram verification failed. Close this page and launch the Mini App again.',true)}
 }
 void start();
})();
