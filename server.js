const express=require('express'),http=require('http'),path=require('path'),{Server}=require('socket.io');
const app=express(),srv=http.createServer(app),io=new Server(srv,{maxHttpBufferSize:1e5});
app.get('/',(q,r)=>r.sendFile(path.join(__dirname,'index.html')));
const WORDS='football,goal,referee,red card,yellow card,corner flag,penalty,offside,goalkeeper,header,bicycle kick,whistle,stadium,trophy,boots,shin pads,free kick,throw in,crossbar,net,captain armband,substitute,hat trick,nutmeg,own goal,dugout,floodlights,mascot,scoreboard,gloves,tackle,celebration,fans,coach,medal,half time,kick off,wall,dive,scarf'.split(',');
const TURNS=3,SECONDS=80,rooms={};
const clean=(s,n)=>String(s||'').trim().slice(0,n);
const COLORS=['#ffffff','#111111','#e53935','#fb8c00','#fdd835','#43a047','#1e88e5','#8e24aa','#f06292','#795548'];
const squash=t=>t.toLowerCase().replace(/\s+/g,'');
function distance(a,b){
  let row=[...Array(b.length+1).keys()];
  for(let i=1;i<=a.length;i++){const n=[i];for(let j=1;j<=b.length;j++) n[j]=Math.min(n[j-1]+1,row[j]+1,row[j-1]+(a[i-1]===b[j-1]?0:1));row=n;}
  return row[b.length];
}
const pick=n=>[...WORDS].sort(()=>Math.random()-.5).slice(0,n);

function send(r){
  for(const p of r.players) io.to(p.id).emit('state',{
    code:r.code,phase:r.phase,host:r.players[0].id,you:p.id,drawer:r.drawer,time:r.time,round:r.round,
    players:r.players.map(({id,name,number,pattern,shirt,stripe,score,done})=>({id,name,number,pattern,shirt,stripe,score,done})),
    choices:p.id===r.drawer&&r.phase==='choosing'?r.choices:[],
    word:r.phase==='drawing'&&p.id!==r.drawer&&!p.done?r.word.replace(/[a-z]/g,'_'):r.phase==='choosing'?'':r.word});
}
const say=(r,text,type='info')=>io.to(r.code).emit('chat',{text,type});
function timer(r,secs,next){
  clearInterval(r.t);r.time=secs;
  r.t=setInterval(()=>{r.time--;io.to(r.code).emit('tick',r.time);if(r.time<=0){clearInterval(r.t);next();}},1000);
}
function finish(r){clearInterval(r.t);r.phase='over';r.drawer=null;send(r);}
function nextTurn(r){
  let turn;
  while((turn=r.queue.shift())&&!r.players.some(p=>p.id===turn.id));
  if(!turn||r.players.length<2) return finish(r);
  Object.assign(r,{phase:'choosing',drawer:turn.id,round:turn.round,word:'',strokes:[],choices:pick(3)});
  r.players.forEach(p=>p.done=false);
  io.to(r.code).emit('clear');
  timer(r,15,()=>draw(r,r.choices[0]));send(r);
}
function draw(r,word){r.phase='drawing';r.word=word;timer(r,SECONDS,()=>endTurn(r));send(r);}
function endTurn(r){r.phase='reveal';say(r,'The word was '+r.word);timer(r,5,()=>nextTurn(r));send(r);}
const allDone=r=>r.players.every(p=>p.id===r.drawer||p.done);

io.on('connection',s=>{
  let r,me,last=0;
  s.on('join',(d,reply)=>{
    if(r||typeof reply!=='function'||!d) return;
    const name=clean(d.name,16);if(!name) return reply('Enter your name.');
    let room;
    if(d.code){
      room=rooms[clean(d.code,6).toUpperCase()];
      if(!room) return reply('No room has that code.');
      if(room.players.length>=10) return reply('That room is full.');
      if(!['lobby','over'].includes(room.phase)) return reply('That game has started. Try again when it ends.');
    }else{
      let code;do code=Math.random().toString(36).slice(2,7).toUpperCase();while(rooms[code]);
      room=rooms[code]={code,players:[],phase:'lobby',strokes:[],word:'',time:0};
    }
    r=room;
    me={id:s.id,name,number:Math.min(99,Math.max(1,parseInt(d.number)||10)),pattern:['none','vertical','horizontal'].includes(d.pattern)?d.pattern:'none',shirt:COLORS.includes(d.shirt)?d.shirt:'#ffffff',stripe:COLORS.includes(d.stripe)?d.stripe:'#111111',score:0};
    r.players.push(me);s.join(r.code);reply('');s.emit('history',r.strokes);say(r,name+' joined');send(r);
  });
  s.on('start',()=>{
    if(!r||(r.phase==='lobby'&&r.players[0]!==me)||!['lobby','over'].includes(r.phase)) return;
    if(r.players.length<3) return say(r,'You need at least 3 players to start.');
    r.players.forEach(p=>p.score=0);
    r.queue=[];for(let round=1;round<=TURNS;round++) r.players.forEach(p=>r.queue.push({id:p.id,round}));
    nextTurn(r);
  });
  s.on('choose',w=>{if(r&&r.drawer===s.id&&r.phase==='choosing'&&r.choices.includes(w)) draw(r,w);});
  s.on('line',l=>{
    if(!r||r.drawer!==s.id||r.phase!=='drawing'||r.strokes.length>20000) return;
    if(!Array.isArray(l)||l.length!==6||!l.every(Number.isFinite)) return;
    r.strokes.push(l);s.to(r.code).emit('line',l);
  });
  s.on('wipe',()=>{if(r&&r.drawer===s.id&&r.phase==='drawing'){r.strokes=[];io.to(r.code).emit('clear');}});
  s.on('guess',t=>{
    t=clean(t,60);
    if(!r||!t||Date.now()-last<500) return;last=Date.now();
    const live=r.phase==='drawing';
    if(live&&(s.id===r.drawer||me.done)) return s.emit('chat',{text:'You can chat again after this turn.',type:'info'});
    if(live&&squash(t)===squash(r.word)){
      me.done=true;me.score+=50+r.time*2;
      const d=r.players.find(p=>p.id===r.drawer);if(d) d.score+=25;
      say(r,me.name+' got the answer!','good');
      return allDone(r)?endTurn(r):send(r);
    }
    if(live&&distance(squash(t),squash(r.word))<=(r.word.length>6?2:1)) return s.emit('chat',{text:t+' is close!',type:'close'});
    say(r,me.name+': '+t,'msg');
  });
  s.on('disconnect',()=>{
    if(!r) return;
    r.players=r.players.filter(p=>p!==me);
    if(!r.players.length){clearInterval(r.t);delete rooms[r.code];return;}
    say(r,me.name+' left');
    const playing=!['lobby','over'].includes(r.phase);
    if(playing&&r.players.length<2) return finish(r);
    if(playing&&r.drawer===s.id&&r.phase!=='reveal') return nextTurn(r);
    if(r.phase==='drawing'&&allDone(r)) return endTurn(r);
    send(r);
  });
});
srv.listen(process.env.PORT||3000,()=>console.log('fribbl is running'));
