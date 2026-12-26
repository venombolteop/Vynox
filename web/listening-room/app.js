(() => {
  'use strict';
  const webapp=window.Telegram?.WebApp,$=id=>document.getElementById(id);
  const audio=$('audio'),status=$('status'),seek=$('seek'),enable=$('enable');
  const initData=webapp?.initData||'';
  let state=null,enabled=false,objectUrl=null,polling=false,loaded=false,lastReaction=0,lastSync=0,dragging=false,dead=false;
  const time=s=>Math.floor(s/60)+':'+String(Math.floor(s%60)).padStart(2,'0');
  const call=async(path,body)=>{
    const res=await fetch(path,{method:body?'POST':'GET',headers:{authorization:'TMA '+initData,...(body?{'content-type':'application/json'}:{})},
      ...(body?{body:JSON.stringify(body)}:{}),cache:'no-store'});
    if(!res.ok){if(res.status===401||res.status===404)dead=true;throw new Error((await res.json().catch(()=>({}))).error||'Connection unavailable');}
    return res;
  };
  function update(s){
    state=s;lastSync=performance.now();$('title').textContent=s.title;$('duration').textContent=time(s.duration);
    $('guests').textContent=s.guests+' listening';$('play').disabled=!s.host;$('pause').disabled=!s.host;seek.disabled=!s.host;
    seek.max=s.duration;status.textContent=(s.host?'You are the host · ':'')+(s.playing?'Playing':'Paused');
    $('most').textContent=s.most?time(s.most.at)+' · '+s.most.count+' 🔥 listener(s)':'No fire reactions yet';
    for(const item of s.reactions)if(item.id>lastReaction){
      const span=document.createElement('span');span.className='reaction';span.textContent=item.emoji;
      $('reactions').append(span);while($('reactions').childNodes.length>14)$('reactions').firstChild.remove();
      setTimeout(()=>span.remove(),4500);lastReaction=item.id;
    }
    if(loaded&&enabled){
      if(Math.abs(audio.currentTime-s.position)>.6)audio.currentTime=Math.min(s.position,audio.duration||s.duration);
      if(s.playing&&audio.paused){void audio.play().catch(()=>{enabled=false;enable.disabled=false;enable.textContent='Tap to resume audio';});}
      if(!s.playing&&!audio.paused)audio.pause();
    }
  }
  const poll=async()=>{if(polling||dead)return;polling=true;try{update(await (await call('/api/state')).json());}
    catch(e){status.textContent=e.message;if(dead)audio.pause();}finally{polling=false;}};
  const action=async(path,data)=>{try{update(await (await call(path,data)).json());}catch(e){status.textContent=e.message;}};
  enable.addEventListener('click',async()=>{
    if(!state||dead)return;enable.disabled=true;
    try{
      if(!loaded){const blob=await (await call('/api/media')).blob();objectUrl=URL.createObjectURL(blob);audio.src=objectUrl;loaded=true;}
      // Start muted from a user gesture, then restore sound; supported webviews may need a second tap after loading.
      audio.currentTime=state.position;audio.muted=!state.playing;await audio.play();enabled=true;
      if(!state.playing)audio.pause();audio.muted=false;enable.textContent='Audio enabled ✓';
    }catch{audio.muted=false;enable.textContent='Tap to enable audio';enable.disabled=false;}
  });
  $('play').addEventListener('click',()=>action('/api/control',{action:'play'}));
  $('pause').addEventListener('click',()=>action('/api/control',{action:'pause'}));
  seek.addEventListener('pointerdown',()=>{dragging=true;});seek.addEventListener('pointerup',()=>{dragging=false;});
  seek.addEventListener('change',()=>{dragging=false;void action('/api/control',{action:'seek',position:Number(seek.value)});});
  $('emoji').addEventListener('click',e=>{if(e.target.tagName==='BUTTON')void action('/api/react',{emoji:e.target.textContent});});
  if(!initData){status.textContent='Open a Listening Room link in Telegram.';enable.disabled=true;return;}
  webapp.ready();webapp.expand();void poll();const timer=setInterval(poll,1000);
  const display=setInterval(()=>{if(!state)return;const pos=Math.min(state.duration,state.position+(state.playing?(performance.now()-lastSync)/1000:0));$('position').textContent=time(pos);if(!dragging)seek.value=pos;},200);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)void poll();});
  window.addEventListener('pagehide',()=>{clearInterval(timer);clearInterval(display);if(objectUrl)URL.revokeObjectURL(objectUrl);});
})();
