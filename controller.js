import qrcode from './qrcode.mjs';
import {channelName,gatherDescription,newPairId,pairingSignal,parseSignal,pairingLifetime,inputLifetime,steeringInterval,tiltReading} from './peer.js';
import {makeAnswerCodes} from './qr-answer.js';
import {postPairCode} from './code-pair.js';

const get=id=>document.getElementById(id);
let peer, channel, pairingTimer, sending, wakeLock;
let enabled=false, permissionCheck=false, neutral=null, priorAngle=null;
let sensorValue=0, sensorAt=0, seq=0, ackAt=0, ackSequence=0;
let qrCodes=[], qrIndex=0, compactQR=false;
const landscape=matchMedia('(orientation: landscape)');
let swipe=null, boostUntil=0;
let wheelSupported=false;
const status=message=>{if(get('status').textContent!==message) get('status').textContent=message;};

const safariLaunch=new URLSearchParams(location.search).get('safari')==='1';
const handoff=get('handoff');
handoff.hidden=safariLaunch;
function handoffNote(message) {
 get('copy-note').hidden=false;
 get('copy-note').textContent=message;
}
get('safari').onclick=()=>handoffNote('Still here? Tap Copy link, then paste it into Safari.');
get('copy-url').onclick=async()=>{
 const url=get('safari').getAttribute('href').replace(/^x-safari-/, '');
 try {
  await navigator.clipboard.writeText(url);
  handoffNote('Copied. Paste the link into Safari.');
 } catch {
  handoffNote('Touch and hold to copy this link for Safari. '+url);
 }
};

function show(panel) {
 handoff.hidden=panel!=='manual' || safariLaunch;
 document.body.classList.toggle('show-qr',panel==='scan');
 document.body.classList.toggle('show-drive',panel==='drive');
 for (const id of ['manual','scan','drive']) get(id).hidden=id!==panel;
}

function resetSwipe() {
 swipe=null;
 boostUntil=0;
 get('wheel').classList.remove('boosting');
}

function stopMotion(message) {
 const wasEnabled=enabled;
 enabled=false;
 window.removeEventListener('deviceorientation',measure);
 clearInterval(sending);
 sending=null;
 wakeLock?.release().catch(()=>{});
 wakeLock=null;
 sensorAt=0;
 ackAt=0;
 get('motion').hidden=false;
 get('center').hidden=get('pause').hidden=true;
 get('wheel').style.setProperty('--turn','0deg');
 resetSwipe();
 if(wasEnabled && channel?.readyState==='open') channel.send('P:'+seq);
 if(message) status(message);
}

function endPair(message) {
 wheelSupported=false;
 stopMotion();
 clearTimeout(pairingTimer);
 const previousChannel=channel, previousPeer=peer;
 channel=null;
 peer=null;
 previousChannel?.close();
 previousPeer?.close();
 get('gauges').hidden=true;
 get('speed').textContent='0';
 get('charge').value=100;
 get('pair').disabled=false;
 get('pair-link').value='';
 show('manual');
 if(message) status(message);
}

function showQR(index) {
 qrIndex=index;
 const code=qrcode(0,'M');
 code.addData(qrCodes[qrIndex],compactQR?'Alphanumeric':'Byte');
 code.make();
 const canvas=get('qr'), size=code.getModuleCount(), module=6, quiet=4;
 canvas.width=canvas.height=(size+quiet*2)*module;
 const ctx=canvas.getContext('2d');
 ctx.fillStyle='#fff';
 ctx.fillRect(0,0,canvas.width,canvas.height);
 ctx.fillStyle='#000';
 for(let row=0;row<size;row++) for(let col=0;col<size;col++) {
  if(code.isDark(row,col)) ctx.fillRect((col+quiet)*module,(row+quiet)*module,module,module);
 }
 const multiple=qrCodes.length>1;
 get('qr-paging').hidden=!multiple;
 get('qr-prev').disabled=qrIndex===0;
 get('qr-next').disabled=qrIndex===qrCodes.length-1;
 get('qr-step').textContent=multiple ? 'Code '+(qrIndex+1)+' of '+qrCodes.length : 'Pairing QR';
 get('qr-guide').textContent=multiple
  ? 'Tap Scan Phone QR on the glasses. When the glasses ask for the next code, tap Next code here.'
  : 'Tap Scan Phone QR on the glasses and look at the whole square.';
 canvas.setAttribute('aria-label',get('qr-step').textContent+' for your Rokid glasses');
}

async function pair(value) {
 let active;
 const number=value.trim().replace(/[\s-]/g,'');
 const code=/^[0-9]{6}$/.test(number) ? number : '';
 try {
  if(!isSecureContext || typeof RTCPeerConnection!=='function') throw Error('Open this HTTPS page in Safari on your iPhone.');
  let url;
  if(!code) {
   try {url=new URL(value);} catch { /* The input may be a mistyped code. */ }
  }
  if(!code && (url?.origin!==location.origin || !url.hash.startsWith('#pair='))) {
   throw Error('Enter the six-digit code shown on the glasses.');
  }
  endPair();
  get('pair').disabled=true;
  status(code ? 'Checking your code…' : 'Preparing your pairing QR…');
  active=new RTCPeerConnection({iceServers:[]});
  peer=active;
  active.ondatachannel=({channel:incoming})=>{
   if(peer!==active || incoming.label!==channelName || channel) {incoming.close();return;}
   channel=incoming;
   incoming.onopen=()=>{
    if(peer!==active) return;
    clearTimeout(pairingTimer);
    show('drive');
    status('Glasses connected');
   };
   incoming.onmessage=({data})=>{
    if(peer!==active || !enabled || typeof data!=='string') return;
    const telemetry=/^F:([0-9]{1,3}):([0-9]{1,3})$/.exec(data);
    if(telemetry && Number(telemetry[2])<=100) {
     wheelSupported=true;
     get('speed').textContent=telemetry[1];
     get('charge').value=Number(telemetry[2]);
     get('gauges').hidden=false;
     return;
    }
    const match=/^D:([0-9]{1,10})$/.exec(data);
    if(!match) return;
    const received=Number(match[1]);
    if(received>ackSequence && received<=seq) {ackSequence=received;ackAt=performance.now();}
   };
   incoming.onclose=()=>{if(peer===active) endPair('Glasses disconnected. Get a new code on the glasses.');};
  };
  active.onconnectionstatechange=()=>{
   if(peer===active && ['failed','closed'].includes(active.connectionState)) {
    endPair('Wi-Fi pairing failed. Check that both devices are on the same Wi-Fi and get a new code.');
   }
  };
  pairingTimer=setTimeout(()=>{if(peer===active) endPair('Pairing expired. Get a new code on the glasses.');},code ? 30_000 : pairingLifetime);
  const token=code ? newPairId()+newPairId().slice(0,8) : '';
  const offer=code ? (await postPairCode('join',{code,token})).offer : decodeURIComponent(url.hash.slice(6));
  if(peer!==active) return;
  const {id,description}=parseSignal(offer,'offer');
  await active.setRemoteDescription(description);
  const answer=await gatherDescription(active,await active.createAnswer());
  if(peer!==active) return;
  if(code) {
   await postPairCode('answer',{code,token,answer:pairingSignal(id,answer)});
   if(peer===active && channel?.readyState!=='open') status('Connecting to the glasses over Wi-Fi…');
   return;
  }
  compactQR=url.searchParams.get('qr')==='2';
  qrCodes=compactQR ? makeAnswerCodes(id,answer) : [pairingSignal(id,answer)];
  showQR(0);
  show('scan');
  status('Show this QR to the glasses.');
 } catch(error) {
  if((!active || peer===active) && channel?.readyState!=='open') {
   endPair(error.message || 'Pairing could not start.');
   if(code) get('pair-link').value=code;
  }
 }
}

function measure(event) {
 // In a portrait webview the wheel is rotated clockwise, with the camera on the left.
 const angle=landscape.matches ? (screen.orientation?.angle || window.orientation || 90) : 90;
 const raw=tiltReading(event.beta,event.gamma,angle);
 if(raw===null) return;
 if(neutral===null || angle!==priorAngle) neutral=raw;
 priorAngle=angle;
 const tilt=raw-neutral;
 sensorValue=Math.sign(tilt)*Math.min(1,Math.max(0,(Math.abs(tilt)-2)/23));
 sensorAt=performance.now();
 get('wheel').style.setProperty('--turn',sensorValue*8+'deg');
}

async function enableTilt() {
 if(permissionCheck || enabled || channel?.readyState!=='open') return;
 const active=channel;
 permissionCheck=true;
 get('motion').disabled=true;
 try {
  if(!window.DeviceOrientationEvent) throw Error('Open the controller in Safari on an iPhone with motion sensors.');
  if(typeof DeviceOrientationEvent.requestPermission==='function' &&
    await DeviceOrientationEvent.requestPermission()!=='granted') throw Error('Allow motion access in Safari to steer.');
  if(active!==channel || document.hidden) return;
  enabled=true;
  neutral=null;
  sensorAt=0;
  ackAt=0;
  get('motion').hidden=true;
  get('center').hidden=get('pause').hidden=false;
  status('Waiting for phone motion…');
  window.addEventListener('deviceorientation',measure);
  navigator.wakeLock?.request('screen').then(lock=>{
   if(enabled && active===channel) wakeLock=lock;
   else lock.release().catch(()=>{});
  }).catch(()=>{});
  sending=setInterval(()=>{
   const now=performance.now();
   if(!sensorAt || now-sensorAt>inputLifetime) {resetSwipe();status('Waiting for phone motion…');return;}
   if(active.readyState!=='open') return;
   if(active.bufferedAmount<1024) {
    const boosting=now<boostUntil;
    get('wheel').classList.toggle('boosting',boosting);
    const steer='S:'+(++seq)+':'+Math.round(sensorValue*1000);
    active.send(boosting ? steer+':1' : steer);
   }
   status(ackAt && now-ackAt<1100 ? 'Swipe up to boost · Lean into a turn to drift' : 'Waiting for the race…');
  },steeringInterval);
 } catch(error) {
  if(active!==channel) return;
  if(safariLaunch) status('Allow motion access in Safari, then tap Enable tilt.');
  else endPair('Motion unavailable. Open in Safari and get a fresh pairing code on the glasses.');
 }
 finally {permissionCheck=false;get('motion').disabled=false;}
}

get('pair').onclick=()=>{if(!peer) pair(get('pair-link').value.trim());};
get('pair-link').addEventListener('keydown',event=>{if(event.key==='Enter') get('pair').click();});
get('cancel').onclick=()=>endPair('Pairing cancelled. Open a new link from the glasses.');
get('qr-prev').onclick=()=>{if(qrIndex>0) showQR(qrIndex-1);};
get('qr-next').onclick=()=>{if(qrIndex+1<qrCodes.length) showQR(qrIndex+1);};
get('disconnect').onclick=()=>endPair('Disconnected. Get a new code on the glasses.');
get('motion').onclick=enableTilt;
get('center').onclick=()=>{neutral=null;};
get('pause').onclick=()=>stopMotion('Paused. Tap Enable tilt to resume.');
const cockpit=document.querySelector('.cockpit');
cockpit.addEventListener('pointerdown',event=>{
 if(!enabled || !wheelSupported || !event.isPrimary || event.button!==0 || event.target.closest('button')) return;
 cockpit.setPointerCapture(event.pointerId);
 swipe={id:event.pointerId,x:event.clientX,y:event.clientY,time:performance.now()};
});
cockpit.addEventListener('pointermove',event=>{
 if(swipe?.id!==event.pointerId) return;
 const dx=event.clientX-swipe.x;
 const dy=event.clientY-swipe.y;
 const up=landscape.matches ? -dy : dx;
 const across=Math.abs(landscape.matches ? dx : dy);
 const now=performance.now();
 if(now-swipe.time>600 || across>60) {swipe=null;return;}
 if(up>=44 && up>across*1.4) {
  if(now>=boostUntil && get('charge').value>0) boostUntil=now+1100;
  swipe=null;
 }
});
for(const type of ['pointerup','pointercancel','lostpointercapture']) {
 cockpit.addEventListener(type,event=>{if(swipe?.id===event.pointerId) swipe=null;});
}
landscape.addEventListener('change',()=>{
 resetSwipe();
 neutral=null;
 sensorAt=0;
});
window.addEventListener('blur',resetSwipe);
document.addEventListener('visibilitychange',()=>{
 if(document.hidden && enabled) stopMotion('Paused. Tap Enable tilt to resume.');
});
window.addEventListener('pagehide',()=>{if(peer) endPair();});

if(location.hash.startsWith('#pair=')) {
 const link=location.href;
 history.replaceState(null,'',location.pathname+location.search);
 pair(link);
}
