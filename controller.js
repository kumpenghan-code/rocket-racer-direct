import qrcode from './qrcode.mjs';
import {channelName,gatherDescription,pairingSignal,parseSignal,pairingLifetime,inputLifetime,steeringInterval,tiltReading} from './peer.js';
import {makeAnswerCodes} from './qr-answer.js';

const get=id=>document.getElementById(id);
let peer, channel, pairingTimer, sending, wakeLock;
let enabled=false, permissionCheck=false, neutral=null, priorAngle=null;
let sensorValue=0, sensorAt=0, seq=0, ackAt=0, ackSequence=0;
let qrCodes=[], qrIndex=0, compactQR=false;
const status=message=>{if(get('status').textContent!==message) get('status').textContent=message;};

function show(panel) {
 document.body.classList.toggle('show-qr',panel==='scan');
 for (const id of ['manual','scan','drive']) get(id).hidden=id!==panel;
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
 get('meter').style.setProperty('--steer',0);
 if(wasEnabled && channel?.readyState==='open') channel.send('P:'+seq);
 if(message) status(message);
}

function endPair(message) {
 stopMotion();
 clearTimeout(pairingTimer);
 const previousChannel=channel, previousPeer=peer;
 channel=null;
 peer=null;
 previousChannel?.close();
 previousPeer?.close();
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

async function pair(link) {
 let active;
 try {
  if(!isSecureContext || typeof RTCPeerConnection!=='function') throw Error('Open this HTTPS page in Safari on your iPhone.');
  const url=new URL(link);
  if(url.origin!==location.origin || !url.hash.startsWith('#pair=')) throw Error('Paste the complete pairing link from Hi Rokid.');
  const {id,description}=parseSignal(decodeURIComponent(url.hash.slice(6)),'offer');
  endPair();
  get('pair').disabled=true;
  status('Preparing your pairing QR…');
  active=new RTCPeerConnection({iceServers:[]});
  peer=active;
  active.ondatachannel=({channel:incoming})=>{
   if(peer!==active || incoming.label!==channelName || channel) {incoming.close();return;}
   channel=incoming;
   incoming.onopen=()=>{
    if(peer!==active) return;
    clearTimeout(pairingTimer);
    show('drive');
    status('Glasses connected. Tap Enable tilt to start.');
   };
   incoming.onmessage=({data})=>{
    if(peer!==active || !enabled || typeof data!=='string') return;
    const match=/^D:([0-9]{1,10})$/.exec(data);
    if(!match) return;
    const received=Number(match[1]);
    if(received>ackSequence && received<=seq) {ackSequence=received;ackAt=performance.now();}
   };
   incoming.onclose=()=>{if(peer===active) endPair('Glasses disconnected. Open a new pairing link from Hi Rokid.');};
  };
  active.onconnectionstatechange=()=>{
   if(peer===active && ['failed','closed'].includes(active.connectionState)) {
    endPair('Wi-Fi pairing failed. Check that both devices are on the same Wi-Fi and open a new link.');
   }
  };
  pairingTimer=setTimeout(()=>{if(peer===active) endPair('Pairing expired. Send a fresh link from the glasses.');},pairingLifetime);
  await active.setRemoteDescription(description);
  const answer=await gatherDescription(active,await active.createAnswer());
  if(peer!==active) return;
  compactQR=url.searchParams.get('qr')==='2';
  qrCodes=compactQR ? makeAnswerCodes(id,answer) : [pairingSignal(id,answer)];
  showQR(0);
  show('scan');
  status('Show this QR to the glasses.');
 } catch(error) {
  if(!active || peer===active) endPair(error.message || 'Pairing could not start.');
 }
}

function measure(event) {
 const angle=screen.orientation?.angle ?? window.orientation ?? 0;
 const raw=tiltReading(event.beta,event.gamma,angle);
 if(raw===null) return;
 if(neutral===null || angle!==priorAngle) neutral=raw;
 priorAngle=angle;
 const tilt=raw-neutral;
 sensorValue=Math.sign(tilt)*Math.min(1,Math.max(0,(Math.abs(tilt)-2)/23));
 sensorAt=performance.now();
 get('meter').style.setProperty('--steer',sensorValue);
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
   if(!sensorAt || now-sensorAt>inputLifetime) {status('Waiting for phone motion…');return;}
   if(active.readyState!=='open') return;
   if(active.bufferedAmount<1024) active.send('S:'+(++seq)+':'+Math.round(sensorValue*1000));
   status(ackAt && now-ackAt<1100 ? 'Steering live' : 'Waiting for the glasses to draw the race…');
  },steeringInterval);
 } catch(error) {status(error.message || 'Motion access could not start.');}
 finally {permissionCheck=false;get('motion').disabled=false;}
}

get('pair').onclick=()=>{if(!peer) pair(get('pair-link').value.trim());};
get('cancel').onclick=()=>endPair('Pairing cancelled. Open a new link from the glasses.');
get('qr-prev').onclick=()=>{if(qrIndex>0) showQR(qrIndex-1);};
get('qr-next').onclick=()=>{if(qrIndex+1<qrCodes.length) showQR(qrIndex+1);};
get('disconnect').onclick=()=>endPair('Disconnected. Open a new link from the glasses.');
get('motion').onclick=enableTilt;
get('center').onclick=()=>{neutral=null;};
get('pause').onclick=()=>stopMotion('Paused. Tap Enable tilt to resume.');
document.addEventListener('visibilitychange',()=>{
 if(document.hidden && enabled) stopMotion('Paused. Tap Enable tilt to resume.');
});
window.addEventListener('pagehide',()=>{if(peer) endPair();});

if(location.hash.startsWith('#pair=')) {
 const link=location.href;
 history.replaceState(null,'',location.pathname+location.search);
 pair(link);
}
